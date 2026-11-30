// Browser cache adapter over IndexedDB: database "denotation-data", object store "records" holding the same stored
// strings local.js keeps in localStorage (plain JSON, or an encrypted envelope, see ../crypto.js), keyed
// "<collection>:<id>"; store "meta" holds the localStorage migration marker. Same interface and encryption rules as
// local.js (ENC_COLLECTIONS are encrypted when keyring.settings().browser is "on" / "encrypting"; reads accept both).
// IndexedDB holds far more than localStorage's ~5 MB. The handle / token database "denotation" (locations.js) is
// separate and untouched.
//
// Cache: key -> { raw, text, dbId } like local.js. Every read fetches the stored string from IndexedDB and reuses the
// cached plaintext only when the string is identical, so writes from other tabs or migrateBrowserCopy are seen at
// once. Writes also post the key on a BroadcastChannel so other tabs drop their cached plaintext early.
import { isEnvelope, encryptText, decryptText } from "../crypto.js";
import { ENC_COLLECTIONS, recordKeys } from "./local.js";

export const IDB_NAME = "denotation-data";
const VERSION = 2; // 2: the "dbidx" store (an index of rows by database), created on upgrade of an existing version-1 database
const RECORDS = "records";
const META = "meta";
const DBIDX = "dbidx";
const MARKER = "migrated-from-localstorage";
const IDX_MARKER = "dbidx-v1";
/** localStorage flag (not a record) set once the browser copy lives in IndexedDB; a reset sweeps it. */
export const IDB_FLAG = "denotion:idb-migrated";
const CHANNEL = "denotation-records";

const encrypting = (keyring) => {
  const b = keyring?.settings().browser;
  return b === "on" || b === "encrypting";
};
const lockedRead = () => Object.assign(new Error("The browser copy is encrypted and the app is locked."), { code: "locked" });
const lockedWrite = () => Object.assign(new Error("The app is locked, so this change can't be saved."), { code: "locked" });
/** A clear error for IndexedDB failures; quota gets code "quota". */
export function storageError(e, what = "save to this browser's storage") {
  if (e?.code === "quota" || e?.code === "locked") return e;
  const name = e?.name ?? "";
  if (name === "QuotaExceededError") {
    return Object.assign(new Error("This browser's storage is full (QuotaExceededError). Free some disk space or remove other sites' data, then try again."), { code: "quota", name, cause: e });
  }
  return Object.assign(new Error(`Couldn't ${what}: ${e?.message || name || "unknown IndexedDB error"}`), { name: name || "Error", cause: e });
}
const dbIdOf = (data, text) => {
  const d = data?.dbId;
  if (typeof d === "string" || d === undefined || d === null) return d;
  const v = JSON.parse(text);
  return v && typeof v === "object" ? v.dbId : undefined;
};

/** The index entry for a stored row string: { dbId } for plain JSON, { enc: 1 } for an envelope, {} when it has no string dbId. */
function idxEntry(raw) {
  try {
    const v = JSON.parse(raw);
    if (isEnvelope(v)) return { enc: 1 };
    return v && typeof v.dbId === "string" ? { dbId: v.dbId } : {};
  } catch {
    return {};
  }
}
const isRowKey = (key) => typeof key === "string" && key.startsWith("rows:");
/** Put / delete the index entry of a record key (rows only) inside a transaction that includes DBIDX. */
function idxSet(s, key, raw) {
  if (!s[DBIDX] || !isRowKey(key)) return;
  if (raw == null) s[DBIDX].delete(key);
  else s[DBIDX].put(idxEntry(raw), key);
}

const flushHooks = new Set();
/** Register something that saves pending edits (the folder adapter's flush, the page's save queue): run before this tab lets a newer database version in. */
export const registerFlushHook = (fn) => (flushHooks.add(fn), () => flushHooks.delete(fn));
async function flushAll(ms = 1500) {
  await Promise.race([Promise.allSettled([...flushHooks].map((f) => f())), new Promise((r) => setTimeout(r, ms))]);
}

