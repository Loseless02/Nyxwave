import { DRUM_ROWS, DRUM_CATS, isDouble, isStrong, patLen } from '../audio/drums.js';
import { drumLayers } from '../audio/transport.js';
import { sampleName } from '../audio/samples.js';
import { FONT, rgba, roundRect } from './paint.js';

export const DRUM_GUT = 132; // the names on the left are wider than piano keys
const FLASH = 220; // ms a name stays lit after its sound is played by hand

// The note area while the Davul channel is selected: one row per drum sound, time to the right.
//  a name: hear it and pick it · a cell: put a hit there (again: take it away) · drag along a
//  row: a row of hits, as far apart as the length buttons say · Shift: strong hit · right
//  button: delete
// It edits Melodi's beat, or in Şarkı mode the beat clip under the mouse; both repeat, and a
// change shows up in every repeat. Works on the Roll it belongs to (time axis, header, scroll).
export class DrumGrid {
  constructor(roll) {
    this.r = roll;
    this.top = 0; // scrolled down by this many px
    this.size = 1; // row height, set with the wheel over the names
    this.lit = new Map(); // row id -> when it was last played by hand
  }

  get app() { return this.r.app; }
  get total() { return this.app.bars * 16; }
  get baseH() { return Math.max(22, Math.min(34, (this.r.h - this.r.hdr) / DRUM_ROWS.length)); }
  get rowH() { return this.baseH * this.size; }
  // Taller or lower rows; the one under the mouse stays there.
  zoom(f, y) {
    const at = (y - this.r.hdr + this.top) / this.rowH;
    this.size = Math.max(14 / this.baseH, Math.min(64 / this.baseH, this.size * f));
    this.scroll(at * this.rowH - (y - this.r.hdr));
  }
  scroll(px) {
    this.top = Math.max(0, Math.min(DRUM_ROWS.length * this.rowH - (this.r.h - this.r.hdr), px));
    this.r.dirty = true;
  }
  y(i) { return this.r.hdr + i * this.rowH - this.top; }
  rowAt(y) { return DRUM_ROWS[Math.floor((y - this.r.hdr + this.top) / this.rowH)] || null; }
  flash(id) { this.lit.set(id, performance.now()); this.r.dirty = true; }

  // What a click at `step` edits: { pat, k: place in it, clip } or null (no beat there).
  // Of clips playing together: the selected one, else the one that started last.
  cell(step, layers = drumLayers(this.app.p, step)) {
    let best = null;
    for (const [pat, k, clip] of layers) {
      if (clip && !clip.pat) continue; // a joined clip isn't edited
      const c = { pat, k, clip };
      if (clip && clip.id === this.app.ui.beat) return c;
      if (!best || clip.s >= best.clip.s) best = c;
    }
    return best;
  }

  // ---------- mouse ----------
  down(e, x, y) {
    const app = this.app, row = this.rowAt(y);
    if (!row) return;
    if (x < DRUM_GUT) {
      if (e.button !== 0) return;
      app.pickDrum(row.id);
      this.r.drag = { type: 'drumNames', row };
      return;
    }
    const step = Math.floor(this.r.stepAt(x));
    if (step < 0 || step >= this.total || (e.button !== 0 && e.button !== 2)) return;
    let c = this.cell(step), began = false;
    if (e.button === 2) {
      this.r.drag = { type: 'drumPaint', row, val: 0, from: step, last: step, gap: 1, began };
      this.paint(step);
      return;
    }
    if (!c) {
      if (drumLayers(app.p, step).length) { app.toast('Birleşik beat burada değişmez: şeritte sağ tık › Ayır'); return; }
      app.newBeatAt(Math.floor(step / 16) * 16); // an empty bar of the song: a beat starts here
      began = true;
      c = this.cell(step);
      if (!c) return;
    }
    if (c.clip) app.selectBeat(c.clip.id);
    const gap = app.ui.drumGap, cur = c.pat[row.id][c.k];
    const want = (gap < 1 ? 3 : 1) + (e.shiftKey ? 1 : 0);
    const off = cur && isDouble(cur) === isDouble(want) && (!e.shiftKey || cur === want);
    this.r.drag = { type: 'drumPaint', row, val: off ? 0 : want, over: true, from: step, last: step, gap: off ? 1 : Math.max(1, gap), began };
    app.pickDrum(row.id, !off);
    this.paint(step);
  }

