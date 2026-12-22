// Synthwave backdrop for the lines view: a striped sun, a perspective grid rolling toward
// you on the beat, stars, a bass glow and sparks. Kick, snare, hats and bass drive it.

const rnd = (() => { let s = 1337; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
const STARS = Array.from({ length: 90 }, () => ({ x: rnd(), y: rnd() * 0.92, r: rnd() * 1.3 + 0.3, tw: rnd() * 6.28, hot: 0 }));

export class Ambient {
  constructor() {
    this.kick = 0; this.snare = 0; this.hat = 0; this.bass = 0; this.tom = 0;
    this.sparks = [];
    this.last = performance.now();
    this.drift = 0; // stars slide by while it plays, near ones faster
    this.scan = null;
  }

  trigger(kind) {
    if (kind === 'kick') this.kick = 1;
    else if (kind === 'snare' || kind === 'clap') this.snare = 1;
    else if (kind === 'hat' || kind === 'open') {
      this.hat = kind === 'open' ? 1 : Math.max(this.hat, 0.6);
      for (let i = 0; i < (kind === 'open' ? 10 : 4); i++) STARS[Math.floor(rnd() * STARS.length)].hot = 1;
    } else if (kind === 'tom') this.tom = 1;
  }

  spark(x, y, color, n = 6, power = 1) {
    for (let i = 0; i < n && this.sparks.length < 260; i++) {
      const a = Math.PI * (0.65 + rnd() * 0.7), v = (40 + rnd() * 90) * power;
      this.sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, life: 1, decay: 0.9 + rnd() * 1.2, color, r: 0.8 + rnd() * 1.4 });
    }
  }

  get busy() { return this.sparks.length > 0 || this.kick > 0.01 || this.snare > 0.01 || this.hat > 0.01; }

  step(level) {
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const k = (rate) => Math.exp(-dt * rate);
    this.drift += dt * 0.006;
    this.kick *= k(7); this.snare *= k(9); this.hat *= k(12); this.tom *= k(6);
    this.bass += ((level ?? 0) - this.bass) * Math.min(1, dt * 10);
    for (const s of STARS) s.hot *= k(5);
    for (const p of this.sparks) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 40 * dt; p.vx *= k(1.5);
      p.life -= dt * p.decay;
    }
    this.sparks = this.sparks.filter((p) => p.life > 0);
  }

  scanPattern(g) {
    if (this.scan) return this.scan;
    const c = new OffscreenCanvas(4, 3), x = c.getContext('2d');
    x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, 2, 4, 1);
    this.scan = g.createPattern(c, 'repeat');
    return this.scan;
  }

  // area = {x, y, w, h}; beat = position in beats (moves the floor); I = intensity 0..1
  draw(g, area, beat, playing, I, colors) {
    const { x, y, w, h } = area;
    if (w <= 0 || h <= 0) return; // canvas not laid out yet (or squeezed by the header)
    const hz = y + h * 0.58; // horizon
    const kick = this.kick * I, snare = this.snare * I;

    // sky
    const sky = g.createLinearGradient(0, y, 0, hz);
    sky.addColorStop(0, '#07060d');
    sky.addColorStop(0.65, `rgba(40,10,62,${0.55 * I})`);
    sky.addColorStop(1, `rgba(110,20,110,${(0.45 + 0.25 * kick) * I})`);
    g.fillStyle = sky;
    g.fillRect(x, y, w, hz - y);

    // stars, twinkling with the hats
    const t = performance.now() / 1000;
    for (const s of STARS) {
      const a = (0.18 + 0.15 * Math.sin(t * 1.7 + s.tw) + 0.8 * s.hot) * I;
      if (a < 0.03) continue;
      g.fillStyle = `rgba(255,235,255,${Math.min(1, a)})`;
      const sx = x + ((s.x - this.drift * s.r) % 1 + 1) % 1 * w, sy = y + s.y * (hz - y) * 0.9;
      g.fillRect(sx, sy, s.r + s.hot * 1.2, s.r + s.hot * 1.2);
    }

    // striped sun on the horizon, breathing with the kick and the bass
    const sx = x + w * 0.62, R = Math.min(w, h) * (0.2 + 0.012 * kick + 0.02 * this.bass * I);
    const glow = g.createRadialGradient(sx, hz, R * 0.4, sx, hz, R * 2.2);
    glow.addColorStop(0, `rgba(255,80,170,${(0.22 + 0.25 * kick) * I})`);
    glow.addColorStop(1, 'rgba(255,80,170,0)');
    g.fillStyle = glow;
    g.fillRect(sx - R * 2.2, hz - R * 2.2, R * 4.4, R * 2.2);
    g.save();
    g.beginPath(); g.arc(sx, hz, R, Math.PI, 0); g.closePath(); g.clip();
    const sun = g.createLinearGradient(0, hz - R, 0, hz);
    sun.addColorStop(0, `rgba(255,214,102,${0.75 * I})`);
    sun.addColorStop(0.55, `rgba(255,110,120,${0.7 * I})`);
    sun.addColorStop(1, `rgba(255,50,170,${0.65 * I})`);
    g.fillStyle = sun;
    g.fillRect(sx - R, hz - R, R * 2, R);
    g.fillStyle = '#100820';
    for (let i = 0; i < 7; i++) {
      const by = hz - R * 0.5 + i * R * 0.075, bh = 1 + i * (R * 0.014);
      g.fillRect(sx - R, by, R * 2, bh);
    }
    g.restore();

    // floor: perspective grid rolling toward the viewer, one line per beat
    const floorH = y + h - hz;
    const fl = g.createLinearGradient(0, hz, 0, y + h);
    fl.addColorStop(0, `rgba(30,6,40,${0.9 * I})`);
    fl.addColorStop(1, '#07060d');
    g.fillStyle = fl;
    g.fillRect(x, hz, w, floorH);
    const phase = playing ? beat % 1 : 0;
    const lineA = (0.16 + 0.35 * kick) * I;
    g.lineWidth = 1;
    for (let i = 0; i < 16; i++) {
      const tt = (i + phase) / 16, yy = hz + floorH * tt * tt;
      g.strokeStyle = `rgba(255,70,200,${lineA * (0.25 + tt)})`;
      g.beginPath(); g.moveTo(x, yy); g.lineTo(x + w, yy); g.stroke();
    }
    for (let j = -14; j <= 14; j++) {
      const bx = sx + j * w * 0.11;
      g.strokeStyle = `rgba(255,70,200,${lineA * 0.7})`;
      g.beginPath(); g.moveTo(sx + j * w * 0.006, hz); g.lineTo(bx, y + h); g.stroke();
    }
    g.fillStyle = `rgba(255,120,220,${(0.35 + 0.4 * kick) * I})`;
    g.fillRect(x, hz - 0.5, w, 1.5); // horizon line

    // bass: a warm glow rising from the floor
    if (this.bass > 0.02) {
      const bg = g.createLinearGradient(0, y + h, 0, y + h - h * 0.45);
      bg.addColorStop(0, rgbaOf(colors.bass, Math.min(0.45, this.bass * 0.8) * I));
      bg.addColorStop(1, rgbaOf(colors.bass, 0));
      g.fillStyle = bg;
      g.fillRect(x, y + h - h * 0.45, w, h * 0.45);
    }

    // snare / clap: a quick flash
    if (snare > 0.02) { g.fillStyle = `rgba(255,210,255,${0.07 * snare})`; g.fillRect(x, y, w, h); }
    if (this.tom > 0.02) { g.fillStyle = `rgba(120,200,255,${0.05 * this.tom * I})`; g.fillRect(x, hz, w, floorH); }

    // CRT scanlines
    g.fillStyle = this.scanPattern(g);
    g.globalAlpha = 0.5 * I;
    g.fillRect(x, y, w, h);
    g.globalAlpha = 1;
  }

  // sparks are drawn above the lines
  drawSparks(g) {
    for (const p of this.sparks) {
      g.fillStyle = rgbaOf(p.color, Math.max(0, p.life) * 0.9);
      g.fillRect(p.x, p.y, p.r, p.r);
    }
  }
}

const cache = new Map();
function rgbaOf(hex, a) {
  let c = cache.get(hex);
  if (!c) { const n = parseInt(hex.slice(1), 16); c = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`; cache.set(hex, c); }
  return `rgba(${c},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}
