// adapters/indexeddb.js against the in-house fake IndexedDB (fixtures/fake-idb.js): CRUD, setMany, list, encryption,
// the one-time localStorage migration (fresh, interrupted + rerun, failure keeps localStorage), quota, cross-tab, store.js 'auto'.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeIndexedDB } from "./fixtures/fake-idb.js";
import { openIndexedDbAdapter, IDB_FLAG, IDB_NAME } from "../../source/app/js/adapters/indexeddb.js";
import { createLocalAdapter, migrateBrowserCopy, recordKeys } from "../../source/app/js/adapters/local.js";
import { createStore } from "../../source/app/js/store.js";
import { createKeyFile, createKeyring, isEnvelope } from "../../source/app/js/crypto.js";

const memStorage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    map: m
  };
};
const open = (fake, storage = memStorage(), extra = {}) =>
  openIndexedDbAdapter({ indexedDB: fake.indexedDB, IDBKeyRange: fake.IDBKeyRange, storage, Channel: null, locks: null, ...extra });
/** Everything in the records store: Map key -> stored string. */
async function dump(fake, store = "records") {
  const db = await new Promise((res, rej) => {
    const r = fake.indexedDB.open(IDB_NAME);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  try {
    return await new Promise((res, rej) => {
      const t = db.transaction(store, "readonly");
      const ks = t.objectStore(store).getAllKeys();
      const vs = t.objectStore(store).getAll();
      t.oncomplete = () => res(new Map(ks.result.map((k, i) => [k, vs.result[i]])));
      t.onabort = () => rej(t.error);
    });
  } finally {
    db.close();
  }
}
const page = (i) => ({ id: `p${i}`, type: "doc", title: `Page ${i}`, createdAt: i, blocks: [{ type: "p", text: "x".repeat(i % 7) }] });
const row = (i, dbId) => ({ id: `r${i}`, dbId, values: { a: i }, createdAt: i });
async function keyringFor(storage, browser = "on") {
  const ring = createKeyring({ storage });
  const { file, dek } = await createKeyFile({ pin: "1234", iterations: 1000 });
  ring.adopt(dek, file);
  ring.saveSettings({ browser });
  return { ring, dek, file };
}

test("CRUD, list with and without a dbId filter, fresh objects on every read", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  assert.equal(a.name, "indexeddb");
  assert.equal(a.browserCache, true);
  await a.set("pages", "p1", page(1));
  await a.set("rows", "r1", row(1, "A"));
  await a.set("rows", "r2", row(2, "B"));
  await a.set("rows", "r3", row(3, "A"));
  assert.deepEqual(await a.get("pages", "p1"), page(1));
  assert.equal(await a.get("pages", "nope"), null);
  const got = await a.get("pages", "p1");
  got.title = "mutated";
  assert.equal((await a.get("pages", "p1")).title, "Page 1");
  assert.deepEqual((await a.list("rows", { dbId: "A" })).map((r) => r.id).sort(), ["r1", "r3"]);
  assert.deepEqual((await a.list("rows", { dbId: "B" })).map((r) => r.id), ["r2"]);
  assert.equal((await a.list("rows")).length, 3);
  assert.deepEqual((await a.list("pages")).map((p) => p.id), ["p1"]);
  // A row that changes database is found under the new one (cache keyed by the stored string).
  await a.set("rows", "r1", row(1, "B"));
  assert.deepEqual((await a.list("rows", { dbId: "B" })).map((r) => r.id).sort(), ["r1", "r2"]);
  // Ids with ":" and odd characters stay in their collection; a "pages;" id prefix doesn't leak into "pages".
  await a.set("pages", "a:b/c", { id: "a:b/c" });
  await a.set("pagesx", "z", { id: "z" });
  assert.deepEqual((await a.list("pages")).map((p) => p.id).sort(), ["a:b/c", "p1"]);
  await a.remove("pages", "p1");
  assert.equal(await a.get("pages", "p1"), null);
  assert.deepEqual((await a.list("pages")).map((p) => p.id), ["a:b/c"]);
  // Stored as the same strings local.js would keep.
  const d = await dump(fake);
  assert.equal(d.get("rows:r2"), JSON.stringify(row(2, "B")));
  a.close();
});

test("writes of one key land in call order; setMany equals N sets, in one transaction", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  const ps = [];
  for (let i = 0; i < 20; i++) ps.push(a.set("pages", "p", { id: "p", n: i }));
  await Promise.all(ps);
  assert.equal((await a.get("pages", "p")).n, 19);
  // Plain writes start their transactions at once (no waiting for the previous one to finish): a read issued right
  // after them sees the last one.
  const w1 = a.set("pages", "q", { id: "q", v: 1 });
  const w2 = a.set("pages", "q", { id: "q", v: 2 });
  const r = a.get("pages", "q");
  await Promise.all([w1, w2]);
  assert.equal((await r).v, 2);
  a.close();
});