  // One cell of the stroke. Hits already there are only replaced by the click itself.
  paint(step) {
    const d = this.r.drag, app = this.app;
    if (step < 0 || step >= this.total || (step - d.from) % d.gap) return;
    const c = this.cell(step), cur = c?.pat[d.row.id][c.k];
    if (!c || cur === d.val || (cur && d.val && !d.over)) { d.over = false; return; }
    d.over = false;
    if (!d.began) { app.beginEdit(); d.began = true; }
    c.pat[d.row.id][c.k] = d.val;
    app.changed();
  }

  move(x, y) {
    const d = this.r.drag;
    if (d?.type === 'drumNames') {
      const row = this.rowAt(y);
      if (row && row !== d.row) { d.row = row; this.app.pickDrum(row.id); }
    } else if (d?.type === 'drumPaint') {
      const step = Math.floor(this.r.stepAt(x)), dir = Math.sign(step - d.last);
      while (d.last !== step) { d.last += dir; this.paint(d.last); } // a fast drag skips no cell
    }
    this.r.dirty = true;
  }

  // ---------- drawing ----------
  draw() {
    const { r } = this, g = r.g, app = this.app, H = this.rowH, pps = r.pps, p = app.p, w = r.w;
    this.scroll(this.top); // the window may have changed size
    r.dirty = false;
    const s0 = Math.max(0, Math.floor(r.x0)), s1 = Math.min(this.total - 1, Math.ceil(r.x0 + r.visSteps));
    g.save();
    g.beginPath(); g.rect(DRUM_GUT, r.hdr, w - DRUM_GUT, r.h - r.hdr); g.clip();
    DRUM_ROWS.forEach((row, i) => {
      const y = this.y(i);
      g.fillStyle = i % 2 ? '#0d0b16' : '#100e19';
      g.fillRect(DRUM_GUT, y, w - DRUM_GUT, H);
      if (row.id === app.ui.drumRow) { g.fillStyle = 'rgba(255,255,255,0.035)'; g.fillRect(DRUM_GUT, y, w - DRUM_GUT, H); }
      g.fillStyle = row.cat !== DRUM_ROWS[i - 1]?.cat ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.03)';
      g.fillRect(DRUM_GUT, y, w - DRUM_GUT, 1);
    });
    if (pps >= 4) { // every other beat a little lighter: easier to count
      g.fillStyle = 'rgba(255,255,255,0.022)';
      for (let s = Math.floor(s0 / 8) * 8; s <= s1; s += 8) g.fillRect(r.X(s + 4), r.hdr, 4 * pps, r.h);
    }
    r.drawColumns(true);

    const hv = !r.drag && r.hover && r.hover.y > r.hdr ? r.hover : null;
    const hRow = hv && this.rowAt(hv.y), hStep = hv && hv.x > DRUM_GUT ? Math.floor(r.stepAt(hv.x)) : -1;
    if (hRow) { g.fillStyle = 'rgba(255,79,176,0.07)'; g.fillRect(DRUM_GUT, this.y(DRUM_ROWS.indexOf(hRow)), w, H); }

