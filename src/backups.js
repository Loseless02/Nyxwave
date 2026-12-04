// Session backups ("Son oturumları kurtar"): copies of the whole project (both modes, channels,
// mix) kept in IndexedDB, taken when Nyxwave opens, before anything that throws work away
// (emptying a mode, a new project, opening a file, deleting a channel, a full reset) and every
// few minutes while you work. The newest 30 are kept.

const DB = 'nyxwave-backups', STORE = 'snaps', MAX = 30;
let dbp = null;
function db() {
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}

// What a copy holds, in a few words: notes per mode and which channels have them.
export function summarize(p) {
  const cur = p.tracks.filter((t) => t.kind === 'synth').reduce((a, t) => a + (t.notes?.length || 0), 0);
  const oth = Object.values(p.other?.notes || {}).reduce((a, ns) => a + (ns?.length || 0), 0);
  const [loop, song] = p.mode === 'song' ? [oth, cur] : [cur, oth];
  const songBeats = p.mode === 'song' ? (p.beats || []).length : (p.other?.beats || []).length;
  return `Melodi ${loop} nota · Şarkı ${song} nota, ${songBeats} beat`;
}

let last = '';
export async function addBackup(p, label) {
  try {
    const json = JSON.stringify(p), sum = summarize(p); // now, before anything changes it
    if (json === last) return;
    const all = await tx('readonly', (s) => s.getAll());
    if (all.length && all[all.length - 1].json === json) { last = json; return; }
    last = json;
    const id = Date.now();
    await tx('readwrite', (s) => s.put({ id, label, sum, json }));
    const extra = all.length + 1 - MAX;
    if (extra > 0) await tx('readwrite', (s) => { for (const b of all.slice(0, extra)) s.delete(b.id); });
  } catch (err) { console.warn('backup', err); }
}

export async function listBackups() {
  try {
    const all = await tx('readonly', (s) => s.getAll());
    return all.reverse().map(({ id, label, sum }) => ({ id, label, sum }));
  } catch { return []; }
}

export async function getBackup(id) {
  const b = await tx('readonly', (s) => s.get(id));
  return b ? JSON.parse(b.json) : null;
}