/** Open (and create on first use) the records database. */
function openDb(idb, name) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = idb.open(name, VERSION);
    } catch (e) {
      return reject(e);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
      if (!db.objectStoreNames.contains(DBIDX)) {
        // key = the row's record key ("rows:<id>"), value = { dbId } (plain rows) or { enc: 1 } (encrypted: its dbId is not stored in clear)
        const st = db.createObjectStore(DBIDX);
        st.createIndex("dbId", "dbId");
        st.createIndex("enc", "enc");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("The browser database is busy in another tab. Close the other Denotation tabs and reload."));
  });
}

/**
 * Connection holder: `db` is used synchronously when open (so a save issued from pagehide starts its transaction in
 * the same task); a connection closed by another tab's upgrade / delete (versionchange) is reopened on next use.
 */
function connection(idb, name) {
  let db = null;
  let opening = null;
  const adopt = (d) => {
    d.onversionchange = (ev) => {
      const upgrade = typeof ev?.newVersion === "number" && ev.newVersion > VERSION;
      if (!upgrade) {
        d.close();
        if (db === d) db = null;
        return;
      }
      // another tab upgrades the database (a newer version of the app): finish pending saves on this connection first (it must
      // close promptly or the upgrade is blocked, so at most 1.5 s), then reload this tab onto the new version
      flushAll().finally(() => {
        d.close();
        if (db === d) db = null;
        globalThis.location?.reload?.();
      });
    };
    d.onclose = () => {
      if (db === d) db = null;
    };
    db = d;
    return d;
  };
  const open = () => (opening ??= openDb(idb, name).then(adopt).finally(() => (opening = null)));
  /**
   * Run `fn(stores, tx)` in a transaction over `names`. fn returns a function read on completion (or a value).
   * Synchronous when the connection is open. -> Promise of the result.
   */
  const run = (names, mode, fn, { commit = false } = {}) => {
    const go = (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(names, mode); // throws InvalidStateError when closed: caught below
        let out;
        t.oncomplete = () => {
          try {
            resolve(typeof out === "function" ? out() : out);
          } catch (e) {
            reject(e);
          }
        };
        // fn may set t.reason before calling t.abort() to say why
        t.onabort = () => reject(t.reason ?? storageError(t.error ?? Object.assign(new Error("The transaction was aborted."), { name: "AbortError" })));
        try {
          out = fn(Object.fromEntries((Array.isArray(names) ? names : [names]).map((n) => [n, t.objectStore(n)])), t);
          if (commit) t.commit?.();
        } catch (e) {
          try {
            t.abort();
          } catch {
            // already finished
          }
          reject(storageError(e));
        }
      });
    const retry = (e) => {
      if (e?.name !== "InvalidStateError") throw e;
      db = null;
      return open().then(go);
    };
    if (db) {
      try {
        return go(db).catch((e) => (e?.name === "InvalidStateError" ? retry(e) : Promise.reject(e)));
      } catch (e) {
        return Promise.resolve().then(() => retry(e));
      }
    }
    return open().then(go);
  };
  return {
    open,
    run,
    close: () => {
      db?.close();
      db = null;
    }
  };
}

const rangeOf = (KeyRange, col) => KeyRange.bound(`${col}:`, `${col};`, false, true); // every key starting "<col>:"
const SCAN_SHARE = 4; // read the whole rows range when the database owns at least 1/SCAN_SHARE of the rows

/**
 * One-time move of the localStorage records (denotion:<pages|rows|tombstones>:<id>) into IndexedDB.
 * Before the marker exists, localStorage is the truth: one transaction checks the marker, clears the records store
 * and copies every stored string as-is; a second transaction reads everything back, compares exactly and only then
 * writes the marker. Only after that are the copied localStorage keys removed (each only if its value is still the
 * one copied). Any failure before the marker leaves localStorage untouched (throws, code "migration").
 * After the marker (leftovers: an interrupted removal, or an older app version still open in another tab): a record
 * IndexedDB lacks is copied in, an identical one is removed from localStorage, a different one is left in both places.
 * -> { copied, removed, conflicts, already }
 */
