// Rotary knob: drag up/down, wheel, arrow keys, double-click to reset.
const A0 = -135, A1 = 135;

function arc(r, a0, a1) {
  const p = (a) => [24 + r * Math.sin((a * Math.PI) / 180), 24 - r * Math.cos((a * Math.PI) / 180)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export function knob({ label, value, min = 0, max = 1, def = value, fmt = (v) => Math.round(((v - min) / (max - min)) * 100), color, step, onInput, title }) {
  const el = document.createElement('div');
  el.className = 'knob';
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', label);
  el.setAttribute('aria-valuemin', min);
  el.setAttribute('aria-valuemax', max);
  if (title) el.title = title;
  if (color) el.style.setProperty('--k', color);
  el.innerHTML = `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="k-track" d="${arc(18, A0, A1)}"/><path class="k-val"/><circle class="k-cap" cx="24" cy="24" r="12"/><line class="k-ind" x1="24" y1="24" x2="24" y2="14"/></svg><span class="k-out"></span><span class="k-label">${label}</span>`;
  const val = el.querySelector('.k-val'), ind = el.querySelector('.k-ind'), out = el.querySelector('.k-out');
  let v = value;

  const render = () => {
    const f = (v - min) / (max - min);
    const a = A0 + f * (A1 - A0);
    const zero = min < 0 && max > 0 ? A0 + ((0 - min) / (max - min)) * (A1 - A0) : A0;
    val.setAttribute('d', Math.abs(a - zero) < 0.5 ? '' : arc(18, Math.min(zero, a), Math.max(zero, a)));
    ind.setAttribute('transform', `rotate(${a} 24 24)`);
    out.textContent = fmt(v);
    el.setAttribute('aria-valuenow', String(Math.round(v * 100) / 100));
    el.setAttribute('aria-valuetext', String(fmt(v)));
  };
  const set = (nv, emit = true) => {
    nv = Math.max(min, Math.min(max, nv));
    if (step) nv = Math.round(nv / step) * step;
    if (nv === v) return;
    v = nv;
    render();
    if (emit) onInput?.(v);
  };

  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, v };
    el.classList.add('active');
    el.focus();
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const range = max - min;
    set(drag.v + ((drag.y - e.clientY) / (e.shiftKey ? 600 : 160)) * range);
  });
  const end = () => { drag = null; el.classList.remove('active'); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', () => set(def));
  el.addEventListener('wheel', (e) => { e.preventDefault(); set(v - Math.sign(e.deltaY) * (step || (max - min) / 50)); }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const d = step || (max - min) / 50;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { set(v + d); e.preventDefault(); e.stopPropagation(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { set(v - d); e.preventDefault(); e.stopPropagation(); }
  });
  render();
  return { el, set: (nv) => set(nv, false) };
}