test("encrypted writes of one key keep call order; a plain write after an encrypting one waits for it", async () => {
  const fake = createFakeIndexedDB();
  const s = memStorage();
  const { ring } = await keyringFor(s, "on");
  const a = await open(fake, s, { keyring: ring });
  const ps = [];
  for (let i = 0; i < 10; i++) ps.push(a.set("pages", "p", { id: "p", n: i }));
  ps.push(a.setMany("pages", [{ id: "p", n: "many" }, { id: "o", n: 1 }]));
  ps.push(a.remove("pages", "o"));
  await Promise.all(ps);
  assert.equal((await a.get("pages", "p")).n, "many");
  assert.equal(await a.get("pages", "o"), null);
  // An encrypting write still in progress, then a plain write of the same key (settings changed in between).
  ring.saveSettings({ browser: "off" });
  const slow = (ring.saveSettings({ browser: "on" }), a.set("pages", "z", { id: "z", v: 1 }));
  ring.saveSettings({ browser: "off" });
  const fast = a.set("pages", "z", { id: "z", v: 2 });
  await Promise.all([slow, fast]);
  assert.equal((await a.get("pages", "z")).v, 2, "the later plain write wins");
  a.close();
});

test("setMany equals N sets", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  const recs = Array.from({ length: 50 }, (_, i) => row(i % 30, `d${i % 3}`));
  await a.setMany("rows", recs);
  const want = new Map(recs.map((r) => [r.id, r]));
  const all = await a.list("rows");
  assert.equal(all.length, 30);
  for (const r of all) assert.deepEqual(r, want.get(r.id));
  await a.setMany("rows", []);
  a.close();
});

test("quota: a clear error; setMany saves all or nothing; a failed set keeps the old value", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  await a.set("pages", "p", { id: "p", v: 1 });
  fake.setQuota(fake.usedBytes() + 2000);
  const big = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, dbId: "A", pad: "y".repeat(200) }));
  await assert.rejects(a.setMany("rows", big), (e) => e.code === "quota" && /storage is full/.test(e.message) && /QuotaExceededError/.test(e.message));
  assert.deepEqual(await a.list("rows"), [], "nothing of the failed batch was saved");
  await assert.rejects(a.set("pages", "p", { id: "p", v: 2, pad: "z".repeat(5000) }), (e) => e.code === "quota");
  assert.equal((await a.get("pages", "p")).v, 1);
  fake.setQuota(Infinity);
  await a.setMany("rows", big);
  assert.equal((await a.list("rows", { dbId: "A" })).length, 20);
  a.close();
});

