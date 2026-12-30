import { Engine } from './engine.js';
import { buildIndex, cycleBars, hasPart, scheduleStep, stepDur, trackSteps } from './transport.js';
import { voiceChain } from './voice.js';
import { loadMulti } from './multisample.js';
import { PRESETS } from './presets.js';

// Render the whole song (one pass + tail) offline. Returns an AudioBuffer.
export async function renderSong(project, take, sr = 44100) {
  await Promise.all(project.tracks.map((t) => loadMulti(PRESETS[t.preset]?.multi))); // recorded instruments ready
  const slow = project.master.slow;
  const sd = stepDur(project, slow);
  const total = cycleBars(project, hasPart(project, take)) * 16;
  const len = total * sd + 3.5;
  const oc = new OfflineAudioContext(2, Math.ceil(len * sr), sr);
  const e = new Engine(oc);
  e.setMaster(project.master, project.bpm);
  e.setSpatial(project.master.spatial || 'stereo', project.tracks);
  const idx = buildIndex(project);
  // Schedule just-in-time like the live transport so only a few voices exist at once.
  let t = 0.05, s = 0;
  e.sync(t);
  const sw = project.swing * 0.33;
  const until = (limit) => {
    while (s < total && t < limit) {
      scheduleStep(e, project, idx, s, t, sd);
      t += sd * (s % 2 === 0 ? 1 + sw : 1 - sw);
      s++;
    }
  };
  until(1);
  for (let at = 0.5; at < total * sd; at += 0.5) {
    oc.suspend(at).then(() => { until(at + 1); oc.resume(); });
  }
  const vt = project.tracks.find((x) => x.kind === 'voice');
  if (take && vt) {
    const chain = voiceChain(oc, e.channel(vt).input, vt);
    for (let at = vt.startBar * 16; at === vt.startBar * 16 || at < total; at += trackSteps(project, vt)) { // again on every repeat
      const src = oc.createBufferSource();
      src.buffer = take.buf;
      src.playbackRate.value = slow / take.rate;
      src.connect(chain.input);
      src.start(0.05 + at * sd);
    }
  }
  return oc.startRendering();
}

export function encodeWav(buf) {
  const ch = buf.numberOfChannels, n = buf.length, sr = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [];
  for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(out.buffer);
}
