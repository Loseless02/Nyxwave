import { MAIN_ROWS, ARROWS, NUMPAD, RESERVED, ACTIONS, defaultBindings, bindingLabel, noteOffsetLabel, DEFAULT_LAYOUT } from './keymap.js';
import { DRUM_ROWS } from '../audio/drums.js';
import { library } from '../audio/samples.js';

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

// Settings dialog: key bindings on an interactive Turkish keyboard, plus view options.
export class Settings {
  constructor(app, { onChange, layout, layoutMap }) {
    this.app = app;
    this.onChange = onChange;
    this.layout = layout;
    this.layoutMap = layoutMap;
    this.sel = null;
    this.tab = 'keys';
    this.el = null;
  }

  get open() { return !!this.el; }

  show(tab = this.tab) {
    this.tab = tab;
    if (!this.el) {
      this.el = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ayarlar', onpointerdown: (e) => { if (e.target === this.el) this.close(); } });
      document.body.append(this.el);
    }
    this.render();
  }

  close() {
    this.el?.remove();
    this.el = null;
    this.app.refreshKeys?.();
  }

  label(code, fallback) {
    const v = this.layoutMap?.()?.get(code);
    return v ? v.toLocaleUpperCase('tr') : fallback;
  }

  // Called by the global key handler while the dialog is open.
  onKey(e) {
    if (e.code === 'Escape') { this.close(); return true; }
    if (this.tab !== 'keys' || e.target.closest?.('select, input')) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    this.sel = e.code;
    this.render();
    return true;
  }

  render() {
    const box = h('div', { class: 'dlg' },
      h('div', { class: 'dlg-h' },
        h('div', { class: 'seg', role: 'tablist' },
          h('button', { role: 'tab', 'aria-checked': String(this.tab === 'keys'), onclick: () => this.show('keys') }, 'Klavye'),
          h('button', { role: 'tab', 'aria-checked': String(this.tab === 'view'), onclick: () => this.show('view') }, 'Görünüm')),
        h('button', { class: 'ib x', 'aria-label': 'Kapat', onclick: () => this.close() }, '✕')),
      this.tab === 'keys' ? this.keysTab() : this.viewTab());
    this.el.replaceChildren(box);
  }

  keyBtn(code, label, w = 1, extraStyle = '') {
    const keys = this.app.settings.keys;
    const b = keys[code], res = RESERVED.get(code);
    const cls = ['kk'];
    if (res !== undefined) cls.push('res');
    else if (b) cls.push('on', 'k-' + b.t);
    if (this.sel === code) cls.push('sel');
    return h('button', {
      class: cls.join(' '), style: `--w:${w};${extraStyle}`, title: res ? `${label}: ${res || 'sistem tuşu'}` : '',
      disabled: res !== undefined, onclick: () => { this.sel = code; this.render(); },
      'aria-label': `${label} ${b ? bindingLabel(b) : res ?? 'boş'}`,
    }, h('b', {}, this.label(code, label)), h('small', {}, res ?? bindingLabel(b)));
  }

  keysTab() {
    const rows = MAIN_ROWS.map((row) => h('div', { class: 'krow' }, row.map(([c, l, w]) => this.keyBtn(c, l, w || 1))));
    const arrows = h('div', { class: 'karrows' },
      this.keyBtn('ArrowUp', '↑', 1, 'grid-column:2;grid-row:1'),
      this.keyBtn('ArrowLeft', '←', 1, 'grid-column:1;grid-row:2'),
      this.keyBtn('ArrowDown', '↓', 1, 'grid-column:2;grid-row:2'),
      this.keyBtn('ArrowRight', '→', 1, 'grid-column:3;grid-row:2'));
    const pad = h('div', { class: 'knum' }, NUMPAD.map(([c, l, col, row, cs = 1, rs = 1]) =>
      this.keyBtn(c, l, 1, `grid-column:${col}/span ${cs};grid-row:${row}/span ${rs}`)));
    return h('div', { class: 'keys-tab' },
      h('p', { class: 'muted' }, 'Yeşil tuşlar bir şeye atanmış. Bir tuşa tıkla ya da klavyende ona bas, sonra aşağıdan ne yapacağını seç. Nota tuşları bulunduğun oktava göredir (↑ / ↓ ile değişir).'),
      h('div', { class: 'kboard' }, h('div', { class: 'kmain' }, rows), h('div', { class: 'kside' }, arrows), pad),
      h('div', { class: 'klegend' },
        h('span', { class: 'lg k-note' }, 'Nota'), h('span', { class: 'lg k-drum' }, 'Davul'), h('span', { class: 'lg k-pad' }, 'Pad'), h('span', { class: 'lg k-smp' }, 'Ses'), h('span', { class: 'lg k-act' }, 'Komut'), h('span', { class: 'lg res' }, 'Sistem')),
      this.editor(),
      h('div', { class: 'dlg-f' },
        h('button', { class: 'btn', onclick: () => { this.app.settings.keys = defaultBindings(); this.changed(); } }, 'Varsayılan tuşlara dön')));
  }