test("encryption: envelopes at rest, same keyring rules as local.js, lock / unlock, migrateBrowserCopy round trip", async () => {
  const fake = createFakeIndexedDB();
  const s = memStorage();
  const { ring, dek } = await keyringFor(s, "off");
  const a = await open(fake, s, { keyring: ring });
  for (let i = 0; i < 8; i++) await a.set("pages", `p${i}`, page(i));
  await a.setMany("rows", [row(1, "A"), row(2, "B")]);
  let d = await dump(fake);
  assert.ok([...d.values()].every((v) => !isEnvelope(JSON.parse(v))), "plain while browser encryption is off");

  // Turn it on: the in-place job runs through the adapter's raw records.
  ring.saveSettings({ browser: "encrypting" });
  const r = await migrateBrowserCopy({ records: a.records, keyring: ring, target: "encrypted" });
  assert.equal(r.changed, 10);
  assert.deepEqual(r.failed, []);
  ring.saveSettings({ browser: "on" });
  d = await dump(fake);
  assert.ok([...d.values()].every((v) => isEnvelope(JSON.parse(v))));
  assert.ok(![...d.values()].some((v) => v.includes("Page 3")));
  assert.deepEqual(await a.get("pages", "p3"), page(3));
  assert.deepEqual((await a.list("rows", { dbId: "A" })).map((x) => x.id), ["r1"]);
  // New writes are encrypted too.
  await a.set("pages", "new", { id: "new", title: "secret" });
  assert.ok(isEnvelope(JSON.parse((await dump(fake)).get("pages:new"))));
  // Rerun skips everything.
  const again = await migrateBrowserCopy({ records: a.records, keyring: ring, target: "encrypted" });
  assert.equal(again.changed, 0);
  assert.equal(again.skipped, 11);

  // Lock: cache emptied, reads and writes refused.
  assert.ok(a.cacheSize > 0);
  ring.lock();
  assert.equal(a.cacheSize, 0);
  await assert.rejects(a.get("pages", "p1"), (e) => e.code === "locked");
  await assert.rejects(a.list("pages"), (e) => e.code === "locked");
  await assert.rejects(a.set("pages", "p1", page(1)), (e) => e.code === "locked");
  await assert.rejects(migrateBrowserCopy({ records: a.records, keyring: ring, target: "plain" }), (e) => e.code === "locked");
  ring.setKey(dek);
  assert.deepEqual(await a.get("pages", "p1"), page(1));

  // And back to plain.
  ring.saveSettings({ browser: "decrypting" });
  const back = await migrateBrowserCopy({ records: a.records, keyring: ring, target: "plain" });
  assert.equal(back.changed, 11);
  ring.saveSettings({ browser: "off" });
  d = await dump(fake);
  assert.ok([...d.values()].every((v) => !isEnvelope(JSON.parse(v))));
  assert.deepEqual(await a.get("pages", "p5"), page(5));
  a.close();
});

test("migrateBrowserCopy over IndexedDB: a quota failure part way loses nothing and resumes", async () => {
  const fake = createFakeIndexedDB();
  const s = memStorage();
  const { ring } = await keyringFor(s, "off");
  const a = await open(fake, s, { keyring: ring });
  const pages = Array.from({ length: 12 }, (_, i) => page(i));
  await a.setMany("pages", pages);
  ring.saveSettings({ browser: "encrypting" });
  let n = 0;
  fake.failNext(({ op }) => (op === "put" && ++n === 5 ? "QuotaExceededError" : null));
  await assert.rejects(migrateBrowserCopy({ records: a.records, keyring: ring, target: "encrypted" }), (e) => e.code === "quota");
  for (const p of pages) assert.deepEqual(await a.get("pages", p.id), p); // mixed state reads fine
  const r = await migrateBrowserCopy({ records: a.records, keyring: ring, target: "encrypted" });
  assert.equal(r.changed + r.skipped, 12);
  assert.ok([...(await dump(fake)).values()].every((v) => isEnvelope(JSON.parse(v))));
  a.close();
});

/** localStorage holding a workspace written by the local adapter (optionally encrypted), plus settings keys. */
async function legacyStorage({ n = 30, ring = null } = {}) {
  const s = memStorage({ "denotion:prefs": '{"mode":"dark"}', "denotion:storage-locations": "[]", "denotion:pin": '{"v":1}' });
  const local = createLocalAdapter(s, "denotion", { keyring: ring, win: null });
  for (let i = 0; i < n; i++) await local.set("pages", `p${i}`, page(i));
  await local.setMany("rows", Array.from({ length: n }, (_, i) => row(i, `p${i % 3}`)));
  await local.set("tombstones", "pages:gone", { id: "pages:gone", col: "pages", rid: "gone", deletedAt: 5, synced: false });
  return s;
}
const settingsKeys = (s) => [...s.map.keys()].filter((k) => !/^denotion:(pages|rows|tombstones):/.test(k)).sort();

