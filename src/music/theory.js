// Music theory helpers: note names, scales, diatonic chords, chord detection.

export const NOTE_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
export const KEY_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F#', 'G', 'A♭', 'A', 'B♭', 'B'];

export const SCALES = {
  minor: { name: 'Minör', steps: [0, 2, 3, 5, 7, 8, 10] },
  major: { name: 'Majör', steps: [0, 2, 4, 5, 7, 9, 11] },
  dorian: { name: 'Doryen', steps: [0, 2, 3, 5, 7, 9, 10] },
  harmonic: { name: 'Armonik minör', steps: [0, 2, 3, 5, 7, 8, 11] },
  penta: { name: 'Pentatonik', steps: [0, 3, 5, 7, 10] },
};

const SHARP_MAJORS = new Set([7, 2, 9, 4, 11, 6]);
const REL_MAJOR = { major: 0, minor: 3, harmonic: 3, penta: 3, dorian: 10 };

export const mod12 = (n) => ((n % 12) + 12) % 12;
export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export function prefersFlat(key, scale) {
  return !SHARP_MAJORS.has(mod12(key + (REL_MAJOR[scale] ?? 0)));
}
export const pcName = (pc, flat = true) => (flat ? NOTE_FLAT : NOTE_SHARP)[mod12(pc)];
export const midiName = (m, flat = true) => pcName(m, flat) + (Math.floor(m / 12) - 1);

export const inScale = (m, key, scale) => SCALES[scale].steps.includes(mod12(m - key));

export function snapToScale(m, key, scale) {
  for (let d = 0; d < 7; d++) {
    if (inScale(m - d, key, scale)) return m - d;
    if (inScale(m + d, key, scale)) return m + d;
  }
  return m;
}

// Absolute scale degree of a pitch (snapped into the scale first).
export function scaleDeg(m, key, scale) {
  const st = SCALES[scale].steps, rel = snapToScale(m, key, scale) - key;
  return Math.floor(rel / 12) * st.length + st.indexOf(mod12(rel));
}

// Move a pitch by k scale steps, so a moved chord or melody stays in key.
// A pitch outside the scale keeps its offset from its nearest scale note.
export function shiftInScale(m, k, key, scale) {
  const st = SCALES[scale].steps, n = st.length;
  const off = m - snapToScale(m, key, scale);
  const d = scaleDeg(m, key, scale) + k;
  return key + 12 * Math.floor(d / n) + st[((d % n) + n) % n] + off;
}

// Degree (any integer) -> midi, starting from octave `oct` of the key root.
export function scaleNote(key, scale, degree, oct) {
  const st = SCALES[scale].steps, n = st.length;
  const o = Math.floor(degree / n), i = ((degree % n) + n) % n;
  return 12 * (oct + 1) + key + st[i] + 12 * o;
}

const chordScale = (scale) => (scale === 'penta' ? 'minor' : scale);

// Chord types: interval set -> suffix. Order = preference when ambiguous.
const TYPES = [
  ['0,4,7', ''], ['0,3,7', 'm'], ['0,3,6', '°'], ['0,4,8', '+'],
  ['0,4,7,10', '7'], ['0,4,7,11', 'maj7'], ['0,3,7,10', 'm7'], ['0,3,6,10', 'ø7'],
  ['0,3,6,9', '°7'], ['0,3,7,11', 'm(maj7)'], ['0,2,7', 'sus2'], ['0,5,7', 'sus4'],
  ['0,5,7,10', '7sus4'], ['0,4,7,9', '6'], ['0,3,7,9', 'm6'], ['0,2,4,7', 'add9'],
  ['0,2,3,7', 'madd9'], ['0,2,4,7,10', '9'], ['0,2,4,7,11', 'maj9'], ['0,2,3,7,10', 'm9'],
  ['0,7', '5'],
];
const TYPE_MAP = new Map(TYPES.map(([k, v], i) => [k, { suf: v, pri: i }]));

export function chordSuffix(ints) {
  const key = [...new Set(ints.map(mod12))].sort((a, b) => a - b).join(',');
  return TYPE_MAP.get(key)?.suf ?? '';
}

export function diatonic(key, scale, deg, seventh = false) {
  const st = SCALES[chordScale(scale)].steps;
  const pick = (k) => st[(deg + k) % 7] + 12 * Math.floor((deg + k) / 7);
  const tones = [0, 2, 4].concat(seventh ? [6] : []).map(pick);
  const ints = tones.map((t) => t - tones[0]);
  const root = mod12(key + tones[0]);
  return { root, ints, suffix: chordSuffix(ints) };
}

