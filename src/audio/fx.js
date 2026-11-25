// Effect building blocks: impulse responses, saturation, noise, pitch shifter.

export function makeIR(ctx, sec, decayPow, gated = false) {
  const sr = ctx.sampleRate, len = Math.floor(sr * sec);
  const b = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const dta = b.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const x = i / len;
      const env = gated ? (x < 0.8 ? 1 - 0.35 * x : Math.max(0, (1 - x) / 0.2) * 0.72) : Math.pow(1 - x, decayPow);
      // darken over time: one-pole lowpass with falling coefficient
      const a = 0.85 - 0.65 * x;
      y += a * ((Math.random() * 2 - 1) - y);
      dta[i] = y * env;
    }
  }
  return b;
}

export function satCurve(amount) {
  const k = 1 + amount * 6, n = 2048, c = new Float32Array(n), norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  return c;
}

export function noiseBuffer(ctx, sec = 2) {
  const len = Math.floor(ctx.sampleRate * sec);
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

// Delay-line pitch shifter (two crossfaded modulated delays).
const BUF = 0.1, FADE = 0.05;

function delayRamp(ctx, up) {
  const len = Math.floor(BUF * ctx.sampleRate);
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const p = b.getChannelData(0);
  for (let i = 0; i < len; i++) p[i] = up ? (len - i) / len : i / len;
  return b;
}
function fadeRamp(ctx) {
  const len = Math.floor(BUF * ctx.sampleRate), fl = FADE * ctx.sampleRate;
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const p = b.getChannelData(0);
  for (let i = 0; i < len; i++) {
    p[i] = i < fl ? Math.sqrt(i / fl) : i >= len - fl ? Math.sqrt(1 - (i - (len - fl)) / fl) : 1;
  }
  return b;
}

export function pitchShifter(ctx) {
  const input = ctx.createGain(), output = ctx.createGain();
  const down = delayRamp(ctx, false), up = delayRamp(ctx, true), fade = fadeRamp(ctx);
  const mk = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; return s; };
  const m1 = mk(down), m2 = mk(down), m3 = mk(up), m4 = mk(up);
  const g1 = ctx.createGain(), g2 = ctx.createGain(), g3 = ctx.createGain(), g4 = ctx.createGain();
  const mod1 = ctx.createGain(), mod2 = ctx.createGain();
  const d1 = ctx.createDelay(1), d2 = ctx.createDelay(1);
  m1.connect(g1); m2.connect(g2); m3.connect(g3); m4.connect(g4);
  g1.connect(mod1); g3.connect(mod1); g2.connect(mod2); g4.connect(mod2);
  mod1.connect(d1.delayTime); mod2.connect(d2.delayTime);
  const f1 = mk(fade), f2 = mk(fade);
  const mix1 = ctx.createGain(), mix2 = ctx.createGain();
  mix1.gain.value = 0; mix2.gain.value = 0;
  f1.connect(mix1.gain); f2.connect(mix2.gain);
  input.connect(d1); input.connect(d2);
  d1.connect(mix1); d2.connect(mix2);
  mix1.connect(output); mix2.connect(output);
  const t = ctx.currentTime + 0.05, t2 = t + BUF - FADE;
  m1.start(t); m2.start(t2); m3.start(t); m4.start(t2); f1.start(t); f2.start(t2);
  const srcs = [m1, m2, m3, m4, f1, f2];

  const set = (semi) => {
    const r = Math.pow(2, semi / 12);
    const isUp = r > 1;
    const mult = isUp ? 2 * (r - 1) : 2 * (1 - r);
    g1.gain.value = g2.gain.value = isUp ? 0 : 1;
    g3.gain.value = g4.gain.value = isUp ? 1 : 0;
    const dt = 0.5 * BUF * mult;
    mod1.gain.value = dt; mod2.gain.value = dt;
  };
  set(0);
  return { input, output, set, stop: () => srcs.forEach((s) => { try { s.stop(); } catch { /* */ } }) };
}