test("migration (fresh): every record copied as-is and verified, then removed from localStorage; settings stay", async () => {
  const fake = createFakeIndexedDB();
  const s = await legacyStorage();
  const before = new Map(recordKeys(s).map(({ key, col, id }) => [`${col}:${id}`, s.getItem(key)]));
  assert.equal(before.size, 61);
  const a = await open(fake, s);
  assert.deepEqual(a.migration, { copied: 61, removed: 61, conflicts: 0, already: false });
  assert.deepEqual(await dump(fake), before);
  assert.equal(recordKeys(s).length, 0);
  assert.deepEqual(settingsKeys(s), [IDB_FLAG, "denotion:pin", "denotion:prefs", "denotion:storage-locations"].sort());
  assert.equal(s.getItem("denotion:prefs"), '{"mode":"dark"}');
  assert.ok((await dump(fake, "meta")).get("migrated-from-localstorage").count === 61);
  assert.equal((await a.list("rows", { dbId: "p1" })).length, 10);
  a.close();
  // Next start: nothing left to do.
  const b = await open(fake, s);
  assert.deepEqual(b.migration, { copied: 0, removed: 0, conflicts: 0, already: true });
  assert.equal((await b.list("pages")).length, 30);
  b.close();
});

test("migration of an encrypted browser copy keeps the envelopes; the adapter reads them", async () => {
  const fake = createFakeIndexedDB();
  const keys = memStorage();
  const { ring } = await keyringFor(keys, "on");
  const s = await legacyStorage({ n: 6, ring });
  assert.ok(recordKeys(s).every(({ key }) => isEnvelope(JSON.parse(s.getItem(key)))));
  const a = await open(fake, s, { keyring: ring });
  assert.ok([...(await dump(fake)).values()].every((v) => isEnvelope(JSON.parse(v))));
  assert.deepEqual(await a.get("pages", "p4"), page(4));
  assert.equal((await a.list("rows", { dbId: "p0" })).length, 2);
  a.close();
});

test("migration failure leaves localStorage intact; a rerun starts clean (stale partial copies are cleared)", async () => {
  const fake = createFakeIndexedDB();
  const s = await legacyStorage({ n: 10 });
  const snapshot = new Map(s.map);
  // 1. The copy fails part way (quota): the transaction rolls back.
  let n = 0;
  fake.failNext(({ op }) => (op === "put" && ++n === 7 ? "QuotaExceededError" : null));
  await assert.rejects(open(fake, s), (e) => e.code === "migration" && /IndexedDB/.test(e.message));
  assert.deepEqual(s.map, snapshot);
  assert.equal((await dump(fake)).size, 0, "nothing half-copied");
  // 2. The verify step fails: still nothing removed, no marker.
  fake.failNext(({ op }) => (op === "getAll" ? "UnknownError" : null));
  await assert.rejects(open(fake, s), (e) => e.code === "migration");
  assert.deepEqual(s.map, snapshot);
  assert.equal((await dump(fake, "meta")).size, 0);
  assert.equal((await dump(fake)).size, 0, "copy and verify are one transaction");
  // Stale records in IndexedDB without a marker (e.g. written by some earlier build), while the app ran on
  // localStorage and p3 was deleted there: the rerun must not resurrect anything from them.
  await new Promise((res, rej) => {
    const r = fake.indexedDB.open(IDB_NAME);
    r.onsuccess = () => {
      const t = r.result.transaction("records", "readwrite");
      t.objectStore("records").put(JSON.stringify(page(3)), "pages:p3");
      t.objectStore("records").put("{}", "pages:zombie");
      t.oncomplete = () => (r.result.close(), res());
      t.onabort = () => rej(t.error);
    };
  });
  s.removeItem("denotion:pages:p3");
  const a = await open(fake, s);
  assert.equal(await a.get("pages", "zombie"), null);
  assert.equal(a.migration.copied, 20);
  assert.equal(await a.get("pages", "p3"), null);
  assert.deepEqual(await a.get("pages", "p4"), page(4));
  assert.equal(recordKeys(s).length, 0);
  a.close();
});

