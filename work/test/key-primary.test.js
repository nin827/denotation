// Ticket 034 (owner answers 1 and 2): the key column is the primary key (dbNames.syncKey / withPrimaryKey, ws.updateColumns,
// ws.setPrimaryKey, the load-time migration), composite key checks, and case-insensitive key checks by default.
import { test } from "node:test";
import assert from "node:assert/strict";
import { syncKey, withPrimaryKey, keySyncPending, withKeys } from "../../source/app/js/dbNames.js";
import { keyProblems } from "../../source/app/js/keyCheck.js";
import { evalExpression } from "../../source/app/js/formula.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";

const C = (id, type = "text", extra = {}) => ({ id, name: id, type, config: {}, ...extra });
const DB = (columns, extra = {}) => ({ id: "d1", type: "database", name: "db", title: "DB", createdAt: 1, updatedAt: 5, columns, ...extra });
const keysOf = (db) => db.columns.filter((c) => c.key === true).map((c) => c.id);

test("syncKey on load: explicit primary key wins, else the first key column becomes it", () => {
  // primaryKey unset, one key column -> it becomes the primary key
  let s = syncKey(DB([C("a"), C("b", "text", { key: true })]));
  assert.equal(s.primaryKey, "b");
  assert.deepEqual(keysOf(s), ["b"]);
  // primaryKey set, no key column -> it is marked
  s = syncKey(DB([C("a"), C("b")], { primaryKey: "a" }));
  assert.deepEqual(keysOf(s), ["a"]);
  assert.equal(s.primaryKey, "a");
  // both set and different -> the primary key wins, the other mark is cleared
  s = syncKey(DB([C("a", "text", { key: true }), C("b")], { primaryKey: "b" }));
  assert.deepEqual(keysOf(s), ["b"]);
  // several key columns and no primary key -> the first in column order
  s = syncKey(DB([C("a"), C("b", "number", { key: true }), C("c", "text", { key: true })]));
  assert.equal(s.primaryKey, "b");
  assert.deepEqual(keysOf(s), ["b"]);
  // a primary key on a date column: no column can be marked; key marks elsewhere are cleared
  s = syncKey(DB([C("d", "date"), C("a", "text", { key: true })], { primaryKey: "d" }));
  assert.deepEqual(keysOf(s), []);
  assert.equal(s.primaryKey, "d");
  // composite: every text / number part is marked
  s = syncKey(DB([C("a"), C("b", "number"), C("c", "date"), C("x", "text", { key: true })], { primaryKey: ["a", "b", "c"] }));
  assert.deepEqual(keysOf(s), ["a", "b"]);
  assert.deepEqual(s.primaryKey, ["a", "b", "c"]);
});

test("syncKey leaves consistent databases (and the default key) alone", () => {
  for (const db of [
    DB([C("a"), C("b")]), // default key: the first text column, never marked
    DB([C("a", "text", { key: true })], { primaryKey: "a" }),
    DB([C("a", "text", { key: true }), C("b", "number", { key: true })], { primaryKey: ["a", "b"] }),
    DB([C("a")], { primaryKey: "gone" }), // names a removed column: kept as stored on load
    DB([C("a", "text", { key: true })], { primaryKey: ["a"] }) // an older one-element array: kept as stored
  ]) {
    const before = JSON.stringify(db);
    assert.equal(syncKey(db), db, before);
    assert.equal(JSON.stringify(db), before);
  }
  assert.equal(syncKey(null), null);
  assert.equal(keySyncPending([{ id: "v", type: "database", sourceId: "d1", columns: [C("a", "text", { key: true })] }]), false); // linked views
});

