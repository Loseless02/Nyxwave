// The sound picker: a list of categories; pointing at one opens its sounds in a second list
// next to it. Mouse: hover, then click a sound. Keyboard: arrows, Enter, Esc.
//  cats: [{ name, items: [{ id, name }], empty?: { text, run } }]
const OPEN_MS = 110; // so the mouse can cut across other categories on its way to the sounds

let shut = null;
export const closeSoundMenu = () => shut?.();

export function openSoundMenu(anchor, { cats, current, onPick }) {
  closeSoundMenu();
  const doc = anchor.ownerDocument, win = doc.defaultView; // the panel may live in its own window
  const make = (cls, label) => {
    const el = doc.createElement('div');
    el.className = 'popover sndmenu ' + cls;
    el.setAttribute('role', 'menu');
    el.setAttribute('aria-label', label);
    return el;
  };
  const button = (text, on) => {
    const b = doc.createElement('button');
    b.setAttribute('role', 'menuitem');
    b.tabIndex = -1;
    b.textContent = text;
    if (on) { b.classList.add('cur'); b.setAttribute('aria-current', 'true'); }
    return b;
  };
  const main = make('cats', 'Ses türleri'), sub = make('sounds', 'Sesler');
  let shown = null, timer = 0;

  const close = (refocus) => {
    clearTimeout(timer);
    main.remove(); sub.remove();
    doc.removeEventListener('pointerdown', outside, true);
    win.removeEventListener('resize', close);
    anchor.setAttribute('aria-expanded', 'false');
    shut = null;
    if (refocus === true && anchor.isConnected) anchor.focus();
  };
  const outside = (e) => {
    if (main.contains(e.target) || sub.contains(e.target)) return;
    if (anchor.contains(e.target)) return; // its own click closes it
    close();
  };

  const rows = cats.map((c) => {
    const b = button(c.name, c.items.some((i) => i.id === current));
    b.setAttribute('aria-haspopup', 'menu');
    b.addEventListener('pointerenter', () => { clearTimeout(timer); timer = setTimeout(() => show(c, b), shown ? OPEN_MS : 0); });
    b.addEventListener('click', () => { clearTimeout(timer); show(c, b); });
    return b;
  });
  main.append(...rows);
  sub.addEventListener('pointerenter', () => clearTimeout(timer));

  function show(c, row) {
    if (shown === row) return;
    shown = row;
    rows.forEach((r) => { r.classList.toggle('open', r === row); r.setAttribute('aria-expanded', String(r === row)); });
    const items = c.items.map((i) => {
      const b = button(i.name, i.id === current);
      b.addEventListener('click', () => { close(true); onPick(i.id); });
      return b;
    });
    if (!items.length && c.empty) {
      const b = button(c.empty.text);
      b.addEventListener('click', () => { close(); c.empty.run(); });
      items.push(b);
    }
    sub.replaceChildren(...items);
    sub.setAttribute('aria-label', c.name);
    if (!sub.isConnected) doc.body.append(sub);
    // beside the categories, on the side with room; level with the category it belongs to
    const m = main.getBoundingClientRect(), r = row.getBoundingClientRect(), w = sub.offsetWidth;
    const right = m.right + 4 + w <= win.innerWidth - 8, left = m.left - 4 - w >= 8;
    sub.style.left = (right ? m.right + 4 : left ? m.left - 4 - w : win.innerWidth - w - 8) + 'px';
    sub.style.top = Math.max(8, Math.min(r.top - 7, win.innerHeight - sub.offsetHeight - 8)) + 'px';
    sub.scrollTop = 0;
    sub.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  }

  const onKey = (e) => {
    e.stopPropagation(); // letters and Space must not play notes while the menu is open
    const inSub = sub.contains(doc.activeElement), list = [...(inSub ? sub : main).children], i = list.indexOf(doc.activeElement);
    const go = (el) => { el?.focus(); if (!inSub && rows.includes(el)) show(cats[rows.indexOf(el)], el); };
    if (e.key === 'ArrowDown') go(list[(i + 1) % list.length]);
    else if (e.key === 'ArrowUp') go(list[(i - 1 + list.length) % list.length]);
    else if (e.key === 'Home') go(list[0]);
    else if (e.key === 'End') go(list[list.length - 1]);
    else if (!inSub && (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ')) { if (i >= 0) show(cats[i], list[i]); (sub.querySelector('.cur') || sub.firstChild)?.focus(); }
    else if (inSub && e.key === 'ArrowLeft') shown.focus();
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') { close(true); return; }
    else return; // Enter / Space on a sound: the button's own click
    e.preventDefault();
  };
  main.addEventListener('keydown', onKey);
  sub.addEventListener('keydown', onKey);

  doc.body.append(main);
  const a = anchor.getBoundingClientRect();
  main.style.left = Math.max(8, Math.min(a.left, win.innerWidth - main.offsetWidth - 8)) + 'px';
  main.style.top = Math.max(8, Math.min(a.bottom + 4, win.innerHeight - main.offsetHeight - 8)) + 'px';
  doc.addEventListener('pointerdown', outside, true);
  win.addEventListener('resize', close);
  anchor.setAttribute('aria-expanded', 'true');
  shut = close;
  const at = Math.max(0, rows.findIndex((r) => r.classList.contains('cur')));
  rows[at].focus();
  show(cats[at], rows[at]);
}