export async function migrateFromLocalStorage({ conn, storage, prefix = "denotion", locks = globalThis.navigator?.locks } = {}) {
  const job = async () => {
    const list = storage ? recordKeys(storage, prefix) : [];
    const snapshot = [];
    for (const { key, col, id } of list) {
      const raw = storage.getItem(key);
      if (raw != null) snapshot.push({ lsKey: key, key: `${col}:${id}`, raw });
    }
    const result = { copied: 0, removed: 0, conflicts: 0, already: false };
    // 1. One transaction: check the marker (another tab may have finished), clear, copy, read everything back,
    //    compare exactly, write the marker. Any mismatch or error aborts it, so IndexedDB is left as it was.
    const copied = await conn.run([RECORDS, META, DBIDX], "readwrite", (s, t) => {
      const state = { already: false };
      const m = s[META].get(MARKER);
      m.onsuccess = () => {
        if (m.result) {
          state.already = true;
          return;
        }
        s[RECORDS].clear();
        s[DBIDX].clear();
        for (const r of snapshot) {
          s[RECORDS].put(r.raw, r.key);
          idxSet(s, r.key, r.raw);
        }
        const ks = s[RECORDS].getAllKeys();
        const vs = s[RECORDS].getAll();
        vs.onsuccess = () => {
          const got = new Map();
          ks.result.forEach((k, i) => got.set(k, vs.result[i]));
          const bad = snapshot.find((r) => got.get(r.key) !== r.raw);
          if (bad || got.size !== snapshot.length) {
            t.reason = new Error(`the copy of ${bad ? bad.key : "the records"} didn't read back the same`);
            return t.abort();
          }
          s[META].put({ v: 1, at: Date.now(), count: snapshot.length }, MARKER);
        };
      };
      return () => state;
    });
    result.already = copied.already;
    let moved = [];
    if (!copied.already) {
      result.copied = snapshot.length;
      moved = snapshot;
    } else if (snapshot.length) {
      // Leftovers after the marker: fill gaps, never overwrite.
      const status = await conn.run([RECORDS, DBIDX], "readwrite", (s) => {
        const st = new Map();
        for (const r of snapshot) {
          const g = s[RECORDS].get(r.key);
          g.onsuccess = () => {
            if (g.result === undefined) {
              s[RECORDS].put(r.raw, r.key);
              idxSet(s, r.key, r.raw);
              st.set(r.key, "copied");
            } else st.set(r.key, g.result === r.raw ? "same" : "conflict");
          };
        }
        return () => st;
      });
      const back = await conn.run([RECORDS], "readonly", (s) => {
        const reqs = snapshot.map((r) => [r.key, s[RECORDS].get(r.key)]);
        return () => new Map(reqs.map(([k, q]) => [k, q.result]));
      });
      for (const r of snapshot) {
        const st = status.get(r.key);
        if (st === "conflict") {
          result.conflicts++;
          console.warn(`Left ${r.lsKey} in localStorage: IndexedDB has a different copy of it.`);
        } else if (back.get(r.key) === r.raw) {
          if (st === "copied") result.copied++;
          moved.push(r);
        }
      }
    }
    // 3. Free localStorage: only keys whose value is still exactly what a fresh read of IndexedDB returns.
    const stored = moved.length
      ? await conn.run([RECORDS], "readonly", (s) => {
          const reqs = moved.map((r) => [r.key, s[RECORDS].get(r.key)]);
          return () => new Map(reqs.map(([k, q]) => [k, q.result]));
        })
      : new Map();
    for (const r of moved) {
      if (stored.get(r.key) !== r.raw) continue;
      try {
        if (storage.getItem(r.lsKey) === r.raw) {
          storage.removeItem(r.lsKey);
          result.removed++;
        }
      } catch {
        // left in place; the next start tries again
      }
    }
    try {
      storage?.setItem(IDB_FLAG, "1");
    } catch {
      // storage full or blocked: only the "don't fall back to an empty localStorage" guard is lost
    }
    return result;
  };
  try {
    return typeof locks?.request === "function" ? await locks.request("denotation-data-migration", job) : await job();
  } catch (e) {
    throw Object.assign(new Error(`Couldn't move this browser's copy to IndexedDB (${e.message}).`), { code: "migration", cause: e });
  }
}