test("migration interrupted after the marker: leftovers are filled in, removed, or kept on conflict", async () => {
  const fake = createFakeIndexedDB();
  const s = await legacyStorage({ n: 5 });
  // Removal fails (e.g. the tab closed part way): keys stay behind.
  const realRemove = s.removeItem;
  let removals = 0;
  s.removeItem = (k) => {
    if (++removals > 4) throw new Error("gone");
    realRemove(k);
  };
  const a = await open(fake, s);
  s.removeItem = realRemove;
  assert.equal(a.migration.removed, 4);
  const left = recordKeys(s).length;
  assert.ok(left > 0);
  // Edits after the migration live in IndexedDB only.
  await a.set("pages", "p4", { ...page(4), title: "edited" });
  a.close();
  // An older app version in another tab writes a record IndexedDB doesn't have, and a different p4.
  s.setItem("denotion:pages:old-tab", JSON.stringify({ id: "old-tab" }));
  s.setItem("denotion:pages:p4", JSON.stringify({ ...page(4), title: "older tab" }));
  const b = await open(fake, s);
  assert.equal(b.migration.already, true);
  assert.equal(b.migration.conflicts, 1);
  assert.match(b.note, /left in localStorage/);
  assert.equal((await b.get("pages", "p4")).title, "edited", "IndexedDB is never overwritten after the marker");
  assert.deepEqual(await b.get("pages", "old-tab"), { id: "old-tab" });
  assert.deepEqual(recordKeys(s).map((k) => k.key), ["denotion:pages:p4"], "only the conflicting copy stays");
  b.close();
});

test("two tabs migrating at once: one copies, the other sees the marker", async () => {
  const fake = createFakeIndexedDB();
  const s = await legacyStorage({ n: 8 });
  const [a, b] = await Promise.all([open(fake, s), open(fake, s)]);
  assert.equal([a.migration.already, b.migration.already].filter(Boolean).length, 1);
  assert.equal((await a.list("pages")).length, 8);
  assert.equal((await b.list("rows")).length, 8);
  assert.equal(recordKeys(s).length, 0);
  a.close();
  b.close();
});

test("cross-tab: a write in one tab is read at once in another, also with a cached encrypted value", async () => {
  const fake = createFakeIndexedDB();
  const s = memStorage();
  const { ring } = await keyringFor(s, "on");
  // A tiny BroadcastChannel stand-in shared by both "tabs".
  const subs = new Set();
  class Channel {
    constructor() {
      subs.add(this);
    }
    postMessage(data) {
      for (const c of subs) if (c !== this) queueMicrotask(() => c.onmessage?.({ data }));
    }
    close() {
      subs.delete(this);
    }
  }
  const a = await open(fake, s, { keyring: ring, Channel });
  const b = await open(fake, s, { keyring: ring, Channel });
  await a.set("pages", "p", { id: "p", v: 1 });
  assert.equal((await b.get("pages", "p")).v, 1);
  assert.ok(b.cacheSize > 0);
  await a.set("pages", "p", { id: "p", v: 2 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.cacheSize, 0, "the broadcast dropped b's cached plaintext");
  assert.equal((await b.get("pages", "p")).v, 2);
  // Even without the broadcast, reads compare the stored string, so nothing stale is returned.
  const c = await open(fake, s, { keyring: ring });
  await c.get("pages", "p");
  await a.set("pages", "p", { id: "p", v: 3 });
  assert.equal((await c.get("pages", "p")).v, 3);
  for (const x of [a, b, c]) x.close();
});

test("a reset (deleteDatabase) isn't blocked by an open adapter", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  await a.set("pages", "p", { id: "p" });
  await new Promise((res, rej) => {
    const r = fake.indexedDB.deleteDatabase(IDB_NAME);
    r.onsuccess = res;
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error("blocked"));
  });
  // The adapter reopens (an empty database) on next use instead of failing.
  assert.equal(await a.get("pages", "p"), null);
  a.close();
});

