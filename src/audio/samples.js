// User sound library: any audio file the user imports (samples, one-shots, effects).
// Original bytes live in IndexedDB so they survive restarts; decoded buffers are
// cached here and shared by the live engine and offline export.

const DB = 'nyxwave-samples', STORE = 'samples';
export const MAX_BYTES = 60 * 1024 * 1024;
export const ACCEPT = 'audio/*,.wav,.mp3,.ogg,.oga,.flac,.m4a,.aac,.opus,.webm,.aif,.aiff';

export const library = new Map(); // id -> { id, name, buf }

// Forget every loaded sound (Her şeyi sıfırla).
export async function clearLibrary() {
  await tx('readwrite', (s) => s.clear());
  library.clear();
}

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

let decoder = null;
function decode(bytes) {
  decoder ||= new OfflineAudioContext(2, 1, 44100);
  return decoder.decodeAudioData(bytes.slice(0));
}

export async function loadLibrary() {
  let all = [];
  try { all = await tx('readonly', (s) => s.getAll()); } catch { return library; }
  all.sort((a, b) => (a.added || 0) - (b.added || 0));
  for (const rec of all) {
    try { library.set(rec.id, { id: rec.id, name: rec.name, buf: await decode(rec.bytes) }); }
    catch { /* unreadable entry: skip */ }
  }
  return library;
}

// Import File objects. Returns { added: [id], failed: [name], tooBig: [name] }.
export async function importFiles(files) {
  const out = { added: [], failed: [], tooBig: [] };
  for (const f of files) {
    if (f.size > MAX_BYTES) { out.tooBig.push(f.name); continue; }
    try {
      const bytes = await f.arrayBuffer();
      const buf = await decode(bytes);
      const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const name = (f.name.replace(/\.[^.]+$/, '') || 'ses').slice(0, 60);
      await tx('readwrite', (s) => s.put({ id, name, bytes, added: Date.now() }));
      library.set(id, { id, name, buf });
      out.added.push(id);
    } catch {
      out.failed.push(f.name);
    }
  }
  return out;
}

export async function removeSample(id) {
  await tx('readwrite', (s) => s.delete(id));
  library.delete(id);
}

// Original file bytes of a sound (for packing it into a project file).
export async function getBytes(id) {
  try { return (await tx('readonly', (s) => s.get(id)))?.bytes ?? null; } catch { return null; }
}

// A sound that came inside a project file: keep its id so the project's references still work.
export async function addSample({ id, name, bytes }) {
  if (library.has(id)) return true;
  try {
    const buf = await decode(bytes);
    await tx('readwrite', (s) => s.put({ id, name, bytes, added: Date.now() }));
    library.set(id, { id, name, buf });
    return true;
  } catch { return false; }
}

export const getBuffer = (id) => library.get(id)?.buf ?? null;
export const sampleName = (id) => library.get(id)?.name ?? 'eksik ses';
