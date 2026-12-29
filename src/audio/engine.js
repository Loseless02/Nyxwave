import { PRESETS } from './presets.js';
import { synthVoice, sampleVoice, silentVoice } from './synth.js';
import { loadMulti, zoneFor } from './multisample.js';
import { clipSource } from './stretch.js';
import { getBuffer } from './samples.js';
import { drumHit, KICKS } from './drums.js';
import { makeIR, satCurve, noiseBuffer } from './fx.js';
import { Chain, CHANNEL_FX, GROUP_FX, ECHO_TIMES, colorCurve, toneHz } from './inserts.js';

// reverb type -> [send level, seconds, decay curve]
export const SPACES = { room: [0.9, 1.2, 3.2], plate: [0.85, 1.8, 1.6], hall: [0.8, 2.6, 2.4], cathedral: [0.75, 6, 2.6] };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const swell = (v) => Math.pow(4, 2 * (v ?? 0.5) - 1); // attack / release knobs: middle = the sound's own

// Audio graph for one context (live or offline).
//  channel: tone filter -> color (drive/lofi) -> insert effects -> [chorus] -> gain -> panner (stereo | 3D) -> bus
//  a note group with its own effects goes through a chain of its own first, into the channel's input
//  sends from gain: reverb (room, hall, plate, cathedral), own ping-pong echo.
export class Engine {
  constructor(ctx) {
    this.ctx = ctx;
    this.slow = 1;
    this.bpm = 100;
    this.spatial = 'stereo';
    this.channels = new Map();
    this.groups = new Map(); // 'track|group' -> { chain, key }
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

    this.wet = 0.9;
    this.reverb = (sec, pow) => {
      const inp = c.createGain();
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220;
      const conv = c.createConvolver(); conv.buffer = makeIR(c, sec, pow);
      const out = c.createGain(); out.gain.value = this.wet;
      inp.connect(hp).connect(conv).connect(out).connect(this.mix);
      return { inp, out };
    };
    this.rev = { room: this.reverb(1.2, 3.2), hall: this.reverb(2.6, 2.4) }; // plate and cathedral: built when first used

    // 80s gated reverb for snares/claps
    this.gateIn = c.createGain();
    const gconv = c.createConvolver(); gconv.buffer = makeIR(c, 0.42, 1, true);
    this.gateOut = c.createGain(); this.gateOut.gain.value = 0.6;
    this.gateIn.connect(gconv).connect(this.gateOut); // into the Davul channel (see channel()), so M/S silence it too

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
    const wet = 0.9 + Math.max(0, 1 - m.slow) * 2.2; // slowed => wetter; sped up stays as is
    this.wet = wet;
    for (const r of Object.values(this.rev)) r.out.gain.setTargetAtTime(wet, t, 0.05);
    this.pumpAmt = m.pump;
    if (bpm) this.setTempo(bpm);
  }

  setTempo(bpm) {
    this.bpm = bpm;
    for (const ch of this.channels.values()) {
      if (ch.echo) this.echoTime(ch, ch.echoKey);
      if (ch.fx.s) ch.fx.update(ch.fx.s, this.bps);
    }
    for (const g of this.groups.values()) g.chain.update(g.chain.s, this.bps);
  }
  get bps() { return (this.bpm * this.slow) / 60; } // beats per second

  // Beat-synced effects start their cycle here, so they land on the beat of the song.
  sync(t) {
    for (const ch of this.channels.values()) ch.fx.sync(t);
    for (const g of this.groups.values()) g.chain.sync(t);
    this.syncAt = t;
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
    const fx = new Chain(c, CHANNEL_FX);
    const gain = c.createGain();
    // always stereo from here on, so a mono synth can be split into two mirrored sources
    gain.channelCount = 2; gain.channelCountMode = 'explicit'; gain.channelInterpretation = 'speakers';
    // distance / direction colouring: far = quieter + duller, behind = darker, above = brighter
    const air = c.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 20000; air.Q.value = 0.5;
    const shelf = c.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 5500;
    const dist = c.createGain();
    const bus = track.kind === 'drums' ? this.drumBus : track.kind === 'voice' ? this.mix : this.melodic;
    input.connect(shaper).connect(fx.in);
    fx.out.connect(gain).connect(air).connect(shelf).connect(dist);
    if (track.kind === 'drums') this.gateOut.connect(gain); // the gated snare reverb follows the drums' volume, mute and solo
    ch = { input, shaper, fx, gain, air, shelf, dist, bus, sends: {}, chorus: null, echo: null, orbit: null, route: null, curveKey: '' };
    this.channels.set(track.id, ch);
    return ch;
  }

