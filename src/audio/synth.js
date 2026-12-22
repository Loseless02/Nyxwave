import { mtof } from '../music/theory.js';

export const silentVoice = () => ({ end: 0, released: true, release() {}, kill() {} });

// Own waveforms: o.h = harmonic levels (organ drawbars), o.pw = pulse width 0..0.5.
const WAVES = new WeakMap();
function waveOf(ctx, o) {
  let m = WAVES.get(ctx);
  if (!m) WAVES.set(ctx, m = new Map());
  const key = o.h ? o.h.join() : 'pw' + o.pw;
  if (!m.has(key)) {
    const n = o.h ? o.h.length + 1 : 128, re = new Float32Array(n), im = new Float32Array(n);
    for (let k = 1; k < n; k++) { if (o.h) im[k] = o.h[k - 1]; else re[k] = Math.sin(Math.PI * k * o.pw) * 2 / (Math.PI * k); }
    m.set(key, ctx.createPeriodicWave(re, im, { disableNormalization: !o.h }));
  }
  return m.get(key);
}
const FOLDS = new Map();
function foldCurve(amt) {
  if (!FOLDS.has(amt)) {
    const c = new Float32Array(1025);
    for (let i = 0; i < 1025; i++) c[i] = 0.35 * Math.sin((i / 512 - 1) * Math.PI * amt * 3);
    FOLDS.set(amt, c);
  }
  return FOLDS.get(amt);
}

// Two seconds of white noise per audio context, shared by every voice (hammer, bow, breath).
const NOISE = new WeakMap();
function noiseBuf(ctx) {
  let b = NOISE.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    NOISE.set(ctx, b);
  }
  return b;
}

// Pitch in cents, gliding in from `glide.from` cents away when there is a glide.
function bend(param, cents, t, glide) {
  param.value = cents;
  if (!glide) return;
  param.setValueAtTime(cents + glide.from, t);
  param.linearRampToValueAtTime(cents, t + glide.time);
}

// Sampler voice: plays a user sample pitched from its root note.
// opts: { root, oneShot (play to the end, ignore note length), loop, loopStart/loopEnd (s), offset (s),
//         fade: [[time, 0..1], ...] gain points instead of the attack,
//         a, r: attack and release in seconds, dec: seconds a held note takes to die away,
//         glide: { from (cents), time } }
export function sampleVoice(ctx, buf, midi, t, dur, vel, out, detune = 0, env = { atk: 1, rel: 1 }, opts = {}) {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const cents = (midi - (opts.root ?? 60)) * 100 + detune;
  bend(src.detune, cents, t, opts.glide);
  src.loop = !!opts.loop && !opts.oneShot;
  if (src.loop && opts.loopEnd) {
    // some recordings decode a little short: move the loop back whole, a shorter one would be out of tune
    const over = Math.max(0, opts.loopEnd - buf.duration + 0.0001);
    src.loopStart = (opts.loopStart || 0) - over; src.loopEnd = opts.loopEnd - over;
  }
  const g = ctx.createGain();
  g.gain.value = 0;
  src.connect(g).connect(out);
  const a = opts.a ? opts.a * env.atk : 0.002 + 0.02 * env.atk * env.atk;
  const r = opts.r ? opts.r * env.rel : 0.05 + 0.12 * env.rel * env.rel;
  const peak = vel * 0.9;
  g.gain.setValueAtTime(0, t);
  if (opts.fade) for (const [ft, lv] of opts.fade) g.gain.linearRampToValueAtTime(peak * lv, Math.max(ft, t + 0.003)); // [time, 0..1]
  else g.gain.linearRampToValueAtTime(peak, t + a);
  if (opts.dec) g.gain.setTargetAtTime(0, t + a, opts.dec / 9); // the loop keeps going, the string doesn't
  const off = Math.min(opts.offset || 0, buf.duration);
  src.start(t, off);
  const natural = t + (buf.duration - off) / Math.pow(2, cents / 1200);
  const h = { end: src.loop ? Infinity : natural + 0.05, released: false };
  src.onended = () => { g.disconnect(); };
  h.release = (rt) => {
    if (h.released || opts.oneShot) return;
    h.released = true;
    rt = Math.max(rt, ctx.currentTime);
    if (g.gain.cancelAndHoldAtTime) g.gain.cancelAndHoldAtTime(rt);
    else { g.gain.cancelScheduledValues(rt); g.gain.setValueAtTime(g.gain.value, rt); }
    g.gain.setTargetAtTime(0, rt, r / 4);
    h.end = Math.min(h.end, rt + r * 1.3 + 0.05);
    try { src.stop(h.end); } catch { /* */ }
  };
  h.kill = () => {
    const now = ctx.currentTime;
    if (g.gain.cancelAndHoldAtTime) g.gain.cancelAndHoldAtTime(now);
    else g.gain.cancelScheduledValues(now);
    g.gain.setTargetAtTime(0, now, 0.015);
    try { src.stop(now + 0.08); } catch { /* */ }
    h.end = now + 0.08;
  };
  if (dur != null && !opts.oneShot) h.release(t + dur);
  if (opts.oneShot) h.released = true;
  return h;
}

