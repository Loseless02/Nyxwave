import { makeIR } from './fx.js';

// Effects a signal passes through one after the other. A channel and a note group each have a
// Chain of them; one that is turned off has no nodes at all, so it costs nothing.
export const toneHz = (v) => 150 * Math.pow(2, v * 7);
export const ECHO_TIMES = { '1/8': 0.5, '3/16': 0.75, '1/4': 1, '1/2': 2 };
// Speed of the beat-synced movements (Titreme, Kesik, Vahvah), in cycles per beat.
export const MOD_RATES = { '1/1': 0.25, '1/2': 0.5, '1/4': 1, '1/8': 2, '1/16': 4 };

// Drive + lo-fi share one waveshaper curve.
export function colorCurve(drive, lofi) {
  if (drive <= 0.001 && lofi <= 0.001) return null;
  const n = 2048, c = new Float32Array(n);
  const k = 1 + drive * 12, norm = Math.tanh(k);
  const steps = lofi > 0.001 ? Math.round(6 + Math.pow(1 - lofi, 2) * 56) : 0; // fewer than 6 steps would silence soft notes
  for (let i = 0; i < n; i++) {
    let x = (i / (n - 1)) * 2 - 1;
    if (drive > 0.001) x = Math.tanh(k * x) / norm;
    if (steps) x = Math.round(x * steps) / steps;
    c[i] = x;
  }
  return c;
}

const on = (v) => (v || 0) > 0.001;
const biquad = (c, type, f, q = 0.7) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
const gainOf = (c, v = 1) => { const g = c.createGain(); g.gain.value = v; return g; };

// An oscillator that moves a parameter. sync(t) starts its cycle over, on the beat.
function lfo(c, type, rate, targets) {
  const outs = targets.map(([param, depth]) => { const g = gainOf(c, depth); g.connect(param); return g; });
  let o = null, r = rate;
  const begin = (t) => {
    const n = c.createOscillator();
    n.type = type; n.frequency.value = r;
    outs.forEach((g) => n.connect(g));
    n.start(t);
    if (o) o.stop(t);
    o = n;
  };
  begin(c.currentTime);
  return { sync: begin, depth: outs.map((g) => g.gain), rate: (v) => { if (v !== r) { r = v; o.frequency.value = v; } }, stop: () => o.stop() };
}

