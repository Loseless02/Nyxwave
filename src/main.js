import { load, newProject, normalize, autosave, History } from './state.js';
import { Engine, ECHO_TIMES } from './audio/engine.js';
import { Transport, stepDur } from './audio/transport.js';
import { Voice, CHARACTERS } from './audio/voice.js';
import { renderSong, encodeWav } from './audio/render.js';
import { PRESETS, PRESET_CATS, KITS } from './audio/presets.js';
import { DRUM_ROWS } from './audio/drums.js';
import { KEY_NAMES, SCALES, prefersFlat, detectChord, resolveChord, chordLabel, roman, diatonic, inScale, mod12, midiName } from './music/theory.js';
import { PROGRESSIONS, STYLES, applyProgression, autoFill, melodyIdea, randomProgression, setDrumStyle } from './music/generate.js';
import { Roll } from './ui/roll.js';
import { Live } from './ui/live.js';
import { knob } from './ui/knob.js';
import { Layout } from './ui/layout.js';
import { Settings } from './ui/settings.js';
import { sceneView, ROOM_PRESET } from './ui/scene.js';
import { loadSettings, saveSettings } from './ui/keymap.js';
import { library, loadLibrary, importFiles, removeSample, sampleName, ACCEPT } from './audio/samples.js';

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
  stop: '<svg viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="10" rx="1.5"/></svg>',
};

// ---------------------------------------------------------------- app state
const settings = loadSettings();
const app = {
  p: load(),
  settings,
  ui: { active: 'lead', mode: 'scale', octave: 4, drawLen: 2, selSet: new Set(), style: 'drive', withSong: true, drumRow: 'kick', fxOpen: false },
  rec: { on: false, a: 0, b: 32 },
  hist: new History(),
  engine: null,
  transport: null,
  voice: null,
  get track() { return this.p.tracks.find((t) => t.id === this.ui.active) || this.p.tracks[0]; },
  get flat() { return prefersFlat(this.p.key, this.p.scale); },
  vtrack() { return this.p.tracks.find((t) => t.kind === 'voice'); },
  midiName: (m) => midiName(m, prefersFlat(app.p.key, app.p.scale)),
};
window.nyx = app; // handy for debugging in devtools

app.ensureAudio = () => {
  if (!app.engine) {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    app.engine = new Engine(ctx);
    app.engine.setMaster(app.p.master, app.p.bpm);
    app.engine.setSpatial(app.p.master.spatial || 'stereo', app.p.tracks);
    app.voice = new Voice(app.engine, () => app.vtrack());
    app.transport = new Transport(app.engine, () => app.p, {
      onStart: (from, t) => { app.lastStart = t; app.voice.schedule(t, from, stepDur(app.p, app.engine.slow)); },
      onLoop: (t, step) => {
        app.voice.schedule(t, step, stepDur(app.p, app.engine.slow));
        if (app.rec.on) app.beginEdit(); // every loop pass is one undo step
      },
      onStep: (step, t) => {
        if (app.rec.on && settings.rec.metro && step % 4 === 0) app.engine.click(t, step % 16 === 0);
      },
      onStop: () => { app.voice.stopPlayback(); if (app.rec.on) { app.rec.on = false; renderRec(); } },
    });
    app.live.connectMidi();
  }
  app.lastBusy = performance.now();
  if (app.engine.ctx.state !== 'running') app.engine.ctx.resume();
  return true;
};

app.beginEdit = () => app.hist.push(app.p);
app.changed = () => {
  app.transport?.invalidate();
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
app.toolsChanged = () => seg($('#len'), app.ui.drawLen, (v) => { app.ui.drawLen = +v; app.toolsChanged(); });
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
});
app.refreshKeys = () => buildPiano();

// ---------------------------------------------------------------- helpers
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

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
  app.transport?.invalidate();
  roll.dirty = true;
  renderHeader(); renderTracks(); renderSound(); renderMaster(); renderTools(); renderPanels(); buildPiano();
}
function renderPanels() { renderIdeas(); renderPads(); renderDrums(); renderSounds(); renderScene(); renderMic(); }

