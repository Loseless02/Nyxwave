import { load, newProject, normalize, autosave, saveNow, History, dedupeNotes, cloneTrack, switchMode, partEnd, newBeatId, copyPattern, BAR_CHOICES, SONG_BAR_CHOICES, MAX_BARS, MAX_LANES, IS_MAIN, WINDOW_NO, projectStore, FX_DEFAULTS } from './state.js';
import { Engine } from './audio/engine.js';
import { Transport, stepDur, drumAt, drumLayers, trackBars, trackSteps, cycleBars, hasPart } from './audio/transport.js';
import { Voice, CHARACTERS } from './audio/voice.js';
import { renderSong, encodeWav } from './audio/render.js';
import { PRESETS, PRESET_CATS, KITS } from './audio/presets.js';
import { DRUM_ROWS, DRUM_CATS, BASIC_DRUMS, isDouble, isStrong, patLen, setPatLen } from './audio/drums.js';
import { KEY_NAMES, SCALES, prefersFlat, detectChord, resolveChord, chordLabel, roman, diatonic, inScale, mod12, midiName, scaleDeg, shiftInScale, chordRoman, QUALITIES, pcName } from './music/theory.js';
import { PROGRESSIONS, STYLES, applyProgression, autoFill, melodyIdea, randomProgression, setDrumStyle } from './music/generate.js';
import { Roll } from './ui/roll.js';
import { Live } from './ui/live.js';
import { knob } from './ui/knob.js';
import { Layout } from './ui/layout.js';
import { Settings } from './ui/settings.js';
import { sceneView, ROOM_PRESET } from './ui/scene.js';
import { loadSettings, saveSettings } from './ui/keymap.js';
import { library, loadLibrary, importFiles, removeSample, clearLibrary, sampleName, getBytes, addSample, getBuffer, ACCEPT } from './audio/samples.js';
import { STARTED, clockText, syncDiscord } from './discord.js';
import { loadMulti } from './audio/multisample.js';
import { groupNotes, growSelection, newGroupId, regroup, ungroup } from './music/groups.js';
import { clipSource } from './audio/stretch.js';
import { openSoundMenu, closeSoundMenu } from './ui/soundmenu.js';
import { EFFECTS, effectTiles } from './ui/effects.js';
import { addBackup, listBackups, getBackup } from './backups.js';

const $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

const TAURI = window.__TAURI__;
const ICON = {
  play: '<svg viewBox="0 0 16 16"><path d="M4.5 2.5v11l9-5.5z"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><rect x="3.5" y="2.5" width="3.2" height="11" rx="1"/><rect x="9.3" y="2.5" width="3.2" height="11" rx="1"/></svg>',
  cue: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8h10M8.5 3.8 12.7 8l-4.2 4.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// ---------------------------------------------------------------- app state
const settings = loadSettings();
const app = {
  p: load(),
  settings,
  // cue: channel ids waiting to come in / drop out at the next chord (the → button)
  ui: { active: 'lead', mode: 'scale', octave: 4, drawLen: 2, selSet: new Set(), cursor: 0, style: 'drive', withSong: true, drumRow: 'kick', drumBar: 0, drumGap: 1, fxOpen: false, beat: null, beatSet: new Set(), cue: new Set() },
  rec: { on: false, a: 0, b: 32 },
  hist: new History(), // undo for the mode you're in (Melodi / Şarkı)
  histOther: new History(), // and for the other one
  engine: null,
  transport: null,
  voice: null,
  get track() { return this.p.tracks.find((t) => t.id === this.ui.active) || this.p.tracks[0]; },
  get flat() { return prefersFlat(this.p.key, this.p.scale); },
  // Length in bars of the channel you're on: the shared one, or its own ("Kanala özel").
  get bars() { return trackBars(this.p, this.track); },
  stepsOf(t) { return trackSteps(this.p, t); },
  // The chord strip repeats with the channel that plays the chords.
  get chordBars() { return trackBars(this.p, this.p.tracks.find((t) => t.id === 'pad')); },
  vtrack() { return this.p.tracks.find((t) => t.kind === 'voice'); },
  midiName: (m) => midiName(m, prefersFlat(app.p.key, app.p.scale)),
};
window.nyx = app; // handy for debugging in devtools
if (!IS_MAIN) { // tell the windows apart: "Nyxwave 2" in the title bar and on the taskbar
  document.title = `Nyxwave ${WINDOW_NO}`;
  const brand = document.querySelector('.brand');
  brand.classList.add('second');
  brand.querySelector('span').textContent = `Nyxwave ${WINDOW_NO}`;
}
// Recorded instruments are read when a channel uses one, so it is ready before its first note.
const loadSounds = () => Promise.all(app.p.tracks.map((t) => loadMulti(PRESETS[t.preset]?.multi)));
if (IS_MAIN) setTimeout(() => addBackup(app.p, 'Açılışta'), 1500); // how the last session ended
setInterval(() => addBackup(app.p, IS_MAIN ? 'Çalışırken' : `Çalışırken (pencere ${WINDOW_NO})`), 5 * 60 * 1000);

// The vocal take from this step on (it repeats with its channel's length).
let sangAt = null;
const singFrom = (step, t) => { sangAt = step; app.voice.schedule(t, step % app.stepsOf(app.vtrack()), stepDur(app.p, app.engine.slow)); };
app.ensureAudio = () => {
  if (!app.engine) {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    app.engine = new Engine(ctx);
    app.engine.setMaster(app.p.master, app.p.bpm);
    app.engine.setSpatial(app.p.master.spatial || 'stereo', app.p.tracks);
    app.voice = new Voice(app.engine, () => app.vtrack());
    app.transport = new Transport(app.engine, () => app.p, {
      onStart: (from, t) => { app.lastStart = t; singFrom(from, t); },
      onLoop: (t, step) => {
        singFrom(step, t);
        if (app.rec.on) app.beginEdit(); // every loop pass is one undo step
      },
      onStep: (step, t) => {
        if (step !== sangAt && step % app.stepsOf(app.vtrack()) === 0) singFrom(step, t); // the vocal's next repeat
        if (app.rec.on && settings.rec.metro && step % 4 === 0) app.engine.click(t, step % 16 === 0);
        if (step % 16 === 0 && app.ui.cue.size) fireCues(t);
      },
      onStop: () => { app.voice.stopPlayback(); if (app.rec.on) { app.rec.on = false; renderRec(); } renderPlay(); roll.dirty = true; },
      loop: () => (app.p.loop?.on ? app.p.loop : null), // play loop set on the ruler
    });
    app.live.connectMidi();
  }
  app.lastBusy = performance.now();
  if (app.engine.ctx.state !== 'running') app.engine.ctx.resume();
  return true;
};

app.beginEdit = () => { app.hist.push(app.p); renderUndo(); };
app.changed = () => {
  app.transport?.invalidate();
  if (app.engine?.groups.size) app.engine.updateGroups(app.p.tracks);
  roll.dirty = true;
  autosave(app.p);
  renderTracks();
};
app.applyMix = () => { app.engine?.applyTracks(app.p.tracks); autosave(app.p); };
app.preview = (midi) => {
  app.ensureAudio();
  const tr = app.track;
  if (tr.kind !== 'synth') return;
  app.engine.playNote(tr, midi, app.engine.ctx.currentTime, 0.22, 0.75);
};
app.seek = (step) => { app.ensureAudio(); stopRecIfAny(); app.transport.play(step); renderPlay(); };
app.liveChanged = () => { pianoDirty = true; roll.dirty = true; };
app.recInfo = () => (app.rec.on ? { a: app.rec.a, b: app.rec.b, q: settings.rec.q } : null);
// The length buttons: how long a drawn note is; on the drum grid, how far apart a dragged row of hits is.
app.toolsChanged = () => {
  const drums = app.track.kind === 'drums', key = drums ? 'drumGap' : 'drawLen';
  $('#len').title = drums ? 'Sürükleyince vuruşların arası' : '';
  for (const b of $('#len').children) b.hidden = drums ? +b.dataset.v > 4 : +b.dataset.v < 1;
  seg($('#len'), app.ui[key], (v) => { app.ui[key] = +v; app.toolsChanged(); });
};
app.drumsChanged = () => renderDrums();
app.takeSteps = () => {
  const t = app.voice?.take;
  if (!t) return 0;
  const slow = app.p.master.slow;
  return (t.buf.duration / (slow / t.rate)) / stepDur(app.p, slow);
};
let peakCache = null;
app.takePeaks = (n) => {
  const buf = app.voice?.take?.buf;
  if (!buf) return [];
  if (peakCache?.buf === buf && peakCache.n === n) return peakCache.peaks;
  const d = buf.getChannelData(0), peaks = new Float32Array(n), per = Math.max(1, Math.floor(d.length / n));
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let j = i * per, e = Math.min(d.length, j + per); j < e; j++) { const v = Math.abs(d[j]); if (v > m) m = v; }
    peaks[i] = Math.min(1, m * 1.3);
  }
  peakCache = { buf, n, peaks };
  return peaks;
};

app.live = new Live(app);
const roll = new Roll($('#roll'), app);
app.roll = roll;

// ---------------------------------------------------------------- panels
let scene = null, sceneCtl = null;
const saveUi = () => saveSettings(settings);
const PANELS = [
  { id: 'tracks', title: 'Kanallar' },
  { id: 'sound', title: 'Ses & Efekt' },
  { id: 'master', title: 'Ana çıkış' },
  { id: 'ideas', title: 'Fikirler' },
  { id: 'pads', title: 'Pad' },
  { id: 'drums', title: 'Davul' },
  { id: 'sounds', title: 'Sesler · yüklediklerin' },
  { id: 'scene', title: 'Sahne · 3D ses' },
  { id: 'mic', title: 'Mikrofon' },
];
const layout = new Layout({
  settings, panels: PANELS, save: saveUi,
  onResize: () => { roll.dirty = true; scene?.render(); },
  onBlocked: () => toast('Pencere açılamadı'),
  onMoved: (id) => { if (id === 'scene') renderScene(); else if (id === 'mic') renderMic(); },
  onPopupDoc: (d, w) => {
    d.addEventListener('keydown', onKeyDown);
    d.addEventListener('keyup', onKeyUp);
    d.addEventListener('pointerup', () => { paint = null; });
    w.addEventListener('resize', () => scene?.render());
    w.addEventListener('blur', releaseKeys);
    setTimeout(() => scene?.render(), 50);
  },
});
const B = layout.bodies;

let layoutMap = null;
const settingsDlg = new Settings(app, {
  layout,
  layoutMap: () => layoutMap,
  onChange: () => { saveUi(); applyView(); buildPiano(); },
  onDiscord: () => { saveUi(); if (IS_MAIN) syncDiscord(app); },
});
app.refreshKeys = () => buildPiano();

// Session clock (small, in the bar under the notes) and the Discord card, which also shows
// what you're doing; both tick from here.
const showClock = () => {
  const c = $('#clock');
  c.hidden = !settings.clock;
  if (settings.clock) c.lastElementChild.textContent = clockText(Date.now() - STARTED);
};
showClock();
setInterval(() => { showClock(); if (IS_MAIN) syncDiscord(app); }, 1000);

// ---------------------------------------------------------------- helpers
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

app.toast = toast;

function seg(el, value, onPick) {
  for (const b of el.querySelectorAll('button')) {
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(b.dataset.v === String(value)));
    b.onclick = () => onPick(b.dataset.v);
  }
  return el;
}
function segOf(options, value, onPick, label) {
  const el = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, options.map(([v, l]) => h('button', { 'data-v': v }, l)));
  return seg(el, value, onPick);
}

function applyAll() {
  app.engine?.setMaster(app.p.master, app.p.bpm);
  app.engine?.setSpatial(app.p.master.spatial || 'stereo', app.p.tracks);
  app.engine?.updateGroups(app.p.tracks);
  loadSounds();
  app.transport?.invalidate();
  roll.dirty = true;
  renderHeader(); renderTracks(); renderSound(); renderMaster(); renderTools(); renderPanels(); buildPiano();
}
function renderPanels() { renderIdeas(); renderPads(); renderDrums(); renderSounds(); renderScene(); renderMic(); }

function stopRecIfAny() { if (app.voice?.recording) finishRec(); }

// ---------------------------------------------------------------- header
function renderPlay() {
  const on = app.transport?.playing;
  $('#play').innerHTML = on ? ICON.pause : ICON.play;
  $('#play').setAttribute('aria-label', on ? 'Duraklat (Boşluk)' : 'Çal (Boşluk)');
  $('#play').classList.toggle('on', !!on);
}
// Play from the start point; pause leaves the start point where the playhead stopped, so the
// next press carries on from there.
function togglePlay() {
  app.ensureAudio();
  if (app.voice.recording) { finishRec(); return; }
  if (app.transport.playing) {
    const pos = app.transport.position(), total = app.bars * 16;
    app.transport.stop();
    if (pos != null) app.ui.cursor = Math.floor(pos) % total;
  } else app.transport.play(roll.cursor);
  renderPlay();
  roll.dirty = true;
}
// ■: stop and go back to the very beginning.
function stopToStart() {
  app.ensureAudio();
  if (app.voice.recording) finishRec();
  app.transport.stop();
  app.ui.cursor = 0;
  roll.reveal(0, 16);
  renderPlay();
  roll.dirty = true;
}

function renderHeader() {
  const p = app.p;
  $('#bpm').value = p.bpm;
  $('#key').replaceChildren(...KEY_NAMES.map((n, i) => h('option', { value: i, selected: i === p.key }, n)));
  $('#scale').replaceChildren(...Object.entries(SCALES).map(([id, s]) => h('option', { value: id, selected: id === p.scale }, s.name)));
  renderBars();
  renderRec();
  renderPlay();
  renderModes();
  renderUndo();
}
// Song length. A beat pulled past the end grows the song to any length, so that one shows too.
function renderBars() {
  renderBeatLen();
  const song = app.p.mode === 'song', n = app.bars, fit = contentBars(), tr = app.track, own = !song && !!tr.own?.on;
  const list = [...new Set([...BAR_CHOICES, ...(song ? SONG_BAR_CHOICES : []), n])].sort((a, b) => a - b);
  $('#bars').replaceChildren(...(fit ? [h('option', { value: 'fit' }, `Bittiği yerde bitir (${fit} ölçü)`)] : []),
    ...list.map((v) => h('option', { value: v, selected: v === n }, `${v} ölçü`)));
  $('#ownbars').parentElement.hidden = song; // the song plays once, start to end: one length for all
  $('#ownbars').checked = own;
  $('#bars').style.borderColor = own ? tr.color : '';
  $('#bars').title = own ? `Yalnız ${tr.name} kanalının uzunluğu: bu kadar ölçü çalıp kendi başına tekrar eder` : song ? `Şarkının uzunluğu (en çok ${MAX_BARS} ölçü; beat ya da tekrar sona taşarsa kendisi uzar)` : 'Döngünün uzunluğu: Melodi modunda bu kadar ölçü tekrar eder';
}

// ---- undo / redo buttons ----
function renderUndo() {
  $('#undo').disabled = !app.hist.undo.length;
  $('#redo').disabled = !app.hist.redo.length;
}
$('#undo').onclick = () => undoRedo(false);
$('#redo').onclick = () => undoRedo(true);

// ---- Melodi / Şarkı ----
// Melodi: make loops, everything repeats. Şarkı: notes run in order up to MAX_BARS and drums
// come from beat clips. The two keep their own notes, chords, length and undo; switching stops playback.
function renderModes() {
  for (const b of document.querySelectorAll('#modes [role=tab]')) {
    b.setAttribute('aria-selected', String(b.dataset.m === app.p.mode));
    b.tabIndex = b.dataset.m === app.p.mode ? 0 : -1;
  }
  $('#tosong').hidden = app.p.mode === 'song';
  document.body.dataset.mode = app.p.mode;
}
const viewX = { loop: 0, song: 0 };
function setMode(m) {
  if (app.p.mode === m) return;
  if (app.transport?.playing) app.transport.stop();
  stopRecIfAny();
  app.rec.on = false;
  releaseKeys();
  viewX[app.p.mode] = roll.x0t;
  app.ui.cursor = switchMode(app.p, app.ui.cursor);
  [app.hist, app.histOther] = [app.histOther, app.hist];
  app.ui.selSet.clear();
  app.ui.beat = null; app.ui.beatSet = new Set();
  app.transport?.invalidate();
  autosave(app.p);
  renderHeader(); renderTracks(); renderDrums(); renderIdeas(); renderMic(); renderLoop();
  roll.setX0(viewX[m], true);
  roll.dirty = true;
  toast(m === 'song'
    ? 'Şarkı: notalar sırayla çalar, davul üstteki beat şeridinden gelir. Melodi modundaki döngün ayrı duruyor.'
    : 'Melodi: döngü yap, her şey tekrar eder. Bitince sekmelerin arasındaki → ile şarkının sonuna ekle.');
}
for (const b of document.querySelectorAll('#modes [role=tab]')) b.onclick = () => setMode(b.dataset.m);
$('#modes').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  setMode(app.p.mode === 'loop' ? 'song' : 'loop');
  document.querySelector(`#modes [data-m="${app.p.mode}"]`).focus();
});

