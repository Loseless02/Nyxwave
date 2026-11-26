import { midiName, inScale, snapToScale, mod12, chordLabel, resolveChord, roman } from '../music/theory.js';
import { DRUM_ROWS } from '../audio/drums.js';
import { Ambient } from './ambient.js';

const GUT = 58, HDR = 52;
const FONT = '"Bahnschrift", "Segoe UI Variable Text", "Segoe UI", sans-serif';
const BLACK = new Set([1, 3, 6, 8, 10]);
const ease = (t) => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t)))) / 2; // sine-shaped glide
const HALF_MAX = 3; // longest half-glide between two notes, in steps
const EASE = 0.2; // how fast lines follow an edit (lower = softer, more "lag")
const INTENSITY = { off: 0, soft: 0.55, full: 1 };

// Two views on one canvas:
//  piano: a piano-roll editor (place, move, stretch, select, delete notes)
//  lines: every voice as a glowing line gliding into the next note, over a synthwave
//         backdrop that reacts to the beat. Lines can't be added here, only reshaped:
//         drag a line up/down, drag a bend left/right, drag empty space to pan.
// settings.view: 'auto' (piano when stopped, lines while playing) | 'piano' | 'lines'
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
    this.dirty = true;
    this.disp = new WeakMap(); // note -> eased {s, l, p} for the lines view
    this.amb = new Ambient();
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
  get mode() {
    const v = this.app.settings.view || 'auto';
    return v === 'auto' ? (this.pos != null ? 'lines' : 'piano') : v;
  }
  get flowing() { return this.mode === 'lines'; }
  get visSteps() { return (this.w - GUT) / this.pps; }
  X(step) { return GUT + (step - this.x0) * this.pps; }
  Y(p) { return HDR + (this.top - p) * this.row; }
  stepAt(x) { return this.x0 + (x - GUT) / this.pps; }
  pitchAt(y) { return Math.ceil(this.top - (y - HDR) / this.row); }
  setX0(v, now = false) {
    this.x0t = Math.max(0, Math.min(v, this.app.p.bars * 16 - 2));
    if (now || !this.flowing) this.x0 = this.x0t;
    this.dirty = true;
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
  setPos(pos) {
    const app = this.app;
    if (pos !== this.pos) {
      this.pos = pos;
      this.dirty = true;
      if (pos != null && app.settings.follow && !this.drag) {
        const total = app.p.bars * 16;
        this.x0t = Math.max(0, Math.min(pos - this.visSteps * 0.3, Math.max(0, total - this.visSteps * 0.6)));
        this.x0 = this.x0t;
      }
    }
    // ease the view toward its target framing
    const tv = this.flowing ? this.linesView() : this.edit;
    const dr = tv.row - this.row, dt = tv.top - this.top, dx = this.x0t - this.x0;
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

  stepVisual(s) {
    const p = this.app.p;
    const dr = p.tracks.find((t) => t.kind === 'drums');
    if (dr && !dr.mute) for (const row of DRUM_ROWS) if (dr.pattern[row.id]?.[s % 16]) { this.amb.trigger(row.id); this.app.padFlash?.(row.id); }
    for (const t of p.tracks) if (t.kind === 'synth' && !t.mute) for (const n of t.notes) if (n.s === s) this.fresh.add(n);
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
      if (x >= nx && x <= nx + nw && y >= ny && y <= ny + this.row) return { n, edge: x > nx + nw - Math.max(5, Math.min(10, nw * 0.3)) };
    }
    return null;
  }

  down(e) {
    const [x, y] = this.local(e);
    const app = this.app, tr = app.track;
    try { this.cv.setPointerCapture(e.pointerId); } catch { /* synthetic / already released */ }
    if (y < HDR) {
      const bar = Math.floor(this.stepAt(x) / 16);
      if (bar < 0 || bar >= app.p.bars || x < GUT) return;
      if (y < 22) app.seek(bar * 16);
      else app.openChordPicker(bar, e.clientX, e.clientY);
      return;
    }
    if (x < GUT) { // piano keys on the left: audition
      const p = this.pitchAt(y);
      app.live.on(p, 'mouse');
      this.drag = { type: 'gutter', p };
      return;
    }
    if (this.flowing) { this.linesDown(e, x, y); return; }
    if (tr.kind === 'voice') {
      if (app.voice.take) this.drag = { type: 'take', sx: x, orig: tr.startBar, began: false };
      return;
    }
    if (tr.kind !== 'synth') return;
    const total = app.p.bars * 16;
    const hit = this.noteAt(x, y);

    if (e.button === 2) { // right button: delete what you touch
      this.drag = { type: 'erase', began: false };
      if (hit) this.erase(hit.n);
      return;
    }
    if (hit) {
      if (e.ctrlKey) {
        if (this.sel.has(hit.n)) this.sel.delete(hit.n); else this.sel.add(hit.n);
        this.dirty = true;
        return;
      }
      if (!this.sel.has(hit.n)) { this.sel.clear(); this.sel.add(hit.n); }
      app.ui.drawLen = hit.n.l; // like FL: the last touched note sets the length for new ones
      app.toolsChanged?.();
      let began = false;
      if (e.shiftKey && !hit.edge) { // shift-drag = copy
        app.beginEdit();
        began = true;
        const copies = [...this.sel].map((n) => ({ ...n }));
        tr.notes.push(...copies);
        const map = new Map([...this.sel].map((n, i) => [n, copies[i]]));
        hit.n = map.get(hit.n);
        this.sel.clear();
        copies.forEach((c) => this.sel.add(c));
      }
      this.drag = {
        type: hit.edge ? 'resize' : 'move', anchor: hit.n, sx: x, sy: y, began,
        orig: [...this.sel].map((n) => ({ n, s: n.s, p: n.p, l: n.l })),
      };
      if (!hit.edge) app.preview(hit.n.p);
    } else if (e.ctrlKey) {
      this.drag = { type: 'band', sx: x, sy: y, x, y };
    } else {
      this.sel.clear();
      const s = Math.floor(this.stepAt(x));
      let p = this.pitchAt(y);
      if (app.ui.mode !== 'free') p = snapToScale(p, app.p.key, app.p.scale);
      if (s < 0 || s >= total) { this.dirty = true; return; }
      app.beginEdit();
      const n = { s, l: Math.max(1, Math.min(app.ui.drawLen, total - s)), p, v: 0.8 };
      tr.notes.push(n);
      this.sel.add(n);
      app.preview(p);
      // keep holding to move the new note around, like FL Studio
      this.drag = { type: 'move', anchor: n, sx: x, sy: y, began: true, orig: [{ n, s: n.s, p: n.p, l: n.l }] };
      app.changed();
    }
    this.dirty = true;
  }

  // ---- lines view editing: reshape only ----
  half(n) { const d = this.D(n); return Math.min(d.l * 0.5, HALF_MAX); }
  yOf(p) { return this.Y(p) + this.row / 2; }

  lineHit(x, y) {
    const app = this.app;
    const tracks = app.p.tracks.filter((t) => t.kind === 'synth' && t.notes.length);
    tracks.sort((a, b) => (b === app.track) - (a === app.track));
    const R = 9;
    for (const pass of ['corner', 'line']) {
      for (const t of tracks) {
        const ch = this.chains(t);
        for (const n of t.notes) {
          const d = this.D(n);
          const xs = this.X(d.s), xe = this.X(d.s + d.l), yn = this.yOf(d.p);
          if (xe < GUT || xs > this.w) continue;
          const m = ch.next.get(n), pv = ch.prev.get(n);
          if (pass === 'corner') {
            if (m) {
              const wa = this.half(n) * this.pps, wb = this.half(m) * this.pps, ym = this.yOf(this.D(m).p);
              if (x >= xe - wa - 2 && x <= xe + wb + 2) {
                const cy = yn + (ym - yn) * ease((x - (xe - wa)) / (wa + wb || 1));
                if (Math.abs(y - cy) < R && (ym !== yn || Math.abs(x - xe) < 8)) return { kind: 'corner', t, n, T: n.s + n.l, cx: xe, cy: (yn + ym) / 2 };
              }
            } else if (Math.abs(x - xe) < 8 && Math.abs(y - yn) < R) return { kind: 'end', t, n, cx: xe, cy: yn };
            if (!pv && Math.abs(x - xs) < 8 && Math.abs(y - yn) < R) return { kind: 'start', t, n, cx: xs, cy: yn };
          } else {
            const a = xs + (pv ? this.half(n) * this.pps : 0), b = xe - (m ? this.half(n) * this.pps : 0);
            if (x >= a && x <= b && Math.abs(y - yn) < R) return { kind: 'pitch', t, n };
          }
        }
      }
    }
    return null;
  }

  linesDown(e, x, y) {
    const app = this.app;
    const hit = e.button === 0 ? this.lineHit(x, y) : null;
    if (!hit) {
      this.drag = { type: 'pan', sx: x, sy: y, ox: this.x0t, ot: this.linesView().top };
      this.cv.style.cursor = 'grabbing';
      return;
    }
    if (hit.t !== app.track) app.selectTrack(hit.t.id);
    const t = hit.t;
    if (hit.kind === 'pitch') {
      this.drag = { type: 'lpitch', n: hit.n, sy: y, op: hit.n.p, began: false };
      app.preview(hit.n.p);
    } else if (hit.kind === 'corner') {
      this.drag = {
        type: 'lcorner', sx: x, began: false,
        ends: t.notes.filter((n) => n.s + n.l === hit.T).map((n) => ({ n, l: n.l })),
        starts: t.notes.filter((n) => n.s === hit.T).map((n) => ({ n, s: n.s, l: n.l })),
      };
    } else if (hit.kind === 'end') {
      this.drag = { type: 'lend', n: hit.n, sx: x, ol: hit.n.l, began: false };
    } else {
      this.drag = { type: 'lstart', n: hit.n, sx: x, os: hit.n.s, ol: hit.n.l, began: false };
    }
    this.lineHover = hit;
    this.dirty = true;
  }

  linesMove(x, y) {
    const d = this.drag, app = this.app, total = app.p.bars * 16;
    const ds = Math.round((x - (d.sx ?? x)) / this.pps);
    const edit = () => { if (!d.began) { app.beginEdit(); d.began = true; } };
    if (d.type === 'pan') {
      const lv = this.linesView();
      this.setX0(d.ox - (x - d.sx) / this.pps);
      lv.top = d.ot + (y - d.sy) / lv.row;
    } else if (d.type === 'lpitch') {
      let p = d.op + Math.round((d.sy - y) / this.row);
      if (app.ui.mode !== 'free') p = snapToScale(p, app.p.key, app.p.scale);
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
    if (!d) {
      let cur = 'default';
      this.lineHover = null;
      if (y < HDR) cur = x > GUT ? 'pointer' : 'default';
      else if (x < GUT) cur = 'pointer';
      else if (this.flowing) {
        const hit = this.lineHit(x, y);
        this.lineHover = hit;
        cur = !hit ? 'grab' : hit.kind === 'pitch' ? 'ns-resize' : 'ew-resize';
      } else if (app.track.kind === 'synth') {
        const hit = this.noteAt(x, y);
        cur = hit ? (hit.edge ? 'ew-resize' : 'grab') : 'crosshair';
      }
      this.cv.style.cursor = cur;
      this.dirty = true;
      return;
    }
    if (d.type === 'gutter') {
      const p = this.pitchAt(y);
      if (p !== d.p) { app.live.off(d.p, 'mouse'); app.live.on(p, 'mouse'); d.p = p; }
    } else if (['pan', 'lpitch', 'lcorner', 'lend', 'lstart'].includes(d.type)) {
      this.linesMove(x, y);
      return;
    } else if (d.type === 'erase') {
      const hit = this.noteAt(x, y);
      if (hit) this.erase(hit.n);
    } else if (d.type === 'band') {
      d.x = x; d.y = y;
    } else if (d.type === 'take') {
      const bars = Math.round((x - d.sx) / (this.pps * 16));
      const nb = Math.max(0, Math.min(app.p.bars - 1, d.orig + bars));
      if (nb !== app.track.startBar) {
        if (!d.began) { app.beginEdit(); d.began = true; }
        app.track.startBar = nb;
        app.changed();
      }
    } else if (d.type === 'move') {
      this.cv.style.cursor = 'grabbing';
      const total = app.p.bars * 16;
      let ds = Math.round((x - d.sx) / this.pps);
      let dp = Math.round((d.sy - y) / this.row);
      for (const o of d.orig) { ds = Math.max(ds, -o.s); ds = Math.min(ds, total - o.l - o.s); }
      if (d.orig.length === 1 && app.ui.mode !== 'free') {
        const o = d.orig[0];
        dp = snapToScale(o.p + dp, app.p.key, app.p.scale) - o.p;
      }
      const a = d.orig.find((o) => o.n === d.anchor);
      if (a && (a.n.s !== a.s + ds || a.n.p !== a.p + dp)) {
        if (!d.began) { app.beginEdit(); d.began = true; }
        if (a.n.p !== a.p + dp) app.preview(a.p + dp);
        for (const o of d.orig) { o.n.s = o.s + ds; o.n.p = Math.max(12, Math.min(115, o.p + dp)); }
        app.changed();
      }
    } else if (d.type === 'resize') {
      const total = app.p.bars * 16;
      const dl = Math.round((x - d.sx) / this.pps);
      const a = d.orig.find((o) => o.n === d.anchor);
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
    if (d?.type === 'gutter') this.app.live.off(d.p, 'mouse');
    if (d?.type === 'band') {
      const x0 = Math.min(d.sx, d.x), x1 = Math.max(d.sx, d.x), y0 = Math.min(d.sy, d.y), y1 = Math.max(d.sy, d.y);
      for (const n of this.app.track.notes || []) {
        const nx = this.X(n.s), ny = this.Y(n.p);
        if (nx < x1 && nx + n.l * this.pps > x0 && ny < y1 && ny + this.row > y0) this.sel.add(n);
      }
    }
    if (d?.type === 'pan') this.cv.style.cursor = 'grab';
    try { this.cv.releasePointerCapture(e.pointerId); } catch { /* */ }
    this.dirty = true;
  }

  wheel(e) {
    e.preventDefault();
    const [x, y] = this.local(e);
    const view = this.flowing ? this.linesView() : this.edit;
    if (e.ctrlKey) {
      // zoom around the cursor (lines view zooms both ways)
      const f = Math.exp(-e.deltaY * 0.0015);
      const anchorX = this.stepAt(x);
      this.pps = Math.max(6, Math.min(90, this.pps * f));
      this.setX0(anchorX - (x - GUT) / this.pps, true);
      if (this.flowing) {
        const anchorP = this.top - (y - HDR) / this.row;
        view.row = Math.max(4, Math.min(40, view.row * f));
        view.top = anchorP + (y - HDR) / view.row;
        this.row = view.row; this.top = view.top;
      }
    } else if (e.altKey) {
      const anchor = this.top - (y - HDR) / view.row;
      view.row = Math.max(4, Math.min(40, view.row * Math.exp(-e.deltaY * 0.0015)));
      view.top = anchor + (y - HDR) / view.row;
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

  // ---------- drawing ----------
  draw() {
    if (!this.dirty) return;
    this.dirty = false;
    const g = this.g, w = this.w, h = this.h;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = '#07060d';
    g.fillRect(0, 0, w, h);
    const lo = Math.floor(this.top - (h - HDR) / this.row) - 1;
    const hi = Math.ceil(this.top) + 1;
    if (this.flowing) this.drawLines(lo, hi);
    else this.drawEdit(lo, hi);
    this.drawGutter(lo, hi);
    this.drawHeader();
  }

  drawColumns(strong) {
    const g = this.g, total = this.app.p.bars * 16;
    const s0 = Math.max(0, Math.floor(this.x0)), s1 = Math.min(total, Math.ceil(this.x0 + this.visSteps));
    for (let s = s0; s <= s1; s++) {
      const x = Math.round(this.X(s)) + 0.5;
      if (s % 16 === 0) g.fillStyle = strong ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.045)';
      else if (!strong) continue;
      else if (s % 4 === 0) g.fillStyle = 'rgba(255,255,255,0.07)';
      else if (this.pps >= 12) g.fillStyle = 'rgba(255,255,255,0.028)';
      else continue;
      g.fillRect(x, HDR, 1, this.h - HDR);
    }
    const xe = this.X(total);
    if (xe < this.w) { g.fillStyle = 'rgba(3,2,8,0.75)'; g.fillRect(xe, HDR, this.w - xe, this.h - HDR); }
  }

  drawRows(lo, hi) {
    const g = this.g, p = this.app.p, scaleOn = this.app.ui.mode !== 'free';
    for (let m = hi; m >= lo; m--) {
      const y = this.Y(m);
      g.fillStyle = BLACK.has(mod12(m)) ? '#0a0911' : '#100e19';
      g.fillRect(GUT, y, this.w - GUT, this.row);
      if (mod12(m - p.key) === 0) { g.fillStyle = 'rgba(255,70,170,0.07)'; g.fillRect(GUT, y, this.w - GUT, this.row); }
      else if (scaleOn && inScale(m, p.key, p.scale)) { g.fillStyle = 'rgba(255,255,255,0.022)'; g.fillRect(GUT, y, this.w - GUT, this.row); }
      g.fillStyle = mod12(m) === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.03)';
      g.fillRect(GUT, y + this.row - 1, this.w - GUT, 1);
    }
  }

  drawEdit(lo, hi) {
    const app = this.app, active = app.track;
    this.drawRows(lo, hi);
    this.drawColumns(true);
    if (active.kind === 'voice') this.drawTake(active);
    for (const t of app.p.tracks) if (t.kind === 'synth' && t !== active) this.drawBlocks(t, false);
    if (active.kind === 'synth') this.drawBlocks(active, true);

    const g = this.g;
    const hv = this.hover;
    if (hv && !this.drag && active.kind === 'synth' && hv.x > GUT && hv.y > HDR && !this.noteAt(hv.x, hv.y)) {
      const s = Math.floor(this.stepAt(hv.x));
      let p = this.pitchAt(hv.y);
      if (app.ui.mode !== 'free') p = snapToScale(p, app.p.key, app.p.scale);
      if (s >= 0 && s < app.p.bars * 16) {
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
    const d = this.drag;
    if (d?.type === 'band') {
      g.fillStyle = 'rgba(255,79,176,0.1)'; g.strokeStyle = 'rgba(255,79,176,0.8)'; g.lineWidth = 1;
      g.fillRect(Math.min(d.sx, d.x), Math.min(d.sy, d.y), Math.abs(d.x - d.sx), Math.abs(d.y - d.sy));
      g.strokeRect(Math.min(d.sx, d.x) + 0.5, Math.min(d.sy, d.y) + 0.5, Math.abs(d.x - d.sx), Math.abs(d.y - d.sy));
    }
    if (this.pos != null) {
      const x = this.X(this.pos);
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillRect(Math.round(x), HDR, 1.5, this.h - HDR);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(Math.round(x) - 6, HDR, 6, this.h - HDR);
    }
    if (active.kind === 'drums') this.centerText('Davul düzeni Davul panelinde · pad veya Numpad ile çal', 'rgba(169,139,255,0.8)');
  }

  centerText(txt, color) {
    const g = this.g;
    g.fillStyle = color;
    g.font = `500 13px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(txt, GUT + (this.w - GUT) / 2, HDR + 30);
    g.textAlign = 'left';
  }

  drawBlocks(t, isActive) {
    const g = this.g, pps = this.pps, row = this.row, sel = this.sel;
    for (const n of t.notes) {
      const x = this.X(n.s), wd = n.l * pps;
      if (x + wd < GUT - 4 || x > this.w) continue;
      const y = this.Y(n.p);
      if (y < HDR - row || y > this.h) continue;
      const on = this.pos != null && n.s <= this.pos && this.pos < n.s + n.l;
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
  // Link each note to the note it glides into (same voice index in the next chord).
  chains(t) {
    const groups = new Map();
    for (const n of t.notes) {
      if (!groups.has(n.s)) groups.set(n.s, []);
      groups.get(n.s).push(n);
    }
    for (const arr of groups.values()) arr.sort((a, b) => a.p - b.p);
    const next = new Map(), prev = new Map();
    for (const [s, arr] of groups) {
      arr.forEach((n, i) => {
        const nxt = groups.get(s + n.l);
        if (!nxt) return;
        const j = arr.length === 1 ? nearest(nxt, n.p) : Math.round((i * (nxt.length - 1)) / (arr.length - 1));
        const m = nxt[j];
        next.set(n, m);
        if (!prev.has(m)) prev.set(m, n);
      });
    }
    return { next, prev };
  }

  flowPath(t, ch, only) {
    const path = new Path2D(), pps = this.pps;
    const minX = GUT - 200, maxX = this.w + 200;
    for (const head of only ? [only] : t.notes) {
      if (!only && ch.prev.has(head)) continue;
      let n = head, d = this.D(n), yn = this.yOf(d.p);
      let started = false;
      for (let guard = 0; guard < 4096; guard++) {
        const xs = this.X(d.s), xe = this.X(d.s + d.l);
        const m = ch.next.get(n);
        if (xe < minX && m) { n = m; d = this.D(n); yn = this.yOf(d.p); continue; }
        if (!started) {
          const pv = only ? ch.prev.get(n) : null;
          path.moveTo(Math.max(xs + (pv ? this.half(n) * pps : 0), minX), yn);
          started = true;
        }
        if (!m) { path.lineTo(xe, yn); break; }
        const wa = this.half(n) * pps, wb = this.half(m) * pps, ym = this.yOf(this.D(m).p);
        path.lineTo(xe - wa, yn);
        if (only) break;
        if (Math.abs(ym - yn) < 0.01) path.lineTo(xe + wb, ym);
        else for (let k = 1; k <= 14; k++) { const u = k / 14; path.lineTo(xe - wa + (wa + wb) * u, yn + (ym - yn) * ease(u)); }
        if (xe > maxX) break;
        n = m; d = this.D(n); yn = ym;
      }
    }
    return path;
  }

  // y of a sounding note's line at the playhead (follows the glide, so dots never jump)
  yAt(n, ch, pos) {
    const d = this.D(n), yn = this.yOf(d.p), e = d.s + d.l;
    const m = ch.next.get(n), p = ch.prev.get(n);
    if (m && pos > e - this.half(n)) return yn + (this.yOf(this.D(m).p) - yn) * ease((pos - (e - this.half(n))) / (this.half(n) + this.half(m)));
    if (p && pos < d.s + this.half(n)) { const yp = this.yOf(this.D(p).p); return yp + (yn - yp) * ease((pos - (d.s - this.half(p))) / (this.half(p) + this.half(n))); }
    return yn;
  }

  drawLines(lo, hi) {
    const app = this.app, g = this.g, pos = this.pos, playing = pos != null;
    const I = INTENSITY[app.settings.ambient ?? 'full'] ?? 1;
    const bassT = app.p.tracks.find((t) => t.id === 'bass');
    if (I > 0) this.amb.draw(g, { x: GUT, y: HDR, w: this.w - GUT, h: this.h - HDR }, (pos ?? 0) / 4, playing, I, { bass: bassT?.color || '#ff5d7d' });
    else if (app.settings.grid) this.drawRows(lo, hi);
    this.drawColumns(app.settings.grid);
    const synths = app.p.tracks.filter((t) => t.kind === 'synth' && t.notes.length);
    const active = app.track;
    const chains = new Map(synths.map((t) => [t, this.chains(t)]));
    for (const t of synths) if (t !== active) this.drawFlow(t, chains.get(t), t.mute ? 0.15 : 0.6);
    if (chains.has(active)) this.drawFlow(active, chains.get(active), active.mute ? 0.2 : 1);

    // hovered / grabbed line or bend
    const hl = this.drag?.n ? { kind: this.drag.type === 'lpitch' ? 'pitch' : 'end', n: this.drag.n, t: app.track } : this.lineHover;
    if (hl && chains.has(hl.t)) {
      g.lineCap = 'round';
      if (hl.kind === 'pitch' && hl.n) {
        const path = this.flowPath(hl.t, chains.get(hl.t), hl.n);
        g.strokeStyle = rgba(hl.t.color, 0.35); g.lineWidth = 12; g.stroke(path);
        g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.stroke(path);
      } else if (hl.cx != null) {
        g.fillStyle = rgba(hl.t.color, 0.3);
        g.beginPath(); g.arc(hl.cx, hl.cy, 11, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(hl.cx, hl.cy, 4.5, 0, Math.PI * 2); g.fill();
      }
    }

    if (playing) {
      const x = this.X(pos);
      const grd = g.createLinearGradient(0, HDR, 0, this.h);
      grd.addColorStop(0, 'rgba(255,255,255,0.85)');
      grd.addColorStop(1, 'rgba(255,255,255,0.1)');
      g.fillStyle = grd;
      g.fillRect(Math.round(x), HDR, 1.5, this.h - HDR);
      const dots = [];
      for (const t of synths) {
        if (t.mute) continue;
        const ch = chains.get(t);
        for (const n of t.notes) if (n.s <= pos && pos < n.s + n.l) dots.push({ n, t, y: this.yAt(n, ch, pos) });
      }
      dots.sort((a, b) => a.y - b.y);
      let lastY = -99;
      g.font = `600 12px ${FONT}`;
      for (const { n, t, y } of dots) {
        if (this.fresh.has(n) && I > 0) this.amb.spark(x, y, t.color, t.id === 'bass' ? 10 : 6, t.id === 'bass' ? 1.3 : 1);
        g.fillStyle = rgba(t.color, 0.22);
        g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.fill();
        g.fillStyle = t.color;
        g.beginPath(); g.arc(x, y, 3.6, 0, Math.PI * 2); g.fill();
        if (y - lastY > 13) { g.fillText(midiName(n.p, app.flat), x + 11, y + 4); lastY = y; }
      }
      this.fresh.clear();
    }
    if (I > 0) this.amb.drawSparks(g);
    if (active.kind === 'voice') this.drawTake(active);
    if (!playing && !this.drag && !this.hover) {
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.font = `500 11px ${FONT}`;
      g.fillText('Çizgiyi yukarı/aşağı, kıvrımları sağa/sola çek · boş yeri sürükle: kaydır · Ctrl+tekerlek: yakınlaştır', GUT + 12, this.h - 12);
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
    const px = this.X(pos);
    // ahead: faint dotted guide that fades to the right
    g.save();
    g.beginPath(); g.rect(px, HDR, this.w - px, this.h - HDR); g.clip();
    const fg = g.createLinearGradient(px, 0, this.w, 0);
    fg.addColorStop(0, rgba(t.color, 0.45 * alpha));
    fg.addColorStop(1, rgba(t.color, 0.04 * alpha));
    g.strokeStyle = fg;
    g.setLineDash([2, 6]);
    g.lineWidth = 1.4; g.stroke(path);
    g.restore();
    // behind: a comet trail that slowly dies out
    const len = ({ short: 0.16, mid: 0.32, long: 0.6 }[this.app.settings.trail] ?? 0.32) * (this.w - GUT);
    const x0 = px - len;
    g.save();
    g.beginPath(); g.rect(Math.max(GUT, x0), HDR, px - Math.max(GUT, x0), this.h - HDR); g.clip();
    const glow = g.createLinearGradient(x0, 0, px, 0);
    glow.addColorStop(0, rgba(t.color, 0));
    glow.addColorStop(0.7, rgba(t.color, 0.08 * alpha));
    glow.addColorStop(1, rgba(t.color, 0.32 * alpha));
    g.strokeStyle = glow; g.lineWidth = 11; g.stroke(path);
    const core = g.createLinearGradient(x0, 0, px, 0);
    core.addColorStop(0, rgba(t.color, 0));
    core.addColorStop(0.55, rgba(t.color, 0.45 * alpha));
    core.addColorStop(1, rgba(t.color, alpha));
    g.strokeStyle = core; g.lineWidth = 2.6; g.stroke(path);
    g.restore();
    g.setLineDash([]);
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
    const hv = this.hover && this.hover.y > HDR && !this.drag ? this.pitchAt(this.hover.y) : null;
    const showKeys = !this.flowing && row >= 7;
    g.font = `600 ${Math.min(10, Math.max(8, row - 5))}px ${FONT}`;
    for (let m = hi; m >= lo; m--) {
      const y = this.Y(m);
      const black = BLACK.has(mod12(m));
      if (showKeys) {
        if (lit.has(m)) g.fillStyle = app.track.color;
        else if (m === hv) g.fillStyle = black ? '#3a3350' : '#ffffff';
        else g.fillStyle = black ? '#17141f' : '#c9c5d6';
        g.fillRect(0, y + 0.5, black ? GUT * 0.62 : GUT - 3, row - 1);
      }
      if (mod12(m) === 0 && (showKeys || row >= 6)) {
        g.fillStyle = showKeys ? '#4b4560' : '#4f4a66';
        g.fillText('C' + (Math.floor(m / 12) - 1), GUT - 24, y + row / 2 + 3.5);
      }
    }
  }

  drawHeader() {
    const g = this.g, app = this.app, p = app.p, total = p.bars * 16;
    g.fillStyle = '#09080f';
    g.fillRect(0, 0, this.w, HDR);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(0, HDR - 1, this.w, 1);
    g.fillRect(GUT, 22, this.w - GUT, 1);
    const loop = app.transport?.loop;
    if (loop) {
      const a = Math.max(GUT, this.X(loop.a)), b = Math.min(this.w, this.X(loop.b));
      if (b > a) {
        g.fillStyle = app.rec?.on ? 'rgba(255,77,94,0.22)' : 'rgba(255,79,176,0.14)';
        g.fillRect(a, 0, b - a, 22);
      }
    }
    const curBar = this.pos != null ? Math.floor(this.pos / 16) : -1;
    const hv = this.hover;
    const s0 = Math.max(0, Math.floor(this.x0)), s1 = Math.ceil(this.x0 + this.visSteps);
    for (let b = Math.floor(s0 / 16); b * 16 <= Math.min(s1, total - 1); b++) {
      const x = this.X(b * 16), bw = 16 * this.pps;
      if (x + bw < GUT) continue;
      g.save();
      g.beginPath(); g.rect(GUT, 0, this.w - GUT, HDR); g.clip();
      if (hv && hv.y < HDR && hv.x >= x && hv.x < x + bw) {
        g.fillStyle = 'rgba(255,255,255,0.05)';
        g.fillRect(x, hv.y < 22 ? 0 : 22, bw, hv.y < 22 ? 22 : HDR - 22);
      }
      g.fillStyle = b === curBar ? '#ff7ac8' : '#7d7895';
      g.font = `600 11px ${FONT}`;
      g.fillText(String(b + 1), x + 6, 15);
      const c = p.chords[b];
      const ch = resolveChord(p, c);
      if (ch) {
        g.fillStyle = b === curBar ? '#ffffff' : '#d9d4ee';
        g.font = `600 15px ${FONT}`;
        const label = chordLabel(ch, app.flat);
        g.fillText(label, x + 6, 42);
        const lw = g.measureText(label).width;
        g.fillStyle = '#6f6a88';
        g.font = `500 10px ${FONT}`;
        g.fillText(roman(c.deg, ch.ints), x + 12 + lw, 42);
      } else {
        g.fillStyle = '#4b4662';
        g.font = `500 12px ${FONT}`;
        g.fillText('+ akor', x + 6, 41);
      }
      g.fillStyle = 'rgba(255,255,255,0.1)';
      g.fillRect(Math.round(x), 0, 1, HDR);
      g.restore();
    }
    g.fillStyle = '#09080f';
    g.fillRect(0, 0, GUT, HDR);
    g.fillStyle = '#6f6a88';
    g.font = `500 10px ${FONT}`;
    g.fillText('ÖLÇÜ', 8, 15);
    g.fillText('AKOR', 8, 40);
    if (this.pos != null) {
      const x = this.X(this.pos);
      if (x >= GUT) {
        g.fillStyle = '#fff';
        g.beginPath(); g.moveTo(x - 5, 16); g.lineTo(x + 5, 16); g.lineTo(x, 22); g.fill();
      }
    }
  }
}

const rgbCache = new Map();
function rgba(hex, a) {
  let c = rgbCache.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
    rgbCache.set(hex, c);
  }
  return `rgba(${c},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

function nearest(arr, p) {
  let j = 0, d = 999;
  arr.forEach((n, i) => { const dd = Math.abs(n.p - p); if (dd < d) { d = dd; j = i; } });
  return j;
}

function roundRect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