function stopRecIfAny() { if (app.voice?.recording) finishRec(); }

// ---------------------------------------------------------------- header
function renderPlay() {
  const on = app.transport?.playing;
  $('#play').innerHTML = on ? ICON.stop : ICON.play;
  $('#play').setAttribute('aria-label', on ? 'Durdur (Boşluk)' : 'Çal (Boşluk)');
  $('#play').classList.toggle('on', !!on);
}
function togglePlay() {
  app.ensureAudio();
  if (app.voice.recording) { finishRec(); return; }
  if (app.transport.playing) app.transport.stop();
  else app.transport.play(0);
  renderPlay();
  roll.dirty = true;
}

function renderHeader() {
  const p = app.p;
  $('#bpm').value = p.bpm;
  $('#key').replaceChildren(...KEY_NAMES.map((n, i) => h('option', { value: i, selected: i === p.key }, n)));
  $('#scale').replaceChildren(...Object.entries(SCALES).map(([id, s]) => h('option', { value: id, selected: id === p.scale }, s.name)));
  $('#bars').value = String(p.bars);
  renderRec();
  renderPlay();
}

$('#play').onclick = togglePlay;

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
  const o = settings.rec, total = app.p.bars * 16;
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
        Array.from({ length: app.p.bars }, (_, i) => h('option', { value: i, selected: i === (o.start || 0) }, `${i + 1}. ölçü`)))),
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
$('#bars').onchange = (e) => {
  const nb = +e.target.value, p = app.p, ob = p.bars;
  if (nb === ob) return;
  app.beginEdit();
  const total = nb * 16, oldTotal = ob * 16;
  for (const t of p.tracks) {
    if (t.kind !== 'synth') continue;
    if (nb > ob) {
      const copy = [];
      for (let k = 1; k * oldTotal < total; k++) for (const n of t.notes) if (n.s + k * oldTotal < total) copy.push({ ...n, s: n.s + k * oldTotal });
      t.notes.push(...copy);
    } else {
      t.notes = t.notes.filter((n) => n.s < total);
      for (const n of t.notes) n.l = Math.min(n.l, total - n.s);
    }
  }
  p.chords = Array.from({ length: nb }, (_, i) => p.chords[i % ob] ?? null);
  p.bars = nb;
  const vt = app.vtrack();
  vt.startBar = Math.min(vt.startBar, nb - 1);
  app.changed();
  renderMic();
};

$('#filebtn').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  openMenu(r.left, r.bottom, [
    ['Yeni proje…', () => confirmNew(r.left, r.bottom)], ['Aç…', openProject], ['Kaydet…', saveProject],
  ]);
};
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
$('#win').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b || !win) return;
  if (b.dataset.w === 'min') win.minimize();
  else if (b.dataset.w === 'max') win.toggleMaximize();
  else win.close();
};

// ---------------------------------------------------------------- tracks
function trackSub(t) {
  if (t.kind === 'synth') {
    const src = t.preset?.startsWith('smp:') ? (t.preset.length > 4 ? sampleName(t.preset.slice(4)) : 'ses seçilmedi') : PRESETS[t.preset]?.name ?? '';
    return `${src} · ${t.notes.length} nota`;
  }
  if (t.kind === 'drums') return `${KITS[t.kit]?.name ?? ''} seti`;
  return app.voice?.take ? `Kayıt · ${app.voice.take.buf.duration.toFixed(1)} sn` : 'Kayıt yok';
}
function selectTrack(id) {
  if (app.ui.active === id) return;
  app.ui.active = id;
  app.ui.selSet.clear();
  if (app.track.kind === 'synth') roll.centerOn(app.track);
  if (app.rec.on) toast(`Şimdi ${app.track.name} kaydediliyor`);
  renderTracks(); renderSound(); buildPiano(); renderTools(); scene?.render(); renderSceneControls();
  roll.dirty = true;
}
app.selectTrack = selectTrack;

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
    return h('div', {
      class: 'trk' + (muted ? ' muted' : ''), role: 'option', tabindex: 0, 'aria-selected': String(t.id === app.ui.active),
      style: `--c:${t.color}`, onclick: () => selectTrack(t.id),
      onkeydown: (e) => { if (e.key === 'Enter') selectTrack(t.id); },
    },
    h('span', { class: 'bar' }),
    h('div', { class: 'info' }, h('div', { class: 'nm' }, t.name, h('span', { class: 'key' }, String(i + 1))), h('div', { class: 'sub' }, trackSub(t))),
    h('div', { class: 'ms' },
      h('button', { class: 'm', 'aria-pressed': String(t.mute), title: 'Sustur', 'aria-label': `${t.name} sustur`, onclick: flip('mute') }, 'M'),
      h('button', { class: 's', 'aria-pressed': String(t.solo), title: 'Sadece bunu çal', 'aria-label': `${t.name} solo`, onclick: flip('solo') }, 'S')));
  })));
}

