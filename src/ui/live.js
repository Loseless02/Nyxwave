import { SCALES, snapToScale, mod12, diatonic } from '../music/theory.js';
import { BASIC_DRUMS } from '../audio/drums.js';
import { drumAt, trackSteps } from '../audio/transport.js';

const DRUM_PCS = [0, 2, 4, 5, 7, 9]; // with the drum channel selected: C D E F G A -> the basic drums

// Live playing: computer keys, piano clicks and MIDI, with optional capture into the roll.
export class Live {
  constructor(app) {
    this.app = app;
    this.held = new Map();
  }

  binding(code) { return this.app.settings.keys[code]; }

  // Physical layout never changes: a key always means the same piano key.
  codeToMidi(code) {
    const b = this.binding(code);
    return b?.t === 'note' ? 12 * (this.app.ui.octave + 1) + b.o : null;
  }

  // midi -> key code, for labelling the on-screen piano.
  hintMap() {
    const out = new Map();
    for (const code of Object.keys(this.app.settings.keys)) {
      const m = this.codeToMidi(code);
      if (m != null && !out.has(m)) out.set(m, code);
    }
    return out;
  }

  // The notes one key plays: itself (Serbest), snapped into the scale (Gamda kal), or a chord
  // on it (Akor): the scale's own chord on a note of the scale, a major chord (7: dominant 7)
  // on a note outside it, so black keys play chords too.
  expand(midi) {
    const { ui, p } = this.app;
    if (ui.mode === 'free') return [midi];
    if (ui.mode === 'scale') return [snapToScale(midi, p.key, p.scale)];
    const steps = SCALES[p.scale === 'penta' ? 'minor' : p.scale].steps;
    const deg = steps.indexOf(mod12(midi - p.key));
    const ints = deg < 0 ? (p.seventh ? [0, 4, 7, 10] : [0, 4, 7]) : diatonic(p.key, p.scale, deg, p.seventh).ints;
    return ints.map((i) => midi + i);
  }

  on(midi, src = 'k', vel = 0.85) {
    const id = src + midi;
    if (this.held.has(id)) return;
    const app = this.app;
    if (!app.ensureAudio()) return;
    const tr = app.track, e = app.engine, now = e.ctx.currentTime;
    if (tr.kind === 'drums') {
      const r = DRUM_PCS.indexOf(mod12(midi));
      if (r >= 0) this.drum(BASIC_DRUMS[r], vel);
      this.held.set(id, { midis: [], handles: [], drum: true });
      return;
    }
    const target = tr.kind === 'synth' ? tr : app.p.tracks[0];
    const midis = this.expand(midi);
    const handles = midis.map((m) => e.playNote(target, m, now, null, vel));
    const rec = { midis, handles, vel, track: target };
    const r = app.recInfo?.();
    const pos = app.transport.position();
    if (r && pos != null && tr.kind === 'synth') rec.start = this.snap(pos, r);
    this.held.set(id, rec);
    app.liveChanged();
  }

  // Quantize a playhead position into the record loop.
  snap(pos, r) {
    let s = Math.round(pos / r.q) * r.q;
    if (s >= r.b) s = r.a;
    if (s < r.a) s = r.a;
    return s;
  }

  off(midi, src = 'k') {
    const id = src + midi;
    const rec = this.held.get(id);
    if (!rec) return;
    this.held.delete(id);
    const app = this.app, now = app.engine.ctx.currentTime;
    for (const h of rec.handles) h.release(now);
    const r = app.recInfo?.();
    if (rec.start != null && r) {
      const pos = app.transport.position();
      if (pos != null) {
        let len = pos - rec.start;
        if (len < -r.q / 2) len += r.b - r.a; // released after the loop wrapped
        let l = Math.max(r.q, Math.round(len / r.q) * r.q);
        const t = rec.track, room = trackSteps(app.p, t), s = rec.start % room; // a channel with its own length repeats
        l = Math.min(l, r.b - rec.start, room - s);
        // history is pushed once per loop pass by the recorder, not per note.
        // Playing the same note again on a later pass replaces it instead of stacking a hidden copy.
        const kept = t.notes.filter((n) => n.g && n.s === s).map((n) => n.p); // a note group is not edited
        t.notes = t.notes.filter((n) => n.g || !(n.s === s && rec.midis.includes(n.p)));
        for (const m of rec.midis) if (!kept.includes(m)) t.notes.push({ s, l, p: m, v: rec.vel });
        app.changed();
      }
    }
    app.liveChanged();
  }

  // One-shot drum pad (numpad by default). With Yakala on, it is written into the step grid.
  drum(row, vel = 0.9) {
    const app = this.app;
    if (!app.ensureAudio()) return;
    const dr = app.p.tracks.find((t) => t.kind === 'drums');
    app.engine.drum(dr, row, app.engine.ctx.currentTime, vel);
    const pos = app.transport.position();
    const r = app.recInfo?.();
    // in Şarkı mode the hit goes into the beat clip under the playhead (if there is one)
    const hit = r && pos != null ? drumAt(app.p, this.snap(pos, r)) : null;
    if (hit) {
      const [pat, s] = hit;
      if (!pat[row][s]) {
        pat[row][s] = 1;
        app.changed();
        app.drumsChanged?.();
      }
    }
    app.drumFlash?.(row);
  }

  allOff() {
    for (const [id, rec] of this.held) {
      for (const h of rec.handles) h.release(this.app.engine.ctx.currentTime);
      this.held.delete(id);
    }
    this.app.liveChanged();
  }

  notes() {
    const out = [];
    for (const r of this.held.values()) if (!r.drum) out.push(...r.midis);
    return out;
  }

  async connectMidi() {
    if (!navigator.requestMIDIAccess) return;
    try {
      const acc = await navigator.requestMIDIAccess();
      const bind = () => {
        for (const inp of acc.inputs.values()) {
          inp.onmidimessage = (ev) => {
            const [st, n, v] = ev.data;
            const cmd = st & 0xf0;
            if (cmd === 0x90 && v > 0) this.on(n, 'midi', 0.35 + (v / 127) * 0.65);
            else if (cmd === 0x80 || (cmd === 0x90 && v === 0)) this.off(n, 'midi');
          };
        }
      };
      bind();
      acc.onstatechange = bind;
    } catch { /* no MIDI permission or devices */ }
  }
}
