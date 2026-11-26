// "Sahne": top-down view of the listener's head. Every channel is a dot you drag to
// decide where it sounds from (front/back, left/right); height and 8D orbit per channel.

const FONT = '"Bahnschrift", "Segoe UI", sans-serif';

export function sceneView(app, { onChange }) {
  const cv = document.createElement('canvas');
  cv.className = 'scene-cv';
  cv.setAttribute('aria-label', 'Sahne: kanal noktalarını sürükleyerek sesin nereden geleceğini seç');
  let drag = null, dragTwin = false, hover = null, geo = null;

  const tracks = () => app.p.tracks;
  const dims = () => {
    const pw = cv.parentElement?.clientWidth || 0;
    const w = Math.max(220, pw || geo?.w || 300);
    const h = Math.round(Math.min(w * 0.82, 320));
    return { w, h, cx: w / 2, cy: h / 2, R: Math.min(w, h) / 2 - 26 };
  };
  const toXY = (t) => ({ x: geo.cx + t.pos.x * geo.R, y: geo.cy + t.pos.z * geo.R });

  function render() {
    geo = dims();
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(geo.w * dpr) || cv.height !== Math.round(geo.h * dpr)) {
      cv.width = Math.round(geo.w * dpr); cv.height = Math.round(geo.h * dpr);
      cv.style.width = geo.w + 'px'; cv.style.height = geo.h + 'px';
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, geo.w, geo.h);
    const { cx, cy, R } = geo;
    // room rings
    for (const f of [1, 0.66, 0.33]) {
      g.strokeStyle = `rgba(255,255,255,${f === 1 ? 0.1 : 0.05})`;
      g.lineWidth = 1;
      g.beginPath(); g.arc(cx, cy, R * f, 0, Math.PI * 2); g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,0.04)';
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    g.fillStyle = '#6f6a88';
    g.font = `600 10px ${FONT}`;
    g.textAlign = 'center';
    g.fillText('ÖN', cx, cy - R - 10);
    g.fillText('ARKA', cx, cy + R + 18);
    g.textAlign = 'right'; g.fillText('SOL', cx - R - 6, cy + 4);
    g.textAlign = 'left'; g.fillText('SAĞ', cx + R + 6, cy + 4);
    g.textAlign = 'center';

    // listener: transparent head + headphones (top view, facing up)
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.fillStyle = 'rgba(255,255,255,0.04)';
    g.lineWidth = 1.5;
    g.beginPath(); g.ellipse(cx, cy, 15, 18, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(cx - 4, cy - 17); g.lineTo(cx, cy - 23); g.lineTo(cx + 4, cy - 17); g.stroke();
    g.beginPath(); g.arc(cx, cy, 21, Math.PI * 1.08, Math.PI * 1.92); g.stroke(); // headband
    for (const s of [-1, 1]) {
      g.beginPath();
      g.roundRect(cx + s * 19 - 4, cy - 9, 8, 18, 4);
      g.fillStyle = 'rgba(255,79,176,0.25)'; g.fill(); g.stroke();
    }

    // dots
    const sel = app.ui.active;
    for (const t of tracks()) {
      const { x, y } = toXY(t);
      if (t.orbit > 0.001) {
        g.setLineDash([2, 4]);
        g.strokeStyle = t.color + '66';
        g.beginPath(); g.arc(cx, cy, Math.max(0.32, Math.hypot(t.pos.x, t.pos.z)) * R, 0, Math.PI * 2); g.stroke();
        g.setLineDash([]);
      }
      const r = 8 + t.pos.y * 3 + (t.id === sel ? 2 : 0);
      g.globalAlpha = t.mute ? 0.35 : 1;
      if (t.mirror && Math.abs(t.pos.x) > 0.03) {
        // the mirrored twin: same sound, other ear
        const tx = cx - t.pos.x * R;
        g.strokeStyle = t.color + '55'; g.lineWidth = 1; g.setLineDash([2, 3]);
        g.beginPath(); g.moveTo(x, y); g.lineTo(tx, y); g.stroke(); g.setLineDash([]);
        g.fillStyle = t.color + '22';
        g.beginPath(); g.arc(tx, y, r + 5, 0, Math.PI * 2); g.fill();
        g.strokeStyle = t.color; g.lineWidth = 2;
        g.beginPath(); g.arc(tx, y, r - 1, 0, Math.PI * 2); g.stroke();
      }
      g.fillStyle = t.color + '33';
      g.beginPath(); g.arc(x, y, r + 7, 0, Math.PI * 2); g.fill();
      g.fillStyle = t.color;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      if (t.id === sel || hover === t.id) {
        g.strokeStyle = '#fff'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(x, y, r + 3, 0, Math.PI * 2); g.stroke();
      }
      g.fillStyle = '#e9e6f5';
      g.font = `600 11px ${FONT}`;
      g.fillText(t.name + (t.pos.y > 0.25 ? ' ↑' : t.pos.y < -0.25 ? ' ↓' : ''), x, y - r - 6);
      g.globalAlpha = 1;
    }
  }

  const hit = (e) => {
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, bd = 20, twin = false;
    for (const t of tracks()) {
      const p = toXY(t), d = Math.hypot(p.x - mx, p.y - my);
      if (d < bd) { bd = d; best = t; twin = false; }
      if (t.mirror) {
        const dt = Math.hypot(geo.cx - t.pos.x * geo.R - mx, p.y - my);
        if (dt < bd) { bd = dt; best = t; twin = true; }
      }
    }
    return { t: best, twin, mx, my };
  };
  const place = (t, mx, my, twin) => {
    if (twin) mx = 2 * geo.cx - mx; // dragging the twin moves its partner the opposite way
    let x = (mx - geo.cx) / geo.R, z = (my - geo.cy) / geo.R;
    const d = Math.hypot(x, z);
    if (d > 1) { x /= d; z /= d; }
    t.pos.x = Math.round(x * 100) / 100;
    t.pos.z = Math.round(z * 100) / 100;
  };
  cv.addEventListener('pointerdown', (e) => {
    const { t, twin } = hit(e);
    if (!t) return;
    try { cv.setPointerCapture(e.pointerId); } catch { /* */ }
    drag = t;
    dragTwin = twin;
    app.selectTrack(t.id);
    render();
  });
  cv.addEventListener('pointermove', (e) => {
    if (drag) { const { mx, my } = hit(e); place(drag, mx, my, dragTwin); onChange(); render(); return; }
    const h = hit(e).t?.id ?? null;
    if (h !== hover) { hover = h; cv.style.cursor = h ? 'grab' : 'default'; render(); }
  });
  const end = () => { if (drag) { drag = null; onChange(true); } };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);

  return { el: cv, render };
}

// Positions matching "melody behind, drums close, bass from above".
export const ROOM_PRESET = {
  lead: { x: 0, y: 0.15, z: 0.55 }, pad: { x: 0.6, y: 0.1, z: 0.35, mirror: true }, bass: { x: 0.3, y: 0.7, z: 0, mirror: true },
  arp: { x: 0.45, y: 0.2, z: 0.1 }, drums: { x: 0, y: -0.1, z: -0.35 }, voice: { x: 0, y: 0, z: -0.55 },
  smp: { x: -0.5, y: 0, z: -0.1 },
};