// "Ses & Efekt": every channel gets the same, progressively disclosed set of controls.
function renderSound() {
  const t = app.track;
  layout.setTitle('sound', 'Ses & Efekt · ' + t.name);
  const set = (prop) => (v) => { t[prop] = v; app.applyMix(); };
  const k = (label, prop, def, extra = {}) => knob({ label, value: t[prop] ?? def, def, color: t.color, onInput: set(prop), ...extra }).el;
  const kids = [];
  if (t.kind === 'synth') {
    const isSmp = t.preset?.startsWith('smp:');
    const mine = [...library.values()];
    kids.push(h('select', { class: 'wide', 'aria-label': 'Ses seçimi', onchange: (e) => { t.preset = e.target.value; autosave(app.p); renderTracks(); renderSound(); app.preview(t.preset.startsWith('smp:') ? t.root ?? 60 : 60 + mod12(app.p.key)); } },
      isSmp && t.preset === 'smp:' ? h('option', { value: 'smp:', selected: true }, '— yüklenen bir ses seç —') : null,
      h('optgroup', { label: 'Yüklediğin sesler' }, mine.length
        ? mine.map((s) => h('option', { value: 'smp:' + s.id, selected: t.preset === 'smp:' + s.id }, s.name))
        : h('option', { disabled: true, value: '' }, 'Sesler panelinden yükle')),
      PRESET_CATS.map((c) => h('optgroup', { label: c },
        Object.entries(PRESETS).filter(([, pr]) => pr.cat === c).map(([id, pr]) => h('option', { value: id, selected: id === t.preset }, pr.name))))));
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
  kids.push(h('div', { class: 'knobs' },
    k('Ses', 'vol', 0.75), k('Ton', 'tone', 0.8, { title: 'Karanlık ↔ parlak' }),
    k('Uzay', 'space', 0.3, { title: 'Reverb miktarı' }), k('Yankı', 'echo', 0.2, { title: 'Echo miktarı' })));

  const fx = h('details', { class: 'fx', open: app.ui.fxOpen, ontoggle: (e) => { app.ui.fxOpen = e.target.open; } },
    h('summary', {}, 'Efektler ve ince ayar'),
    h('div', { class: 'knobs' },
      k('Rezonans', 'res', 0, { title: 'Filtre tınısı, Ton ile birlikte dene' }),
      k('Sürüş', 'drive', 0, { title: 'Distorsiyon / sıcak bozulma' }),
      k('Lo-fi', 'lofi', 0, { title: 'Bit azaltma, eski konsol sesi' }),
      k('Koro', 'chorus', 0, { title: 'Chorus: geniş, dalgalı ses' })),
    h('div', { class: 'frow' }, h('span', {}, 'Uzay tipi'),
      segOf([['room', 'Oda'], ['hall', 'Salon']], t.spaceType, (v) => { t.spaceType = v; app.applyMix(); renderSound(); }, 'Reverb tipi')),
    h('div', { class: 'frow' }, h('span', {}, 'Yankı aralığı'),
      segOf(Object.keys(ECHO_TIMES).map((x) => [x, x]), t.echoTime, (v) => { t.echoTime = v; app.applyMix(); renderSound(); }, 'Yankı aralığı')),
    h('div', { class: 'knobs' },
      k('Tekrar', 'echoFb', 0.35, { title: 'Yankının kaç kez tekrarlayacağı' }),
      t.kind === 'synth' ? k('Atak', 'atk', 0.5, { title: 'Sesin ne kadar yavaş açılacağı (orta = sesin kendi ayarı)' }) : null,
      t.kind === 'synth' ? k('Bırakma', 'rel', 0.5, { title: 'Tuşu bırakınca sesin ne kadar süreceği' }) : null));
  kids.push(fx);

  if (t.kind === 'synth') {
    const row = h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => { if (!t.notes.length) return; app.beginEdit(); t.notes = []; app.changed(); toast(`${t.name} temizlendi (Ctrl+Z ile geri al)`); } }, 'Notaları temizle'));
    if (t.id === 'lead') row.prepend(h('button', { class: 'btn accent', onclick: () => doMelody() }, 'Melodi fikri'));
    kids.push(row);
  }
  B.sound.replaceChildren(...kids);
}