/**
 * Fill the rows-by-database index once (marker "dbidx-v1" in META): a database upgraded from version 1 has the store but no
 * entries. One transaction: check the marker, read every row key and value, write the entries, write the marker. Writers
 * keep the index current from then on (same transaction as the record), so it never drifts. Failure leaves no marker and the
 * adapter reads without the index (a full scan, as before). -> true when the index is complete.
 */
export async function ensureDbIdIndex(conn, KeyRange, { force = false } = {}) {
  return conn.run([RECORDS, DBIDX, META], "readwrite", (s) => {
    const st = { ready: false };
    const fill = () => {
      const ks = s[RECORDS].getAllKeys(rangeOf(KeyRange, "rows"));
      const vs = s[RECORDS].getAll(rangeOf(KeyRange, "rows"));
      vs.onsuccess = () => {
        s[DBIDX].clear();
        ks.result.forEach((k, i) => idxSet(s, k, vs.result[i]));
        s[META].put({ v: 1, at: Date.now(), count: ks.result.length }, IDX_MARKER);
        st.ready = true;
      };
    };
    const m = s[META].get(IDX_MARKER);
    m.onsuccess = () => {
      if (!m.result || force) return fill();
      // Marker present: still check the index holds exactly the rows' keys. Records written around the adapter (an older
      // app version, a script) leave it short, and a short index would hide rows, so it is rebuilt.
      const rows = s[RECORDS].getAllKeys(rangeOf(KeyRange, "rows"));
      const idx = s[DBIDX].getAllKeys();
      idx.onsuccess = () => (rows.result.length === idx.result.length && rows.result.every((k, i) => k === idx.result[i]) ? void (st.ready = true) : fill());
    };
    return () => st.ready;
  });
}

/**
 * Open the IndexedDB adapter, migrating localStorage records first. Throws (nothing changed in localStorage) when
 * IndexedDB can't be opened (code "unavailable") or the migration fails (code "migration").
 * opts: { indexedDB, IDBKeyRange, name, storage (localStorage), prefix, keyring, Channel (BroadcastChannel), locks }
 */
export async function openIndexedDbAdapter({
  indexedDB: idb = globalThis.indexedDB,
  IDBKeyRange: KeyRange = globalThis.IDBKeyRange,
  name = IDB_NAME,
  storage = globalThis.localStorage ?? null,
  prefix = "denotion",
  keyring = null,
  Channel = typeof globalThis.BroadcastChannel === "function" ? globalThis.BroadcastChannel : null,
  locks = globalThis.navigator?.locks,
  useIndex = true
} = {}) {
  if (!idb || !KeyRange) throw Object.assign(new Error("IndexedDB is not available here"), { code: "unavailable" });
  const conn = connection(idb, name);
  try {
    await conn.open();
  } catch (e) {
    throw Object.assign(new Error(`IndexedDB can't be opened (${e?.message || e?.name || e})`), { code: "unavailable", cause: e });
  }
  let migration;
  try {
    migration = await migrateFromLocalStorage({ conn, storage, prefix, locks });
  } catch (e) {
    conn.close();
    throw e;
  }
  let indexed = false;
  try {
    indexed = await ensureDbIdIndex(conn, KeyRange);
  } catch (e) {
    console.warn(`Couldn't build the rows index (${e?.message}); reading rows without it.`);
  }
  const adapter = createIndexedDbAdapter({ conn, KeyRange, keyring, Channel, useIndex: indexed && useIndex });
  adapter.migration = migration;
  if (migration.conflicts) {
    adapter.note = `${migration.conflicts} record${migration.conflicts === 1 ? "" : "s"} from an older version of the app were left in localStorage because this browser's database has a different copy.`;
  }
  return adapter;
}

