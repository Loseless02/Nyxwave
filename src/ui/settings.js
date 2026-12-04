import { MAIN_ROWS, ARROWS, NUMPAD, RESERVED, ACTIONS, defaultBindings, bindingLabel, noteOffsetLabel, DEFAULT_LAYOUT } from './keymap.js';
import { DRUM_ROWS } from '../audio/drums.js';
import { library } from '../audio/samples.js';
import { TYPES, TOKENS, IMG_LOCAL, discordDefaults, values, card, validId, clockText, discordStatus } from '../discord.js';

const CLOCK_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/></svg>';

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
  constructor(app, { onChange, onDiscord, layout, layoutMap }) {
    this.app = app;
    this.onChange = onChange;
    this.onDiscord = onDiscord;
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
    clearInterval(this.tick);
    this.tick = 0;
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
          h('button', { role: 'tab', 'aria-checked': String(this.tab === 'view'), onclick: () => this.show('view') }, 'Görünüm'),
          h('button', { role: 'tab', 'aria-checked': String(this.tab === 'discord'), onclick: () => this.show('discord') }, 'Discord')),
        h('button', { class: 'ib x', 'aria-label': 'Kapat', onclick: () => this.close() }, '✕')),
      this.tab === 'keys' ? this.keysTab() : this.tab === 'view' ? this.viewTab() : this.discordTab());
    this.el.replaceChildren(box);
    clearInterval(this.tick);
    this.tick = this.tab === 'discord' ? setInterval(() => this.paintPreview(), 1000) : 0;
    if (this.tab === 'discord') this.paintPreview();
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
      tog('autoFile', 'Otomatik kayıt', 'Proje bir dosyaya kaydedildiyse birkaç dakikada bir aynı dosyaya kendiliğinden kaydedilir. Kapalıyken, kapatırken kaydetmediysen sorar.'),
      tog('snap', 'Mıknatıs', 'Taşınan nota yakındaki nota başına/sonuna ya da ölçü çizgisine yapışır. Alt basılıyken yapışmaz.'),
      tog('clock', 'Oturum süresi', 'Klavyenin üstündeki çubukta, Nyxwave açıldığından beri geçen süre.'),
      h('div', { class: 'row' }, h('span', {}, 'Panellerin yeri ve boyutu'),
        h('button', { class: 'btn', onclick: () => this.layout.reset(DEFAULT_LAYOUT) }, 'Yerleşimi sıfırla')),
      h('p', { class: 'muted' }, 'Panelleri başlığından tutup sürükleyerek sağa ya da sola taşıyabilir, sağ alt köşesinden boyutlandırabilir, ⧉ ile ayrı pencerede açabilirsin.'));
  }

  // Discord card: what it says and how it looks, with a live preview next to the form.
  discordTab() {
    const cfg = this.app.settings.discord;
    const save = () => { this.onDiscord?.(); this.paintPreview(); };
    const set = (k, v, rerender = false) => { cfg[k] = v; save(); if (rerender) this.render(); };
    const tog = (k, label, hint) => h('label', { class: 'check row' },
      h('input', { type: 'checkbox', checked: !!cfg[k], onchange: (e) => set(k, e.target.checked, k === 'on') }),
      h('span', {}, label, hint ? h('small', {}, hint) : null));
    const choice = (k, label, opts) => h('div', { class: 'row' }, h('span', {}, label), h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, opts.map(([v, l]) =>
      h('button', { role: 'radio', 'aria-checked': String(cfg[k] === v), onclick: () => set(k, v, true) }, l))));
    const field = (k, label, hint, attrs = {}) => h('label', { class: 'dc-field' }, h('span', {}, label),
      h('input', { type: 'text', value: cfg[k] ?? '', spellcheck: 'false', autocomplete: 'off', 'data-k': k, ...attrs,
        oninput: (e) => set(k, e.target.value), onfocus: (e) => { this.lastField = e.target; } }),
      hint ? h('small', {}, hint) : null);
    // Chips drop a {token} into the line you were typing in (the first line if none yet).
    const chips = h('div', { class: 'dc-chips', role: 'group', 'aria-label': 'Satıra bilgi ekle' }, TOKENS.map(([k, name]) =>
      h('button', {
        class: 'dc-chip', title: `Satıra {${k}} ekler`, onpointerdown: (e) => e.preventDefault(),
        onclick: () => {
          const typed = this.lastField?.isConnected ? this.lastField : null;
          const inp = typed || this.el.querySelector('[data-k="details"]');
          const [a, b] = typed ? [inp.selectionStart, inp.selectionEnd] : [inp.value.length, inp.value.length];
          inp.setRangeText(`{${k}}`, a, b, 'end');
          set(inp.dataset.k, inp.value);
          inp.focus();
        },
      }, name)));
    const form = h('div', { class: 'dc-form' },
      h('div', { class: 'dc-on' }, tog('on', "Discord'da Nyxwave kartını göster", 'Profilinde ve sunucularda "Oynuyor Nyxwave" kartı çıkar; Nyxwave kapanınca kaybolur.'), h('span', { class: 'dc-status', 'aria-live': 'polite' })),
      field('id', 'Uygulama kimliği (Application ID)', 'Nyxwave’in kendi Discord uygulaması hazır gelir. Başka bir ad göstermek istersen discord.com/developers/applications’ta kendi uygulamanı açıp kimliğini buraya yaz; kartın başlığı o uygulamanın adı olur.', { inputmode: 'numeric', placeholder: '1234567890123456789' }),
      choice('type', 'Kartın başlığı', TYPES),
      h('div', { class: 'dc-group' }, h('b', {}, 'Yazılar'),
        field('details', '1. satır'), field('state', '2. satır'),
        h('div', { class: 'dc-chiprow' }, h('small', {}, 'Tıkla, imlecin olduğu satıra eklensin:'), chips),
        tog('time', 'Geçen süre', 'Nyxwave açıldığından beri; aşağıdaki sayaçla aynı.')),
      h('div', { class: 'dc-group' }, h('b', {}, 'Resim'),
        choice('image', 'Büyük resim', [['logo', 'Nyxwave logosu'], ['app', 'Uygulamanın simgesi'], ['url', 'Bağlantıdan'], ['none', 'Yok']]),
        cfg.image === 'url' ? field('imageUrl', 'Resim bağlantısı', 'https:// ile başlayan bir PNG / JPG / GIF adresi.', { placeholder: 'https://…' }) : null,
        cfg.image === 'app' ? h('small', { class: 'dc-note' }, 'Discord’daki uygulamana yüklediğin App Icon görünür.') : null,
        cfg.image !== 'none' ? field('imageText', 'Resmin üstüne gelince') : null,
        tog('badge', 'Durum rozeti', 'Resmin köşesinde: yeşil çalıyor, mor düzenliyor, kırmızı kayıtta.')),
      h('div', { class: 'dc-group' }, h('b', {}, 'Düğmeler'),
        tog('github', '“Nyxwave’i indir” düğmesi', 'GitHub sayfasını açar.'),
        h('div', { class: 'dc-pair' }, field('btnLabel', 'Kendi düğmen', null, { placeholder: 'Yazısı', maxlength: 32 }), field('btnUrl', 'Bağlantı', null, { placeholder: 'https://…' })),
        h('small', { class: 'dc-note' }, 'Discord, düğmeleri sana değil kartına bakan başkalarına gösterir.')),
      h('div', { class: 'dlg-f' }, h('button', { class: 'btn', onclick: () => { this.app.settings.discord = { ...discordDefaults(), on: cfg.on, id: cfg.id }; save(); this.render(); } }, 'Varsayılan görünüme dön')));
    this.pv = h('div', { class: 'dc-card', 'aria-label': 'Kartın önizlemesi' });
    return h('div', { class: 'dc-tab' }, form, h('div', { class: 'dc-side' }, h('small', { class: 'dc-cap' }, 'Önizleme'), this.pv,
      h('small', { class: 'dc-note' }, 'Discord’da da böyle görünür. Kart, ne yaptığına göre birkaç saniyede bir güncellenir.')));
  }

  paintPreview() {
    if (!this.pv?.isConnected) return;
    const cfg = this.app.settings.discord;
    const c = card(cfg, values(this.app), true);
    const art = c.image || cfg.image === 'app' ? h('div', { class: 'dc-art', title: c.imageText || null },
      h('img', { src: c.image || IMG_LOCAL + 'logo.png', alt: '' }),
      c.badge ? h('img', { class: 'dc-badge', src: c.badge.image, alt: '', title: c.badge.text }) : null) : null;
    const time = c.start ? h('div', { class: 'dc-time' }, clockText(Date.now() - c.start)) : null;
    if (time) time.insertAdjacentHTML('afterbegin', CLOCK_SVG);
    this.pv.replaceChildren(
      h('div', { class: 'dc-head' }, TYPES.find(([v]) => v === c.type)?.[1] ?? 'Oynuyor'),
      h('div', { class: 'dc-body' }, art,
        h('div', { class: 'dc-text' }, h('b', {}, 'Nyxwave'), c.details.length >= 2 ? h('div', {}, c.details) : null, c.state.length >= 2 ? h('div', {}, c.state) : null, time)),
      c.buttons.length ? h('div', { class: 'dc-btns' }, c.buttons.map((b) => h('span', {}, b.label))) : null);
    this.pv.classList.toggle('off', !cfg.on);
    const st = this.el.querySelector('.dc-status');
    if (!cfg.on) { st.textContent = 'Kapalı'; st.dataset.s = 'off'; return; }
    if (!validId(cfg.id)) { st.textContent = 'Uygulama kimliğini gir'; st.dataset.s = 'warn'; return; }
    discordStatus().then((s) => {
      if (!st.isConnected) return;
      const [k, msg] = s.startsWith('error:') ? ['error', s.slice(6)] : [s, ''];
      st.dataset.s = { ok: 'ok', error: 'error', waiting: 'warn' }[k] || 'off';
      st.textContent = { ok: 'Bağlı · kart görünüyor', waiting: 'Discord açık değil · açılınca bağlanır', error: `Discord: ${msg}`, preview: 'Tarayıcı önizlemesi', off: 'Bağlanıyor…' }[k] || s;
    });
  }

  changed() {
    this.onChange();
    this.render();
  }
}