function renderMaster() {
  const m = app.p.master;
  const set = (prop) => (v) => { m[prop] = v; app.engine?.setMaster(m, app.p.bpm); autosave(app.p); if (prop === 'slow') roll.dirty = true; };
  B.master.replaceChildren(h('div', { class: 'knobs' },
    knob({ label: 'Ses', value: m.vol, def: 0.8, onInput: set('vol') }).el,
    knob({ label: 'Pump', value: m.pump, def: 0.35, title: 'Kick vurdukça diğer sesler nefes alır', onInput: set('pump') }).el,
    knob({ label: 'Sıcaklık', value: m.warmth, def: 0.3, title: 'Kaset doygunluğu', onInput: set('warmth') }).el,
    knob({ label: 'Hız', value: m.slow, min: 0.7, max: 1, def: 1, color: '#3fe0e8', fmt: (v) => Math.round(v * 100) + '%', title: 'Slowed + reverb: tempo ve perde birlikte düşer', onInput: set('slow') }).el));
}

// ---------------------------------------------------------------- roll tools / view
function renderTools() {
  seg($('#mode'), app.ui.mode, (v) => { app.ui.mode = v; renderTools(); buildPiano(); });
  seg($('#len'), app.ui.drawLen, (v) => { app.ui.drawLen = +v; renderTools(); });
  $('#oct').textContent = 'Oktav ' + app.ui.octave;
  applyView();
}
function applyView() {
  seg($('#view'), settings.view || 'auto', (v) => { settings.view = v; saveUi(); applyView(); });
  $('#follow').setAttribute('aria-pressed', String(settings.follow));
  roll.dirty = true;
}
const flipSetting = (k) => () => { settings[k] = !settings[k]; saveUi(); applyView(); };
$('#follow').onclick = flipSetting('follow');
$('#fit').onclick = () => roll.fitAll();
const setOct = (d) => { app.ui.octave = Math.max(1, Math.min(6, app.ui.octave + d)); renderTools(); buildPiano(); };
$('#octdn').onclick = () => setOct(-1);
$('#octup').onclick = () => setOct(1);

// ---------------------------------------------------------------- piano
const LO = 24, HI = 96;
let pianoKeys = new Map(), pianoDirty = true, litPrev = new Map();
const keyLabel = (code) => (layoutMap?.get(code) || code.replace(/^Key|^Digit|^Numpad/, '').replace('Semicolon', 'Ş').replace('Quote', 'İ').replace('Comma', 'Ö').replace('Period', 'Ç').replace('Slash', '.').replace('BracketRight', 'Ü').replace('BracketLeft', 'Ğ')).toLocaleUpperCase('tr');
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
  box.addEventListener('pointerdown', (e) => {
    const m = keyAt(e);
    if (m == null) return;
    box.setPointerCapture(e.pointerId);
    cur = m;
    app.live.on(m, 'p');
  });
  box.addEventListener('pointermove', (e) => {
    if (cur == null) return;
    const m = keyAt(e);
    if (m != null && m !== cur) { app.live.off(cur, 'p'); cur = m; app.live.on(m, 'p'); }
  });
  const end = () => { if (cur != null) app.live.off(cur, 'p'); cur = null; };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
}

