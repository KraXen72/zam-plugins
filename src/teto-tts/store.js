// Where the voices are kept: among the files Zam holds for this plugin, under
// the plugin's id. Zam deletes those when the plugin is uninstalled, also when
// it is turned off at that moment and none of its code runs. (It has no other
// sign of an uninstall for a plugin.)
const TS_CACHE = "zam-plugin-files-v1"; // and its owner header: Zam's pluginAssets.ts
const TS_OWNER = { "x-zam-plugin": "moe.crafty.teto-tts", "Content-Type": "application/octet-stream" };
const TS_URL = "https://teto-voices.invalid/";
const tsHeld = new Map(); // url -> Blob: a handle on what is kept, not a copy in memory
let tsReady = null;
let tsOff = false;
let tsUnguard = null;

const tsOpen = async () => { try { return await caches.open(TS_CACHE); } catch { return null; } };
const tsPut = (cache, url, body) => cache.put(url, new Response(body, { headers: TS_OWNER }));
async function tsHold(cache, url) {
  const hit = await cache.match(url);
  if (hit) tsHeld.set(url, await hit.blob()); else tsHeld.delete(url);
  return tsHeld.get(url) ?? null;
}

export async function tsLoad(id) {
  try {
    await tsReady;
    const cache = await tsOpen(), blob = cache && (await tsHold(cache, TS_URL + encodeURIComponent(id)));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch { return null; }
}
export async function tsHas(id) {
  await tsReady;
  return !!(await (await tsOpen())?.match(TS_URL + encodeURIComponent(id)).catch(() => null));
}
export async function tsSave(id, bytes) {
  try {
    await tsReady;
    const cache = await tsOpen(), url = TS_URL + encodeURIComponent(id);
    if (!cache || tsOff) return;
    await tsPut(cache, url, bytes);
    await tsHold(cache, url);
  } catch (e) { console.warn("[teto-tts] the voice could not be stored:", e); }
}

// Up to 2.29.0 the voices were in a database of their own.
async function tsMove(cache) {
  // The old engine's notes on recordings; it keeps them in memory now.
  indexedDB.deleteDatabase("teto-tts-features");
  const name = "zam-teto-tts";
  if (indexedDB.databases && !(await indexedDB.databases()).some((d) => d.name === name)) return;
  const db = await new Promise((res, rej) => { const q = indexedDB.open(name); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  try {
    if (db.objectStoreNames.contains("banks")) {
      const ask = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const store = () => db.transaction("banks").objectStore("banks");
      for (const id of await ask(store().getAllKeys())) await tsPut(cache, TS_URL + encodeURIComponent(id), (await ask(store().get(id))).bytes);
    }
  } finally { db.close(); }
  indexedDB.deleteDatabase(name);
}

export function tsStart() {
  tsOff = false;
  tsReady = (async () => {
    const cache = await tsOpen();
    if (!cache) return;
    await tsMove(cache).catch((e) => console.warn("[teto-tts] older voices were not moved:", e));
    for (const r of await cache.keys()) if (r.url.startsWith(TS_URL)) await tsHold(cache, r.url);
  })().catch((e) => console.warn("[teto-tts] voices:", e));
  // The web app empties every cache when it updates itself; the voices are not
  // part of the app, so they go back in.
  if (typeof caches === "undefined" || tsUnguard) return;
  const own = async (name) => {
    if (name !== TS_CACHE || tsOff) return CacheStorage.prototype.delete.call(caches, name);
    const kept = [];
    for (const [url, blob] of tsHeld) try { kept.push([url, await blob.arrayBuffer()]); } catch { /* gone already */ }
    const done = await CacheStorage.prototype.delete.call(caches, name);
    const cache = kept.length ? await tsOpen() : null;
    for (const [url, bytes] of kept) await tsPut(cache, url, bytes).catch(() => {});
    return done;
  };
  try { caches.delete = own; tsUnguard = () => { if (caches.delete === own) delete caches.delete; }; } catch { /* then they are fetched again */ }
}

// The plugin stops. When its folder is loaded anew, Zam has just deleted its
// files: the voices go back in. When it is uninstalled they are still there
// now, and Zam deletes them next.
export async function tsStop() {
  tsOff = true;
  tsUnguard?.();
  tsUnguard = null;
  try {
    await tsReady;
    const cache = await tsOpen();
    for (const [url, blob] of tsHeld) if (cache && !(await cache.match(url))) await tsPut(cache, url, await blob.arrayBuffer());
  } catch (e) { console.warn("[teto-tts] voices:", e); }
  tsHeld.clear();
}