// The inactive mode's content as an undo snapshot (so edits sent to it can be undone there).
function otherSnap() {
  const o = app.p.other;
  return JSON.stringify({
    chords: o.chords, bars: o.bars, beats: o.beats,
    tracks: app.p.tracks.map((t) => (t.kind === 'synth' ? { ...t, notes: o.notes[t.id] || [] } : t)),
  });
}
// Melodi → Şarkı. The → arrow (withNotes) replaces the whole song with the loop: notes,
// chords and its beat, after asking if the song already has something in it. The Davul panel's
// "Şarkıya aktar" (withNotes false) only adds the beat after the song's last note or beat.
function sendToSong(withNotes = true, ok = false) {
  const p = app.p, song = p.other;
  if (p.mode !== 'loop' || !song) return;
  const dr = p.tracks.find((t) => t.kind === 'drums'), drLen = app.stepsOf(dr);
  const len = withNotes ? cycleBars(p, hasPart(p)) * 16 : drLen; // channels with their own length repeat until all end together
  const hasBeat = Object.values(dr.pattern).some((r) => r.some(Boolean));
  const parts = withNotes ? p.tracks.filter((t) => t.kind === 'synth').map((t) => [t, t.notes.filter((n) => n.s < app.stepsOf(t))]).filter(([, ns]) => ns.length) : [];
  if (!parts.length && !hasBeat) { toast(withNotes ? 'Döngü boş: önce nota ya da beat yap' : 'Beat boş: önce Davul ızgarasına vuruş koy'); return; }
  const songHas = Object.values(song.notes).some((ns) => ns?.length) || song.beats.length > 0;
  if (withNotes && songHas && !ok) {
    const r = $('#tosong').getBoundingClientRect();
    confirmPop(r.left - 120, r.bottom, 'Şarkıdakiler silinsin mi?',
      'Şarkı modunda notalar ya da beat\'ler var. Hepsi silinecek ve yerine bu melodi yazılacak. Şarkı modunda Ctrl+Z ile geri alabilirsin.',
      'Sil ve üstüne yaz', () => sendToSong(true, true));
    return;
  }
  const at = withNotes ? 0 : partEnd(song);
  if (at + len > MAX_BARS * 16) { toast(`Şarkı en çok ${MAX_BARS} ölçü olabilir, bu döngü sığmıyor`); return; }
  app.histOther.pushSnap(otherSnap());
  if (withNotes) { song.notes = {}; song.beats = []; song.chords = []; song.loop = null; song.cursor = 0; }
  for (const [t, ns] of parts) {
    const into = (song.notes[t.id] ||= []);
    for (let r = 0, T = app.stepsOf(t); r < len; r += T) {
      const pass = ns.map((n) => ({ ...n, s: at + r + n.s, l: Math.min(n.l, T - n.s), u: undefined }));
      if (r) regroup(pass);
      into.push(...pass);
    }
    song.notes[t.id] = dedupeNotes(into);
  }
  const bars = Math.ceil((at + len) / 16), wasEmpty = at === 0;
  while (song.chords.length < bars) song.chords.push(null);
  if (withNotes) for (let i = 0; i < len / 16; i++) { const c = p.chords[i % app.chordBars]; if (c) song.chords[at / 16 + i] = { ...c }; }
  let beat = null;
  if (hasBeat) {
    const n = drLen % patLen(dr.pattern) ? drLen : len; // a beat cut short by the length starts over each time
    for (let r = 0; r < len; r += n) {
      beat = { id: newBeatId(song.beats), s: at + r, n, lane: 0, pat: copyPattern(dr.pattern) };
      beat.name = 'Beat ' + beat.id.slice(1);
      song.beats.push(beat);
    }
  }
  song.bars = wasEmpty ? bars : Math.max(song.bars, bars); // an empty song becomes exactly this long
  autosave(p);
  const where = `${at / 16 + 1}–${bars}. ölçü`;
  const what = [parts.length && 'notalar', beat && beat.name].filter(Boolean).join(' ve ');
  toast(withNotes
    ? `Şarkı bu melodiyle yazıldı (${where}): ${what}. Şarkı moduna geçip devam ettirebilir, beat'i ucundan çekip uzatabilirsin.`
    : `Şarkıya eklendi (${where}): ${what}. Şarkı moduna geçip sürükleyebilir, ucundan çekip uzatabilirsin.`);
}
// Small confirm popover under a button: title, explanation, a red action and "Vazgeç".
function confirmPop(x, y, title, text, okLabel, onOk) {
  const pop = $('#popover');
  pop.removeAttribute('role');
  pop.replaceChildren(h('div', { class: 'confirm' },
    h('b', {}, title),
    h('p', {}, text),
    h('div', { class: 'row' },
      h('button', { class: 'btn danger', onclick: () => { closePop(); onOk(); } }, okLabel),
      h('button', { class: 'btn', onclick: closePop }, 'Vazgeç'))));
  pop.hidden = false;
  pop.style.left = Math.max(8, Math.min(x, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = y + 6 + 'px';
  pop.querySelector('.btn').focus();
}
$('#tosong').onclick = () => sendToSong(true);

$('#play').onclick = togglePlay;
$('#stop').onclick = stopToStart;

// ---- loop recording, like a MIDI keyboard recorder ----
// Count-in, then a short loop keeps repeating; whatever you play is written in and
// heard on the next pass. Switch channels while it runs to layer the next part.
function renderRec() {
  const b = $('#rec');
  b.setAttribute('aria-pressed', String(app.rec.on));
  b.querySelector('span:last-child').textContent = app.rec.on ? 'Kayıtta' : 'Kayıt';
}
function toggleRecord() { if (app.rec.on) stopRecord(); else startRecord(); }
function startRecord() {
  app.ensureAudio();
  stopRecIfAny();
  const o = settings.rec, total = app.bars * 16;
  const a = Math.min((o.start || 0) * 16, total - 16);
  const len = o.bars ? Math.min(o.bars * 16, total - a) : total - a;
  app.rec = { on: true, a, b: a + len };
  app.beginEdit();
  const tp = app.transport;
  if (tp.playing) {
    tp.loop = { a, b: a + len };
    if (tp.step < a || tp.step >= a + len) tp.play(a);
  } else {
    tp.loop = { a, b: a + len };
    const ctx = app.engine.ctx, beat = 60 / (app.p.bpm * app.engine.slow);
    const t0 = ctx.currentTime + 0.1;
    if (o.countIn) {
      for (let i = 0; i < 4; i++) app.engine.click(t0 + i * beat, i === 0);
      tp.play(a, t0 + 4 * beat);
    } else tp.play(a, t0);
  }
  roll.dirty = true;
  renderRec(); renderPlay();
  const what = app.track.kind === 'drums' ? 'Davul (Numpad 1–6)' : app.track.name;
  toast(`${o.countIn ? '4 vuruş sayım, sonra ' : ''}${len / 16} ölçülük döngü · ${what} kaydediliyor. Kanal değiştir, üstüne ekle.`);
}
function stopRecord() {
  app.rec.on = false;
  renderRec();
  roll.dirty = true;
  toast('Kayıt durdu. Döngü çalmaya devam ediyor; durdurmak için Boşluk.');
}
function openRecMenu(x, y) {
  const o = settings.rec, pop = $('#popover');
  const save = () => { saveUi(); openRecMenu(x, y); };
  pop.removeAttribute('role');
  pop.replaceChildren(h('div', { class: 'recmenu' },
    h('div', { class: 'frow' }, h('span', {}, 'Döngü'),
      segOf([['1', '1'], ['2', '2'], ['4', '4'], ['8', '8'], ['0', 'Şarkı']], String(o.bars), (v) => { o.bars = +v; save(); }, 'Döngü uzunluğu (ölçü)')),
    h('div', { class: 'frow' }, h('span', {}, 'Başlangıç'),
      h('select', { 'aria-label': 'Döngünün başladığı ölçü', onchange: (e) => { o.start = +e.target.value; saveUi(); } },
        Array.from({ length: app.bars }, (_, i) => h('option', { value: i, selected: i === (o.start || 0) }, `${i + 1}. ölçü`)))),
    h('div', { class: 'frow' }, h('span', {}, 'Hizalama'),
      segOf([['1', '1/16'], ['2', '1/8'], ['4', '1/4']], String(o.q), (v) => { o.q = +v; save(); }, 'Notaları hizala')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.countIn, onchange: (e) => { o.countIn = e.target.checked; saveUi(); } }), 'Başlamadan 4 vuruş say'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.metro, onchange: (e) => { o.metro = e.target.checked; saveUi(); } }), 'Kayıtta metronom'),
    h('p', { class: 'note' }, 'Kayıttayken 1–7 ile ya da Kanallar listesinden kanal değiştir: her kanal kendi parçasını üstüne ekler. Ctrl+Z son turu geri alır.')));
  pop.hidden = false;
  pop.style.left = Math.min(x, innerWidth - pop.offsetWidth - 8) + 'px';
  pop.style.top = y + 6 + 'px';
}
$('#rec').onclick = toggleRecord;
$('#recopt').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); openRecMenu(r.left - 60, r.bottom); };
$('#bpm').onchange = (e) => {
  app.p.bpm = Math.max(50, Math.min(200, Math.round(+e.target.value || 100)));
  e.target.value = app.p.bpm;
  app.engine?.setTempo(app.p.bpm);
  autosave(app.p);
};
$('#key').onchange = (e) => { app.p.key = +e.target.value; afterKeyChange(); };
$('#scale').onchange = (e) => { app.p.scale = e.target.value; afterKeyChange(); };
function afterKeyChange() {
  autosave(app.p);
  roll.dirty = true;
  buildPiano();
  renderIdeas();
}
// The length only decides how much plays. Notes and chords past the end are kept (shown dimmed)
// and come back when the song gets longer again; nothing is ever cut or copied.
function setBars(nb, undo = true) {
  const p = app.p;
  nb = Math.max(1, Math.min(MAX_BARS, nb));
  if (nb === app.bars) { renderBars(); return; }
  if (undo) app.beginEdit();
  putBars(nb);
  app.changed();
  renderBars();
  renderMic();
}
app.setBars = setBars;
// Sets the length you see: the channel's own one, or the one the other channels share.
function putBars(nb) {
  const p = app.p, o = p.mode !== 'song' && app.track.own;
  while (p.chords.length < nb) p.chords.push(null);
  if (o?.on) o.bars = nb; else p.bars = nb;
}
// "Kanala özel": the channel gets its own length. Switched off, that length is remembered.
$('#ownbars').onchange = (e) => {
  const tr = app.track;
  app.beginEdit();
  tr.own = { bars: tr.own?.bars || app.p.bars, on: e.target.checked };
  while (app.p.chords.length < app.bars) app.p.chords.push(null);
  app.changed();
  roll.setX0(roll.x0t);
  renderBars(); renderMic();
  toast(tr.own.on ? `${tr.name} artık kendi uzunluğunda: ${tr.own.bars} ölçü. Yandaki listeden değiştir` : `${tr.name} yine ortak uzunlukta: ${app.p.bars} ölçü`);
};
// The bar where the notes (and, in Şarkı, the beat clips) run out: of the channel you're on if
// it has its own length, else of all that share one.
function contentBars() {
  const p = app.p, song = p.mode === 'song', own = !song && app.track.own?.on;
  let end = 0;
  for (const t of own ? [app.track] : p.tracks) if (t.kind === 'synth' && (own || song || !t.own?.on)) for (const n of t.notes) end = Math.max(end, n.s + n.l);
  if (song) for (const b of p.beats) end = Math.max(end, b.s + b.n);
  else if (own && app.track.kind === 'voice' && app.voice?.take) end = app.track.startBar * 16 + app.takeSteps();
  else if (!end) { // only a beat
    const dr = own ? app.track : p.tracks.find((t) => t.kind === 'drums');
    if (dr?.kind === 'drums' && Object.values(dr.pattern).some((r) => r.some(Boolean))) end = patLen(dr.pattern);
  }
  return Math.min(MAX_BARS, Math.ceil(end / 16));
}
$('#bars').onchange = (e) => setBars(e.target.value === 'fit' ? contentBars() : +e.target.value);
$('#bars').addEventListener('pointerdown', renderBars); // "Bittiği yerde bitir" follows the notes
$('#bars').addEventListener('focus', renderBars);

$('#filebtn').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  openMenu(r.left, r.bottom, [
    [projectFile ? `Kaydet (${baseName(projectFile)}) · Ctrl+S` : 'Kaydet (.nyx)… · Ctrl+S', () => saveProject(false)],
    ['Farklı kaydet… · Ctrl+Shift+S', () => saveProject(true)],
    ['Proje aç (.nyx)… · Ctrl+O', openProject],
    ['WAV olarak dışa aktar… · Ctrl+E', exportWav], ['Yeni proje…', () => confirmNew(r.left, r.bottom)],
    ['Yeni pencere (başka bir proje aç, yan yana dinle)', newWindow],
    ['Son oturumları kurtar…', () => openBackups(r.left, r.bottom)],
    [`Otomatik kayıt: ${settings.autoFile !== false ? 'açık' : 'kapalı'} (değiştirmek için tıkla)`, () => {
      settings.autoFile = settings.autoFile === false; saveUi();
      toast(settings.autoFile ? 'Otomatik kayıt açık: proje dosyası birkaç dakikada bir kendiliğinden kaydedilir' : 'Otomatik kayıt kapalı: kapatırken kaydetmediysen sorarım');
    }],
    IS_MAIN && ['Her şeyi sıfırla (ilk açılış gibi)…', () => confirmReset(r.left, r.bottom)],
  ].filter(Boolean));
};
// A second Nyxwave window with its own project, transport and sound, e.g. to compare two songs.
// It keeps its project only while open (sessionStorage); the main window's autosave is untouched.
let browserWins = 1;
function newWindow() {
  if (TAURI?.core) TAURI.core.invoke('new_window').catch((e) => toast('Yeni pencere açılamadı: ' + e));
  else window.open(location.pathname + '?w=' + ++browserWins, '_blank');
}
$('#settingsbtn').onclick = () => settingsDlg.show('keys');
$('#keysbtn').onclick = () => settingsDlg.show('keys');

function openMenu(x, y, items) {
  const pop = $('#popover');
  const btns = items.map(([label, fn]) => h('button', { role: 'menuitem', onclick: () => { closePop(); fn(); } }, h('b', { style: 'font:500 13px var(--font)' }, label)));
  pop.replaceChildren(...btns);
  pop.setAttribute('role', 'menu');
  pop.hidden = false;
  pop.style.left = Math.min(x, innerWidth - pop.offsetWidth - 8) + 'px';
  pop.style.top = y + 6 + 'px';
  btns[0].focus();
}

// window controls (Tauri only)
const win = TAURI?.window?.getCurrentWindow?.();
if (!win) $('#win').hidden = true;
// Closing: with Otomatik kayıt on, the last changes go into the project file first; with it
// off, unsaved changes ask what to do (when it was last saved, save / close anyway / stay).
let quitting = false;
const quit = () => { quitting = true; win.destroy(); };
win?.onCloseRequested?.(async (ev) => {
  if (quitting || projSnap() === savedSnap) return;
  ev.preventDefault();
  // A second window's project lives only while it is open, so without a file always ask.
  if (settings.autoFile !== false && (projectFile || IS_MAIN)) {
    if (projectFile) { app.transport?.stop(); await autoSaveFile(true); }
    quit();
    return;
  }
  askClose();
});
function askClose() {
  const when = !IS_MAIN && !projectFile ? 'Bu pencere kapanınca projesi gider (dosyaya kaydedilmedi).' : lastSavedAt ? `En son ${fmtWhen(lastSavedAt)}'de ${baseName(projectFile)} dosyasına kaydedildi.` : projectFile ? `${baseName(projectFile)} bu oturumda hiç kaydedilmedi.` : 'Bu proje henüz bir dosyaya kaydedilmedi.';
  const pop = $('#popover');
  pop.removeAttribute('role');
  pop.replaceChildren(h('div', { class: 'confirm' },
    h('b', {}, 'Kaydedilmemiş değişiklikler var'),
    h('p', {}, IS_MAIN ? `${when} Otomatik kayıt kapalı. Kaydetmeden kapatırsan son hâli Nyxwave'i açınca yine burada olur, ama dosyaya yazılmaz.`
      : `${when} Kaydetmeden kapatırsan bu penceredeki değişiklikler gider (Dosya › Son oturumları kurtar'da 5 dakikalık yedekler kalır).`),
    h('div', { class: 'row' },
      h('button', { class: 'btn accent', onclick: async () => { closePop(); await saveProject(false); if (projSnap() === savedSnap) quit(); } }, 'Kaydet ve kapat'),
      h('button', { class: 'btn danger', onclick: quit }, 'Kaydetmeden kapat'),
      h('button', { class: 'btn', onclick: closePop }, 'Vazgeç'))));
  pop.hidden = false;
  pop.style.left = Math.max(8, innerWidth / 2 - pop.offsetWidth / 2) + 'px';
  pop.style.top = '120px';
  pop.querySelector('.btn').focus();
}
$('#win').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b || !win) return;
  if (b.dataset.w === 'min') win.minimize();
  else if (b.dataset.w === 'max') win.toggleMaximize();
  else win.close();
};

// ---------------------------------------------------------------- tracks
const ownText = (t) => (t.own?.on && app.p.mode !== 'song' ? `${t.own.bars} ölçü · ` : '');
function trackSub(t) {
  if (t.kind === 'synth') {
    const src = t.preset?.startsWith('smp:') ? (t.preset.length > 4 ? sampleName(t.preset.slice(4)) : 'ses seçilmedi') : PRESETS[t.preset]?.name ?? '';
    return `${ownText(t)}${src} · ${t.notes.length} nota`;
  }
  if (t.kind === 'drums') return `${ownText(t)}${KITS[t.kit]?.name ?? ''} seti`;
  return app.voice?.take ? `${ownText(t)}Kayıt · ${app.voice.take.buf.duration.toFixed(1)} sn` : 'Kayıt yok';
}
function selectTrack(id) {
  if (app.ui.active === id) return;
  app.ui.active = id;
  app.ui.selSet.clear();
  if (app.track.kind === 'synth') roll.centerOn(app.track);
  roll.setX0(roll.x0t); // the new channel may be shorter
  renderBars();
  if (app.rec.on) toast(`Şimdi ${app.track.name} kaydediliyor`);
  renderTracks(); renderSound(); buildPiano(); renderTools(); renderDrums(); scene?.render(); renderSceneControls();
}
app.selectTrack = selectTrack;

// Does this channel have anything to play (notes, drum hits, a vocal take)?
function trackFilled(t) {
  if (t.kind === 'synth') return t.notes.length > 0 || (t.id === 'smp' && app.p.mode === 'song' && app.p.beats.some((b) => b.smp));
  if (t.kind === 'voice') return !!app.voice?.take;
  const pats = app.p.mode === 'song' ? app.p.beats.flatMap((b) => (b.pat ? [b.pat] : b.merged ? b.merged.parts.map((pt) => pt.pat) : [])) : [t.pattern];
  return pats.some((pat) => pat && Object.values(pat).some((row) => row?.some?.(Boolean)));
}
const FILLED_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="2" width="6" height="2" rx="1"/><rect x="4" y="5" width="7" height="2" rx="1"/><rect x="2" y="8" width="5" height="2" rx="1"/></svg>';

function renderTracks() {
  const anySolo = app.p.tracks.some((t) => t.solo);
  B.tracks.replaceChildren(h('div', { class: 'tracks', role: 'listbox', 'aria-label': 'Kanallar' }, app.p.tracks.map((t, i) => {
    const muted = t.mute || (anySolo && !t.solo);
    const flip = (prop) => (e) => {
      e.stopPropagation();
      t[prop] = !t[prop];
      app.applyMix();
      renderTracks();
      scene?.render();
      roll.dirty = true;
    };
    const menu = (e) => { e.preventDefault(); e.stopPropagation(); openTrackMenu(t, e.clientX, e.clientY); };
    const cued = app.ui.cue.has(t.id);
    const cue = h('button', {
      class: 'q' + (cued ? (muted ? ' in' : ' out') : ''), 'aria-pressed': String(cued),
      title: cued ? (muted ? 'Sonraki akorda başlayacak · iptal için tıkla' : 'Sonraki akorda duracak · iptal için tıkla') : muted ? 'Sonraki akorda başlat' : 'Sonraki akorda durdur',
      'aria-label': `${t.name}: sonraki akorda ${muted ? 'başlat' : 'durdur'}`,
      onclick: (e) => { e.stopPropagation(); if (cued) app.ui.cue.delete(t.id); else app.ui.cue.add(t.id); renderTracks(); },
    });
    cue.innerHTML = ICON.cue;
    const filled = trackFilled(t);
    const mark = filled ? h('span', { class: 'fill', title: 'Bu kanal dolu: çalacak bir şey var', role: 'img', 'aria-label': 'dolu' }) : null;
    if (mark) mark.innerHTML = FILLED_SVG;
    return h('div', {
      class: 'trk' + (muted ? ' muted' : '') + (filled ? ' filled' : ''), role: 'option', tabindex: 0, 'aria-selected': String(t.id === app.ui.active),
      'data-id': t.id, title: 'Çift tık ya da F2: adını değiştir',
      style: `--c:${t.color}`, onclick: (e) => { if (e.detail === 2) renameTrack(t); else selectTrack(t.id); },
      onkeydown: (e) => { if (e.key === 'Enter') selectTrack(t.id); else if (e.key === 'F2') renameTrack(t); },
      oncontextmenu: menu,
    },
    h('span', { class: 'bar' }),
    h('div', { class: 'info' }, h('div', { class: 'nm' }, t.name, mark, i < 7 ? h('span', { class: 'key' }, String(i + 1)) : null), h('div', { class: 'sub' }, trackSub(t))),
    h('div', { class: 'ms' },
      t.kind === 'synth' ? h('button', { class: 'more', title: 'Adını değiştir, çoğalt, altına yeni kanal ekle, sil', 'aria-label': `${t.name} kanal menüsü`, 'aria-haspopup': 'menu', onclick: menu }, '⋯') : null,
      h('button', { class: 'm', 'aria-pressed': String(t.mute), title: 'Sustur', 'aria-label': `${t.name} sustur`, onclick: flip('mute') }, 'M'),
      h('button', { class: 's', 'aria-pressed': String(t.solo), title: 'Sadece bunu çal', 'aria-label': `${t.name} solo`, onclick: flip('solo') }, 'S'),
      cue));
  })));
}

// The → button: at the start of the next chord (bar) every cued channel comes in or drops out,
// right on the beat, then the button goes dark again. Works alongside S: bringing a channel in
// while others are soloed adds it to the soloed group.
function fireCues(at) {
  for (const id of app.ui.cue) {
    const t = app.p.tracks.find((x) => x.id === id);
    if (!t) continue;
    const others = app.p.tracks.some((x) => x !== t && x.solo);
    const on = !t.mute && (t.solo || !others);
    if (on) { if (t.solo && others) t.solo = false; else t.mute = true; }
    else { t.mute = false; if (others) t.solo = true; }
  }
  app.ui.cue.clear();
  app.engine.applyTracks(app.p.tracks, at);
  autosave(app.p);
  setTimeout(() => { renderTracks(); scene?.render(); roll.dirty = true; }, Math.max(0, (at - app.engine.ctx.currentTime) * 1000));
}

