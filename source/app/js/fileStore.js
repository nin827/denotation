// This browser's copy of the files (ticket 029): originals as bytes plus their sidecar metadata, kept in their own
// IndexedDB database ("denotation-files": stores "meta" and "blobs"), apart from the records. A file whose sidecar is here
// but whose bytes are not is "remote only": the bytes are fetched from the storage location on demand (`load`).
// Browser-copy encryption (keyring.settings().browser "on" / "encrypting") applies: bytes are sealed, sidecars encrypted.
// An in-memory store with the same interface is used by tests and when IndexedDB is missing.
import { cleanSidecar, sha256Hex, extFor, fileRef, parseFileRef, dataUrlBytes, legacyFileId, bytesName } from "./fileMeta.js";
import { isEnvelope, encryptText, decryptText, sealBytes, openBytes, isSealedBytes } from "./crypto.js";
import { newId } from "./ids.js";
import { stableJson, stamp } from "./sync.js";

export { fileRef, parseFileRef, bytesName };
export const FILES_DB = "denotation-files";
const META = "meta";
const BLOBS = "blobs";
const lockedErr = () => Object.assign(new Error("The browser copy is encrypted and the app is locked."), { code: "locked" });
const encrypting = (keyring) => {
  const b = keyring?.settings?.().browser;
  return b === "on" || b === "encrypting";
};
const toBytes = (v) => (v == null ? null : v instanceof Uint8Array ? v : new Uint8Array(v));

