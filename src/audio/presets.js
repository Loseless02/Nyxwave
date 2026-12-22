// Presets. osc: t=type (or h=harmonic levels, pw=pulse width), d=detune cents, o=octave shift,
// g=gain, uni=unison count, spread=unison detune cents, width=stereo spread,
// fm={ratio,index,decay,sus} turns the osc into an FM carrier.
// flt: t=type (lowpass), f=cutoff, q, env=env amount Hz, a/d/s, kt=key tracking.
// amp: ADSR (kt: high notes decay sooner). vib: vibrato. lvl: loudness normaliser.
// pitch={amt,d}: start amt cents off, glide in. noise={g,a,d,s,f,q,kt}: band-passed noise
// (hammer, bow, breath). formants=[[freq,q,gain]]: vowel / instrument body peaks.
// mod=[{to,w,rate|sync,depth,delay}]: movement of filter, level or pitch. fold: wave folding.
// multi: a recorded instrument (zones.js), a / r = its attack and release in seconds.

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
    name: 'Elektrik Piyano', cat: 'Piyano', lvl: 0.26,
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
    name: 'Dijital Marimba', cat: 'Çan & Vurmalı', lvl: 0.34,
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
    name: 'Hayalet Çan', cat: 'Çan & Vurmalı', lvl: 0.26,
    osc: [{ t: 'sine', g: 0.8, fm: { ratio: 1.41, index: 4, decay: 1.2, sus: 0.1 } }, { t: 'sine', o: 2, g: 0.1 }],
    pitch: { amt: -30, d: 0.1 },
    amp: { a: 0.003, d: 2, s: 0, r: 1 },
  },

  // ---- leads with a character of their own
  acid: {
    name: 'Asit 303', cat: 'Melodi', lvl: 0.11,
    osc: [{ t: 'sawtooth', g: 0.9 }],
    flt: { f: 260, q: 17, env: 3600, a: 0.003, d: 0.22, s: 0.05, kt: 0.4 }, amp: { a: 0.003, d: 0.3, s: 0.6, r: 0.06 },
  },
  hoover: {
    name: 'Süpürge (Hoover)', cat: 'Melodi', lvl: 0.2,
    osc: [{ pw: 0.2, d: -22, g: 0.4 }, { pw: 0.3, d: 20, g: 0.4 }, { t: 'sawtooth', o: 1, uni: 3, spread: 30, width: 0.8, g: 0.5 }, { pw: 0.25, o: -1, g: 0.45 }],
    pitch: { amt: -500, d: 0.16 }, flt: { f: 4200, q: 0.6 }, amp: { a: 0.01, d: 0.3, s: 0.9, r: 0.2 }, vib: { rate: 6.5, depth: 22, delay: 0.1 },
  },
  metalLead: {
    name: 'Metal Lead', cat: 'Melodi', lvl: 0.24, fold: 1,
    osc: [{ t: 'sine', g: 0.75 }, { t: 'sine', d: 4, o: 1, g: 0.2 }],
    amp: { a: 0.01, d: 0.7, s: 0.45, r: 0.15 }, vib: { rate: 5.2, depth: 14, delay: 0.3 },
  },
  theremin: {
    name: 'Theremin', cat: 'Melodi', lvl: 0.2,
    osc: [{ h: [1, 0.16, 0.05], g: 0.9 }], pitch: { amt: -160, d: 0.18 },
    amp: { a: 0.09, d: 0.2, s: 0.95, r: 0.3 }, vib: { rate: 6.2, depth: 48, delay: 0.05 },
  },
  talkbox: {
    name: 'Konuşan Robot', cat: 'Melodi', lvl: 0.93,
    osc: [{ t: 'sawtooth', g: 0.7 }, { pw: 0.12, g: 0.4 }],
    flt: { t: 'bandpass', f: 900, q: 3.5, kt: 0 }, formants: [[640, 5, 1], [1700, 6, 0.9], [2500, 8, 0.5], [900, 0.3, 0.2]],
    mod: [{ to: 'flt', w: 'triangle', sync: 1, depth: 1500 }], amp: { a: 0.01, d: 0.3, s: 0.9, r: 0.1 },
  },
  reedPulse: {
    name: 'İnce Darbe', cat: 'Melodi', lvl: 0.4,
    osc: [{ pw: 0.06, g: 0.8 }], flt: { f: 7000, q: 0.5 }, amp: { a: 0.006, d: 0.4, s: 0.7, r: 0.12 }, vib: { rate: 5.6, depth: 12, delay: 0.3 },
  },
  fifths: {
    name: 'Beşli Lead', cat: 'Melodi', lvl: 0.19,
    osc: [{ t: 'sawtooth', g: 0.5 }, { t: 'sawtooth', o: 7 / 12, d: 4, g: 0.45 }, { t: 'square', o: -1, g: 0.25 }],
    flt: { f: 900, q: 2, env: 3800, a: 0.02, d: 0.5, s: 0.4 }, amp: { a: 0.01, d: 0.3, s: 0.85, r: 0.25 },
  },

  // ---- 8-bit: raw waves, no filter
  chipSquare: { name: 'Konsol Kare', cat: '8-bit', lvl: 0.21, osc: [{ pw: 0.5, g: 0.8 }], amp: { a: 0.001, d: 0.1, s: 0.85, r: 0.03 }, vib: { rate: 6, depth: 16, delay: 0.25 } },
  chipThin: { name: 'Konsol İnce', cat: '8-bit', lvl: 0.5, osc: [{ pw: 0.125, g: 0.8 }], amp: { a: 0.001, d: 0.18, s: 0.35, r: 0.04 } },
  chipBass: { name: 'Konsol Bas', cat: '8-bit', lvl: 0.34, osc: [{ h: [1, 0, -0.111, 0, 0.04, 0, -0.0204, 0, 0.0123, 0, -0.0083, 0, 0.05, 0, 0.04], g: 0.9 }], amp: { a: 0.001, d: 0.1, s: 0.95, r: 0.03 } },
  chipFlutter: { name: 'Konsol Arpej', cat: '8-bit', lvl: 0.29, osc: [{ pw: 0.25, g: 0.8, d: 600 }], mod: [{ to: 'pitch', w: 'square', rate: 15, depth: 600 }], amp: { a: 0.001, d: 0.5, s: 0.4, r: 0.05 } },
  chipCoin: { name: 'Jeton', cat: '8-bit', lvl: 0.34, osc: [{ pw: 0.5, g: 0.7 }], pitch: { amt: -500, d: 0.05 }, amp: { a: 0.001, d: 0.55, s: 0, r: 0.1 } },
  chipNoise: { name: 'Bozuk Kartuş', cat: '8-bit', lvl: 0.19, fold: 2, osc: [{ pw: 0.5, g: 0.5, fm: { ratio: 0.5, index: 2.5, decay: 0.3, sus: 0.4 } }], amp: { a: 0.001, d: 0.3, s: 0.5, r: 0.04 } },

  // ---- organs, accordion
  jazzOrgan: {
    name: 'Caz Orgu', cat: 'Org & Akordeon', lvl: 0.27,
    osc: [{ o: -1, h: [0.9, 1, 0.8, 0.12, 0, 0, 0, 0.1], g: 0.8 }], noise: { g: 0.12, d: 0.02, f: 2400, q: 1 },
    mod: [{ to: 'amp', rate: 6.4, depth: 0.22 }, { to: 'pitch', rate: 6.4, depth: 7 }], amp: { a: 0.004, d: 0.1, s: 1, r: 0.05 },
  },
  houseOrgan: {
    name: 'House Orgu', cat: 'Org & Akordeon', lvl: 0.35,
    osc: [{ h: [1, 0.7, 0.35, 0, 0, 0.2], g: 0.8 }, { t: 'sine', o: -1, g: 0.35 }], noise: { g: 0.2, d: 0.015, f: 3000, q: 0.8 },
    amp: { a: 0.002, d: 0.22, s: 0.25, r: 0.08 },
  },
  rockOrgan: { name: 'Rock Orgu', cat: 'Org & Akordeon', lvl: 0.39, multi: 'rockorg', a: 0.005, r: 0.12 },
  churchOrgan: { name: 'Kilise Orgu', cat: 'Org & Akordeon', lvl: 0.35, multi: 'church', a: 0.03, r: 0.7 },
  accordion: { name: 'Akordeon', cat: 'Org & Akordeon', lvl: 0.35, multi: 'accordion', a: 0.03, r: 0.18 },
  harmonica: { name: 'Mızıka', cat: 'Org & Akordeon', lvl: 0.26, multi: 'harmonica', a: 0.02, r: 0.12 },
  bagpipe: { name: 'Gayda', cat: 'Org & Akordeon', lvl: 0.27, multi: 'bagpipe', a: 0.02, r: 0.15 },

  // ---- recorded keyboards
  grand: { name: 'Kuyruklu Piyano (kayıt)', cat: 'Piyano', lvl: 0.44, multi: 'grand', a: 0.002, r: 0.35 },
  rhodes: { name: 'Rhodes', cat: 'Piyano', lvl: 0.3, multi: 'rhodes', a: 0.002, r: 0.25 },
  clavinet: { name: 'Klavinet (funk)', cat: 'Piyano', lvl: 0.48, multi: 'clav', a: 0.002, r: 0.08 },
  harpsichord: { name: 'Klavsen', cat: 'Piyano', lvl: 0.39, multi: 'harpsi', a: 0.002, r: 0.2 },

  // ---- guitars and other plucked strings
  nylon: { name: 'Klasik Gitar', cat: 'Gitar & Telli', lvl: 0.44, multi: 'nylon', a: 0.002, r: 0.3 },
  steel: { name: 'Akustik Gitar', cat: 'Gitar & Telli', lvl: 0.44, multi: 'steel', a: 0.002, r: 0.3 },
  cleanGtr: { name: 'Elektro Gitar (temiz)', cat: 'Gitar & Telli', lvl: 0.46, multi: 'clean', a: 0.002, r: 0.25 },
  distGtr: { name: 'Elektro Gitar (distorsiyon)', cat: 'Gitar & Telli', lvl: 0.23, multi: 'dist', a: 0.002, r: 0.15 },
  muteGtr: { name: 'Susturulmuş Gitar', cat: 'Gitar & Telli', lvl: 0.72, multi: 'mute', a: 0.002, r: 0.12 },
  banjo: { name: 'Banjo', cat: 'Gitar & Telli', lvl: 0.53, multi: 'banjo', a: 0.002, r: 0.4 },
  sitar: { name: 'Sitar', cat: 'Gitar & Telli', lvl: 0.44, multi: 'sitar', a: 0.002, r: 0.8 },
  koto: { name: 'Koto', cat: 'Gitar & Telli', lvl: 0.59, multi: 'koto', a: 0.002, r: 0.8 },
  harp: { name: 'Arp (gerçek)', cat: 'Gitar & Telli', lvl: 0.37, multi: 'harp', a: 0.002, r: 1.2 },
  santur: { name: 'Santur', cat: 'Gitar & Telli', lvl: 0.55, multi: 'santur', a: 0.002, r: 0.8 },

  // ---- recorded strings
  violinRec: { name: 'Solo Keman (kayıt)', cat: 'Yaylı', lvl: 0.25, multi: 'violin', a: 0.05, r: 0.25 },
  celloRec: { name: 'Solo Çello (kayıt)', cat: 'Yaylı', lvl: 0.28, multi: 'cello', a: 0.06, r: 0.3 },
  ensemble: { name: 'Orkestra Yaylıları', cat: 'Yaylı', lvl: 0.38, multi: 'ensemble', a: 0.25, r: 0.9 },
  pizzRec: { name: 'Orkestra Pizzicato', cat: 'Yaylı', lvl: 0.46, multi: 'pizz', a: 0.002, r: 0.4 },

  // ---- winds and brass
  trumpet: { name: 'Trompet', cat: 'Üflemeli', lvl: 0.55, multi: 'trumpet', a: 0.012, r: 0.14 },
  muteTrumpet: { name: 'Sürdinli Trompet', cat: 'Üflemeli', lvl: 0.4, multi: 'mutetpt', a: 0.012, r: 0.14 },
  trombone: { name: 'Trombon', cat: 'Üflemeli', lvl: 0.27, multi: 'trombone', a: 0.015, r: 0.18 },
  horn: { name: 'Korno', cat: 'Üflemeli', lvl: 0.37, multi: 'horn', a: 0.03, r: 0.35 },
  brassSection: { name: 'Nefesli Grubu', cat: 'Üflemeli', lvl: 0.44, multi: 'brass', a: 0.008, r: 0.25 },
  altoSax: { name: 'Alto Saksafon', cat: 'Üflemeli', lvl: 0.3, multi: 'altosax', a: 0.012, r: 0.15 },
  tenorSax: { name: 'Tenor Saksafon', cat: 'Üflemeli', lvl: 0.35, multi: 'tenorsax', a: 0.012, r: 0.15 },
  flute: { name: 'Flüt', cat: 'Üflemeli', lvl: 0.31, multi: 'flute', a: 0.02, r: 0.2 },
  clarinet: { name: 'Klarnet', cat: 'Üflemeli', lvl: 0.29, multi: 'clarinet', a: 0.015, r: 0.15 },
  oboe: { name: 'Obua', cat: 'Üflemeli', lvl: 0.22, multi: 'oboe', a: 0.015, r: 0.18 },
  panFlute: { name: 'Pan Flüt', cat: 'Üflemeli', lvl: 0.26, multi: 'panflute', a: 0.01, r: 0.15 },
  shakuhachi: { name: 'Şakuhaçi', cat: 'Üflemeli', lvl: 0.22, multi: 'shaku', a: 0.01, r: 0.25 },
  ocarina: { name: 'Okarina', cat: 'Üflemeli', lvl: 0.24, multi: 'ocarina', a: 0.015, r: 0.15 },
  whistleRec: { name: 'Islık', cat: 'Üflemeli', lvl: 0.17, multi: 'whistle', a: 0.015, r: 0.2 },
  zurna: { name: 'Zurna', cat: 'Üflemeli', lvl: 0.26, multi: 'zurna', a: 0.01, r: 0.12 },

  // ---- pads that move
  gatePad: {
    name: 'Kesik Pad', cat: 'Pad', lvl: 0.21,
    osc: [{ t: 'sawtooth', uni: 5, spread: 20, width: 0.9, g: 1 }], flt: { f: 3200, q: 1.2 },
    mod: [{ to: 'amp', w: 'square', sync: 2, depth: 1 }], amp: { a: 0.02, d: 1, s: 1, r: 0.3 },
  },
  sweepPad: {
    name: 'Süpüren Pad', cat: 'Pad', lvl: 0.87,
    osc: [{ t: 'sawtooth', uni: 3, spread: 24, width: 0.9, g: 0.8 }, { t: 'sawtooth', o: -1, g: 0.4 }],
    flt: { t: 'bandpass', f: 900, q: 3, kt: 0.2 }, mod: [{ to: 'flt', w: 'triangle', sync: 0.125, depth: 2300 }], amp: { a: 0.5, d: 1, s: 1, r: 1.6 },
  },
  icePad: {
    name: 'Buz Pad', cat: 'Pad', lvl: 0.25,
    osc: [{ t: 'sine', d: -5, g: 0.5, fm: { ratio: 2.01, index: 1.4, decay: 4, sus: 0.5 } }, { t: 'sine', d: 6, o: 1, g: 0.35, fm: { ratio: 3.02, index: 0.9, decay: 3, sus: 0.3 } }, { t: 'sine', o: 2, d: 9, g: 0.14 }],
    amp: { a: 1.2, d: 1, s: 0.95, r: 2.6 }, mod: [{ to: 'amp', rate: 0.7, depth: 0.35 }],
  },
  breathPad: {
    name: 'Cam Nefes', cat: 'Pad', lvl: 0.27,
    osc: [{ h: [1, 0, 0.12], g: 0.45 }, { t: 'sine', o: 1, g: 0.15 }], noise: { g: 1.3, a: 0.6, d: 1, s: 0.9, f: 1050, q: 9, kt: 1 },
    amp: { a: 0.7, d: 1, s: 0.95, r: 1.8 }, vib: { rate: 4, depth: 8, delay: 0.6 },
  },
  tapePad: {
    name: 'Kaset Pad', cat: 'Pad', lvl: 0.25,
    osc: [{ t: 'triangle', g: 0.6 }, { t: 'triangle', o: 1, d: 6, g: 0.3 }, { pw: 0.3, g: 0.12 }], flt: { f: 1100, q: 0.6 },
    mod: [{ to: 'pitch', rate: 0.6, depth: 26 }, { to: 'pitch', w: 'triangle', rate: 7.3, depth: 5 }], noise: { g: 0.035, a: 0.3, d: 1, s: 1, f: 4200, q: 0.4 },
    amp: { a: 0.25, d: 1, s: 0.9, r: 1 },
  },
  deepSpace: {
    name: 'Derin Uzay', cat: 'Pad', lvl: 0.15,
    osc: [{ t: 'sawtooth', o: -1, d: -9, g: 0.5 }, { t: 'sawtooth', o: -1, d: 9, g: 0.5 }, { t: 'sine', o: -2, g: 0.5 }, { t: 'sine', o: 7 / 12, g: 0.12 }],
    flt: { f: 300, q: 5, kt: 0.1 }, mod: [{ to: 'flt', rate: 0.13, depth: 1700 }], amp: { a: 1.5, d: 1, s: 1, r: 3 },
  },

  // ---- basses
  bass808: { name: '808', cat: 'Bas', lvl: 0.38, osc: [{ t: 'sine', g: 1 }, { h: [0, 0.3, 0.12], g: 0.25 }], pitch: { amt: 1400, d: 0.05 }, amp: { a: 0.002, d: 2.6, s: 0, r: 0.25 } },
  wobble: {
    name: 'Wobble (dubstep)', cat: 'Bas', lvl: 0.18,
    osc: [{ t: 'sawtooth', d: -8, g: 0.5 }, { pw: 0.35, d: 8, g: 0.5 }, { t: 'sine', o: -1, g: 0.5 }],
    flt: { f: 420, q: 9, kt: 0.1 }, mod: [{ to: 'flt', sync: 2, depth: 2600 }], amp: { a: 0.004, d: 0.3, s: 0.95, r: 0.08 },
  },
  growl: {
    name: 'Hırlayan Bas', cat: 'Bas', lvl: 0.47, fold: 1.4,
    osc: [{ t: 'sine', g: 0.7, fm: { ratio: 0.5, index: 1.5, decay: 1, sus: 0.8 } }, { t: 'sine', o: -1, g: 0.4 }],
    formants: [[380, 4, 1], [1150, 5, 0.9], [200, 0.5, 0.5]], mod: [{ to: 'amp', sync: 4, depth: 0.5 }], amp: { a: 0.005, d: 0.3, s: 0.95, r: 0.07 },
  },
  fmBass: { name: 'FM Bas', cat: 'Bas', lvl: 0.3, osc: [{ t: 'sine', g: 0.9, fm: { ratio: 2, index: 4.5, decay: 0.12, sus: 0.1 } }, { t: 'sine', g: 0.25, fm: { ratio: 5, index: 2, decay: 0.05, sus: 0 } }], amp: { a: 0.002, d: 0.6, s: 0.4, r: 0.06 } },
  donk: { name: 'Donk', cat: 'Bas', lvl: 0.47, osc: [{ t: 'sine', g: 0.9, fm: { ratio: 1.5, index: 3.2, decay: 0.05, sus: 0 } }], pitch: { amt: 700, d: 0.03 }, amp: { a: 0.001, d: 0.28, s: 0, r: 0.08 } },
  acidBass: { name: 'Asit Bas', cat: 'Bas', lvl: 0.17, osc: [{ t: 'square', g: 0.8 }], flt: { f: 140, q: 16, env: 1900, a: 0.003, d: 0.16, s: 0.05, kt: 0.2 }, amp: { a: 0.003, d: 0.25, s: 0.5, r: 0.05 } },
  upright: { name: 'Kontrbas (caz)', cat: 'Bas', lvl: 0.54, multi: 'upright', a: 0.002, r: 0.2 },
  fingerBass: { name: 'Bas Gitar', cat: 'Bas', lvl: 0.73, multi: 'finger', a: 0.002, r: 0.12 },
  slapBass: { name: 'Slap Bas', cat: 'Bas', lvl: 0.45, multi: 'slap', a: 0.002, r: 0.1 },
  fretless: { name: 'Perdesiz Bas', cat: 'Bas', lvl: 0.74, multi: 'fretless', a: 0.004, r: 0.15 },

  // ---- short ones for arpeggios
  drop: { name: 'Su Damlası', cat: 'Arp', lvl: 0.36, osc: [{ t: 'sine', g: 0.9 }], pitch: { amt: -1100, d: 0.05 }, amp: { a: 0.002, d: 0.22, s: 0, r: 0.1 } },
  glassPluck: { name: 'Cam Pluck', cat: 'Arp', lvl: 0.43, osc: [{ t: 'sawtooth', o: 1, d: -6, g: 0.4 }, { t: 'sawtooth', o: 1, d: 6, g: 0.4 }], flt: { t: 'highpass', f: 1900, q: 3, kt: 0.8 }, amp: { a: 0.001, d: 0.3, s: 0, r: 0.2 } },
  zapPluck: { name: 'Lazer Pluck', cat: 'Arp', lvl: 0.3, osc: [{ t: 'sawtooth', g: 0.8 }], pitch: { amt: 3600, d: 0.035 }, flt: { f: 5000, q: 1 }, amp: { a: 0.001, d: 0.3, s: 0.1, r: 0.12 } },
  woodPluck: { name: 'Tahta Tık', cat: 'Arp', lvl: 0.64, osc: [{ t: 'triangle', g: 0.8, fm: { ratio: 2.76, index: 2, decay: 0.02, sus: 0 } }], noise: { g: 0.5, d: 0.015, f: 1800, q: 2 }, amp: { a: 0.001, d: 0.12, s: 0, r: 0.05 } },

  // ---- bells and mallets
  musicBox: { name: 'Müzik Kutusu', cat: 'Çan & Vurmalı', lvl: 0.59, multi: 'musicbox', a: 0.001, r: 1 },
  celesta: { name: 'Çelesta', cat: 'Çan & Vurmalı', lvl: 0.44, multi: 'celesta', a: 0.001, r: 0.8 },
  glock: { name: 'Glockenspiel', cat: 'Çan & Vurmalı', lvl: 0.42, multi: 'glock', a: 0.001, r: 1.2 },
  vibes: { name: 'Vibrafon', cat: 'Çan & Vurmalı', lvl: 0.47, multi: 'vibes', a: 0.004, r: 0.5 },
  marimbaRec: { name: 'Marimba (gerçek)', cat: 'Çan & Vurmalı', lvl: 0.39, multi: 'marimba', a: 0.001, r: 0.6 },
  xylo: { name: 'Ksilofon', cat: 'Çan & Vurmalı', lvl: 0.58, multi: 'xylo', a: 0.001, r: 0.6 },
  tubular: { name: 'Boru Çanlar', cat: 'Çan & Vurmalı', lvl: 0.48, multi: 'tubular', a: 0.001, r: 2 },
  kalimba: { name: 'Kalimba', cat: 'Çan & Vurmalı', lvl: 0.72, multi: 'kalimba', a: 0.001, r: 0.7 },
  steelDrum: { name: 'Çelik Davul', cat: 'Çan & Vurmalı', lvl: 0.39, multi: 'steeldrum', a: 0.001, r: 0.8 },
  timpani: { name: 'Timpani', cat: 'Çan & Vurmalı', lvl: 0.69, multi: 'timpani', a: 0.001, r: 1.5 },
  gong: {
    name: 'Gong', cat: 'Çan & Vurmalı', lvl: 0.22,
    osc: [{ t: 'sine', o: -1, g: 0.6, fm: { ratio: 1.37, index: 5, decay: 3, sus: 0.2 } }, { t: 'sine', d: 40, g: 0.35, fm: { ratio: 2.71, index: 3, decay: 1.6, sus: 0.1 } }],
    amp: { a: 0.01, d: 5, s: 0, r: 3 },
  },

  // ---- effects and hits, still played by key
  orchHit: { name: 'Orkestra Vuruşu', cat: 'Efekt', lvl: 0.41, multi: 'hit', a: 0.001, r: 0.2 },
  riser: {
    name: 'Yükselen', cat: 'Efekt', lvl: 0.22,
    osc: [{ t: 'sawtooth', uni: 5, spread: 30, width: 0.9, g: 0.8 }], pitch: { amt: -2400, d: 4 }, noise: { g: 0.5, a: 2, d: 1, s: 1, f: 3000, q: 0.7 },
    flt: { f: 300, q: 2, env: 9000, a: 3, d: 1, s: 1 }, amp: { a: 1.6, d: 1, s: 1, r: 0.3 },
  },
  downer: { name: 'Düşüş', cat: 'Efekt', lvl: 0.1, osc: [{ t: 'sawtooth', g: 0.5 }, { t: 'sine', g: 0.6 }], pitch: { amt: 3600, d: 2 }, flt: { f: 500, q: 3, env: 6000, a: 0.01, d: 1.6, s: 0 }, amp: { a: 0.005, d: 2.5, s: 0.2, r: 0.6 } },
  wind: { name: 'Rüzgâr', cat: 'Efekt', lvl: 0.8, osc: [{ t: 'sine', g: 0.004 }], flt: { t: 'bandpass', f: 700, q: 2, kt: 0.8 }, noise: { g: 2.4, a: 0.8, d: 1, s: 1, f: 900, q: 6, kt: 1 }, mod: [{ to: 'amp', rate: 0.23, depth: 0.6 }], amp: { a: 0.6, d: 1, s: 1, r: 1.5 } },
  siren: { name: 'Siren', cat: 'Efekt', lvl: 0.15, osc: [{ t: 'square', g: 0.6 }], flt: { f: 2600, q: 2 }, mod: [{ to: 'pitch', w: 'triangle', sync: 0.5, depth: 500 }], amp: { a: 0.02, d: 0.3, s: 0.95, r: 0.2 } },
  robot: { name: 'Bozuk Robot', cat: 'Efekt', lvl: 0.57, osc: [{ t: 'square', g: 0.5, fm: { ratio: 3.33, index: 2, decay: 1, sus: 0.8 } }], flt: { t: 'bandpass', f: 1400, q: 2 }, mod: [{ to: 'pitch', w: 'square', sync: 4, depth: 700 }, { to: 'flt', w: 'square', sync: 3, depth: 1400 }], amp: { a: 0.002, d: 0.4, s: 0.8, r: 0.08 } },
};

export const PRESET_CATS = ['Melodi', '8-bit', 'Piyano', 'Org & Akordeon', 'Gitar & Telli', 'Yaylı', 'Üflemeli', 'Koro & Opera', 'Pad', 'Bas', 'Arp', 'Çan & Vurmalı', 'Efekt'];

export const KITS = {
  '80s': { name: "80'ler", kick: [160, 48, 0.12, 0.5], snare: 0.18, gate: 0.55, hat: 7500, tone: 185 },
  lofi: { name: 'Lo-fi', kick: [120, 50, 0.1, 0.35], snare: 0.14, gate: 0.08, hat: 5200, tone: 160 },
  electro: { name: 'Elektro', kick: [210, 55, 0.07, 0.32], snare: 0.12, gate: 0.3, hat: 9000, tone: 220 },
};
