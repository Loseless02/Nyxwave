import { DRUM_ROWS, isDouble, isStrong, patLen } from './drums.js';

// In Melodi a channel can have its own length (tr.own = { on, bars }) instead of the shared
// one (project.bars): it repeats on its own while the others go on. Şarkı has one length.
export const trackBars = (project, tr) => (project.mode !== 'song' && tr?.own?.on ? tr.own.bars : project.bars);
export const trackSteps = (project, tr) => trackBars(project, tr) * 16;

const MAX_CYCLE = 999;
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
// Bars until every channel is back at its start together (3 and 4 bars: 12). Without own
// lengths that is project.bars. `counts` picks the channels that matter.
export function cycleBars(project, counts = () => true) {
  if (project.mode === 'song' || !project.tracks.some((t) => t.own?.on)) return project.bars;
  const all = project.tracks.filter(counts).map((t) => trackBars(project, t));
  const n = all.reduce((a, b) => (a * b) / gcd(a, b), all[0] || project.bars);
  return n <= MAX_CYCLE ? n : Math.floor(MAX_CYCLE / project.bars) * project.bars;
}
// Channels with something to play, for cycleBars: what an exported loop has to hold.
export const hasPart = (project, take) => (t) => (t.kind === 'synth' ? t.notes.some((n) => n.s < trackSteps(project, t))
  : t.kind === 'drums' ? Object.values(t.pattern).some((r) => r.some(Boolean)) : !!take);

// Notes by step, one map per channel length: [{ len, at: step -> [{ track, note }] }]
export function buildIndex(project) {
  const idx = [];
  for (const tr of project.tracks) {
    if (tr.kind !== 'synth') continue;
    const len = trackSteps(project, tr);
    let g = idx.find((x) => x.len === len);
    if (!g) idx.push(g = { len, at: new Map() });
    for (const n of tr.notes) {
      if (!g.at.has(n.s)) g.at.set(n.s, []);
      g.at.get(n.s).push({ tr, n });
    }
  }
  return idx;
}

export const stepDur = (project, slow) => 60 / (project.bpm * slow) / 4;

// Every drum pattern playing at `step`, as [pattern, position in it, clip].
// Melodi: the drum grid repeats over the loop. Şarkı: beat clips, on any lane; clips stacked on
// different lanes all play together.
export function drumLayers(project, step) {
  if (project.mode === 'song') {
    const out = [];
    for (const b of project.beats || []) {
      if (step < b.s || step >= b.s + b.n) continue;
      if (b.pat) out.push([b.pat, (step - b.s) % patLen(b.pat), b]);
      else if (b.merged) { // joined beats: every part under this step (the whole block repeats every span)
        const r = (step - b.s) % b.merged.span;
        for (const pt of b.merged.parts) if (r >= pt.o && r < pt.o + pt.n) out.push([pt.pat, (r - pt.o) % patLen(pt.pat), b]);
      }
    }
    return out;
  }
  const dr = project.tracks.find((x) => x.kind === 'drums');
  return dr ? [[dr.pattern, (step % trackSteps(project, dr)) % patLen(dr.pattern), null]] : [];
}
// One of them (the latest-starting clip), for things that write into a single pattern.
export function drumAt(project, step) {
  let best = null;
  for (const l of drumLayers(project, step)) if (!best || (l[2] && l[2].s >= best[2].s)) best = l;
  return best;
}
// Sample clips (Şarkı mode) that cover `step`.
export const clipsAt = (project, step) => (project.mode === 'song' ? (project.beats || []).filter((b) => b.smp && step >= b.s && step < b.s + b.n) : []);

// Schedule everything that starts on `step` at time `t`. Returns voice handles.
// join: playback starts (or loops back) here, so sample clips already under way join in mid-way.
export function scheduleStep(e, project, idx, step, t, sd, onVoice, join = false) {
  const add = (v) => { if (onVoice) onVoice(v); };
  for (const { len, at } of idx) {
    for (const { tr, n } of at.get(step % len) || []) {
      // not `onVoice?.(e.playNote(...))`: optional call would skip playNote when onVoice is missing
      add(e.playNote(tr, n.p, t, Math.min(n.l, len - n.s) * sd, n.v ?? 0.8, n));
    }
  }
  const dr = project.tracks.find((x) => x.kind === 'drums');
  const layers = dr ? drumLayers(project, step) : [];
  for (const row of DRUM_ROWS) {
    let vel = 0, twice = false; // stacked beats hitting the same drum on the same step play it once, the loudest
    for (const [pat, s] of layers) {
      const v = pat[row.id][s];
      if (v) { vel = Math.max(vel, isStrong(v) ? 1 : 0.72); twice ||= isDouble(v); }
    }
    if (vel) e.drum(dr, row.id, t, vel);
    if (twice) e.drum(dr, row.id, t + sd / 2, vel * 0.8);
  }
  const smp = project.tracks.find((x) => x.id === 'smp');
  for (const c of clipsAt(project, step)) {
    const into = (step - c.s) % c.len; // the clip repeats every `len` steps
    if (into && !join) continue;
    const left = Math.min(c.len - into, c.s + c.n - step, project.bars * 16 - step);
    add(e.playClip(smp, c, t, left * sd, into * sd * e.slow, clipFade(project, c, step - c.s, left, t, sd)));
  }
}

// Fade in / out over the whole clip (not each repeat): gain points [time, 0..1] for the part
// that plays from `pos` steps into the clip for `left` steps, or null without fades.
function clipFade(project, c, pos, left, t, sd) {
  const st = stepDur(project, 1), fi = (c.fin || 0) / st, fo = (c.fout || 0) / st;
  if (!fi && !fo) return null;
  const gain = (x) => Math.max(0, Math.min(1, fi ? x / fi : 1, fo ? (c.n - x) / fo : 1));
  const xs = [pos, pos + left];
  if (fi > pos && fi < pos + left) xs.push(fi);
  if (c.n - fo > pos && c.n - fo < pos + left) xs.push(c.n - fo);
  return xs.sort((a, b) => a - b).map((x, i) => [i ? t + (x - pos) * sd : t + 0.005, gain(x)]);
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
    this.endAt = null;
    this.join = true;
    this.e.sync(this.next);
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
    const total = cycleBars(p) * 16;
    const ahead = ctx.currentTime + 0.12;
    const now = ctx.currentTime;
    for (const v of this.voices) if (v.end < now) this.voices.delete(v);
    if (this.endAt != null) { // a song (Şarkı mode) plays through once, then stops
      if (now >= this.endAt + 0.15) this.stop();
      return;
    }
    while (this.next < ahead) {
      // loop = record loop { a, b }; else the play loop from the ruler; else Melodi repeats
      const lp = this.loop || this.hooks.loop?.();
      const end = lp ? Math.min(lp.b, total) : total;
      if (this.step >= end && !lp && p.mode === 'song') { this.endAt = this.next; return; }
      if (this.step >= end) { this.step = lp && lp.a < total ? lp.a : 0; this.join = true; this.hooks.onLoop?.(this.next, this.step); }
      const sd = stepDur(p, this.e.slow);
      scheduleStep(this.e, p, this.idx, this.step, this.next, sd, (v) => this.voices.add(v), this.join);
      this.join = false;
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
