import { DRUM_ROWS, defaultRows, MAX_PAT_BARS } from './audio/drums.js';
import { applyProgression, autoFill, PROGRESSIONS } from './music/generate.js';
import { regroup } from './music/groups.js';

const KEY = 'nyxwave.project.v1';
// Which Nyxwave window this is: "main", or a second one from Dosya › Yeni pencere ("view-N";
// in a browser, ?w=N). A second window keeps its project in sessionStorage (its own, gone
// when it closes), so it never overwrites what the main window brings back on the next start.
const LABEL = (() => {
  try { return window.__TAURI__?.window?.getCurrentWindow?.().label || (new URLSearchParams(location.search).get('w') ? 'view' : 'main'); } catch { return 'main'; }
})();
export const IS_MAIN = LABEL === 'main';
export const WINDOW_NO = IS_MAIN ? 1 : +(LABEL.match(/\d+/)?.[0] || 2);
export const projectStore = () => { try { return IS_MAIN ? localStorage : sessionStorage; } catch { return null; } };
// A song can run to 999 bars (about half an hour at 120 BPM); past that a WAV export would need
// gigabytes of memory.
export const MAX_BARS = 999;
export const BAR_CHOICES = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64];
export const SONG_BAR_CHOICES = [96, 128, 192, 256, 384, 512, 768, 999];

// Per-channel effect defaults (every channel gets the same set of controls).
const FX = {
  res: 0, drive: 0, lofi: 0, chorus: 0, spaceType: 'hall', echoTime: '3/16', echoFb: 0.35,
  atk: 0.5, rel: 0.5, orbit: 0, mirror: false,
  // the sound itself: octave, fine tuning (cents), thickness (extra voices), glide between notes
  oct: 0, fine: 0, uni: 0, glide: 0,
  // insert effects (audio/inserts.js); eq in dB, width 0.5 = as recorded
  cut: 0, eqLo: 0, eqMid: 0, eqHi: 0, comp: 0, width: 0.5,
  phaser: 0, flanger: 0, vib: 0, trem: 0, gate: 0, wah: 0, modRate: '1/8',
};

export const FX_DEFAULTS = FX;

const synth = (id, name, preset, color, mix) => ({
  id, name, kind: 'synth', preset, color, mute: false, solo: false, notes: [], ...FX, ...mix,
});

export function newProject(demo = true) {
  const p = {
    v: 1, bpm: 100, key: 9, scale: 'minor', bars: 8, swing: 0, seventh: false,
    master: { vol: 0.8, pump: 0.35, slow: 1, warmth: 0.3, spatial: 'stereo' },
    chords: Array(8).fill(null),
    loop: null, // { a, b, on }: play range on the ruler, in steps
    // 'loop' (Melodi: everything repeats) or 'song' (Şarkı: plays through once). The mode you're
    // not in waits in `other`; in song mode the drums come from beat clips in `beats`.
    mode: 'loop',
    beats: [],
    other: emptyPart('song'),
    tracks: [
      // pos: x = left/right, y = down/up, z = front(-)/back(+), all -1..1
      synth('lead', 'Melodi', 'neonLead', '#FFE7B0', { vol: 0.75, tone: 0.85, space: 0.35, echo: 0.3, pos: { x: 0, y: 0.15, z: 0.55 } }),
      synth('pad', 'Pad', 'superSaw', '#FFB04F', { vol: 0.6, tone: 0.72, space: 0.5, echo: 0.1, chorus: 0.25, mirror: true, pos: { x: 0.6, y: 0.1, z: 0.35 } }),
      synth('bass', 'Bas', 'sawBass', '#FF5D7D', { vol: 0.75, tone: 0.62, space: 0.04, echo: 0, spaceType: 'room', mirror: true, pos: { x: 0.3, y: 0.7, z: 0 } }),
      synth('arp', 'Arp', 'pluck', '#3FE0E8', { vol: 0.55, tone: 0.75, space: 0.35, echo: 0.35, pos: { x: 0.45, y: 0.2, z: 0.1 } }),
      {
        id: 'drums', name: 'Davul', kind: 'drums', kit: '80s', color: '#A98BFF', mute: false, solo: false,
        vol: 0.8, tone: 1, space: 0.1, echo: 0, ...FX, spaceType: 'room', pos: { x: 0, y: -0.1, z: -0.35 },
        pattern: normPattern(null),
        rows: defaultRows(),
      },
      {
        id: 'voice', name: 'Vokal', kind: 'voice', color: '#A6E83A', mute: false, solo: false,
        vol: 0.85, tone: 1, space: 0.3, echo: 0.15, ...FX, pos: { x: 0, y: 0, z: -0.55 },
        startBar: 0, pitch: 0, char: 'clean', clean: true,
      },
      // Plays any sound the user imports, pitched across the keyboard (preset 'smp:<id>').
      synth('smp', 'Sample', 'smp:', '#F2A2FF', { vol: 0.75, tone: 1, space: 0.25, echo: 0.1, root: 60, oneShot: false, loop: false, pos: { x: -0.5, y: 0, z: -0.1 } }),
    ],
  };
  if (demo) {
    applyProgression(p, PROGRESSIONS[0].degs);
    autoFill(p, 'drive');
  }
  return p;
}

