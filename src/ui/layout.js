// Dockable panels: two side docks, drag a panel by its header to move it, collapse it,
// resize docks / piano with splitters, or pop a panel out into its own window.
// Popped-out panels stay driven by this window (same engine, same state).

const ICON = {
  pop: '<svg viewBox="0 0 16 16"><path d="M9 2h5v5M14 2 8 8M12 9v4.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5v-9a.5.5 0 0 1 .5-.5H7"/></svg>',
  dock: '<svg viewBox="0 0 16 16"><path d="M2 3.5h12v9H2zM2 6h12"/></svg>',
  chev: '<svg viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>',
  grip: '<svg viewBox="0 0 16 16"><circle cx="6" cy="4" r="1"/><circle cx="10" cy="4" r="1"/><circle cx="6" cy="8" r="1"/><circle cx="10" cy="8" r="1"/><circle cx="6" cy="12" r="1"/><circle cx="10" cy="12" r="1"/></svg>',
};

export class Layout {
  constructor({ settings, panels, save, onPopupDoc, onResize, onBlocked, onMoved }) {
    // onMoved(id): a panel changed windows. Canvases die with the window they were drawn in,
    // so the app rebuilds that panel's canvas afterwards.
    this.onMoved = onMoved;
    this.s = settings;
    this.onBlocked = onBlocked;
    this.L = settings.layout;
    this.save = save;
    this.onPopupDoc = onPopupDoc;
    this.onResize = onResize;
    this.docks = { left: document.getElementById('dockL'), right: document.getElementById('dockR') };
    this.sections = {};
    this.bodies = {};
    this.titles = {};
    this.popped = {};
    for (const p of panels) this.make(p);
    // Panels missing from the saved layout (new in this version) go to the right dock.
    for (const p of panels) if (!this.L.left.includes(p.id) && !this.L.right.includes(p.id)) this.L.right.push(p.id);
    for (const side of ['left', 'right']) {
      this.L[side] = this.L[side].filter((id) => this.sections[id]);
      for (const id of this.L[side]) this.docks[side].append(this.sections[id]);
    }
    this.applySizes();
    this.splitters();
    this.indicator = Object.assign(document.createElement('div'), { className: 'drop-ind' });
    window.addEventListener('beforeunload', () => Object.values(this.popped).forEach((p) => p.w.close()));
  }

  make({ id, title }) {
    const sec = document.createElement('section');
    sec.className = 'pnl';
    sec.dataset.id = id;
    const head = document.createElement('header');
    head.className = 'pnl-h';
    head.innerHTML = `<span class="grip" aria-hidden="true">${ICON.grip}</span><h2></h2>
      <button class="ib pop" title="Ayrı pencerede aç" aria-label="${title} panelini ayrı pencerede aç">${ICON.pop}</button>
      <button class="ib col" title="Küçült / aç" aria-label="${title} panelini küçült veya aç">${ICON.chev}</button>`;
    head.querySelector('h2').textContent = title;
    const body = document.createElement('div');
    body.className = 'pnl-b';
    sec.append(head, body);
    if (this.L.collapsed[id]) sec.classList.add('collapsed');
    if (this.L.heights[id]) body.style.height = this.L.heights[id] + 'px';
    head.querySelector('.col').onclick = () => this.toggle(id);
    head.querySelector('.pop').onclick = () => {
      if (this.popped[id]) this.dockBack(id);
      else if (!this.popout(id)) this.onBlocked?.();
    };
    head.addEventListener('dblclick', (e) => { if (!e.target.closest('button') && !this.popped[id]) this.toggle(id); });
    head.addEventListener('pointerdown', (e) => this.dragStart(e, id));
    // remember heights the user drags with the resize corner
    let first = true;
    new ResizeObserver(() => {
      if (first) { first = false; return; }
      if (body.style.height && !sec.classList.contains('collapsed') && !this.popped[id]) {
        this.L.heights[id] = Math.round(body.getBoundingClientRect().height);
        this.save();
      }
    }).observe(body);
    this.sections[id] = sec;
    this.bodies[id] = body;
    this.titles[id] = head.querySelector('h2');
  }

  setTitle(id, text) { this.titles[id].textContent = text; }

  toggle(id, force) {
    const sec = this.sections[id];
    const c = force ?? !sec.classList.contains('collapsed');
    sec.classList.toggle('collapsed', c);
    this.L.collapsed[id] = c;
    this.save();
    this.onResize?.();
  }

