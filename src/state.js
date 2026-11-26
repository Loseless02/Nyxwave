import { DRUM_ROWS, defaultRows } from './audio/drums.js';
import { applyProgression, autoFill, PROGRESSIONS } from './music/generate.js';

const KEY = 'nyxwave.project.v1';

// Per-channel effect defaults (every channel gets the same set of controls).
const FX = {
  res: 0, drive: 0, lofi: 0, chorus: 0, spaceType: 'hall', echoTime: '3/16', echoFb: 0.35,
  atk: 0.5, rel: 0.5, orbit: 0, mirror: false,
};

const synth = (id, name, preset, color, mix) => ({
  id, name, kind: 'synth', preset, color, mute: false, solo: false, notes: [], ...FX, ...mix,
});

export function newProject(demo = true) {
  const p = {
    v: 1, bpm: 100, key: 9, scale: 'minor', bars: 8, swing: 0, seventh: false,
    master: { vol: 0.8, pump: 0.35, slow: 1, warmth: 0.3, spatial: 'stereo' },
    chords: Array(8).fill(null),
    tracks: [
      // pos: x = left/right, y = down/up, z = front(-)/back(+), all -1..1
      synth('lead', 'Melodi', 'neonLead', '#FFE7B0', { vol: 0.75, tone: 0.85, space: 0.35, echo: 0.3, pos: { x: 0, y: 0.15, z: 0.55 } }),
      synth('pad', 'Pad', 'superSaw', '#FFB04F', { vol: 0.6, tone: 0.72, space: 0.5, echo: 0.1, chorus: 0.25, mirror: true, pos: { x: 0.6, y: 0.1, z: 0.35 } }),
      synth('bass', 'Bas', 'sawBass', '#FF5D7D', { vol: 0.75, tone: 0.62, space: 0.04, echo: 0, spaceType: 'room', mirror: true, pos: { x: 0.3, y: 0.7, z: 0 } }),
      synth('arp', 'Arp', 'pluck', '#3FE0E8', { vol: 0.55, tone: 0.75, space: 0.35, echo: 0.35, pos: { x: 0.45, y: 0.2, z: 0.1 } }),
      {
        id: 'drums', name: 'Davul', kind: 'drums', kit: '80s', color: '#A98BFF', mute: false, solo: false,
        vol: 0.8, tone: 1, space: 0.1, echo: 0, ...FX, spaceType: 'room', pos: { x: 0, y: -0.1, z: -0.35 },
        pattern: Object.fromEntries(DRUM_ROWS.map((r) => [r.id, Array(16).fill(0)])),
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
  out.tracks = base.tracks.map((bt) => {
    const t = (p.tracks || []).find((x) => x.id === bt.id);
    if (!t) return bt;
    const out = { ...bt, ...t, pos: { ...bt.pos, ...(t.pos || {}) } };
    if (bt.rows) out.rows = Object.fromEntries(Object.entries(bt.rows).map(([k, v]) => [k, { ...v, ...(t.rows?.[k] || {}) }]));
    return out;
  });
  out.chords = Array.from({ length: out.bars }, (_, i) => out.chords?.[i] ?? null);
  return out;
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch { /* corrupted or blocked storage */ }
  return newProject(true);
}

let saveTimer = 0;
export function autosave(p) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage full/blocked */ }
  }, 600);
}

// Undo history keeps snapshots of the editable musical content.
export class History {
  constructor() { this.undo = []; this.redo = []; }
  snap(p) { return JSON.stringify({ chords: p.chords, bars: p.bars, tracks: p.tracks }); }
  push(p) {
    this.undo.push(this.snap(p));
    if (this.undo.length > 100) this.undo.shift();
    this.redo = [];
  }
  restore(p, s) {
    const d = JSON.parse(s);
    p.chords = d.chords; p.bars = d.bars; p.tracks = d.tracks;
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