/** The shared behaviour of both stores, over a tiny key-value backend { get(store,key), put(store,key,val), del(store,key), all(store) }. */
function makeStore(kv, { keyring = null } = {}) {
  const listeners = new Set();
  let loader = null;
  const emit = (ids) => {
    for (const f of [...listeners]) {
      try {
        f(ids);
      } catch {
        // listeners must not break storage
      }
    }
  };
  const sealMeta = async (meta) => {
    if (!encrypting(keyring)) return meta;
    if (!keyring.key) throw lockedErr();
    return encryptText(keyring.key, keyring.kid, "files", meta.id, JSON.stringify(meta));
  };
  const openMeta = async (v) => {
    if (v == null) return null;
    if (!isEnvelope(v)) return cleanSidecar(v);
    if (!keyring?.key) throw lockedErr();
    return cleanSidecar(JSON.parse(await decryptText(keyring.key, "files", v.id ?? "", v)));
  };
  // an encrypted sidecar can't tell its id before it is opened, so the key carries it: entries are { id, v }
  const putMeta = async (meta) => {
    const m = cleanSidecar(meta);
    if (!m) throw new Error("That file's details are not valid.");
    const sealed = await sealMeta(m);
    await kv.put(META, m.id, isEnvelope(sealed) ? { ...sealed, id: m.id } : sealed);
    return m;
  };
  const readMeta = async (id) => {
    const v = await kv.get(META, id);
    if (v == null) return null;
    return openMeta(v);
  };
  const store = {
    name: "files",
    /** Every sidecar held here. */
    async list() {
      const out = [];
      for (const [id, v] of await kv.all(META)) {
        try {
          const m = await openMeta(v);
          if (m) out.push(m);
        } catch (e) {
          if (e?.code === "locked") throw e;
          // an entry that can't be read is skipped, not removed
        }
      }
      return out;
    },
    getMeta: (id) => readMeta(id),
    async hasBytes(id) {
      return (await kv.get(BLOBS, id)) != null;
    },
    /** The bytes held here, or null (never fetches). */
    async getBytes(id) {
      const raw = toBytes(await kv.get(BLOBS, id));
      if (!raw) return null;
      if (!isSealedBytes(raw)) return raw;
      if (!keyring?.key) throw lockedErr();
      return openBytes(keyring.key, "files", id, raw);
    },
    /** Save a file: details and bytes together. */
    async put(meta, bytes) {
      const m = cleanSidecar(meta);
      if (!m) throw new Error("That file's details are not valid.");
      const b = toBytes(bytes);
      if (!b || b.length !== m.size) throw new Error("The file's size doesn't match its details.");
      let stored = b;
      if (encrypting(keyring)) {
        if (!keyring.key) throw lockedErr();
        stored = await sealBytes(keyring.key, "files", m.id, b);
      }
      await kv.put(BLOBS, m.id, stored);
      await putMeta(m);
      emit([m.id]);
      return m;
    },
    /** Save details only (a file that lives in the storage location, or an edited alt / caption). Bytes with another checksum are dropped. */
    async putMeta(meta) {
      const m = cleanSidecar(meta);
      if (!m) throw new Error("That file's details are not valid.");
      const old = await readMeta(m.id);
      if (old && old.sha256 !== m.sha256) await kv.del(BLOBS, m.id);
      await putMeta(m);
      emit([m.id]);
      return m;
    },
    /** Change a file's alt text / caption / name (details only; stamps updatedAt). */
    async update(id, patch, now = Date.now()) {
      const old = await readMeta(id);
      if (!old) return null;
      const next = { ...old };
      for (const k of ["alt", "caption", "name", "width", "height", "duration"]) if (patch[k] !== undefined) next[k] = patch[k];
      next.updatedAt = Math.max(now, old.updatedAt + 1);
      return store.putMeta(next);
    },
    async remove(id) {
      await kv.del(BLOBS, id);
      await kv.del(META, id);
      emit([id]);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** The storage location registers how to fetch bytes this browser doesn't have: fn(meta) -> Uint8Array | null. */
    setLoader(fn) {
      loader = typeof fn === "function" ? fn : null;
    },
    /** The bytes, from this browser or (checked against the sidecar's sha256, then kept) from the storage location. */
    async load(id) {
      const have = await store.getBytes(id);
      if (have) return have;
      const meta = await readMeta(id);
      if (!meta || !loader) return null;
      const got = toBytes(await loader(meta));
      if (!got) return null;
      if (got.length !== meta.size || (await sha256Hex(got)) !== meta.sha256) throw new Error(`The file ${meta.name} doesn't match its checksum; it was not used.`);
      try {
        await store.put(meta, got);
      } catch {
        // not kept (quota): still usable now
      }
      return got;
    },
    async clear() {
      await kv.clear(BLOBS);
      await kv.clear(META);
      emit([]);
    }
  };
  return store;
}

/** In-memory files (tests; browsers without IndexedDB). */
export function createMemoryFileStore(opts = {}) {
  const stores = { [META]: new Map(), [BLOBS]: new Map() };
  const kv = {
    get: async (s, k) => (stores[s].has(k) ? structuredClone(stores[s].get(k)) : null),
    put: async (s, k, v) => void stores[s].set(k, structuredClone(v)),
    del: async (s, k) => void stores[s].delete(k),
    all: async (s) => [...stores[s]].map(([k, v]) => [k, structuredClone(v)]),
    clear: async (s) => void stores[s].clear()
  };
  return makeStore(kv, opts);
}

/** Files in IndexedDB. opts: { indexedDB, name, keyring } */
export function createFileStore({ indexedDB: idb = globalThis.indexedDB, name = FILES_DB, keyring = null } = {}) {
  if (!idb) return createMemoryFileStore({ keyring });
  let dbP = null;
  const open = () => (dbP ??= new Promise((resolve, reject) => {
    const req = idb.open(name, 1);
    req.onupgradeneeded = () => {
      for (const s of [META, BLOBS]) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbP = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("The files database is busy in another tab."));
  }).catch((e) => {
    dbP = null;
    throw e;
  }));
  const run = async (names, mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(names, mode);
      let out;
      t.oncomplete = () => resolve(typeof out === "function" ? out() : out);
      t.onabort = () => reject(t.error ?? new Error("The files database transaction was aborted."));
      t.onerror = () => {};
      try {
        out = fn(Object.fromEntries(names.map((n) => [n, t.objectStore(n)])));
      } catch (e) {
        try {
          t.abort();
        } catch {
          // finished
        }
        reject(e);
      }
    });
  };
  const kv = {
    get: (s, k) => run([s], "readonly", (x) => {
      const q = x[s].get(k);
      return () => q.result ?? null;
    }),
    put: (s, k, v) => run([s], "readwrite", (x) => void x[s].put(v, k)),
    del: (s, k) => run([s], "readwrite", (x) => void x[s].delete(k)),
    all: (s) => run([s], "readonly", (x) => {
      const ks = x[s].getAllKeys();
      const vs = x[s].getAll();
      return () => ks.result.map((k, i) => [k, vs.result[i]]);
    }),
    clear: (s) => run([s], "readwrite", (x) => void x[s].clear())
  };
  return makeStore(kv, { keyring });
}

let shared = null;
/** The app's file store (one per page); `init({ keyring })` once at boot lets it follow browser-copy encryption. */
export function defaultFiles(opts = {}) {
  return (shared ??= createFileStore(opts));
}
/** Replace the shared store (tests). */
export function setDefaultFiles(store) {
  shared = store;
  return store;
}

