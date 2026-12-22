// Recorded multi-sampled instruments shipped with the app: choirs, guitars, winds, ...
// Samples from MuseScore_General (MIT, see LICENSE-SAMPLES.md). Each one is loaded when a
// channel first uses it.

import { ZONES } from './zones.js';

const bufs = new Map(); // file -> AudioBuffer
const loading = new Map(); // instrument -> Promise
let decoder = null;

// Fetch and decode an instrument's samples once; safe to call often.
export function loadMulti(id) {
  if (!ZONES[id]) return Promise.resolve();
  if (!loading.has(id)) {
    decoder ||= new OfflineAudioContext(2, 1, 44100);
    loading.set(id, Promise.all(ZONES[id].map(async (z) => {
      const bytes = await (await fetch(new URL(`./instruments/${z[6]}`, import.meta.url))).arrayBuffer();
      bufs.set(z[6], await decoder.decodeAudioData(bytes));
    })).catch((err) => { loading.delete(id); console.warn('instrument samples', err); }));
  }
  return loading.get(id);
}

// The sample that plays a key, or null while it's still loading.
export function zoneFor(id, midi) {
  const zs = ZONES[id];
  if (!zs) return null;
  const z = zs.find((q) => midi >= q[0] && midi <= q[1]) || (midi < zs[0][0] ? zs[0] : zs[zs.length - 1]);
  const buf = bufs.get(z[6]);
  return buf ? { buf, root: z[2], corr: z[3], loopStart: z[4], loopEnd: z[5], dec: z[7] || 0 } : null;
}