test("store.js auto: IndexedDB first; migration failure -> localStorage with a note; after the move -> memory, never an empty localStorage", async () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { value: {}, configurable: true, writable: true });
  try {
    const made = (name) => async () => ({ name });
    const ok = { indexeddb: made("indexeddb"), local: made("local"), memory: made("memory") };
    assert.equal((await createStore({}, { adapters: ok, moved: () => false })).name, "indexeddb");
    const failing = (code) => ({ ...ok, indexeddb: async () => { throw Object.assign(new Error("Couldn't move this browser's copy to IndexedDB (x)."), { code }); } });
    const quiet = console.error;
    console.error = () => {};
    try {
      const l = await createStore({}, { adapters: failing("migration"), moved: () => false });
      assert.equal(l.name, "local");
      assert.match(l.note, /still in localStorage/);
      const m = await createStore({}, { adapters: failing("unavailable"), moved: () => true });
      assert.equal(m.name, "memory");
      assert.match(m.note, /nothing is shown or saved/);
    } finally {
      console.error = quiet;
    }
    assert.equal((await createStore({ adapter: "local" }, { adapters: ok })).name, "local");
    assert.equal((await createStore({ adapter: "indexeddb" }, { adapters: ok })).name, "indexeddb");
  } finally {
    if (had) Object.defineProperty(globalThis, "indexedDB", had);
    else delete globalThis.indexedDB;
  }
});

test("store.js auto without IndexedDB keeps using localStorage", async () => {
  assert.equal(globalThis.indexedDB, undefined);
  const s = await createStore({}, { adapters: { local: async () => ({ name: "local" }), memory: async () => ({ name: "memory" }) } });
  assert.equal(s.name, "local");
  assert.equal(s.note, undefined);
});