// name -> { on(settings), make(ctx) -> { in, out, set(settings, to, bps), sync?, stop? } }
// `to(param, value)` jumps when the effect has just been added and glides after that.
const FX = {
  tone: {
    on: (s) => (s.tone ?? 1) < 0.999,
    make: (c) => { const f = biquad(c, 'lowpass', 20000, 0.5); return { in: f, out: f, set: (s, to) => to(f.frequency, toneHz(s.tone)) }; },
  },
  cut: {
    on: (s) => on(s.cut),
    make: (c) => { const f = biquad(c, 'highpass', 20, 0.7); return { in: f, out: f, set: (s, to) => to(f.frequency, 25 * 2 ** (s.cut * 6.5)) }; },
  },
  color: {
    on: (s) => on(s.drive) || on(s.lofi),
    make: (c) => {
      const w = c.createWaveShaper();
      let key = '';
      return { in: w, out: w, set: (s) => { const k = `${s.drive}|${s.lofi}`; if (k !== key) { key = k; w.curve = colorCurve(s.drive || 0, s.lofi || 0); } } };
    },
  },
  eq: {
    on: (s) => !!(s.eqLo || s.eqMid || s.eqHi),
    make: (c) => {
      const lo = biquad(c, 'lowshelf', 180), mid = biquad(c, 'peaking', 1100, 0.8), hi = biquad(c, 'highshelf', 4500);
      lo.connect(mid).connect(hi);
      return { in: lo, out: hi, set: (s, to) => { to(lo.gain, s.eqLo || 0); to(mid.gain, s.eqMid || 0); to(hi.gain, s.eqHi || 0); } };
    },
  },
  comp: {
    on: (s) => on(s.comp),
    make: (c) => {
      const d = c.createDynamicsCompressor();
      d.knee.value = 8; d.attack.value = 0.004; d.release.value = 0.14;
      return { in: d, out: d, set: (s, to) => { to(d.threshold, -8 - 28 * s.comp); to(d.ratio, 2 + 8 * s.comp); } };
    },
  },
  wah: {
    on: (s) => on(s.wah),
    make: (c) => {
      const f = biquad(c, 'lowpass', 900, 5), o = lfo(c, 'sine', 1, [[f.detune, 0]]);
      return { in: f, out: f, sync: o.sync, stop: o.stop, set: (s, to, bps) => {
        o.rate(bps * (MOD_RATES[s.modRate] ?? 2));
        to(o.depth[0], 2400 * s.wah); to(f.frequency, 900 + 1800 * (1 - s.wah));
      } };
    },
  },
  phaser: {
    on: (s) => on(s.phaser),
    make: (c) => {
      const i = gainOf(c), out = gainOf(c), wet = gainOf(c, 0), fb = gainOf(c, 0);
      const stages = [320, 640, 1200, 2300].map((f) => biquad(c, 'allpass', f, 0.6));
      stages.reduce((a, b) => a.connect(b), i).connect(wet).connect(out);
      i.connect(out);
      const back = c.createDelay(0.05); back.delayTime.value = 0.003;
      stages[3].connect(back).connect(fb).connect(stages[0]);
      const o = lfo(c, 'sine', 0.35, stages.map((b) => [b.detune, 1500]));
      return { in: i, out, stop: () => { o.stop(); fb.disconnect(); }, set: (s, to) => { to(wet.gain, s.phaser); to(fb.gain, 0.55 * s.phaser); to(out.gain, 1 - 0.3 * s.phaser); } };
    },
  },
  flanger: {
    on: (s) => on(s.flanger),
    make: (c) => {
      const i = gainOf(c), out = gainOf(c), wet = gainOf(c, 0), fb = gainOf(c, 0), d = c.createDelay(0.05);
      d.delayTime.value = 0.0045;
      i.connect(out); i.connect(d); d.connect(wet).connect(out); d.connect(fb).connect(d);
      const o = lfo(c, 'sine', 0.22, [[d.delayTime, 0.0035]]);
      return { in: i, out, stop: () => { o.stop(); fb.disconnect(); }, set: (s, to) => { to(wet.gain, s.flanger); to(fb.gain, 0.72 * s.flanger); to(out.gain, 1 - 0.35 * s.flanger); } };
    },
  },
  vib: {
    on: (s) => on(s.vib),
    make: (c) => {
      const d = c.createDelay(0.05); d.delayTime.value = 0.006;
      const o = lfo(c, 'sine', 5.4, [[d.delayTime, 0]]);
      return { in: d, out: d, stop: o.stop, set: (s, to) => to(o.depth[0], 0.0016 * s.vib) };
    },
  },
  trem: {
    on: (s) => on(s.trem),
    make: (c) => {
      const g = gainOf(c), o = lfo(c, 'triangle', 1, [[g.gain, 0]]);
      return { in: g, out: g, sync: o.sync, stop: o.stop, set: (s, to, bps) => { o.rate(bps * (MOD_RATES[s.modRate] ?? 2)); to(g.gain, 1 - 0.45 * s.trem); to(o.depth[0], 0.45 * s.trem); } };
    },
  },
  gate: { // on for the first half of every cycle, silent for the second: a rhythm out of a held chord
    on: (s) => on(s.gate),
    make: (c) => {
      const g = gainOf(c), soft = biquad(c, 'lowpass', 70, 0.5), o = lfo(c, 'square', 1, [[soft, 1]]), depth = gainOf(c, 0);
      soft.connect(depth).connect(g.gain);
      return { in: g, out: g, sync: o.sync, stop: o.stop, set: (s, to, bps) => { o.rate(bps * (MOD_RATES[s.modRate] ?? 2)); to(g.gain, 1 - 0.5 * s.gate); to(depth.gain, 0.5 * s.gate); } };
    },
  },
  width: { // mid / side: below the middle narrower down to mono, above it wider
    on: (s) => Math.abs((s.width ?? 0.5) - 0.5) > 0.005,
    make: (c) => {
      const i = gainOf(c), sp = c.createChannelSplitter(2), out = c.createChannelMerger(2);
      i.channelCount = 2; i.channelCountMode = 'explicit';
      i.connect(sp);
      const cross = [[0, 0], [1, 1], [0, 1], [1, 0]].map(([a, b]) => { const g = gainOf(c, a === b ? 1 : 0); sp.connect(g, a); g.connect(out, 0, b); return g; });
      return { in: i, out, set: (s, to) => { const w = 2 * s.width; cross.forEach((g, k) => to(g.gain, k < 2 ? (1 + w) / 2 : (1 - w) / 2)); } };
    },
  },
  // the last three are for note groups; a channel has its own chorus, echo and reverb sends
  chorus: {
    on: (s) => on(s.chorus),
    make: (c) => {
      const i = gainOf(c), out = gainOf(c), wet = gainOf(c, 0), os = [];
      i.connect(out); wet.connect(out);
      for (const [dt, rate, pan] of [[0.012, 0.31, -0.8], [0.019, 0.47, 0.8]]) {
        const d = c.createDelay(0.05), p = c.createStereoPanner();
        d.delayTime.value = dt; p.pan.value = pan;
        i.connect(d).connect(p).connect(wet);
        os.push(lfo(c, 'sine', rate, [[d.delayTime, 0.0028]]));
      }
      return { in: i, out, stop: () => os.forEach((o) => o.stop()), set: (s, to) => to(wet.gain, 0.9 * s.chorus) };
    },
  },
  echo: {
    on: (s) => on(s.echo),
    make: (c) => {
      const i = gainOf(c), out = gainOf(c), send = gainOf(c, 0), lp = biquad(c, 'lowpass', 3400), dl = c.createDelay(3), dr = c.createDelay(3);
      const fb = gainOf(c, 0.38), m = c.createChannelMerger(2);
      i.connect(out); i.connect(send).connect(lp).connect(dl).connect(dr).connect(fb).connect(lp);
      dl.connect(m, 0, 0); dr.connect(m, 0, 1); m.connect(out);
      return { in: i, out, stop: () => fb.disconnect(), set: (s, to, bps) => { to(send.gain, 0.6 * s.echo); for (const d of [dl, dr]) to(d.delayTime, Math.min(2.9, ECHO_TIMES['3/16'] / bps)); } };
    },
  },
  space: {
    on: (s) => on(s.space),
    make: (c) => {
      const i = gainOf(c), out = gainOf(c), wet = gainOf(c, 0), hp = biquad(c, 'highpass', 220), conv = c.createConvolver();
      conv.buffer = groupIR(c);
      i.connect(out); i.connect(hp).connect(conv).connect(wet).connect(out);
      return { in: i, out, set: (s, to) => to(wet.gain, s.space * 0.9) };
    },
  },
};
const IRS = new WeakMap(); // every group reverb of a context shares one impulse response
const groupIR = (c) => { if (!IRS.has(c)) IRS.set(c, makeIR(c, 2.2, 2.6)); return IRS.get(c); };

