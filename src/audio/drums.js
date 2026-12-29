import { KITS } from './presets.js';

// like: which of the six basic sounds it moves on screen (backdrop, dots on the beat clips).
// Saved projects use the ids; the order is only how they are listed.
export const DRUM_ROWS = [
  { id: 'kick', name: 'Kick', cat: 'Kick', like: 'kick' },
  { id: 'kick2', name: 'Sert kick', cat: 'Kick', like: 'kick' },
  { id: 'sub', name: '808 bas', cat: 'Kick', like: 'kick' },
  { id: 'snare', name: 'Trampet', cat: 'Trampet', like: 'snare' },
  { id: 'snare2', name: 'Kuru trampet', cat: 'Trampet', like: 'snare' },
  { id: 'rim', name: 'Kenar vuruşu', cat: 'Trampet', like: 'snare' },
  { id: 'clap', name: 'Alkış', cat: 'Trampet', like: 'clap' },
  { id: 'snap', name: 'Parmak şıklatma', cat: 'Trampet', like: 'clap' },
  { id: 'hat', name: 'Hi-hat', cat: 'Zil', like: 'hat' },
  { id: 'open', name: 'Açık hat', cat: 'Zil', like: 'open' },
  { id: 'ride', name: 'Ride zili', cat: 'Zil', like: 'hat' },
  { id: 'crash', name: 'Crash zili', cat: 'Zil', like: 'open' },
  { id: 'rev', name: 'Ters zil', cat: 'Zil', like: 'open' },
  { id: 'tomhi', name: 'İnce tom', cat: 'Tom', like: 'tom' },
  { id: 'tom', name: 'Tom', cat: 'Tom', like: 'tom' },
  { id: 'tomlo', name: 'Kalın tom', cat: 'Tom', like: 'tom' },
  { id: 'dum', name: 'Darbuka düm', cat: 'Vurmalı', like: 'tom' },
  { id: 'tek', name: 'Darbuka tek', cat: 'Vurmalı', like: 'snare' },
  { id: 'conga', name: 'Konga', cat: 'Vurmalı', like: 'tom' },
  { id: 'bongo', name: 'Bongo', cat: 'Vurmalı', like: 'tom' },
  { id: 'shaker', name: 'Marakas', cat: 'Vurmalı', like: 'hat' },
  { id: 'tamb', name: 'Tef', cat: 'Vurmalı', like: 'hat' },
  { id: 'cowbell', name: 'Çan', cat: 'Vurmalı', like: 'snare' },
  { id: 'wood', name: 'Tahta blok', cat: 'Vurmalı', like: 'snare' },
  { id: 'zap', name: 'Lazer', cat: 'Vurmalı', like: 'snare' },
];
export const DRUM_CATS = { Kick: '#ff6f91', Trampet: '#ffb04f', Zil: '#3fe0e8', Tom: '#a98bff', Vurmalı: '#7cf29a' };
export const BASIC_DRUMS = ['kick', 'snare', 'clap', 'hat', 'open', 'tom'];
export const KICKS = new Set(['kick', 'kick2', 'sub']); // these push the pump

// A pattern: { drum id: one value per 1/16 step }, one or more whole bars long.
// Values: 0 nothing, 1 hit, 2 strong hit, 3 and 4: the same as two quick hits (1/32) in the step.
export const MAX_PAT_BARS = 8;
export const isStrong = (v) => v > 0 && v % 2 === 0;
export const isDouble = (v) => v > 2;
export const patLen = (pat) => pat.kick.length;
// Longer: what is there repeats, so it sounds the same until you change it. Shorter: the end is cut.
export function setPatLen(pat, len) {
  for (const id in pat) { const old = pat[id]; pat[id] = Array.from({ length: len }, (_, i) => old[i % old.length]); }
}

export const defaultRows = () => Object.fromEntries(DRUM_ROWS.map((r) => [r.id, { vol: 1, tune: 0, decay: 1 }]));

function noise(ctx, e, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = e.noise;
  s.loop = true; // a long cymbal may start near the end of the buffer
  s.start(t, Math.random() * 1.5);
  s.stop(t + dur);
  return s;
}