// ---------- rows-by-database index (version 2) ----------
const ids = (list) => list.map((r) => r.id).sort();
test("dbidx: list(rows, {dbId}) uses the index and matches a full scan through set, setMany, remove, records.set", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  await a.setMany("rows", [row(1, "dbA"), row(2, "dbB"), row(3, "dbA")]);
  await a.set("rows", "r4", row(4, "dbA"));
  const dumpOf = async () => dump(fake, "dbidx");
  assert.deepEqual([...(await dumpOf()).entries()].sort(), [["rows:r1", { dbId: "dbA" }], ["rows:r2", { dbId: "dbB" }], ["rows:r3", { dbId: "dbA" }], ["rows:r4", { dbId: "dbA" }]]);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbA" })), ["r1", "r3", "r4"]);
  await a.remove("rows", "r3");
  await a.set("rows", "r1", row(1, "dbB")); // moved to another database
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbA" })), ["r4"]);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbB" })), ["r1", "r2"]);
  assert.deepEqual(ids(await a.list("rows", { dbId: "none" })), []);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbB", id: "r2" })), ["r2"], "other filter keys still apply");
  assert.equal((await a.list("rows")).length, 3);
  // the compare-and-set used by browser-copy encryption keeps it current too
  const cur = await a.records.get("rows:r4");
  assert.equal(await a.records.set("rows:r4", JSON.stringify(row(4, "dbZ")), cur), true);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbZ" })), ["r4"]);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbA" })), []);
  // pages never enter it
  await a.set("pages", "p1", page(1));
  assert.equal((await dumpOf()).has("pages:p1"), false);
  a.close();
});
test("dbidx: a version-1 database is upgraded safely and the index is filled once from the rows already there", async () => {
  const fake = createFakeIndexedDB();
  // a version-1 database as the previous app wrote it
  await new Promise((res, rej) => {
    const r = fake.indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("records");
      r.result.createObjectStore("meta");
    };
    r.onsuccess = () => {
      const t = r.result.transaction(["records", "meta"], "readwrite");
      t.objectStore("records").put(JSON.stringify(row(1, "dbA")), "rows:r1");
      t.objectStore("records").put(JSON.stringify(row(2, "dbB")), "rows:r2");
      t.objectStore("records").put(JSON.stringify(page(1)), "pages:p1");
      t.objectStore("meta").put({ v: 1 }, "migrated-from-localstorage");
      t.oncomplete = () => {
        r.result.close();
        res();
      };
      t.onabort = () => rej(t.error);
    };
  });
  const a = await open(fake);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbA" })), ["r1"]);
  assert.equal((await a.get("pages", "p1")).title, "Page 1", "nothing else changed");
  a.close();
  const again = await open(fake); // the marker stops a second fill; data is intact
  assert.deepEqual(ids(await again.list("rows", { dbId: "dbB" })), ["r2"]);
  again.close();
});
test("dbidx: encrypted rows never put their database id in the index, and are still found", async () => {
  const fake = createFakeIndexedDB();
  const storage = memStorage();
  const { ring: keyring } = await keyringFor(storage, "on");
  const a = await open(fake, storage, { keyring });
  await a.set("rows", "r1", row(1, "dbA"));
  await a.set("rows", "r2", row(2, "dbB"));
  assert.deepEqual([...(await dump(fake, "dbidx")).values()], [{ enc: 1 }, { enc: 1 }]);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbA" })), ["r1"]);
  a.close();
});
test("dbidx: with the index off the same answers come from a full scan", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake, memStorage(), { useIndex: false });
  await a.setMany("rows", [row(1, "dbA"), row(2, "dbB")]);
  assert.deepEqual(ids(await a.list("rows", { dbId: "dbA" })), ["r1"]);
  a.close();
});
test("dbidx: rows written around the adapter (a script, an older app version) are never hidden; the index heals", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  await a.set("rows", "r1", row(1, "dbA"));
  a.close();
  // write a row straight into the records store, as seed scripts and older versions do
  await new Promise((res, rej) => {
    const r = fake.indexedDB.open(IDB_NAME, 2);
    r.onsuccess = () => {
      const t = r.result.transaction("records", "readwrite");
      t.objectStore("records").put(JSON.stringify(row(2, "dbA")), "rows:r2");
      t.oncomplete = () => {
        r.result.close();
        res();
      };
      t.onabort = () => rej(t.error);
    };
  });
  const b = await open(fake); // opening notices the count mismatch and refills the index
  assert.deepEqual(ids(await b.list("rows", { dbId: "dbA" })), ["r1", "r2"]);
  // and a write that lands after the adapter opened: the list still sees it (full scan), then the index heals
  await new Promise((res, rej) => {
    const r = fake.indexedDB.open(IDB_NAME, 2);
    r.onsuccess = () => {
      const t = r.result.transaction("records", "readwrite");
      t.objectStore("records").put(JSON.stringify(row(3, "dbA")), "rows:r3");
      t.oncomplete = () => {
        r.result.close();
        res();
      };
      t.onabort = () => rej(t.error);
    };
  });
  assert.deepEqual(ids(await b.list("rows", { dbId: "dbA" })), ["r1", "r2", "r3"]);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(ids(await b.list("rows", { dbId: "dbA" })), ["r1", "r2", "r3"]);
  assert.equal((await dump(fake, "dbidx")).size, 3);
  b.close();
});
test("dbidx: a database owning many rows (range read) and a small one (index reads) give the same rows as a full scan", async () => {
  const fake = createFakeIndexedDB();
  const a = await open(fake);
  const list = [];
  for (let i = 0; i < 60; i++) list.push(row(i, i < 40 ? "big" : i < 43 ? "small" : "mid" + (i % 3)));
  await a.setMany("rows", list);
  const plain = await open(fake, memStorage(), { useIndex: false });
  for (const db of ["big", "small", "mid0", "mid1", "mid2", "none"]) {
    assert.deepEqual(ids(await a.list("rows", { dbId: db })), ids(await plain.list("rows", { dbId: db })), db);
  }
  assert.equal((await a.list("rows", { dbId: "big" })).length, 40);
  assert.equal((await a.list("rows", { dbId: "small" })).length, 3);
  a.close();
  plain.close();
});