function soundingAt(pos) {
  const out = [];
  if (pos == null) return out;
  for (const t of app.p.tracks) {
    if (t.kind !== 'synth' || t.mute) continue;
    for (const n of t.notes) if (n.s <= pos && pos < n.s + n.l) out.push({ p: n.p, c: t.color });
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
  if (live.length) {
    txt = detectChord(live, app.flat) || '';
  } else if (pos != null) {
    const bar = Math.floor(pos / 16), c = app.p.chords[bar], ch = resolveChord(app.p, c);
    if (ch) { txt = chordLabel(ch, app.flat); sub = roman(c.deg, ch.ints); }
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
    return h('button', { class: cur?.deg === deg ? 'cur' : '', onclick: () => pick({ deg }), onmouseenter: () => playChord({ deg }, 0.35) },
      h('b', {}, chordLabel(ch, app.flat)), h('span', {}, roman(deg, ch.ints)));
  });
  const refill = h('label', { class: 'check', style: 'padding:6px 10px' },
    h('input', { type: 'checkbox', checked: app.ui.refill !== false, onchange: (e) => { app.ui.refill = e.target.checked; } }),
    'Pad, bas, arp bu akora uysun');
  const seventh = h('label', { class: 'check', style: 'padding:6px 10px' },
    h('input', { type: 'checkbox', checked: p.seventh, onchange: (e) => { p.seventh = e.target.checked; autosave(p); roll.dirty = true; openChordPicker(bar, x, y); } }),
    "7'li akorlar (daha zengin)");
  pop.removeAttribute('role');
  pop.replaceChildren(h('div', { style: 'padding:4px 10px 6px;color:var(--muted);font-size:11px' }, `${bar + 1}. ölçü akoru`), ...items,
    h('button', { onclick: () => pick(null) }, h('span', {}, 'Akoru kaldır')), h('hr'), refill, seventh);
  pop.hidden = false;
  const r = pop.getBoundingClientRect();
  pop.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  pop.style.top = Math.min(y + 8, innerHeight - r.height - 8) + 'px';
  items[cur?.deg ?? 0]?.focus();
}
app.openChordPicker = openChordPicker;
function closePop() { $('#popover').hidden = true; }
document.addEventListener('pointerdown', (e) => {
  if (!$('#popover').hidden && !e.target.closest('#popover, #filebtn, #recopt, #newbtn') && e.target.id !== 'roll') closePop();
});

let chordVoices = [];
function playChord(c, dur = 0.9) {
  app.ensureAudio();
  const ch = resolveChord(app.p, c);
  if (!ch) return;
  for (const v of chordVoices) v.kill();
  const pad = app.p.tracks.find((t) => t.id === 'pad'), now = app.engine.ctx.currentTime;
  chordVoices = ch.ints.map((i) => app.engine.playNote(pad, 57 + mod12(ch.root - 9) + i, now, dur, 0.7));
}

