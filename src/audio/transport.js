import { DRUM_ROWS } from './drums.js';

// step -> [{ track, note }]
export function buildIndex(project) {
  const idx = new Map();
  for (const tr of project.tracks) {
    if (tr.kind !== 'synth') continue;
    for (const n of tr.notes) {
      if (!idx.has(n.s)) idx.set(n.s, []);
      idx.get(n.s).push({ tr, n });
    }
  }
  return idx;
}

export const stepDur = (project, slow) => 60 / (project.bpm * slow) / 4;

// Schedule everything that starts on `step` at time `t`. Returns voice handles.
export function scheduleStep(e, project, idx, step, t, sd, onVoice) {
  for (const { tr, n } of idx.get(step) || []) {
    // not `onVoice?.(e.playNote(...))`: optional call would skip playNote when onVoice is missing
    const v = e.playNote(tr, n.p, t, n.l * sd, n.v ?? 0.8);
    if (onVoice) onVoice(v);
  }
  const dr = project.tracks.find((x) => x.kind === 'drums');
  if (dr) {
    const s = step % 16;
    for (const row of DRUM_ROWS) {
      const v = dr.pattern[row.id]?.[s];
      if (v) e.drum(dr, row.id, t, v === 2 ? 1 : 0.72);
    }
  }
}

export class Transport {
  constructor(engine, getProject, hooks = {}) {
    this.e = engine;
    this.get = getProject;
    this.hooks = hooks;
    this.playing = false;
    this.queue = [];
    this.voices = new Set();
    this.idx = null;
    this.worker = new Worker('audio/timer-worker.js');
    this.worker.onmessage = () => this.tick();
  }

  invalidate() { this.idx = null; }

  // at: optional context time to start (used for a count-in before recording)
  play(fromStep = 0, at = null) {
    const ctx = this.e.ctx;
    this.step = fromStep;
    this.next = at ?? ctx.currentTime + 0.06;
    this.queue = [];
    this.playing = true;
    this.idx = null;
    this.hooks.onStart?.(fromStep, this.next);
    this.tick();
    this.worker.postMessage('start');
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    this.worker.postMessage('stop');
    for (const v of this.voices) v.kill();
    this.voices.clear();
    this.queue = [];
    this.loop = null;
    this.hooks.onStop?.();
  }

  tick() {
    if (!this.playing) return;
    const p = this.get(), ctx = this.e.ctx;
    if (!this.idx) this.idx = buildIndex(p);
    const total = p.bars * 16;
    const ahead = ctx.currentTime + 0.12;
    const now = ctx.currentTime;
    for (const v of this.voices) if (v.end < now) this.voices.delete(v);
    while (this.next < ahead) {
      // loop = optional { a, b } step range (record loop); otherwise the whole song loops
      const end = this.loop ? Math.min(this.loop.b, total) : total;
      if (this.step >= end) { this.step = this.loop ? this.loop.a : 0; this.hooks.onLoop?.(this.next, this.step); }
      const sd = stepDur(p, this.e.slow);
      scheduleStep(this.e, p, this.idx, this.step, this.next, sd, (v) => this.voices.add(v));
      this.hooks.onStep?.(this.step, this.next);
      this.queue.push({ step: this.step, time: this.next, sd });
      const sw = p.swing * 0.33;
      this.next += sd * (this.step % 2 === 0 ? 1 + sw : 1 - sw);
      this.step++;
    }
  }

  // Fractional step under the playhead (what you hear now), or null.
  position() {
    if (!this.playing) return null;
    const ctx = this.e.ctx;
    const now = ctx.currentTime - (ctx.outputLatency || 0);
    const q = this.queue;
    while (q.length > 1 && q[1].time <= now) q.shift();
    const h = q[0];
    if (!h || now < h.time) return h ? h.step : null;
    return h.step + Math.min(1, (now - h.time) / h.sd);
  }
}
