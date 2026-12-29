// Small canvas helpers shared by the note area and the drum grid.
export const FONT = '"Bahnschrift", "Segoe UI Variable Text", "Segoe UI", sans-serif';

const rgbCache = new Map();
export function rgba(hex, a) {
  let c = rgbCache.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
    rgbCache.set(hex, c);
  }
  return `rgba(${c},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

export function roundRect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
