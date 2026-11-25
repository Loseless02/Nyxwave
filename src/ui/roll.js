import { midiName, inScale, snapToScale, mod12, chordLabel, resolveChord, roman } from '../music/theory.js';

const GUT = 48, HDR = 52;
const FONT = '"Bahnschrift", "Segoe UI Variable Text", "Segoe UI", sans-serif';

// Piano roll + flowing visualiser on one canvas.
export class Roll {
  constructor(canvas, app) {
    this.cv = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.app = app;
    this.x0 = 0;
    this.pps = 22;
    this.top = 84;
    this.row = 13;
    this.pos = null;
    this.hover = null;
    this.drag = null;
    this.dirty = true;
    this.resize();
    new ResizeObserver(() => { this.resize(); this.dirty = true; }).observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.dirty = true; });
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('dblclick', (e) => this.dbl(e));
  }

  resize() {
    const r = this.cv.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = Math.max(100, r.width); this.h = Math.max(100, r.height);
    this.cv.width = Math.round(this.w * dpr); this.cv.height = Math.round(this.h * dpr);
    this.cv.style.width = this.w + 'px'; this.cv.style.height = this.h + 'px';
    this.dpr = dpr;
  }

  get visSteps() { return (this.w - GUT) / this.pps; }
  X(step) { return GUT + (step - this.x0) * this.pps; }
  Y(p) { return HDR + (this.top - p) * this.row; }
  stepAt(x) { return this.x0 + (x - GUT) / this.pps; }
  pitchAt(y) { return Math.round(this.top - (y - HDR) / this.row + 0.5); }

  // Fit every synth note vertically (the flow view looks best seeing all voices).
  fitAll() {
    let lo = 127, hi = 0;
    for (const t of this.app.p.tracks) for (const n of t.notes || []) { lo = Math.min(lo, n.p); hi = Math.max(hi, n.p); }
    if (lo > hi) { lo = 55; hi = 79; }
    const rows = hi - lo + 4;
    this.row = Math.max(6, Math.min(16, (this.h - HDR) / rows));
    this.top = hi + 2;
    this.dirty = true;
  }

  centerOn(track) {
    const ns = track?.notes;
    if (!ns?.length) return;
    let lo = 127, hi = 0;
    for (const n of ns) { lo = Math.min(lo, n.p); hi = Math.max(hi, n.p); }
    const rows = (this.h - HDR) / this.row;
    this.top = Math.min(108, Math.round((lo + hi) / 2 + rows / 2));
    this.dirty = true;
  }

  setPos(pos) {
    if (pos === this.pos) return;
    this.pos = pos;
    if (pos != null && this.app.ui.follow && !this.drag) {
      const want = pos - this.visSteps * 0.3;
      const total = this.app.p.bars * 16;
      this.x0 = Math.max(0, Math.min(want, Math.max(0, total - this.visSteps * 0.6)));
    }
    this.dirty = true;
  }

  // ---------- interaction ----------
  local(e) { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  noteAt(x, y) {
    const tr = this.app.track;
    if (tr.kind !== 'synth') return null;
    for (let i = tr.notes.length - 1; i >= 0; i--) {
      const n = tr.notes[i];
      const nx = this.X(n.s), ny = this.Y(n.p), nw = n.l * this.pps;
      if (x >= nx && x <= nx + nw && y >= ny && y <= ny + this.row) return { n, edge: x > nx + nw - Math.min(7, nw / 3) };
    }
    return null;
  }

  down(e) {
    const [x, y] = this.local(e);
    const app = this.app, tr = app.track;
    this.cv.setPointerCapture(e.pointerId);
    if (y < HDR) {
      const bar = Math.floor(this.stepAt(x) / 16);
      if (bar < 0 || bar >= app.p.bars || x < GUT) return;
      if (y < 22) app.seek(bar * 16);
      else app.openChordPicker(bar, e.clientX, e.clientY);
      return;
    }
    if (x < GUT) { // gutter = audition keyboard
      const p = this.pitchAt(y);
      app.live.on(p, 'mouse');
      this.drag = { type: 'gutter', p };
      return;
    }
    if (tr.kind === 'voice') {
      if (app.voice.take) this.drag = { type: 'take', sx: x, orig: tr.startBar, began: false };
      return;
    }
    if (tr.kind !== 'synth') return;
    const hit = this.noteAt(x, y);
    if (e.button === 2 || e.altKey) {
      this.drag = { type: 'erase', began: false };
      if (hit) this.erase(hit.n);
      return;
    }
    if (hit) {
      app.ui.sel = hit.n;
      this.drag = { type: hit.edge ? 'resize' : 'move', n: hit.n, sx: x, sy: y, os: hit.n.s, op: hit.n.p, ol: hit.n.l, began: false };
      if (!hit.edge) app.preview(hit.n.p);
    } else {
      const s = Math.floor(this.stepAt(x));
      let p = this.pitchAt(y);
      if (app.ui.mode !== 'free') p = snapToScale(p, app.p.key, app.p.scale);
      if (s < 0 || s >= app.p.bars * 16) return;
      app.beginEdit();
      const n = { s, l: Math.min(app.ui.drawLen, app.p.bars * 16 - s), p, v: 0.8 };
      tr.notes.push(n);
      app.ui.sel = n;
      app.preview(p);
      this.drag = { type: 'resize', n, sx: x, sy: y, os: n.s, op: n.p, ol: n.l, began: true, created: true };
      app.changed();
    }
    this.dirty = true;
  }

  erase(n) {
    const tr = this.app.track;
    const i = tr.notes.indexOf(n);
    if (i < 0) return;
    if (!this.drag.began) { this.app.beginEdit(); this.drag.began = true; }
    tr.notes.splice(i, 1);
    if (this.app.ui.sel === n) this.app.ui.sel = null;
    this.app.changed();
  }

  move(e) {
    const [x, y] = this.local(e);
    this.hover = { x, y };
    const d = this.drag, app = this.app;
    if (!d) {
      const hit = y > HDR && x > GUT ? this.noteAt(x, y) : null;
      this.cv.style.cursor = y < HDR ? 'pointer' : hit ? (hit.edge ? 'ew-resize' : 'grab') : app.track.kind === 'synth' || x < GUT ? 'crosshair' : 'default';
      this.dirty = true;
      return;
    }
    if (d.type === 'gutter') {
      const p = this.pitchAt(y);
      if (p !== d.p) { app.live.off(d.p, 'mouse'); app.live.on(p, 'mouse'); d.p = p; }
    } else if (d.type === 'erase') {
      const hit = this.noteAt(x, y);
      if (hit) this.erase(hit.n);
    } else if (d.type === 'take') {
      const bars = Math.round((x - d.sx) / (this.pps * 16));
      const nb = Math.max(0, Math.min(app.p.bars - 1, d.orig + bars));
      if (nb !== app.track.startBar) {
        if (!d.began) { app.beginEdit(); d.began = true; }
        app.track.startBar = nb;
        app.changed();
      }
    } else if (d.type === 'move' || d.type === 'resize') {
      const n = d.n, total = app.p.bars * 16;
      const ds = Math.round((x - d.sx) / this.pps);
      if (d.type === 'move') {
        let p = d.op + Math.round((d.sy - y) / this.row);
        if (app.ui.mode !== 'free') p = snapToScale(p, app.p.key, app.p.scale);
        const s = Math.max(0, Math.min(total - n.l, d.os + ds));
        if (s !== n.s || p !== n.p) {
          if (!d.began) { app.beginEdit(); d.began = true; }
          if (p !== n.p) app.preview(p);
          n.s = s; n.p = p;
          app.changed();
        }
      } else {
        const l = Math.max(1, Math.min(total - n.s, d.ol + ds));
        if (l !== n.l) {
          if (!d.began) { app.beginEdit(); d.began = true; }
          n.l = l;
          app.changed();
        }
      }
    }
    this.dirty = true;
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    if (d?.type === 'gutter') this.app.live.off(d.p, 'mouse');
    if (d?.created) this.app.ui.drawLen = d.n.l; // remember last drawn length
    try { this.cv.releasePointerCapture(e.pointerId); } catch { /* */ }
    this.dirty = true;
  }

  dbl(e) {
    const [x, y] = this.local(e);
    const hit = this.noteAt(x, y);
    if (hit) { this.drag = { began: false }; this.erase(hit.n); this.drag = null; }
  }

  wheel(e) {
    e.preventDefault();
    const [x] = this.local(e);
    if (e.altKey) {
      this.row = Math.max(6, Math.min(22, this.row * (1 - e.deltaY * 0.0015)));
    } else if (e.ctrlKey) {
      const anchor = this.stepAt(x);
      this.pps = Math.max(6, Math.min(70, this.pps * (1 - e.deltaY * 0.0015)));
      this.x0 = Math.max(0, anchor - (x - GUT) / this.pps);
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const d = e.shiftKey ? e.deltaY : e.deltaX;
      this.x0 = Math.max(0, Math.min(this.app.p.bars * 16 - 4, this.x0 + d / this.pps));
    } else {
      this.top = Math.max(40, Math.min(108, this.top + Math.sign(e.deltaY) * -3));
    }
    this.dirty = true;
  }

  // ---------- drawing ----------
  draw() {
    if (!this.dirty) return;
    this.dirty = false;
    const g = this.g, app = this.app, p = app.p, w = this.w, h = this.h;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = '#07060d';
    g.fillRect(0, 0, w, h);
    const total = p.bars * 16;
    const s0 = Math.max(0, Math.floor(this.x0)), s1 = Math.ceil(this.x0 + this.visSteps);
    const lo = Math.floor(this.top - (h - HDR) / this.row) - 1;

    const grid = app.settings.grid;
    // rows (only with the grid on: off = clean dark background, just faint bar lines)
    if (grid) for (let m = this.top; m >= lo; m--) {
      const y = this.Y(m);
      const pc = mod12(m - p.key);
      if (pc === 0) g.fillStyle = 'rgba(255,70,170,0.07)';
      else if (inScale(m, p.key, p.scale)) g.fillStyle = 'rgba(255,255,255,0.028)';
      else g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(GUT, y, w - GUT, this.row);
      g.fillStyle = 'rgba(255,255,255,0.035)';
      g.fillRect(GUT, y + this.row - 1, w - GUT, 1);
    }
    // columns
    for (let s = s0; s <= Math.min(s1, total); s++) {
      const x = Math.round(this.X(s)) + 0.5;
      if (!grid) { if (s % 16) continue; g.fillStyle = 'rgba(255,255,255,0.045)'; }
      else if (s % 16 === 0) g.fillStyle = 'rgba(255,255,255,0.16)';
      else if (s % 4 === 0) g.fillStyle = 'rgba(255,255,255,0.07)';
      else if (this.pps >= 12) g.fillStyle = 'rgba(255,255,255,0.025)';
      else continue;
      g.fillRect(x, HDR, 1, h - HDR);
    }
    if (this.X(total) < w) {
      g.fillStyle = 'rgba(5,4,10,0.75)';
      g.fillRect(this.X(total), HDR, w - this.X(total), h - HDR);
    }

    const pos = this.pos;
    const flow = app.ui.flow;
    const synths = p.tracks.filter((t) => t.kind === 'synth');
    const active = app.track;

    if (active.kind === 'voice') this.drawTake(active);

    for (const t of synths) {
      if (t === active) continue;
      if (flow) this.drawFlow(t, 0.4, pos);
      else this.drawBlocks(t, false, pos);
    }
    if (active.kind === 'synth') {
      if (flow) this.drawFlow(active, 1, pos);
      else this.drawBlocks(active, true, pos);
    }

    // playhead + labels
    if (pos != null) {
      const x = this.X(pos);
      const grd = g.createLinearGradient(0, HDR, 0, h);
      grd.addColorStop(0, 'rgba(255,255,255,0.9)');
      grd.addColorStop(1, 'rgba(255,255,255,0.15)');
      g.fillStyle = grd;
      g.fillRect(Math.round(x), HDR, 1.5, h - HDR);
      const sounding = [];
      for (const t of synths) {
        if (t.mute) continue;
        for (const n of t.notes) if (n.s <= pos && pos < n.s + n.l) sounding.push({ n, t });
      }
      sounding.sort((a, b) => b.n.p - a.n.p);
      let lastY = -99;
      g.font = `600 12px ${FONT}`;
      for (const { n, t } of sounding) {
        const y = this.Y(n.p) + this.row / 2;
        g.fillStyle = t.color;
        g.globalAlpha = 0.25;
        g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
        g.beginPath(); g.arc(x, y, 3.5, 0, Math.PI * 2); g.fill();
        if (y - lastY > 13) {
          g.fillText(midiName(n.p, app.flat), x + 10, y + 4);
          lastY = y;
        }
      }
    }

    if (active.kind === 'drums') {
      g.fillStyle = 'rgba(169,139,255,0.8)';
      g.font = `500 13px ${FONT}`;
      g.textAlign = 'center';
      g.fillText('Davul düzeni alttaki panelde', GUT + (w - GUT) / 2, HDR + 28);
      g.textAlign = 'left';
    }

    this.drawGutter(lo);
    this.drawHeader(s0, s1, total);
  }

  drawBlocks(t, isActive, pos) {
    const g = this.g, pps = this.pps, sel = this.app.ui.sel;
    const xMin = GUT - 4, xMax = this.w;
    for (const n of t.notes) {
      const x = this.X(n.s), w = n.l * pps;
      if (x + w < xMin || x > xMax) continue;
      const y = this.Y(n.p);
      if (y < HDR - this.row || y > this.h) continue;
      const on = pos != null && n.s <= pos && pos < n.s + n.l;
      g.fillStyle = t.color;
      if (isActive) {
        g.globalAlpha = on ? 0.35 : 0.14;
        roundRect(g, x - 2, y - 2, w + 3, this.row + 3, 5); g.fill();
        g.globalAlpha = 0.55 + 0.45 * (n.v ?? 0.8);
        roundRect(g, x + 0.5, y + 1, w - 1.5, this.row - 2, 3); g.fill();
        g.globalAlpha = 1;
        if (n === sel) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; roundRect(g, x + 0.5, y + 1, w - 1.5, this.row - 2, 3); g.stroke(); }
        if (w > 30 && this.pps >= 14) {
          g.fillStyle = 'rgba(10,6,20,0.75)';
          g.font = `600 9px ${FONT}`;
          g.fillText(midiName(n.p, this.app.flat), x + 4, y + this.row - 3.5);
        }
      } else {
        g.globalAlpha = on ? 0.45 : 0.17;
        roundRect(g, x + 0.5, y + 2, w - 1.5, this.row - 4, 2); g.fill();
        g.globalAlpha = 1;
      }
    }
  }

  // Notes as continuous glowing lines that bend into the next chord, like voice leading.
  drawFlow(t, alpha, pos) {
    const g = this.g, pps = this.pps;
    const groups = new Map();
    for (const n of t.notes) {
      if (!groups.has(n.s)) groups.set(n.s, []);
      groups.get(n.s).push(n);
    }
    for (const arr of groups.values()) arr.sort((a, b) => a.p - b.p);
    const path = new Path2D();
    const xMax = this.w;
    for (const [s, arr] of groups) {
      arr.forEach((n, i) => {
        const xs = this.X(s), xe = this.X(s + n.l);
        if (xe < GUT - 40 || xs > xMax) return;
        const y = this.Y(n.p) + this.row / 2;
        const nxt = groups.get(s + n.l);
        path.moveTo(xs, y);
        if (nxt) {
          const j = arr.length === 1 ? nearest(nxt, n.p) : Math.round((i * (nxt.length - 1)) / (arr.length - 1));
          const y2 = this.Y(nxt[j].p) + this.row / 2;
          const cw = Math.min(pps * 1.6, (xe - xs) * 0.45);
          path.lineTo(xe - cw, y);
          path.bezierCurveTo(xe - cw * 0.45, y, xe - cw * 0.55, y2, xe, y2);
        } else path.lineTo(xe - 1, y);
      });
    }
    g.lineCap = 'round';
    if (pos == null) {
      g.strokeStyle = t.color;
      g.globalAlpha = 0.12 * alpha; g.lineWidth = 7; g.stroke(path);
      g.globalAlpha = 0.75 * alpha; g.lineWidth = 2; g.stroke(path);
    } else {
      const px = this.X(pos);
      // future: faint dotted guide that fades out to the right
      g.save();
      g.beginPath(); g.rect(px, HDR, this.w - px, this.h - HDR); g.clip();
      const fg = g.createLinearGradient(px, 0, this.w, 0);
      fg.addColorStop(0, rgba(t.color, 0.42 * alpha));
      fg.addColorStop(1, rgba(t.color, 0.04 * alpha));
      g.strokeStyle = fg;
      g.setLineDash([2, 6]);
      g.lineWidth = 1.4; g.stroke(path);
      g.restore();
      // past: a comet trail that slowly dies out behind the playhead (like a contrail)
      const len = ({ short: 0.16, mid: 0.32, long: 0.6 }[this.app.settings.trail] ?? 0.32) * (this.w - GUT);
      const x0 = px - len;
      g.save();
      g.beginPath(); g.rect(Math.max(GUT, x0), HDR, px - Math.max(GUT, x0), this.h - HDR); g.clip();
      const glow = g.createLinearGradient(x0, 0, px, 0);
      glow.addColorStop(0, rgba(t.color, 0));
      glow.addColorStop(0.7, rgba(t.color, 0.08 * alpha));
      glow.addColorStop(1, rgba(t.color, 0.3 * alpha));
      g.strokeStyle = glow; g.lineWidth = 11; g.stroke(path);
      const core = g.createLinearGradient(x0, 0, px, 0);
      core.addColorStop(0, rgba(t.color, 0));
      core.addColorStop(0.55, rgba(t.color, 0.45 * alpha));
      core.addColorStop(1, rgba(t.color, alpha));
      g.strokeStyle = core; g.lineWidth = 2.6; g.stroke(path);
      g.restore();
    }
    g.globalAlpha = 1;
    g.setLineDash([]);
  }

  drawTake(tr) {
    const app = this.app, take = app.voice.take, g = this.g;
    const midY = HDR + (this.h - HDR) / 2;
    g.font = `500 13px ${FONT}`;
    g.textAlign = 'center';
    if (!take) {
      g.fillStyle = 'rgba(166,232,58,0.75)';
      g.fillText('Henüz kayıt yok. Alttaki Mikrofon panelinden kaydet.', GUT + (this.w - GUT) / 2, midY);
      g.textAlign = 'left';
      return;
    }
    g.textAlign = 'left';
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
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.font = `500 11px ${FONT}`;
    g.fillText('Sürükle: kaydın başladığı ölçüyü değiştir', Math.max(GUT + 6, x0 + 8), midY - hh - 14);
  }

  drawGutter(lo) {
    const g = this.g, p = this.app.p;
    const grid = this.app.settings.grid;
    g.fillStyle = grid ? '#0c0a16' : '#07060d';
    g.fillRect(0, HDR, GUT, this.h - HDR);
    g.font = `500 10px ${FONT}`;
    for (let m = this.top; m >= lo; m--) {
      const y = this.Y(m);
      if (grid) {
        const black = [1, 3, 6, 8, 10].includes(mod12(m));
        g.fillStyle = black ? '#1a1726' : '#2a2638';
        g.fillRect(GUT - 14, y + 1, 12, this.row - 2);
      }
      if (mod12(m) === 0 || (grid && mod12(m - p.key) === 0)) {
        g.fillStyle = grid && mod12(m - p.key) === 0 ? '#ff7ac8' : '#5f5a78';
        g.fillText(midiName(m, this.app.flat), 6, y + this.row - 3);
      }
    }
    const hv = this.hover;
    if (hv && hv.y > HDR && !this.drag) {
      const m = this.pitchAt(hv.y), y = this.Y(m);
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.fillRect(GUT, y, this.w - GUT, this.row);
      if (hv.x < GUT || this.app.track.kind === 'synth') {
        g.fillStyle = '#fff';
        g.fillText(midiName(m, this.app.flat), 6, y + this.row - 3);
      }
    }
    if (grid) {
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.fillRect(GUT - 1, HDR, 1, this.h - HDR);
    }
  }

  drawHeader(s0, s1, total) {
    const g = this.g, app = this.app, p = app.p;
    g.fillStyle = '#0b0915';
    g.fillRect(0, 0, this.w, HDR);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(0, HDR - 1, this.w, 1);
    g.fillRect(GUT, 22, this.w - GUT, 1);
    const curBar = this.pos != null ? Math.floor(this.pos / 16) : -1;
    const hv = this.hover;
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
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fillRect(Math.round(x), 0, 1, HDR);
      g.restore();
    }
    g.fillStyle = '#0b0915';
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