// Bring older/foreign files up to the current shape.
export function normalize(p) {
  const base = newProject(false);
  const out = { ...base, ...p, master: { ...base.master, ...(p.master || {}) } };
  // Saved order is kept; channels added by the user (Melodi 2, ...) are filled in from the
  // channel they were copied from; built-in channels missing from the file get their default spot.
  const known = new Map(base.tracks.map((bt) => [bt.id, bt]));
  const seen = new Set();
  out.tracks = [];
  for (const t of p.tracks || []) {
    if (!t || seen.has(t.id) || !(known.has(t.id) || (t.kind === 'synth' && t.base && known.has(t.base)))) continue;
    seen.add(t.id);
    const bt = known.get(t.id) || known.get(t.base);
    const nt = { ...bt, ...t, pos: { ...bt.pos, ...(t.pos || {}) } };
    if (bt.rows) nt.rows = Object.fromEntries(Object.entries(bt.rows).map(([k, v]) => [k, { ...v, ...(t.rows?.[k] || {}) }]));
    if (bt.pattern) nt.pattern = normPattern(t.pattern);
    if (t.own) nt.own = { on: !!t.own.on, bars: Math.max(1, Math.min(MAX_BARS, Math.round(+t.own.bars) || 4)) };
    out.tracks.push(nt);
  }
  // built-in channels the user deleted stay deleted (p.removed)
  const removed = new Set((p.removed || []).filter((id) => !seen.has(id) && known.get(id)?.kind === 'synth' && id !== 'smp'));
  base.tracks.forEach((bt, i) => { if (!seen.has(bt.id) && !removed.has(bt.id)) out.tracks.splice(Math.min(i, out.tracks.length), 0, bt); });
  out.removed = [...removed];
  out.mode = p.mode === 'song' ? 'song' : 'loop';
  Object.assign(out, normPart({ ...p, mode: out.mode }));
  for (const t of out.tracks) if (t.kind === 'synth') t.notes = dedupeNotes(t.notes);
  out.other = normPart(p.other?.mode && p.other.mode !== out.mode ? p.other : emptyPart(out.mode === 'song' ? 'loop' : 'song'));
  return out;
}

// ---- Melodi / Şarkı ----
export function emptyPart(mode) {
  return { mode, bars: 8, chords: Array(8).fill(null), loop: null, beats: [], notes: {}, cursor: 0 };
}

// Length, chords, play loop and beat clips of one mode. Chords past the end are kept: changing
// the length only decides what plays, it never deletes or copies anything.
function normPart(q) {
  const bars = Math.max(1, Math.min(MAX_BARS, Math.round(+q.bars) || 8));
  const chords = Array.from({ length: Math.max(bars, Math.min(MAX_BARS, q.chords?.length || 0)) }, (_, i) => q.chords?.[i] ?? null);
  const L = q.loop;
  const out = { mode: q.mode, bars, chords, loop: L && L.b > L.a ? { a: L.a, b: L.b, on: !!L.on } : null, beats: normBeats(q.beats) };
  if (q.notes) {
    out.notes = Object.fromEntries(Object.entries(q.notes).filter(([, ns]) => Array.isArray(ns)).map(([id, ns]) => [id, dedupeNotes(ns)]));
    out.cursor = Math.max(0, +q.cursor || 0);
  }
  return out;
}

