import { KITS } from './presets.js';

export const DRUM_ROWS = [
  { id: 'kick', name: 'Kick' },
  { id: 'snare', name: 'Trampet' },
  { id: 'clap', name: 'Alkış' },
  { id: 'hat', name: 'Hi-hat' },
  { id: 'open', name: 'Açık hat' },
  { id: 'tom', name: 'Tom' },
];

export const defaultRows = () => Object.fromEntries(DRUM_ROWS.map((r) => [r.id, { vol: 1, tune: 0, decay: 1 }]));

function noise(ctx, e, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = e.noise;
  s.start(t, Math.random() * 1.5);
  s.stop(t + dur);
  return s;
}

// Synthesised drum hit. e = Engine (noise buffer, gated reverb input).
// row = per-sound tweaks { vol, tune (semitones), decay (multiplier) }.
export function drumHit(ctx, e, kind, t, vel, kitId, out, pitch = 1, row) {
  const kit = KITS[kitId] || KITS['80s'];
  vel *= row?.vol ?? 1;
  pitch *= Math.pow(2, (row?.tune ?? 0) / 12);
  const dm = row?.decay ?? 1;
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
    case 'tom': {
      const dec = 0.38 * dm;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(210 * pitch, t);
      o.frequency.exponentialRampToValueAtTime(105 * pitch, t + 0.3 * dm);
      g.gain.setValueAtTime(vel * 0.8, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dec);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + dec + 0.02);
      const s = ctx.createGain(); s.gain.value = kit.gate * 0.6; g.connect(s).connect(e.gateIn);
      break;
    }
  }
}