// ---------------------------------------------------------------- drums
let drumCells = [], drumNames = {}, paint = null;
function renderDrums() {
  const dr = app.p.tracks.find((t) => t.kind === 'drums');
  const top = h('div', { class: 'drumbar' },
    ...STYLES.map((s) => h('button', { class: 'btn sm', title: `${s.name} davul düzeni`, onclick: () => { app.beginEdit(); setDrumStyle(dr, s.id); app.changed(); renderDrums(); } }, s.name)),
    h('button', { class: 'btn sm', onclick: () => { app.beginEdit(); for (const k in dr.pattern) dr.pattern[k].fill(0); app.changed(); renderDrums(); } }, 'Temizle'),
    h('span', { class: 'grow' }),
    knob({ label: 'Swing', value: app.p.swing, def: 0, color: '#a98bff', title: 'Swing: sekizlikleri sallandırır', onInput: (v) => { app.p.swing = v; autosave(app.p); } }).el);
  const grid = h('div', { class: 'drumgrid', role: 'grid', 'aria-label': 'Davul adımları' });
  drumCells = Array.from({ length: 16 }, () => []);
  drumNames = {};
  for (const row of DRUM_ROWS) {
    const name = h('button', {
      class: 'rn' + (app.ui.drumRow === row.id ? ' sel' : ''), title: 'Seç ve dinle',
      onclick: () => { app.ui.drumRow = row.id; app.ensureAudio(); app.engine.drum(dr, row.id, app.engine.ctx.currentTime, 0.9); renderDrums(); },
    }, row.name);
    drumNames[row.id] = name;
    grid.append(name);
    for (let s = 0; s < 16; s++) {
      const v = dr.pattern[row.id][s];
      const cell = h('button', { class: `st${s % 4 === 0 ? ' q' : ''}${v ? ' v' + v : ''}`, 'aria-label': `${row.name} ${s + 1}. adım`, 'aria-pressed': String(!!v) });
      const apply = (val) => {
        dr.pattern[row.id][s] = val;
        cell.className = `st${s % 4 === 0 ? ' q' : ''}${val ? ' v' + val : ''}`;
        cell.setAttribute('aria-pressed', String(!!val));
      };
      cell.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        app.beginEdit();
        const cur = dr.pattern[row.id][s];
        const val = e.shiftKey || e.button === 2 ? (cur === 2 ? 0 : 2) : cur ? 0 : 1;
        paint = { row: row.id, val };
        apply(val);
        if (val) { app.ensureAudio(); app.engine.drum(dr, row.id, app.engine.ctx.currentTime, val === 2 ? 1 : 0.72); }
        autosave(app.p);
      });
      cell.addEventListener('pointerenter', () => { if (paint && paint.row === row.id) { apply(paint.val); autosave(app.p); } });
      cell.addEventListener('contextmenu', (e) => e.preventDefault());
      cell.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); app.beginEdit(); apply(dr.pattern[row.id][s] ? 0 : 1); autosave(app.p); } });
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
  B.drums.replaceChildren(top, grid, tweak);
  drumNow = -1;
}
window.addEventListener('pointerup', () => { paint = null; });
app.drumFlash = (row) => {
  const el = drumNames[row];
  if (!el) return;
  el.classList.add('hit');
  setTimeout(() => el.classList.remove('hit'), 140);
};
let drumNow = -1;
function updateDrumNow(pos) {
  const s = pos == null ? -1 : Math.floor(pos) % 16;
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
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); openPadMenu(i, e.clientX, e.clientY); });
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
function openPadMenu(i, x, y) {
  const pop = $('#popover');
  const set = (v) => { settings.pads[i] = v; saveUi(); closePop(); renderPads(); };
  pop.setAttribute('role', 'menu');
  pop.replaceChildren(
    h('div', { style: 'padding:4px 10px 6px;color:var(--muted);font-size:11px' }, `Pad ${i}`),
    ...DRUM_ROWS.map((r) => h('button', { role: 'menuitem', onclick: () => set({ t: 'drum', r: r.id }) }, h('span', {}, 'Davul'), h('b', { style: 'font:500 13px var(--font)' }, r.name))),
    library.size ? h('hr') : null,
    ...[...library.values()].map((s) => h('button', { role: 'menuitem', onclick: () => set({ t: 'smp', id: s.id }) }, h('span', {}, 'Ses'), h('b', { style: 'font:500 13px var(--font)' }, s.name))),
    h('hr'),
    h('button', { role: 'menuitem', onclick: () => { closePop(); pickAudioFiles(); } }, h('span', {}, 'Yeni ses yükle…')),
    h('button', { role: 'menuitem', onclick: () => set(null) }, h('span', {}, 'Pedi boşalt')));
  pop.hidden = false;
  const r = pop.getBoundingClientRect();
  pop.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  pop.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}

