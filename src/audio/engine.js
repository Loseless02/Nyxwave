import { PRESETS } from './presets.js';
import { synthVoice, sampleVoice, silentVoice } from './synth.js';
import { getBuffer } from './samples.js';
import { drumHit } from './drums.js';
import { makeIR, satCurve, noiseBuffer } from './fx.js';

const toneHz = (v) => 150 * Math.pow(2, v * 7);
export const ECHO_TIMES = { '1/8': 0.5, '3/16': 0.75, '1/4': 1, '1/2': 2 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Drive + lo-fi share one waveshaper curve.
function colorCurve(drive, lofi) {
  if (drive <= 0.001 && lofi <= 0.001) return null;
  const n = 2048, c = new Float32Array(n);
  const k = 1 + drive * 12, norm = Math.tanh(k);
  const steps = lofi > 0.001 ? Math.round(2 + Math.pow(1 - lofi, 2) * 60) : 0;
  for (let i = 0; i < n; i++) {
    let x = (i / (n - 1)) * 2 - 1;
    if (drive > 0.001) x = Math.tanh(k * x) / norm;
    if (steps) x = Math.round(x * steps) / steps;
    c[i] = x;
  }
  return c;
}

// Audio graph for one context (live or offline).
//  channel: tone filter -> color (drive/lofi) -> [chorus] -> gain -> panner (stereo | 3D) -> bus
//  sends from gain: room / hall reverb, own ping-pong echo.
export class Engine {
  constructor(ctx) {
    this.ctx = ctx;
    this.slow = 1;
    this.bpm = 100;
    this.spatial = 'stereo';
    this.channels = new Map();
    const c = ctx;

    this.mix = c.createGain();
    this.sat = c.createWaveShaper();
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -16; this.comp.knee.value = 10; this.comp.ratio.value = 3;
    this.comp.attack.value = 0.01; this.comp.release.value = 0.2;
    this.master = c.createGain();
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -1.5; this.limiter.knee.value = 0; this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002; this.limiter.release.value = 0.1;
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 1024;
    this.mix.connect(this.sat).connect(this.comp).connect(this.master).connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.limiter.connect(c.destination);

    this.melodic = c.createGain();
    this.pump = c.createGain();
    this.melodic.connect(this.pump).connect(this.mix);
    this.drumBus = c.createGain();
    this.drumBus.connect(this.mix);

    const reverb = (sec, pow) => {
      const inp = c.createGain();
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220;
      const conv = c.createConvolver(); conv.buffer = makeIR(c, sec, pow);
      const out = c.createGain();
      inp.connect(hp).connect(conv).connect(out).connect(this.mix);
      return { inp, out };
    };
    this.rev = { room: reverb(1.2, 3.2), hall: reverb(2.6, 2.4) };

    // 80s gated reverb for snares/claps
    this.gateIn = c.createGain();
    const gconv = c.createConvolver(); gconv.buffer = makeIR(c, 0.42, 1, true);
    const gOut = c.createGain(); gOut.gain.value = 0.6;
    this.gateIn.connect(gconv).connect(gOut).connect(this.drumBus);

    this.noise = noiseBuffer(c);
    // cosine wave for 8D orbits (sine for X, cosine for Z)
    this.cosWave = c.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0]));
  }

  get detune() { return 1200 * Math.log2(this.slow); }

  setMaster(m, bpm) {
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(m.vol * m.vol * 1.2, t, 0.02);
    this.sat.curve = satCurve(m.warmth);
    this.mix.gain.setTargetAtTime(1 / (1 + m.warmth * 0.8), t, 0.02);
    this.slow = m.slow;
    const wet = 0.9 + (1 - m.slow) * 2.2; // slowed => wetter
    this.rev.room.out.gain.setTargetAtTime(wet, t, 0.05);
    this.rev.hall.out.gain.setTargetAtTime(wet, t, 0.05);
    this.pumpAmt = m.pump;
    if (bpm) this.setTempo(bpm);
  }

  setTempo(bpm) {
    this.bpm = bpm;
    for (const ch of this.channels.values()) if (ch.echo) this.echoTime(ch, ch.echoKey);
  }

  echoTime(ch, key) {
    const beat = 60 / (this.bpm * this.slow);
    const dt = Math.min(2.9, beat * (ECHO_TIMES[key] ?? 0.75));
    ch.echo.dl.delayTime.setTargetAtTime(dt, this.ctx.currentTime, 0.05);
    ch.echo.dr.delayTime.setTargetAtTime(dt, this.ctx.currentTime, 0.05);
  }

  channel(track) {
    let ch = this.channels.get(track.id);
    if (ch) return ch;
    const c = this.ctx;
    const input = c.createBiquadFilter(); input.type = 'lowpass';
    const shaper = c.createWaveShaper();
    const gain = c.createGain();
    const sp = c.createStereoPanner();
    const pn = c.createPanner();
    pn.panningModel = 'HRTF'; pn.distanceModel = 'inverse';
    pn.refDistance = 1.2; pn.maxDistance = 20; pn.rolloffFactor = 0.5;
    const bus = track.kind === 'drums' ? this.drumBus : track.kind === 'voice' ? this.mix : this.melodic;
    sp.connect(bus); pn.connect(bus);
    input.connect(shaper).connect(gain);
    const room = c.createGain(), hall = c.createGain();
    gain.connect(room).connect(this.rev.room.inp);
    gain.connect(hall).connect(this.rev.hall.inp);
    ch = { input, shaper, gain, sp, pn, room, hall, chorus: null, echo: null, orbit: null, route: null, curveKey: '' };
    this.channels.set(track.id, ch);
    return ch;
  }

  setSpatial(mode, tracks) {
    this.spatial = mode;
    this.applyTracks(tracks);
  }

  applyTracks(tracks) {
    const anySolo = tracks.some((t) => t.solo);
    const now = this.ctx.currentTime;
    for (const t of tracks) {
      const ch = this.channel(t);
      const audible = !t.mute && (!anySolo || t.solo);
      ch.gain.gain.setTargetAtTime(audible ? t.vol * t.vol * 1.3 : 0, now, 0.015);
      ch.input.frequency.setTargetAtTime(toneHz(t.tone), now, 0.02);
      ch.input.Q.setTargetAtTime(0.5 + (t.res || 0) * 14, now, 0.02);
      const ck = `${(t.drive || 0).toFixed(2)}|${(t.lofi || 0).toFixed(2)}`;
      if (ck !== ch.curveKey) { ch.curveKey = ck; ch.shaper.curve = colorCurve(t.drive || 0, t.lofi || 0); }
      const hallSend = t.spaceType === 'room' ? 0 : t.space * 0.8;
      const roomSend = t.spaceType === 'room' ? t.space * 0.9 : 0;
      ch.room.gain.setTargetAtTime(roomSend, now, 0.02);
      ch.hall.gain.setTargetAtTime(hallSend, now, 0.02);
      this.applyChorus(ch, t.chorus || 0);
      this.applyEcho(ch, t);
      this.applySpace(ch, t);
    }
  }

  applyChorus(ch, amt) {
    const c = this.ctx;
    if (amt <= 0.001) {
      if (ch.chorus) { ch.chorus.stop(); ch.chorus = null; }
      return;
    }
    if (!ch.chorus) {
      const wet = c.createGain();
      const nodes = [];
      for (const [dt, rate, pan] of [[0.012, 0.31, -0.8], [0.019, 0.47, 0.8]]) {
        const d = c.createDelay(0.05); d.delayTime.value = dt;
        const lfo = c.createOscillator(); lfo.frequency.value = rate;
        const lg = c.createGain(); lg.gain.value = 0.0028;
        const p = c.createStereoPanner(); p.pan.value = pan;
        lfo.connect(lg).connect(d.delayTime);
        ch.shaper.connect(d).connect(p).connect(wet);
        lfo.start();
        nodes.push(lfo);
      }
      wet.connect(ch.gain);
      ch.chorus = {
        wet,
        stop: () => { nodes.forEach((n) => n.stop()); try { wet.disconnect(); } catch { /* */ } },
      };
    }
    ch.chorus.wet.gain.setTargetAtTime(amt * 0.9, c.currentTime, 0.03);
  }

  applyEcho(ch, t) {
    const c = this.ctx;
    if ((t.echo || 0) <= 0.001) {
      if (ch.echo) { ch.echo.send.gain.setTargetAtTime(0, c.currentTime, 0.02); }
      return;
    }
    if (!ch.echo) {
      const send = c.createGain(), lp = c.createBiquadFilter(), dl = c.createDelay(3), dr = c.createDelay(3);
      const fb = c.createGain(), merger = c.createChannelMerger(2), out = c.createGain();
      lp.type = 'lowpass'; lp.frequency.value = 3400; out.gain.value = 0.75;
      ch.gain.connect(send).connect(lp).connect(dl);
      dl.connect(merger, 0, 0); dl.connect(dr); dr.connect(merger, 0, 1);
      dr.connect(fb).connect(lp);
      merger.connect(out).connect(this.mix);
      ch.echo = { send, dl, dr, fb };
      ch.echoKey = null;
    }
    const now = c.currentTime;
    ch.echo.send.gain.setTargetAtTime(t.echo * 0.7, now, 0.02);
    ch.echo.fb.gain.setTargetAtTime(Math.min(0.85, t.echoFb ?? 0.35), now, 0.02);
    if (ch.echoKey !== t.echoTime) { ch.echoKey = t.echoTime; this.echoTime(ch, t.echoTime); }
  }

  // Stereo pan or 3D (HRTF) position; optional 8D orbit driven by oscillators.
  applySpace(ch, t) {
    const c = this.ctx, now = c.currentTime;
    const pos = t.pos || { x: 0, y: 0, z: 0 };
    const mode = this.spatial;
    if (ch.route !== mode) {
      try { ch.gain.disconnect(ch.sp); } catch { /* */ }
      try { ch.gain.disconnect(ch.pn); } catch { /* */ }
      ch.gain.connect(mode === '3d' ? ch.pn : ch.sp);
      ch.route = mode;
    }
    const rate = (t.orbit || 0) > 0.001 ? 0.02 + t.orbit * 0.23 : 0;
    const okey = rate ? `${mode}|${rate.toFixed(3)}|${pos.x.toFixed(2)}|${pos.z.toFixed(2)}` : '';
    if (ch.orbit && ch.orbit.key !== okey) { ch.orbit.stop(); ch.orbit = null; }
    if (mode === '3d') {
      ch.pn.positionY.setTargetAtTime(pos.y * 2, now, 0.03);
      if (rate) {
        ch.pn.positionX.setValueAtTime(0, now);
        ch.pn.positionZ.setValueAtTime(0, now);
        if (!ch.orbit) {
          const r = Math.max(0.8, Math.hypot(pos.x, pos.z)) * 2.5;
          const ox = c.createOscillator(), oz = c.createOscillator(), gx = c.createGain(), gz = c.createGain();
          ox.frequency.value = rate; oz.frequency.value = rate; oz.setPeriodicWave(this.cosWave);
          gx.gain.value = r; gz.gain.value = r;
          ox.connect(gx).connect(ch.pn.positionX);
          oz.connect(gz).connect(ch.pn.positionZ);
          ox.start(); oz.start();
          ch.orbit = { key: okey, stop: () => { ox.stop(); oz.stop(); gx.disconnect(); gz.disconnect(); } };
        }
      } else {
        ch.pn.positionX.setTargetAtTime(pos.x * 2.5, now, 0.03);
        ch.pn.positionZ.setTargetAtTime(pos.z * 2.5, now, 0.03);
      }
    } else if (rate) {
      ch.sp.pan.setValueAtTime(0, now);
      if (!ch.orbit) {
        const o = c.createOscillator(), g = c.createGain();
        o.frequency.value = rate * 1.5; g.gain.value = 0.9;
        o.connect(g).connect(ch.sp.pan);
        o.start();
        ch.orbit = { key: okey, stop: () => { o.stop(); g.disconnect(); } };
      }
    } else {
      ch.sp.pan.setTargetAtTime(clamp(pos.x, -1, 1), now, 0.03);
    }
  }

  playNote(track, midi, t, dur, vel) {
    const env = { atk: Math.pow(4, 2 * (track.atk ?? 0.5) - 1), rel: Math.pow(4, 2 * (track.rel ?? 0.5) - 1) };
    const out = this.channel(track).input;
    if (track.preset?.startsWith('smp:')) {
      const buf = getBuffer(track.preset.slice(4));
      if (!buf) return silentVoice();
      return sampleVoice(this.ctx, buf, midi, t, dur, vel, out, this.detune, env, { root: track.root ?? 60, oneShot: track.oneShot, loop: track.loop });
    }
    const p = PRESETS[track.preset] || PRESETS.neonLead;
    return synthVoice(this.ctx, p, midi, t, dur, vel, out, this.detune, env);
  }

  // One-shot of a library sound through a channel (key pads, previews).
  playSample(track, id, t, vel = 0.9) {
    const buf = getBuffer(id);
    if (!buf) return silentVoice();
    return sampleVoice(this.ctx, buf, 60, t, null, vel, track ? this.channel(track).input : this.mix, this.detune, { atk: 0, rel: 1 }, { root: 60, oneShot: true });
  }

  drum(track, kind, t, vel) {
    const row = track.rows?.[kind];
    const buf = row?.sample ? getBuffer(row.sample) : null;
    if (buf) {
      // user sample on this drum row: tune = pitch, decay = how much of it to play
      const v = sampleVoice(this.ctx, buf, 60 + (row.tune || 0), t, null, vel * (row.vol ?? 1), this.channel(track).input, this.detune, { atk: 0, rel: 0.6 }, { root: 60 });
      if ((row.decay ?? 1) < 1) v.release(t + buf.duration * row.decay);
    } else {
      drumHit(this.ctx, this, kind, t, vel, track.kit, this.channel(track).input, this.slow, row);
    }
    if (kind === 'kick' && this.pumpAmt > 0) this.duck(t);
  }

  // Metronome tick (straight to the mix, no channel effects).
  click(t, accent) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(accent ? 0.32 : 0.2, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g).connect(this.mix);
    o.start(t); o.stop(t + 0.07);
  }

  // Sidechain "pump": a short envelope buffer added onto pump.gain. Buffer sources
  // are far cheaper than piling up AudioParam automation events on every kick.
  duck(t) {
    const c = this.ctx;
    if (!this.duckBuf) {
      const n = Math.floor(c.sampleRate * 0.4);
      this.duckBuf = c.createBuffer(1, n, c.sampleRate);
      const d = this.duckBuf.getChannelData(0), atk = c.sampleRate * 0.004;
      for (let i = 0; i < n; i++) d[i] = i < atk ? i / atk : Math.exp(-(i - atk) / (c.sampleRate * 0.085));
    }
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = this.duckBuf;
    g.gain.value = -this.pumpAmt * 0.8;
    s.connect(g).connect(this.pump.gain);
    s.start(t);
    try { this.lastDuck?.stop(t); } catch { /* */ } // never overlap: gain stays >= 1 - depth
    this.lastDuck = s;
  }

  level() {
    const a = this.analyser, buf = (this._lv ||= new Float32Array(a.fftSize));
    a.getFloatTimeDomainData(buf);
    let pk = 0;
    for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > pk) pk = v; }
    return pk;
  }
}