// The song's clip lanes: beat clips ({pat}) and sample clips ({smp, len}: a loaded sound that
// repeats every `len` steps over the clip's length n). `lane` is the row they sit on; clips on
// different lanes play together.
export const MAX_LANES = 6;
const num = (v, def, lo, hi) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, +v)) : def);
// A drum pattern with every drum in it, all the same length (whole bars); empty without src.
function normPattern(src) {
  const longest = Math.max(1, ...DRUM_ROWS.map((r) => src?.[r.id]?.length || 0));
  const len = 16 * Math.min(MAX_PAT_BARS, Math.ceil(longest / 16));
  return Object.fromEntries(DRUM_ROWS.map((r) => [r.id, Array.from({ length: len }, (_, k) => { const v = src?.[r.id]?.[k]; return [1, 2, 3, 4].includes(v) ? v : 0; })]));
}
function normBeats(list) {
  if (!Array.isArray(list)) return [];
  const lane = (b) => Math.max(0, Math.min(MAX_LANES - 1, Math.round(+b.lane) || 0));
  const bars = (v) => Math.max(16, Math.round((+v || 16) / 16) * 16);
  return list.filter((b) => b && (b.pat || b.smp || b.merged?.parts?.length)).map((b, i) => (b.merged ? {
    // beats joined into one clip ("Birleştir"): each part keeps its pattern, place and lane
    // inside the clip, so "Ayır" puts them back exactly where they were
    id: String(b.id || 'b' + (i + 1)),
    name: String(b.name || 'Birleşik'),
    s: Math.max(0, Math.round(+b.s) || 0),
    n: bars(b.n),
    lane: lane(b),
    merged: {
      span: bars(b.merged.span),
      parts: b.merged.parts.filter((pt) => pt && pt.pat).map((pt, j) => ({
        id: String(pt.id || ''), name: String(pt.name || `Beat ${j + 1}`), o: Math.max(0, Math.round(+pt.o) || 0),
        lane: Math.max(0, Math.min(MAX_LANES - 1, Math.round(+pt.lane) || 0)), n: bars(pt.n), pat: normPattern(pt.pat),
      })),
    },
  } : b.smp ? {
    id: String(b.id || 'b' + (i + 1)),
    name: String(b.name || 'Ses'),
    smp: String(b.smp),
    s: Math.max(0, Math.round(+b.s) || 0),
    n: Math.max(1, Math.round(+b.n) || 16),
    len: Math.max(1, Math.round(+b.len) || 16),
    lane: lane(b),
    vol: num(b.vol, 1, 0, 1.5), speed: num(b.speed, 1, 0.5, 2), pitch: Math.round(num(b.pitch, 0, -12, 12)),
    fin: num(b.fin, 0, 0, 8), fout: num(b.fout, 0, 0, 8),
  } : {
    id: String(b.id || 'b' + (i + 1)),
    name: String(b.name || `Beat ${i + 1}`),
    s: Math.max(0, Math.round(+b.s) || 0),
    n: bars(b.n),
    lane: lane(b),
    pat: normPattern(b.pat),
  }));
}

// Swap the mode you're in with the one waiting in p.other. Channels and their sounds are
// shared; notes, chords, length, play loop and beat clips belong to each mode. Returns the
// start point the incoming mode had.
export function switchMode(p, cursor) {
  const out = {
    mode: p.mode, bars: p.bars, chords: p.chords, loop: p.loop, beats: p.beats, cursor,
    notes: Object.fromEntries(p.tracks.filter((t) => t.kind === 'synth').map((t) => [t.id, t.notes])),
  };
  const inn = p.other || emptyPart(p.mode === 'song' ? 'loop' : 'song');
  Object.assign(p, { mode: inn.mode, bars: inn.bars, chords: inn.chords, loop: inn.loop, beats: inn.beats || [] });
  for (const t of p.tracks) if (t.kind === 'synth') t.notes = inn.notes?.[t.id] || [];
  p.other = out;
  return inn.cursor || 0;
}

// Where the song's content ends (last note or beat clip), rounded up to a whole bar.
export function partEnd(part) {
  let end = 0;
  for (const ns of Object.values(part.notes || {})) for (const n of ns) end = Math.max(end, n.s + n.l);
  for (const b of part.beats || []) end = Math.max(end, b.s + b.n);
  return Math.ceil(end / 16) * 16;
}