// ---------------------------------------------------------------- sounds (user library)
let previewVoice = null;
function previewSample(id) {
  app.ensureAudio();
  previewVoice?.kill();
  previewVoice = app.engine.playSample(null, id, app.engine.ctx.currentTime);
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
  if (r.added.length) { layout.open('sounds'); afterLibraryChange(); }
}
function afterLibraryChange() { renderSounds(); renderSound(); renderDrums(); renderPads(); renderTracks(); }
function pickAudioFiles() {
  const inp = h('input', { type: 'file', accept: ACCEPT, multiple: true });
  inp.onchange = () => importAudio(inp.files);
  inp.click();
}
async function deleteSample(id) {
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
      return h('div', { class: 'smp' },
        h('button', { class: 'ib', title: 'Dinle', 'aria-label': `${s.name} dinle`, onclick: () => previewSample(s.id) }, h('span', { class: 'tri' })),
        h('div', { class: 'smpname', title: s.name }, s.name, h('small', {}, s.buf.duration.toFixed(s.buf.duration < 10 ? 2 : 1) + ' sn')),
        use, del);
    }))
    : h('p', { class: 'note' }, 'Henüz ses yok. WAV, MP3, OGG, FLAC… her şey olur: sample, vokal parçası, efekt, kayıt. Yükledikten sonra Sample kanalında klavyeyle çalabilir, bir davul sesinin yerine koyabilir ya da bir tuşa atayabilirsin.');
  B.sounds.replaceChildren(
    h('div', { class: 'row', style: 'margin-top:4px' },
      h('button', { class: 'btn accent', onclick: pickAudioFiles }, 'Ses yükle…'),
      h('span', { class: 'note', style: 'margin:0;flex:1' }, 'ya da dosyaları pencereye sürükle')),
    list);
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
  toast(`${name}: akorlar, pad, bas, arp ve davul hazır`);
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
      h('button', { class: 'btn sm', onclick: () => { for (const t of app.p.tracks) { const r = ROOM_PRESET[t.id]; t.pos = { x: r.x, y: r.y, z: r.z }; t.mirror = !!r.mirror; } app.applyMix(); scene.render(); renderSceneControls(); } }, 'Oda düzeni'),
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
    Array.from({ length: app.p.bars }, (_, i) => h('option', { value: i, selected: i === vt.startBar }, `${i + 1}. ölçüden`)));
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
async function saveBytes(bytes, kind, name) {
  if (TAURI?.core) {
    const path = await TAURI.core.invoke('save_file', bytes, { headers: { 'x-kind': kind, 'x-name': name } });
    return path || null;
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
  for (const t of p.tracks) { t.mute = t.kind !== 'voice'; t.solo = false; }
  p.bars = Math.max(1, Math.ceil(app.vtrack().startBar + app.takeSteps() / 16));
  try {
    const buf = await renderSong(p, app.voice.take);
    const path = await saveBytes(encodeWav(buf), 'wav', 'nyxwave-vokal.wav');
    if (path) toast('Kaydedildi: ' + path);
  } catch (err) { console.error(err); toast('Dışa aktarılamadı'); }
}
async function saveProject() {
  const bytes = new TextEncoder().encode(JSON.stringify(app.p, null, 1));
  try {
    const path = await saveBytes(bytes, 'nyx', 'sarki.nyx');
    if (path) toast('Proje kaydedildi');
  } catch (err) { console.error(err); toast('Kaydedilemedi'); }
}
async function openProject() {
  let text = null;
  try {
    if (TAURI?.core) text = await TAURI.core.invoke('open_project');
    else {
      const inp = h('input', { type: 'file', accept: '.nyx,.json' });
      text = await new Promise((res) => { inp.onchange = () => inp.files[0]?.text().then(res); inp.click(); });
    }
    if (!text) return;
    app.beginEdit();
    app.transport?.stop();
    app.p = normalize(JSON.parse(text));
    app.ui.selSet.clear();
    autosave(app.p);
    applyAll();
    toast('Proje açıldı');
  } catch (err) { console.error(err); toast('Bu dosya açılamadı'); }
}
// "Yeni": wipe everything (notes, chords, drums, vocal take, mix) after a confirm.
function confirmNew(x, y) {
  const pop = $('#popover');
  pop.removeAttribute('role');
  pop.replaceChildren(h('div', { class: 'confirm' },
    h('b', {}, 'Her şey silinsin mi?'),
    h('p', {}, 'Notalar, akorlar, davul, vokal kaydı ve ses ayarları sıfırlanır. Yüklediğin sesler kalır. Notaları Ctrl+Z ile geri alabilirsin (vokal kaydı hariç).'),
    h('div', { class: 'row' },
      h('button', { class: 'btn danger', onclick: () => { closePop(); newProj(); } }, 'Hepsini sil'),
      h('button', { class: 'btn', onclick: closePop }, 'Vazgeç'))));
  pop.hidden = false;
  pop.style.left = Math.min(x, innerWidth - pop.offsetWidth - 8) + 'px';
  pop.style.top = y + 6 + 'px';
  pop.querySelector('.btn').focus();
}
function newProj() {
  app.transport?.stop();
  app.beginEdit();
  const fresh = newProject(false);
  for (const k of Object.keys(app.p)) delete app.p[k];
  Object.assign(app.p, fresh);
  if (app.voice) { app.voice.stopPlayback(); app.voice.take = null; }
  app.ui.selSet.clear();
  autosave(app.p);
  applyAll();
  roll.fitAll();
  toast('Boş proje. Fikirler panelinden bir kalıp seç, çizmeye başla ya da Kayıt ile çal.');
}
$('#newbtn').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); confirmNew(r.left, r.bottom); };
$('#export').onclick = exportWav;