// Channel menu: duplicate a part ("Melodi 2" under "Melodi"), add an empty one with the same
// sound, or remove a channel you added. All undoable.
function openTrackMenu(t, x, y) {
  const items = [['Adını değiştir', () => renameTrack(t)]];
  if (t.kind === 'synth') {
    items.push(['Çoğalt (notalarıyla birlikte)', () => addTrack(t, true)], ['Altına boş kanal ekle (aynı ses)', () => addTrack(t, false)]);
    if (t.id !== 'smp' && app.p.tracks.filter((x) => x.kind === 'synth' && x.id !== 'smp').length > 1) {
      items.push(['Kanalı ve notalarını sil…', () => confirmPop(x, y, `${t.name} silinsin mi?`,
        `Kanal ve iki moddaki bütün notaları silinir. Ctrl+Z bu moddakini geri getirir; hepsi için Dosya › Son oturumları kurtar.`, 'Kanalı sil', () => removeTrack(t))]);
    }
  }
  openMenu(x, y, items);
}
// Rename a channel right in the list: Enter or clicking away keeps it, Esc cancels.
function renameTrack(t) {
  const nm = B.tracks.querySelector(`.trk[data-id="${CSS.escape(t.id)}"] .nm`);
  if (!nm) return;
  const inp = h('input', { class: 'rename', value: t.name, maxlength: 24, spellcheck: 'false', 'aria-label': 'Kanalın adı' });
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const v = inp.value.trim().slice(0, 24);
    if (keep && v && v !== t.name) { app.beginEdit(); t.name = v; app.changed(); }
    renderTracks(); renderSound(); scene?.render();
  };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); });
  inp.addEventListener('keyup', (e) => e.stopPropagation());
  for (const ev of ['click', 'pointerdown', 'dblclick']) inp.addEventListener(ev, (e) => e.stopPropagation());
  inp.addEventListener('blur', () => finish(true));
  nm.replaceChildren(inp);
  inp.focus();
  inp.select();
}
function addTrack(src, withNotes) {
  app.beginEdit();
  const t = cloneTrack(app.p, src, withNotes);
  app.engine?.applyTracks(app.p.tracks);
  app.changed();
  selectTrack(t.id);
  scene?.render();
  toast(`${t.name} eklendi${withNotes ? ': aynı ses ve notalar' : ': aynı ses, boş'}. Sesini Ses & Efekt'ten değiştirebilirsin.`);
}
function removeTrack(t) {
  addBackup(app.p, `${t.name} silinmeden önce`);
  app.beginEdit();
  app.p.tracks = app.p.tracks.filter((x) => x !== t);
  if (app.p.other?.notes) delete app.p.other.notes[t.id]; // its notes in the other mode go too
  if (!t.base) app.p.removed = [...new Set([...(app.p.removed || []), t.id])]; // a built-in one stays gone after reopening
  if (app.ui.active === t.id) app.ui.active = null;
  app.applyMix();
  app.changed();
  selectTrack((t.base && app.p.tracks.some((x) => x.id === t.base) ? t.base : app.p.tracks.find((x) => x.kind === 'synth')?.id) || app.p.tracks[0].id);
  scene?.render();
  toast(`${t.name} silindi · Ctrl+Z geri alır`);
}

// ---- note groups (music/groups.js): Ctrl+G / Ctrl+U, right click on a group ----
// The groups that are selected, when nothing but groups is.
let shownGroup = '';
function selectedGroups() {
  const ids = new Set();
  for (const n of app.ui.selSet) { if (!n.g) return { ids: [], key: '' }; ids.add(n.g); }
  return { ids: [...ids], key: [...ids].join() };
}
function groupSel() {
  const notes = [...app.ui.selSet];
  if (notes.length < 2) { toast('Önce en az iki nota seç (Ctrl+sürükle ya da Ctrl+tık), sonra grupla'); return; }
  const gs = selectedGroups();
  if (gs.ids.length === 1) { toast('Bu notalar zaten bir grup'); return; }
  app.beginEdit();
  const id = newGroupId(), fx = notes.find((n) => n.fx)?.fx; // joining groups keeps the first one's effects
  for (const n of notes) { n.g = id; delete n.u; if (fx) n.fx = fx; }
  app.changed();
  renderSound();
  toast(`${notes.length} nota gruplandı · sürükle: taşı · sağ kenar: kısalt/uzat · efektleri Ses & Efekt'te · Ctrl+U çözer`);
}
function ungroupSel() {
  const notes = [...app.ui.selSet].filter((n) => n.g);
  if (!notes.length) { toast('Seçili grup yok'); return; }
  app.beginEdit();
  const fx = notes.some((n) => n.fx);
  ungroup(notes);
  app.changed();
  renderSound();
  toast(`Grup çözüldü: notalar tek tek düzenlenebilir${fx ? ', grubun efektleri kalktı' : ''} · Ctrl+Z geri alır`);
}
$('#groupbtn').onclick = () => (selectedGroups().ids.length === 1 ? ungroupSel() : groupSel());
app.openGroupMenu = (id, x, y) => openMenu(x, y, [
  ['Efektlerini ayarla', () => { layout.open('sound'); renderSound(); B.sound.querySelector('.gcard')?.scrollIntoView({ block: 'nearest' }); }],
  ['Çoğalt (hemen arkasına)', repeatSel],
  ['Grubu çöz: notaları düzenle', ungroupSel],
  ['Grubu sil', deleteSel],
]);
// Let an effect be heard right away when nothing is playing: a held note of this channel
// (n: a note of the group whose effects are being set), or a kick and a snare.
function hearFx(t, n) {
  if (app.transport?.playing) return;
  app.ensureAudio();
  const now = app.engine.ctx.currentTime;
  if (t.kind === 'synth') app.engine.playNote(t, n?.p ?? (PRESETS[t.preset]?.cat === 'Bas' ? 36 : 60) + mod12(app.p.key), now, 1.2, 0.75, n);
  else if (t.kind === 'drums') { app.engine.drum(t, 'kick', now, 0.9); app.engine.drum(t, 'snare', now + 0.3, 0.9); }
}
// One turn of a knob or one pull of a slider is one undo step.
let lastEdit = '', lastEditAt = 0;
function editOnce(what) {
  if (what !== lastEdit || performance.now() - lastEditAt > 800) app.beginEdit();
  lastEdit = what; lastEditAt = performance.now();
}
const refocusFx = (prop) => B.sound.querySelector(`[data-fx="${prop}"]`)?.focus();
// The effects of the selected group(s): on top of the channel's own, only for these notes.
function groupCard({ ids }, color) {
  const notes = ids.flatMap((id) => groupNotes(app.p.tracks, id)), cur = notes[0]?.fx || {};
  const defs = { vol: 0.75, tone: 1, modRate: '1/8' };
  const put = (prop, v) => {
    const def = defs[prop] ?? 0;
    for (const id of ids) {
      const ns = groupNotes(app.p.tracks, id), fx = { ...ns[0]?.fx };
      if (v === def || Math.abs(v - def) < 0.004) delete fx[prop]; else fx[prop] = v;
      const next = Object.keys(fx).length ? fx : undefined;
      for (const n of ns) { if (next) n.fx = next; else delete n.fx; }
    }
    app.engine?.updateGroups(app.p.tracks);
    roll.dirty = true;
    autosave(app.p);
  };
  const set = (prop, v) => { editOnce('g-' + prop); put(prop, v); };
  const hear = () => { const n = groupNotes(app.p.tracks, ids[0])[0], t = app.p.tracks.find((x) => x.notes?.includes(n)); if (t) hearFx(t, n); };
  const k = (label, prop, title) => knob({ label, value: cur[prop] ?? defs[prop] ?? 0, def: defs[prop] ?? 0, color, title, onInput: (v) => set(prop, v) }).el;
  return h('section', { class: 'gcard', 'aria-label': 'Grup efektleri' },
    h('div', { class: 'gcard-h' }, h('b', {}, ids.length > 1 ? `${ids.length} grup` : 'Grup'), h('span', {}, `${notes.length} nota · sadece bu notalara`),
      h('button', { class: 'btn sm', title: 'Notaları tek tek düzenlemek için (Ctrl+U)', onclick: ungroupSel }, 'Grubu çöz')),
    h('div', { class: 'knobs' },
      k('Ses', 'vol', 'Grubun ses şiddeti'), k('Ton', 'tone', 'Karanlık ↔ parlak'), k('Uzay', 'space', 'Büyük bir odadaymış gibi'), k('Yankı', 'echo', 'Ses arkadan tekrar eder')),
    effectTiles({
      h, segOf, list: EFFECTS.filter((e) => !e.channel), get: (prop) => cur[prop], hear, set,
      flip: (prop, v) => { app.beginEdit(); put(prop, v); renderSound(); refocusFx(prop); hear(); },
    }));
}

// A channel's four main knobs, its effect tiles, and a few "how should it sound" choices.
function channelFx(t, k) {
  const put = (prop, v) => { t[prop] = v; app.applyMix(); };
  const flip = (prop, v) => { app.beginEdit(); put(prop, v); renderSound(); refocusFx(prop); hearFx(t); };
  const { orbit, mirror, ...DEF } = FX_DEFAULTS; // those two belong to the Sahne panel
  const changed = Object.keys(DEF).some((x) => (t[x] ?? DEF[x]) !== DEF[x]);
  const row = (label, prop, opts) => h('div', { class: 'frow' }, h('span', {}, label), segOf(opts, t[prop] ?? DEF[prop], (v) => flip(prop, typeof DEF[prop] === 'number' ? +v : v), label));
  const less = [[-6, 'Az'], [0, 'Normal'], [6, 'Çok']];
  return [
    h('div', { class: 'knobs' },
      k('Ses', 'vol', 0.75, { title: 'Ses şiddeti' }), k('Ton', 'tone', 0.8, { title: 'Karanlık ↔ parlak' }),
      k('Uzay', 'space', 0.3, { title: 'Büyük bir odadaymış gibi' }), k('Yankı', 'echo', 0.2, { title: 'Ses arkadan tekrar eder' })),
    h('div', { class: 'fx-h' }, h('h4', {}, 'Efektler'), h('span', {}, changed ? '' : 'dokun: aç / kapat'),
      changed ? h('button', { class: 'btn sm', title: 'Ses ilk hâline döner; Ses, Ton, Uzay ve Yankı kalır', onclick: () => {
        app.beginEdit();
        Object.assign(t, DEF);
        app.applyMix(); renderSound();
        toast(`${t.name}: efektler kapatıldı · Ctrl+Z geri alır`);
      } }, 'Hepsini kapat') : null),
    effectTiles({
      h, segOf, list: EFFECTS.filter((e) => !e.synth || t.kind === 'synth'), get: (prop) => t[prop], hear: () => hearFx(t),
      set: (prop, v) => { editOnce(t.id + prop); put(prop, v); }, flip,
    }),
    h('details', { class: 'fx', open: app.ui.fxOpen, ontoggle: (e) => { app.ui.fxOpen = e.target.open; } },
      h('summary', {}, 'Sesin şekli'),
      t.kind === 'synth' ? [
        row('Oktav', 'oct', [[-2, '-2'], [-1, '-1'], [0, '0'], [1, '+1'], [2, '+2']]),
        row('Başlaması', 'atk', [[0.2, 'Ani'], [0.5, 'Normal'], [0.8, 'Yavaş']]),
        row('Bitmesi', 'rel', [[0.2, 'Kısa'], [0.5, 'Normal'], [0.8, 'Uzun']])] : null,
      row('Kalın sesler', 'eqLo', less), row('İnce sesler', 'eqHi', less),
      row('Uzay nerede', 'spaceType', [['room', 'Oda'], ['hall', 'Salon'], ['cathedral', 'Katedral']]),
      row('Yankı arası', 'echoTime', [['1/8', 'Kısa'], ['3/16', 'Orta'], ['1/4', 'Uzun']])),
  ].flat();
}

// "Ses & Efekt": the channel's sound, then its effects (or those of the selected note group).
function renderSound() {
  const t = app.track;
  closeSoundMenu();
  layout.setTitle('sound', 'Ses & Efekt · ' + t.name);
  const set = (prop) => (v) => { t[prop] = v; app.applyMix(); };
  const k = (label, prop, def, extra = {}) => knob({ label, value: t[prop] ?? def, def, color: t.color, onInput: set(prop), ...extra }).el;
  const kids = [];
  const gn = selectedGroups();
  shownGroup = gn.key;
  if (gn.ids.length) kids.push(groupCard(gn, t.color));
  if (t.kind === 'synth') {
    const isSmp = t.preset?.startsWith('smp:');
    const mine = [...library.values()];
    const pick = async (id, focus) => {
      t.preset = id;
      autosave(app.p); renderTracks(); renderSound();
      if (focus) B.sound.querySelector(focus)?.focus();
      await loadMulti(PRESETS[id]?.multi);
      if (app.track === t && t.preset === id) app.preview(id.startsWith('smp:') ? t.root ?? 60 : (PRESETS[id]?.cat === 'Bas' ? 36 : 60) + mod12(app.p.key));
    };
    // ‹ › go through the sounds in list order, each one heard as you land on it
    const order = PRESET_CATS.flatMap((c) => Object.keys(PRESETS).filter((id) => PRESETS[id].cat === c));
    const step = (d) => pick(order[(Math.max(0, order.indexOf(t.preset)) + d + order.length) % order.length], d < 0 ? '.prev' : '.next');
    const arrow = (cls, d, label, path) => { const b = h('button', { class: 'ib ' + cls, title: label, 'aria-label': label, onclick: () => step(d) }); b.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${path}"/></svg>`; return b; };
    const name = isSmp ? (t.preset === 'smp:' ? 'Bir ses seç' : sampleName(t.preset.slice(4))) : PRESETS[t.preset]?.name ?? '';
    const cats = [
      { name: 'Yüklediğin sesler', items: mine.map((s) => ({ id: 'smp:' + s.id, name: s.name })), empty: { text: 'Henüz yok: Sesler panelinden yükle', run: () => layout.open('sounds') } },
      ...PRESET_CATS.map((c) => ({ name: c, items: Object.keys(PRESETS).filter((id) => PRESETS[id].cat === c).map((id) => ({ id, name: PRESETS[id].name })) })),
    ];
    kids.push(h('div', { class: 'pick' },
      h('button', {
        class: 'pickbtn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `Ses: ${name}. Değiştir`,
        onclick: (e) => { const b = e.currentTarget; if (b.getAttribute('aria-expanded') === 'true') closeSoundMenu(); else openSoundMenu(b, { cats, current: t.preset, onPick: (id) => pick(id, '.pickbtn') }); },
      }, h('b', {}, name), h('span', {}, isSmp ? 'Yüklediğin' : PRESETS[t.preset]?.cat ?? '')),
      arrow('prev', -1, 'Önceki ses', 'M8 2L4 6l4 4'), arrow('next', 1, 'Sonraki ses', 'M4 2l4 4-4 4')));
    if (isSmp) {
      kids.push(h('div', { class: 'frow' }, h('span', { title: 'Sesin kendi perdesinde çaldığı tuş' }, 'Kök nota'),
        h('select', { 'aria-label': 'Kök nota', onchange: (e) => { t.root = +e.target.value; autosave(app.p); } },
          Array.from({ length: 49 }, (_, i) => 36 + i).map((m) => h('option', { value: m, selected: m === (t.root ?? 60) }, app.midiName(m))))));
      kids.push(h('div', { class: 'row' },
        h('label', { class: 'check', title: 'Tuşu bıraksan da ses sonuna kadar çalar (efektler için)' }, h('input', { type: 'checkbox', checked: !!t.oneShot, onchange: (e) => { t.oneShot = e.target.checked; autosave(app.p); } }), 'Sonuna kadar çal'),
        h('label', { class: 'check', title: 'Tuş basılı kaldıkça ses başa sarıp tekrar eder' }, h('input', { type: 'checkbox', checked: !!t.loop, onchange: (e) => { t.loop = e.target.checked; autosave(app.p); } }), 'Döngü')));
    }
  } else if (t.kind === 'drums') {
    kids.push(h('select', { class: 'wide', 'aria-label': 'Davul seti', onchange: (e) => { t.kit = e.target.value; autosave(app.p); renderTracks(); } },
      Object.entries(KITS).map(([id, kt]) => h('option', { value: id, selected: id === t.kit }, kt.name + ' seti'))));
  } else {
    kids.push(h('select', { class: 'wide', 'aria-label': 'Ses karakteri', onchange: (e) => { t.char = e.target.value; autosave(app.p); app.voice?.refreshMonitor(); renderMic(); } },
      CHARACTERS.map((c) => h('option', { value: c.id, selected: c.id === t.char }, c.name))));
  }
  if (!gn.ids.length) kids.push(...channelFx(t, k)); // a selected group shows only its own

  if (t.kind === 'synth') {
    const row = h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => { if (!t.notes.length) return; app.beginEdit(); t.notes = []; app.changed(); toast(`${t.name} temizlendi (Ctrl+Z ile geri al)`); } }, 'Notaları temizle'));
    if (t.id === 'lead') row.prepend(h('button', { class: 'btn accent', onclick: () => doMelody() }, 'Melodi fikri'));
    kids.push(row);
  }
  B.sound.replaceChildren(...kids.filter(Boolean));
}

function renderMaster() {
  const m = app.p.master;
  const set = (prop) => (v) => { m[prop] = v; app.engine?.setMaster(m, app.p.bpm); autosave(app.p); if (prop === 'slow') roll.dirty = true; };
  B.master.replaceChildren(h('div', { class: 'knobs' },
    knob({ label: 'Ses', value: m.vol, def: 0.8, onInput: set('vol') }).el,
    knob({ label: 'Pump', value: m.pump, def: 0.35, title: 'Kick vurdukça diğer sesler nefes alır', onInput: set('pump') }).el,
    knob({ label: 'Sıcaklık', value: m.warmth, def: 0.3, title: 'Kaset doygunluğu', onInput: set('warmth') }).el,
    knob({ label: 'Hız', value: speedToKnob(m.slow), min: -1, max: 1, def: 0, color: '#3fe0e8', fmt: (u) => Math.round(knobToSpeed(u) * 100) + '%',
      title: 'Sola: yavaşlat + yankı (slowed, %70e kadar) · sağa: hızlandır (sped up, %200e kadar). Tempo ve perde birlikte değişir. Çift tık: %100',
      onInput: (u) => set('slow')(knobToSpeed(u)) }).el));
}
// The Hız knob has 100% in the middle: left slows down to 70%, right speeds up to 200%.
function knobToSpeed(u) { return Math.round((u < 0 ? 1 + u * 0.3 : 1 + u) * 100) / 100; }
function speedToKnob(s) { return s < 1 ? (s - 1) / 0.3 : s - 1; }

// ---------------------------------------------------------------- roll tools / view
let noteHelp = null;
const DRUM_HELP = ['Soldaki isme tıkla: sesi dinle ve seç', 'Kareye tıkla: vuruş koy · tekrar tıkla ya da sağ tık: sil',
  'Yana sürükle: sıra sıra vuruş koy (araları üstteki 1/16, 1/8, 1/4 kadar) · 1/32: bir kareye iki hızlı vuruş', 'Shift+tık: güçlü vuruş',
  'Beat 1, 2, 4, 8: beat kaç ölçü sürsün, sonra baştan tekrar eder (soluk kareler tekrarlardır)',
  'Ctrl+teker: yakınlaştır · Shift+teker: yana kaydır · orta tuşla sürükle: gez', 'Seçili sesin seviyesi, perdesi ve uzunluğu Davul panelinde'].join('\n');
function renderTools() {
  seg($('#mode'), app.ui.mode, (v) => { app.ui.mode = v; renderTools(); buildPiano(); });
  const drums = app.track.kind === 'drums', help = $('.rolltools .help');
  $('#mode').hidden = $('#snap').hidden = drums; // scale and magnet are about notes
  noteHelp ??= help.title;
  help.title = drums ? DRUM_HELP : noteHelp;
  app.toolsChanged();
  renderBeatLen();
  $('#oct').textContent = 'Oktav ' + app.ui.octave;
  applyView();
  renderLoop();
}
function applyView() {
  seg($('#view'), settings.view || 'auto', (v) => { settings.view = v; saveUi(); applyView(); });
  $('#follow').setAttribute('aria-pressed', String(settings.follow));
  $('#snap').setAttribute('aria-pressed', String(settings.snap));
  roll.dirty = true;
}
const flipSetting = (k) => () => { settings[k] = !settings[k]; saveUi(); applyView(); };
$('#follow').onclick = flipSetting('follow');
$('#snap').onclick = flipSetting('snap');
$('#fit').onclick = () => roll.fitAll();
// Horizontal zoom slider: left = the whole song on screen, right = closest (log scale).
{
  const el = $('#hzoom'), MAXP = 200;
  const toV = () => Math.round(1000 * Math.log(roll.pps / roll.minPps) / Math.log(MAXP / roll.minPps));
  let own = false; // the slider itself moved it: don't round its position back
  roll.onZoom = () => { if (!own) el.value = toV(); own = false; };
  el.oninput = () => { own = true; roll.zoomX(roll.minPps * (MAXP / roll.minPps) ** (el.value / 1000) / roll.pps); };
}
const setOct = (d) => { app.ui.octave = Math.max(1, Math.min(6, app.ui.octave + d)); renderTools(); buildPiano(); };
$('#octdn').onclick = () => setOct(-1);
$('#octup').onclick = () => setOct(1);