export const CHANNEL_FX = ['cut', 'eq', 'comp', 'wah', 'phaser', 'flanger', 'vib', 'trem', 'gate', 'width'];
export const GROUP_FX = ['tone', 'cut', 'color', 'wah', 'phaser', 'chorus', 'trem', 'gate', 'echo', 'space'];

export class Chain {
  constructor(ctx, names) {
    this.ctx = ctx; this.names = names;
    this.in = ctx.createGain(); this.out = ctx.createGain();
    this.in.connect(this.out);
    this.live = new Map(); // name -> nodes
  }

  // s: settings ({ phaser: 0.4, ... }), bps: beats per second
  update(s, bps) {
    const now = this.ctx.currentTime;
    this.s = s;
    const turned = this.rate !== s.modRate; // a new speed also starts on the beat
    this.rate = s.modRate;
    let rewire = false;
    for (const name of this.names) {
      const def = FX[name];
      let fx = this.live.get(name);
      if (!def.on(s)) {
        if (fx) { this.live.delete(name); fx.stop?.(); fx.out.disconnect(); rewire = true; }
        continue;
      }
      const fresh = !fx;
      if (fresh) { fx = def.make(this.ctx); this.live.set(name, fx); rewire = true; }
      fx.set(s, (param, v) => { if (fresh) param.value = v; else param.setTargetAtTime(v, now, 0.03); }, bps);
      if ((fresh || turned) && fx.sync && this.origin != null) { // turned on while playing: in step from the next bar
        const bar = 4 / bps;
        fx.sync(this.origin + Math.ceil(Math.max(0, now - this.origin) / bar) * bar);
      }
    }
    if (!rewire) return;
    let last = this.in;
    last.disconnect();
    for (const name of this.names) {
      const fx = this.live.get(name);
      if (!fx) continue;
      if (last !== this.in) last.disconnect();
      last.connect(fx.in);
      last = fx.out;
    }
    if (last !== this.in) last.disconnect();
    last.connect(this.out);
  }

  sync(t) { this.origin = t; for (const fx of this.live.values()) fx.sync?.(t); }
  dispose() { for (const fx of this.live.values()) fx.stop?.(); this.live.clear(); this.in.disconnect(); this.out.disconnect(); }
}
