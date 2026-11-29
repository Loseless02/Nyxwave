// Synth presets. osc: t=type, d=detune cents, o=octave shift, g=gain,
// uni=unison count, spread=unison detune cents, width=stereo spread,
// fm={ratio,index,decay,sus} turns the osc into an FM carrier.
// flt: f=cutoff, q, env=env amount Hz, a/d/s, kt=key tracking.
// amp: ADSR (kt: high notes decay sooner). vib: vibrato. lvl: loudness normaliser.
// pitch={amt,d}: start amt cents off, glide in. noise={g,a,d,s,f,q,kt}: band-passed noise
// (hammer, bow, breath). formants=[[freq,q,gain]]: vowel / instrument body peaks.
// Everything is synthesised: the acoustic ones are sketches of the real thing, not recordings.

export const PRESETS = {
  neonLead: {
    name: 'Neon Lead', cat: 'Melodi', lvl: 0.2,
    osc: [{ t: 'sawtooth', d: -8, g: 0.5 }, { t: 'sawtooth', d: 8, g: 0.5 }, { t: 'square', o: -1, g: 0.2 }],
    flt: { f: 1400, q: 3, env: 3200, a: 0.01, d: 0.4, s: 0.35 },
    amp: { a: 0.01, d: 0.3, s: 0.8, r: 0.3 }, vib: { rate: 5.2, depth: 14, delay: 0.3 },
  },
  pulseLead: {
    name: 'Retro Kare', cat: 'Melodi', lvl: 0.16,
    osc: [{ t: 'square', d: -5, g: 0.5 }, { t: 'square', d: 5, o: 1, g: 0.25 }],
    flt: { f: 2200, q: 1, env: 1500, a: 0.005, d: 0.25, s: 0.5 },
    amp: { a: 0.005, d: 0.2, s: 0.7, r: 0.2 }, vib: { rate: 6, depth: 10, delay: 0.2 },
  },
  glass: {
    name: 'Cam Çan', cat: 'Melodi', lvl: 0.28,
    osc: [{ t: 'sine', g: 0.8, fm: { ratio: 3.5, index: 5, decay: 0.8, sus: 0.2 } }, { t: 'sine', o: 1, g: 0.15 }],
    amp: { a: 0.002, d: 1.2, s: 0.15, r: 0.8 },
  },
  whistle: {
    name: 'Gece Flüt', cat: 'Melodi', lvl: 0.3,
    osc: [{ t: 'sine', g: 0.8 }, { t: 'triangle', o: 1, g: 0.12 }],
    amp: { a: 0.06, d: 0.2, s: 0.85, r: 0.25 }, vib: { rate: 5, depth: 18, delay: 0.15 },
  },
  brass: {
    name: 'Sıcak Brass', cat: 'Melodi', lvl: 0.17,
    osc: [{ t: 'sawtooth', d: -6, g: 0.5 }, { t: 'sawtooth', d: 6, g: 0.5 }],
    flt: { f: 500, q: 1.5, env: 2800, a: 0.09, d: 0.5, s: 0.5 },
    amp: { a: 0.05, d: 0.3, s: 0.85, r: 0.3 },
  },
  superSaw: {
    name: 'Süper Testere', cat: 'Pad', lvl: 0.1,
    osc: [{ t: 'sawtooth', uni: 7, spread: 28, width: 0.9, g: 1 }],
    flt: { f: 2600, q: 0.6 }, amp: { a: 0.35, d: 1, s: 0.9, r: 1.2 },
  },
  cloud: {
    name: 'Bulut Pad', cat: 'Pad', lvl: 0.15,
    osc: [{ t: 'triangle', d: -6, g: 0.6 }, { t: 'sawtooth', d: 7, g: 0.35, uni: 3, spread: 20, width: 0.8 }],
    flt: { f: 900, q: 0.8, env: 600, a: 1.2, d: 2, s: 0.5 }, amp: { a: 1.1, d: 1, s: 0.9, r: 2.2 },
  },
  strings: {
    name: 'Analog Yaylı', cat: 'Pad', lvl: 0.12,
    osc: [{ t: 'sawtooth', uni: 3, spread: 18, width: 0.7, g: 1 }],
    flt: { f: 1800, q: 0.5, env: 500, a: 0.5, d: 1, s: 0.6 },
    amp: { a: 0.45, d: 0.5, s: 0.9, r: 0.9 }, vib: { rate: 4.5, depth: 6, delay: 0.5 },
  },
  ep: {
    name: 'Elektrik Piyano', cat: 'Pad', lvl: 0.26,
    osc: [{ t: 'sine', g: 0.8, fm: { ratio: 1, index: 2.2, decay: 0.5, sus: 0.15 } }, { t: 'sine', o: 2, g: 0.06 }],
    amp: { a: 0.003, d: 1.4, s: 0.3, r: 0.5 },
  },
  sawBass: {
    name: 'Testere Bas', cat: 'Bas', lvl: 0.24,
    osc: [{ t: 'sawtooth', g: 0.6 }, { t: 'square', o: -1, g: 0.4 }],
    flt: { f: 260, q: 4, env: 1600, a: 0.004, d: 0.18, s: 0.15, kt: 0.2 },
    amp: { a: 0.004, d: 0.25, s: 0.75, r: 0.08 },
  },
  subBass: {
    name: 'Sub Bas', cat: 'Bas', lvl: 0.45,
    osc: [{ t: 'sine', g: 0.9 }, { t: 'triangle', o: 1, g: 0.15 }],
    amp: { a: 0.005, d: 0.2, s: 0.9, r: 0.1 },
  },
  reese: {
    name: 'Reese', cat: 'Bas', lvl: 0.19,
    osc: [{ t: 'sawtooth', d: -16, g: 0.5 }, { t: 'sawtooth', d: 16, g: 0.5 }, { t: 'sine', o: -1, g: 0.4 }],
    flt: { f: 500, q: 1.5, env: 300, a: 0.05, d: 0.4, s: 0.6 }, amp: { a: 0.01, d: 0.3, s: 0.9, r: 0.15 },
  },
  pluck: {
    name: 'Neon Pluck', cat: 'Arp', lvl: 0.21,
    osc: [{ t: 'sawtooth', d: -7, g: 0.5 }, { t: 'sawtooth', d: 7, g: 0.5 }],
    flt: { f: 500, q: 3, env: 5200, a: 0.002, d: 0.16, s: 0 }, amp: { a: 0.002, d: 0.32, s: 0, r: 0.25 },
  },
  crystal: {
    name: 'Kristal Arp', cat: 'Arp', lvl: 0.15,
    osc: [{ t: 'square', g: 0.6 }, { t: 'square', o: 1, d: 4, g: 0.3 }],
    flt: { f: 1500, q: 2, env: 4000, a: 0.002, d: 0.12, s: 0.1 }, amp: { a: 0.002, d: 0.25, s: 0.05, r: 0.2 },
  },
  marimba: {
    name: 'Dijital Marimba', cat: 'Arp', lvl: 0.34,
    osc: [{ t: 'sine', g: 0.9, fm: { ratio: 4, index: 3, decay: 0.08, sus: 0 } }],
    amp: { a: 0.002, d: 0.4, s: 0, r: 0.2 },
  },

  // ---- pianos
  piano: {
    name: 'Akustik Piyano', cat: 'Piyano', lvl: 0.26,
    osc: [{ t: 'triangle', d: -2, g: 0.5 }, { t: 'triangle', d: 2, g: 0.5 }, { t: 'sine', g: 0.35, fm: { ratio: 1, index: 1.6, decay: 0.25, sus: 0.05 } }, { t: 'sine', o: 1, g: 0.08 }],
    flt: { f: 2400, q: 0.5, env: 4000, a: 0.002, d: 0.5, s: 0.15, kt: 0.6 },
    amp: { a: 0.002, d: 4.5, s: 0, r: 0.35, kt: 0.6 },
    noise: { g: 0.12, d: 0.03, f: 2500, q: 0.8, kt: 0.5 },
  },
  feltPiano: {
    name: 'Yumuşak Piyano', cat: 'Piyano', lvl: 0.22,
    osc: [{ t: 'triangle', g: 0.6 }, { t: 'sine', g: 0.5, fm: { ratio: 1, index: 0.6, decay: 0.2, sus: 0 } }],
    flt: { f: 900, q: 0.4, env: 1200, a: 0.004, d: 0.3, s: 0.1, kt: 0.5 },
    amp: { a: 0.008, d: 3.5, s: 0, r: 0.5, kt: 0.5 },
    noise: { g: 0.05, d: 0.05, f: 1200, q: 0.6 },
  },
  ravePiano: {
    name: "80'ler Piyano", cat: 'Piyano', lvl: 0.3,
    osc: [{ t: 'sawtooth', d: -4, g: 0.3 }, { t: 'sawtooth', d: 4, g: 0.3 }, { t: 'sine', g: 0.5, fm: { ratio: 1, index: 3, decay: 0.15, sus: 0.1 } }, { t: 'square', o: 1, g: 0.08 }],
    flt: { f: 3000, q: 0.7, env: 5000, a: 0.002, d: 0.25, s: 0.2, kt: 0.4 },
    amp: { a: 0.002, d: 2.2, s: 0, r: 0.25, kt: 0.5 },
  },

  // ---- bowed and plucked strings
  violin: {
    name: 'Keman', cat: 'Yaylı', lvl: 0.26,
    osc: [{ t: 'sawtooth', g: 0.7 }, { t: 'sawtooth', d: 5, g: 0.3 }],
    flt: { f: 2600, q: 0.7, env: 1200, a: 0.1, d: 0.4, s: 0.4, kt: 0.5 },
    formants: [[450, 3, 0.9], [1100, 2, 0.5], [2700, 2.5, 0.8], [1600, 0.4, 0.5]],
    amp: { a: 0.08, d: 0.3, s: 0.9, r: 0.25 }, vib: { rate: 5.5, depth: 18, delay: 0.25 },
    noise: { g: 0.03, a: 0.05, d: 0.2, s: 0.6, f: 3500, q: 0.8 },
  },
  pizzicato: {
    name: 'Keman Pizzicato', cat: 'Yaylı', lvl: 0.42,
    osc: [{ t: 'sawtooth', g: 0.7 }, { t: 'triangle', g: 0.4 }],
    flt: { f: 700, q: 1, env: 3500, a: 0.002, d: 0.12, s: 0, kt: 0.5 },
    formants: [[450, 3, 0.9], [1100, 2, 0.5], [2700, 2.5, 0.6], [1600, 0.4, 0.5]],
    amp: { a: 0.002, d: 0.35, s: 0, r: 0.15, kt: 0.4 },
  },
  cello: {
    name: 'Çello', cat: 'Yaylı', lvl: 0.29,
    osc: [{ t: 'sawtooth', g: 0.7 }, { t: 'sawtooth', d: -4, g: 0.3 }],
    flt: { f: 1400, q: 0.7, env: 800, a: 0.12, d: 0.5, s: 0.4, kt: 0.4 },
    formants: [[220, 3, 0.9], [600, 2, 0.6], [1500, 0.5, 0.5], [2400, 3, 0.4]],
    amp: { a: 0.1, d: 0.3, s: 0.9, r: 0.35 }, vib: { rate: 5, depth: 14, delay: 0.3 },
    noise: { g: 0.025, a: 0.06, d: 0.25, s: 0.5, f: 2200, q: 0.8 },
  },

  // ---- voices: real recorded choirs, then synthesised "aa" vowels
  choirAah: { name: 'Koro (aaa)', cat: 'Koro & Opera', lvl: 0.6, multi: 'aah' },
  choirOoh: { name: 'Koro (uuu)', cat: 'Koro & Opera', lvl: 0.35, multi: 'ooh' },
  choirF: {
    name: 'Sentez koro (kadın)', cat: 'Koro & Opera', lvl: 0.75,
    osc: [{ t: 'sawtooth', uni: 5, spread: 14, width: 0.8, g: 1 }],
    flt: { f: 3200, q: 0.5 },
    formants: [[850, 6, 1], [1220, 8, 0.6], [2810, 10, 0.35]],
    amp: { a: 0.35, d: 0.5, s: 0.9, r: 0.6 }, vib: { rate: 4.8, depth: 8, delay: 0.3 },
    noise: { g: 0.02, a: 0.3, d: 0.5, s: 1, f: 3000, q: 0.7 },
  },
  choirM: {
    name: 'Sentez koro (erkek)', cat: 'Koro & Opera', lvl: 0.68,
    osc: [{ t: 'sawtooth', uni: 5, spread: 12, width: 0.8, g: 1 }],
    flt: { f: 2200, q: 0.5 },
    formants: [[730, 6, 1], [1090, 8, 0.6], [2440, 10, 0.3]],
    amp: { a: 0.4, d: 0.5, s: 0.9, r: 0.7 }, vib: { rate: 4.6, depth: 7, delay: 0.35 },
    noise: { g: 0.015, a: 0.3, d: 0.5, s: 1, f: 2500, q: 0.7 },
  },
  opera: {
    name: 'Opera (kadın)', cat: 'Koro & Opera', lvl: 0.64,
    osc: [{ t: 'sawtooth', g: 0.8 }, { t: 'triangle', g: 0.4 }],
    flt: { f: 4000, q: 0.5 },
    formants: [[900, 5, 1], [1400, 7, 0.5], [3000, 8, 0.55]],
    amp: { a: 0.12, d: 0.4, s: 0.95, r: 0.4 }, vib: { rate: 5.6, depth: 40, delay: 0.2 },
  },

  // ---- more synthwave
  laser: {
    name: 'Lazer Lead', cat: 'Melodi', lvl: 0.21,
    osc: [{ t: 'sawtooth', d: -10, g: 0.45 }, { t: 'sawtooth', d: 10, g: 0.45 }, { t: 'square', o: 1, g: 0.15 }],
    pitch: { amt: 700, d: 0.05 },
    flt: { f: 1800, q: 4, env: 3500, a: 0.005, d: 0.3, s: 0.4 },
    amp: { a: 0.005, d: 0.3, s: 0.8, r: 0.35 }, vib: { rate: 5.5, depth: 12, delay: 0.35 },
  },
  horizon: {
    name: 'Mor Ufuk', cat: 'Pad', lvl: 0.13,
    osc: [{ t: 'sawtooth', uni: 5, spread: 22, width: 0.9, g: 0.8 }, { t: 'square', o: -1, g: 0.25 }],
    flt: { f: 400, q: 2, env: 2600, a: 2.5, d: 3, s: 0.6 },
    amp: { a: 0.8, d: 1, s: 0.9, r: 2.5 },
  },
  outrunBass: {
    name: 'Outrun Bas', cat: 'Bas', lvl: 0.24,
    osc: [{ t: 'sawtooth', g: 0.7 }, { t: 'sawtooth', d: 12, g: 0.3 }, { t: 'sine', o: -1, g: 0.35 }],
    flt: { f: 180, q: 6, env: 2200, a: 0.003, d: 0.12, s: 0.08, kt: 0.3 },
    amp: { a: 0.003, d: 0.18, s: 0.6, r: 0.06 },
  },
  ghostBell: {
    name: 'Hayalet Çan', cat: 'Arp', lvl: 0.26,
    osc: [{ t: 'sine', g: 0.8, fm: { ratio: 1.41, index: 4, decay: 1.2, sus: 0.1 } }, { t: 'sine', o: 2, g: 0.1 }],
    pitch: { amt: -30, d: 0.1 },
    amp: { a: 0.003, d: 2, s: 0, r: 1 },
  },
};

export const PRESET_CATS = ['Melodi', 'Piyano', 'Yaylı', 'Koro & Opera', 'Pad', 'Bas', 'Arp'];

export const KITS = {
  '80s': { name: "80'ler", kick: [160, 48, 0.12, 0.5], snare: 0.18, gate: 0.55, hat: 7500, tone: 185 },
  lofi: { name: 'Lo-fi', kick: [120, 50, 0.1, 0.35], snare: 0.14, gate: 0.08, hat: 5200, tone: 160 },
  electro: { name: 'Elektro', kick: [210, 55, 0.07, 0.32], snare: 0.12, gate: 0.3, hat: 9000, tone: 220 },
};
