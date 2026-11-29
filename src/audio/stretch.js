import { getBuffer } from './samples.js';

// Speed and pitch of a sound clip, each on its own (like a sampler's "warp"):
// the sound is time-stretched by WSOLA, then played at a rate that sets the pitch.
// pitch r = 2^(semitones/12), speed v: stretch by r/v, play at rate r -> lasts L/v, sounds r higher.

// Overlap-add with the best-matching grain near each spot, so waveforms line up and
// there's no phasing. Returns a new AudioBuffer about k times as long.
export function wsola(buf, k) {
  const N = 2048, Hs = N / 2, tol = 384, sr = buf.sampleRate;
  const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const L = buf.length, outLen = Math.max(N, Math.round(L * k));
  const out = ch.map(() => new Float32Array(outLen + N));
  const mono = new Float32Array(L);
  for (const c of ch) for (let i = 0; i < L; i++) mono[i] += c[i] / ch.length;
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); // sums to 1 at 50% overlap
  let prev = 0; // where the last grain was taken from
  for (let m = 0, o = 0; o < outLen; m++, o += Hs) {
    const want = Math.round(o / k);
    let pos = Math.min(Math.max(0, want), Math.max(0, L - N));
    if (m > 0) { // pick the grain near `want` that best continues the last one (natural next = prev + Hs)
      const nat = prev + Hs, lo = Math.max(0, pos - tol), hi = Math.min(L - N, pos + tol);
      let best = -Infinity;
      for (let c = lo; c <= hi; c += 2) {
        let s = 0;
        for (let i = 0; i < Hs; i += 4) s += mono[nat + i] * mono[c + i] || 0;
        if (s > best) { best = s; pos = c; }
      }
    }
    for (let j = 0; j < ch.length; j++) {
      const src = ch[j], dst = out[j];
      for (let i = 0; i < N; i++) dst[o + i] += (src[pos + i] || 0) * win[i];
    }
    prev = pos;
  }
  const res = new AudioBuffer({ length: outLen, numberOfChannels: ch.length, sampleRate: sr });
  out.forEach((d, j) => res.copyToChannel(d.subarray(0, outLen), j));
  return res;
}

const cache = new Map(); // `${id}|${k}` -> AudioBuffer (a few settings per clip at most)
// The buffer and rate to play a clip with: { buf, semis } (semis pitches the playback).
export function clipSource(c) {
  const raw = getBuffer(c.smp);
  if (!raw) return null;
  const semis = c.pitch || 0, v = c.speed || 1, k = Math.round((2 ** (semis / 12) / v) * 1000) / 1000;
  if (k === 1) return { buf: raw, semis };
  const key = `${c.smp}|${k}`;
  let b = cache.get(key);
  if (b?.raw !== raw) {
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    b = { raw, buf: wsola(raw, k) };
    cache.set(key, b);
  }
  return { buf: b.buf, semis };
}
