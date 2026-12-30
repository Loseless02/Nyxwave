import { midiName, inScale, snapToScale, scaleDeg, shiftInScale, mod12, chordLabel, resolveChord, chordRoman } from '../music/theory.js';
import { DRUM_ROWS, isStrong, patLen } from '../audio/drums.js';
import { dedupeNotes, MAX_BARS, MAX_LANES } from '../state.js';
import { groupNotes, growSelection, regroup, stretchPlan } from '../music/groups.js';
import { cycleBars, drumLayers } from '../audio/transport.js';
import { getBuffer } from '../audio/samples.js';
import { Ambient } from './ambient.js';
import { DrumGrid, DRUM_GUT } from './drumgrid.js';
import { FONT, rgba, roundRect } from './paint.js';

const KEYS_W = 58, RULER = 22; // RULER: bar-number strip (start point + play loop)
const CHORD_END = 52, LANE_H = 30; // chord strip ends at 52; Şarkı mode adds clip lanes under it
let HDR = CHORD_END; // top of the note area: depends on the mode (see syncHdr)
let GUT = KEYS_W; // left column: piano keys, or the wider drum names
const DRUM_C = '#A98BFF';
// beat clip dots: [drum rows, y inside the clip, radius]
const alike = (...ids) => DRUM_ROWS.filter((r) => ids.includes(r.like)).map((r) => r.id);
const BEAT_DOTS = [[alike('hat', 'open'), 12.5, 1.5], [alike('snare', 'clap'), 17.5, 1.9], [alike('kick', 'tom'), 22.5, 2.4]];
const SMP_C = '#3fe0e8'; // sample clips
const peakCache = new Map(); // sample id -> 200 peak levels, for the clip's waveform
function peaksOf(id) {
  const buf = getBuffer(id);
  if (!buf) return null;
  let pk = peakCache.get(id);
  if (pk?.buf === buf) return pk.v;
  const d = buf.getChannelData(0), N = 200, step = Math.max(1, Math.floor(d.length / N)), v = new Float32Array(N);
  let top = 0;
  for (let i = 0; i < N; i++) {
    let m = 0;
    for (let j = i * step, e = Math.min(d.length, j + step); j < e; j += 4) m = Math.max(m, Math.abs(d[j]));
    v[i] = m; top = Math.max(top, m);
  }
  if (top) for (let i = 0; i < N; i++) v[i] /= top;
  peakCache.set(id, { buf, v });
  return v;
}
const LOOP_C = '#3fe0e8';
const HOVER_C = '#ff4fb0'; // hovered key / row
const SNAP_C = '#3fe0e8'; // magnet line
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const BLACK = new Set([1, 3, 6, 8, 10]);
const HALF_MAX = 3; // longest half-glide between two notes, in steps
const LEAD = 0.42; // the dot's place across the view while a loop flows by
const EASE = 0.2; // how fast lines follow an edit (lower = softer, more "lag")
const INTENSITY = { off: 0, soft: 0.55, full: 1 };

