// Key bindings (by physical key code) + app settings persistence.
import { NOTE_SHARP } from '../music/theory.js';
import { DRUM_ROWS } from '../audio/drums.js';
import { sampleName } from '../audio/samples.js';
import { discordDefaults } from '../discord.js';

const KEY = 'nyxwave.settings.v1';

// Turkish Q layout, physical rows. w = width in key units. Labels are fallbacks
// (navigator.keyboard.getLayoutMap() gives the real ones when available).
export const MAIN_ROWS = [
  [['Backquote', '"'], ['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'], ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'], ['Digit0', '0'], ['Minus', '*'], ['Equal', '-'], ['Backspace', 'Sil', 2]],
  [['Tab', 'Tab', 1.5], ['KeyQ', 'Q'], ['KeyW', 'W'], ['KeyE', 'E'], ['KeyR', 'R'], ['KeyT', 'T'], ['KeyY', 'Y'], ['KeyU', 'U'], ['KeyI', 'I'], ['KeyO', 'O'], ['KeyP', 'P'], ['BracketLeft', 'Ğ'], ['BracketRight', 'Ü'], ['Enter', 'Enter', 1.5]],
  [['CapsLock', 'Caps', 1.75], ['KeyA', 'A'], ['KeyS', 'S'], ['KeyD', 'D'], ['KeyF', 'F'], ['KeyG', 'G'], ['KeyH', 'H'], ['KeyJ', 'J'], ['KeyK', 'K'], ['KeyL', 'L'], ['Semicolon', 'Ş'], ['Quote', 'İ'], ['Backslash', ','], ['Enter', '', 1.25]],
  [['ShiftLeft', 'Shift', 1.25], ['IntlBackslash', '<'], ['KeyZ', 'Z'], ['KeyX', 'X'], ['KeyC', 'C'], ['KeyV', 'V'], ['KeyB', 'B'], ['KeyN', 'N'], ['KeyM', 'M'], ['Comma', 'Ö'], ['Period', 'Ç'], ['Slash', '.'], ['ShiftRight', 'Shift', 2.75]],
  [['ControlLeft', 'Ctrl', 1.5], ['MetaLeft', 'Win', 1.25], ['AltLeft', 'Alt', 1.25], ['Space', 'Boşluk', 6.25], ['AltRight', 'AltGr', 1.25], ['ControlRight', 'Ctrl', 2.5]],
];
export const ARROWS = [['ArrowUp', '↑'], ['ArrowLeft', '←'], ['ArrowDown', '↓'], ['ArrowRight', '→']];
// [code, label, col, row, colSpan, rowSpan]
export const NUMPAD = [
  ['NumLock', 'Num', 1, 1], ['NumpadDivide', '/', 2, 1], ['NumpadMultiply', '*', 3, 1], ['NumpadSubtract', '-', 4, 1],
  ['Numpad7', '7', 1, 2], ['Numpad8', '8', 2, 2], ['Numpad9', '9', 3, 2], ['NumpadAdd', '+', 4, 2, 1, 2],
  ['Numpad4', '4', 1, 3], ['Numpad5', '5', 2, 3], ['Numpad6', '6', 3, 3],
  ['Numpad1', '1', 1, 4], ['Numpad2', '2', 2, 4], ['Numpad3', '3', 3, 4], ['NumpadEnter', 'Ent', 4, 4, 1, 2],
  ['Numpad0', '0', 1, 5, 2], ['NumpadDecimal', ',', 3, 5],
];

// Keys the app needs for itself.
export const RESERVED = new Map([
  ['Space', 'Çal / durdur'], ['Escape', 'Kapat'], ['Tab', 'Odak'], ['Enter', 'Onay'], ['Backspace', 'Nota sil'],
  ['Delete', 'Nota sil'], ['CapsLock', ''], ['ShiftLeft', ''], ['ShiftRight', ''], ['ControlLeft', ''],
  ['ControlRight', ''], ['AltLeft', ''], ['AltRight', ''], ['MetaLeft', ''], ['NumLock', ''],
]);

export const ACTIONS = {
  octUp: 'Oktav yukarı', octDown: 'Oktav aşağı', play: 'Çal / durdur', capture: 'Döngü kaydı aç/kapa',
  undo: 'Geri al', track1: 'Kanal 1', track2: 'Kanal 2', track3: 'Kanal 3', track4: 'Kanal 4', track5: 'Kanal 5', track6: 'Kanal 6', track7: 'Kanal 7',
};

const note = (o) => ({ t: 'note', o });
export function defaultBindings() {
  const b = {};
  // White keys on the home row (A…İ), continuing on the bottom row (Z…).
  const whites = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote',
    'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'];
  const whiteSemis = [0, 2, 4, 5, 7, 9, 11];
  whites.forEach((c, i) => { b[c] = note(whiteSemis[i % 7] + 12 * Math.floor(i / 7)); });
  // Black keys on the row above, sitting in the gaps like a real piano.
  const blacks = { KeyW: 1, KeyE: 3, KeyT: 6, KeyY: 8, KeyU: 10, KeyO: 13, KeyP: 15, BracketRight: 18 };
  for (const [c, o] of Object.entries(blacks)) b[c] = note(o);
  // Numpad = the 9 drum pads (same layout as the pad panel).
  for (let i = 1; i <= 9; i++) b['Numpad' + i] = { t: 'pad', i };
  b.Numpad0 = { t: 'drum', r: 'kick' };
  b.ArrowUp = { t: 'act', a: 'octUp' };
  b.ArrowDown = { t: 'act', a: 'octDown' };
  b.NumpadAdd = { t: 'act', a: 'octUp' };
  b.NumpadSubtract = { t: 'act', a: 'octDown' };
  for (let i = 1; i <= 7; i++) b['Digit' + i] = { t: 'act', a: 'track' + i };
  return b;
}