test("syncKey on save follows the switch that changed", () => {
  const prev = [C("a", "text", { key: true }), C("b")];
  // b turned on -> b is the primary key, a unmarked
  let s = syncKey(DB([C("a", "text", { key: true }), C("b", "text", { key: true })], { primaryKey: "a" }), prev);
  assert.equal(s.primaryKey, "b");
  assert.deepEqual(keysOf(s), ["b"]);
  // a turned off -> no primary key (back to the default)
  s = syncKey(DB([C("a"), C("b")], { primaryKey: "a" }), prev);
  assert.equal("primaryKey" in s, false);
  assert.deepEqual(keysOf(s), []);
  // a composite part turned off -> the other parts stay (one part left = a single key)
  const cprev = [C("a", "text", { key: true }), C("b", "text", { key: true }), C("c", "number", { key: true })];
  s = syncKey(DB([C("a"), C("b", "text", { key: true }), C("c", "number", { key: true })], { primaryKey: ["a", "b", "c"] }), cprev);
  assert.deepEqual(s.primaryKey, ["b", "c"]);
  s = syncKey(DB([C("a"), C("b", "text", { key: true })], { primaryKey: ["a", "b"] }), cprev.slice(0, 2));
  assert.equal(s.primaryKey, "b");
  // a key column changed to a date column -> it leaves the key
  s = syncKey(DB([C("a", "date"), C("b")], { primaryKey: "a" }), prev);
  assert.equal("primaryKey" in s, false);
  // nothing changed in the switches: the save stores the clean form (a deleted key column leaves the key)
  s = syncKey(DB([C("b")], { primaryKey: "a" }), prev);
  assert.equal("primaryKey" in s, false);
});

test("withPrimaryKey marks exactly the key columns; empty clears", () => {
  const db = DB([C("a", "text", { key: true }), C("b"), C("n", "number")], { primaryKey: "a" });
  let s = withPrimaryKey(db, ["b", "n"]);
  assert.deepEqual(s.primaryKey, ["b", "n"]);
  assert.deepEqual(keysOf(s), ["b", "n"]);
  s = withPrimaryKey(db, []);
  assert.equal("primaryKey" in s, false);
  assert.deepEqual(keysOf(s), []);
  assert.equal(withPrimaryKey(db, "a"), db); // unchanged -> same object
});

test("fuzz: syncKey is idempotent and always consistent", () => {
  let seed = 4242;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const types = ["text", "number", "date", "select", "relation"];
  for (let t = 0; t < 500; t++) {
    const cols = Array.from({ length: 1 + rnd(5) }, (_, i) => {
      const type = types[rnd(types.length)];
      return C(`c${i}`, type, (type === "text" || type === "number") && rnd(3) === 0 ? { key: true } : {});
    });
    const ids = cols.map((c) => c.id).concat("gone");
    const pkPick = rnd(4);
    const extra = pkPick === 0 ? {} : pkPick === 1 ? { primaryKey: ids[rnd(ids.length)] } : { primaryKey: [...new Set([ids[rnd(ids.length)], ids[rnd(ids.length)], ids[rnd(ids.length)]])] };
    const db = DB(cols, extra);
    const prev = rnd(2) ? cols.map((c) => ({ ...c, key: rnd(2) === 0 ? true : undefined })) : null;
    const once = syncKey(db, prev);
    assert.equal(syncKey(once), once, JSON.stringify({ db, prev }));
    // consistent: the marked columns are the text / number columns of the explicit primary key
    const raw = once.primaryKey === undefined ? [] : Array.isArray(once.primaryKey) ? once.primaryKey : [once.primaryKey];
    const want = once.columns.filter((c) => raw.includes(c.id) && c.type !== "relation" && (c.type === "text" || c.type === "number")).map((c) => c.id);
    assert.deepEqual(keysOf(once), want, JSON.stringify({ db, prev, once }));
  }
});

test("composite key check: the combination must be filled in and unique", () => {
  const a = C("a", "text", { key: true });
  const b = C("b", "number", { key: true });
  const db = DB([a, b], { primaryKey: ["a", "b"] });
  const rows = [
    { id: "r1", values: { a: "x", b: 1 } },
    { id: "r2", values: { a: "X", b: 2 } }, // same a, other b: fine
    { id: "r3", values: { a: " x ", b: 1 } }, // same as r1 ignoring case and spaces
    { id: "r4", values: { a: "y", b: null } } // a part is blank
  ];
  for (const col of [a, b]) {
    const m = keyProblems(rows, col, db);
    assert.equal(m.get("r1"), "duplicate");
    assert.equal(m.get("r3"), "duplicate");
    assert.equal(m.has("r2"), false);
    assert.equal(m.get("r4"), "blank");
  }
  // without the database each column is checked alone (older callers)
  assert.equal(keyProblems(rows, a).get("r2"), "duplicate");
  // a sensitive part keeps "x" and "X" apart
  const as = { ...a, keyCase: "sensitive" };
  const m = keyProblems(rows, as, { ...db, columns: [as, b] });
  assert.equal(m.get("r1"), "duplicate");
  assert.equal(m.get("r3"), "duplicate");
});