// ---------------------------------------------------------------- piano
const LO = 24, HI = 96;
let pianoKeys = new Map(), pianoDirty = true, litPrev = new Map();
const keyLabel = (code) => (layoutMap?.get(code) || code.replace(/^Key|^Digit|^Numpad/, '').replace('Semicolon', 'Ş').replace('Quote', 'İ').replace('Comma', 'Ö').replace('Period', 'Ç').replace('Slash', '.').replace('BracketRight', 'Ü').replace('BracketLeft', 'Ğ')).toLocaleUpperCase('tr');
// The bottom keys: settings.pianoZoom times as wide as the window, slid left by pianoX px.
function placePiano(x = settings.pianoX || 0) {
  const keys = $('#piano').firstChild, zoom = settings.pianoZoom || 1;
  if (!keys) return;
  keys.style.width = zoom * 100 + '%';
  settings.pianoX = Math.max(0, Math.min(keys.offsetWidth * (1 - 1 / zoom), x));
  keys.style.marginLeft = -settings.pianoX + 'px';
}
addEventListener('resize', () => placePiano());
function buildPiano() {
  const keys = h('div', { class: 'keys' });
  const whites = [];
  for (let m = LO; m <= HI; m++) if (![1, 3, 6, 8, 10].includes(mod12(m))) whites.push(m);
  const ww = 100 / whites.length;
  const hints = app.live.hintMap();
  const scaleOn = app.ui.mode !== 'free' && app.track.kind !== 'drums';
  const reach = [...hints.keys()];
  const lo = Math.min(...reach), hi = Math.max(...reach);
  pianoKeys = new Map();
  let wi = 0;
  for (let m = LO; m <= HI; m++) {
    const black = [1, 3, 6, 8, 10].includes(mod12(m));
    const out = scaleOn && !inScale(m, app.p.key, app.p.scale);
    const el = h('div', { class: (black ? 'b' : 'w') + (out ? ' out' : '') + (m >= lo && m <= hi ? ' reach' : ''), 'data-m': m });
    if (black) el.style.cssText = `left:calc(${wi * ww - ww * 0.32}%);width:${ww * 0.64}%`;
    else wi++;
    if (mod12(m) === 0) el.append(h('span', { class: 'lbl' }, 'C' + (Math.floor(m / 12) - 1)));
    if (hints.has(m)) el.append(h('span', { class: 'hk' }, keyLabel(hints.get(m))));
    keys.append(el);
    pianoKeys.set(m, el);
  }
  $('#piano').replaceChildren(keys);
  placePiano();
  litPrev = new Map();
  pianoDirty = true;
  $('#keyhint').textContent = app.track.kind === 'drums'
    ? 'Davul seçili: A S D F G H tuşları davul çalar · Numpad 1–9 pad'
    : 'Beyaz tuşlar A…İ ve Z…. · siyahlar W E T Y U O P Ü · ↑ ↓ oktav · Numpad 1–9 pad';
}
navigator.keyboard?.getLayoutMap?.().then((m) => { layoutMap = m; buildPiano(); }).catch(() => {});

{
  const box = $('#piano');
  let cur = null;
  const keyAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-m]');
    return el ? +el.dataset.m : null;
  };
  let pan = null; // right button held: slide the keys left and right
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener('wheel', (e) => { // wider or narrower keys, around the one under the mouse
    e.preventDefault();
    const r = box.firstChild.getBoundingClientRect(), was = r.width, at = (e.clientX - r.left) / was;
    settings.pianoZoom = Math.max(1, Math.min(6, (settings.pianoZoom || 1) * Math.exp(-(e.deltaY || e.deltaX) * 0.0018)));
    placePiano();
    const now = box.firstChild.getBoundingClientRect().width;
    placePiano((settings.pianoX || 0) + at * (now - was));
    clearTimeout(savePiano);
    savePiano = setTimeout(saveUi, 400);
  }, { passive: false });
  let savePiano = 0;
  box.addEventListener('pointerdown', (e) => {
    if (e.button === 2) {
      box.setPointerCapture(e.pointerId);
      pan = { x: e.clientX, from: settings.pianoX || 0 };
      box.classList.add('pan');
      return;
    }
    const m = keyAt(e);
    if (m == null || e.button !== 0) return;
    box.setPointerCapture(e.pointerId);
    cur = m;
    app.live.on(m, 'p');
  });
  box.addEventListener('pointermove', (e) => {
    if (pan) { placePiano(pan.from - (e.clientX - pan.x)); return; }
    if (cur == null) return;
    const m = keyAt(e);
    if (m != null && m !== cur) { app.live.off(cur, 'p'); cur = m; app.live.on(m, 'p'); }
  });
  const end = () => {
    if (pan) { pan = null; box.classList.remove('pan'); saveUi(); }
    if (cur != null) app.live.off(cur, 'p');
    cur = null;
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
}

function soundingAt(pos) {
  const out = [];
  if (pos == null) return out;
  for (const t of app.p.tracks) {
    if (t.kind !== 'synth' || t.mute) continue;
    const at = pos % app.stepsOf(t);
    for (const n of t.notes) if (n.s <= at && at < n.s + n.l) out.push({ p: n.p, c: t.color });
  }
  return out;
}

let lastPos = null;
function updatePiano(pos) {
  const posStep = pos == null ? null : Math.floor(pos);
  if (!pianoDirty && posStep === lastPos) return;
  pianoDirty = false;
  lastPos = posStep;
  const lit = new Map();
  for (const s of soundingAt(pos)) lit.set(s.p, s.c);
  const liveColor = app.track.kind === 'synth' ? app.track.color : app.p.tracks[0].color;
  for (const m of app.live.notes()) lit.set(m, liveColor);
  for (const [m] of litPrev) if (!lit.has(m)) pianoKeys.get(m)?.classList.remove('on');
  for (const [m, c] of lit) {
    const el = pianoKeys.get(m);
    if (!el) continue;
    if (litPrev.get(m) !== c) { el.style.setProperty('--c', c); el.classList.add('on'); }
  }
  litPrev = lit;
}

// ---------------------------------------------------------------- big chord
let bigPrev = '';
function updateBig(pos) {
  let txt = '', sub = '';
  const live = app.live.notes();
  if (roll.drums) txt = ''; // it would cover the drum grid
  else if (live.length) {
    txt = detectChord(live, app.flat) || '';
  } else if (pos != null) {
    const bar = Math.floor(pos / 16) % app.chordBars, c = app.p.chords[bar], ch = resolveChord(app.p, c);
    if (ch) { txt = chordLabel(ch, app.flat); sub = chordRoman(c, ch); }
    else txt = detectChord(soundingAt(pos).map((s) => s.p), app.flat) || '';
  }
  const key = txt + '|' + sub;
  if (key === bigPrev) return;
  bigPrev = key;
  const el = $('#bigchord');
  el.querySelector('b').textContent = txt;
  el.querySelector('small').textContent = sub;
  el.style.opacity = txt ? '1' : '0';
  el.classList.remove('pop');
  void el.offsetWidth;
  if (txt) el.classList.add('pop');
}

// ---------------------------------------------------------------- chord picker
function openChordPicker(bar, x, y) {
  const pop = $('#popover'), p = app.p;
  const cur = p.chords[bar];
  const pick = (c) => {
    app.beginEdit();
    p.chords[bar] = c;
    if (app.ui.refill !== false) autoFill(p, app.ui.style, bar);
    app.changed();
    if (c) playChord(c);
    closePop();
  };
  const items = [0, 1, 2, 3, 4, 5, 6].map((deg) => {
    const ch = diatonic(p.key, p.scale, deg, p.seventh);
    return h('button', { class: cur && cur.r == null && cur.deg === deg ? 'cur' : '', onclick: () => pick({ deg }), onmouseenter: () => playChord({ deg }, 0.35) },
      h('b', {}, chordLabel(ch, app.flat)), h('span', {}, roman(deg, ch.ints)));
  });
  // Any chord: a root on any key (black keys too) and a chord type. Each click puts it in right
  // away and keeps this open, so you can try a few.
  const now = resolveChord(p, cur);
  let root = now ? now.root : p.key, q = cur?.q || (now ? (now.ints[1] === 3 ? (now.ints.length > 3 ? 'm7' : 'min') : now.ints.length > 3 ? (now.ints[3] === 11 ? 'maj7' : '7') : 'maj') : 'maj');
  const apply = () => {
    const c = { r: mod12(root - p.key), q };
    app.beginEdit();
    p.chords[bar] = c;
    if (app.ui.refill !== false) autoFill(p, app.ui.style, bar);
    app.changed();
    playChord(c, 0.7);
    paint();
  };
  const keys = h('div', { class: 'cp-keys', role: 'group', 'aria-label': 'Akorun kökü' }), qs = h('div', { class: 'cp-qs', role: 'group', 'aria-label': 'Akor türü' });
  const WHITE = [0, 2, 4, 5, 7, 9, 11];
  for (let pc = 0; pc < 12; pc++) {
    const black = !WHITE.includes(pc);
    const b = h('button', {
      class: 'cp-key' + (black ? ' blk' : ''), 'data-pc': pc, title: pcName(pc, app.flat) + (inScale(pc, p.key, p.scale) ? '' : ' (gam dışı)'),
      style: `left:${black ? (WHITE.indexOf(pc - 1) + 1) * 26 - 9 : WHITE.indexOf(pc) * 26}px`,
      onclick: () => { root = pc; apply(); },
      onmouseenter: () => playChord({ r: mod12(pc - p.key), q }, 0.3),
    }, h('span', {}, pcName(pc, app.flat)));
    keys.append(b);
  }
  for (const [id, , hint] of QUALITIES) {
    qs.append(h('button', { class: 'cp-q', 'data-q': id, title: hint, onclick: () => { q = id; apply(); }, onmouseenter: () => playChord({ r: mod12(root - p.key), q: id }, 0.3) },
      id === 'maj' ? 'maj' : id === 'min' ? 'm' : id));
  }
  const name = h('b', { class: 'cp-name' });
  const paint = () => {
    keys.querySelectorAll('.cp-key').forEach((b) => b.classList.toggle('on', +b.dataset.pc === root));
    qs.querySelectorAll('.cp-q').forEach((b) => b.classList.toggle('on', b.dataset.q === q));
    const c = p.chords[bar], ch = resolveChord(p, c);
    name.textContent = ch && c?.r != null ? chordLabel(ch, app.flat) + '  ' + chordRoman(c, ch) : 'Kök seç, sonra tür';
  };
  paint();
  const any = h('div', { class: 'cp-any' },
    h('div', { class: 'cp-head' }, h('span', {}, 'Her akor'), name),
    keys, qs,
    h('p', { class: 'cp-note' }, 'Tuşlar kökü, alttakiler akorun rengini seçer (üstüne gel: dinle, yazısı ne hissettirdiğini söyler). Siyah tuşlar gam dışı akorlar: sürpriz, renk katar.'));
  const refill = h('label', { class: 'check', style: 'padding:6px 10px' },
    h('input', { type: 'checkbox', checked: app.ui.refill !== false, onchange: (e) => { app.ui.refill = e.target.checked; } }),
    'Pad, bas, arp bu akora uysun');
  const seventh = h('label', { class: 'check', style: 'padding:6px 10px' },
    h('input', { type: 'checkbox', checked: p.seventh, onchange: (e) => { p.seventh = e.target.checked; autosave(p); roll.dirty = true; openChordPicker(bar, x, y); } }),
    "7'li akorlar (daha zengin)");
  pop.removeAttribute('role');
  pop.replaceChildren(h('div', { class: 'cp' },
    h('div', { class: 'cp-scale' }, h('div', { style: 'padding:4px 10px 6px;color:var(--muted);font-size:11px' }, `${bar + 1}. ölçü · gamdaki akorlar`), ...items,
      h('button', { onclick: () => pick(null) }, h('span', {}, 'Akoru kaldır')), h('hr'), refill, seventh),
    any));
  pop.hidden = false;
  const r = pop.getBoundingClientRect();
  pop.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  pop.style.top = Math.min(y + 8, innerHeight - r.height - 8) + 'px';
  items[cur?.deg ?? 0]?.focus();
}
app.openChordPicker = openChordPicker;
function closePop() { $('#popover').hidden = true; }
document.addEventListener('pointerdown', (e) => {
  if (!$('#popover').hidden && !e.target.closest('#popover, #filebtn, #recopt, #newbtn, #loopbtn') && e.target.id !== 'roll') closePop();
});

// ---------------------------------------------------------------- play loop (ruler)
// Drag on the ruler to draw a loop; playback then repeats that range. From its menu a
// channel's part inside the loop can be repeated until the end of the song.
function loopLabel(L) {
  if (L.a % 16 === 0 && L.b % 16 === 0) {
    const a = L.a / 16 + 1, b = L.b / 16;
    return a === b ? `${a}. ölçü` : `${a}–${b}. ölçü`;
  }
  const pos = (s) => `${Math.floor(s / 16) + 1}.${Math.floor((s % 16) / 4) + 1}`;
  return `${pos(L.a)} → ${pos(L.b)}`;
}
function renderLoop() {
  const L = app.p.loop, b = $('#loopbtn');
  b.setAttribute('aria-pressed', String(!!L?.on));
  b.title = L
    ? `Döngü ${L.on ? 'açık' : 'kapalı'}: ${loopLabel(L)}. Tıkla: aç/kapa · sağ tık: sona kadar tekrarla · kenarlarını cetvelde sürükle`
    : 'Döngü: üstteki ölçü cetvelinde sürükleyerek bir aralık seç (ya da buna tıkla) · sağ tık: menü';
}
app.loopChanged = () => { renderLoop(); autosave(app.p); roll.dirty = true; };
function toggleLoop() {
  const total = app.bars * 16;
  if (!app.p.loop) {
    const a = Math.floor(roll.cursor / 16) * 16;
    app.p.loop = { a, b: Math.min(total, a + 32), on: true };
    toast(`Döngü: ${loopLabel(app.p.loop)}. Kenarlarını cetvelde sürükle · sağ tık: sona kadar tekrarla`);
  } else app.p.loop.on = !app.p.loop.on;
  app.loopChanged();
}
function openLoopMenu(x, y, bar) {
  const L = app.p.loop, tr = app.track;
  const end = bar && bar !== app.p.bars && app.p.mode === 'song' ? [[`Şarkı ${bar}. ölçünün sonunda bitsin`, () => setBars(bar)]] : [];
  if (!L) { openMenu(x, y, [...end, ['Döngü oluştur (2 ölçü)', toggleLoop]]); return; }
  const lb = loopLabel(L);
  openMenu(x, y, [
    ...end,
    [L.on ? 'Döngüyü kapat' : 'Döngüyü aç', toggleLoop],
    ...(tr.kind === 'synth' ? [[`${tr.name}: ${lb} şarkı sonuna kadar tekrarlasın`, () => repeatLoop([tr])]] : []),
    [`Tüm kanallar: ${lb} sonuna kadar tekrarlasın`, () => repeatLoop(app.p.tracks.filter((t) => t.kind === 'synth'))],
    ['Döngüyü kaldır', () => { app.p.loop = null; app.loopChanged(); }],
  ]);
}
app.openLoopMenu = openLoopMenu;
// What a channel plays inside the loop is laid down again and again until the song ends
// (whatever came after the loop on that channel is replaced). One undo step.
function repeatLoop(tracks) {
  const L = app.p.loop, total = Math.max(...tracks.map(app.stepsOf, app));
  const a = L.a, b = Math.min(L.b, total), len = b - a;
  if (len <= 0 || b >= total) { toast('Döngü şarkının sonuna dayanıyor: sonrasında tekrar edecek yer yok'); return; }
  const parts = tracks.map((t) => [t, t.notes.filter((n) => n.s >= a && n.s < b)]).filter(([, ns]) => ns.length);
  if (!parts.length) { toast(`Döngü aralığında (${loopLabel(L)}) nota yok`); return; }
  app.beginEdit();
  for (const [t] of parts) t.notes = t.notes.filter((n) => n.s < b || n.s >= app.stepsOf(t)); // notes kept past the end stay
  for (let off = len; a + off < total; off += len) {
    const copies = []; // of every channel, so a group across channels stays one group
    for (const [t, ns] of parts) {
      for (const n of ns) {
        const s = n.s + off, end = app.stepsOf(t);
        if (s >= end) continue;
        const c = { ...n, s, l: Math.min(n.l, b - n.s, end - s), u: undefined };
        copies.push(c);
        t.notes.push(c);
      }
    }
    regroup(copies);
  }
  app.ui.selSet.clear();
  app.changed();
  const times = Math.ceil((total - b) / len);
  toast(`${parts.map(([t]) => t.name).join(', ')}: ${loopLabel(L)} sona kadar ${times} kez daha çalacak · Ctrl+Z geri alır`);
}
$('#loopbtn').onclick = toggleLoop;
$('#loopbtn').oncontextmenu = (e) => { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); openLoopMenu(r.left - 120, r.bottom); };

let chordVoices = [];
function playChord(c, dur = 0.9) {
  app.ensureAudio();
  const ch = resolveChord(app.p, c);
  if (!ch) return;
  for (const v of chordVoices) v.kill();
  const pad = app.p.tracks.find((t) => t.id === 'pad') || app.p.tracks.find((t) => t.kind === 'synth'), now = app.engine.ctx.currentTime;
  chordVoices = ch.ints.map((i) => app.engine.playNote(pad, 57 + mod12(ch.root - 9) + i, now, dur, 0.7));
}