export function noteOffsetLabel(o) {
  const oct = Math.floor(o / 12);
  return `${NOTE_SHARP[((o % 12) + 12) % 12]}${oct ? (oct > 0 ? ' +' : ' ') + oct : ''}`;
}

export function bindingLabel(b) {
  if (!b) return '';
  if (b.t === 'note') return noteOffsetLabel(b.o);
  if (b.t === 'drum') return DRUM_ROWS.find((r) => r.id === b.r)?.name ?? '';
  if (b.t === 'smp') return sampleName(b.id);
  if (b.t === 'pad') return 'Pad ' + b.i;
  if (b.t === 'act') return { octUp: 'Okt ↑', octDown: 'Okt ↓', play: 'Çal', capture: 'Kayıt', undo: 'Geri' }[b.a] ?? (b.a.startsWith('track') ? 'Kanal ' + b.a.slice(5) : '');
  return '';
}

export const DEFAULT_LAYOUT = {
  left: ['tracks', 'sound', 'master'],
  right: ['ideas', 'pads', 'drums', 'sounds', 'scene', 'mic'],
  collapsed: { sounds: true, scene: true, mic: true },
  wl: 268, wr: 380, pianoH: 128, heights: {},
};

export function loadSettings() {
  const base = {
    keys: defaultBindings(), grid: false, view: 'auto', ambient: 'full', follow: true, snap: true, autoFile: true, trail: 'mid', layout: structuredClone(DEFAULT_LAYOUT),
    clock: true, // small session clock in the bar under the notes
    discord: discordDefaults(),
    rec: { bars: 2, start: 0, q: 1, countIn: true, metro: true },
    // drum pads, numpad layout: index 1..9 (1 = bottom left like a numpad)
    pads: [null, { t: 'drum', r: 'kick' }, { t: 'drum', r: 'snare' }, { t: 'drum', r: 'clap' }, { t: 'drum', r: 'hat' },
      { t: 'drum', r: 'open' }, { t: 'drum', r: 'tom' }, null, null, null],
  };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s) return { ...base, ...s, layout: { ...base.layout, ...(s.layout || {}) }, keys: s.keys || base.keys, rec: { ...base.rec, ...(s.rec || {}) }, discord: { ...base.discord, ...(s.discord || {}), id: s.discord?.id || base.discord.id } };
  } catch { /* blocked storage */ }
  return base;
}

let t = 0;
export function saveSettings(s) {
  clearTimeout(t);
  t = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* */ } }, 300);
}