// ---------------------------------------------------------------- keyboard
const pressed = new Map();
function undoRedo(fwd) {
  const ok = fwd ? app.hist.fwd(app.p) : app.hist.back(app.p);
  if (!ok) return;
  app.ui.selSet.clear();
  app.engine?.applyTracks(app.p.tracks);
  app.transport?.invalidate();
  autosave(app.p);
  roll.dirty = true;
  renderTracks(); renderSound(); renderPanels(); $('#bars').value = String(app.p.bars);
}
function selectAll() {
  const tr = app.track;
  if (tr.kind !== 'synth') return;
  app.ui.selSet.clear();
  tr.notes.forEach((n) => app.ui.selSet.add(n));
  roll.dirty = true;
}
// Ctrl+D: copy the selected notes right after themselves.
function duplicateSel() {
  const tr = app.track, sel = [...app.ui.selSet].filter((n) => tr.notes?.includes(n));
  if (!sel.length) return;
  const a = Math.min(...sel.map((n) => n.s)), b = Math.max(...sel.map((n) => n.s + n.l));
  const span = Math.ceil((b - a) / 4) * 4, total = app.p.bars * 16;
  const copies = sel.map((n) => ({ ...n, s: n.s + span })).filter((n) => n.s < total).map((n) => ({ ...n, l: Math.min(n.l, total - n.s) }));
  if (!copies.length) { toast('Şarkının sonuna gelindi'); return; }
  app.beginEdit();
  tr.notes.push(...copies);
  app.ui.selSet.clear();
  copies.forEach((n) => app.ui.selSet.add(n));
  app.changed();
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
  if (e.ctrlKey || e.metaKey) {
    const map = { KeyZ: () => undoRedo(e.shiftKey), KeyY: () => undoRedo(true), KeyS: saveProject, KeyO: openProject, KeyE: exportWav, KeyR: toggleRecord, KeyA: selectAll, KeyD: duplicateSel };
    if (map[e.code]) { e.preventDefault(); if (!e.repeat) map[e.code](); }
    else if (['KeyP', 'KeyF', 'KeyG', 'KeyU'].includes(e.code)) e.preventDefault();
    return;
  }
  if (e.code === 'F5' || e.code === 'F3' || e.code === 'F7') { e.preventDefault(); return; }
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) togglePlay(); return; }
  if (e.key === 'Escape') { closePop(); app.ui.selSet.clear(); roll.dirty = true; return; }
  if ((e.code === 'Delete' || e.code === 'Backspace') && app.ui.selSet.size) {
    const tr = app.track, sel = app.ui.selSet;
    if (tr.notes?.some((n) => sel.has(n))) { app.beginEdit(); tr.notes = tr.notes.filter((n) => !sel.has(n)); sel.clear(); app.changed(); }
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