// ---------------------------------------------------------------- drums
let drumCells = [], drumNames = {}, paint = null;
// Hear a drum and make it the one the Davul panel's knobs work on.
app.pickDrum = (id, hear = true) => {
  if (hear) {
    app.ensureAudio();
    app.engine.drum(app.p.tracks.find((t) => t.kind === 'drums'), id, app.engine.ctx.currentTime, 0.9);
    roll.grid.flash(id);
  }
  if (app.ui.drumRow !== id) { app.ui.drumRow = id; renderDrums(); }
};
// How many bars the beat runs before it repeats (over the drum grid).
function renderBeatLen() {
  const box = $('#beatlen'), tg = drumTarget();
  box.hidden = app.track.kind !== 'drums' || !tg;
  if (box.hidden) return;
  seg(box, patLen(tg.pat) / 16, (v) => setBeatLen(+v));
  // Melodi: a beat longer than the loop would never be heard to its end
  for (const b of box.querySelectorAll('button')) b.disabled = !tg.beat && +b.dataset.v > trackBars(app.p, app.p.tracks.find((t) => t.kind === 'drums'));
}
function setBeatLen(bars) {
  const { pat, beat } = drumTarget(), len = bars * 16, was = patLen(pat);
  if (len === was) return;
  if (beat && beat.s + len > MAX_BARS * 16) { toast(`Şarkı en çok ${MAX_BARS} ölçü olabilir`); return; }
  app.beginEdit();
  setPatLen(pat, len);
  if (beat) beat.n = Math.max(beat.n, len); // the clip shows the whole beat
  app.beatsChanged();
  toast(len > was ? `Beat ${bars} ölçü oldu: her ölçüyü ayrı değiştirebilirsin` : `Beat ${bars} ölçüye kısaldı · Ctrl+Z geri alır`);
}
// What the Davul panel edits: Melodi's drum grid, or in Şarkı mode the selected beat clip.
function drumTarget() {
  if (app.p.mode !== 'song') return { pat: app.p.tracks.find((t) => t.kind === 'drums').pattern, beat: null };
  const b = app.p.beats.find((x) => x.id === app.ui.beat && x.pat); // a sound clip has no drum grid
  return b ? { pat: b.pat, beat: b } : null;
}
function renderDrums() {
  const dr = app.p.tracks.find((t) => t.kind === 'drums'), tg = drumTarget();
  renderBeatLen();
  roll.dirty = true;
  layout.setTitle('drums', tg?.beat ? 'Davul · ' + tg.beat.name : 'Davul');
  const swing = knob({ label: 'Swing', value: app.p.swing, def: 0, color: '#a98bff', title: 'Swing: sekizlikleri sallandırır', onInput: (v) => { app.p.swing = v; autosave(app.p); } }).el;
  drumCells = Array.from({ length: 16 }, () => []);
  drumNames = {};
  drumNow = -1;
  if (!tg) { // Şarkı mode with no beat clip picked
    const mb = app.p.mode === 'song' && app.p.beats.find((x) => x.id === app.ui.beat && x.merged);
    const many = app.ui.beatSet.size > 1;
    B.drums.replaceChildren(
      h('p', { class: 'note' }, mb ? `${mb.name}: ${mb.merged.parts.length} beat tek klipte. Burada düzenlemek için şeritte sağ tık › Ayır; hepsi eski yerine döner.`
        : many ? `${app.ui.beatSet.size} klip seçili: birini sürükle, hepsi birlikte taşınır; ucundan çek, hepsi uzar. Ctrl+C / Ctrl+V: kopyala, yapıştır · Ctrl+D: çoğalt. Sağ tık: birleştir ya da sil.`
          : 'Şarkıda davul, nota alanının üstündeki beat şeridindeki çubuklardan çalar. Düzenlemek için bir beat\'e tıkla ya da Davul kanalını seçip doğrudan nota alanına vuruş koy.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn accent', onclick: () => addBeat(dr.pattern, null) }, "Melodi'deki beat'i ekle"),
        h('button', { class: 'btn', onclick: () => addBeat(null, null) }, 'Boş beat ekle')),
      h('div', { class: 'drumbar' }, h('span', { class: 'grow' }), swing));
    return;
  }
  const pat = tg.pat, bars = patLen(pat) / 16;
  const base = 16 * (app.ui.drumBar = Math.min(app.ui.drumBar, bars - 1)); // the bar shown here
  const top = h('div', { class: 'drumbar' },
    ...STYLES.map((s) => h('button', { class: 'btn sm', title: `${s.name} davul düzeni`, onclick: () => { app.beginEdit(); setDrumStyle({ pattern: pat }, s.id); app.changed(); renderDrums(); } }, s.name)),
    h('button', { class: 'btn sm', onclick: () => { app.beginEdit(); for (const k in pat) pat[k].fill(0); app.changed(); renderDrums(); } }, 'Temizle'),
    app.p.mode === 'loop' ? h('button', { class: 'btn sm accent', title: 'Bu beat\'i şarkıya çubuk olarak ekle (şarkının sonuna). Şarkı modunda sürükle, ucundan çekip uzat.', onclick: () => sendToSong(false) }, 'Şarkıya aktar') : null,
    app.track.kind === 'drums' ? null : h('button', { class: 'btn sm', title: 'Nota alanında aç: tüm davul sesleri, daha geniş yer', onclick: () => selectTrack('drums') }, 'Büyük aç'),
    h('span', { class: 'grow' }),
    swing);
  const barPick = bars > 1 ? segOf(Array.from({ length: bars }, (_, i) => [i, i ? String(i + 1) : '1. ölçü']), app.ui.drumBar, (v) => { app.ui.drumBar = +v; renderDrums(); }, 'Gösterilen ölçü') : null;
  const cellClass = (s, v) => `st${s % 4 === 0 ? ' q' : ''}${v ? (isStrong(v) ? ' v2' : ' v1') : ''}${isDouble(v) ? ' dbl' : ''}`;
  const grid = h('div', { class: 'drumgrid', role: 'grid', 'aria-label': 'Davul adımları' });
  // the basic drums, and any other one this beat uses; all of them are in the note area
  for (const row of DRUM_ROWS.filter((r) => BASIC_DRUMS.includes(r.id) || r.id === app.ui.drumRow || pat[r.id].some(Boolean))) {
    const name = h('button', {
      class: 'rn' + (app.ui.drumRow === row.id ? ' sel' : ''), title: 'Seç ve dinle',
      onclick: () => app.pickDrum(row.id),
    }, row.name);
    drumNames[row.id] = name;
    grid.append(name);
    for (let s = 0; s < 16; s++) {
      const v = pat[row.id][base + s];
      const cell = h('button', { class: cellClass(s, v), 'aria-label': `${row.name} ${s + 1}. adım`, 'aria-pressed': String(!!v) });
      const apply = (val) => {
        pat[row.id][base + s] = val;
        cell.className = cellClass(s, val);
        cell.setAttribute('aria-pressed', String(!!val));
        roll.dirty = true; // the drum grid, the clip's dots
        renderTracks(); // the channel's "filled" mark
      };
      cell.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        app.beginEdit();
        const cur = pat[row.id][base + s];
        const val = e.shiftKey || e.button === 2 ? (isStrong(cur) ? 0 : isDouble(cur) ? 4 : 2) : cur ? 0 : 1;
        paint = { row: row.id, val };
        apply(val);
        if (val) { app.ensureAudio(); app.engine.drum(dr, row.id, app.engine.ctx.currentTime, isStrong(val) ? 1 : 0.72); }
        autosave(app.p);
      });
      cell.addEventListener('pointerenter', () => { if (paint && paint.row === row.id) { apply(paint.val); autosave(app.p); } });
      cell.addEventListener('contextmenu', (e) => e.preventDefault());
      cell.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); app.beginEdit(); apply(pat[row.id][base + s] ? 0 : 1); autosave(app.p); } });
      drumCells[s].push(cell);
      grid.append(cell);
    }
  }
  const rp = dr.rows[app.ui.drumRow];
  const rowName = DRUM_ROWS.find((r) => r.id === app.ui.drumRow).name;
  const setRow = (prop) => (v) => { rp[prop] = v; autosave(app.p); };
  const source = h('select', { 'aria-label': rowName + ' ses kaynağı', title: 'Bu davul sesi sentez mi, yüklediğin bir ses mi?', onchange: (e) => { rp.sample = e.target.value || null; autosave(app.p); app.ensureAudio(); app.engine.drum(dr, app.ui.drumRow, app.engine.ctx.currentTime, 0.9); } },
    h('option', { value: '', selected: !rp.sample }, 'Sentez (dahili)'),
    [...library.values()].map((s) => h('option', { value: s.id, selected: rp.sample === s.id }, s.name)));
  const tweak = h('div', { class: 'drumtweak' },
    h('div', { class: 'dtop' }, h('span', { class: 'muted' }, rowName), source),
    knob({ label: 'Ses', value: rp.vol, max: 1.5, def: 1, color: '#a98bff', onInput: setRow('vol') }).el,
    knob({ label: 'Perde', value: rp.tune, min: -12, max: 12, def: 0, step: 1, color: '#a98bff', fmt: (v) => (v > 0 ? '+' : '') + v, onInput: setRow('tune') }).el,
    knob({ label: 'Uzunluk', value: rp.decay, min: 0.3, max: 2.5, def: 1, color: '#a98bff', fmt: (v) => v.toFixed(1) + '×', onInput: setRow('decay') }).el,
    h('span', { class: 'note' }, 'Shift+tık: vurgulu vuruş'));
  const b = tg.beat;
  const info = b ? h('p', { class: 'note' }, `${b.name}: ${b.s / 16 + 1}. ölçüden başlar, ${b.n / 16} ölçü sürer. Burada değiştirdiğin her tekrarına yansır. Şeritte ucundan çek: uzat.`) : null;
  B.drums.replaceChildren(...[info, top, barPick, grid, tweak].filter(Boolean));
}
window.addEventListener('pointerup', () => { paint = null; });
app.drumFlash = (row) => {
  roll.grid.flash(row);
  const el = drumNames[row];
  if (!el) return;
  el.classList.add('hit');
  setTimeout(() => el.classList.remove('hit'), 140);
};

// ---- beat clips (Şarkı mode) ----
function selectBeat(id) {
  if (app.ui.beat === id && app.ui.beatSet.size === (id ? 1 : 0)) return;
  app.ui.beat = id;
  app.ui.beatSet = new Set(id ? [id] : []);
  const b = id && app.p.beats.find((x) => x.id === id);
  if (b?.pat || b?.merged) layout.open('drums');
  if (b?.smp) layout.open('sounds');
  renderDrums();
  renderSounds();
  roll.dirty = true;
}
app.selectBeat = selectBeat;
// Several clips selected (Ctrl+click, box on the lanes): the panels show one only when it's alone.
app.setBeatSel = (ids) => {
  const same = ids.size === app.ui.beatSet.size && [...ids].every((id) => app.ui.beatSet.has(id));
  if (same) return;
  app.ui.beatSet = new Set(ids);
  app.ui.beat = ids.size === 1 ? [...ids][0] : null;
  renderDrums(); renderSounds();
  roll.dirty = true;
};
app.toggleBeat = (id) => {
  const s = new Set(app.ui.beatSet);
  if (s.has(id)) s.delete(id); else s.add(id);
  app.setBeatSel(s);
};
const selectedBeats = () => app.p.beats.filter((b) => app.ui.beatSet.has(b.id));
function removeBeats(list) {
  if (list.length === 1) { removeBeat(list[0]); return; }
  app.beginEdit();
  const gone = new Set(list);
  app.p.beats = app.p.beats.filter((x) => !gone.has(x));
  app.ui.beat = null; app.ui.beatSet = new Set();
  app.changed(); renderDrums(); renderSounds();
  toast(`${list.length} klip silindi · Ctrl+Z geri alır`);
}
// "Birleştir": the selected beats become one clip on one lane (their sound doesn't change).
// It can't be edited in the Davul panel; "Ayır" brings them back as they were, where they were.
function mergeBeats(list) {
  const bs = list.filter((b) => b.pat || b.merged);
  if (bs.length < 2) return;
  const p = app.p, s0 = Math.min(...bs.map((b) => b.s)), lane0 = Math.min(...bs.map((b) => b.lane));
  const end = Math.max(...bs.map((b) => b.s + b.n));
  const parts = bs.flatMap((b) => (b.merged
    ? b.merged.parts.map((pt) => ({ ...pt, o: b.s - s0 + pt.o, lane: b.lane - lane0 + pt.lane }))
    : [{ id: b.id, name: b.name, o: b.s - s0, lane: b.lane - lane0, n: b.n, pat: b.pat }]));
  app.beginEdit();
  const gone = new Set(bs);
  p.beats = p.beats.filter((x) => !gone.has(x));
  const c = { id: newBeatId(p.beats), name: 'Birleşik', s: s0, n: end - s0, lane: lane0, merged: { span: end - s0, parts } };
  p.beats.push(c);
  app.ui.beat = null; app.ui.beatSet = new Set();
  selectBeat(c.id);
  app.changed(); renderTracks();
  toast(`${parts.length} beat tek klip oldu · Davul panelinde düzenlemek için sağ tık › Ayır`);
}
function splitBeat(c) {
  const p = app.p;
  app.beginEdit();
  p.beats = p.beats.filter((x) => x !== c);
  const ids = [];
  for (const pt of c.merged.parts) {
    const id = pt.id && !p.beats.some((x) => x.id === pt.id) ? pt.id : newBeatId(p.beats);
    p.beats.push({ id, name: pt.name, s: c.s + pt.o, n: pt.n, lane: Math.min(MAX_LANES - 1, c.lane + pt.lane), pat: pt.pat });
    ids.push(id);
  }
  app.ui.beat = null; app.ui.beatSet = new Set();
  app.setBeatSel(new Set(ids));
  app.beatsChanged();
  toast(`${ids.length} beat eski yerlerine döndü · birine tıkla: Davul panelinde düzenle`);
}
// A beat running past the end makes the song longer (up to MAX_BARS).
app.beatsChanged = () => {
  const p = app.p, need = Math.ceil(p.beats.reduce((e, b) => Math.max(e, b.s + b.n), 0) / 16);
  if (need > p.bars) {
    p.bars = Math.min(MAX_BARS, need);
    while (p.chords.length < p.bars) p.chords.push(null);
    renderBars();
  }
  app.changed();
  renderDrums();
};
// src: pattern to copy (null = empty); at: start step (null = after the last clip on that lane)
const laneEnd = (lane) => app.p.beats.reduce((e, b) => (b.lane === lane ? Math.max(e, b.s + b.n) : e), 0);
function addBeat(src, at, n = null, lane = 0) {
  const p = app.p, max = MAX_BARS * 16;
  const s = at ?? laneEnd(lane);
  if (s + 16 > max) { toast(`Şarkı en çok ${MAX_BARS} ölçü olabilir`); return; }
  app.beginEdit();
  const len = n ?? (src ? Math.max(patLen(src), 16 * Math.min(p.other?.bars || 4, 8)) : 64);
  const b = { id: newBeatId(p.beats), s, n: Math.min(len, max - s), lane, pat: copyPattern(src || {}) };
  b.name = 'Beat ' + b.id.slice(1);
  p.beats.push(b);
  app.ui.beat = null; app.ui.beatSet = new Set();
  selectBeat(b.id);
  app.beatsChanged();
  toast(`${b.name}: ${s / 16 + 1}. ölçü. Sürükle: taşı · ucundan çek: tekrarlayarak uzat`);
}
app.newBeatAt = (s) => addBeat(null, s, 16, roll.dropSpot(roll.X(s), -1, 16).lane); // on a lane with room
function removeBeat(b) {
  app.beginEdit();
  app.p.beats = app.p.beats.filter((x) => x !== b);
  if (app.ui.beat === b.id) app.ui.beat = null;
  app.ui.beatSet.delete(b.id);
  app.changed();
  renderDrums();
  toast(`${b.name} silindi · Ctrl+Z geri alır`);
}
// A loaded sound as a clip on a lane: as long as the sound (in steps at this tempo and its own
// speed), repeats when its right edge is pulled out. It plays through the Sample channel (its
// volume, effects, M/S); its own volume, speed, pitch and fades are set in the Sesler panel.
const CLIP_DEF = { vol: 1, speed: 1, pitch: 0, fin: 0, fout: 0 };
const clipLen = (id, speed = 1) => Math.max(1, Math.round((getBuffer(id)?.duration || 0) / speed / stepDur(app.p, 1)));
function addClip(id, at, lane = 0, n = null, from = null) {
  const p = app.p, max = MAX_BARS * 16, buf = getBuffer(id);
  if (!buf) { toast('Bu ses yüklü değil'); return; }
  const set = { ...CLIP_DEF, ...(from && Object.fromEntries(Object.keys(CLIP_DEF).map((k) => [k, from[k] ?? CLIP_DEF[k]]))) };
  const len = clipLen(id, set.speed);
  const s = at ?? laneEnd(lane);
  if (s + 1 > max) { toast(`Şarkı en çok ${MAX_BARS} ölçü olabilir`); return; }
  app.beginEdit();
  const b = { id: newBeatId(p.beats), name: sampleName(id), smp: id, s, n: Math.min(n ?? len, max - s), len, lane, ...set };
  p.beats.push(b);
  app.ui.beat = null; app.ui.beatSet = new Set();
  selectBeat(b.id);
  app.beatsChanged();
  renderTracks();
  toast(`${b.name}: ${s / 16 + 1}. ölçü. Sürükle: taşı, aşağı/yukarı: başka satır · ucundan çek: tekrarlayarak uzat`);
}
function openBeatMenu(b, x, y, step, lane = 0) {
  const dr = app.p.tracks.find((t) => t.kind === 'drums');
  if (!b) {
    const sounds = [...library.values()];
    openMenu(x, y, [
      ...(beatClip ? [[`Yapıştır (${beatClip.parts.length} klip) · Ctrl+V`, () => pasteBeats(step, lane)]] : []),
      ["Melodi'deki beat'i buraya koy", () => addBeat(dr.pattern, step, null, lane)],
      ['Boş beat koy', () => addBeat(null, step, null, lane)],
      ...sounds.map((sm) => [`Ses koy: ${sm.name}`, () => addClip(sm.id, step, lane)]),
      ...(sounds.length ? [] : [['Ses koymak için önce Sesler paneline bir ses yükle', () => layout.open('sounds')]]),
    ]);
    return;
  }
  const many = app.ui.beatSet.has(b.id) && app.ui.beatSet.size > 1;
  if (many) {
    const list = selectedBeats(), beats = list.filter((x) => x.pat || x.merged).length;
    openMenu(x, y, [
      [`Kopyala (${list.length} klip) · Ctrl+C`, () => copyBeats(list)],
      ['Çoğalt (hemen sağına) · Ctrl+D', () => duplicateBeats(list)],
      ...(beats >= 2 ? [[`Birleştir (${beats} beat tek klip olur)`, () => mergeBeats(list)]] : []),
      [`Seçilenleri sil (${list.length})`, () => removeBeats(list)],
    ]);
    return;
  }
  selectBeat(b.id);
  const below = Math.min(MAX_LANES - 1, b.lane + 1);
  const dup = (s, lane2) => {
    if (b.smp) { addClip(b.smp, s, lane2, b.n, b); return; }
    if (b.pat) { addBeat(b.pat, s, b.n, lane2); return; }
    app.beginEdit(); // a merged clip: an exact copy
    const c = { ...structuredClone(b), id: newBeatId(app.p.beats), s: Math.min(s, MAX_BARS * 16 - 16), lane: lane2 };
    app.p.beats.push(c); app.ui.beat = null; app.ui.beatSet = new Set(); selectBeat(c.id); app.beatsChanged();
  };
  openMenu(x, y, [
    ...(b.merged ? [[`Ayır (${b.merged.parts.length} beat eski yerine döner)`, () => splitBeat(b)]] : []),
    ['Kopyala · Ctrl+C', () => copyBeats([b])],
    ['Çoğalt (hemen sağına) · Ctrl+D', () => dup(b.s + b.n, b.lane)],
    ...(below !== b.lane ? [['Çoğalt (alt satıra, aynı yere)', () => dup(b.s, below)]] : []),
    ['Sil', () => removeBeat(b)],
  ]);
}
app.openBeatMenu = openBeatMenu;

// Clips on the lanes: Ctrl+C copies the selected ones, Ctrl+V lays them down under the mouse
// (else at the start point, on their own lanes), Ctrl+D puts a copy right after them. They keep
// their spacing, lanes, pattern and sound settings; the copy becomes the selection.
let beatClip = null, lastCopy = 'notes';
const clipSnap = (part) => (part.every((c) => c.smp) ? 4 : 16);
function partOfBeats(list) {
  const s0 = Math.min(...list.map((b) => b.s)), lane0 = Math.min(...list.map((b) => b.lane));
  return { s0, lane0, end: Math.max(...list.map((b) => b.s + b.n)), parts: list.map((b) => ({ ...structuredClone(b), s: b.s - s0, lane: b.lane - lane0 })) };
}
function copyBeats(list = selectedBeats()) {
  if (!list.length) return;
  beatClip = partOfBeats(list);
  lastCopy = 'beats';
  toast(`${list.length} klip kopyalandı · Ctrl+V: farenin olduğu şeride yapıştır`);
}
function placeBeats(parts, at, lane) {
  const p = app.p, max = MAX_BARS * 16;
  if (at >= max) { toast(`Şarkı en çok ${MAX_BARS} ölçü olabilir`); return; }
  app.beginEdit();
  const ids = new Set();
  for (const c of parts) {
    const s = at + c.s;
    if (s >= max) continue;
    const id = newBeatId(p.beats);
    const b = { ...structuredClone(c), id, s, n: Math.min(c.n, max - s), lane: Math.min(MAX_LANES - 1, lane + c.lane) };
    if (b.pat && /^Beat \d+$/.test(b.name || '')) b.name = 'Beat ' + id.slice(1);
    p.beats.push(b);
    ids.add(id);
  }
  app.ui.beat = null; app.ui.beatSet = new Set();
  app.setBeatSel(ids);
  app.beatsChanged();
  renderTracks();
  toast(`${ids.size} klip yapıştırıldı · Ctrl+Z geri alır`);
}
function pasteBeats(at = null, lane = null) {
  if (!beatClip) { toast('Önce klipleri seç ve Ctrl+C ile kopyala'); return; }
  const spot = at == null ? roll.laneSpot() : null, q = clipSnap(beatClip.parts);
  if (at == null) at = spot ? Math.floor(spot.step / q) * q : Math.floor(roll.cursor / 16) * 16;
  placeBeats(beatClip.parts, at, lane ?? spot?.lane ?? beatClip.lane0);
}
function duplicateBeats(list = selectedBeats()) {
  if (!list.length) return;
  const part = partOfBeats(list);
  placeBeats(part.parts, part.end, part.lane0);
}