test("#row lookups follow the key's case setting", () => {
  const rows = [{ id: "r1", dbId: "d1", values: { a: "Apple", p: 1 } }, { id: "r2", dbId: "d1", values: { a: "Pear", p: 2 } }];
  const db = DB([C("a", "text", { key: true }), C("p", "number")], { primaryKey: "a" });
  const val = (d, src) => evalExpression(src, { databases: [{ db: d, rows }] });
  assert.equal(val(db, "#row.db.apple.p").value, 1);
  const sens = { ...db, columns: [C("a", "text", { key: true, keyCase: "sensitive" }), C("p", "number")] };
  assert.equal(val(sens, "#row.db.Apple.p").value, 1);
  assert.equal(val(sens, "#row.db.apple.p").error, "#N/A");
  assert.equal(val(sens, "#row.db.[ Apple ].p").value, 1); // still trimmed
});

test("workspace: setPrimaryKey and updateColumns keep col.key and primaryKey together", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "Fruit" });
  await ws.updateColumns(db, [C("a"), C("b"), C("d", "date")]);
  // Primary key… with one column marks it
  await ws.setPrimaryKey(db.id, ["b"]);
  let p = await ws.getPage(db.id);
  assert.equal(p.primaryKey, "b");
  assert.deepEqual(keysOf(p), ["b"]);
  // key switch on a: a becomes the primary key, b unmarked
  await ws.updateColumns(p, p.columns.map((c) => (c.id === "a" ? { ...c, key: true } : c)));
  p = await ws.getPage(db.id);
  assert.equal(p.primaryKey, "a");
  assert.deepEqual(keysOf(p), ["a"]);
  // composite via Primary key…
  await ws.setPrimaryKey(db.id, ["a", "b", "d"]);
  p = await ws.getPage(db.id);
  assert.deepEqual(p.primaryKey, ["a", "b", "d"]);
  assert.deepEqual(keysOf(p), ["a", "b"]);
  // switch off b: it leaves the composite key
  await ws.updateColumns(p, p.columns.map((c) => (c.id === "b" ? { ...c, key: undefined } : c)));
  p = await ws.getPage(db.id);
  assert.deepEqual(p.primaryKey, ["a", "d"]);
  // Primary key… cleared: back to the default, no key column
  await ws.setPrimaryKey(db.id, []);
  p = await ws.getPage(db.id);
  assert.equal(p.primaryKey, undefined);
  assert.deepEqual(keysOf(p), []);
});

test("migration on load: keys synced, updatedAt kept, idempotent", async () => {
  const store = createMemoryAdapter();
  const pages = [
    { ...DB([C("a"), C("b", "text", { key: true })]), id: "d1", name: "one", updatedAt: 111 },
    { ...DB([C("a"), C("b")], { primaryKey: "a" }), id: "d2", name: "two", createdAt: 2, updatedAt: 222 },
    { ...DB([C("a", "text", { key: true }), C("b")], { primaryKey: "b" }), id: "d3", name: "three", createdAt: 3, updatedAt: 333 },
    { ...DB([C("a"), C("b")]), id: "d4", name: "four", createdAt: 4, updatedAt: 444 }
  ];
  for (const p of pages) await store.set("pages", p.id, p);
  const ws = createWorkspace(store);
  const list = await ws.listPages();
  const by = (id) => list.find((p) => p.id === id);
  assert.equal(by("d1").primaryKey, "b");
  assert.deepEqual(keysOf(by("d2")), ["a"]);
  assert.deepEqual(keysOf(by("d3")), ["b"]);
  assert.equal(by("d4").primaryKey, undefined);
  assert.deepEqual(keysOf(by("d4")), []);
  for (const p of pages) assert.equal(by(p.id).updatedAt, p.updatedAt, p.id);
  assert.equal(keySyncPending(list), false);
  const again = await ws.listPages();
  assert.deepEqual(again, list);
  assert.equal(withKeys(list), list);
});
