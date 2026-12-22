// Note groups. Grouped notes share an id (n.g) and move, copy and delete as one; inside the
// group nothing changes except its length and its effects (n.fx, the same on every note of it).
// Everything lives on the notes, so undo, saving and copying need nothing extra.
//   n.u = [start, length] each note had, counted from the group's start, before it was ever
//         stretched: stretching always works from these, so pulling back restores the rhythm.
export const newGroupId = () => crypto.randomUUID().slice(0, 8);

export function groupNotes(tracks, id) {
  return tracks.flatMap((t) => (t.kind === 'synth' ? t.notes.filter((n) => n.g === id) : []));
}

// Copies must not stay tied to the group they came from: each group gets a new id per copy.
export function regroup(notes) {
  const ids = new Map();
  for (const n of notes) {
    if (!n.g) continue;
    if (!ids.has(n.g)) ids.set(n.g, newGroupId());
    n.g = ids.get(n.g);
  }
}

// A selection never holds part of a group: add the rest, on every channel.
export function growSelection(tracks, sel) {
  const ids = new Set();
  for (const n of sel) if (n.g) ids.add(n.g);
  if (!ids.size) return;
  for (const t of tracks) if (t.kind === 'synth') for (const n of t.notes) if (ids.has(n.g)) sel.add(n);
}

export function ungroup(notes) {
  for (const n of notes) { delete n.g; delete n.fx; delete n.u; }
}

// Where every note of a group goes when it is `len` steps long. Steps are whole, so a length
// too short to keep two notes apart has no answer (null).
export function stretchPlan(notes, len) {
  const s0 = Math.min(...notes.map((n) => n.s));
  const whole = notes.every((n) => n.u);
  const u = notes.map((n) => (whole ? n.u : [n.s - s0, n.l]));
  const base = Math.min(...u.map((q) => q[0])), size = Math.max(...u.map((q) => q[0] + q[1])) - base;
  const at = new Map(), used = new Set(), out = [];
  for (const [i, n] of notes.entries()) {
    const rel = u[i][0] - base, a = Math.round((rel * len) / size), b = Math.round(((rel + u[i][1]) * len) / size);
    if (!at.has(rel)) { if (used.has(a)) return null; at.set(rel, a); used.add(a); }
    out.push({ n, s: s0 + a, l: Math.max(1, b - a), u: u[i] });
  }
  return { size, notes: out };
}
