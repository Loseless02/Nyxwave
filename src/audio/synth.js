import { mtof } from '../music/theory.js';

export const silentVoice = () => ({ end: 0, released: true, release() {}, kill() {} });

// Sampler voice: plays a user sample pitched from its root note.
// opts: { root, oneShot (play to the end, ignore note length), loop }
export function sampleVoice(ctx, buf, midi, t, dur, vel, out, detune = 0, env = { atk: 1, rel: 1 }, opts = {}) {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const cents = (midi - (opts.root ?? 60)) * 100 + detune;
  src.detune.value = cents;
  src.loop = !!opts.loop && !opts.oneShot;
  const g = ctx.createGain();
  g.gain.value = 0;
  src.connect(g).connect(out);
  const a = 0.002 + 0.02 * env.atk * env.atk;
  const r = 0.05 + 0.12 * env.rel * env.rel;
  const peak = vel * 0.9;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  src.start(t);
  const natural = t + buf.duration / Math.pow(2, cents / 1200);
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
export function synthVoice(ctx, p, midi, t, dur, vel, out, detune = 0, env = { atk: 1, rel: 1 }) {
  const f = mtof(midi);
  const amp = ctx.createGain();
  amp.gain.value = 0;
  const flt = ctx.createBiquadFilter();
  flt.type = 'lowpass';
  flt.Q.value = p.flt?.q ?? 0.5;
  flt.connect(amp);
  amp.connect(out);

  const sources = [];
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
      osc.type = o.t;
      const of = f * Math.pow(2, o.o || 0);
      osc.frequency.value = of;
      const spread = n > 1 ? (i / (n - 1) - 0.5) * 2 : 0;
      osc.detune.value = (o.d || 0) + spread * (o.spread || 0) + detune;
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
  const peak = vel * (p.lvl ?? 0.25);
  const g = amp.gain;
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(peak, t + a);
  g.setTargetAtTime(peak * s, t + a, d / 3 + 0.001);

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