// Building blocks of the extra sounds: a tone falling from f0 to f1, and filtered noise.
function tone(ctx, out, t, type, f0, f1, sweep, vol, dec) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + sweep);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dec);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + dec + 0.02);
}
function hiss(ctx, e, out, t, type, freq, q, vol, dec, atk = 0) {
  const n = noise(ctx, e, t, atk + dec + 0.02), f = ctx.createBiquadFilter(), g = ctx.createGain();
  f.type = type; f.frequency.value = Math.min(16000, freq); f.Q.value = q;
  g.gain.setValueAtTime(atk ? 0.001 : vol, t);
  if (atk) g.gain.exponentialRampToValueAtTime(vol, t + atk);
  g.gain.exponentialRampToValueAtTime(0.001, t + atk + dec);
  n.connect(f).connect(g).connect(out);
}
// The ring of a cymbal or bell: square waves that don't fit together, without their low end.
function metal(ctx, out, t, freqs, cut, vol, dec) {
  const hp = ctx.createBiquadFilter(), g = ctx.createGain();
  hp.type = 'highpass'; hp.frequency.value = Math.min(16000, cut);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dec);
  for (const f of freqs) {
    const o = ctx.createOscillator();
    o.type = 'square'; o.frequency.value = f;
    o.connect(hp);
    o.start(t); o.stop(t + dec + 0.02);
  }
  hp.connect(g).connect(out);
}