export function chordLabel(ch, flat) {
  return ch ? pcName(ch.root, flat) + ch.suffix : '';
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
export function roman(deg, ints) {
  const minor = ints[1] === 3, dim = ints[2] === 6, aug = ints[2] === 8;
  let r = ROMAN[deg];
  if (minor) r = r.toLowerCase();
  if (dim) r += ints[3] === 10 ? 'ø' : '°';
  else if (aug) r += '+';
  if (ints.length > 3 && !dim) r += '7';
  return r;
}

// Chord types you can pick for any root (the root can be off the scale too: a black key).
// [id, intervals, what it feels like]
export const QUALITIES = [
  ['maj', [0, 4, 7], 'Majör: aydınlık, mutlu'], ['min', [0, 3, 7], 'Minör: hüzünlü, karanlık'],
  ['maj7', [0, 4, 7, 11], 'Majör 7: yumuşak, rüya gibi'], ['m7', [0, 3, 7, 10], 'Minör 7: yumuşak hüzün, lo-fi'],
  ['7', [0, 4, 7, 10], 'Dominant 7: gerilimli, bir sonrakine çeker'], ['m9', [0, 3, 7, 10, 14], 'Minör 9: buğulu, synthwave'],
  ['add9', [0, 4, 7, 14], 'add9: parlak, açık'], ['sus2', [0, 2, 7], 'sus2: asılı, ferah'],
  ['sus4', [0, 5, 7], 'sus4: asılı, çözülmeyi bekler'], ['6', [0, 4, 7, 9], '6: tatlı, retro'],
  ['dim', [0, 3, 6], 'Eksik (dim): gergin, korkutucu'], ['aug', [0, 4, 8], 'Artık (aug): gizemli, rüya'],
  ['5', [0, 7, 12], 'Power (5): sert, rock'],
];
const QMAP = new Map(QUALITIES.map(([id, ints]) => [id, ints]));

// A chord in the song: { deg } is a chord of the scale (follows the key and the 7th switch);
// { r, q } is any chord: root r semitones above the key, quality q (one of QUALITIES).
export function resolveChord(project, c) {
  if (!c) return null;
  if (c.r != null && QMAP.has(c.q)) {
    const ints = QMAP.get(c.q);
    return { root: mod12(project.key + c.r), ints, suffix: chordSuffix(ints) };
  }
  return diatonic(project.key, project.scale, c.deg ?? 0, project.seventh);
}

// Roman numeral of a chord, with ♭/♯ for roots off the scale (e.g. ♭VI).
const CHROM = ['I', '♭II', 'II', '♭III', 'III', 'IV', '♯IV', 'V', '♭VI', 'VI', '♭VII', 'VII'];
export function chordRoman(c, ch) {
  if (!c || !ch) return '';
  if (c.r == null) return roman(c.deg ?? 0, ch.ints);
  const minor = ch.ints[1] === 3;
  let r = CHROM[mod12(c.r)];
  if (minor) r = r.toLowerCase();
  if (c.q === 'dim') r += '°';
  else if (c.q === 'aug') r += '+';
  else if (ch.ints.length > 3 && c.q !== '5') r += c.q.replace(/^m(?=\d)/, '');
  return r;
}

// Name the chord formed by a set of midi notes, e.g. "Gm/B♭". Null if unknown.
export function detectChord(midis, flat = true) {
  if (!midis.length) return null;
  const sorted = [...midis].sort((a, b) => a - b);
  const bass = mod12(sorted[0]);
  const pcs = [...new Set(sorted.map(mod12))];
  if (pcs.length === 1) return pcName(pcs[0], flat);
  const tryMatch = (set) => {
    let best = null;
    for (const r of set) {
      const k = set.map((p) => mod12(p - r)).sort((a, b) => a - b).join(',');
      const t = TYPE_MAP.get(k);
      if (!t) continue;
      const score = (r === bass ? 100 : 0) - t.pri;
      if (!best || score > best.score) best = { r, suf: t.suf, score };
    }
    return best;
  };
  let best = tryMatch(pcs);
  if (!best && pcs.length >= 2) {
    // Allow an omitted fifth (common in voicings).
    for (const r of pcs) {
      const withFifth = [...new Set([...pcs, mod12(r + 7)])];
      const b = tryMatch(withFifth);
      if (b && b.r === r) { best = b; break; }
    }
  }
  if (!best) return null;
  return pcName(best.r, flat) + best.suf + (best.r !== bass ? '/' + pcName(bass, flat) : '');
}