    let hint = '';
    for (let s = s0; s <= s1; s++) {
      const layers = drumLayers(p, s), x = r.X(s);
      if (!layers.length) { g.fillStyle = 'rgba(3,2,8,0.5)'; g.fillRect(x, r.hdr, pps + 0.5, r.h); }
      const edit = this.cell(s, layers), age = r.pos == null ? -1 : r.pos - s;
      const again = edit && s - (edit.clip?.s ?? 0) >= patLen(edit.pat); // a repeat of the bars before it
      if (edit && !edit.k && again) { g.fillStyle = 'rgba(169,139,255,0.55)'; g.fillRect(Math.round(x), r.hdr, 1.5, r.h); }
      DRUM_ROWS.forEach((row, i) => {
        const y = this.y(i);
        if (y > r.h || y + H < r.hdr) return;
        let v = 0, mine = false;
        for (const [pat, k] of layers) if (pat[row.id][k] && !mine) { v = pat[row.id][k]; mine = pat === edit?.pat; }
        if (v) this.tile(row, x, y, v, mine ? (again ? 0.5 : 1) : 0.3, age >= 0 && age < 1.6 ? 1 - age / 1.6 : 0);
        else if (s === hStep && row === hRow) this.ghost(row, x, y);
      });
      if (s === hStep) hint = !layers.length ? 'Boş yer: tıkla, burada yeni bir beat başlar' : !edit ? 'Birleşik beat: şeritte sağ tık › Ayır, sonra düzenle' : again ? 'Tekrar: burada yaptığın, beat\'in her tekrarında değişir · farklı olsun istersen üstten beat\'i uzat' : '';
    }
    r.drawPastEnd();
    r.drawLoopArea();
    r.drawCursorLine();
    if (r.pos != null) {
      const x = Math.round(r.X(r.pos));
      g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(x, r.hdr, 1.5, r.h);
      g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x - 6, r.hdr, 6, r.h);
    }
    if (hint) {
      g.font = `500 11px ${FONT}`;
      const tw = g.measureText(hint).width + 16;
      g.fillStyle = 'rgba(9,8,15,0.88)'; roundRect(g, DRUM_GUT + 8, r.h - 28, tw, 20, 6); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillText(hint, DRUM_GUT + 16, r.h - 14);
    }
    g.restore();
    this.names(hRow);
  }

  // A hit: strong ones are taller and lighter, two quick ones are two narrow tiles.
  tile(row, x, y, v, alpha, glow) {
    const g = this.r.g, C = DRUM_CATS[row.cat], H = this.rowH, strong = isStrong(v), n = isDouble(v) ? 2 : 1;
    const pad = strong ? 2 : 4, w = this.r.pps / n;
    for (let j = 0; j < n; j++) {
      const tx = x + j * w + 1, tw = Math.max(1.5, w - 2);
      if (glow) { g.fillStyle = rgba(C, 0.45 * glow); roundRect(g, tx - 3, y - 1, tw + 6, H + 2, 7); g.fill(); }
      g.fillStyle = rgba(C, alpha * (strong ? 1 : 0.78) + glow * 0.3);
      roundRect(g, tx, y + pad, tw, H - pad * 2, 4); g.fill();
      const white = (strong ? 0.45 * alpha : 0) + glow * 0.4;
      if (white) { g.fillStyle = rgba('#ffffff', white); roundRect(g, tx, y + pad, tw, H - pad * 2, 4); g.fill(); }
    }
  }
  ghost(row, x, y) {
    const g = this.r.g, C = DRUM_CATS[row.cat], n = this.app.ui.drumGap < 1 ? 2 : 1, w = this.r.pps / n;
    g.fillStyle = rgba(C, 0.18); g.strokeStyle = rgba(C, 0.7); g.lineWidth = 1;
    for (let j = 0; j < n; j++) { roundRect(g, x + j * w + 1.5, y + 4.5, Math.max(1, w - 3), this.rowH - 9, 4); g.fill(); g.stroke(); }
  }

  names(hRow) {
    const { r } = this, g = r.g, app = this.app, H = this.rowH, now = performance.now();
    const rows = app.p.tracks.find((t) => t.kind === 'drums').rows;
    const layers = r.pos == null ? [] : drumLayers(app.p, Math.floor(r.pos)), age = r.pos == null ? 0 : r.pos % 1;
    g.fillStyle = '#0b0913';
    g.fillRect(0, r.hdr, DRUM_GUT, r.h - r.hdr);
    g.save();
    g.beginPath(); g.rect(0, r.hdr, DRUM_GUT, r.h - r.hdr); g.clip();
    DRUM_ROWS.forEach((row, i) => {
      const y = this.y(i), C = DRUM_CATS[row.cat], sel = row.id === app.ui.drumRow;
      if (y > r.h || y + H < r.hdr) return;
      const by = 1 - (now - (this.lit.get(row.id) ?? -FLASH)) / FLASH; // played by hand
      const on = Math.max(by, layers.some(([pat, k]) => pat[row.id][k]) ? 1 - age : 0, 0);
      if (by > 0) r.dirty = true; // keep fading
      g.fillStyle = sel ? '#251f38' : row === hRow ? '#1d1829' : '#141120';
      roundRect(g, 3, y + 1.5, DRUM_GUT - 7, H - 3, 5); g.fill();
      if (on) { g.fillStyle = rgba(C, 0.6 * on); roundRect(g, 3, y + 1.5, DRUM_GUT - 7, H - 3, 5); g.fill(); }
      g.fillStyle = C;
      roundRect(g, 3, y + 1.5, 4, H - 3, 2); g.fill();
      g.fillStyle = sel || on > 0.3 ? '#ffffff' : row === hRow ? '#f1ecfa' : '#c3bcd4';
      g.font = `${sel ? 600 : 500} 12px ${FONT}`;
      const own = rows[row.id].sample; // one of the user's own sounds plays here
      g.fillText(own ? '♪ ' + sampleName(own) : row.name, 14, y + H / 2 + 4, DRUM_GUT - 24);
    });
    g.restore();
  }
}