  setSpatial(mode, tracks) {
    if (mode !== this.spatial) for (const ch of this.channels.values()) ch.route = null; // rebuild panners
    this.spatial = mode;
    this.applyTracks(tracks);
  }

  // at: optional context time for the mute/solo switch (a channel cued to come in or drop out
  // on the next chord switches right on the beat, with a quick fade)
  applyTracks(tracks, at = null) {
    const anySolo = tracks.some((t) => t.solo);
    const now = this.ctx.currentTime;
    const [ta, tau] = at != null ? [Math.max(now, at - 0.003), 0.004] : [now, 0.015];
    for (const t of tracks) {
      const ch = this.channel(t);
      const audible = !t.mute && (!anySolo || t.solo);
      ch.audible = audible;
      const lvl = audible ? t.vol * t.vol * 1.3 : 0;
      if (!ch.set) { ch.gain.gain.value = lvl; ch.set = true; } // a new channel starts at its level, not at 1 (a muted one never blips)
      else ch.gain.gain.setTargetAtTime(lvl, ta, tau);
      ch.input.frequency.setTargetAtTime(toneHz(t.tone), now, 0.02);
      ch.input.Q.setTargetAtTime(0.5 + (t.res || 0) * 14, now, 0.02);
      const ck = `${(t.drive || 0).toFixed(2)}|${(t.lofi || 0).toFixed(2)}`;
      if (ck !== ch.curveKey) { ch.curveKey = ck; ch.shaper.curve = colorCurve(t.drive || 0, t.lofi || 0); }
      const far = 1 + 1.6 * Math.min(1, Math.hypot(t.pos?.x || 0, t.pos?.z || 0)); // far sources sit deeper in the room
      this.applyReverb(ch, SPACES[t.spaceType] ? t.spaceType : 'hall', t.space * far);
      ch.fx.update(t, this.bps);
      this.applyChorus(ch, t.chorus || 0);
      this.applyEcho(ch, t);
      this.applySpace(ch, t);
    }
  }