// Two views on one canvas:
//  piano: a piano-roll editor (place, move, stretch, select, delete notes)
//  lines: every voice as a glowing line gliding into the next note, over a synthwave
//         backdrop that reacts to the beat. Lines can't be added here, only reshaped:
//         drag a line up/down, drag a bend left/right, drag empty space to pan.
// With the Davul channel selected the piano view is the drum grid (drumgrid.js).
// settings.view: 'auto' (piano when stopped, lines while playing; the drum grid stays) | 'piano' | 'lines'
export class Roll {
  constructor(canvas, app) {
    this.cv = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.app = app;
    this.x0 = 0; this.x0t = 0;
    this.pps = 24;
    this.edit = { row: 16, top: 80 }; // piano view
    this.lines = null; // lines view (fitted on first use)
    this.row = 16; this.top = 80; // on screen (eases toward the target view)
    this.pos = null;
    this.hover = null;
    this.lineHover = null;
    this.drag = null;
    this.drop = null; // a sound dragged in from the Sesler panel: { s, lane, n }
    this.dirty = true;
    this.disp = new WeakMap(); // note -> eased {s, l, p} for the lines view
    this.amb = new Ambient();
    this.grid = new DrumGrid(this);
    this.lap = null; // the Melodi loop { a, b, len } while it flows by in the lines view, else null
    this.base = 0; // steps played before the pass on screen (channels of other lengths are elsewhere in theirs)
    this.lead = 0; // where the playing dot sits across the view (0 left .. 1 right)
    this.played = 0; // steps heard since play started: the trail is never longer
    this.clock = null; // { pos, at }: evened-out playhead, see smooth()
    this.lastStep = null;
    this.fresh = new Set(); // notes that just started (spark on their dot)
    this.fft = null;
    this.resize();
    new ResizeObserver(() => { this.resize(); this.dirty = true; }).observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.lineHover = null; this.dirty = true; });
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll circle
  }

  resize() {
    const r = this.cv.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = Math.max(100, r.width); this.h = Math.max(100, r.height);
    this.cv.width = Math.round(this.w * dpr); this.cv.height = Math.round(this.h * dpr);
    this.cv.style.width = this.w + 'px'; this.cv.style.height = this.h + 'px';
    this.dpr = dpr;
  }

  get sel() { return this.app.ui.selSet; }
  get song() { return this.app.p.mode === 'song'; }
  syncHdr() {
    HDR = this.song ? CHORD_END + this.lanes() * LANE_H + 2 : CHORD_END;
    GUT = this.drums ? DRUM_GUT : KEYS_W;
  }
  get hdr() { return HDR; }
  get drums() { return this.app.track.kind === 'drums' && !this.flowing; }
  // Clip lanes shown: the used ones, plus an empty one under them while a clip is dragged
  // (drop it there to stack it).
  lanes() {
    let n = 1;
    for (const b of this.app.p.beats || []) n = Math.max(n, b.lane + 1);
    if (this.drag?.type === 'beatMove') n = Math.max(n, ...this.drag.group.map((o) => o.b.lane + 2));
    if (this.drop) n = Math.max(n, this.drop.lane + 1);
    return Math.min(MAX_LANES, n);
  }
  laneAt(y) { return Math.max(0, Math.min(MAX_LANES - 1, Math.floor((y - CHORD_END) / LANE_H))); }
  // Zoom out far enough to see the whole song, however long it is.
  // (The drum grid stops earlier: its cells would get too thin to see.)
  get minPps() { return Math.max(this.drums ? 1.2 : 0.06, Math.min(6, (this.w - GUT - 24) / (this.app.bars * 16))); }
  // Start point: where playback begins. While playing, the moving playhead is what you grab.
  get cursor() { return Math.min(this.app.ui.cursor || 0, this.app.bars * 16 - 1); }
  markX() { return this.X(this.pos ?? this.cursor); }
  nearMark(x) { return Math.abs(x - this.markX()) <= 6; }
  // the song's end flag (Şarkı only: a Melodi loop just repeats, its length is set in the bar list)
  nearEnd(x) { return this.song && Math.abs(x - this.X(this.app.bars * 16)) <= 6; }
  // The notes a click on row `p` writes: that note (Serbest), the nearest note of the scale
  // (Gamda kal), or a chord built on it (Akor, black keys too).
  placePitches(p) {
    return this.app.live.expand(p).map((m) => Math.max(12, Math.min(115, m)));
  }
  // Ruler positions snap to beats; hold Alt for single steps.
  snapStep(x, fine) {
    const q = fine ? 1 : 4;
    return Math.max(0, Math.min(this.app.bars * 16, Math.round(this.stepAt(x) / q) * q));
  }
  // Where Ctrl+V / Ctrl+D land: the step and row under the mouse, or null when it's elsewhere.
  mouseSpot() {
    this.syncHdr();
    const hv = this.hover;
    if (!hv || hv.x <= GUT || hv.y <= HDR) return null;
    return { step: Math.max(0, Math.floor(this.wrap(this.stepAt(hv.x)))), pitch: Math.max(12, Math.min(115, this.pitchAt(hv.y))) };
  }
  // Where pasted clips land (Şarkı): the step and lane under the mouse on the clip lanes, or null.
  laneSpot() {
    this.syncHdr();
    const hv = this.hover;
    if (!this.song || !hv || hv.x <= GUT || hv.y < CHORD_END || hv.y >= HDR) return null;
    return { step: Math.max(0, this.stepAt(hv.x)), lane: this.laneAt(hv.y) };
  }
  get mode() {
    const v = this.app.settings.view || 'auto';
    return v === 'auto' ? (this.pos != null && this.app.track.kind !== 'drums' ? 'lines' : 'piano') : v;
  }
  get flowing() { return this.mode === 'lines'; }
  get visSteps() { return (this.w - GUT) / this.pps; }
  X(step) { return GUT + (step - this.x0) * this.pps; }
  Y(p) { return HDR + (this.top - p) * this.row; }
  stepAt(x) { return this.x0 + (x - GUT) / this.pps; }
  pitchAt(y) { return Math.ceil(this.top - (y - HDR) / this.row); }
  setX0(v, now = false) {
    this.x0t = Math.max(0, Math.min(v, this.app.bars * 16 - 2));
    if (now || !this.flowing) this.x0 = this.x0t;
    this.dirty = true;
  }
  // Scroll just enough that steps a..b are on screen (left edge first if they don't all fit).
  reveal(a, b) {
    const span = (this.w - GUT - 16) / this.pps;
    if (a < this.x0t) this.setX0(a - 4);
    else if (b > this.x0t + span) this.setX0(Math.min(a - 4, b - span + 4));
  }

  noteRange(onlyTrack) {
    let lo = 127, hi = 0;
    for (const t of this.app.p.tracks) {
      if (t.kind !== 'synth' || (onlyTrack && t !== onlyTrack)) continue;
      for (const n of t.notes) { lo = Math.min(lo, n.p); hi = Math.max(hi, n.p); }
    }
    return lo > hi ? null : { lo, hi };
  }

  // Frame every voice at once.
  fitLines() {
    const r = this.noteRange() || { lo: 55, hi: 79 };
    const row = Math.max(5, Math.min(18, (this.h - HDR - 16) / (r.hi - r.lo + 5)));
    return { row, top: r.hi + 2.5 };
  }
  linesView() { return (this.lines ||= this.fitLines()); }

  fitAll() {
    if (this.flowing) { this.lines = this.fitLines(); this.setX0(0); return; }
    if (this.drums) { this.grid.scroll(0); this.setX0(0, true); return; }
    const r = this.noteRange(this.app.track.kind === 'synth' ? this.app.track : null) || this.noteRange() || { lo: 57, hi: 76 };
    const rows = (this.h - HDR) / this.edit.row;
    this.edit.top = Math.round((r.lo + r.hi) / 2 + rows / 2);
    this.setX0(0, true);
  }

  centerOn(track) {
    const r = this.noteRange(track);
    if (!r) return;
    const rows = (this.h - HDR) / this.edit.row;
    if (r.lo < this.edit.top - rows + 1 || r.hi > this.edit.top) this.edit.top = Math.round((r.lo + r.hi) / 2 + rows / 2);
    this.dirty = true;
  }

  // Called every frame with the playhead position (null when stopped).
  setPos(at) {
    const app = this.app, was = this.pos, V = app.bars * 16;
    const raw = at != null && !this.song && at > V ? at % V : at; // the view is as long as the channel you're on
    this.pos = raw; // decides the view (Otomatik shows the lines while playing)
    this.lap = this.lapNow();
    const pos = this.flowing ? this.smooth(raw) : raw;
    if (pos == null || was == null) this.played = 0;
    else { const d = pos - was; this.played += d < 0 && this.lap ? d + this.lap.len : Math.max(0, d); }
    this.pos = pos;
    this.base = pos == null || this.song ? 0 : Math.round((at - pos) / V) * V;
    if (pos !== was) {
      this.dirty = true;
      if (this.lap) this.flowTo(pos);
      else if (pos != null && app.settings.follow && !this.drag) {
        const total = app.bars * 16;
        this.x0t = Math.max(0, Math.min(pos - this.visSteps * 0.3, Math.max(0, total - this.visSteps * 0.6)));
        this.x0 = this.x0t;
      }
    }
    // ease the view toward its target framing
    const tv = this.flowing ? this.linesView() : this.edit;
    const dr = tv.row - this.row, dt = tv.top - this.top, dx = this.lap ? 0 : this.x0t - this.x0;
    if (Math.abs(dr) > 0.01 || Math.abs(dt) > 0.01 || Math.abs(dx) > 0.002) {
      this.row += dr * 0.2; this.top += dt * 0.2; this.x0 += dx * 0.25;
      if (Math.abs(dr) < 0.02) this.row = tv.row;
      if (Math.abs(dt) < 0.02) this.top = tv.top;
      if (Math.abs(dx) < 0.004) this.x0 = this.x0t;
      this.dirty = true;
    }
    if (!this.flowing) { this.lastStep = null; return; }
    this.easeNotes();
    // beat-driven visuals
    if (pos != null) {
      const cur = Math.floor(pos);
      if (this.lastStep == null) this.lastStep = cur - 1;
      if (cur !== this.lastStep) {
        const from = cur < this.lastStep ? cur : Math.max(this.lastStep + 1, cur - 3);
        for (let s = from; s <= cur; s++) this.stepVisual(s);
        this.lastStep = cur;
      }
      let lvl = 0;
      const an = app.engine?.analyser;
      if (an) {
        this.fft ||= new Uint8Array(an.frequencyBinCount);
        an.getByteFrequencyData(this.fft);
        lvl = (this.fft[1] + this.fft[2] + this.fft[3] + this.fft[4] + this.fft[5]) / (5 * 255);
      }
      this.amb.step(lvl * lvl * 1.4);
      this.dirty = true;
    } else {
      this.lastStep = null;
      if (this.amb.busy) { this.amb.step(0); this.dirty = true; }
    }
  }

  // Melodi repeats, so while it plays the lines view shows no beginning and no end: the loop
  // comes by again and again. (Şarkı plays once; a start point before the loop plays up to it.)
  lapNow() {
    const app = this.app, pos = this.pos;
    if (pos == null || !this.flowing || this.song) return null;
    const total = app.bars * 16;
    let L = app.transport?.loop || (app.p.loop?.on && app.p.loop);
    if (!L || (L.b > total && cycleBars(app.p) * 16 > total)) L = { a: 0, b: total }; // it runs on past this channel's end
    const a = L.a < total ? L.a : 0, b = Math.min(L.b, total);
    return pos >= a && pos < b + 1 ? { a, b, len: b - a } : null;
  }
  // A step number anywhere on the endless ruler -> the same step inside the loop.
  wrap(s) { const L = this.lap; return L ? L.a + ((((s - L.a) % L.len) + L.len) % L.len) : s; }

  // The audio clock moves in small jumps and swing bends it; lines move at an even speed and
  // only lean toward it. A jump (seek, a loop edge being dragged) is taken as it is.
  smooth(raw) {
    const now = performance.now(), c = this.clock, sd = this.app.transport?.queue[0]?.sd;
    if (raw == null || !sd) { this.clock = null; return raw; }
    const dt = c ? (now - c.at) / 1000 : 1, len = this.lap?.len;
    let pos = raw;
    if (dt < 0.25) {
      const guess = c.pos + dt / sd;
      let off = raw - guess;
      if (len) off -= Math.round(off / len) * len;
      if (Math.abs(off) < 1.5) pos = this.wrap(guess + off * (1 - Math.exp(-dt * 6)));
    }
    this.clock = { pos, at: now };
    return pos;
  }
  // Keep the dot in its place and let the loop flow past it; it glides there after play starts.
  flowTo(pos) {
    if (this.drag && ['cursor', 'ruler', 'loopEdge'].includes(this.drag.type)) { this.held = true; return; } // the ruler holds still under the mouse
    if (this.played === 0 || this.held) this.lead = clamp01((pos - this.x0) / this.visSteps);
    this.held = false;
    this.lead += (LEAD - this.lead) * 0.05;
    this.x0 = pos - this.visSteps * this.lead;
    this.x0t = Math.max(0, this.x0);
  }

  stepVisual(view) {
    const p = this.app.p, s = this.base + view;
    const dr = p.tracks.find((t) => t.kind === 'drums'), layers = dr && !dr.mute ? drumLayers(p, s) : [];
    for (const row of DRUM_ROWS) if (layers.some(([pat, k]) => pat[row.id]?.[k])) { this.amb.trigger(row.like); this.app.padFlash?.(row.id); }
    for (const t of p.tracks) if (t.kind === 'synth' && !t.mute) for (const n of t.notes) if (n.s === s % this.app.stepsOf(t)) this.fresh.add(n);
  }

  // Runs fn with the view moved to where channel t is. One that is as long as the channel
  // you're on is simply in place; any other repeats on its own, so it is drawn as an endless
  // loop of its own length that the playhead may be in another pass of.
  withTrack(t, fn) {
    const T = this.app.stepsOf(t), V = this.app.bars * 16, { lap, x0, pos } = this;
    if (T === V || (lap && lap.len < V && lap.b <= T)) { fn(); return; }
    this.lap = { a: 0, b: T, len: T };
    this.x0 += this.base;
    if (pos != null) this.pos += this.base;
    fn();
    Object.assign(this, { lap, x0, pos });
  }
  // The same for drawing: while stopped, only up to the end of the view.
  drawTrack(t, fn) {
    if (this.lap || this.app.stepsOf(t) === this.app.bars * 16) { this.withTrack(t, fn); return; }
    const g = this.g, x = Math.max(GUT, this.X(0));
    g.save();
    g.beginPath(); g.rect(x, HDR, Math.max(0, this.X(this.app.bars * 16) - x), this.h - HDR); g.clip();
    this.withTrack(t, fn);
    g.restore();
  }

  D(n) { return this.disp.get(n) || n; }

  easeNotes() {
    let moving = false;
    for (const t of this.app.p.tracks) {
      if (t.kind !== 'synth') continue;
      for (const n of t.notes) {
        const d = this.disp.get(n);
        if (!d) { this.disp.set(n, { s: n.s, l: n.l, p: n.p }); continue; }
        for (const k of ['s', 'l', 'p']) {
          const diff = n[k] - d[k];
          if (Math.abs(diff) > 0.003) { d[k] += diff * EASE; moving = true; } else d[k] = n[k];
        }
      }
    }
    if (moving) this.dirty = true;
  }

  // ---------- interaction ----------
  local(e) { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  noteAt(x, y) {
    const tr = this.app.track;
    if (tr.kind !== 'synth') return null;
    for (let i = tr.notes.length - 1; i >= 0; i--) {
      const n = tr.notes[i];
      const nx = this.X(n.s), ny = this.Y(n.p), nw = n.l * this.pps;
      if (x >= nx && x <= nx + nw && y >= ny && y <= ny + this.row) return { n, edge: !n.g && x > nx + nw - Math.max(5, Math.min(10, nw * 0.3)) };
    }
    return null;
  }

  // ---- note groups: one frame each, moved as a whole and stretched by the right edge ----
  frames() {
    if (this.lap) return []; // a flowing loop is for watching: no frames over it
    const out = new Map(), active = this.app.track;
    for (const t of this.app.p.tracks) {
      if (t.kind !== 'synth') continue;
      for (const n of t.notes) {
        if (!n.g) continue;
        const q = this.flowing ? this.D(n) : n;
        let f = out.get(n.g);
        if (!f) out.set(n.g, f = { id: n.g, s0: Infinity, s1: 0, p0: 127, p1: 0, t, here: false, fx: n.fx, sel: this.sel.has(n) });
        f.s0 = Math.min(f.s0, q.s); f.s1 = Math.max(f.s1, q.s + q.l); f.p0 = Math.min(f.p0, q.p); f.p1 = Math.max(f.p1, q.p);
        if (t === active) { f.here = true; f.t = t; }
      }
    }
    const pad = this.flowing ? 11 : 3;
    // the piano view only works on the channel you're on
    return [...out.values()].filter((f) => f.here || this.flowing).map((f) => ({
      ...f, x0: this.X(f.s0) - 2, x1: this.X(f.s1) + 2,
      y0: (this.flowing ? this.yOf(f.p1) : this.Y(f.p1)) - pad, y1: (this.flowing ? this.yOf(f.p0) : this.Y(f.p0) + this.row) + pad,
    }));
  }
  frameAt(x, y) { return this.frames().find((f) => x >= f.x0 && x <= f.x1 && y >= f.y0 && y <= f.y1); }
  // the right edge, unless a loose note (hit) is there: then only a selected group's edge wins
  frameEdge(x, y, hit) { return this.frames().find((f) => Math.abs(x - f.x1) <= 6 && y >= f.y0 && y <= f.y1 && (f.sel || !hit || hit.n.g)); }
  selectGroup(id) {
    this.sel.clear();
    groupNotes(this.app.p.tracks, id).forEach((n) => this.sel.add(n));
    this.dirty = true;
  }
  toggleSel(n) {
    const all = n.g ? groupNotes(this.app.p.tracks, n.g) : [n], had = this.sel.has(n);
    for (const m of all) if (had) this.sel.delete(m); else this.sel.add(m);
    this.dirty = true;
  }
  startStretch(id, x) {
    this.selectGroup(id);
    const notes = [...this.sel], s0 = Math.min(...notes.map((n) => n.s)), s1 = Math.max(...notes.map((n) => n.s + n.l));
    this.drag = { type: 'stretch', notes, sx: x, s0, len: s1 - s0, began: false, orig: notes.map((n) => ({ n, s: n.s, p: n.p, l: n.l })) };
    this.cv.style.cursor = 'ew-resize';
  }
  stretchMove(x, e) {
    const d = this.drag, app = this.app, raw = (x - d.sx) / this.pps, mg = this.magnet(d, raw, e);
    const now = Math.max(...d.notes.map((n) => n.s + n.l)) - d.s0;
    const max = app.bars * 16 - d.s0;
    let len = Math.max(1, Math.min(max, d.len + (mg ? mg.k : Math.round(raw)))), plan = stretchPlan(d.notes, len);
    while (!plan && len < max) plan = stretchPlan(d.notes, ++len); // too short to keep the notes apart
    if (!plan) return;
    d.snap = mg && d.len + mg.k === len ? mg.at : null;
    d.ratio = len / plan.size;
    if (len === now) return;
    if (!d.began) { app.beginEdit(); d.began = true; }
    for (const o of plan.notes) { o.n.s = o.s; o.n.l = o.l; o.n.u = o.u; }
    app.changed();
  }
  drawGroups() {
    const g = this.g;
    for (const f of this.frames()) {
      if (f.x1 < GUT || f.x0 > this.w || f.y1 < HDR || f.y0 > this.h) continue;
      const x = Math.max(GUT - 6, f.x0), w = f.x1 - x, h = f.y1 - f.y0;
      const size = this.drag?.type === 'stretch' && f.sel && this.drag.ratio ? ` · ×${+this.drag.ratio.toFixed(2)}` : '';
      g.fillStyle = rgba(f.t.color, f.sel ? 0.1 : 0.05);
      roundRect(g, x, f.y0, w, h, 6); g.fill();
      g.strokeStyle = rgba(f.t.color, f.sel ? 0.95 : 0.5); g.lineWidth = f.sel ? 1.5 : 1;
      roundRect(g, x, f.y0, w, h, 6); g.stroke();
      g.fillStyle = rgba(f.t.color, f.sel ? 1 : 0.6); // the handle that stretches it
      roundRect(g, f.x1 - 2, f.y0 + h / 2 - Math.min(9, h / 2 - 2), 4, Math.min(18, h - 4), 2); g.fill();
      if (w < 46) continue;
      const txt = 'Grup' + (f.fx ? ' · efektli' : '') + size, top = f.y0 - 15 < HDR ? f.y0 + 1 : f.y0 - 15;
      g.font = `600 10px ${FONT}`;
      const tw = g.measureText(txt).width + 12;
      if (tw > w && !size) continue;
      g.fillStyle = rgba(f.t.color, f.sel ? 0.95 : 0.6);
      roundRect(g, Math.max(GUT + 2, x), top, tw, 14, 4); g.fill();
      g.fillStyle = 'rgba(12,6,20,0.92)';
      g.fillText(txt, Math.max(GUT + 2, x) + 6, top + 10.5);
    }
  }

  down(e) {
    const [x, y] = this.local(e);
    const app = this.app, tr = app.track;
    try { this.cv.setPointerCapture(e.pointerId); } catch { /* synthetic / already released */ }
    this.syncHdr();
    if (e.button === 1) { // hold the middle button and drag: move the view any way, in both views
      e.preventDefault();
      const v = this.flowing ? this.linesView() : this.edit;
      this.drag = { type: 'mpan', sx: x, sy: y, ox: this.x0t, ot: v.top, og: this.grid.top };
      this.cv.style.cursor = 'grabbing';
      return;
    }
    if (y < HDR) {
      if (x < GUT) return;
      if (y < RULER) { this.rulerDown(e, x, y); return; }
      if (y >= CHORD_END) { this.beatDown(e, x, y); return; }
      const bar = Math.floor(this.wrap(this.stepAt(x)) / 16);
      if (bar < 0 || bar >= app.bars) return;
      app.openChordPicker(this.chordBar(bar, this.lap ? Math.floor((this.stepAt(x) - this.lap.a) / this.lap.len) : 0), e.clientX, e.clientY);
      return;
    }
    if (e.button === 2 && x < GUT) { // right button on the keys (or drum names): drag up and down
      const v = this.flowing ? this.linesView() : this.edit;
      this.drag = { type: 'mpan', keys: true, sx: x, sy: y, ox: this.x0t, ot: v.top, og: this.grid.top };
      this.cv.style.cursor = 'grabbing';
      return;
    }
    if (this.drums) { this.grid.down(e, x, y); return; }
    if (x < GUT) { // piano keys on the left: audition
      const p = this.pitchAt(y);
      app.live.on(p, 'mouse');
      this.drag = { type: 'gutter', p };
      return;
    }
    if (this.flowing) { this.linesDown(e, x, y); return; }
    let hit = this.noteAt(x, y);
    if (tr.kind === 'synth' && !e.ctrlKey) {
      const f = e.button === 2 ? !hit && this.frameAt(x, y) : e.button === 0 && this.frameEdge(x, y, hit);
      if (f && e.button === 0) { this.startStretch(f.id, x); return; }
      if (f || (e.button === 2 && hit?.n.g)) { const id = f ? f.id : hit.n.g; this.selectGroup(id); app.openGroupMenu(id, e.clientX, e.clientY); return; }
    }
    // 2+ notes selected: grab anywhere inside their box (between the notes too) to move them all
    const box = !hit && e.button === 0 && !e.ctrlKey && tr.kind === 'synth' && this.inSelBox(x, y);
    if (box) hit = { n: this.selAnchor(), edge: false };
    if (e.button === 0 && !hit && !e.ctrlKey && !e.shiftKey && this.nearMark(x)) { this.startCursorDrag(); return; }
    if (tr.kind === 'voice') {
      if (app.voice.take) this.drag = { type: 'take', sx: x, orig: tr.startBar, began: false };
      return;
    }
    if (tr.kind !== 'synth') return;
    const total = app.bars * 16;

    if (e.button === 2) { // right button: delete what you touch
      this.drag = { type: 'erase', began: false, empty: !hit };
      if (hit) this.erase(hit.n);
      return;
    }
    if (hit) {
      if (e.ctrlKey) { this.toggleSel(hit.n); return; }
      if (!this.sel.has(hit.n)) { this.sel.clear(); this.toggleSel(hit.n); }
      if (!box && !hit.n.g) {
        app.ui.drawLen = hit.n.l; // like FL: the last touched note sets the length for new ones
        app.toolsChanged?.();
      }
      let began = false;
      if (e.shiftKey && !hit.edge) { // shift-drag = copy
        app.beginEdit();
        began = true;
        const map = new Map([...this.sel].map((n) => [n, { ...n }]));
        for (const t of app.p.tracks) if (t.kind === 'synth') t.notes.push(...t.notes.filter((n) => map.has(n)).map((n) => map.get(n)));
        hit.n = map.get(hit.n);
        this.sel.clear();
        map.forEach((c) => this.sel.add(c));
        regroup(map.values());
      }
      this.drag = {
        type: hit.edge ? 'resize' : 'move', anchor: hit.n, sx: x, sy: y, began, box,
        orig: [...this.sel].filter((n) => !(hit.edge && n.g)).map((n) => ({ n, s: n.s, p: n.p, l: n.l })),
      };
      if (!hit.edge) app.preview(hit.n.p);
    } else if (e.ctrlKey) {
      this.drag = { type: 'band', sx: x, sy: y, x, y, base: new Set(this.sel) };
    } else {
      this.sel.clear();
      const s = Math.floor(this.stepAt(x));
      const ps = this.placePitches(this.pitchAt(y));
      if (s < 0 || s >= total) { this.dirty = true; return; }
      app.beginEdit();
      const l = Math.max(1, Math.min(app.ui.drawLen, total - s));
      const nn = ps.map((p) => ({ s, l, p, v: 0.8 }));
      tr.notes.push(...nn);
      nn.forEach((n) => { this.sel.add(n); app.preview(n.p); });
      // keep holding to move the new note (or chord) around, like FL Studio
      this.drag = { type: 'move', anchor: nn[0], sx: x, sy: y, began: true, chord: nn.length > 1, orig: nn.map((n) => ({ n, s: n.s, p: n.p, l: n.l })) };
      app.changed();
    }
    this.dirty = true;
  }

  // ---- ruler: start point and play loop ----
  // click: move the start point · drag the white marker: move it · drag elsewhere: draw a loop
  // drag a loop edge: resize it · right click: loop menu
  rulerDown(e, x, y) {
    const app = this.app, L = app.p.loop, lap = this.lap;
    if (lap) this.x0 -= Math.floor((this.stepAt(x) - lap.a) / lap.len) * lap.len; // work on the pass that was clicked
    if (e.button === 2) { app.openLoopMenu?.(e.clientX, e.clientY, Math.max(1, Math.floor(this.stepAt(x) / 16) + 1)); return; }
    if (e.button !== 0) return;
    const edge = L && (Math.abs(x - this.X(L.a)) <= 6 ? 'a' : Math.abs(x - this.X(L.b)) <= 6 ? 'b' : null);
    const end = this.nearEnd(x);
    // the marker's triangle sits low in the strip; loop edges and the end win near the top
    if (this.nearMark(x) && !((edge || end) && y < 11)) { this.startCursorDrag(); this.moveCursor(x, e.altKey); return; }
    if (end) { this.drag = { type: 'barsEnd', edited: false }; this.cv.style.cursor = 'ew-resize'; return; }
    if (edge) { this.drag = { type: 'loopEdge', edge }; this.cv.style.cursor = 'ew-resize'; return; }
    this.drag = { type: 'ruler', sx: x, s0: this.snapStep(x, e.altKey), moved: false };
  }

  startCursorDrag() {
    this.drag = { type: 'cursor' };
    this.cv.style.cursor = 'ew-resize';
    this.dirty = true;
  }

  moveCursor(x, fine) {
    this.app.ui.cursor = Math.min(this.snapStep(x, fine), this.app.bars * 16 - 1);
    this.dirty = true;
  }

  rulerMove(e, x) {
    const d = this.drag, app = this.app, total = app.bars * 16, q = e.altKey ? 1 : 4;
    if (d.type === 'cursor') { this.moveCursor(x, e.altKey); return; }
    if (d.type === 'barsEnd') { // drag the end of the song (or loop) to any bar
      const nb = Math.max(1, Math.min(MAX_BARS, Math.round(this.stepAt(x) / 16)));
      if (nb !== app.bars) { app.setBars?.(nb, !d.edited); d.edited = true; }
      this.dirty = true;
      return;
    }
    const L = app.p.loop;
    if (d.type === 'loopEdge') {
      const v = this.snapStep(x, e.altKey);
      if (d.edge === 'a') L.a = Math.max(0, Math.min(v, L.b - q));
      else L.b = Math.min(total, Math.max(v, L.a + q));
      app.loopChanged?.();
    } else if (d.type === 'ruler') {
      if (!d.moved && Math.abs(x - d.sx) < 5) return;
      d.moved = true;
      const s1 = this.snapStep(x, e.altKey);
      let a = Math.min(d.s0, s1), b = Math.max(d.s0, s1);
      if (b - a < q) b = a + q;
      if (b > total) { b = total; a = Math.max(0, b - q); }
      app.p.loop = { a, b, on: true };
      app.loopChanged?.();
    }
    this.dirty = true;
  }

  // ---- Şarkı mode: clips on the lanes under the chords (beats and loaded sounds) ----
  // click: select (the Davul panel edits a beat) · drag: move (beats by bars, sounds by beats,
  // Alt: steps), up/down to another lane · drag the right edge: it repeats as it gets longer ·
  // right click: menu
  beatAt(x, y) {
    const lane = this.laneAt(y);
    let hit = null;
    for (const b of this.app.p.beats || []) {
      if (b.lane !== lane) continue;
      const xs = this.X(b.s), xe = this.X(b.s + b.n);
      if (x >= xs && x <= xe && (!hit || b.s >= hit.b.s)) hit = { b, edge: x > xe - Math.max(6, Math.min(12, (xe - xs) * 0.25)) };
    }
    return hit;
  }

  // Ctrl+click: add/remove a clip · drag on empty lane space: select every clip it touches ·
  // drag (or stretch) one of several selected clips: they all move (stretch) together
  beatDown(e, x, y) {
    const app = this.app, hit = this.beatAt(x, y), set = app.ui.beatSet;
    if (e.button === 2) { app.openBeatMenu?.(hit?.b ?? null, e.clientX, e.clientY, Math.max(0, Math.floor(this.stepAt(x) / 16) * 16), this.laneAt(y)); return; }
    if (e.button !== 0) return;
    if (hit && e.ctrlKey) { app.toggleBeat?.(hit.b.id); return; }
    if (!hit) {
      if (!e.ctrlKey) app.selectBeat?.(null);
      this.drag = { type: 'beatBand', sx: x, sy: y, x, y, base: new Set(e.ctrlKey ? set : []) };
      return;
    }
    const group = set.has(hit.b.id) && set.size > 1;
    if (!group) app.selectBeat?.(hit.b.id);
    const list = group ? app.p.beats.filter((b) => set.has(b.id)) : [hit.b];
    this.drag = { type: hit.edge ? 'beatSize' : 'beatMove', b: hit.b, sx: x, sy: y, began: false, group: list.map((b) => ({ b, s: b.s, n: b.n, lane: b.lane })) };
    this.cv.style.cursor = hit.edge ? 'ew-resize' : 'grabbing';
  }

  applyBeatBand(d) {
    const x0 = Math.min(d.sx, d.x), x1 = Math.max(d.sx, d.x), y0 = Math.min(d.sy, d.y), y1 = Math.max(d.sy, d.y);
    const ids = new Set(d.base);
    for (const b of this.app.p.beats || []) {
      const bx0 = this.X(b.s), bx1 = this.X(b.s + b.n), by0 = CHORD_END + b.lane * LANE_H + 2, by1 = by0 + LANE_H - 4;
      if (bx0 < x1 && bx1 > x0 && by0 < y1 && by1 > y0) ids.add(b.id);
    }
    this.app.setBeatSel?.(ids);
  }

  beatDrag(x, y, fine) {
    const d = this.drag, app = this.app, max = MAX_BARS * 16, G = d.group;
    // beats snap to bars; sounds move by beats and stretch by whole repeats (Alt: single steps)
    const anyBeat = G.some((o) => !o.b.smp);
    const q = anyBeat ? 16 : fine ? 1 : d.type === 'beatMove' ? 4 : G.length === 1 ? G[0].b.len : 4;
    let k = Math.round((x - d.sx) / (q * this.pps)) * q;
    const next = [];
    if (d.type === 'beatMove') {
      k = Math.max(k, -Math.min(...G.map((o) => o.s)));
      k = Math.min(k, max - Math.max(...G.map((o) => o.s + o.n)));
      let dl = Math.round((y - d.sy) / LANE_H);
      dl = Math.max(-Math.min(...G.map((o) => o.lane)), Math.min(MAX_LANES - 1 - Math.max(...G.map((o) => o.lane)), dl));
      for (const o of G) next.push([o.b, o.s + k, o.b.n, o.lane + dl]);
    } else {
      for (const o of G) {
        let n = Math.max(o.b.smp ? 1 : 16, Math.min(max - o.b.s, o.n + k)); // longer = it repeats
        if (o.b.smp && !fine) n = Math.min(max - o.b.s, Math.max(o.b.len, Math.round(n / o.b.len) * o.b.len));
        if (!o.b.smp) n = Math.max(16, Math.floor(n / 16) * 16);
        next.push([o.b, o.b.s, n, o.b.lane]);
      }
    }
    if (next.every(([b, s, n, l]) => b.s === s && b.n === n && b.lane === l)) return;
    if (!d.began) { app.beginEdit(); d.began = true; }
    for (const [b, s, n, l] of next) { b.s = s; b.n = n; b.lane = l; }
    app.beatsChanged?.(); // the song grows if a clip now runs past its end
    this.dirty = true;
  }

  // Where a sound dragged in from the Sesler panel lands: on the lane under the mouse (or the
  // empty one under them), else the first lane with room. Starts on a beat (Alt: any step).
  dropSpot(x, y, len, fine) {
    this.syncHdr();
    const max = MAX_BARS * 16, q = fine ? 1 : 4;
    const s = Math.max(0, Math.min(max - 1, Math.round(this.stepAt(x) / q) * q));
    const used = this.app.p.beats || [], room = Math.min(MAX_LANES, Math.max(1, ...used.map((b) => b.lane + 2)));
    if (y >= CHORD_END && y < CHORD_END + room * LANE_H) return { s, lane: Math.min(this.laneAt(y), room - 1) };
    const free = (l) => !used.some((b) => b.lane === l && b.s < s + len && s < b.s + b.n);
    let lane = 0;
    while (lane < MAX_LANES - 1 && !free(lane)) lane++;
    return { s, lane };
  }

  // ---- lines view editing: reshape only ----
  yOf(p) { return this.Y(p) + this.row / 2; }

  lineHit(x, y) {
    const app = this.app, past = !this.lap && x > this.X(app.bars * 16);
    const tracks = app.p.tracks.filter((t) => t.kind === 'synth' && t.notes.length && !(past && app.stepsOf(t) !== app.bars * 16));
    tracks.sort((a, b) => (b === app.track) - (a === app.track));
    let hit = null;
    for (const pass of ['corner', 'line']) for (const t of tracks) this.withTrack(t, () => this.eachLap(() => { hit ||= this.lineHitHere(x, y, t, pass); }));
    return hit;
  }
  lineHitHere(x, y, t, pass) {
    const L = this.lap, R = 9, ch = this.chains(t);
    for (const n of t.notes) {
      if (L && (n.s < L.a || n.s >= L.b)) continue;
      const d = this.D(n);
      const xs = this.X(d.s), xe = this.X(this.endOf(n)), yn = this.yOf(d.p);
      if (xe < GUT || xs > this.w) continue;
      const m = ch.next.get(n), pv = ch.prev.get(n);
      if (pass === 'corner') {
        if (m) {
          const wa = this.half(n) * this.pps, wb = this.half(m) * this.pps, ym = this.yOf(this.D(m).p);
          if (x >= xe - wa - 2 && x <= xe + wb + 2) {
            const cy = this.yOf(this.bend(n, m, ch).at((x - (xe - wa)) / this.pps));
            if (Math.abs(y - cy) < R && (ym !== yn || Math.abs(x - xe) < 8)) return { kind: 'corner', t, n, T: n.s + n.l, cx: xe, cy: (yn + ym) / 2 };
          }
        } else if (Math.abs(x - xe) < 8 && Math.abs(y - yn) < R) return { kind: 'end', t, n, cx: xe, cy: yn };
        if (!pv && Math.abs(x - xs) < 8 && Math.abs(y - yn) < R) return { kind: 'start', t, n, cx: xs, cy: yn };
      } else {
        const a = xs + (pv ? this.half(n) * this.pps : 0), b = xe - (m ? this.half(n) * this.pps : 0);
        if (x >= a && x <= b && Math.abs(y - yn) < R) return { kind: 'pitch', t, n };
      }
    }
    return null;
  }

  linesDown(e, x, y) {
    const app = this.app;
    const hit = e.button === 0 ? this.lineHit(x, y) : null;
    const f = !e.ctrlKey && (e.button === 2 ? this.frameAt(x, y) : e.button === 0 && this.frameEdge(x, y, hit));
    if (f) {
      if (e.button === 0) this.startStretch(f.id, x); else { this.selectGroup(f.id); app.openGroupMenu(f.id, e.clientX, e.clientY); }
      return;
    }
    if (hit?.n.g && !(e.ctrlKey && hit.kind === 'pitch')) { // a grouped line moves with its group
      if (hit.t !== app.track) app.selectTrack(hit.t.id);
      if (!this.sel.has(hit.n)) this.selectGroup(hit.n.g);
      this.drag = { type: 'move', anchor: hit.n, sx: x, sy: y, began: false, orig: [...this.sel].map((n) => ({ n, s: n.s, p: n.p, l: n.l })) };
      app.preview(hit.n.p);
      this.dirty = true;
      return;
    }
    if (!hit) {
      if (e.button === 0 && e.ctrlKey) { this.drag = { type: 'band', sx: x, sy: y, x, y, base: new Set(this.sel) }; return; }
      if (e.button === 0 && this.inSelBox(x, y)) { // inside the selection's box: move them all
        const a = this.selAnchor();
        this.drag = { type: 'move', anchor: a, sx: x, sy: y, began: false, box: true, orig: [...this.sel].map((n) => ({ n, s: n.s, p: n.p, l: n.l })) };
        app.preview(a.p);
        this.dirty = true;
        return;
      }
      if (e.button === 0 && this.pos == null && this.nearMark(x)) { this.startCursorDrag(); return; }
      this.drag = { type: 'pan', sx: x, sy: y, ox: this.x0t, ot: this.linesView().top, moved: false };
      this.cv.style.cursor = 'grabbing';
      return;
    }
    const t = hit.t;
    if (hit.kind === 'pitch') {
      if (e.ctrlKey) { this.toggleSel(hit.n); return; } // add / remove this line from the selection
      if (this.sel.has(hit.n) && this.sel.size > 1) { // grab the whole selection: moves in time and pitch
        this.drag = { type: 'move', anchor: hit.n, sx: x, sy: y, began: false, orig: [...this.sel].map((n) => ({ n, s: n.s, p: n.p, l: n.l })) };
        app.preview(hit.n.p);
        this.dirty = true;
        return;
      }
      if (t !== app.track) app.selectTrack(t.id);
      this.sel.clear();
      this.sel.add(hit.n);
      this.drag = { type: 'lpitch', n: hit.n, sy: y, op: hit.n.p, began: false };
      app.preview(hit.n.p);
    } else if (hit.kind === 'corner') {
      this.drag = {
        type: 'lcorner', sx: x, began: false,
        ends: t.notes.filter((n) => !n.g && n.s + n.l === hit.T).map((n) => ({ n, l: n.l })),
        starts: t.notes.filter((n) => !n.g && n.s === hit.T).map((n) => ({ n, s: n.s, l: n.l })),
      };
    } else if (hit.kind === 'end') {
      this.drag = { type: 'lend', n: hit.n, sx: x, ol: hit.n.l, began: false };
    } else {
      this.drag = { type: 'lstart', n: hit.n, sx: x, os: hit.n.s, ol: hit.n.l, began: false };
    }
    if (hit.kind !== 'pitch' && t !== app.track) app.selectTrack(t.id);
    this.lineHover = hit;
    this.dirty = true;
  }

  linesMove(x, y) {
    const d = this.drag, app = this.app, total = app.bars * 16;
    const ds = Math.round((x - (d.sx ?? x)) / this.pps);
    const edit = () => { if (!d.began) { app.beginEdit(); d.began = true; } };
    if (d.type === 'pan') {
      const lv = this.linesView();
      if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 3) d.moved = true;
      this.setX0(d.ox - (x - d.sx) / this.pps);
      lv.top = d.ot + (y - d.sy) / lv.row;
    } else if (d.type === 'lpitch') {
      const dp = Math.round((d.sy - y) / this.row);
      let p = d.op + dp;
      if (app.ui.mode !== 'free') p = snapDir(p, dp, app.p.key, app.p.scale);
      p = Math.max(12, Math.min(115, p));
      if (p !== d.n.p) { edit(); d.n.p = p; app.preview(p); app.changed(); }
    } else if (d.type === 'lcorner') {
      let k = ds;
      for (const o of d.ends) k = Math.max(k, 1 - o.l);
      for (const o of d.starts) { k = Math.min(k, o.l - 1); k = Math.max(k, -o.s); }
      const cur = d.ends[0] ? d.ends[0].n.l - d.ends[0].l : d.starts[0] ? d.starts[0].n.s - d.starts[0].s : 0;
      if (k !== cur) {
        edit();
        for (const o of d.ends) o.n.l = o.l + k;
        for (const o of d.starts) { o.n.s = o.s + k; o.n.l = o.l - k; }
        app.changed();
      }
    } else if (d.type === 'lend') {
      const l = Math.max(1, Math.min(total - d.n.s, d.ol + ds));
      if (l !== d.n.l) { edit(); d.n.l = l; app.changed(); }
    } else if (d.type === 'lstart') {
      const k = Math.max(-d.os, Math.min(d.ol - 1, ds));
      if (d.n.s !== d.os + k) { edit(); d.n.s = d.os + k; d.n.l = d.ol - k; app.changed(); }
    }
    this.dirty = true;
  }

  erase(n) {
    if (n.g) return; // a group is deleted whole (Delete, or its right-click menu)
    const tr = this.app.track;
    const i = tr.notes.indexOf(n);
    if (i < 0) return;
    if (!this.drag.began) { this.app.beginEdit(); this.drag.began = true; }
    tr.notes.splice(i, 1);
    this.sel.delete(n);
    this.app.changed();
  }

  move(e) {
    const [x, y] = this.local(e);
    this.hover = { x, y };
    const d = this.drag, app = this.app;
    this.syncHdr();
    if (d?.type === 'mpan') {
      const v = this.flowing ? this.linesView() : this.edit;
      if (!d.keys) this.setX0(d.ox - (x - d.sx) / this.pps, true);
      if (this.drums) { this.grid.scroll(d.og - (y - d.sy)); return; }
      v.top = Math.max(30, Math.min(127, d.ot + (y - d.sy) / v.row));
      this.top = v.top;
      this.dirty = true;
      return;
    }
    if (!d) {
      let cur = 'default';
      this.lineHover = null;
      if (y >= CHORD_END && y < HDR) {
        const hit = x > GUT ? this.beatAt(x, y) : null;
        cur = hit ? (hit.edge ? 'ew-resize' : 'grab') : 'default';
      } else if (y < HDR) {
        const L = app.p.loop;
        const onEdge = L && (Math.abs(x - this.X(L.a)) <= 6 || Math.abs(x - this.X(L.b)) <= 6);
        cur = x <= GUT ? 'default' : y < RULER && (this.nearMark(x) || onEdge || this.nearEnd(x)) ? 'ew-resize' : 'pointer';
      } else if (x < GUT || this.drums) cur = 'pointer';
      else if (this.flowing) {
        const hit = this.lineHit(x, y);
        this.lineHover = hit;
        cur = this.frameEdge(x, y, hit) ? 'ew-resize' : hit?.n.g ? 'move' : !hit ? (this.inSelBox(x, y) ? 'move' : this.pos == null && this.nearMark(x) ? 'ew-resize' : 'grab') : hit.kind === 'pitch' ? (this.sel.has(hit.n) && this.sel.size > 1 ? 'move' : 'ns-resize') : 'ew-resize';
      } else {
        const hit = this.noteAt(x, y);
        cur = app.track.kind === 'synth' && this.frameEdge(x, y, hit) ? 'ew-resize' : hit ? (hit.edge ? 'ew-resize' : 'grab') : app.track.kind === 'synth' && this.inSelBox(x, y) ? 'move'
          : this.nearMark(x) ? 'ew-resize' : app.track.kind === 'synth' ? 'crosshair' : 'default';
      }
      this.cv.style.cursor = cur;
      this.dirty = true;
      return;
    }
    if (['cursor', 'loopEdge', 'ruler', 'barsEnd'].includes(d.type)) { this.rulerMove(e, x); return; }
    if (d.type === 'drumPaint' || d.type === 'drumNames') { this.grid.move(x, y); return; }
    if (d.type === 'beatMove' || d.type === 'beatSize') { this.beatDrag(x, y, e.altKey); return; }
    if (d.type === 'beatBand') { d.x = x; d.y = y; this.applyBeatBand(d); this.dirty = true; return; }
    if (d.type === 'gutter') {
      const p = this.pitchAt(y);
      if (p !== d.p) { app.live.off(d.p, 'mouse'); app.live.on(p, 'mouse'); d.p = p; }
    } else if (['pan', 'lpitch', 'lcorner', 'lend', 'lstart'].includes(d.type)) {
      this.linesMove(x, y);
      return;
    } else if (d.type === 'erase') {
      const hit = this.noteAt(x, y);
      if (hit) this.erase(hit.n);
    } else if (d.type === 'stretch') {
      this.stretchMove(x, e);
    } else if (d.type === 'band') {
      d.x = x; d.y = y;
      this.applyBand(d);
    } else if (d.type === 'take') {
      const bars = Math.round((x - d.sx) / (this.pps * 16));
      const nb = Math.max(0, Math.min(app.bars - 1, d.orig + bars));
      if (nb !== app.track.startBar) {
        if (!d.began) { app.beginEdit(); d.began = true; }
        app.track.startBar = nb;
        app.changed();
      }
    } else if (d.type === 'move') {
      this.cv.style.cursor = 'grabbing';
      const total = app.bars * 16;
      const raw = (x - d.sx) / this.pps;
      const mg = this.magnet(d, raw, e);
      let ds = mg ? mg.k : Math.round(raw);
      const dp = Math.round((d.sy - y) / this.row);
      for (const o of d.orig) { ds = Math.max(ds, -o.s); ds = Math.min(ds, total - o.l - o.s); }
      d.snap = mg && mg.k === ds ? mg.at : null;
      const a = d.orig.find((o) => o.n === d.anchor);
      if (!a) return;
      // With "Gamda kal" a group moves by scale steps, so a moved chord or melody stays in key.
      const { key, scale } = app.p, inKey = app.ui.mode !== 'free';
      const k = inKey ? scaleDeg(snapDir(a.p + dp, dp, key, scale), key, scale) - scaleDeg(a.p, key, scale) : 0;
      const fresh = d.chord && this.placePitches(this.pitchAt(y)); // a chord just placed: rebuilt on the row under the mouse
      const to = fresh ? (o) => fresh[d.orig.indexOf(o)] ?? o.p : (o) => Math.max(12, Math.min(115, inKey ? shiftInScale(o.p, k, key, scale) : o.p + dp));
      if (a.n.s !== a.s + ds || a.n.p !== to(a)) {
        if (!d.began) { app.beginEdit(); d.began = true; }
        if (a.n.p !== to(a)) (fresh || [to(a)]).forEach((m) => app.preview(m));
        for (const o of d.orig) { o.n.s = o.s + ds; o.n.p = to(o); }
        app.changed();
      }
    } else if (d.type === 'resize') {
      const total = app.bars * 16;
      const raw = (x - d.sx) / this.pps;
      const mg = this.magnet(d, raw, e);
      const dl = mg ? mg.k : Math.round(raw);
      const a = d.orig.find((o) => o.n === d.anchor);
      d.snap = mg && a && a.l + dl >= 1 && a.s + a.l + dl <= total ? mg.at : null;
      if (a && a.n.l !== Math.max(1, Math.min(total - a.s, a.l + dl))) {
        if (!d.began) { app.beginEdit(); d.began = true; }
        for (const o of d.orig) o.n.l = Math.max(1, Math.min(total - o.n.s, o.l + dl));
        app.ui.drawLen = a.n.l;
        app.toolsChanged?.();
        app.changed();
      }
    }
    this.dirty = true;
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    const app = this.app;
    if (d?.type === 'gutter') app.live.off(d.p, 'mouse');
    if (d?.type === 'mpan') this.cv.style.cursor = 'default';
    if (d?.type === 'pan') {
      this.cv.style.cursor = 'grab';
      if (!d.moved) this.sel.clear(); // a plain click on empty space drops the selection
    }
    if (d?.box && !d.began) this.sel.clear(); // a click inside the box without moving: let go of it
    if (d?.type === 'erase' && d.empty && !d.began) this.sel.clear(); // right click on empty space: deselect
    if (d?.type === 'ruler' && !d.moved) this.app.ui.cursor = Math.min(d.s0, app.bars * 16 - 1);
    if ((d?.type === 'ruler' && !d.moved) || d?.type === 'cursor') {
      if (app.transport?.playing) app.seek(this.cursor);
    }
    if (d?.type === 'drumPaint') app.drumsChanged(); // the Davul panel shows the same beat
    else if (d?.began) this.dedupe();
    try { this.cv.releasePointerCapture(e.pointerId); } catch { /* */ }
    this.dirty = true;
  }

  // Magnet (toggle: Mıknatıs, Alt held: off for now): a dragged note sticks to the start or
  // end of any other note, or to a bar line, once it comes within a few pixels of it. Moving
  // a group, the edges that stick are its leftmost start, its rightmost end, and the edge
  // nearest to where you grabbed it. Returns { k: shift in steps, at: the step it sticks to }.
  magnet(d, raw, e) {
    if (this.app.settings.snap === false || e.altKey) return null;
    if (!d.mag) {
      const skip = new Set(d.orig.map((o) => o.n)), t = new Set();
      for (let s = 0; s <= this.app.bars * 16; s += 16) t.add(s);
      for (const tr of this.app.p.tracks) {
        if (tr.kind !== 'synth') continue;
        for (const n of tr.notes) if (!skip.has(n)) { t.add(n.s); t.add(n.s + n.l); }
      }
      let edges;
      if (d.type === 'stretch') {
        edges = [d.s0 + d.len];
        const size = stretchPlan(d.notes, d.len)?.size ?? d.len;
        for (const k of [0.5, 1, 1.5, 2, 3, 4]) if (Number.isInteger(size * k)) t.add(d.s0 + size * k); // clean sizes: the rhythm stays exact
      } else if (d.type === 'resize') { const a = d.orig.find((o) => o.n === d.anchor); edges = a ? [a.s + a.l] : []; } else {
        const m0 = this.wrap(this.stepAt(d.sx));
        let lo = Infinity, hi = -Infinity, near = null;
        for (const o of d.orig) {
          lo = Math.min(lo, o.s); hi = Math.max(hi, o.s + o.l);
          for (const v of [o.s, o.s + o.l]) if (near == null || Math.abs(v - m0) < Math.abs(near - m0)) near = v;
        }
        edges = [...new Set([lo, hi, near])];
      }
      d.mag = { targets: [...t].sort((a, b) => a - b), edges };
    }
    const { targets, edges } = d.mag, R = 9 / this.pps; // 9 px, whatever the zoom
    let best = null;
    for (const v of edges) {
      const at = v + raw;
      let lo = 0, hi = targets.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (targets[mid] < at) lo = mid + 1; else hi = mid; }
      for (const T of [targets[lo], targets[lo - 1]]) {
        if (T == null) continue;
        const dist = Math.abs(T - at);
        if (dist <= R && (!best || dist < best.dist)) best = { k: T - v, at: T, dist };
      }
    }
    return best;
  }

  // Thin cyan line where the magnet holds the dragged note, with a small mark at each end.
  drawSnap() {
    const s = this.drag?.snap;
    if (s == null || this.lap) return;
    const g = this.g, x = Math.round(this.X(s)), y0 = HDR, y1 = this.h;
    if (x < GUT || x > this.w) return;
    g.fillStyle = 'rgba(63,224,232,0.18)';
    g.fillRect(x - 1.5, y0, 4, y1 - y0);
    g.fillStyle = SNAP_C;
    g.fillRect(x, y0, 1, y1 - y0);
    g.beginPath(); g.moveTo(x - 4.5, y0); g.lineTo(x + 5.5, y0); g.lineTo(x + 0.5, y0 + 6); g.closePath(); g.fill();
  }

  // The box around 2+ selected notes, in screen pixels (lines view: around the lines).
  selBox() {
    if (this.sel.size < 2 || this.lap) return null;
    let s0 = Infinity, s1 = -Infinity, p0 = 127, p1 = 0;
    for (const n of this.sel) {
      const q = this.flowing ? this.D(n) : n;
      s0 = Math.min(s0, q.s); s1 = Math.max(s1, q.s + q.l); p0 = Math.min(p0, q.p); p1 = Math.max(p1, q.p);
    }
    const [y0, y1] = this.flowing ? [this.yOf(p1) - 9, this.yOf(p0) + 9] : [this.Y(p1), this.Y(p0) + this.row];
    // left/right edges sit exactly on the first note's start and the last note's end, so the
    // box can be lined up with a bar or chord line; only up/down get some room
    return { x0: Math.max(GUT, this.X(s0)), x1: this.X(s1), y0: Math.max(HDR, y0 - 4), y1: y1 + 4 };
  }
  inSelBox(x, y) {
    const b = this.selBox(), m = 4; // a little grab room past the edges
    return !!b && x >= b.x0 - m && x <= b.x1 + m && y >= b.y0 && y <= b.y1;
  }
  // The note a box grab moves by (its pitch sets the scale steps): the highest one.
  selAnchor() {
    let a = null;
    for (const n of this.sel) if (!a || n.p > a.p || (n.p === a.p && n.s < a.s)) a = n;
    return a;
  }
  drawSelBox() {
    const b = this.drag?.type === 'band' ? null : this.selBox();
    const first = this.sel.values().next().value;
    if (!b || (first.g && [...this.sel].every((n) => n.g === first.g))) return; // one group: its own frame shows it
    const g = this.g, grab = this.drag?.box || (this.hover && !this.drag && this.inSelBox(this.hover.x, this.hover.y));
    g.fillStyle = `rgba(255,79,176,${grab ? 0.08 : 0.04})`;
    g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    g.strokeStyle = `rgba(255,79,176,${grab ? 0.7 : 0.4})`; g.lineWidth = 1; g.setLineDash([4, 4]);
    g.strokeRect(Math.round(b.x0) + 0.5, b.y0 + 0.5, Math.round(b.x1) - Math.round(b.x0), b.y1 - b.y0 - 1);
    g.setLineDash([]);
  }

  // Selection rectangle: live, added to what was selected before (Ctrl).
  applyBand(d) {
    const app = this.app, x0 = Math.min(d.sx, d.x), x1 = Math.max(d.sx, d.x), y0 = Math.min(d.sy, d.y), y1 = Math.max(d.sy, d.y);
    this.sel.clear();
    d.base.forEach((n) => this.sel.add(n));
    if (this.flowing) { // every visible line, on any channel
      for (const t of this.app.p.tracks) {
        if (t.kind !== 'synth') continue;
        const T = app.stepsOf(t);
        for (const n of t.notes) {
          if (T !== app.bars * 16 && n.s >= T) continue; // not shown: past the channel's own end
          const q = this.D(n), xs = this.X(q.s), xe = this.X(q.s + q.l), yn = this.yOf(q.p);
          if (xs < x1 && xe > x0 && yn > y0 && yn < y1) this.sel.add(n);
        }
      }
    } else {
      for (const n of this.app.track.notes || []) {
        const nx = this.X(n.s), ny = this.Y(n.p);
        if (nx < x1 && nx + n.l * this.pps > x0 && ny < y1 && ny + this.row > y0) this.sel.add(n);
      }
    }
    growSelection(this.app.p.tracks, this.sel);
  }

  // After an edit, drop notes left exactly on top of another one (same start and pitch).
  dedupe() {
    let changed = false;
    for (const t of this.app.p.tracks) {
      if (t.kind !== 'synth') continue;
      const nn = dedupeNotes(t.notes, this.sel);
      if (nn !== t.notes) { t.notes = nn; changed = true; }
    }
    if (!changed) return;
    const live = new Set(this.app.p.tracks.flatMap((t) => t.notes || []));
    for (const n of [...this.sel]) if (!live.has(n)) this.sel.delete(n);
    this.app.changed();
  }

  wheel(e) {
    e.preventDefault();
    this.syncHdr();
    const [x, y] = this.local(e);
    const view = this.flowing ? this.linesView() : this.edit;
    if (e.ctrlKey && e.shiftKey) { // sideways only: just how wide the notes are
      this.zoomX(Math.exp(-(e.deltaY || e.deltaX) * 0.0018), x);
    } else if (this.drums) {
      if (x < GUT && y > HDR) this.grid.zoom(Math.exp(-e.deltaY * 0.0018), y);
      else if (e.ctrlKey) this.zoomX(Math.exp(-e.deltaY * 0.0018), x);
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.setX0(this.x0t + (e.shiftKey ? e.deltaY : e.deltaX) / this.pps);
      else this.grid.scroll(this.grid.top + e.deltaY * 0.6);
    } else if (e.ctrlKey && x >= GUT) {
      // zoom around the cursor, both ways: far enough out to see a whole song and
      // every note top to bottom without scrolling
      const f = Math.exp(-e.deltaY * 0.0018);
      const anchorX = this.stepAt(x);
      this.pps = Math.max(this.minPps, Math.min(200, this.pps * f));
      this.setX0(anchorX - (x - GUT) / this.pps, true);
      const anchorP = view.top - (y - HDR) / view.row;
      view.row = Math.max(2.5, (this.h - HDR) / 88, Math.min(64, view.row * f)); // stop once all 88 keys fit
      view.top = Math.max(30, Math.min(127, anchorP + (y - HDR) / view.row));
      this.row = view.row; this.top = view.top;
    } else if (e.altKey || (x < GUT && y > HDR)) { // the wheel over the keys: taller or lower keys
      const anchor = this.top - (y - HDR) / view.row;
      view.row = Math.max(2.5, (this.h - HDR) / 88, Math.min(64, view.row * Math.exp(-(e.deltaY || e.deltaX) * 0.0018)));
      view.top = Math.max(30, Math.min(127, anchor + (y - HDR) / view.row));
      this.row = view.row; this.top = view.top;
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dd = e.shiftKey ? e.deltaY : e.deltaX;
      this.setX0(this.x0t + dd / this.pps);
    } else {
      view.top = Math.max(30, Math.min(118, view.top + Math.sign(e.deltaY) * -3));
      if (!this.flowing) this.top = view.top;
    }
    this.dirty = true;
  }

  // Horizontal zoom only (the slider next to Sığdır, Ctrl+Shift+wheel), around canvas x
  // (default: the middle of the view). Rows stay as they are.
  zoomX(f, x = GUT + (this.w - GUT) / 2) {
    const anchor = this.stepAt(x);
    this.pps = Math.max(this.minPps, Math.min(200, this.pps * f));
    this.setX0(anchor - (x - GUT) / this.pps, true);
    this.dirty = true;
  }

  // ---------- drawing ----------
  draw() {
    if (!this.dirty) return;
    this.dirty = false;
    this.syncHdr();
    if (this.pps < this.minPps) this.pps = this.minPps; // the song got shorter or the window narrower
    if (this.pps !== this.shownPps) { this.shownPps = this.pps; this.onZoom?.(); }
    const g = this.g, w = this.w, h = this.h;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = '#07060d';
    g.fillRect(0, 0, w, h);
    const lo = Math.floor(this.top - (h - HDR) / this.row) - 1;
    const hi = Math.ceil(this.top) + 1;
    if (this.drums) this.grid.draw();
    else {
      if (this.flowing) this.drawLines(lo, hi);
      else this.drawEdit(lo, hi);
      this.drawGutter(lo, hi);
    }
    this.drawHeader();
  }

  // Bar lines (where each chord starts) stand out; beat and 1/16 lines fade away as you zoom
  // out, before they crowd into a haze.
  drawColumns(strong) {
    const g = this.g, total = this.app.bars * 16, pps = this.pps;
    const L = this.lap || { a: 0, b: total + 1 };
    const s0 = Math.max(L.a, Math.floor(this.x0)), s1 = Math.min(L.b - 1, Math.ceil(this.x0 + this.visSteps));
    const beatA = strong ? 0.075 * clamp01((pps * 4 - 14) / 26) : 0; // beats 14..40 px apart
    const stepA = strong ? 0.035 * clamp01((pps - 9) / 9) : 0; // steps 9..18 px apart
    // bars squeezed together: every 4th (16th, ...) one stays strong, the rest fade, then go
    let per = 16;
    while (per * pps < 22) per *= 4;
    const dense = per > 16, faint = pps * 16 >= 5;
    const inc = beatA < 0.004 && stepA < 0.004 ? 16 : 1;
    for (let s = Math.ceil(s0 / inc) * inc; s <= s1; s += inc) {
      const x = Math.round(this.X(s));
      if (s % 16 === 0) {
        const major = !dense || s % per === 0;
        if (!major && !faint) continue;
        g.fillStyle = strong ? `rgba(206,184,255,${major ? 0.3 : 0.13})` : 'rgba(255,255,255,0.05)';
        g.fillRect(x, HDR, strong && major && !dense ? 1.5 : 1, this.h - HDR);
        continue;
      }
      const a = s % 4 === 0 ? beatA : stepA;
      if (a < 0.004) continue;
      g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      g.fillRect(x + 0.5, HDR, 1, this.h - HDR);
    }
  }

  // Past the end of the song: darkened. Drawn over the notes, so notes kept there after
  // shortening the song show dimly (they come back when it gets longer again).
  drawPastEnd() {
    const xe = Math.max(GUT, this.X(this.app.bars * 16));
    if (xe < this.w) { this.g.fillStyle = 'rgba(3,2,8,0.75)'; this.g.fillRect(xe, HDR, this.w - xe, this.h - HDR); }
  }

  drawRows(lo, hi) {
    const g = this.g, p = this.app.p, scaleOn = this.app.ui.mode !== 'free';
    for (let m = hi; m >= lo; m--) {
      const y = this.Y(m);
      g.fillStyle = BLACK.has(mod12(m)) ? '#0a0911' : '#100e19';
      g.fillRect(GUT, y, this.w - GUT, this.row);
      if (mod12(m - p.key) === 0) { g.fillStyle = 'rgba(255,70,170,0.07)'; g.fillRect(GUT, y, this.w - GUT, this.row); }
      else if (scaleOn && inScale(m, p.key, p.scale)) { g.fillStyle = 'rgba(255,255,255,0.022)'; g.fillRect(GUT, y, this.w - GUT, this.row); }
      const a = mod12(m) === 0 ? 0.09 : 0.03 * clamp01((this.row - 6) / 8); // thin row lines fade when zoomed out
      if (a > 0.003) { g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`; g.fillRect(GUT, y + this.row - 1, this.w - GUT, 1); }
    }
    const hv = this.hoverPitch();
    if (hv != null && hv >= lo && hv <= hi) { g.fillStyle = 'rgba(255,79,176,0.07)'; g.fillRect(GUT, this.Y(hv), this.w - GUT, this.row); }
  }

  drawEdit(lo, hi) {
    const app = this.app, active = app.track;
    this.drawRows(lo, hi);
    this.drawColumns(true);
    if (active.kind === 'voice') this.drawTake(active);
    for (const t of app.p.tracks) if (t.kind === 'synth' && t !== active) this.drawTrack(t, () => this.eachLap((k) => this.drawBlocks(t, false, k)));
    if (active.kind === 'synth') this.drawBlocks(active, true);

    const g = this.g;
    const hv = this.hover;
    if (hv && !this.drag && active.kind === 'synth' && hv.x > GUT && hv.y > HDR && !this.noteAt(hv.x, hv.y) && !this.frameEdge(hv.x, hv.y)) {
      const s = Math.floor(this.stepAt(hv.x));
      if (s >= 0 && s < app.bars * 16) {
        for (const p of this.placePitches(this.pitchAt(hv.y))) { // Akor: the whole chord
          const x = this.X(s), y = this.Y(p), wd = app.ui.drawLen * this.pps;
          g.fillStyle = active.color;
          g.globalAlpha = 0.22;
          roundRect(g, x + 0.5, y + 1, wd - 1.5, this.row - 2, 3); g.fill();
          g.globalAlpha = 0.7;
          g.strokeStyle = active.color; g.setLineDash([3, 3]); g.lineWidth = 1;
          roundRect(g, x + 0.5, y + 1, wd - 1.5, this.row - 2, 3); g.stroke();
          g.setLineDash([]); g.globalAlpha = 1;
        }
      }
    }
    this.drawGroups();
    this.drawPastEnd();
    this.drawSnap();
    this.drawSelBox();
    this.drawBand();
    this.drawLoopArea();
    this.drawCursorLine();
    this.drawSelInfo();
    if (this.pos != null) {
      const x = this.X(this.pos);
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillRect(Math.round(x), HDR, 1.5, this.h - HDR);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(Math.round(x) - 6, HDR, 6, this.h - HDR);
    }
  }

  centerText(txt, color) {
    const g = this.g;
    g.fillStyle = color;
    g.font = `500 13px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(txt, GUT + (this.w - GUT) / 2, HDR + 30);
    g.textAlign = 'left';
  }

  // lap: which repeat of a channel with another length this is (see withTrack)
  drawBlocks(t, isActive, lap = 0) {
    const g = this.g, pps = this.pps, row = this.row, sel = this.sel, L = this.lap;
    const pos = this.pos == null || (L && Math.floor(this.pos / L.len) !== lap) ? null : this.wrap(this.pos);
    for (const n of t.notes) {
      if (L && n.s >= L.b) continue;
      const x = this.X(n.s), wd = (L ? Math.min(n.l, L.b - n.s) : n.l) * pps;
      if (x + wd < GUT - 4 || x > this.w) continue;
      const y = this.Y(n.p);
      if (y < HDR - row || y > this.h) continue;
      const on = pos != null && n.s <= pos && pos < n.s + n.l;
      if (on) { // sounding right now: glow, so you can follow the rhythm here too
        g.fillStyle = rgba(t.color, isActive ? 0.35 : 0.22);
        roundRect(g, x - 2, y - 2, wd + 3, row + 3, 5); g.fill();
      }
      g.fillStyle = t.color;
      if (!isActive) {
        g.globalAlpha = on ? 0.6 : 0.16;
        roundRect(g, x + 0.5, y + 2, wd - 1.5, row - 4, 2); g.fill();
        g.globalAlpha = 1;
        continue;
      }
      const s = sel.has(n);
      g.globalAlpha = Math.min(1, (s ? 1 : 0.82) * (0.6 + 0.4 * (n.v ?? 0.8)) + (on ? 0.25 : 0));
      roundRect(g, x + 0.5, y + 1, wd - 1.5, row - 2, 3); g.fill();
      g.globalAlpha = 1;
      g.fillStyle = on ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.28)';
      g.fillRect(x + 2, y + 2, Math.max(0, wd - 5), 1);
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(x + wd - 4, y + 3, 2, row - 6);
      if (s) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; roundRect(g, x + 0.5, y + 1, wd - 1.5, row - 2, 3); g.stroke(); }
      if (wd > 28 && row >= 12) {
        g.fillStyle = 'rgba(12,6,20,0.8)';
        g.font = `600 ${Math.min(11, row - 5)}px ${FONT}`;
        g.fillText(midiName(n.p, this.app.flat), x + 5, y + row / 2 + 3.5);
      }
    }
  }

  // ---------- lines view ----------
  // Link each note to the note it glides into (same voice index in the next chord). While a
  // Melodi loop flows, its last notes glide into the first ones of the next pass.
  chains(t) {
    const L = this.lap, groups = new Map();
    for (const n of t.notes) {
      if (L && (n.s < L.a || n.s >= L.b)) continue;
      if (!groups.has(n.s)) groups.set(n.s, []);
      groups.get(n.s).push(n);
    }
    for (const arr of groups.values()) arr.sort((a, b) => a.p - b.p);
    const next = new Map(), prev = new Map();
    for (const [s, arr] of groups) {
      arr.forEach((n, i) => {
        const over = L && s + n.l >= L.b, nxt = groups.get(over ? L.a : s + n.l);
        if (!nxt) return;
        const j = arr.length === 1 ? nearest(nxt, n.p) : Math.round((i * (nxt.length - 1)) / (arr.length - 1));
        const m = nxt[j];
        next.set(n, m);
        if (!prev.has(m)) prev.set(m, n);
      });
    }
    return { next, prev };
  }

  // A line is flat in the middle of a long note and one curve from there to the middle of the
  // next. Where a run keeps climbing (or falling) through short notes it goes straight on
  // through them instead of stopping at each one, so it reads as one smooth sweep.
  endOf(n) { const d = this.D(n), e = d.s + d.l; return this.lap ? Math.min(e, this.lap.b) : e; }
  half(n) { const d = this.D(n); return Math.min((this.endOf(n) - d.s) * 0.5, HALF_MAX); }
  slope(n, m) { return (this.D(m).p - this.D(n).p) / (this.half(n) + this.half(m) || 1); } // pitch per step
  tangent(n, ch) {
    const p = ch.prev.get(n), m = ch.next.get(n), d = this.D(n);
    if (!p || !m || this.endOf(n) - d.s > 2 * HALF_MAX + 0.01) return 0;
    const a = this.slope(p, n), b = this.slope(n, m);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  }
  // The curve from n into the next note m: pitch at `at` steps after the curve starts.
  bend(n, m, ch) {
    const w = this.half(n) + this.half(m), p0 = this.D(n).p, p1 = this.D(m).p, t0 = this.tangent(n, ch) * w, t1 = this.tangent(m, ch) * w;
    return {
      w, p0, p1, t0, t1,
      at: (x) => { const u = clamp01(w ? x / w : 1), v = u * u, c = v * u; return p0 * (2 * c - 3 * v + 1) + t0 * (c - 2 * v + u) + p1 * (3 * v - 2 * c) + t1 * (c - v); },
    };
  }

  // Runs fn once for every pass of the loop that is on screen, with the view shifted to it.
  // Outside a flowing loop: once, as it is.
  eachLap(fn) {
    const L = this.lap;
    if (!L) { fn(0); return; }
    const x0 = this.x0, k0 = Math.floor((x0 - L.a) / L.len), k1 = Math.min(k0 + 400, Math.floor((x0 + this.visSteps - L.a) / L.len));
    for (let k = k0; k <= k1; k++) { this.x0 = x0 - k * L.len; fn(k); }
    this.x0 = x0;
  }

  // The lines of a channel (only: just this note's own piece) as one path.
  flowPath(t, ch, only) {
    const path = new Path2D(), pps = this.pps, L = this.lap;
    this.eachLap(() => {
      for (const n of only ? [only] : t.notes) {
        if (L && (n.s < L.a || n.s >= L.b)) continue;
        const d = this.D(n), m = ch.next.get(n), h = this.half(n), e = this.endOf(n);
        const xs = this.X(d.s + (ch.prev.has(n) ? h : 0)), xe = this.X(e - (m ? h : 0));
        if (xe + 2 * HALF_MAX * pps < GUT - 20 || xs > this.w + 20) continue;
        const y = this.yOf(d.p);
        path.moveTo(xs, y);
        path.lineTo(Math.max(xs, xe), y);
        if (!m || only) continue;
        const b = this.bend(n, m, ch), dx = (b.w * pps) / 3;
        path.bezierCurveTo(xe + dx, this.yOf(b.p0 + b.t0 / 3), xe + 2 * dx, this.yOf(b.p1 - b.t1 / 3), xe + 3 * dx, this.yOf(b.p1));
      }
    });
    return path;
  }

  // y of a sounding note's line at the playhead (follows the glide, so dots never jump)
  yAt(n, ch, pos) {
    const d = this.D(n), e = this.endOf(n), m = ch.next.get(n), p = ch.prev.get(n), h = this.half(n);
    if (m && pos > e - h) return this.yOf(this.bend(n, m, ch).at(pos - (e - h)));
    if (p && pos < d.s + h) return this.yOf(this.bend(p, n, ch).at(pos - d.s + this.half(p)));
    return this.yOf(d.p);
  }

  drawLines(lo, hi) {
    const app = this.app, g = this.g, pos = this.pos, playing = pos != null;
    const I = INTENSITY[app.settings.ambient ?? 'full'] ?? 1;
    const bassT = app.p.tracks.find((t) => t.id === 'bass');
    if (I > 0) this.amb.draw(g, { x: GUT, y: HDR, w: this.w - GUT, h: this.h - HDR }, (pos ?? 0) / 4, playing, I, { bass: bassT?.color || '#ff5d7d' });
    else if (app.settings.grid) this.drawRows(lo, hi);
    if (!playing || !I) this.eachLap(() => this.drawColumns(app.settings.grid)); // playing over the backdrop: just the lines
    const synths = app.p.tracks.filter((t) => t.kind === 'synth' && t.notes.length);
    const active = app.track;
    const chains = new Map();
    for (const t of synths) this.withTrack(t, () => chains.set(t, this.chains(t)));
    for (const t of synths) if (t !== active) this.drawTrack(t, () => this.drawFlow(t, chains.get(t), t.mute ? 0.15 : 0.6));
    if (chains.has(active)) this.drawFlow(active, chains.get(active), active.mute ? 0.2 : 1);
    if (this.song) this.drawPastEnd(); // a Melodi loop never ends: no dark "after the end" here
    if (!this.lap) this.drawLoopArea();

    // selected lines: white core with the channel's glow
    if (this.sel.size) {
      g.lineCap = 'round';
      for (const t of synths) {
        const ch = chains.get(t);
        this.drawTrack(t, () => {
          for (const n of t.notes) {
            if (!this.sel.has(n)) continue;
            const path = this.flowPath(t, ch, n);
            g.strokeStyle = rgba(t.color, 0.4); g.lineWidth = 10; g.stroke(path);
            g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 2.4; g.stroke(path);
          }
        });
      }
    }

    // hovered / grabbed line or bend
    const hl = this.drag?.n ? { kind: this.drag.type === 'lpitch' ? 'pitch' : 'end', n: this.drag.n, t: app.track } : this.lineHover;
    if (hl && chains.has(hl.t)) {
      g.lineCap = 'round';
      if (hl.kind === 'pitch' && hl.n) {
        this.drawTrack(hl.t, () => {
          const path = this.flowPath(hl.t, chains.get(hl.t), hl.n);
          g.strokeStyle = rgba(hl.t.color, 0.35); g.lineWidth = 12; g.stroke(path);
          g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.stroke(path);
        });
      } else if (hl.cx != null && !this.lap) {
        g.fillStyle = rgba(hl.t.color, 0.3);
        g.beginPath(); g.arc(hl.cx, hl.cy, 11, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(hl.cx, hl.cy, 4.5, 0, Math.PI * 2); g.fill();
      }
    }

    if (playing) {
      if (I > 0) this.drawHaze();
      const x = this.X(pos), dots = [];
      for (const t of synths) {
        if (t.mute) continue;
        const ch = chains.get(t);
        this.withTrack(t, () => {
          const L = this.lap, q = this.wrap(this.pos);
          for (const n of t.notes) if (n.s <= q && q < n.s + n.l && !(L && n.s < L.a)) dots.push({ n, t, y: this.yAt(n, ch, q), hit: Math.exp(-(q - n.s) * 0.8) });
        });
      }
      dots.sort((a, b) => a.y - b.y);
      let lastY = -99;
      g.font = `600 12px ${FONT}`;
      for (const { n, t, y, hit } of dots) {
        if (this.fresh.has(n) && I > 0) this.amb.spark(x, y, t.color, t.id === 'bass' ? 10 : 6, t.id === 'bass' ? 1.3 : 1);
        const R = 16 + 16 * hit; // flares up as its note starts
        const glow = g.createRadialGradient(x, y, 0, x, y, R);
        glow.addColorStop(0, rgba(t.color, 0.5 + 0.35 * hit));
        glow.addColorStop(1, rgba(t.color, 0));
        g.fillStyle = glow;
        g.fillRect(x - R, y - R, R * 2, R * 2);
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(x, y, 3 + 1.4 * hit, 0, Math.PI * 2); g.fill();
        if (y - lastY > 13) { g.fillStyle = rgba(t.color, 0.9); g.fillText(midiName(n.p, app.flat), x + 13, y - 9); lastY = y; }
      }
      this.fresh.clear();
    }
    if (I > 0) this.amb.drawSparks(g);
    if (active.kind === 'voice') { if (app.voice?.take) this.eachLap(() => this.drawTake(active)); else this.drawTake(active); }
    this.drawGroups();
    this.drawSnap();
    this.drawSelBox();
    this.drawBand();
    this.drawCursorLine();
    if (this.lap) return;
    if (this.sel.size > 1) this.drawSelInfo();
    else if (!playing && !this.drag && !this.hover) {
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.font = `500 11px ${FONT}`;
      g.fillText('Çizgiyi yukarı/aşağı, kıvrımları sağa/sola çek · Ctrl+tık / Ctrl+sürükle: seç · boş yeri sürükle: kaydır · Ctrl+tekerlek: yakınlaştır', GUT + 12, this.h - 12);
    }
  }

  // Lines come out of the dark on one side and sink back into it on the other.
  drawHaze() {
    const g = this.g, w = Math.min(160, (this.w - GUT) * 0.2);
    for (const [x0, x1] of [[GUT, GUT + w], [this.w, this.w - w]]) {
      const s = g.createLinearGradient(x0, 0, x1, 0);
      s.addColorStop(0, 'rgba(7,6,13,0.92)');
      s.addColorStop(1, 'rgba(7,6,13,0)');
      g.fillStyle = s;
      g.fillRect(Math.min(x0, x1), HDR, w, this.h - HDR);
    }
  }

  drawFlow(t, ch, alpha) {
    const g = this.g, pos = this.pos;
    const path = this.flowPath(t, ch);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (pos == null) { // stopped: whole line, calm glow
      g.strokeStyle = rgba(t.color, 0.14 * alpha); g.lineWidth = 9; g.stroke(path);
      g.strokeStyle = rgba(t.color, 0.9 * alpha); g.lineWidth = 2.4; g.stroke(path);
      return;
    }
    const px = this.X(pos), W = this.w - GUT;
    const fade = (x0, x1, stops) => { const s = g.createLinearGradient(x0, 0, x1, 0); for (const [at, a] of stops) s.addColorStop(at, rgba(t.color, a * alpha)); return s; };
    const part = (x0, x1, strokes) => {
      if (x1 <= x0) return;
      g.save();
      g.beginPath(); g.rect(x0, HDR, x1 - x0, this.h - HDR); g.clip();
      for (const [width, style] of strokes) { g.lineWidth = width; g.strokeStyle = style; g.stroke(path); }
      g.restore();
    };
    // ahead: comes out of the haze on the right and brightens on its way to the dot
    part(Math.max(GUT, px), this.w, [
      [7, fade(px, this.w, [[0, 0.1], [0.5, 0.05], [0.95, 0]])],
      [1.8, fade(px, this.w, [[0, 0.62], [0.35, 0.34], [0.95, 0]])],
    ]);
    // behind: a glowing trail that slowly dies out (never longer than what has been played)
    const len = Math.min(({ short: 0.16, mid: 0.32, long: 0.6 }[this.app.settings.trail] ?? 0.32) * W, this.played * this.pps);
    const x0 = px - len;
    if (len > 1) part(Math.max(GUT, x0), px, [
      [20, fade(x0, px, [[0, 0], [0.5, 0.03], [1, 0.13]])],
      [9, fade(x0, px, [[0, 0], [0.6, 0.1], [1, 0.34]])],
      [2.8, fade(x0, px, [[0, 0], [0.4, 0.4], [1, 1]])],
    ]);
  }

  drawTake(tr) {
    const app = this.app, take = app.voice.take, g = this.g;
    const midY = HDR + (this.h - HDR) / 2;
    if (!take) { this.centerText('Henüz kayıt yok. Mikrofon panelinden kaydet.', 'rgba(166,232,58,0.75)'); return; }
    const steps = app.takeSteps();
    const peaks = app.takePeaks(800);
    const x0 = this.X(tr.startBar * 16), x1 = this.X(tr.startBar * 16 + steps);
    const hh = Math.min(90, (this.h - HDR) / 3);
    g.fillStyle = 'rgba(166,232,58,0.08)';
    roundRect(g, x0, midY - hh - 8, x1 - x0, hh * 2 + 16, 8); g.fill();
    g.fillStyle = tr.color;
    const from = Math.max(GUT, x0), to = Math.min(this.w, x1);
    for (let x = from; x < to; x += 2) {
      const v = peaks[Math.floor(((x - x0) / (x1 - x0)) * peaks.length)] || 0;
      g.fillRect(x, midY - v * hh, 1.4, Math.max(1, v * hh * 2));
    }
    if (!this.flowing) {
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.font = `500 11px ${FONT}`;
      g.fillText('Sürükle: kaydın başladığı ölçüyü değiştir', Math.max(GUT + 6, x0 + 8), midY - hh - 14);
    }
  }

  // Vertical piano on the left (click to hear a note).
  drawGutter(lo, hi) {
    const g = this.g, app = this.app, row = this.row;
    g.fillStyle = '#07060d';
    g.fillRect(0, HDR, GUT, this.h - HDR);
    const lit = new Set(app.live.notes());
    const hv = this.flowing ? null : this.hoverPitch();
    const showKeys = !this.flowing && row >= 7;
    const fs = Math.min(10, Math.max(8, row - 5));
    g.font = `600 ${fs}px ${FONT}`;
    for (let m = hi; m >= lo; m--) {
      const y = this.Y(m);
      const black = BLACK.has(mod12(m)), kw = black ? GUT * 0.62 : GUT - 3;
      if (showKeys) {
        if (lit.has(m)) g.fillStyle = app.track.color;
        else if (m === hv) g.fillStyle = black ? '#8a2f68' : '#ffc2e4';
        else g.fillStyle = black ? '#17141f' : '#c9c5d6';
        g.fillRect(0, y + 0.5, kw, row - 1);
      }
      if (m === hv && row >= 5) { // the row under the mouse (or the note being dragged): pink edge + its name
        g.fillStyle = HOVER_C;
        g.fillRect(0, y + 0.5, 3, row - 1);
        if (row >= 9) {
          g.fillStyle = black || !showKeys ? '#fff' : '#3a0d28';
          g.fillText(midiName(m, app.flat), 6, y + row / 2 + fs * 0.36);
        }
      } else if (mod12(m) === 0 && (showKeys || row >= 6)) {
        g.fillStyle = showKeys ? '#4b4560' : '#4f4a66';
        g.fillText('C' + (Math.floor(m / 12) - 1), GUT - 24, y + row / 2 + 3.5);
      }
    }
  }

  // The pitch to point out on the keys: the note being dragged, else the row under the mouse.
  hoverPitch() {
    const d = this.drag;
    if (d?.type === 'move' || d?.type === 'resize') return d.anchor.p;
    if (d) return null;
    return this.hover && this.hover.x > 0 && this.hover.y > HDR ? this.pitchAt(this.hover.y) : null;
  }

  // The chord over bar b of the view: the chords repeat with the channel that plays them.
  // k: which pass of the flowing loop.
  chordBar(b, k = 0) {
    if (this.song) return b;
    const n = this.app.chordBars, V = this.app.bars, at = this.base / 16 + b + (this.lap?.len === V * 16 ? k * V : 0);
    return ((at % n) + n) % n;
  }

  drawHeader() {
    const g = this.g, app = this.app, p = app.p, total = app.bars * 16;
    g.fillStyle = '#09080f';
    g.fillRect(0, 0, this.w, HDR);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(0, HDR - 1, this.w, 1);
    g.fillRect(GUT, 22, this.w - GUT, 1);
    const loop = app.transport?.loop, hv = this.hover, lap = this.lap;
    this.eachLap((k) => {
      if (loop) {
        const a = Math.max(GUT, this.X(loop.a)), b = Math.min(this.w, this.X(loop.b));
        if (b > a) {
          g.fillStyle = app.rec?.on ? 'rgba(255,77,94,0.22)' : 'rgba(255,79,176,0.14)';
          g.fillRect(a, 0, b - a, RULER);
        }
      } else if (p.loop) { // play loop drawn on the ruler
        const L = p.loop, xa = this.X(L.a), xb = this.X(Math.min(L.b, total));
        const a = Math.max(GUT, xa), b = Math.min(this.w, xb);
        if (b > a) {
          g.fillStyle = L.on ? 'rgba(63,224,232,0.2)' : 'rgba(255,255,255,0.05)';
          g.fillRect(a, 0, b - a, RULER);
          g.fillStyle = L.on ? LOOP_C : 'rgba(255,255,255,0.28)';
          if (xa >= GUT) g.fillRect(xa, 0, 2, RULER);
          if (xb <= this.w) g.fillRect(xb - 2, 0, 2, RULER);
        }
      }
      const curBar = this.pos != null && !k ? Math.floor(this.pos / 16) : -1;
      const s0 = Math.max(0, Math.floor(this.x0)), s1 = Math.ceil(this.x0 + this.visSteps);
      const bw = 16 * this.pps;
      // zoomed far out: number every 2nd/4th/... bar so the labels don't run into each other
      const room = total > 99 * 16 ? 32 : 26; // 3-digit bar numbers need a little more
      const every = bw >= room ? 1 : 2 ** Math.ceil(Math.log2(room / bw));
      for (let b = Math.floor(s0 / 16); b * 16 <= Math.min(s1, total - 1); b++) {
        const x = this.X(b * 16);
        if (x + bw < GUT || (lap && (b * 16 < lap.a || b * 16 >= lap.b))) continue;
        if (bw < 8 && b % every !== 0 && b !== curBar && !p.chords[this.chordBar(b, k)]) continue; // nothing to draw
        g.save();
        g.beginPath(); g.rect(GUT, 0, this.w - GUT, HDR); g.clip();
        if (hv && hv.y < CHORD_END && hv.x >= x && hv.x < x + bw) {
          g.fillStyle = 'rgba(255,255,255,0.05)';
          g.fillRect(x, hv.y < 22 ? 0 : 22, bw, hv.y < 22 ? 22 : CHORD_END - 22);
        }
        if (b % every === 0 || b === curBar) {
          g.fillStyle = b === curBar ? '#ff7ac8' : '#7d7895';
          g.font = `600 11px ${FONT}`;
          g.fillText(String(b + 1), x + (bw < 20 ? 2 : 6), 15);
        }
        const c = p.chords[this.chordBar(b, k)];
        const ch = resolveChord(p, c);
        if (bw < 34) { // too narrow for chord names: a small mark where there is one
          if (ch) { g.fillStyle = b === curBar ? '#fff' : '#8d86a8'; g.fillRect(x + 2, 36, Math.max(2, bw - 4), 3); }
        } else if (ch) {
          g.fillStyle = b === curBar ? '#ffffff' : '#d9d4ee';
          g.font = `600 15px ${FONT}`;
          const label = chordLabel(ch, app.flat);
          g.fillText(label, x + 6, 42);
          const lw = g.measureText(label).width;
          g.fillStyle = '#6f6a88';
          g.font = `500 10px ${FONT}`;
          g.fillText(chordRoman(c, ch), x + 12 + lw, 42);
        } else if (bw >= 52) {
          g.fillStyle = '#4b4662';
          g.font = `500 12px ${FONT}`;
          g.fillText('+ akor', x + 6, 41);
        }
        if (b % every === 0 || bw >= 8) {
          g.fillStyle = 'rgba(255,255,255,0.1)';
          g.fillRect(Math.round(x), 0, 1, CHORD_END);
        }
        g.restore();
      }
    });
    // the end: drag its flag in the ruler to end the song (or loop) on any bar
    const xe = this.X(total);
    if (this.song && xe >= GUT && xe <= this.w + 1) {
      const hot = this.drag?.type === 'barsEnd' || (hv && !this.drag && hv.y < RULER && this.nearEnd(hv.x));
      g.fillStyle = hot ? '#ffb04f' : 'rgba(255,176,79,0.7)';
      g.fillRect(Math.round(xe) - 1, 0, 2, HDR);
      g.beginPath(); g.moveTo(xe, 1); g.lineTo(xe + 9, 5.5); g.lineTo(xe, 10); g.fill();
      if (hot) {
        g.font = `600 10px ${FONT}`;
        const t = `son: ${p.bars}. ölçü`, tw = g.measureText(t).width;
        g.fillStyle = 'rgba(9,8,15,0.9)'; g.fillRect(xe - tw - 12, 2, tw + 8, 16);
        g.fillStyle = '#ffb04f'; g.fillText(t, xe - tw - 8, 14);
      }
    }
    if (this.song) this.drawBeats();
    g.fillStyle = '#09080f';
    g.fillRect(0, 0, GUT, HDR);
    g.fillStyle = '#6f6a88';
    g.font = `500 10px ${FONT}`;
    g.fillText('ÖLÇÜ', 8, 15);
    g.fillText('AKOR', 8, 40);
    if (this.song) { g.fillStyle = '#9a86e0'; g.fillText('BEAT/SES', 8, CHORD_END + 19); }
    // start point: solid while stopped (or being dragged), faint while the playhead runs
    const cx = this.X(this.cursor), grab = this.drag?.type === 'cursor';
    if (cx >= GUT - 1 && (grab || !lap)) {
      g.fillStyle = this.pos == null || grab ? '#fff' : 'rgba(255,255,255,0.35)';
      g.beginPath(); g.moveTo(cx - 6, 12); g.lineTo(cx + 6, 12); g.lineTo(cx, 21); g.fill();
    }
    if (this.pos != null) {
      const x = this.X(this.pos);
      if (x >= GUT) {
        g.fillStyle = '#fff';
        g.beginPath(); g.moveTo(x - 5, 16); g.lineTo(x + 5, 16); g.lineTo(x, 22); g.fill();
      }
    }
  }

  // Clip lanes. Beat clips: a drum pattern, repeated over the clip's length; every hit
  // is a dot (top: hats, middle: snare/clap, bottom: kick/tom; accents white). Sound clips: the
  // sound's waveform, repeated every `len` steps.
  drawBeats() {
    const g = this.g, app = this.app, y0 = CHORD_END, total = app.bars * 16, pps = this.pps;
    const nl = this.lanes(), H = nl * LANE_H + 2;
    g.fillStyle = '#0c0a15';
    g.fillRect(GUT, y0, this.w - GUT, H);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    for (let l = 0; l <= nl; l++) g.fillRect(GUT, y0 + l * LANE_H, this.w - GUT, 1);
    g.save();
    g.beginPath(); g.rect(GUT, y0, this.w - GUT, H); g.clip();
    const bw = 16 * pps;
    if (bw >= 8) {
      g.fillStyle = 'rgba(255,255,255,0.05)';
      for (let b = Math.max(0, Math.floor(this.x0 / 16)); b * 16 <= Math.min(total, this.x0 + this.visSteps); b++) g.fillRect(Math.round(this.X(b * 16)), y0, 1, H);
    }
    const beats = [...(app.p.beats || [])].sort((a, b) => a.s - b.s);
    const at = this.pos != null ? Math.floor(this.pos) : null;
    const hh = LANE_H - 4;
    for (const b of beats) {
      const x = this.X(b.s), w = b.n * pps, y = y0 + b.lane * LANE_H + 2;
      if (x + w < GUT || x > this.w) continue;
      const sel = app.ui.beatSet.has(b.id) || app.ui.beat === b.id, on = at != null && at >= b.s && at < b.s + b.n;
      const C = b.smp ? SMP_C : DRUM_C, every = b.smp ? b.len : b.merged ? b.merged.span : patLen(b.pat);
      g.fillStyle = rgba(C, sel ? 0.32 : on ? 0.26 : 0.16);
      roundRect(g, x + 0.5, y, w - 1, hh, 5); g.fill();
      g.strokeStyle = sel ? '#fff' : rgba(C, on ? 0.95 : 0.6);
      g.lineWidth = sel ? 1.5 : 1;
      roundRect(g, x + 0.5, y + 0.5, w - 1, hh - 1, 5); g.stroke();
      g.fillStyle = rgba(C, 0.4); // where each repeat starts
      for (let r = every; r < b.n; r += every) {
        const xr = Math.round(this.X(b.s + r)) + 0.5;
        if (xr > GUT && xr < this.w) g.fillRect(xr, y + 4, 1, hh - 8);
      }
      if (b.smp) {
        // fades: the part above the ramp is darkened
        const sp = 60 / app.p.bpm / 4, fi = Math.min(w, ((b.fin || 0) / sp) * pps), fo = Math.min(w, ((b.fout || 0) / sp) * pps);
        g.fillStyle = 'rgba(7,6,13,0.5)'; g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1;
        if (fi > 1) { g.beginPath(); g.moveTo(x, y + hh); g.lineTo(x + fi, y); g.lineTo(x, y); g.closePath(); g.fill(); g.beginPath(); g.moveTo(x, y + hh); g.lineTo(x + fi, y); g.stroke(); }
        if (fo > 1) { g.beginPath(); g.moveTo(x + w - fo, y); g.lineTo(x + w, y + hh); g.lineTo(x + w, y); g.closePath(); g.fill(); g.beginPath(); g.moveTo(x + w - fo, y); g.lineTo(x + w, y + hh); g.stroke(); }
        const pk = peaksOf(b.smp), mid = y + hh / 2 + 3, amp = (hh - 12) / 2;
        if (pk) {
          g.fillStyle = sel ? 'rgba(255,255,255,0.75)' : rgba(C, 0.75);
          const x1 = Math.max(GUT, x), x2 = Math.min(this.w, x + w - 1);
          for (let px = Math.floor(x1); px < x2; px += 2) {
            const into = ((px - x) / pps) % b.len / b.len;
            const v = pk[Math.min(pk.length - 1, Math.floor(into * pk.length))] * amp;
            g.fillRect(px, mid - v, 1.5, Math.max(1, v * 2));
          }
        }
      } else {
        const from = Math.max(0, Math.floor((GUT - x) / pps)), to = Math.min(b.n, Math.ceil((this.w - x) / pps));
        for (let i = from; i < to; i++) {
          const cx = x + (i + 0.5) * pps;
          // the patterns playing at this step: its own, or every part of a merged clip under it
          const pats = b.pat ? [[b.pat, i % patLen(b.pat)]] : b.merged.parts.flatMap((pt) => { const r = i % b.merged.span; return r >= pt.o && r < pt.o + pt.n ? [[pt.pat, (r - pt.o) % patLen(pt.pat)]] : []; });
          for (const [rows, ly, rad] of BEAT_DOTS) {
            let v = 0, strong = false;
            for (const id of rows) for (const [pat, k] of pats) { v ||= pat[id][k]; strong ||= isStrong(pat[id][k]); }
            if (!v) continue;
            g.fillStyle = strong ? '#ffffff' : sel ? '#e9e1ff' : '#c4b2ff';
            g.beginPath(); g.arc(cx, y + ly, Math.min(rad, pps * 0.45 + 0.7), 0, Math.PI * 2); g.fill();
          }
        }
      }
      if (w > 46) {
        g.fillStyle = sel ? '#ffffff' : b.smp ? '#c9f7fa' : '#ddd3ff';
        g.font = `600 10px ${FONT}`;
        const reps = b.n / every;
        const tags = b.smp ? [(b.speed ?? 1) !== 1 ? '%' + Math.round(b.speed * 100) : '', b.pitch ? (b.pitch > 0 ? '+' : '') + b.pitch : ''].filter(Boolean).join(' ') : '';
        const nm = b.merged ? `${b.name} (${b.merged.parts.length} beat)` : b.name;
        g.fillText((reps > 1 && Number.isInteger(reps) ? `${nm} ×${reps}` : nm) + (tags ? ' · ' + tags : ''), Math.max(x, GUT) + 6, y + 10);
      }
      if (w > 14) { // grip: pull the right edge to repeat
        g.fillStyle = 'rgba(255,255,255,0.5)';
        g.fillRect(x + w - 6, y + hh / 2 - 5, 1, 10);
        g.fillRect(x + w - 4, y + hh / 2 - 5, 1, 10);
      }
    }
    if (this.drag?.type === 'beatBand') { // selecting clips with a box
      const d = this.drag, bx = Math.min(d.sx, d.x), by = Math.max(y0, Math.min(d.sy, d.y));
      g.fillStyle = 'rgba(255,79,176,0.08)'; g.strokeStyle = 'rgba(255,79,176,0.7)'; g.setLineDash([4, 3]);
      g.fillRect(bx, by, Math.abs(d.x - d.sx), Math.min(y0 + H, Math.max(d.sy, d.y)) - by);
      g.strokeRect(bx + 0.5, by + 0.5, Math.abs(d.x - d.sx), Math.min(y0 + H, Math.max(d.sy, d.y)) - by);
      g.setLineDash([]);
    }
    if (this.drop) { // a sound being dragged in from the Sesler panel
      const d = this.drop, x = this.X(d.s), y = y0 + d.lane * LANE_H + 2;
      g.fillStyle = rgba(SMP_C, 0.18);
      roundRect(g, x + 0.5, y, d.n * pps - 1, hh, 5); g.fill();
      g.strokeStyle = SMP_C; g.setLineDash([4, 3]); g.lineWidth = 1;
      roundRect(g, x + 0.5, y + 0.5, d.n * pps - 1, hh - 1, 5); g.stroke();
      g.setLineDash([]);
    }
    if (!beats.length && !this.drop) {
      g.fillStyle = 'rgba(169,139,255,0.6)';
      g.font = `500 11px ${FONT}`;
      g.fillText('Boş · sağ tıkla: beat ya da yüklediğin bir ses koy · Melodi modunda Davul panelinden "Şarkıya aktar"', GUT + 10, y0 + 19);
    } else if (this.drag?.type === 'beatMove' && nl > 1 && !beats.some((b) => b.lane === nl - 1)) {
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.font = `500 10px ${FONT}`;
      g.fillText('aşağı/yukarı sürükle: başka satıra koy, alt alta olanlar birlikte çalar', GUT + 10, y0 + (nl - 1) * LANE_H + 19);
    }
    const xe = this.X(total);
    if (xe < this.w) { g.fillStyle = 'rgba(3,2,8,0.6)'; g.fillRect(Math.max(GUT, xe), y0, this.w - Math.max(GUT, xe), H); }
    if (this.pos != null) { g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(Math.round(this.X(this.pos)), y0, 1.5, H); }
    g.restore();
  }

  // Start point line in the note area (the running playhead is drawn by each view).
  drawCursorLine() {
    const g = this.g, grab = this.drag?.type === 'cursor';
    if (this.pos != null && !grab) return;
    const x = Math.round(this.X(this.cursor));
    if (x < GUT) return;
    g.fillStyle = grab ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.42)';
    g.fillRect(x, HDR, 1, this.h - HDR);
  }

  // Play loop edges through the note area.
  drawLoopArea() {
    const L = this.app.p.loop;
    if (!L?.on || this.app.transport?.loop) return;
    const g = this.g, total = this.app.bars * 16;
    g.fillStyle = 'rgba(63,224,232,0.4)';
    for (const s of [L.a, Math.min(L.b, total)]) {
      const x = Math.round(this.X(s));
      if (x >= GUT && x <= this.w) g.fillRect(x, HDR, 1, this.h - HDR);
    }
  }

  drawBand() {
    const d = this.drag, g = this.g;
    if (d?.type !== 'band') return;
    g.fillStyle = 'rgba(255,79,176,0.1)'; g.strokeStyle = 'rgba(255,79,176,0.8)'; g.lineWidth = 1;
    g.fillRect(Math.min(d.sx, d.x), Math.min(d.sy, d.y), Math.abs(d.x - d.sx), Math.abs(d.y - d.sy));
    g.strokeRect(Math.min(d.sx, d.x) + 0.5, Math.min(d.sy, d.y) + 0.5, Math.abs(d.x - d.sx), Math.abs(d.y - d.sy));
  }

  // "3 nota seçili" hint while a group is selected.
  drawSelInfo() {
    const n = this.sel.size;
    if (n < 2 || this.drag) return;
    const g = this.g;
    g.font = `500 11px ${FONT}`;
    const all = [...this.sel], grouped = all.every((m) => m.g);
    const txt = grouped
      ? `Grup, ${n} nota · sürükle: taşı · sağ kenarını çek: kısalt/uzat · efektleri Ses & Efekt panelinde · Ctrl+U: çöz`
      : `${n} nota seçili · kutunun içinden sürükle: taşı · oklar: kaydır (Ctrl: akor/oktav) · Ctrl+G: grupla · Esc ya da boşa sağ tık: bırak`;
    const w = g.measureText(txt).width + 16;
    g.fillStyle = 'rgba(9,8,15,0.85)';
    roundRect(g, GUT + 8, this.h - 28, w, 20, 6); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillText(txt, GUT + 16, this.h - 14);
  }
}

// Snap into the scale in the direction of the drag, so one row up is always one scale step up.
function snapDir(p, dir, key, scale) {
  if (!dir) return snapToScale(p, key, scale);
  for (let i = 0; i < 4 && !inScale(p, key, scale); i++) p += Math.sign(dir);
  return p;
}

function nearest(arr, p) {
  let j = 0, d = 999;
  arr.forEach((n, i) => { const dd = Math.abs(n.p - p); if (dd < d) { d = dd; j = i; } });
  return j;
}
