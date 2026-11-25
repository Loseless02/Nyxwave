import { pitchShifter, satCurve } from './fx.js';

export const CHARACTERS = [
  { id: 'clean', name: 'Doğal' },
  { id: 'radio', name: 'Radyo' },
  { id: 'robot', name: 'Robot' },
  { id: 'thick', name: 'Kalın' },
];

// Vocal effect chain on any context. Output goes to the voice track channel.
export function voiceChain(ctx, out, track) {
  const input = ctx.createGain();
  const stops = [];
  let node = input;
  const link = (n) => { node.connect(n); node = n; return n; };

  if (track.clean) {
    const hp = link(ctx.createBiquadFilter()); hp.type = 'highpass'; hp.frequency.value = 90;
    const mud = link(ctx.createBiquadFilter()); mud.type = 'peaking'; mud.frequency.value = 300; mud.gain.value = -3; mud.Q.value = 1;
    const pres = link(ctx.createBiquadFilter()); pres.type = 'peaking'; pres.frequency.value = 3200; pres.gain.value = 3.5; pres.Q.value = 0.9;
    const air = link(ctx.createBiquadFilter()); air.type = 'highshelf'; air.frequency.value = 9000; air.gain.value = 2;
    const comp = link(ctx.createDynamicsCompressor());
    comp.threshold.value = -26; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.15; comp.knee.value = 8;
    const mk = link(ctx.createGain()); mk.gain.value = 1.8;
  }

  if (track.char === 'radio') {
    const bp = link(ctx.createBiquadFilter()); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 1.3;
    const ws = link(ctx.createWaveShaper()); ws.curve = satCurve(0.7);
    const g = link(ctx.createGain()); g.gain.value = 1.6;
  } else if (track.char === 'robot') {
    const rg = ctx.createGain(); rg.gain.value = 0;
    const o = ctx.createOscillator(); o.frequency.value = 55; o.type = 'square';
    const og = ctx.createGain(); og.gain.value = 0.9;
    o.connect(og).connect(rg.gain);
    o.start(); stops.push(o);
    link(rg);
  } else if (track.char === 'thick') {
    const sum = ctx.createGain();
    node.connect(sum);
    for (const [dt, pan] of [[0.019, -0.7], [0.027, 0.7]]) {
      const d = ctx.createDelay(0.1); d.delayTime.value = dt;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.4 + dt * 10;
      const lg = ctx.createGain(); lg.gain.value = 0.002;
      lfo.connect(lg).connect(d.delayTime); lfo.start(); stops.push(lfo);
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      const g = ctx.createGain(); g.gain.value = 0.55;
      node.connect(d).connect(g).connect(p).connect(sum);
    }
    node = sum;
  }

  let ps = null;
  if (track.pitch) {
    ps = pitchShifter(ctx);
    ps.set(track.pitch);
    link(ps.input);
    node = ps.output;
  }
  node.connect(out);

  return {
    input,
    dispose() {
      stops.forEach((s) => { try { s.stop(); } catch { /* */ } });
      ps?.stop();
      try { input.disconnect(); node.disconnect(); } catch { /* */ }
    },
  };
}

// Mic recording, monitoring and take playback for the live context.
export class Voice {
  constructor(engine, getTrack) {
    this.e = engine;
    this.getTrack = getTrack;
    this.take = null; // { buf: AudioBuffer, rate }
    this.playing = new Set();
    this.recording = false;
    this.monitorOn = false;
  }

  async ensureMic() {
    if (this.src) return;
    const ctx = this.e.ctx;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
    });
    this.src = ctx.createMediaStreamSource(this.stream);
    await ctx.audioWorklet.addModule('audio/rec-worklet.js');
    this.rec = new AudioWorkletNode(ctx, 'nyx-rec');
    const sink = ctx.createGain(); sink.gain.value = 0;
    this.src.connect(this.rec).connect(sink).connect(ctx.destination);
    this.inLatency = this.stream.getAudioTracks()[0]?.getSettings?.().latency || 0.01;
  }

  async startRec(alignTime) {
    await this.ensureMic();
    this.chunks = [];
    this.alignTime = alignTime; // ctx time of the take's first beat, or null
    this.rec.port.onmessage = (ev) => { if (ev.data.d) this.chunks.push(ev.data); else if (ev.data.done) this._done?.(); };
    this.rec.port.postMessage('start');
    this.recording = true;
  }

  stopRec() {
    if (!this.recording) return Promise.resolve(null);
    this.recording = false;
    return new Promise((res) => {
      this._done = () => {
        this._done = null;
        res(this.assemble());
      };
      this.rec.port.postMessage('stop');
    });
  }

  assemble() {
    const ch = this.chunks;
    if (!ch.length) return null;
    const ctx = this.e.ctx, sr = ctx.sampleRate;
    const f0 = ch[0].f, last = ch[ch.length - 1];
    const total = last.f + last.d.length - f0;
    let pcm = new Float32Array(total);
    for (const c of ch) pcm.set(c.d, c.f - f0);
    if (this.alignTime != null) {
      const rt = (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + this.inLatency;
      const i0 = Math.round((this.alignTime + rt) * sr) - f0;
      if (i0 > 0) pcm = pcm.subarray(i0);
      else if (i0 < 0) { const p = new Float32Array(pcm.length - i0); p.set(pcm, -i0); pcm = p; }
    }
    if (pcm.length < sr * 0.1) return null;
    let pk = 0;
    for (let i = 0; i < pcm.length; i++) { const v = Math.abs(pcm[i]); if (v > pk) pk = v; }
    const gain = pk > 0.001 ? 0.7 / pk : 1;
    const buf = ctx.createBuffer(1, pcm.length, sr);
    const out = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] * gain;
    this.take = { buf, rate: this.e.slow };
    this.chunks = [];
    return this.take;
  }

  monitor(on) {
    this.monitorOn = on;
    if (this.mon) {
      try { this.src?.disconnect(this.mon.input); } catch { /* */ }
      this.mon.dispose();
    }
    this.mon = null;
    if (on && this.src) {
      this.mon = voiceChain(this.e.ctx, this.e.channel(this.getTrack()).input, this.getTrack());
      this.src.connect(this.mon.input);
    }
  }

  refreshMonitor() { if (this.monitorOn) this.monitor(true); }

  // Called by the transport when playback starts or loops.
  schedule(t, fromStep, sd) {
    const tr = this.getTrack();
    if (!this.take || !tr || this.armed || this.recording) return;
    const startStep = tr.startBar * 16;
    const ctx = this.e.ctx;
    const rate = this.e.slow / this.take.rate;
    let when = t, offset = 0;
    if (fromStep <= startStep) when = t + (startStep - fromStep) * sd;
    else offset = (fromStep - startStep) * sd * rate;
    if (offset >= this.take.buf.duration) return;
    const chain = voiceChain(ctx, this.e.channel(tr).input, tr);
    const s = ctx.createBufferSource();
    s.buffer = this.take.buf;
    s.playbackRate.value = rate;
    s.connect(chain.input);
    s.start(when, offset);
    const item = { s, chain };
    s.onended = () => { chain.dispose(); this.playing.delete(item); };
    this.playing.add(item);
  }

  stopPlayback() {
    for (const { s } of this.playing) { try { s.stop(); } catch { /* */ } }
  }

  preview() {
    if (!this.take) return;
    this.stopPlayback();
    this.schedule(this.e.ctx.currentTime + 0.03, this.getTrack().startBar * 16, 0);
  }

  close() {
    this.monitor(false);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.src = null;
  }
}
