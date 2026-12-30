import { resolveChord, SCALES, mod12, inScale } from './theory.js';
import { trackBars } from '../audio/transport.js';

// Degrees are 0-based scale degrees (0 = i/I).
export const PROGRESSIONS = [
  { name: 'Gece Sürüşü', degs: [0, 5, 2, 6] },
  { name: 'Neon Yağmur', degs: [0, 6, 5, 6] },
  { name: 'Kayıp Şehir', degs: [5, 6, 0, 0] },
  { name: 'Gün Batımı', degs: [0, 3, 5, 4] },
  { name: 'Uzak Sinyal', degs: [0, 2, 6, 3] },
  { name: 'Hatıra', degs: [5, 3, 0, 6] },
];

export const STYLES = [
  { id: 'calm', name: 'Sakin' },
  { id: 'drive', name: 'Sürüş' },
  { id: 'fast', name: 'Hızlı' },
];

const DRUMS = {
  calm: { kick: [0, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  drive: { kick: [0, 4, 8, 12], snare: [4, 12], clap: [4, 12], hat: [2, 6, 10, 14], open: [] },
  fast: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], open: [14] },
};

// Bars to write: as many as the longest channel plays.
const fillBars = (p) => Math.max(...p.tracks.map((t) => trackBars(p, t)));

export function applyProgression(project, degs) {
  project.chords = Array.from({ length: fillBars(project) }, (_, i) => ({ deg: degs[i % degs.length] }));
}

export function randomProgression() {
  const starts = [[0], [5], [0]];
  const pool = [0, 2, 3, 4, 5, 6];
  const p = [...starts[Math.floor(Math.random() * starts.length)]];
  while (p.length < 4) {
    const c = pool[Math.floor(Math.random() * pool.length)];
    if (c !== p[p.length - 1]) p.push(c);
  }
  return p;
}

// Closest voicing of a chord to the previous one (smooth voice leading).
function voice(ch, prev) {
  const tones = ch.ints.map((i) => ch.root + i);
  const cands = [];
  for (let inv = 0; inv < tones.length; inv++) {
    for (const base of [48, 60]) {
      const v = tones.map((t, k) => base + mod12(t) + (k < inv ? 12 : 0)).sort((a, b) => a - b);
      // keep notes ascending from the inversion's bass
      cands.push(v);
    }
  }
  let best = null, bestCost = Infinity;
  for (const v of cands) {
    if (v[0] < 52 || v[v.length - 1] > 79) continue;
    const cost = prev && prev.length === v.length
      ? v.reduce((s, n, i) => s + Math.abs(n - prev[i]), 0)
      : Math.abs(v.reduce((a, b) => a + b, 0) / v.length - 64);
    if (cost < bestCost) { bestCost = cost; best = v; }
  }
  return best || tones.map((t) => 60 + mod12(t));
}

const track = (p, id) => p.tracks.find((t) => t.id === id) || { notes: [] }; // a deleted channel: nothing to fill