export const newBeatId = (beats) => {
  let k = 1;
  while (beats.some((b) => b.id === 'b' + k)) k++;
  return 'b' + k;
};
export const copyPattern = (pat) => normPattern(pat);

// Colours for added channels: clearly apart from the built-in ones, so their lines don't blur together.
const COPY_COLORS = ['#7CF29A', '#5DA9FF', '#FF7AE0', '#C3FF5D', '#B49BFF', '#FFD24F', '#FF8A5C', '#5DF2D6'];

// A copy of a synth channel ("Melodi 2"), placed right under its family. Same sound and
// effects; notes only if asked. It gets its own colour so its line stands apart.
export function cloneTrack(p, src, withNotes) {
  const fam = src.base || src.id;
  const head = p.tracks.find((t) => t.id === fam) || src;
  let k = 2;
  while (p.tracks.some((t) => t.id === `${fam}-${k}`)) k++;
  const t = JSON.parse(JSON.stringify(src));
  const used = new Set(p.tracks.map((x) => x.color.toUpperCase()));
  const color = COPY_COLORS.find((c) => !used.has(c)) || shiftHue(head.color, 47 * k);
  Object.assign(t, { id: `${fam}-${k}`, base: fam, name: `${head.name} ${k}`, color, mute: false, solo: false });
  if (!withNotes) t.notes = [];
  regroup(t.notes); // the copy's note groups are its own
  const family = p.tracks.filter((x) => x.id === fam || x.base === fam);
  p.tracks.splice(p.tracks.indexOf(family[family.length - 1]) + 1, 0, t);
  return t;
}

function shiftHue(hex, deg) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = 60 * (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4);
  }
  h = (((h + deg) % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [R, G, B] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [R, G, B].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

// Two notes with the same start and pitch on one channel hide each other: grabbing the
// top one reveals the other, which looks like a stray copy. Keep one (the preferred, else the longest).
export function dedupeNotes(notes, prefer) {
  const at = new Map();
  const better = (n, o) => {
    if (!!n.g !== !!o.g) return !!n.g; // a group's notes stay as they are
    const pn = !!prefer?.has(n), po = !!prefer?.has(o);
    return pn !== po ? pn : n.l > o.l;
  };
  for (const n of notes) {
    const k = n.s + '|' + n.p, o = at.get(k);
    if (!o || better(n, o)) at.set(k, n);
  }
  return at.size === notes.length ? notes : notes.filter((n) => at.get(n.s + '|' + n.p) === n);
}

export function load() {
  try {
    const raw = projectStore().getItem(KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch { /* corrupted or blocked storage */ }
  return newProject(IS_MAIN); // a second window starts empty, ready for Proje aç
}

let saveTimer = 0;
// Write a project right now (no waiting), e.g. the empty one after a full reset.
export function saveNow(p) {
  clearTimeout(saveTimer);
  try { projectStore().setItem(KEY, JSON.stringify(p)); } catch { /* */ }
}
export function autosave(p) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { projectStore().setItem(KEY, JSON.stringify(p)); } catch { /* storage full/blocked */ }
  }, 600);
}

// Undo history keeps snapshots of the editable musical content (one history per mode).
export class History {
  constructor() { this.undo = []; this.redo = []; }
  snap(p) { return JSON.stringify({ chords: p.chords, bars: p.bars, tracks: p.tracks, beats: p.beats }); }
  push(p) { this.pushSnap(this.snap(p)); }
  pushSnap(s) {
    this.undo.push(s);
    if (this.undo.length > 100) this.undo.shift();
    this.redo = [];
  }
  restore(p, s) {
    const d = JSON.parse(s);
    p.chords = d.chords; p.bars = d.bars; p.tracks = d.tracks; p.beats = d.beats || [];
  }
  back(p) {
    if (!this.undo.length) return false;
    this.redo.push(this.snap(p));
    this.restore(p, this.undo.pop());
    return true;
  }
  fwd(p) {
    if (!this.redo.length) return false;
    this.undo.push(this.snap(p));
    this.restore(p, this.redo.pop());
    return true;
  }
}