  // Each reverb is shared by all channels; a channel sends to the one it picked.
  applyReverb(ch, type, amt) {
    const c = this.ctx, now = c.currentTime;
    if (!ch.sends[type]) {
      this.rev[type] ||= this.reverb(SPACES[type][1], SPACES[type][2]);
      ch.sends[type] = c.createGain();
      ch.sends[type].gain.value = 0;
      ch.gain.connect(ch.sends[type]).connect(this.rev[type].inp);
    }
    for (const [k, s] of Object.entries(ch.sends)) s.gain.setTargetAtTime(k === type ? amt * SPACES[k][0] : 0, now, 0.02);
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
        ch.fx.out.connect(d).connect(p).connect(wet);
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

  makePanner() {
    const c = this.ctx;
    if (this.spatial === '3d') {
      const p = c.createPanner();
      p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
      p.refDistance = 1; p.maxDistance = 50; p.rolloffFactor = 0; // distance is handled by air/dist below
      return p;
    }
    return c.createStereoPanner();
  }

  // Where a channel sounds from. Stereo = pan, 3D = HRTF direction. Both modes also get
  // distance (quieter, duller, wetter), behind (darker) and height (brighter) colouring.
  // mirror = the sound is two twins at (x, z) and (-x, z): wide but always in both ears.
  // orbit = "8D": oscillators drive the position, so it spins without any JS timers.
  applySpace(ch, t) {
    const c = this.ctx, now = c.currentTime;
    const pos = t.pos || { x: 0, y: 0, z: 0 };
    const mode = this.spatial, mirror = !!t.mirror;
    const route = `${mode}|${mirror}`;
    if (ch.route !== route) {
      if (ch.orbit) { ch.orbit.stop(); ch.orbit = null; }
      try { ch.dist.disconnect(); } catch { /* */ }
      for (const n of ch.pans || []) { try { n.disconnect(); } catch { /* */ } }
      if (mirror) {
        const split = c.createChannelSplitter(2);
        const L = this.makePanner(), R = this.makePanner();
        ch.dist.connect(split);
        split.connect(L, 0); split.connect(R, 1);
        L.connect(ch.bus); R.connect(ch.bus);
        ch.pans = [L, R];
        ch.split = split;
      } else {
        const P = this.makePanner();
        ch.dist.connect(P).connect(ch.bus);
        ch.pans = [P];
      }
      ch.route = route;
    }

    const d = Math.min(1, Math.hypot(pos.x, pos.z));
    const behind = Math.max(0, pos.z);
    ch.dist.gain.setTargetAtTime((1 / (1 + 2.4 * d)) * (1 - 0.18 * behind), now, 0.04);
    const airHz = 20000 * Math.pow(0.075, d) * (1 - 0.55 * behind) * (pos.y < 0 ? 1 + 0.5 * pos.y : 1);
    ch.air.frequency.setTargetAtTime(Math.max(700, airHz), now, 0.04);
    ch.shelf.gain.setTargetAtTime(4.5 * pos.y - 3 * behind, now, 0.04);

    const rate = (t.orbit || 0) > 0.001 ? 0.02 + t.orbit * 0.23 : 0;
    const okey = rate ? `${route}|${rate.toFixed(3)}|${pos.x.toFixed(2)}|${pos.z.toFixed(2)}` : '';
    if (ch.orbit && ch.orbit.key !== okey) { ch.orbit.stop(); ch.orbit = null; }
    const [A, B] = ch.pans; // B only in mirror mode (A = left twin, B = right twin)

    if (mode === '3d') {
      for (const P of ch.pans) P.positionY.setTargetAtTime(pos.y * 1.6, now, 0.03);
      if (rate) {
        for (const P of ch.pans) { P.positionX.setValueAtTime(0, now); P.positionZ.setValueAtTime(0, now); }
        if (!ch.orbit) {
          const r = Math.max(0.6, Math.hypot(pos.x, pos.z)) * 2.2;
          const ox = c.createOscillator(), oz = c.createOscillator();
          ox.frequency.value = rate; oz.frequency.value = rate; oz.setPeriodicWave(this.cosWave);
          const gains = [];
          const wire = (src, param, k) => { const g = c.createGain(); g.gain.value = k; src.connect(g).connect(param); gains.push(g); };
          wire(ox, A.positionX, r); wire(oz, A.positionZ, r);
          if (B) { wire(ox, B.positionX, -r); wire(oz, B.positionZ, -r); } // twin on the opposite side
          else wire(oz, ch.air.frequency, -ch.air.frequency.value * 0.35); // darker while behind
          ox.start(); oz.start();
          ch.orbit = { key: okey, stop: () => { ox.stop(); oz.stop(); gains.forEach((g) => g.disconnect()); } };
        }
      } else {
        const ax = Math.abs(pos.x);
        const place = (P, x) => {
          let X = x * 2.2, Z = pos.z * 2.2;
          if (Math.hypot(X, Z) < 0.3) Z = -0.3; // dead centre: just in front of the face
          P.positionX.setTargetAtTime(X, now, 0.03);
          P.positionZ.setTargetAtTime(Z, now, 0.03);
        };
        if (B) { place(A, -ax); place(B, ax); } else place(A, pos.x);
      }
    } else if (rate) {
      for (const P of ch.pans) P.pan.setValueAtTime(0, now);
      if (!ch.orbit) {
        const o = c.createOscillator();
        o.frequency.value = rate * 1.5;
        const gains = [];
        const wire = (P, k) => { const g = c.createGain(); g.gain.value = k; o.connect(g).connect(P.pan); gains.push(g); };
        wire(A, 0.95);
        if (B) wire(B, -0.95);
        o.start();
        ch.orbit = { key: okey, stop: () => { o.stop(); gains.forEach((g) => g.disconnect()); } };
      }
    } else if (B) {
      const ax = clamp(Math.abs(pos.x), 0, 1);
      A.pan.setTargetAtTime(-ax, now, 0.03);
      B.pan.setTargetAtTime(ax, now, 0.03);
    } else {
      A.pan.setTargetAtTime(clamp(pos.x, -1, 1), now, 0.03);
    }
  }

  // n: the note itself when it comes from the song; a grouped one carries its group's effects.
  playNote(track, midi, t, dur, vel, n = null) {
    const ch = this.channel(track), gfx = n?.g && n.fx ? n.fx : null;
    const out = gfx ? this.groupIn(track, n.g, gfx) : ch.input;
    const env = { atk: swell(track.atk) * swell(gfx?.atk), rel: swell(track.rel) * swell(gfx?.rel), bps: this.bps };
    const key = midi;
    midi = clamp(midi + 12 * (track.oct || 0), 0, 127);
    const from = (track.glide || 0) > 0.001 ? this.glideFrom(ch, key, t) : 0;
    const glide = from ? { from, time: 0.02 + 0.4 * track.glide * track.glide } : null;
    const play = (o, cents, v) => this.voice(track, midi, t, dur, v, o, this.detune + (track.fine || 0) + cents, env, glide);
    const thick = track.uni || 0;
    if (thick <= 0.001) return play(out, 0, vel);
    // Kalınlık: two more voices, a little out of tune, one on each side
    const sides = (out.nyxSides ||= [-0.8, 0.8].map((pan) => { const p = this.ctx.createStereoPanner(); p.pan.value = pan; p.connect(out); return p; }));
    const cents = 5 + 22 * thick, v = vel * (0.35 + 0.4 * thick);
    const all = [play(out, 0, vel * (1 - 0.25 * thick)), play(sides[0], -cents, v), play(sides[1], cents, v)];
    return { get end() { return Math.max(...all.map((x) => x.end)); }, release: (rt) => all.forEach((x) => x.release(rt)), kill: () => all.forEach((x) => x.kill()) };
  }

  // Kayma: how far off (in cents) a note starts: at the nearest note of the ones just before it.
  glideFrom(ch, midi, t) {
    if (!ch.now || Math.abs(ch.now.t - t) > 0.004) { ch.before = ch.now; ch.now = { t, keys: [] }; }
    ch.now.keys.push(midi);
    if (!ch.before || t - ch.before.t > 4 || t < ch.before.t) return 0;
    return 100 * ch.before.keys.map((k) => k - midi).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
  }

  voice(track, midi, t, dur, vel, out, detune, env, glide) {
    if (track.preset?.startsWith('smp:')) {
      const buf = getBuffer(track.preset.slice(4));
      if (!buf) return silentVoice();
      return sampleVoice(this.ctx, buf, midi, t, dur, vel, out, detune, env, { root: track.root ?? 60, oneShot: track.oneShot, loop: track.loop, glide });
    }
    const p = PRESETS[track.preset] || PRESETS.neonLead;
    if (p.multi) { // a recorded instrument: the nearest sample, pitched and (if it can be held) looped
      const z = zoneFor(p.multi, midi);
      if (!z) { loadMulti(p.multi); return silentVoice(); }
      return sampleVoice(this.ctx, z.buf, midi, t, dur, vel * p.lvl, out, detune + z.corr, p.r ? env : { ...env, rel: env.rel * 2.4 },
        { root: z.root, loop: z.loopEnd > 0, loopStart: z.loopStart, loopEnd: z.loopEnd, dec: z.dec, a: p.a, r: p.r, glide });
    }
    return synthVoice(this.ctx, p, midi, t, dur, vel, out, detune, env, glide);
  }

  // The input of a note group's own effect chain on a channel.
  groupIn(track, id, fx) {
    const k = `${track.id}|${id}`;
    let g = this.groups.get(k);
    if (!g) {
      g = { chain: new Chain(this.ctx, GROUP_FX), key: '' };
      g.chain.out.connect(this.channel(track).input);
      g.chain.origin = this.syncAt;
      this.groups.set(k, g);
    }
    const key = JSON.stringify(fx);
    if (key !== g.key) {
      const vol = (fx.vol ?? 0.75) / 0.75, gain = g.chain.out.gain;
      if (g.key) gain.setTargetAtTime(vol * vol, this.ctx.currentTime, 0.02); else gain.value = vol * vol;
      g.key = key;
      g.chain.update(fx, this.bps);
    }
    return g.chain.in;
  }

  // A group knob was turned: chains already playing follow at once. Chains of groups that are
  // gone are let go.
  updateGroups(tracks) {
    const live = new Map();
    for (const t of tracks) for (const n of t.notes || []) if (n.g && n.fx) live.set(`${t.id}|${n.g}`, [t, n]);
    for (const [k, g] of this.groups) {
      const it = live.get(k);
      if (it) this.groupIn(it[0], it[1].g, it[1].fx);
      else { g.chain.dispose(); this.groups.delete(k); }
    }
  }

  // One-shot of a library sound through a channel (key pads, previews).
  playSample(track, id, t, vel = 0.9, offset = 0) {
    const buf = getBuffer(id);
    if (!buf) return silentVoice();
    return sampleVoice(this.ctx, buf, 60, t, null, vel, track ? this.channel(track).input : this.mix, this.detune, { atk: offset ? 0.3 : 0, rel: 1 }, { root: 60, oneShot: true, offset });
  }

  // A sound clip on the song's lanes, through the Sample channel: the sound as recorded (not
  // pitched by key) with the clip's own speed, pitch and volume. offset: seconds into the clip
  // (at normal speed), dur: how long it plays here, fade: gain points for its fade in / out.
  playClip(track, c, t, dur, offset = 0, fade = null) {
    const src = track && clipSource(c);
    if (!src) return silentVoice();
    const off = offset * 2 ** (src.semis / 12); // where that is in the (stretched) sound
    if (off >= src.buf.duration) return silentVoice();
    return sampleVoice(this.ctx, src.buf, 60 + src.semis, t, dur, 0.9 * (c.vol ?? 1), this.channel(track).input, this.detune,
      { atk: off ? 0.3 : 0, rel: 0.4 }, { root: 60, offset: off, fade });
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
    if (KICKS.has(kind) && this.pumpAmt > 0 && this.channel(track).audible !== false) this.duck(t); // no pumping from a silenced kick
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