let drumNow = -1;
// Light up the step that's playing, if it's the pattern shown in the panel.
function updateDrumNow(pos) {
  let s = -1;
  if (pos != null) {
    const tg = drumTarget(), hit = tg && drumLayers(app.p, Math.floor(pos)).find((l) => l[0] === tg.pat);
    if (hit) s = hit[1] - app.ui.drumBar * 16; // another bar than the one shown: none
  }
  if (s === drumNow) return;
  drumCells[drumNow]?.forEach((c) => c.classList.remove('now'));
  drumCells[s]?.forEach((c) => c.classList.add('now'));
  drumNow = s;
}

// ---------------------------------------------------------------- drum pads (SPD style)
// Nine pads in numpad order (7 8 9 on top). Each plays a drum sound or any loaded sound.
const PAD_ORDER = [7, 8, 9, 4, 5, 6, 1, 2, 3];
let padEls = {};
function padLabel(p) {
  if (!p) return 'Boş';
  if (p.t === 'drum') return DRUM_ROWS.find((r) => r.id === p.r)?.name ?? '';
  return sampleName(p.id);
}
function renderPads() {
  padEls = {};
  const grid = h('div', { class: 'pads' }, PAD_ORDER.map((i) => {
    const p = settings.pads[i];
    const el = h('button', { class: 'pad' + (p ? '' : ' empty'), 'aria-label': `Pad ${i}: ${padLabel(p)}`, title: 'Tıkla: çal · Sağ tık: ses ata' },
      h('span', { class: 'pk' }, String(i)), h('span', { class: 'pn' }, padLabel(p)));
    el.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); hitPad(i); } });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); hitPad(i); } });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); openPadMenu(i); });
    padEls[i] = el;
    return el;
  }));
  B.pads.replaceChildren(grid, h('p', { class: 'note' }, 'Tıkla ya da Numpad 1–9 ile çal. Sağ tık: pede davul sesi ya da yüklediğin bir ses ata. Kayıt açıkken davul vuruşları ızgaraya yazılır.'));
}
function hitPad(i) {
  const p = settings.pads[i];
  flashPad(i);
  if (!p) { toast('Bu pad boş: sağ tıkla bir ses ata'); return; }
  if (p.t === 'drum') app.live.drum(p.r);
  else { app.ensureAudio(); app.engine.playSample(app.p.tracks.find((t) => t.id === 'smp'), p.id, app.engine.ctx.currentTime); }
}
function flashPad(i) {
  const el = padEls[i];
  if (!el) return;
  el.classList.remove('hit');
  void el.offsetWidth;
  el.classList.add('hit');
}
app.padFlash = (row) => { for (let i = 1; i <= 9; i++) { const p = settings.pads[i]; if (p?.t === 'drum' && p.r === row) flashPad(i); } };
function openPadMenu(i) {
  const p = settings.pads[i];
  const cats = [
    ...Object.keys(DRUM_CATS).map((c) => ({ name: c, items: DRUM_ROWS.filter((r) => r.cat === c).map((r) => ({ id: 'drum:' + r.id, name: r.name })) })),
    { name: 'Yüklediğin sesler', items: [...[...library.values()].map((s) => ({ id: 'smp:' + s.id, name: s.name })), { id: 'load', name: 'Yeni ses yükle…' }] },
    { name: 'Boş', items: [{ id: 'none', name: 'Pedi boşalt' }] },
  ];
  openSoundMenu(padEls[i], {
    cats, current: p && `${p.t}:${p.r ?? p.id}`,
    onPick: (id) => {
      if (id === 'load') { pickAudioFiles(); return; }
      settings.pads[i] = id.startsWith('drum:') ? { t: 'drum', r: id.slice(5) } : id.startsWith('smp:') ? { t: 'smp', id: id.slice(4) } : null;
      saveUi(); renderPads();
    },
  });
}

// ---------------------------------------------------------------- sounds (user library)
// Listening: ▶ plays a sound and opens its waveform under it; click (or drag on) the waveform
// to play from there, ■ stops. Playing another sound, or loading a new one, stops the old one.
const prev = { id: null, voice: null, t0: 0, from: 0, rate: 1, raf: 0, cv: null, peaks: null };
function previewSample(id, from = 0) {
  app.ensureAudio();
  stopPreview();
  if (!getBuffer(id)) return;
  const e = app.engine, t = e.ctx.currentTime + 0.01;
  Object.assign(prev, { id, from, t0: t, rate: 2 ** (e.detune / 1200), voice: e.playSample(null, id, t, 0.9, from) });
  if (prev.cv?.dataset.id !== id) renderSounds(); else syncPreviewButtons();
  tickPreview();
}
function stopPreview() {
  prev.voice?.kill();
  prev.voice = null;
  cancelAnimationFrame(prev.raf);
  syncPreviewButtons();
  drawPreviewWave(null);
}
// Seconds into the sound being heard (the Hız knob speeds it up or slows it down), null when stopped.
function previewPos() {
  const buf = prev.voice && getBuffer(prev.id);
  if (!buf) return null;
  const s = prev.from + Math.max(0, app.engine.ctx.currentTime - prev.t0) * prev.rate;
  return s < buf.duration ? s : null;
}
function tickPreview() {
  const pos = previewPos();
  if (pos == null && prev.voice) { prev.voice = null; syncPreviewButtons(); }
  drawPreviewWave(pos);
  if (prev.voice) prev.raf = requestAnimationFrame(tickPreview);
}
function syncPreviewButtons() {
  for (const b of B.sounds.querySelectorAll('button.play')) {
    const on = !!prev.voice && b.dataset.id === prev.id;
    b.classList.toggle('on', on);
    b.title = on ? 'Durdur' : 'Dinle';
    b.setAttribute('aria-label', (on ? 'Durdur: ' : 'Dinle: ') + sampleName(b.dataset.id));
  }
}
function drawPreviewWave(pos) {
  const cv = prev.cv, buf = cv && getBuffer(cv.dataset.id);
  if (!buf || !cv.isConnected) return;
  const dpr = devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight;
  if (!w) return;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
  const bars = Math.max(10, Math.floor(w / 3)); // 2 px bar + 1 px gap
  if (prev.peaks?.id !== cv.dataset.id || prev.peaks.v.length !== bars) {
    const d = buf.getChannelData(0), d2 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : d, step = d.length / bars, v = new Float32Array(bars);
    let top = 0;
    for (let i = 0; i < bars; i++) {
      let m = 0;
      for (let j = Math.floor(i * step), e = Math.min(d.length, Math.floor((i + 1) * step)); j < e; j += 2) m = Math.max(m, Math.abs(d[j]), Math.abs(d2[j]));
      v[i] = m; top = Math.max(top, m);
    }
    if (top) for (let i = 0; i < bars; i++) v[i] /= top;
    prev.peaks = { id: cv.dataset.id, v };
  }
  const g = cv.getContext('2d'), mid = hh / 2, at = pos == null ? -1 : (pos / buf.duration) * w;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hh);
  prev.peaks.v.forEach((m, i) => {
    const x = i * 3, bh = Math.max(1, m * (mid - 2));
    g.fillStyle = x < at ? '#b9a8ff' : 'rgba(150,130,255,0.45)';
    g.fillRect(x, mid - bh, 2, bh * 2);
  });
  if (at >= 0) { g.fillStyle = '#fff'; g.fillRect(Math.round(at), 0, 1.5, hh); }
  if (cv.hoverX != null) { g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(Math.round(cv.hoverX), 0, 1, hh); }
}
function previewWave(s) {
  const cv = h('canvas', { class: 'smpwave', 'data-id': s.id, title: 'Tıkla: buradan çal', 'aria-label': `${s.name}: ses grafiği, tıklanan yerden çalar` });
  const at = (e) => Math.max(0, Math.min(1, (e.clientX - cv.getBoundingClientRect().left) / cv.clientWidth)) * s.buf.duration;
  cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); previewSample(s.id, at(e)); };
  cv.onpointermove = (e) => {
    cv.hoverX = e.clientX - cv.getBoundingClientRect().left;
    if (e.buttons & 1) previewSample(s.id, at(e)); // drag: scrub
    else if (!prev.voice) drawPreviewWave(null);
  };
  cv.onpointerleave = () => { cv.hoverX = null; if (!prev.voice) drawPreviewWave(null); };
  new ResizeObserver(() => drawPreviewWave(previewPos())).observe(cv);
  prev.cv = cv;
  return cv;
}
async function importAudio(files) {
  files = [...files].filter((f) => f.size > 0);
  if (!files.length) return;
  toast(files.length > 1 ? `${files.length} ses yükleniyor…` : 'Ses yükleniyor…');
  const r = await importFiles(files);
  const parts = [];
  if (r.added.length) parts.push(`${r.added.length} ses eklendi`);
  if (r.failed.length) parts.push(`${r.failed.length} dosya okunamadı`);
  if (r.tooBig.length) parts.push(`${r.tooBig.length} dosya 60 MB'tan büyük`);
  toast(parts.join(' · ') || 'Eklenecek ses yok');
  if (r.added.length) { stopPreview(); layout.open('sounds'); afterLibraryChange(); }
}
function afterLibraryChange() { renderSounds(); renderSound(); renderDrums(); renderPads(); renderTracks(); }
function pickAudioFiles() {
  const inp = h('input', { type: 'file', accept: ACCEPT, multiple: true });
  inp.onchange = () => importAudio(inp.files);
  inp.click();
}
async function deleteSample(id) {
  if (prev.id === id) { stopPreview(); prev.id = null; }
  await removeSample(id);
  // drop every reference so nothing points at a missing sound
  for (const t of app.p.tracks) {
    if (t.preset === 'smp:' + id) t.preset = 'smp:';
    if (t.rows) for (const r of Object.values(t.rows)) if (r.sample === id) r.sample = null;
  }
  for (const [code, b] of Object.entries(settings.keys)) if (b.t === 'smp' && b.id === id) delete settings.keys[code];
  settings.pads = settings.pads.map((p) => (p?.t === 'smp' && p.id === id ? null : p));
  saveUi();
  autosave(app.p);
  buildPiano();
  afterLibraryChange();
}
function useSample(id, how) {
  const dr = app.p.tracks.find((t) => t.kind === 'drums');
  if (how === 'smp') {
    const st = app.p.tracks.find((t) => t.id === 'smp');
    st.preset = 'smp:' + id;
    autosave(app.p);
    selectTrack('smp');
    renderSound(); renderTracks();
    toast(`Sample kanalı: ${sampleName(id)}. Klavyeyle çal ya da nota çiz.`);
  } else if (how.startsWith('drum:')) {
    const row = how.slice(5);
    dr.rows[row].sample = id;
    app.ui.drumRow = row;
    autosave(app.p);
    layout.open('drums');
    renderDrums();
    toast(`${DRUM_ROWS.find((r) => r.id === row).name} artık "${sampleName(id)}" çalıyor`);
  } else if (how === 'key') {
    settingsDlg.show('keys');
    toast('Bir tuşa tıkla, türünü "Ses" yap ve bu sesi seç');
  }
}
function renderSounds() {
  const items = [...library.values()];
  const list = items.length
    ? h('div', { class: 'smplist' }, items.map((s) => {
      let armed = false;
      const del = h('button', {
        class: 'ib', title: 'Sil', 'aria-label': `${s.name} sesini sil`,
        onclick: () => {
          if (armed) { deleteSample(s.id); return; }
          armed = true; del.classList.add('armed'); del.textContent = 'Sil?';
          setTimeout(() => { armed = false; del.classList.remove('armed'); del.innerHTML = TRASH; }, 2500);
        },
      });
      del.innerHTML = TRASH;
      const use = h('select', { class: 'use', 'aria-label': `${s.name} nerede kullanılsın`, onchange: (e) => { const v = e.target.value; e.target.value = ''; if (v) useSample(s.id, v); } },
        h('option', { value: '' }, 'Kullan…'),
        h('option', { value: 'smp' }, 'Sample kanalında çal'),
        h('optgroup', { label: 'Davul sesi yerine' }, DRUM_ROWS.map((r) => h('option', { value: 'drum:' + r.id }, r.name))),
        h('option', { value: 'key' }, 'Bir tuşa ata…'));
      const row = h('div', {
        class: 'smp', draggable: 'true', title: 'Şarkı modunda sürükleyip şeride bırak: klip olur',
        ondragstart: (e) => { dragSound = s.id; e.dataTransfer.setData('application/x-nyx-sound', s.id); e.dataTransfer.effectAllowed = 'copy'; },
        ondragend: () => { dragSound = null; roll.drop = null; roll.dirty = true; },
      },
        h('button', { class: 'ib play', 'data-id': s.id, title: 'Dinle', 'aria-label': `Dinle: ${s.name}`, onclick: () => (prev.voice && prev.id === s.id ? stopPreview() : previewSample(s.id)) }, h('span', { class: 'tri' })),
        h('div', { class: 'smpname', title: s.name }, s.name, h('small', {}, s.buf.duration.toFixed(s.buf.duration < 10 ? 2 : 1) + ' sn')),
        use, del);
      return prev.id === s.id ? [row, previewWave(s)] : row;
    }).flat())
    : h('p', { class: 'note' }, 'Henüz ses yok. WAV, MP3, OGG, FLAC… her şey olur: sample, vokal parçası, efekt, kayıt. Yükledikten sonra Sample kanalında klavyeyle çalabilir, bir davul sesinin yerine koyabilir ya da bir tuşa atayabilirsin.');
  B.sounds.replaceChildren(...[
    clipBox(),
    h('div', { class: 'row', style: 'margin-top:4px' },
      h('button', { class: 'btn accent', onclick: pickAudioFiles }, 'Ses yükle…'),
      h('span', { class: 'note', style: 'margin:0;flex:1' }, items.length ? 'Şarkı modunda bir sesi tutup şeride sürükle: klip olur' : 'ya da dosyaları pencereye sürükle')),
    list].filter(Boolean));
  if (!library.has(prev.id)) prev.cv = null;
  syncPreviewButtons();
  requestAnimationFrame(() => drawPreviewWave(previewPos()));
}
// The selected sound clip's own settings (Şarkı mode), like the Davul panel for a beat.
let clipEditAt = 0, clipVoice = null;
function clipBox() {
  const c = app.p.mode === 'song' && app.p.beats.find((b) => b.id === app.ui.beat && b.smp);
  if (!c || !getBuffer(c.smp)) return null;
  const edit = () => { if (performance.now() - clipEditAt > 800) app.beginEdit(); clipEditAt = performance.now(); };
  const warm = debounce(() => clipSource(c), 250); // stretch the sound now, not when the song reaches it
  const set = (k) => (v) => {
    edit();
    if (k === 'speed') { // faster = shorter: the clip keeps its number of repeats
      const reps = c.n / c.len;
      c.speed = v; c.len = clipLen(c.smp, v);
      c.n = Math.max(1, Math.min(MAX_BARS * 16 - c.s, Math.round(reps * c.len)));
      app.beatsChanged();
    } else { c[k] = v; app.changed(); }
    if (k === 'speed' || k === 'pitch') warm();
  };
  const sec = (v) => (v ? v.toFixed(v < 1 ? 2 : 1) + ' sn' : 'yok');
  const C = '#3fe0e8';
  const listen = h('button', {
    class: 'btn sm', title: 'Klibi bu ayarlarla bir kez dinle',
    onclick: () => {
      app.ensureAudio(); clipVoice?.kill(); stopPreview();
      const e = app.engine, st = stepDur(app.p, e.slow), t = e.ctx.currentTime + 0.02, smp = app.p.tracks.find((x) => x.id === 'smp');
      const n = c.len, fake = { ...c, n }; // one pass, with its fades
      clipVoice = e.playClip(smp, fake, t, n * st, 0, clipFadePreview(fake, t, st));
    },
  }, '▶ Dinle');
  return h('div', { class: 'drumtweak clipbox' },
    h('div', { class: 'dtop' }, h('b', { class: 'clipname', title: c.name }, c.name), h('span', { class: 'muted' }, `${c.s / 16 + 1}. ölçü`), listen),
    knob({ label: 'Ses', value: c.vol, max: 1.5, def: 1, color: C, fmt: (v) => Math.round(v * 100), title: 'Klibin sesi (100 = olduğu gibi)', onInput: set('vol') }).el,
    knob({ label: 'Hız', value: c.speed, min: 0.5, max: 2, def: 1, step: 0.05, color: C, fmt: (v) => '%' + Math.round(v * 100), title: 'Hız: perdesi değişmeden hızlanır ya da yavaşlar (çift tık: %100)', onInput: set('speed') }).el,
    knob({ label: 'Perde', value: c.pitch, min: -12, max: 12, def: 0, step: 1, color: C, fmt: (v) => (v > 0 ? '+' : '') + v, title: 'Perde (yarım ton): hızı değişmeden incelir ya da kalınlaşır', onInput: set('pitch') }).el,
    knob({ label: 'Fade in', value: c.fin, max: 4, def: 0, step: 0.05, color: C, fmt: sec, title: 'Klibin başında sesin yavaşça açılması', onInput: set('fin') }).el,
    knob({ label: 'Fade out', value: c.fout, max: 4, def: 0, step: 0.05, color: C, fmt: sec, title: 'Klibin sonunda sesin yavaşça kapanması', onInput: set('fout') }).el);
}
function clipFadePreview(c, t, st) {
  const f1 = c.fin ? Math.min(c.n * st, c.fin * (st / stepDur(app.p, 1))) : 0, f2 = c.fout ? Math.min(c.n * st, c.fout * (st / stepDur(app.p, 1))) : 0, end = t + c.n * st;
  if (!f1 && !f2) return null;
  const pts = [[t + 0.005, f1 ? 0 : 1]];
  if (f1) pts.push([t + f1, 1]);
  if (f2) pts.push([Math.max(t + 0.006, end - f2), 1], [end, 0]);
  return pts.sort((a, b) => a[0] - b[0]);
}
function debounce(fn, ms) { let id = 0; return () => { clearTimeout(id); id = setTimeout(fn, ms); }; }

// Drag a sound from the Sesler panel onto the song's lanes.
let dragSound = null;
{
  const cv = $('#roll');
  const spot = (e) => { const r = cv.getBoundingClientRect(); return roll.dropSpot(e.clientX - r.left, e.clientY - r.top, clipLen(dragSound), e.altKey); };
  cv.addEventListener('dragover', (e) => {
    if (!dragSound || ![...e.dataTransfer.types].includes('application/x-nyx-sound')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    roll.drop = app.p.mode === 'song' ? { ...spot(e), n: clipLen(dragSound) } : null;
    roll.dirty = true;
  });
  cv.addEventListener('dragleave', () => { roll.drop = null; roll.dirty = true; });
  cv.addEventListener('drop', (e) => {
    if (!dragSound || ![...e.dataTransfer.types].includes('application/x-nyx-sound')) return;
    e.preventDefault();
    const id = dragSound;
    roll.drop = null; dragSound = null; roll.dirty = true;
    if (app.p.mode !== 'song') { toast('Sesler şarkının şeridine konur: üstten Şarkı moduna geç, sonra sürükle'); return; }
    const sp = spot(e);
    addClip(id, sp.s, sp.lane);
  });
}

const TRASH = '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>';

// Drop audio files anywhere on the window.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; document.body.classList.add('dropping'); });
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dropping'); } });
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dropping');
  importAudio(e.dataTransfer.files);
});

// ---------------------------------------------------------------- ideas
function progLabel(degs) {
  return degs.map((d) => chordLabel(diatonic(app.p.key, app.p.scale, d, false), app.flat)).join(' · ');
}
function useProgression(degs, name) {
  app.beginEdit();
  applyProgression(app.p, degs);
  autoFill(app.p, app.ui.style);
  app.changed();
  renderDrums();
  roll.fitAll();
  toast(`${name}: akorlar, pad, bas, arp${app.p.mode === 'song' ? '' : ' ve davul'} hazır`);
  if (!app.transport?.playing) { app.ensureAudio(); app.transport.play(0); renderPlay(); }
}
function doMelody() {
  if (!app.p.chords.some(Boolean)) { toast('Önce bir akor kalıbı seç'); return; }
  app.beginEdit();
  melodyIdea(app.p);
  app.changed();
  selectTrack('lead');
  toast('Melodi fikri yazıldı. Beğenmezsen tekrar bas.');
}
function renderIdeas() {
  const cards = PROGRESSIONS.map((pr) => h('button', { class: 'card', onclick: () => useProgression(pr.degs, pr.name) }, h('b', {}, pr.name), h('span', {}, progLabel(pr.degs))));
  cards.push(h('button', { class: 'card', onclick: () => useProgression(randomProgression(), 'Rastgele') }, h('b', {}, 'Rastgele'), h('span', {}, 'Her basışta yeni')));
  const style = segOf(STYLES.map((s) => [s.id, s.name]), app.ui.style, (v) => {
    app.ui.style = v;
    if (app.p.chords.some(Boolean)) { app.beginEdit(); autoFill(app.p, v); app.changed(); renderDrums(); }
    renderIdeas();
  }, 'Tarz');
  B.ideas.replaceChildren(
    h('div', { class: 'cards' }, cards),
    h('div', { class: 'frow' }, h('span', {}, 'Tarz'), style),
    h('div', { class: 'row' },
      h('button', { class: 'btn accent', onclick: doMelody }, 'Melodi fikri üret'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: app.p.seventh, onchange: (e) => { app.beginEdit(); app.p.seventh = e.target.checked; autoFill(app.p, app.ui.style); app.changed(); renderIdeas(); } }), "7'li akorlar")),
    h('p', { class: 'note' }, 'Kalıp seç: her şey dolar ve çalar. Akorları tek tek değiştirmek için nota alanının üstündeki akor satırına tıkla.'));
}