// Fill pad, bass, arp (and drums) from the chord strip. onlyBar: refill just that bar.
export function autoFill(project, style, onlyBar = null) {
  let [pad, bass, arp] = ['pad', 'bass', 'arp'].map((id) => track(project, id));
  const drums = project.tracks.find((t) => t.kind === 'drums');
  if (onlyBar == null) { pad.notes = []; bass.notes = []; arp.notes = []; }
  else {
    const a = onlyBar * 16, z = a + 16;
    // a channel with a note group in this bar is left as it is
    [pad, bass, arp] = [pad, bass, arp].map((t) => (t.notes.some((n) => n.g && n.s >= a && n.s < z) ? { notes: [] } : t));
    for (const t of [pad, bass, arp]) t.notes = t.notes.filter((n) => n.s < a || n.s >= z);
  }
  let prev = null;
  for (let b = 0, bars = fillBars(project); b < bars; b++) {
    const ch = resolveChord(project, project.chords[b]);
    if (!ch) { prev = null; continue; }
    const s0 = b * 16;
    const v = voice(ch, prev);
    prev = v;
    if (onlyBar != null && b !== onlyBar) continue;
    for (const p of v) pad.notes.push({ s: s0, l: 16, p, v: 0.7 });

    let root = 36 + ch.root;
    if (root > 43) root -= 12;
    if (style === 'calm') {
      bass.notes.push({ s: s0, l: 8, p: root, v: 0.85 }, { s: s0 + 8, l: 8, p: root, v: 0.75 });
    } else if (style === 'drive') {
      for (let i = 0; i < 16; i += 2) bass.notes.push({ s: s0 + i, l: 2, p: root, v: i % 4 === 0 ? 0.9 : 0.7 });
    } else {
      for (let i = 0; i < 16; i++) bass.notes.push({ s: s0 + i, l: 1, p: root + (i % 2 ? 12 : 0), v: i % 4 === 0 ? 0.9 : 0.65 });
    }

    const pool = [...v.map((n) => n + 12), v[0] + 24, v[1] + 24].sort((a, b) => a - b);
    const seq = style === 'fast' ? [...pool, ...pool.slice(1, -1).reverse()] : pool;
    const stepLen = style === 'calm' ? 2 : 1;
    for (let i = 0, k = 0; i < 16; i += stepLen, k++) {
      arp.notes.push({ s: s0 + i, l: stepLen, p: seq[k % seq.length], v: i % 4 === 0 ? 0.75 : 0.55 });
    }
  }
  if (onlyBar == null) for (const t of [pad, bass, arp]) t.notes = t.notes.filter((n) => n.s < trackBars(project, t) * 16);
  // the drum grid is Melodi's beat; in Şarkı mode the drums are beat clips, left as they are
  if (onlyBar == null && project.mode !== 'song') setDrumStyle(drums, style);
}

export function setDrumStyle(drums, style) {
  const pat = DRUMS[style] || DRUMS.drive;
  for (const [row, old] of Object.entries(drums.pattern)) {
    drums.pattern[row] = old.map((_, i) => (pat[row]?.includes(i % 16) ? (row === 'kick' && i % 16 === 0 ? 2 : 1) : 0));
  }
}

const RHYTHMS = [
  [[0, 3], [3, 3], [6, 2], [8, 6]],
  [[0, 2], [2, 2], [4, 4], [10, 2], [12, 4]],
  [[0, 4], [4, 2], [6, 2], [8, 8]],
  [[2, 2], [4, 2], [6, 4], [12, 4]],
  [[0, 6], [6, 2], [8, 2], [10, 2], [12, 4]],
];

// Simple melody idea for the lead track: a motif, repeated and varied over the chords.
export function melodyIdea(project) {
  const lead = track(project, 'lead');
  const { key, scale } = project;
  const steps = SCALES[scale].steps;
  const near = (target, pcs) => {
    let best = target, d = 99;
    for (let m = 64; m <= 86; m++) {
      if (!pcs.includes(mod12(m))) continue;
      if (Math.abs(m - target) < d) { d = Math.abs(m - target); best = m; }
    }
    return best;
  };
  const rA = RHYTHMS[Math.floor(Math.random() * RHYTHMS.length)];
  const rB = RHYTHMS[Math.floor(Math.random() * RHYTHMS.length)];
  const contour = Array.from({ length: 8 }, () => Math.floor(Math.random() * 5) - 2);
  lead.notes = [];
  let pitch = 72 + key % 12;
  const bars = trackBars(project, lead);
  for (let b = 0; b < bars; b++) {
    const ch = resolveChord(project, project.chords[b]);
    const chordPcs = ch ? ch.ints.map((i) => mod12(ch.root + i)) : steps.map((s) => mod12(key + s));
    const scalePcs = steps.map((s) => mod12(key + s));
    const rhythm = b % 4 === 3 ? rB : rA;
    rhythm.forEach(([s, l], i) => {
      const strong = s % 4 === 0;
      const target = pitch + contour[(i + (b % 2) * 3) % contour.length] * 2;
      let p = near(target, strong ? chordPcs : scalePcs);
      if (b === bars - 1 && i === rhythm.length - 1) p = near(pitch, [mod12(key)]);
      if (!inScale(p, key, scale)) p = near(p, scalePcs);
      lead.notes.push({ s: b * 16 + s, l, p, v: strong ? 0.85 : 0.72 });
      pitch = p;
    });
    if (pitch > 82) pitch -= 5;
    if (pitch < 66) pitch += 5;
  }
}