  open(id) {
    if (this.popped[id]) { this.popped[id].w.focus(); return; }
    this.toggle(id, false);
    this.sections[id].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  applySizes() {
    const root = document.documentElement.style;
    const empty = (side) => !this.docks[side].querySelector('.pnl');
    root.setProperty('--wl', (empty('left') ? 0 : this.L.wl) + 'px');
    root.setProperty('--wr', (empty('right') ? 0 : this.L.wr) + 'px');
    root.setProperty('--piano-h', this.L.pianoH + 'px');
    document.body.classList.toggle('no-left', empty('left'));
    document.body.classList.toggle('no-right', empty('right'));
    this.onResize?.();
  }

  splitters() {
    for (const sp of document.querySelectorAll('[data-split]')) {
      sp.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        sp.setPointerCapture(e.pointerId);
        sp.classList.add('active');
        const kind = sp.dataset.split;
        const move = (ev) => {
          if (kind === 'l') this.L.wl = clamp(ev.clientX - this.docks.left.getBoundingClientRect().left, 200, 640);
          else if (kind === 'r') this.L.wr = clamp(this.docks.right.getBoundingClientRect().right - ev.clientX, 220, 720);
          else this.L.pianoH = clamp(document.querySelector('.stage').getBoundingClientRect().bottom - ev.clientY, 70, 320);
          this.applySizes();
        };
        const up = () => {
          sp.removeEventListener('pointermove', move);
          sp.classList.remove('active');
          this.save();
        };
        sp.addEventListener('pointermove', move);
        sp.addEventListener('pointerup', up, { once: true });
      });
    }
  }

  // ---- drag & drop between / within docks ----
  dragStart(e, id) {
    if (e.button !== 0 || e.target.closest('button') || this.popped[id]) return;
    const sec = this.sections[id];
    const sx = e.clientX, sy = e.clientY;
    let dragging = false, target = null;
    const move = (ev) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        dragging = true;
        sec.classList.add('dragging');
        document.body.classList.add('dragging-panel');
      }
      target = this.dropTarget(ev.clientX, ev.clientY, sec);
      if (target) target.dock.insertBefore(this.indicator, target.before);
      else this.indicator.remove();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!dragging) return;
      sec.classList.remove('dragging');
      document.body.classList.remove('dragging-panel');
      this.indicator.remove();
      if (target) {
        target.dock.insertBefore(sec, target.before);
        this.syncOrder();
        this.applySizes();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  dropTarget(x, y, self) {
    for (const dock of Object.values(this.docks)) {
      const r = dock.getBoundingClientRect();
      const wide = r.width < 40 ? 60 : 0; // empty docks still accept drops near the edge
      if (x < r.left - wide || x > r.right + wide || y < r.top || y > r.bottom) continue;
      const items = [...dock.querySelectorAll(':scope > .pnl')].filter((s) => s !== self);
      const before = items.find((s) => { const b = s.getBoundingClientRect(); return y < b.top + b.height / 2; }) || null;
      return { dock, before };
    }
    return null;
  }

  syncOrder() {
    for (const side of ['left', 'right']) {
      const docked = [...this.docks[side].querySelectorAll(':scope > .pnl')].map((s) => s.dataset.id);
      // keep popped panels in their old slot
      const popped = this.L[side].filter((id) => this.popped[id]);
      this.L[side] = [...docked, ...popped];
    }
    this.save();
  }

  // ---- pop-out windows ----
  popout(id) {
    const sec = this.sections[id];
    const r = sec.getBoundingClientRect();
    const w = window.open('', 'nyx-' + id, `popup=yes,width=${Math.round(Math.max(380, r.width + 24))},height=${Math.round(Math.max(320, r.height + 60))}`);
    if (!w) return false;
    const title = 'Nyxwave · ' + this.titles[id].textContent;
    const mount = () => {
      const d = w.document;
      if (d.getElementById('nyx-pop') && sec.ownerDocument === d) return;
      d.open();
      d.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><title></title></head><body class="popout" id="nyx-pop"></body></html>`);
      d.close();
      d.title = title;
      const link = d.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL('styles.css', location.href).href;
      d.head.append(link);
      d.body.append(sec);
      this.onPopupDoc?.(d, w);
      this.onMoved?.(id);
    };
    mount();
    sec.classList.add('popped');
    sec.querySelector('.pop').innerHTML = ICON.dock;
    sec.querySelector('.pop').title = 'Ana pencereye geri tak';
    // WebView2 may swap the blank document right after opening; re-mount if it does.
    let checks = 0;
    const guard = setInterval(() => {
      if (w.closed) { clearInterval(guard); this.dockBack(id); return; }
      if (checks++ < 30) mount();
    }, 120);
    this.popped[id] = { w, guard };
    this.applySizes();
    return true;
  }

  dockBack(id) {
    const p = this.popped[id];
    if (!p) return;
    delete this.popped[id];
    clearInterval(p.guard);
    const sec = this.sections[id];
    sec.classList.remove('popped');
    sec.querySelector('.pop').innerHTML = ICON.pop;
    sec.querySelector('.pop').title = 'Ayrı pencerede aç';
    const side = this.L.left.includes(id) ? 'left' : 'right';
    const order = this.L[side];
    const next = order.slice(order.indexOf(id) + 1).map((x) => this.sections[x]).find((s) => s && s.parentElement === this.docks[side]);
    this.docks[side].insertBefore(sec, next || null);
    if (!p.w.closed) p.w.close();
    this.applySizes();
    this.onMoved?.(id);
  }

  reset(def) {
    for (const id of Object.keys(this.popped)) this.dockBack(id);
    Object.assign(this.L, structuredClone(def));
    for (const side of ['left', 'right']) for (const id of this.L[side]) this.docks[side].append(this.sections[id]);
    for (const [id, sec] of Object.entries(this.sections)) {
      sec.classList.toggle('collapsed', !!this.L.collapsed[id]);
      this.bodies[id].style.height = '';
    }
    this.applySizes();
    this.save();
  }
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
