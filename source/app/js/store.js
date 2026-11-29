const ADAPTERS = {
  indexeddb: async (config) => (await import("./adapters/indexeddb.js")).openIndexedDbAdapter({ keyring: config.keyring ?? null }),
  local: async (config) => (await import("./adapters/local.js")).createLocalAdapter(globalThis.localStorage, "denotion", { keyring: config.keyring ?? null }),
  memory: async () => (await import("./adapters/memory.js")).createMemoryAdapter(),
  "artifact-db": async (config) => (await import("./adapters/artifact-db.js")).createArtifactDbAdapter(config.artifactDb),
  firebase: async (config) => (await import("./adapters/firebase.js")).createFirebaseAdapter(config.firebase)
};
/**
 * Save many records of one collection (each by its `id`): the adapter's setMany when it has one, else set() one by
 * one in order. The result is the same as awaiting set(collection, r.id, r) for each record.
 */
export async function setManyIn(store, collection, records) {
  const list = [...records];
  if (typeof store?.setMany === "function") return store.setMany(collection, list);
  for (const r of list) await store.set(collection, r.id, r);
}
const inClaudeArtifact = () => typeof globalThis.claude?.use === "function";
/** True once this browser's copy has moved to IndexedDB (localStorage then holds no records to fall back on). */
const movedToIndexedDb = () => {
  try {
    return globalThis.localStorage?.getItem("denotion:idb-migrated") === "1"; // = IDB_FLAG in adapters/indexeddb.js (not imported: loaded lazily)
  } catch {
    return false;
  }
};
/**
 * config.adapter: 'auto' (default) | 'indexeddb' | 'local' | 'memory' | 'artifact-db' | 'firebase'.
 * 'auto': artifact-db inside a Claude artifact; else IndexedDB (moving any localStorage records into it once); else
 * localStorage with a note. Once the data lives in IndexedDB, a failure to open it never falls back to the (empty)
 * localStorage: the app runs on memory with a note, so nothing gets seeded or synced over the real data.
 * `deps` (tests): { adapters } to replace the loaders.
 */
export async function createStore(config = {}, { adapters = ADAPTERS, moved = movedToIndexedDb } = {}) {
  const name = config.adapter ?? "auto";
  if (name !== "auto") {
    const load = adapters[name];
    if (!load) {
      throw new Error(
        `Unknown storage adapter "${name}". Use 'auto', 'indexeddb', 'local', 'memory', 'artifact-db' or 'firebase' in js/config.js.`
      );
    }
    return load(config);
  }
  const notes = [];
  if (inClaudeArtifact()) {
    try {
      return await adapters["artifact-db"](config);
    } catch (e) {
      notes.push(`Claude storage is unavailable (${e.message}).`);
    }
  }
  const hasIdb = !!globalThis.indexedDB;
  if (hasIdb) {
    try {
      const store = await adapters.indexeddb(config);
      if (notes.length) store.note = [`${notes.join(" ")} Using this browser only.`, store.note].filter(Boolean).join(" ");
      return store;
    } catch (e) {
      console.error(e);
      if (moved()) {
        const store = await adapters.memory(config);
        store.note = `${e.message} Your workspace is kept in this browser's database, so nothing is shown or saved until it opens again. Reload to try again.`;
        return store;
      }
      notes.push(e.code === "migration" ? `${e.message} Your data is still in localStorage (about 5 MB).` : `${e.message}; using localStorage (about 5 MB).`);
    }
  }
  try {
    const store = await adapters.local(config);
    if (notes.length) store.note = `${notes.join(" ")}${hasIdb ? "" : " Using this browser only."}`;
    return store;
  } catch (e) {
    const store = await adapters.memory(config);
    notes.push(`Browser storage is blocked (${e.message}).`);
    store.note = `${notes.join(" ")} Changes last only until you close this page.`;
    return store;
  }
}