// Build one synth voice. dur != null -> fully scheduled note.
// Always returns a handle { end, release(time), kill() }.
export function synthVoice(ctx, p, midi, t, dur, vel, out, detune = 0, env = { atk: 1, rel: 1 }, glide = null) {
  const f = mtof(midi);
  const amp = ctx.createGain();
  amp.gain.value = 0;
  const flt = ctx.createBiquadFilter();
  flt.type = p.flt?.t || 'lowpass';
  flt.Q.value = p.flt?.q ?? 0.5;
  // formants: parallel band-pass peaks after the filter, [freq, q, gain] each; they make a
  // vowel for voices ("aa") and a wooden body for bowed strings
  if (p.formants) {
    const sum = ctx.createGain();
    for (const [ff, q, fg] of p.formants) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = ff; bp.Q.value = q;
      const gg = ctx.createGain();
      gg.gain.value = fg;
      flt.connect(bp).connect(gg).connect(sum);
    }
    sum.connect(amp);
  } else flt.connect(amp);
  let tail = amp;
  const then = (node) => { tail = tail.connect(node); return node; };
  if (p.fold) { // the wave is folded into itself: metallic, rougher the louder it is
    then(ctx.createWaveShaper()).curve = foldCurve(p.fold);
    then(ctx.createGain()).gain.value = p.lvl;
  }

  const sources = [];
  // mod: [{ to: 'flt' | 'amp' | 'pitch', w: wave, rate (Hz) or sync (cycles per beat), depth, delay }]
  // flt and pitch depths are in cents, amp 0..1
  const bends = [];
  for (const m of p.mod || []) {
    const o = ctx.createOscillator(), mg = ctx.createGain();
    o.type = m.w || 'sine';
    o.frequency.value = m.sync ? m.sync * (env.bps || 2) : m.rate;
    const depth = m.to === 'amp' ? m.depth / 2 : m.depth;
    if (m.delay) { mg.gain.setValueAtTime(0, t); mg.gain.linearRampToValueAtTime(depth, t + m.delay); } else mg.gain.value = depth;
    o.connect(mg);
    if (m.to === 'flt') mg.connect(flt.detune);
    else if (m.to === 'amp') {
      const tg = then(ctx.createGain());
      tg.gain.value = 1 - depth;
      mg.connect(tg.gain);
    } else bends.push(mg);
    sources.push(o);
  }
  tail.connect(out);

  let lfoGain = null;
  if (p.vib) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = p.vib.rate;
    lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0, t);
    lfoGain.gain.linearRampToValueAtTime(p.vib.depth, t + p.vib.delay + 0.35);
    lfo.connect(lfoGain);
    sources.push(lfo);
  }

  for (const o of p.osc) {
    const n = o.uni || 1;
    for (let i = 0; i < n; i++) {
      const osc = ctx.createOscillator();
      if (o.h || o.pw) osc.setPeriodicWave(waveOf(ctx, o)); else osc.type = o.t;
      const of = f * Math.pow(2, o.o || 0);
      osc.frequency.value = of;
      const spread = n > 1 ? (i / (n - 1) - 0.5) * 2 : 0;
      const cents = (o.d || 0) + spread * (o.spread || 0) + detune;
      bend(osc.detune, cents, t, p.pitch ? null : glide);
      if (p.pitch) { // pitch envelope: start p.pitch.amt cents off and glide in (laser, bell strike)
        osc.detune.setValueAtTime(cents + p.pitch.amt, t);
        osc.detune.setTargetAtTime(cents, t, p.pitch.d / 3 + 0.001);
      }
      const g = ctx.createGain();
      g.gain.value = (o.g ?? 0.5) / Math.sqrt(n);
      osc.connect(g);
      if (n > 1 && o.width) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = spread * o.width;
        g.connect(pan);
        pan.connect(flt);
      } else g.connect(flt);
      if (lfoGain) lfoGain.connect(osc.detune);
      for (const b of bends) b.connect(osc.detune);
      if (o.fm) {
        const m = ctx.createOscillator();
        m.frequency.value = of * o.fm.ratio;
        m.detune.value = detune;
        const mg = ctx.createGain();
        const depth = of * o.fm.index * Math.min(1.2, vel + 0.3);
        mg.gain.setValueAtTime(depth, t);
        mg.gain.setTargetAtTime(depth * o.fm.sus, t, o.fm.decay / 3 + 0.001);
        m.connect(mg);
        mg.connect(osc.frequency);
        sources.push(m);
      }
      sources.push(osc);
    }
  }

  // noise: { g, a, d, s, f, q } band-passed noise with its own envelope (piano hammer, bow, breath)
  if (p.noise) {
    const nz = p.noise;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf(ctx);
    src.loop = true;
    src.loopStart = Math.random(); // voices don't share the same hiss
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = nz.f * (nz.kt ? Math.pow(f / 261.6, nz.kt) : 1); bp.Q.value = nz.q ?? 1;
    const ng = ctx.createGain();
    const na = nz.a ?? 0.002;
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(nz.g * vel, t + na);
    ng.gain.setTargetAtTime(nz.g * vel * (nz.s ?? 0), t + na, (nz.d ?? 0.05) / 3 + 0.001);
    src.connect(bp).connect(ng).connect(amp);
    sources.unshift(src); // keep an oscillator last: its onended frees the voice
  }

  // Filter envelope
  const f0 = Math.min((p.flt?.f ?? 18000) * Math.pow(f / 261.6, p.flt?.kt ?? 0.3), 19000);
  flt.frequency.setValueAtTime(f0, t);
  if (p.flt?.env) {
    const fa = p.flt.a ?? 0.005;
    const peak = Math.min(f0 + p.flt.env, 19000);
    flt.frequency.linearRampToValueAtTime(peak, t + fa);
    flt.frequency.setTargetAtTime(Math.min(f0 + p.flt.env * (p.flt.s ?? 0), 19000), t + fa, (p.flt.d ?? 0.2) / 3 + 0.001);
  }

  // Amp envelope
  const { d, s } = p.amp;
  const r = p.amp.r * env.rel;
  const a0 = Math.max(0.001, p.amp.a * env.atk);
  const a = dur != null ? Math.min(a0, dur * 0.5) : a0;
  const peak = vel * (p.fold ? 1 : p.lvl ?? 0.25);
  const g = amp.gain;
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(peak, t + a);
  const dk = d * Math.pow(261.6 / f, p.amp.kt || 0); // amp.kt: high notes die away sooner (piano)
  g.setTargetAtTime(peak * s, t + a, dk / 3 + 0.001);

  for (const src of sources) src.start(t);
  const last = sources[sources.length - 1];
  last.onended = () => { amp.disconnect(); };

  const h = { end: Infinity, released: false };
  h.release = (rt) => {
    if (h.released) return;
    h.released = true;
    rt = Math.max(rt, ctx.currentTime);
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(rt);
    else { g.cancelScheduledValues(rt); g.setValueAtTime(g.value, rt); }
    g.setTargetAtTime(0, rt, r / 4 + 0.004);
    h.end = rt + r * 1.3 + 0.05;
    for (const src of sources) { try { src.stop(h.end); } catch { /* already stopped */ } }
  };
  h.kill = () => {
    const now = ctx.currentTime;
    h.released = false;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(now);
    else g.cancelScheduledValues(now);
    g.setTargetAtTime(0, now, 0.015);
    for (const src of sources) { try { src.stop(now + 0.08); } catch { /* ignore */ } }
    h.end = now + 0.08;
  };

  if (dur != null) {
    // Scheduled: simple chained release, no cancel needed.
    g.setTargetAtTime(0, t + dur, r / 4 + 0.004);
    h.released = true;
    h.end = t + dur + r * 1.3 + 0.05;
    for (const src of sources) src.stop(h.end);
  }
  return h;
}