// ---------- adding files ----------
/**
 * Keep an original in this browser. -> its sidecar. `id` (optional) makes the call idempotent; `now` for tests.
 * { bytes: Uint8Array, name, type, width?, height?, alt?, caption?, ...extra sidecar fields }
 */
export async function addFile(files, { bytes, name = "", type = "application/octet-stream", id, now = Date.now(), ...extra }) {
  const b = toBytes(bytes);
  if (!b) throw new Error("No file data.");
  const sha256 = await sha256Hex(b);
  const meta = cleanSidecar({ ...extra, id: id ?? newId(), name: name || "file", type, size: b.length, sha256, ext: extra.ext ?? extFor(name, type), createdAt: now, updatedAt: now });
  if (!meta) throw new Error("That file can't be kept.");
  return files.put(meta, b);
}

// ---------- the one-time move of embedded images into files/ ----------
const MIME_TO_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
async function legacyFile(files, bytesInfo, name, at, extra = {}) {
  const sha256 = await sha256Hex(bytesInfo.bytes);
  const id = legacyFileId(sha256);
  if (!(await files.getMeta(id))) {
    const ext = MIME_TO_EXT[bytesInfo.type] ?? "bin";
    const base = String(name ?? "").replace(/\.[A-Za-z0-9]{1,10}$/, "").trim() || `image-${sha256.slice(0, 8)}`;
    const meta = cleanSidecar({ ...extra, id, name: `${base}.${ext}`, type: bytesInfo.type, size: bytesInfo.bytes.length, sha256, ext, createdAt: at, updatedAt: at, legacy: true });
    await files.put(meta, bytesInfo.bytes);
  }
  return id;
}
/**
 * Give every embedded picture a file (ticket 029, question 3): an image block with a data-URL `src`, and a page / row icon
 * (`iconFile.src`), but no `file` reference yet, gets `file: "file:<id>"`, where the id comes from the picture's own checksum
 * (so every device that does this ends with the same ids, and the same picture is stored once). The data URL stays as the
 * preview. Records change without a new `updatedAt` (they say the same thing as before), and are only saved when the copy in
 * `cache` is still exactly what was read. Inline pictures inside text stay embedded.
 * lists: { pages: [...], rows: [...] } already read (mutated in place). With `cache` null nothing is saved: records read from a
 * storage location get the same in-memory treatment before a sync plans, so a copy there that was never linked doesn't
 * differ from the linked local one (same stamp, different content) and can't win the tie. -> number of records changed
 */
export async function linkEmbeddedImages(cache, files, lists, { now = Date.now() } = {}) {
  let changed = 0;
  const walk = async (blocks, rec, at) => {
    let any = false;
    for (const b of Array.isArray(blocks) ? blocks : []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "image" && !b.file && typeof b.src === "string" && b.src.startsWith("data:image/")) {
        const d = dataUrlBytes(b.src);
        if (d) {
          b.file = fileRef(await legacyFile(files, d, "", at));
          any = true;
        }
      }
      if (Array.isArray(b.children) && (await walk(b.children, rec, at))) any = true;
    }
    return any;
  };
  for (const col of ["pages", "rows"]) {
    const list = lists[col] ?? [];
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      const hasIcon = rec.iconFile && typeof rec.iconFile === "object" && !rec.iconFile.file && typeof rec.iconFile.src === "string";
      if (!hasIcon && !(Array.isArray(rec.blocks) && rec.blocks.length)) continue;
      const before = stableJson(rec); // taken before the changes below
      const at = stamp(rec) || now;
      let any = await walk(rec.blocks, rec, at);
      if (hasIcon) {
        const d = dataUrlBytes(rec.iconFile.src);
        if (d) {
          const o = rec.iconFile;
          rec.iconFile = { ...o, file: fileRef(await legacyFile(files, d, o.name, at, { original: { name: o.name, size: o.size, width: o.width, height: o.height, type: o.type } })) };
          any = true;
        }
      }
      if (!any) continue;
      if (!cache) {
        changed++;
        continue;
      }
      const cur = await cache.get(col, rec.id);
      if (!cur || stableJson(cur) !== before) {
        // edited (or deleted) meanwhile: leave the cache alone, use what it holds now; the next sync tries again
        if (cur) list[i] = cur;
        else list.splice(i--, 1);
        continue;
      }
      await cache.set(col, rec.id, rec);
      changed++;
    }
  }
  return changed;
}