// ---------------------------------------------------------------- scene (3D)
function renderScene() {
  const m = app.p.master;
  scene = sceneView(app, {
    onChange: (done) => { app.engine?.applyTracks(app.p.tracks); if (done) autosave(app.p); },
  });
  const mode = segOf([['stereo', 'Stereo'], ['3d', '3D (kulaklık)']], m.spatial || 'stereo', (v) => {
    m.spatial = v;
    app.engine?.setSpatial(v, app.p.tracks);
    autosave(app.p);
    renderScene();
    toast(v === '3d' ? '3D açık: kulaklıkla dinle, sesler odadaki yerlerinden gelir' : 'Stereo');
  }, 'Uzamsal ses');
  sceneCtl = h('div', { class: 'scenectl' });
  B.scene.replaceChildren(
    h('div', { class: 'frow' }, mode),
    h('div', { class: 'scenewrap' }, scene.el),
    sceneCtl,
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: () => { for (const t of app.p.tracks) { const r = ROOM_PRESET[t.id] || ROOM_PRESET[t.base]; t.pos = { x: r.x, y: r.y, z: r.z }; t.mirror = !!r.mirror; } app.applyMix(); scene.render(); renderSceneControls(); } }, 'Oda düzeni'),
      h('button', { class: 'btn sm', onclick: () => { for (const t of app.p.tracks) { t.pos = { x: 0, y: 0, z: 0 }; t.orbit = 0; } app.applyMix(); scene.render(); renderSceneControls(); } }, 'Hepsini ortala')),
    h('p', { class: 'note' }, m.spatial === '3d'
      ? 'Noktaları sürükle: ses o yönden gelir. Uzaklaştıkça kısılır, matlaşır ve odaya karışır; arkadakiler daha boğuk, yukarıdakiler daha parlak. Ayna açık sesler iki kulakta simetrik çalar.'
      : 'Stereo modda yön sağ/sol, uzaklık ise ses seviyesi ve tını olarak duyulur. Önü, arkası ve yüksekliği tam duymak için 3D modunu kulaklıkla aç.'));
  renderSceneControls();
  requestAnimationFrame(() => scene.render());
}
function renderSceneControls() {
  if (!sceneCtl) return;
  const t = app.track;
  const set = (fn) => (v) => { fn(v); app.applyMix(); scene.render(); };
  sceneCtl.replaceChildren(
    h('span', { class: 'scname', style: `--c:${t.color}` }, t.name),
    knob({ label: 'Yükseklik', value: t.pos.y, min: -1, max: 1, def: 0, color: t.color, fmt: (v) => (v > 0.05 ? 'yukarı' : v < -0.05 ? 'aşağı' : 'orta'), onInput: set((v) => { t.pos.y = v; }) }).el,
    knob({ label: '8D dönüş', value: t.orbit || 0, def: 0, color: t.color, fmt: (v) => (v < 0.01 ? 'kapalı' : Math.round(v * 100)), title: 'Ses kafanın etrafında döner', onInput: set((v) => { t.orbit = v; }) }).el,
    h('button', {
      class: 'chip sm', 'aria-pressed': String(!!t.mirror),
      title: 'Ayna: ses iki ikiz olarak iki tarafta birden çalar (sağa çekince sol ikiz de sola gider). Bas ve pad gibi iki kulakta duyulması gereken sesler için.',
      onclick: () => { t.mirror = !t.mirror; app.applyMix(); scene.render(); renderSceneControls(); },
    }, 'Ayna'));
}

// ---------------------------------------------------------------- mic
let waveCanvas = null;
function renderMic() {
  const vt = app.vtrack(), take = app.voice?.take;
  const recBtn = h('button', { class: 'recbtn' + (app.voice?.recording ? ' on' : ''), onclick: () => toggleRec(), 'aria-label': app.voice?.recording ? 'Kaydı durdur' : 'Kayda başla' },
    h('div', {}, h('i'), app.voice?.recording ? 'Durdur' : 'Kaydet'));
  waveCanvas = h('canvas', { width: 700, height: 100, 'aria-label': 'Kayıt dalga biçimi' });
  const bars = h('select', { 'aria-label': 'Kaydın başladığı ölçü', onchange: (e) => { vt.startBar = +e.target.value; autosave(app.p); roll.dirty = true; } },
    Array.from({ length: Math.max(trackBars(app.p, vt), vt.startBar + 1) }, (_, i) => h('option', { value: i, selected: i === vt.startBar }, `${i + 1}. ölçüden`)));
  const pitch = knob({ label: 'Perde', value: vt.pitch, min: -12, max: 12, def: 0, step: 1, color: '#a6e83a', fmt: (v) => (v > 0 ? '+' : '') + v, title: 'Yarım ton', onInput: (v) => { vt.pitch = v; autosave(app.p); app.voice?.refreshMonitor(); } });
  B.mic.replaceChildren(
    h('div', { class: 'mictop' }, recBtn,
      h('div', { class: 'opts' },
        h('label', { class: 'check', title: 'Kayıt başlayınca şarkı da çalar (bir ölçü önceden)' }, h('input', { type: 'checkbox', checked: app.ui.withSong, onchange: (e) => { app.ui.withSong = e.target.checked; } }), 'Şarkıyla birlikte kaydet'),
        h('label', { class: 'check', title: 'Kulaklık takılı değilse yankı yapar' }, h('input', { type: 'checkbox', checked: !!app.voice?.monitorOn, onchange: (e) => toggleMonitor(e.target.checked) }), 'Kendini duy (kulaklıkla)'),
        h('label', { class: 'check', title: 'Uğultuyu keser, sesi öne çıkarır, seviyeyi dengeler' }, h('input', { type: 'checkbox', checked: vt.clean, onchange: (e) => { vt.clean = e.target.checked; autosave(app.p); app.voice?.refreshMonitor(); } }), 'Sesi iyileştir')),
      pitch.el),
    segOf(CHARACTERS.map((c) => [c.id, c.name]), vt.char, (v) => { vt.char = v; autosave(app.p); app.voice?.refreshMonitor(); renderMic(); if (app.track.kind === 'voice') renderSound(); }, 'Ses karakteri'),
    waveCanvas,
    h('div', { class: 'row' }, bars,
      h('button', { class: 'btn sm', disabled: !take, onclick: () => { app.ensureAudio(); app.voice.preview(); } }, 'Dinle'),
      h('button', { class: 'btn sm', disabled: !take, onclick: () => exportVoice() }, 'WAV al'),
      h('button', { class: 'btn sm', disabled: !take, onclick: () => { app.voice.stopPlayback(); app.voice.take = null; renderMic(); renderTracks(); roll.dirty = true; toast('Kayıt silindi'); } }, 'Sil')),
    h('p', { class: 'note' }, 'Efektler (Uzay, Yankı, Sürüş…) Ses & Efekt panelinde, Vokal kanalı seçiliyken. Hız için Ana çıkış › Hız.'));
  drawWave();
}
function drawWave() {
  if (!waveCanvas) return;
  const g = waveCanvas.getContext('2d'), w = waveCanvas.width, hh = waveCanvas.height;
  g.fillStyle = '#100d19'; g.fillRect(0, 0, w, hh);
  const peaks = app.takePeaks(w / 2);
  if (!peaks.length) {
    g.fillStyle = '#5c5873'; g.font = '20px Segoe UI'; g.textAlign = 'center';
    g.fillText(app.voice?.recording ? 'Kaydediliyor…' : 'Kayıt yok', w / 2, hh / 2 + 7);
    return;
  }
  g.fillStyle = '#a6e83a';
  for (let i = 0; i < peaks.length; i++) { const v = peaks[i] * (hh / 2 - 4); g.fillRect(i * 2, hh / 2 - v, 1.4, Math.max(1, v * 2)); }
}

async function toggleMonitor(on) {
  app.ensureAudio();
  try { await app.voice.ensureMic(); app.voice.monitor(on); }
  catch { toast('Mikrofona erişilemedi'); renderMic(); }
}

async function toggleRec() {
  app.ensureAudio();
  const v = app.voice;
  if (v.recording) { finishRec(); return; }
  try { await v.ensureMic(); }
  catch { toast('Mikrofona erişilemedi. Windows gizlilik ayarlarından izin ver.'); return; }
  const vt = app.vtrack();
  let align = null;
  if (app.ui.withSong) {
    app.transport.stop();
    v.armed = true;
    const target = vt.startBar * 16, from = Math.max(0, target - 16);
    app.transport.play(from);
    align = app.lastStart + (target - from) * stepDur(app.p, app.engine.slow);
  }
  await v.startRec(align);
  app.ui.active = null;
  selectTrack('voice');
  renderMic(); renderPlay();
  toast(app.ui.withSong ? 'Kayıt başladı. Bir ölçü sonra senin bölümün.' : 'Kayıt başladı');
}

async function finishRec() {
  const v = app.voice;
  const take = await v.stopRec();
  v.armed = false;
  if (app.ui.withSong) app.transport.stop();
  renderMic(); renderTracks(); renderPlay();
  roll.dirty = true;
  toast(take ? 'Kayıt hazır. Çal ile şarkıyla birlikte dinle.' : 'Kayıt çok kısa');
}