// Synthesised drum hit. e = Engine (noise buffer, gated reverb input).
// row = per-sound tweaks { vol, tune (semitones), decay (multiplier) }.
export function drumHit(ctx, e, kind, t, vel, kitId, out, pitch = 1, row) {
  const kit = KITS[kitId] || KITS['80s'];
  vel *= row?.vol ?? 1;
  pitch *= Math.pow(2, (row?.tune ?? 0) / 12);
  const dm = row?.decay ?? 1;
  const T = (type, f0, f1, sweep, vol, dec) => tone(ctx, out, t, type, f0 * pitch, f1 * pitch, sweep, vol * vel, dec * dm);
  const H = (type, freq, q, vol, dec, atk) => hiss(ctx, e, out, t, type, freq * pitch, q, vol * vel, dec * dm, atk && atk * dm);
  const M = (freqs, cut, vol, dec) => metal(ctx, out, t, freqs.map((f) => f * pitch), cut * pitch, vol * vel, dec * dm);
  switch (kind) {
    case 'kick': {
      const [f0, f1, sweep, decay0] = kit.kick;
      const decay = decay0 * dm;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(f0 * pitch, t);
      o.frequency.exponentialRampToValueAtTime(f1 * pitch, t + sweep);
      g.gain.setValueAtTime(vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + decay);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + decay + 0.02);
      const c = noise(ctx, e, t, 0.012), hp = ctx.createBiquadFilter(), cg = ctx.createGain();
      hp.type = 'highpass'; hp.frequency.value = 2500; cg.gain.value = vel * 0.25;
      c.connect(hp).connect(cg).connect(out);
      break;
    }
    case 'snare': {
      const dec = kit.snare * dm;
      const n = noise(ctx, e, t, dec + 0.05), hp = ctx.createBiquadFilter(), g = ctx.createGain();
      hp.type = 'highpass'; hp.frequency.value = 1300 * pitch;
      g.gain.setValueAtTime(vel * 0.7, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dec);
      n.connect(hp).connect(g).connect(out);
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(kit.tone * pitch, t);
      o.frequency.exponentialRampToValueAtTime(kit.tone * 0.75 * pitch, t + 0.08);
      og.gain.setValueAtTime(vel * 0.55, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.1 * dm);
      o.connect(og).connect(out);
      o.start(t); o.stop(t + 0.1 * dm + 0.02);
      if (kit.gate > 0) { const s = ctx.createGain(); s.gain.value = kit.gate; g.connect(s).connect(e.gateIn); }
      break;
    }
    case 'clap': {
      const n = noise(ctx, e, t, 0.3 * dm + 0.05), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      bp.type = 'bandpass'; bp.frequency.value = 1150 * pitch; bp.Q.value = 0.9;
      const v = vel * 0.9;
      g.gain.setValueAtTime(0, t);
      for (let i = 0; i < 3; i++) {
        g.gain.setValueAtTime(v, t + i * 0.011);
        g.gain.exponentialRampToValueAtTime(v * 0.2, t + i * 0.011 + 0.009);
      }
      g.gain.setValueAtTime(v * 0.8, t + 0.034);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.034 + 0.19 * dm);
      n.connect(bp).connect(g).connect(out);
      if (kit.gate > 0) { const s = ctx.createGain(); s.gain.value = kit.gate * 0.8; g.connect(s).connect(e.gateIn); }
      break;
    }
    case 'hat':
    case 'open': {
      const dur = (kind === 'open' ? 0.3 : 0.045) * dm;
      const n = noise(ctx, e, t, dur + 0.02), hp = ctx.createBiquadFilter(), pk = ctx.createBiquadFilter(), g = ctx.createGain();
      hp.type = 'highpass'; hp.frequency.value = Math.min(16000, kit.hat * pitch);
      pk.type = 'peaking'; pk.frequency.value = Math.min(16000, 10000 * pitch); pk.gain.value = 6;
      g.gain.setValueAtTime(vel * 0.38, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      n.connect(hp).connect(pk).connect(g).connect(out);
      break;
    }
    case 'tomhi':
    case 'tomlo':
    case 'tom': {
      const dec = 0.38 * dm, f = kind === 'tomhi' ? 1.45 : kind === 'tomlo' ? 0.7 : 1;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(210 * f * pitch, t);
      o.frequency.exponentialRampToValueAtTime(105 * f * pitch, t + 0.3 * dm);
      g.gain.setValueAtTime(vel * 0.8, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dec);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + dec + 0.02);
      const s = ctx.createGain(); s.gain.value = kit.gate * 0.6; g.connect(s).connect(e.gateIn);
      break;
    }
    case 'kick2': T('triangle', 260, 52, 0.05, 0.95, 0.26); H('bandpass', 3200, 0.8, 0.5, 0.02); break;
    case 'sub': T('sine', 130, 46, 0.07, 0.95, 1.1); break;
    case 'snare2': T('triangle', 260, 190, 0.04, 0.6, 0.07); H('bandpass', 2600, 0.6, 0.95, 0.09); break;
    case 'rim': T('triangle', 1750, 1650, 0.02, 0.5, 0.035); T('square', 480, 470, 0.02, 0.18, 0.025); H('highpass', 3000, 0.7, 0.25, 0.02); break;
    case 'snap': H('bandpass', 2300, 3.5, 1.5, 0.09, 0.004); T('sine', 1500, 1100, 0.03, 0.18, 0.04); break;
    case 'ride': M([3140, 4260, 5380, 6890], 5200, 0.075, 0.75); H('highpass', 8500, 0.7, 0.12, 0.35); break;
    case 'crash': H('highpass', 4800, 0.7, 0.42, 1.5); M([2470, 3710, 4930, 6130], 4200, 0.05, 0.9); break;
    case 'rev': H('highpass', 4800, 0.7, 0.42, 0.04, 0.9); break;
    case 'dum': T('sine', 135, 82, 0.09, 1, 0.42); T('triangle', 320, 170, 0.03, 0.25, 0.05); H('lowpass', 900, 0.7, 0.3, 0.03); break;
    case 'tek': T('triangle', 830, 760, 0.02, 0.45, 0.07); T('sine', 1420, 1380, 0.02, 0.25, 0.05); H('bandpass', 4200, 1, 0.55, 0.035); break;
    case 'conga': T('sine', 225, 196, 0.05, 0.85, 0.26); H('bandpass', 1500, 1, 0.3, 0.02); break;
    case 'bongo': T('sine', 430, 385, 0.03, 0.7, 0.13); H('bandpass', 2400, 1, 0.3, 0.015); break;
    case 'shaker': H('highpass', 6200, 0.7, 0.3, 0.06, 0.025); break;
    case 'tamb': M([5230, 6890, 8310], 6500, 0.06, 0.16); H('highpass', 8000, 0.7, 0.28, 0.12); break;
    case 'cowbell': M([562, 845], 480, 0.17, 0.3); break;
    case 'wood': T('sine', 1080, 1010, 0.02, 0.75, 0.065); T('triangle', 2150, 2050, 0.02, 0.15, 0.03); break;
    case 'zap': T('sawtooth', 2800, 90, 0.16, 0.32, 0.2); break;
  }
}
