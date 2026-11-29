// Recorded multi-sampled instruments shipped with the app (the real choirs).
// Samples: "Choir Aahs" and "Voice Oohs" from MuseScore_General.sf2 0.2 (MIT, see LICENSE-SAMPLES.md).
// Zone: [lowest key, highest key, root key, pitch correction (cents), loop start (s), loop end (s), file]

const ZONES = {
  aah: [[0, 39, 39, 37, 1.2098, 2.0612, 'aah-39.ogg'], [40, 42, 42, 19, 0.6725, 2.2829, 'aah-42.ogg'], [43, 45, 45, 12, 0.906, 2.7828, 'aah-45.ogg'], [46, 48, 48, 20, 1.424, 3.015, 'aah-48.ogg'], [49, 51, 51, 39, 1.3774, 3.146, 'aah-51.ogg'], [52, 54, 54, 28, 1.0687, 3.0344, 'aah-54.ogg'], [55, 57, 57, 33, 0.9143, 2.6089, 'aah-57.ogg'], [58, 60, 60, 12, 1.3017, 2.5577, 'aah-60.ogg'], [61, 63, 63, 19, 1.052, 2.4605, 'aah-63.ogg'], [64, 66, 66, 12, 0.561, 2.7509, 'aah-66.ogg'], [67, 69, 69, -3, 0.657, 2.4246, 'aah-69.ogg'], [70, 72, 72, 3, 0.5623, 1.6602, 'aah-72.ogg'], [73, 75, 75, 28, 0.734, 2.2936, 'aah-75.ogg'], [76, 78, 78, 10, 0.4688, 1.7253, 'aah-78.ogg'], [79, 127, 81, 14, 0.8315, 2.3208, 'aah-81.ogg']],
  ooh: [[0, 53, 48, 0, 1.3591, 2.0857, 'ooh-48.ogg'], [54, 59, 54, 0, 0.9295, 1.4811, 'ooh-54.ogg'], [60, 65, 60, 0, 1.3397, 2.1732, 'ooh-60.ogg'], [66, 71, 66, 0, 1.6165, 2.2031, 'ooh-66.ogg'], [72, 77, 72, 0, 0.6675, 1.0862, 'ooh-72.ogg'], [78, 83, 78, 0, 0.9024, 1.1984, 'ooh-78.ogg'], [84, 127, 84, 0, 0.7939, 1.289, 'ooh-84.ogg']],
};

const bufs = new Map(); // file -> AudioBuffer
const loading = new Map(); // instrument -> Promise
let decoder = null;

// Fetch and decode an instrument's samples once; safe to call often.
export function loadMulti(id) {
  if (!ZONES[id]) return Promise.resolve();
  if (!loading.has(id)) {
    decoder ||= new OfflineAudioContext(2, 1, 44100);
    loading.set(id, Promise.all(ZONES[id].map(async (z) => {
      const bytes = await (await fetch(new URL(`./choir/${z[6]}`, import.meta.url))).arrayBuffer();
      bufs.set(z[6], await decoder.decodeAudioData(bytes));
    })).catch((err) => { loading.delete(id); console.warn('choir samples', err); }));
  }
  return loading.get(id);
}

// The sample that plays a key, or null while it's still loading.
export function zoneFor(id, midi) {
  const zs = ZONES[id];
  if (!zs) return null;
  const z = zs.find((q) => midi >= q[0] && midi <= q[1]) || (midi < zs[0][0] ? zs[0] : zs[zs.length - 1]);
  const buf = bufs.get(z[6]);
  return buf ? { buf, root: z[2], corr: z[3], loopStart: z[4], loopEnd: z[5] } : null;
}
