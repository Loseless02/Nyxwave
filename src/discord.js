import { KEY_NAMES, SCALES } from './music/theory.js';

// Discord status card ("Oynuyor Nyxwave"): Ayarlar › Discord decides what it says and how it
// looks. The Rust side hands it to the Discord app over its local pipe; quitting clears it.
const TAURI = window.__TAURI__;

// The session clock and Discord's elapsed time both count from app start.
export const STARTED = Date.now();

// Pictures live in the repo, so Discord can fetch them; the settings preview uses the local copies.
const IMG_URL = 'https://raw.githubusercontent.com/Loseless02/Nyxwave/main/src/discord/';
export const IMG_LOCAL = 'discord/';

export const TYPES = [[0, 'Oynuyor'], [2, 'Dinliyor'], [3, 'İzliyor'], [5, 'Yarışıyor']];
export const TOKENS = [
  ['proje', 'Proje adı'], ['mod', 'Melodi / Şarkı'], ['durum', 'Çalıyor / Düzenliyor / Kayıtta'],
  ['bpm', 'Tempo'], ['ton', 'Ton ve gam'], ['olcu', 'Uzunluk'], ['kanal', 'Kanal sayısı'], ['nota', 'Nota sayısı'],
];

// Nyxwave's own app on the Discord developer portal: its name is the card's title.
export const NYXWAVE_APP_ID = '1576340692589084752';

export const discordDefaults = () => ({
  on: false, id: NYXWAVE_APP_ID, type: 0,
  details: '{proje} · {mod}', state: '{durum} · {bpm} BPM · {ton}',
  time: true, image: 'logo', imageUrl: '', imageText: 'Nyxwave · synthwave müzik yapıcı', badge: true,
  github: true, btnLabel: '', btnUrl: '',
});

export function clockText(ms) {
  const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
  const two = (n) => String(n).padStart(2, '0');
  return hh ? `${hh}:${two(mm)}:${two(ss)}` : `${mm}:${two(ss)}`;
}

// What the {tokens} stand for right now.
export function values(app) {
  const p = app.p;
  const state = app.rec.on ? 'rec' : app.transport?.playing ? 'play' : 'edit';
  return {
    state,
    proje: app.projectName() || 'Adsız proje',
    mod: p.mode === 'song' ? 'Şarkı' : 'Melodi',
    durum: { rec: 'Kayıtta', play: 'Çalıyor', edit: 'Düzenliyor' }[state],
    bpm: p.bpm,
    ton: `${KEY_NAMES[p.key]} ${SCALES[p.scale]?.name.toLocaleLowerCase('tr') ?? ''}`.trim(),
    olcu: `${p.bars} ölçü`,
    kanal: p.tracks.length,
    nota: p.tracks.reduce((n, t) => n + (t.notes?.length || 0), 0),
  };
}

export const fill = (tpl, v) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (k in v && k !== 'state' ? String(v[k]) : m));
const clip = (s, n) => { s = s.trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const isUrl = (u) => /^https:\/\/\S+$/.test(String(u || '').trim());

// Everything the card shows, in the shape both Discord and the preview read.
export function card(cfg, v, local = false) {
  const base = local ? IMG_LOCAL : IMG_URL;
  const image = cfg.image === 'logo' ? base + 'logo.png' : cfg.image === 'url' && isUrl(cfg.imageUrl) ? cfg.imageUrl.trim() : null;
  const buttons = [];
  if (cfg.github) buttons.push({ label: "Nyxwave'i indir", url: 'https://github.com/Loseless02/Nyxwave' });
  if (cfg.btnLabel?.trim() && isUrl(cfg.btnUrl)) buttons.push({ label: clip(cfg.btnLabel, 32), url: cfg.btnUrl.trim() });
  return {
    type: cfg.type,
    details: clip(fill(cfg.details, v), 128),
    state: clip(fill(cfg.state, v), 128),
    image, // null: Discord shows the app's own icon (cfg.image 'app') or none
    imageText: cfg.image !== 'none' ? clip(fill(cfg.imageText, v), 128) : '',
    badge: cfg.badge && cfg.image !== 'none' ? { image: base + v.state + '.png', text: v.durum } : null, // sits on the picture
    start: cfg.time ? STARTED : null,
    buttons,
  };
}

function activity(c) {
  const a = { type: c.type, instance: false };
  if (c.details.length >= 2) a.details = c.details; // Discord wants 2 to 128 characters
  if (c.state.length >= 2) a.state = c.state;
  if (c.start) a.timestamps = { start: Math.floor(c.start / 1000) };
  const assets = {};
  if (c.image) assets.large_image = c.image;
  if (c.imageText.length >= 2) assets.large_text = c.imageText;
  if (c.badge) { assets.small_image = c.badge.image; assets.small_text = c.badge.text; }
  if (Object.keys(assets).length) a.assets = assets;
  if (c.buttons.length) a.buttons = c.buttons;
  return a;
}

export const validId = (id) => /^\d{15,22}$/.test(String(id || '').trim());

// Called every couple of seconds and after settings change. Sends only when something changed,
// and no more than once every 4 seconds (Discord allows 5 updates per 20 seconds).
let last = '', lastAt = 0, later = 0;
export function syncDiscord(app) {
  if (!TAURI?.core) return;
  const cfg = app.settings.discord;
  const on = cfg.on && validId(cfg.id);
  const json = on ? JSON.stringify(activity(card(cfg, values(app)))) : '';
  const key = on ? cfg.id.trim() + json : '';
  if (key === last) return;
  const wait = 4000 - (Date.now() - lastAt);
  if (wait > 0) { clearTimeout(later); later = setTimeout(() => syncDiscord(app), wait); return; }
  last = key; lastAt = Date.now();
  TAURI.core.invoke('discord_set', { client: cfg.id.trim(), activity: json || null }).catch((e) => console.warn('discord', e));
}

// 'off' | 'waiting' (Discord is not open) | 'ok' | 'error:…' | 'preview' (browser, no Discord)
export const discordStatus = () => (TAURI?.core ? TAURI.core.invoke('discord_status').catch(() => 'waiting') : Promise.resolve('preview'));