// ---------------------------------------------------------------- files
// path: write straight over this existing project file (no dialog). Names and paths travel
// percent-encoded because header values must be ASCII.
async function saveBytes(bytes, kind, name, path = null) {
  if (TAURI?.core) {
    const headers = { 'x-kind': kind, 'x-name': encodeURIComponent(name) };
    if (path) headers['x-path'] = encodeURIComponent(path);
    const out = await TAURI.core.invoke('save_file', bytes, { headers });
    return out || null;
  }
  const url = URL.createObjectURL(new Blob([bytes]));
  const a = h('a', { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return name;
}

async function exportWav() {
  toast('Şarkı hazırlanıyor…');
  try {
    const buf = await renderSong(app.p, app.voice?.take);
    const path = await saveBytes(encodeWav(buf), 'wav', 'nyxwave.wav');
    if (path) toast('Kaydedildi: ' + path);
  } catch (err) { console.error(err); toast('Dışa aktarılamadı'); }
}
async function exportVoice() {
  const p = JSON.parse(JSON.stringify(app.p));
  for (const t of p.tracks) { t.mute = t.kind !== 'voice'; t.solo = false; t.own = null; }
  p.bars = Math.max(1, Math.ceil(app.vtrack().startBar + app.takeSteps() / 16));
  try {
    const buf = await renderSong(p, app.voice.take);
    const path = await saveBytes(encodeWav(buf), 'wav', 'nyxwave-vokal.wav');
    if (path) toast('Kaydedildi: ' + path);
  } catch (err) { console.error(err); toast('Dışa aktarılamadı'); }
}
// A .nyx project file holds everything needed to carry on exactly where you left off: the song
// (notes, chords, channels, mix, loop), the vocal take, the imported sounds it uses, and where
// you were (channel, start point). Sounds and the take are packed in as base64 under `files`.
function toB64(bytes) {
  const u = new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) {
  const s = atob(b64), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}
function usedSamples(p) {
  const ids = new Set();
  for (const t of p.tracks) {
    if (t.preset?.startsWith('smp:') && t.preset.length > 4) ids.add(t.preset.slice(4));
    for (const r of Object.values(t.rows || {})) if (r.sample) ids.add(r.sample);
  }
  for (const b of [...(p.beats || []), ...(p.other?.beats || [])]) if (b.smp) ids.add(b.smp); // sound clips on the lanes
  return [...ids];
}
// The project file you opened or last saved: "Kaydet" writes back to it, "Farklı kaydet" asks.
// Remembered across restarts, since the autosave brings that same project back.
const FILE_KEY = 'nyxwave.file';
let projectFile = null, lastSavedAt = null;
try { projectFile = projectStore().getItem(FILE_KEY); } catch { /* storage blocked */ }
function setProjectFile(path) {
  if ((path || null) !== projectFile) lastSavedAt = null;
  projectFile = path || null;
  try { if (projectFile) projectStore().setItem(FILE_KEY, projectFile); else projectStore().removeItem(FILE_KEY); } catch { /* */ }
  renderSaved();
}
// Status bar: which file Kaydet and auto-save write to (none: the next Kaydet asks where).
function renderSaved() {
  const el = $('#saved'), t = lastSavedAt && new Date(lastSavedAt);
  el.hidden = false;
  el.classList.toggle('nofile', !projectFile);
  el.lastChild.textContent = !projectFile ? 'dosyaya bağlı değil'
    : baseName(projectFile) + (t ? ` · kaydedildi ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` : '');
  el.title = projectFile
    ? `Kaydet ve otomatik kayıt bu dosyaya yazar:\n${projectFile}`
    : 'Bu proje bir dosyaya bağlı değil: otomatik kayıt dosyaya yazmaz, Kaydet nereye kaydedeceğini sorar.';
}
const baseName = (path) => path.split(/[\\/]/).pop();
app.projectName = () => (projectFile ? baseName(projectFile).replace(/\.nyx$/i, '') : null);

async function packProject() {
  const files = { ui: { active: app.ui.active, cursor: app.ui.cursor || 0 }, samples: [] };
  for (const id of usedSamples(app.p)) {
    const bytes = await getBytes(id);
    if (bytes) files.samples.push({ id, name: sampleName(id), data: toB64(bytes) });
  }
  const take = app.voice?.take;
  if (take) files.take = { rate: take.rate, wav: toB64(encodeWav(take.buf)) };
  return { bytes: new TextEncoder().encode(JSON.stringify({ ...app.p, files })), files, take };
}
// Auto-save: once a project has a file (saved or opened), changes are written back to that
// same file every couple of minutes, never while playing or recording. It never asks where:
// if the file is gone, nothing happens until you save again.
let savedSnap = null, autoBusy = false, lastAuto = Date.now();
const projSnap = () => JSON.stringify(app.p) + (app.voice?.take ? '|take' + app.voice.take.buf.length : '');
function markSaved(snap) { // snap: the state that went into the file
  savedSnap = snap;
  lastSavedAt = Date.now();
  renderSaved();
}
async function autoSaveFile(now = false) {
  if (!TAURI?.core || !projectFile || autoBusy || (!now && (settings.autoFile === false || Date.now() - lastAuto < 120000))) return;
  if (!now && (app.transport?.playing || app.rec?.on || app.voice?.recording)) return;
  const snap = projSnap();
  if (snap === savedSnap) return;
  autoBusy = true;
  try {
    const { bytes } = await packProject();
    const headers = { 'x-kind': 'nyx', 'x-name': encodeURIComponent(baseName(projectFile)), 'x-path': encodeURIComponent(projectFile), 'x-auto': '1' };
    if (await TAURI.core.invoke('save_file', bytes, { headers })) markSaved(snap);
  } catch (err) { console.error(err); } finally { autoBusy = false; lastAuto = Date.now(); }
}
savedSnap = projSnap();
renderSaved();
setInterval(autoSaveFile, 15000);
async function saveProject(as = false) {
  toast('Proje hazırlanıyor…');
  while (autoBusy) await new Promise((r) => setTimeout(r, 50)); // never two writes to the same file at once
  autoBusy = true;
  try {
    const snap = projSnap(), { bytes, files, take } = await packProject();
    const target = !as && TAURI?.core ? projectFile : null;
    const path = await saveBytes(bytes, 'nyx', projectFile ? baseName(projectFile) : 'sarki.nyx', target);
    if (!path) return;
    if (TAURI?.core) { setProjectFile(path); markSaved(snap); }
    const extra = [take && 'vokal kaydı', files.samples.length && `${files.samples.length} yüklenen ses`].filter(Boolean);
    toast(`Kaydedildi: ${baseName(path)}${extra.length ? ' (' + extra.join(', ') + ' dahil)' : ''}`);
  } catch (err) { console.error(err); toast('Kaydedilemedi'); } finally { autoBusy = false; }
}
async function openProject() {
  let text = null, path = null;
  try {
    if (TAURI?.core) {
      const res = await TAURI.core.invoke('open_project');
      if (res) [path, text] = res;
    } else {
      const inp = h('input', { type: 'file', accept: '.nyx,.json' });
      text = await new Promise((res) => { inp.onchange = () => inp.files[0]?.text().then(res); inp.click(); });
    }
    if (!text) return;
    const raw = JSON.parse(text);
    addBackup(app.p, 'Dosya açılmadan önce');
    const files = raw.files || {};
    delete raw.files; // packed audio never goes into the autosave
    let missing = 0;
    for (const s of files.samples || []) if (!(await addSample({ id: s.id, name: s.name, bytes: fromB64(s.data) }))) missing++;
    let take = null;
    if (files.take?.wav) {
      app.ensureAudio();
      try { take = { buf: await app.engine.ctx.decodeAudioData(fromB64(files.take.wav)), rate: files.take.rate || 1 }; } catch { missing++; }
    }
    app.transport?.stop();
    app.p = normalize(raw);
    freshHistory();
    if (app.voice) { app.voice.stopPlayback(); app.voice.take = take; }
    app.ui.selSet.clear();
    app.ui.beat = null; app.ui.beatSet = new Set();
    app.ui.cursor = files.ui?.cursor || 0;
    if (files.ui?.active && app.p.tracks.some((t) => t.id === files.ui.active)) app.ui.active = files.ui.active;
    autosave(app.p);
    applyAll();
    if (files.samples?.length) afterLibraryChange();
    roll.fitAll();
    if (path) { setProjectFile(path); savedSnap = projSnap(); }
    const nm = path ? baseName(path) + ' açıldı' : 'Proje açıldı';
    toast(missing ? `${nm}, ama ${missing} ses okunamadı` : `${nm}: kaldığın yerden devam et · Ctrl+S aynı dosyaya kaydeder`);
  } catch (err) { console.error(err); toast('Bu dosya açılamadı'); }
}
// Undo belongs to one project: another project starts with an empty history, so Ctrl+Z can
// never bring the previous one back (a copy of that one waits in Son oturumları kurtar).
function freshHistory() {
  app.hist = new History();
  app.histOther = new History();
  renderUndo();
}
// "Yeni" empties only the mode you're in: Melodi's loop (notes, chords, drum grid) or the
// song (notes, chords, beats). The other mode, channels, sounds and the vocal take stay.
function clearMode() {
  const p = app.p, song = p.mode === 'song';
  addBackup(p, song ? 'Şarkı boşaltılmadan önce' : 'Melodi boşaltılmadan önce');
  app.transport?.stop();
  app.beginEdit();
  for (const t of p.tracks) if (t.kind === 'synth') t.notes = [];
  p.chords = p.chords.map(() => null);
  p.loop = null;
  if (song) p.beats = [];
  else { const dr = p.tracks.find((t) => t.kind === 'drums'); if (dr) for (const row of Object.values(dr.pattern)) row.fill(0); }
  app.ui.selSet.clear();
  app.ui.beat = null; app.ui.beatSet = new Set();
  app.ui.cursor = 0;
  // Emptying a mode is starting something new: it must never be saved over the file it came
  // from (that is how a whole song got lost). The next Kaydet asks where.
  const was = projectFile && baseName(projectFile);
  setProjectFile(null);
  autosave(p);
  applyAll();
  roll.fitAll();
  const off = was ? ` · artık ${was} dosyasına yazılmıyor, Ctrl+S yeni dosya sorar` : '';
  toast((song ? 'Şarkı boşaltıldı · Melodi modundaki döngün duruyor' : 'Melodi boşaltıldı · şarkın duruyor') + off + ' · Ctrl+Z geri alır');
}
// Dosya › Yeni proje: wipe both modes, the vocal take and the mix.
function confirmNew(x, y) {
  confirmPop(x, y, 'Her şey silinsin mi?',
    'İki moddaki notalar, akorlar, davul, vokal kaydı ve ses ayarları sıfırlanır. Yüklediğin sesler kalır. Şimdiki projen Dosya › Son oturumları kurtar\'da durur (vokal kaydı hariç).',
    'Hepsini sil', newProj);
}
function newProj() {
  addBackup(app.p, 'Yeni projeden önce');
  app.transport?.stop();
  const fresh = newProject(false);
  for (const k of Object.keys(app.p)) delete app.p[k];
  Object.assign(app.p, fresh);
  freshHistory();
  if (app.voice) { app.voice.stopPlayback(); app.voice.take = null; }
  app.ui.selSet.clear();
  app.ui.beat = null; app.ui.beatSet = new Set();
  app.ui.cursor = 0;
  setProjectFile(null); // a new song: the next Kaydet asks where
  autosave(app.p);
  applyAll();
  roll.fitAll();
  toast('Boş proje. Fikirler panelinden bir kalıp seç, çizmeye başla ya da Kayıt ile çal.');
}
// Dosya › Son oturumları kurtar: pick one of the saved copies and go back to it. The state
// you leave is copied first, so this can be undone the same way.
const fmtWhen = (ms) => new Date(ms).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
async function openBackups(x, y) {
  const list = await listBackups();
  const pop = $('#popover');
  pop.removeAttribute('role');
  pop.replaceChildren(h('div', { class: 'backups' },
    h('div', { class: 'bk-head' }, 'Son oturumlar · seçtiğine geri döner (şimdiki hâlin de saklanır)'),
    list.length ? list.map((b) => h('button', {
      class: 'bk', onclick: () => confirmPop(x, y, 'Bu hâle dönülsün mü?', `${fmtWhen(b.id)} · ${b.label}: ${b.sum}. Şimdiki hâlin de bir kopya olarak saklanır, istersen ona geri dönebilirsin.`, 'Geri yükle', () => restoreBackup(b.id)),
    }, h('b', {}, `${fmtWhen(b.id)} · ${b.label}`), h('span', {}, b.sum))) : h('p', { class: 'note', style: 'padding:6px 10px' }, 'Henüz kopya yok.')));
  pop.hidden = false;
  pop.style.left = Math.max(8, Math.min(x, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.min(y + 6, innerHeight - pop.offsetHeight - 8) + 'px';
}
async function restoreBackup(id) {
  const raw = await getBackup(id);
  if (!raw) { toast('Bu kopya bulunamadı'); return; }
  app.transport?.stop();
  await addBackup(app.p, 'Geri yüklemeden önce');
  const fresh = normalize(raw);
  for (const k of Object.keys(app.p)) delete app.p[k];
  Object.assign(app.p, fresh);
  freshHistory();
  app.ui.selSet.clear();
  app.ui.beat = null; app.ui.beatSet = new Set();
  app.ui.beatSet?.clear();
  setProjectFile(null); // a copy may be of another song: never auto-save it over the open file
  autosave(app.p);
  applyAll();
  roll.fitAll();
  toast(`${fmtWhen(id)} hâline dönüldü · kaydetmek için Ctrl+S (nereye kaydedeceğini sorar)`);
}

// Her şeyi sıfırla: Nyxwave as on its very first start. Both modes, the vocal take, every
// loaded sound, channel names, sound/FX and Sahne settings, keys, pads, panel layout and all
// settings go; saved .nyx files on disk are left alone.
function confirmReset(x, y) {
  confirmPop(x, y, 'Her şey sıfırlansın mı?',
    'Nyxwave ilk açıldığı gibi olur: iki moddaki notalar, akorlar ve beat\'ler, vokal kaydı, yüklediğin bütün sesler, kanal adları, ses/efekt ve Sahne (3D) ayarları, tuş atamaları, pad\'ler, panel yerleşimi ve bütün ayarlar silinir. Kaydettiğin .nyx dosyalarına dokunulmaz. Yanlışlıkla olursa projen Dosya › Son oturumları kurtar\'da durur.',
    'Her şeyi sıfırla', factoryReset);
}
async function factoryReset() {
  await addBackup(app.p, 'Her şey sıfırlanmadan önce');
  app.transport?.stop();
  stopPreview();
  try { await clearLibrary(); } catch (err) { console.warn(err); }
  try { localStorage.clear(); } catch { /* */ }
  saveNow(newProject(false)); // open empty, not with the demo song
  Storage.prototype.setItem = () => {}; // nothing still pending may write the old state back
  location.reload();
}
$('#newbtn').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect(), song = app.p.mode === 'song', x = r.left - 160;
  openMenu(x, r.bottom, [
    [song ? 'Şarkıyı boşalt…' : 'Melodiyi boşalt…', () => confirmPop(x, r.bottom, song ? 'Şarkı silinsin mi?' : 'Melodi silinsin mi?',
      song ? 'Şarkı modundaki notalar, akorlar ve beat\'ler silinir. Melodi modundaki döngün, kanallar ve sesler kalır. Ctrl+Z geri alır.'
        : 'Melodi modundaki notalar, akorlar ve davul ızgarası silinir. Şarkın, kanallar ve sesler kalır. Ctrl+Z geri alır.',
      song ? 'Şarkıyı sil' : 'Melodiyi sil', clearMode)],
    ['Yeni proje (iki mod + ses ayarları)…', () => confirmNew(x, r.bottom)],
    IS_MAIN && ['Her şeyi sıfırla (ilk açılış gibi)…', () => confirmReset(x, r.bottom)],
  ].filter(Boolean));
};
$('#export').onclick = exportWav;

// ---------------------------------------------------------------- keyboard
const pressed = new Map();
function undoRedo(fwd) {
  // The drum grid is Melodi's beat: undo in Şarkı mode must not wind it back.
  const dr = app.p.tracks.find((t) => t.kind === 'drums'), keep = app.p.mode === 'song' ? dr?.pattern : null;
  const ok = fwd ? app.hist.fwd(app.p) : app.hist.back(app.p);
  if (!ok) return;
  if (keep) { const nd = app.p.tracks.find((t) => t.kind === 'drums'); if (nd) nd.pattern = keep; }
  app.ui.selSet.clear();
  if (!app.p.beats.some((b) => b.id === app.ui.beat)) app.ui.beat = null;
  app.ui.beatSet = new Set([...app.ui.beatSet].filter((id) => app.p.beats.some((b) => b.id === id)));
  app.engine?.applyTracks(app.p.tracks);
  app.engine?.updateGroups(app.p.tracks);
  loadSounds();
  app.transport?.invalidate();
  autosave(app.p);
  roll.dirty = true;
  renderTracks(); renderSound(); renderPanels(); renderBars(); renderUndo();
}
function deleteSel() {
  const groups = selByTrack(), sel = app.ui.selSet;
  if (groups.length) { app.beginEdit(); for (const [t] of groups) t.notes = t.notes.filter((n) => !sel.has(n)); sel.clear(); app.changed(); }
}
function selectAll() {
  const tr = app.track;
  if (tr.kind !== 'synth') return;
  app.ui.selSet.clear();
  tr.notes.forEach((n) => app.ui.selSet.add(n));
  growSelection(app.p.tracks, app.ui.selSet);
  roll.dirty = true;
}
// Selected notes grouped by channel (the lines view can select across channels).
function selByTrack() {
  const sel = app.ui.selSet;
  return app.p.tracks.filter((t) => t.kind === 'synth').map((t) => [t, t.notes.filter((n) => sel.has(n))]).filter(([, ns]) => ns.length);
}
// Put new notes into their channels, select them, and drop anything they land exactly on.
function placeNotes(groups) {
  const sel = app.ui.selSet;
  app.beginEdit();
  sel.clear();
  regroup(groups.flatMap(([, ns]) => ns));
  for (const [t, ns] of groups) {
    t.notes.push(...ns);
    ns.forEach((n) => sel.add(n));
    t.notes = dedupeNotes(t.notes, sel);
  }
  app.changed();
}
// Selected notes as a "part": start times relative to its first note.
function partOf(groups) {
  const all = groups.flatMap(([, ns]) => ns);
  const a = Math.min(...all.map((n) => n.s));
  return groups.flatMap(([t, ns]) => ns.map((n) => ({ t: t.id, s: n.s - a, l: n.l, p: n.p, v: n.v ?? 0.8, g: n.g, fx: n.fx, u: n.u })));
}
// Lay a part down where the mouse is: same rhythm and lengths, its first note on the mouse's
// step and row (moved by scale steps with "Gamda kal", so an octave down is exact and a
// third down stays in key). With the mouse elsewhere it goes to `fallback` at its own pitch.
// A part from one channel goes into the channel you're on.
function placePart(part, fallback) {
  const total = app.bars * 16, spot = roll.mouseSpot();
  const at = spot ? spot.step : fallback;
  if (at == null || at >= total) { toast('Şarkının sonuna sığmıyor'); return; }
  const first = part.reduce((f, c) => (c.s < f.s || (c.s === f.s && c.p > f.p) ? c : f));
  const { key, scale } = app.p;
  let to = (p) => p;
  if (spot && app.ui.mode !== 'free') {
    const k = scaleDeg(spot.pitch, key, scale) - scaleDeg(first.p, key, scale);
    to = (p) => shiftInScale(p, k, key, scale);
  } else if (spot) to = (p) => p + spot.pitch - first.p;
  const one = new Set(part.map((c) => c.t)).size === 1 && app.track.kind === 'synth';
  const groups = new Map();
  for (const c of part) {
    const s = at + c.s, t = one ? app.track : app.p.tracks.find((x) => x.id === c.t);
    if (s >= total || !t) continue;
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push({ s, l: Math.min(c.l, total - s), p: Math.max(12, Math.min(115, to(c.p))), v: c.v, ...(c.g && { g: c.g, fx: c.fx, u: c.u }) });
  }
  if (!groups.size) { toast('Şarkının sonuna sığmıyor'); return; }
  placeNotes([...groups]);
}
// Ctrl+D: copy the selected notes straight to the mouse (no Ctrl+C needed);
// with the mouse off the notes, right after themselves.
function duplicateSel() {
  const groups = selByTrack();
  if (!groups.length) return;
  const all = groups.flatMap(([, ns]) => ns);
  const a = Math.min(...all.map((n) => n.s)), b = Math.max(...all.map((n) => n.s + n.l));
  placePart(partOf(groups), a + Math.ceil((b - a) / 4) * 4);
}
// Ctrl+R (with notes selected) / Ctrl+B: the selection again, right after itself at the same
// pitch, rounded to whole beats; the copy becomes the selection, so each press adds the next one.
// The song grows to fit (up to MAX_BARS).
function repeatSel() {
  const groups = selByTrack();
  if (!groups.length) { toast('Önce tekrarlanacak notaları seç (Ctrl+sürükle ya da Ctrl+tık)'); return; }
  const all = groups.flatMap(([, ns]) => ns);
  const a = Math.min(...all.map((n) => n.s)), b = Math.max(...all.map((n) => n.s + n.l));
  const span = Math.ceil((b - a) / 4) * 4, need = Math.ceil((a + 2 * span) / 16);
  if (need > MAX_BARS) { toast(`Şarkı en çok ${MAX_BARS} ölçü olabilir, sığmıyor`); return; }
  placeNotes(groups.map(([t, ns]) => [t, ns.map((n) => ({ ...n, s: n.s + span }))]));
  if (need > app.bars) {
    putBars(need);
    app.transport?.invalidate();
    autosave(app.p);
    renderBars();
  }
  roll.reveal(a + span, a + 2 * span);
}
// Arrow keys move the selected notes: ←/→ one beat (Shift: 1/16, Ctrl: one chord = one bar),
// ↑/↓ one note of the scale (Serbest or Shift: a semitone, Ctrl: an octave). A held key is one
// undo step; notes left on top of another one are dropped when the key is let go, like a drag.
let nudging = false;
function nudgeSel(e) {
  const groups = selByTrack();
  if (!groups.length) return;
  const all = groups.flatMap(([, ns]) => ns), total = app.bars * 16;
  const dir = e.code === 'ArrowRight' || e.code === 'ArrowUp' ? 1 : -1;
  const edit = () => { if (!(e.repeat && nudging)) app.beginEdit(); nudging = true; };
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
    const a = Math.min(...all.map((n) => n.s)), b = Math.max(...all.map((n) => n.s + n.l));
    const ds = Math.max(-a, Math.min(total - b, dir * (e.ctrlKey ? 16 : e.shiftKey ? 1 : 4)));
    if (!ds) { if (!e.repeat) toast(dir < 0 ? 'Şarkının başında, daha sola gidemez' : 'Şarkının sonunda, daha sağa gidemez'); return; }
    edit();
    for (const n of all) n.s += ds;
    roll.reveal(a + ds, b + ds);
  } else {
    const { key, scale } = app.p, inKey = app.ui.mode !== 'free' && !e.shiftKey;
    const to = (p) => (e.ctrlKey ? p + 12 * dir : inKey ? shiftInScale(p, dir, key, scale) : p + dir);
    if (all.some((n) => to(n.p) < 12 || to(n.p) > 115)) { if (!e.repeat) toast(dir > 0 ? 'Daha yukarı çıkamaz' : 'Daha aşağı inemez'); return; }
    edit();
    for (const n of all) n.p = to(n.p);
    app.preview(Math.max(...all.map((n) => n.p)));
  }
  app.changed();
}
// Ctrl+C / Ctrl+V: Ctrl+V lays the copied part down where the mouse is (else at the start point).
let clip = null;
function copySel() {
  const groups = selByTrack();
  if (!groups.length) { toast('Önce nota seç (Ctrl+sürükle ya da Ctrl+tık)'); return; }
  clip = partOf(groups);
  lastCopy = 'notes';
  toast(`${clip.length} nota kopyalandı · Ctrl+V: farenin olduğu yere yapıştır (ilk nota farenin satırına gelir)`);
}
function pasteClip() {
  if (!clip) { toast('Önce notaları seç ve Ctrl+C ile kopyala'); return; }
  placePart(clip, roll.cursor);
}
function runAction(a) {
  if (a === 'octUp') setOct(1);
  else if (a === 'octDown') setOct(-1);
  else if (a === 'play') togglePlay();
  else if (a === 'capture') toggleRecord();
  else if (a === 'undo') undoRedo(false);
  else if (a.startsWith('track')) { const t = app.p.tracks[+a.slice(5) - 1]; if (t) selectTrack(t.id); }
}
function onKeyDown(e) {
  if (settingsDlg.open && settingsDlg.onKey(e)) { e.preventDefault(); return; }
  if (e.target.matches?.('input, select, textarea') && e.target.type !== 'checkbox') {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  // notes selected: the arrows move them (else they keep their own job, e.g. ↑/↓ octave)
  if (e.code.startsWith('Arrow') && app.ui.selSet.size && !e.defaultPrevented && !e.altKey && !e.metaKey) { e.preventDefault(); nudgeSel(e); return; }
  if (e.ctrlKey || e.metaKey) {
    // clips selected on the lanes (and no notes): C / V / D work on the clips
    const song = app.p.mode === 'song', clips = song && !app.ui.selSet.size && app.ui.beatSet.size > 0;
    const pasteB = song && beatClip && (lastCopy === 'beats' || !clip || roll.laneSpot());
    const map = { KeyZ: () => undoRedo(e.shiftKey), KeyY: () => undoRedo(true), KeyS: () => saveProject(e.shiftKey), KeyO: openProject, KeyE: exportWav, KeyA: selectAll,
      KeyD: clips ? () => duplicateBeats() : duplicateSel, KeyC: clips ? () => copyBeats() : copySel, KeyV: pasteB ? () => pasteBeats() : pasteClip,
      KeyR: () => (app.ui.selSet.size ? repeatSel() : toggleRecord()), KeyB: repeatSel, KeyG: () => (e.shiftKey ? ungroupSel() : groupSel()), KeyU: ungroupSel }; // Ctrl+R: repeat a selection, else record
    if (map[e.code]) { e.preventDefault(); if (!e.repeat) map[e.code](); }
    else if (['KeyP', 'KeyF'].includes(e.code)) e.preventDefault();
    return;
  }
  if (e.code === 'F5' || e.code === 'F3' || e.code === 'F7') { e.preventDefault(); return; }
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) togglePlay(); return; }
  if (e.key === 'Escape') { closePop(); app.ui.selSet.clear(); if (app.ui.beatSet.size) selectBeat(null); roll.dirty = true; return; }
  if ((e.code === 'Delete' || e.code === 'Backspace') && app.ui.selSet.size) {
    deleteSel();
    return;
  }
  if (e.code === 'Delete' && app.p.mode === 'song' && app.ui.beatSet.size) { // the selected clip(s)
    const list = selectedBeats();
    if (list.length) removeBeats(list);
    return;
  }
  const b = settings.keys[e.code];
  if (!b) return;
  e.preventDefault();
  if (e.repeat || pressed.has(e.code)) return;
  if (b.t === 'note') {
    const m = app.live.codeToMidi(e.code);
    pressed.set(e.code, m);
    app.live.on(m, 'k' + e.code);
  } else if (b.t === 'drum') {
    pressed.set(e.code, null);
    app.live.drum(b.r);
  } else if (b.t === 'pad') {
    pressed.set(e.code, null);
    hitPad(b.i);
  } else if (b.t === 'smp') {
    pressed.set(e.code, null);
    app.ensureAudio();
    app.engine.playSample(app.p.tracks.find((t) => t.id === 'smp'), b.id, app.engine.ctx.currentTime);
  } else {
    pressed.set(e.code, null);
    runAction(b.a);
  }
}
function onKeyUp(e) {
  if (e.code === 'Space') e.preventDefault();
  if (nudging && e.code.startsWith('Arrow')) { nudging = false; roll.dedupe(); }
  if (!pressed.has(e.code)) return;
  const m = pressed.get(e.code);
  pressed.delete(e.code);
  if (m != null) app.live.off(m, 'k' + e.code);
}
function releaseKeys() {
  for (const [code, m] of pressed) if (m != null) app.live.off(m, 'k' + code);
  pressed.clear();
}
window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', releaseKeys);

// ---------------------------------------------------------------- frame loop
let meterVal = 0;
const meter = $('#meter').getContext('2d');
function drawMeter() {
  const e = app.engine;
  const active = e && (app.transport.playing || app.live.held.size || app.voice?.monitorOn || app.voice?.playing.size);
  if (!active && meterVal < 0.002) return;
  const lv = active ? e.level() : 0;
  meterVal = Math.max(lv, meterVal * 0.9);
  const w = 120, hh = 16;
  meter.clearRect(0, 0, w, hh);
  const grd = meter.createLinearGradient(0, 0, w, 0);
  grd.addColorStop(0, '#3fe0e8'); grd.addColorStop(0.7, '#ff4fb0'); grd.addColorStop(1, '#ff4d5e');
  meter.fillStyle = grd;
  meter.fillRect(0, 0, Math.min(1, meterVal) * w, hh);
}

// Put the audio engine to sleep when nothing has sounded for a while (near-zero idle CPU).
app.lastBusy = performance.now();
function idleSleep() {
  const e = app.engine;
  if (!e || e.ctx.state !== 'running') return;
  const busy = app.transport.playing || app.live.held.size || app.voice.monitorOn || app.voice.recording || app.voice.playing.size;
  const now = performance.now();
  if (busy) app.lastBusy = now;
  else if (now - app.lastBusy > 20000) e.ctx.suspend();
}

function frame() {
  idleSleep();
  const pos = app.transport?.position() ?? null;
  roll.setPos(pos);
  if (roll.dirty) {
    const gs = selectedGroups(), one = gs.ids.length === 1, b = $('#groupbtn');
    if (gs.key !== shownGroup) renderSound(); // the selected group's effects sit on top of the panel
    b.textContent = one ? 'Grubu çöz' : 'Grupla';
    b.hidden = app.ui.selSet.size < 2 || !!roll.drag;
  }
  roll.draw();
  updatePiano(pos);
  updateBig(pos);
  updateDrumNow(pos);
  drawMeter();
  if (app.voice?.recording && pos != null && Math.floor(pos) % 8 === 0) drawWave();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- boot
applyAll();
roll.fitAll();
requestAnimationFrame(frame);
loadLibrary().then(() => { if (library.size) { afterLibraryChange(); buildPiano(); } });
// First gesture anywhere unlocks audio (autoplay policy).
window.addEventListener('pointerdown', () => app.ensureAudio(), { once: true, capture: true });