  editor() {
    const code = this.sel;
    if (!code) return h('div', { class: 'keditor empty' }, 'Bir tuş seç.');
    if (RESERVED.has(code)) return h('div', { class: 'keditor empty' }, `${this.label(code, code)} sistem tuşu, değiştirilemez.`);
    const keys = this.app.settings.keys, b = keys[code];
    const type = b?.t ?? 'none';
    const setType = (t) => {
      if (t === 'none') delete keys[code];
      else if (t === 'note') keys[code] = { t, o: 0 };
      else if (t === 'drum') keys[code] = { t, r: 'kick' };
      else if (t === 'smp') keys[code] = { t, id: [...library.keys()][0] ?? '' };
      else if (t === 'pad') keys[code] = { t, i: 1 };
      else keys[code] = { t, a: 'octUp' };
      this.changed();
    };
    const types = h('div', { class: 'seg' }, [['none', 'Boş'], ['note', 'Nota'], ['drum', 'Davul'], ['pad', 'Pad'], ['smp', 'Ses'], ['act', 'Komut']].map(([v, l]) =>
      h('button', { role: 'radio', 'aria-checked': String(type === v), onclick: () => setType(v) }, l)));
    let value = null;
    if (type === 'note') {
      const base = 12 * (this.app.ui.octave + 1);
      value = h('select', { 'aria-label': 'Nota', onchange: (e) => { keys[code].o = +e.target.value; this.changed(); } },
        Array.from({ length: 49 }, (_, i) => i - 12).map((o) => h('option', { value: o, selected: o === b.o }, `${noteOffsetLabel(o)}  (şu an ${this.app.midiName(base + o)})`)));
    } else if (type === 'drum') {
      value = h('select', { 'aria-label': 'Davul sesi', onchange: (e) => { keys[code].r = e.target.value; this.changed(); } },
        DRUM_ROWS.map((r) => h('option', { value: r.id, selected: r.id === b.r }, r.name)));
    } else if (type === 'pad') {
      value = h('select', { 'aria-label': 'Pad', onchange: (e) => { keys[code].i = +e.target.value; this.changed(); } },
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => h('option', { value: i, selected: i === b.i }, `Pad ${i}`)));
    } else if (type === 'smp') {
      value = library.size
        ? h('select', { 'aria-label': 'Ses', onchange: (e) => { keys[code].id = e.target.value; this.changed(); } },
          [...library.values()].map((s) => h('option', { value: s.id, selected: s.id === b.id }, s.name)))
        : h('span', { class: 'muted' }, 'Önce Sesler panelinden bir ses yükle.');
    } else if (type === 'act') {
      value = h('select', { 'aria-label': 'Komut', onchange: (e) => { keys[code].a = e.target.value; this.changed(); } },
        Object.entries(ACTIONS).map(([id, name]) => h('option', { value: id, selected: id === b.a }, name)));
    }
    return h('div', { class: 'keditor' }, h('span', { class: 'kcap' }, this.label(code, code.replace(/^Key|^Digit/, ''))), types, value);
  }

  viewTab() {
    const s = this.app.settings;
    const tog = (key, label, hint) => h('label', { class: 'check row' },
      h('input', { type: 'checkbox', checked: !!s[key], onchange: (e) => { s[key] = e.target.checked; this.changed(); } }),
      h('span', {}, label, hint ? h('small', {}, hint) : null));
    const choice = (key, opts) => h('div', { class: 'seg' }, opts.map(([v, l]) =>
      h('button', { role: 'radio', 'aria-checked': String(s[key] === v), onclick: () => { s[key] = v; this.changed(); } }, l)));
    return h('div', { class: 'view-tab' },
      h('div', { class: 'row' }, h('span', {}, 'Görünüm', h('small', { class: 'muted', style: 'display:block' }, 'Otomatik: dururken piyano, çalarken çizgiler')),
        choice('view', [['auto', 'Otomatik'], ['piano', 'Piyano'], ['lines', 'Çizgiler']])),
      h('div', { class: 'row' }, h('span', {}, 'Çizgilerin arkasındaki synthwave ambiyansı'), choice('ambient', [['off', 'Kapalı'], ['soft', 'Hafif'], ['full', 'Tam']])),
      h('div', { class: 'row' }, h('span', {}, 'Çizgilerin arkasında kalan iz'), choice('trail', [['short', 'Kısa'], ['mid', 'Orta'], ['long', 'Uzun']])),
      tog('grid', 'Izgara (çizgiler görünümünde)', 'Ambiyans kapalıyken çizgilerin arkasına nota satırları çizer.'),
      tog('follow', 'Takip', 'Çalarken ekran kendiliğinden kayar.'),
      h('div', { class: 'row' }, h('span', {}, 'Panellerin yeri ve boyutu'),
        h('button', { class: 'btn', onclick: () => this.layout.reset(DEFAULT_LAYOUT) }, 'Yerleşimi sıfırla')),
      h('p', { class: 'muted' }, 'Panelleri başlığından tutup sürükleyerek sağa ya da sola taşıyabilir, sağ alt köşesinden boyutlandırabilir, ⧉ ile ayrı pencerede açabilirsin.'));
  }

  changed() {
    this.onChange();
    this.render();
  }
}