/** The adapter over an open connection (see openIndexedDbAdapter). */
export function createIndexedDbAdapter({ conn, KeyRange, keyring = null, Channel = null, useIndex = false }) {
  const keyOf = (col, id) => `${col}:${id}`;
  const matches = (item, filter) => Object.entries(filter || {}).every(([k, v]) => item[k] === v);
  const cache = new Map();
  let cacheKey = keyring?.key ?? null;
  const tails = new Map();
  const checkKey = () => {
    const k = keyring?.key ?? null;
    if (k !== cacheKey) {
      cache.clear();
      cacheKey = k;
    }
  };
  keyring?.onChange?.(checkKey);
  let channel = null;
  try {
    channel = Channel ? new Channel(CHANNEL) : null;
    if (channel) channel.onmessage = (e) => (Array.isArray(e.data?.keys) ? e.data.keys.forEach((k) => cache.delete(k)) : null);
  } catch {
    channel = null;
  }
  const announce = (keys) => {
    try {
      channel?.postMessage({ keys });
    } catch {
      // closed channel
    }
  };
  // Plain values are parsed on every read anyway; only rows keep a plain entry (its dbId filters without parsing).
  const keepPlain = (col) => col === "rows";

  /** Same contract as local.js entryFor: { entry, obj? } | null | Promise of that. */
  const entryFor = (col, id, key, raw) => {
    if (raw == null) {
      cache.delete(key);
      return null;
    }
    checkKey();
    const hit = cache.get(key);
    if (hit && hit.raw === raw) return { entry: hit };
    const v = JSON.parse(raw);
    if (!isEnvelope(v)) {
      const entry = { raw, text: raw, dbId: v && typeof v === "object" ? v.dbId : undefined };
      if (keepPlain(col)) cache.set(key, entry);
      return { entry, obj: v };
    }
    const k = keyring?.key;
    if (!k) throw lockedRead();
    return decryptText(k, col, id, v).then((text) => {
      const obj = JSON.parse(text);
      const entry = { raw, text, dbId: obj && typeof obj === "object" ? obj.dbId : undefined };
      checkKey();
      if (keyring?.key === k) cache.set(key, entry);
      return { entry, obj };
    });
  };
  const recordOf = (r) => (r.obj !== undefined ? r.obj : JSON.parse(r.entry.text));
  const corrupt = (key, e) => {
    if (!(e instanceof SyntaxError)) throw e;
    console.warn(`Skipped a corrupt record (${key}): ${e.message}`);
    return null;
  };

  /**
   * Run `step(value of ready)`, which issues one transaction synchronously. IndexedDB runs readwrite transactions in
   * creation order, so a write only waits until earlier writes of the same keys have *issued* theirs (i.e. finished
   * encrypting). With nothing pending and no `ready`, the transaction starts in this task (pagehide flushes).
   * tails: key -> promise that resolves (never rejects) once the last queued step for the key has issued.
   */
  const queue = (keys, ready, step) => {
    const prevs = [...new Set(keys.map((k) => tails.get(k)).filter(Boolean))];
    if (!prevs.length && !ready) return step(null);
    let issued;
    const mark = new Promise((r) => (issued = r));
    const p = Promise.all([...prevs, ready]).then(
      (vs) => {
        try {
          return step(vs[vs.length - 1]);
        } finally {
          issued();
        }
      },
      (e) => {
        issued();
        throw e;
      }
    );
    for (const k of keys) tails.set(k, mark);
    mark.then(() => {
      for (const k of keys) if (tails.get(k) === mark) tails.delete(k);
    });
    return p;
  };
  const encKey = (col) => {
    if (!ENC_COLLECTIONS.includes(col) || !encrypting(keyring)) return null;
    if (!keyring.key) throw lockedWrite();
    return keyring.key;
  };
  const encrypt = (k, col, id, text) => encryptText(k, keyring.kid, col, id, text).then((env) => JSON.stringify(env));
  /** Write jobs [{ key, raw, text, dbId }] in one transaction, then update the cache. k: encryption key or null. */
  const putAll = (col, jobs, k) =>
    conn.run([RECORDS, DBIDX], "readwrite", (s) => {
      for (const j of jobs) {
        s[RECORDS].put(j.raw, j.key);
        if (col === "rows") s[DBIDX].put(k !== null ? { enc: 1 } : typeof j.dbId === "string" ? { dbId: j.dbId } : {}, j.key);
      }
    }, { commit: true }).then(() => {
      checkKey();
      const keep = (k === null && keepPlain(col)) || (k !== null && keyring?.key === k);
      for (const j of jobs) {
        if (keep) cache.set(j.key, { raw: j.raw, text: j.text, dbId: j.dbId });
        else cache.delete(j.key);
      }
      announce(jobs.map((j) => j.key));
    });

  let rebuilding = null;
  /** The index was found short: refill it in the background (one at a time); reads use a full scan meanwhile. */
  const rebuildIndex = () => {
    rebuilding ??= ensureDbIdIndex(conn, KeyRange, { force: true }).catch(() => {}).finally(() => (rebuilding = null));
  };
  const records = {
    async list() {
      const out = [];
      for (const col of ENC_COLLECTIONS) {
        const keys = await conn.run(RECORDS, "readonly", (s) => {
          const q = s[RECORDS].getAllKeys(rangeOf(KeyRange, col));
          return () => q.result;
        });
        for (const key of keys) if (key.length > col.length + 1) out.push({ key, col, id: key.slice(col.length + 1) });
      }
      return out;
    },
    get: (key) =>
      conn.run(RECORDS, "readonly", (s) => {
        const q = s[RECORDS].get(key);
        return () => q.result ?? null;
      }),
    /** Compare-and-set in one transaction, ordered with this adapter's own writes of the key. */
    set: (key, next, prev) =>
      queue([key], null, () =>
        conn.run([RECORDS, DBIDX], "readwrite", (s) => {
          const st = { ok: false };
          const g = s[RECORDS].get(key);
          g.onsuccess = () => {
            if ((g.result ?? null) !== prev) return;
            s[RECORDS].put(next, key);
            idxSet(s, key, next);
            st.ok = true;
          };
          return () => st.ok;
        })
      ).then((ok) => {
        if (ok) {
          cache.delete(key);
          announce([key]);
        }
        return ok;
      })
  };

  return {
    name: "indexeddb",
    label: "this browser",
    auth: null,
    browserCache: true,
    records,
    async list(col, filter) {
      const viaIndex = useIndex && col === "rows" && filter && typeof filter.dbId === "string";
      let pair = viaIndex
        ? await conn.run([RECORDS, DBIDX], "readonly", (s) => {
          // the rows of this database (index) plus the encrypted rows (their dbId is only known once opened); one snapshot
          const out = { keys: [], vals: [], scan: null };
          const nRows = s[RECORDS].count(rangeOf(KeyRange, "rows"));
          const nIdx = s[DBIDX].count();
          const nDb = s[DBIDX].index("dbId").count(KeyRange.only(filter.dbId));
          const byDb = s[DBIDX].index("dbId").getAllKeys(KeyRange.only(filter.dbId));
          nDb.onsuccess = () => {
            // a database that owns a big share of the rows is read with one range read: a get() per key costs about
            // four times more per row than reading the whole range (measured in Chromium), so the index only pays for small databases
            if (nRows.result !== nIdx.result || nDb.result * SCAN_SHARE < nRows.result) return;
            const range = rangeOf(KeyRange, "rows");
            if (typeof s[RECORDS].getAllRecords === "function") out.scan = s[RECORDS].getAllRecords({ query: range });
            else out.scan = [s[RECORDS].getAllKeys(range), s[RECORDS].getAll(range)];
          };
          byDb.onsuccess = () => {
            if (out.scan) return;
            const enc = s[DBIDX].index("enc").getAllKeys(KeyRange.only(1));
            enc.onsuccess = () => {
              for (const k of new Set([...byDb.result, ...enc.result])) {
                const at = out.keys.push(k) - 1;
                const g = s[RECORDS].get(k);
                g.onsuccess = () => void (out.vals[at] = g.result);
              }
            };
          };
          return () => {
            if (nRows.result !== nIdx.result) return null; // the index is short (rows written around it): read everything
            if (out.scan) {
              const sc = out.scan;
              return Array.isArray(sc) ? [sc[0].result, sc[1].result] : [sc.result.map((x) => x.key), sc.result.map((x) => x.value)];
            }
            const live = out.keys.map((k, i) => [k, out.vals[i]]).filter(([, v]) => v !== undefined);
            return [live.map((x) => x[0]), live.map((x) => x[1])];
          };
        })
        : null;
      if (!pair) {
        if (viaIndex) rebuildIndex();
        pair = await conn.run(RECORDS, "readonly", (s) => {
          const ks = s[RECORDS].getAllKeys(rangeOf(KeyRange, col));
          const vs = s[RECORDS].getAll(rangeOf(KeyRange, col));
          return () => [ks.result, vs.result];
        });
      }
      const [keys, vals] = pair;
      const byDb = col === "rows" && filter && Object.prototype.hasOwnProperty.call(filter, "dbId");
      const p = col.length + 1;
      const got = [];
      const waits = [];
      try {
        keys.forEach((key, i) => {
          const raw = vals[i];
          if (byDb) {
            const hit = cache.get(key);
            if (hit && hit.raw === raw && hit.dbId !== filter.dbId) return; // known to be another database's row
          }
          let r;
          try {
            r = entryFor(col, key.slice(p), key, raw);
          } catch (e) {
            r = corrupt(key, e);
          }
          const o = { key, r };
          if (typeof r?.then === "function") waits.push(r.then((v) => void (o.r = v), (e) => void (o.r = corrupt(key, e))));
          got.push(o);
        });
      } finally {
        for (const w of waits) w.catch(() => {});
      }
      await Promise.all(waits);
      const out = [];
      for (const { r } of got) {
        if (!r) continue;
        if (byDb && r.entry.dbId !== filter.dbId) continue;
        const item = recordOf(r);
        if (item && matches(item, filter)) out.push(item);
      }
      return out;
    },
    async get(col, id) {
      const key = keyOf(col, id);
      const raw = await records.get(key);
      const r = await entryFor(col, id, key, raw);
      return r ? recordOf(r) : null;
    },
    async set(col, id, data) {
      const key = keyOf(col, id);
      const text = JSON.stringify(data);
      const k = encKey(col);
      const dbId = dbIdOf(data, text);
      await queue([key], k ? encrypt(k, col, id, text) : null, (raw) => putAll(col, [{ key, raw: k ? raw : text, text, dbId }], k));
    },
    /**
     * Same result as set(col, r.id, r) for each record in order (a later duplicate id wins), in one transaction:
     * either every record is saved or none is (e.g. on quota). Encryption runs in parallel first.
     */
    async setMany(col, list) {
      const k = encKey(col);
      const jobs = list.map((data) => {
        const text = JSON.stringify(data);
        return { key: keyOf(col, data.id), id: data.id, text, dbId: dbIdOf(data, text) };
      });
      if (!jobs.length) return;
      const encAll = k ? Promise.all(jobs.map((j) => encrypt(k, col, j.id, j.text))) : null;
      await queue(jobs.map((j) => j.key), encAll, (raws) => {
        jobs.forEach((j, i) => (j.raw = k ? raws[i] : j.text));
        return putAll(col, jobs, k);
      });
    },
    async remove(col, id) {
      const key = keyOf(col, id);
      await queue([key], null, () =>
        conn.run([RECORDS, DBIDX], "readwrite", (s) => {
          s[RECORDS].delete(key);
          idxSet(s, key, null);
        }, { commit: true }).then(() => {
          cache.delete(key);
          announce([key]);
        })
      );
    },
    dropCache: () => cache.clear(),
    get cacheSize() {
      return cache.size;
    },
    /** For tests: close the connection and the channel. */
    close() {
      conn.close();
      try {
        channel?.close();
      } catch {
        // already closed
      }
    }
  };
}
