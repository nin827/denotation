import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { addType, setTypesProvider, jsonView, remapViewPaths, migrateColumnToTree, needsTreeMigration, setTypeText } from "../../source/app/js/typeLibrary.js";
import { columnsToJson, parseColumnsJson } from "../../source/app/js/columns.js";
import { databaseToCsv, rowsFromCsv, parseCsv } from "../../source/app/js/csv.js";
import { visibleRows, fromText, toText } from "../../source/app/js/dbviews.js";
import { validateColumn, summarize } from "../../source/app/js/schema.js";
import { applyFormulas } from "../../source/app/js/formula.js";

const TEXT = 'Dictionary{name: String, level: int(1..99), tags: Array[("a", "b")]}';

test("workspace migrates legacy json columns on load: column first, rows, backup removed; idempotent", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "D" });
  const col = { id: "cj", name: "stats", type: "json", typeText: TEXT, config: {} };
  await ws.updateColumns(db, [...db.columns, col]);
  const row = await ws.createRow(db, { cj: { name: "Ava", level: 3, tags: ["a"], legacy: 1 } });
  const pages = await ws.listPages();
  const mdb = pages.find((p) => p.id === db.id);
  const mcol = mdb.columns.find((c) => c.id === "cj");
  assert.ok(mcol.schema && mcol.typeText === undefined && !needsTreeMigration(mcol));
  const rows = await ws.listRows(db.id);
  const stored = rows[0].values.cj;
  assert.ok(!("name" in stored) && stored.legacy === 1, "stored by ids, extras kept");
  assert.deepEqual(jsonView(mcol, []).toNames(stored), { name: "Ava", level: 3, tags: ["a"], legacy: 1 });
  const again = await ws.listPages();
  assert.deepEqual(again.find((p) => p.id === db.id).columns, mdb.columns, "second load changes nothing");
  void row;
});

test("an unparseable legacy type is left alone and not retried", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "D" });
  await ws.updateColumns(db, [...db.columns, { id: "cj", name: "x", type: "json", typeText: "Foo(", config: {} }]);
  const p = (await ws.listPages()).find((x) => x.id === db.id);
  assert.equal(p.columns.find((c) => c.id === "cj").typeText, "Foo(");
});

test("every output translates ids to names: csv, filters, sorts, text, formulas, summaries; csv import converts back", () => {
  const lib = addType([], "Unit", TEXT).types;
  setTypesProvider(() => lib);
  const col = { id: "c", name: "u", type: "json", typeRef: lib[0].id };
  const view = jsonView(col, lib);
  const mk = (id, v) => ({ id, values: { c: view.toIds(v) } });
  const rows = [mk("r1", { name: "Ava", level: 10, tags: ["a"] }), mk("r2", { name: "Bo", level: 5, tags: [] })];
  const csv = databaseToCsv([col], rows);
  assert.ok(csv.includes("Ava") && !/f_[a-z0-9]{7}/.test(csv), csv);
  const back = rowsFromCsv(parseCsv(csv), [col]);
  assert.deepEqual(back.rows.map((r) => view.toNames(r.c)), rows.map((r) => view.toNames(r.values.c)));
  assert.equal(JSON.stringify(back.rows[0].c), JSON.stringify(rows[0].values.c), "stored by ids again");
  assert.ok(!/f_[a-z0-9]{7}/.test(toText(col, rows[0].values.c)));
  assert.ok(!/f_[a-z0-9]{7}/.test(summarize(col, rows[0].values.c)));
  assert.deepEqual(fromText(col, JSON.stringify({ name: "X", level: 1, tags: [] })), view.toIds({ name: "X", level: 1, tags: [] }));
  // dotted-path filter and sort use names
  const db = { id: "d", columns: [col], views: [] };
  const filtered = visibleRows({ columns: [col] }, { filter: { op: "and", rules: [{ col: "c", op: "gt", value: "6", path: "level" }] }, sorts: [] }, rows);
  assert.deepEqual(filtered.map((r) => r.id), ["r1"]);
  const sorted = visibleRows({ columns: [col] }, { filter: { op: "and", rules: [] }, sorts: [{ col: "c", dir: "asc", path: "level" }] }, rows);
  assert.deepEqual(sorted.map((r) => r.id), ["r2", "r1"]);
  const contains = visibleRows({ columns: [col] }, { filter: { op: "and", rules: [{ col: "c", op: "contains", value: "Ava" }] }, sorts: [] }, rows);
  assert.deepEqual(contains.map((r) => r.id), ["r1"]);
  void db;
  // formulas see names
  const fcol = { id: "f", name: "f", type: "formula", config: { expr: "[u]" } };
  const frows = rows.map((r) => ({ ...r, dbId: "d", values: { ...r.values } }));
  applyFormulas([col, fcol], frows);
  assert.ok(JSON.stringify(frows[0].values.f).includes("Ava") && !/f_[a-z0-9]{7}/.test(JSON.stringify(frows[0].values.f)), "formulas read names");
  setTypesProvider(null);
});

test("columns as JSON keep typeRef / schema (never re-derived from text) and validate them", () => {
  const lib = addType([], "Unit", TEXT).types;
  const linked = { id: "a", name: "a", type: "json", typeRef: lib[0].id, config: {} };
  const own = { id: "b", name: "b", type: "json", schema: lib[0].schema, config: {} };
  const legacy = { id: "c", name: "c", type: "json", typeText: "int", config: {} };
  const text = columnsToJson([linked, own, legacy], []);
  const parsed = parseColumnsJson(text);
  assert.ok(parsed.ok, parsed.error);
  assert.equal(parsed.columns[0].typeRef, lib[0].id);
  assert.deepEqual(parsed.columns[1].schema, lib[0].schema);
  assert.equal(parsed.columns[2].typeText, "int");
  assert.ok(!("typeText" in parsed.columns[0]) && !("typeText" in parsed.columns[1]));
  assert.match(parseColumnsJson(JSON.stringify({ columns: [{ name: "x", type: "json", schema: { kind: "nope" } }] })).error, /valid type tree/);
  assert.match(parseColumnsJson(JSON.stringify({ columns: [{ name: "x", type: "json", typeRef: "t", schema: lib[0].schema }] })).error, /either/);
  assert.equal(validateColumn({ id: "z", name: "z", type: "json", typeRef: "t_x" }), null);
});

test("remapViewPaths follows renamed fields in filters and sorts", () => {
  const views = [{ id: "v", filter: { op: "and", rules: [{ col: "c", op: "is", value: "1", path: "stats.hp" }, { col: "o", op: "is", value: "1", path: "stats.hp" }] }, sorts: [{ col: "c", dir: "asc", path: "stats" }] }];
  const next = remapViewPaths(views, "c", [{ from: "stats", to: "st" }, { from: "stats.hp", to: "st.health" }]);
  assert.equal(next[0].filter.rules[0].path, "st.health");
  assert.equal(next[0].filter.rules[1].path, "stats.hp", "other columns untouched");
  assert.equal(next[0].sorts[0].path, "st");
  assert.equal(views[0].filter.rules[0].path, "stats.hp", "input not mutated");
  assert.equal(remapViewPaths(views, "zz", [{ from: "x", to: "y" }]), null);
});

test("rename through setTypeText reports the path renames used for filters", () => {
  const lib = addType([], "U", "Dictionary{stats: Dictionary{hp: int}}").types;
  const r = setTypeText(lib, lib[0].id, "Dictionary{stats: Dictionary{health: int}}", { answers: { [`${lib[0].schema.fields[0].id}/${lib[0].schema.fields[0].spec.fields[0].id}`]: "health" } });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.renames, [{ from: "stats.hp", to: "stats.health" }]);
  void migrateColumnToTree;
});

// ---------- review fixes (ticket 025, second pass) ----------
import { planSync } from "../../source/app/js/sync.js";
import { setColumnText, purgeRowValues, remapBlockViewPaths, inlineColumnTypes, rememberTypes, currentTypes, remapTypeIds } from "../../source/app/js/typeLibrary.js";
import { setTitles, relatedValues } from "../../source/app/js/relationIndex.js";
import { computeRollup } from "../../source/app/js/relations.js";
import { followFieldRenames } from "../../source/app/js/ui/repoTypes.js";

const T1 = 'Dictionary{name: String, level: int}';
const mkDb = (cols, extra = {}) => ({ id: "db1", type: "database", title: "D", parentId: null, createdAt: 1, updatedAt: 1, columns: cols, views: [], ...extra });

test("load-time migration keeps updatedAt, so it never beats another device's newer edit (H1)", async () => {
  const store = createMemoryAdapter();
  await store.set("pages", "db1", mkDb([{ id: "cn", name: "name", type: "text", config: {} }, { id: "cj", name: "stats", type: "json", typeText: T1, config: {} }]));
  const row = { id: "r1", dbId: "db1", createdAt: 1, updatedAt: 1, values: { cn: "old", cj: { name: "Ava", level: 1 } } };
  await store.set("rows", "r1", row);
  const ws = createWorkspace(store);
  await ws.listPages();
  assert.equal((await store.get("pages", "db1")).updatedAt, 1);
  const local = await store.get("rows", "r1");
  assert.equal(local.updatedAt, 1, "row converted, stamp unchanged");
  assert.ok(!("name" in local.values.cj));
  const remote = { ...row, updatedAt: 5000, values: { ...row.values, cn: "EDITED ON B" } };
  const plan = planSync({ local: { rows: [local] }, remote: { rows: [remote] } });
  assert.equal(plan.toRemote.length, 0, "the stale local copy is not pushed over the newer remote edit");
});

test("migration re-reads before writing: a page or row edited meanwhile is not overwritten (H2)", async () => {
  const base = createMemoryAdapter();
  await base.set("pages", "db1", mkDb([{ id: "cj", name: "stats", type: "json", typeText: "Dictionary{name: String}", config: {} }]));
  await base.set("rows", "r1", { id: "r1", dbId: "db1", createdAt: 1, updatedAt: 1, values: { cj: { name: "A" } } });
  let fired = false;
  const store = { ...base, async list(c, f) {
    const out = await base.list(c, f);
    if (c === "rows" && !fired) {
      fired = true; // another tab or a sync pull writes the page and the row meanwhile
      const p = await base.get("pages", "db1");
      p.title = "RENAMED ELSEWHERE";
      p.columns.push({ id: "cx", name: "added", type: "text", config: {} });
      await base.set("pages", "db1", p);
      const r = await base.get("rows", "r1");
      r.values.cj = { name: "EDITED" };
      await base.set("rows", "r1", r);
    }
    return out;
  } };
  const ws = createWorkspace(store);
  await ws.listPages();
  const p = await base.get("pages", "db1");
  assert.equal(p.title, "RENAMED ELSEWHERE");
  assert.deepEqual(p.columns.map((c) => c.id), ["cj", "cx"]);
  assert.deepEqual((await base.get("rows", "r1")).values.cj, { name: "EDITED" }, "the row edited meanwhile keeps its names");
});

test("a column that becomes another type carries its values as names (H3)", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "D" });
  await ws.updateColumns(db, [...db.columns, { id: "cj", name: "s", type: "json", typeText: 'Dictionary{name: String, kind: ("fire","ice")}', config: {} }]);
  await ws.createRow(db, { cj: { name: "Ava", kind: "fire" } });
  const p = (await ws.listPages()).find((x) => x.id === db.id);
  const { schema, typeBackup, typeText, ...rest } = p.columns.find((c) => c.id === "cj");
  void schema; void typeBackup; void typeText;
  await ws.updateColumns(p, p.columns.map((c) => c.id === "cj" ? { ...rest, type: "text", config: {} } : c));
  const v = (await ws.listRows(db.id))[0].values.cj;
  assert.ok(!/f_[a-z0-9]{7}|c_[a-z0-9]{7}/.test(JSON.stringify(v)), JSON.stringify(v));
  assert.match(JSON.stringify(v), /Ava/);
});

test("duplicating a repository gives the copy its own types; moving a database out inlines them (H4)", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "A" });
  const lib = addType([], "Unit", "Dictionary{name: String, level: int}");
  repo.types = lib.types;
  await ws.savePage(repo);
  const db = await ws.createPage({ type: "database", title: "D", parentId: repo.id });
  await ws.updateColumns(db, [...db.columns, { id: "cj", name: "u", type: "json", typeRef: lib.type.id, config: {} }]);
  await ws.duplicatePage(repo.id);
  const pages = await ws.listPages();
  const copy = pages.find((p) => p.type === "repo" && p.id !== repo.id);
  assert.notEqual(copy.types[0].id, repo.types[0].id, "the copy's types have new ids");
  const copyDb = pages.find((p) => p.type === "database" && p.parentId === copy.id);
  assert.equal(copyDb.columns.find((c) => c.id === "cj").typeRef, copy.types[0].id);
  assert.equal(pages.find((p) => p.id === db.id).columns.find((c) => c.id === "cj").typeRef, repo.types[0].id);
  // moving the database to the other repository: it keeps its type as its own copy
  const moved = await ws.movePage(db.id, copy.id);
  assert.ok(moved);
  const after = (await ws.listPages()).find((p) => p.id === db.id).columns.find((c) => c.id === "cj");
  assert.equal(after.typeRef, undefined);
  assert.equal(after.schema.kind, "struct");
  assert.deepEqual(remapTypeIds({ kind: "ref", type: "a" }, new Map([["a", "b"]])), { kind: "ref", type: "b" });
  assert.equal(inlineColumnTypes({ type: "text" }).type, "text");
});

test("view paths follow own-type renames in views, linked views and view blocks (M1)", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "D" });
  const rule = (path) => ({ col: "cj", path, op: "gt", value: "3" });
  db.columns = [...db.columns, { id: "cj", name: "s", type: "json", typeText: "", config: {} }];
  db.views = [{ id: "v1", type: "table", filter: { op: "and", rules: [rule("level")] }, sorts: [{ col: "cj", dir: "asc", path: "level" }] }];
  await ws.savePage(db);
  const linked = await ws.createPage({ type: "database", title: "L", sourceId: db.id });
  linked.views = [{ id: "v2", type: "table", filter: { op: "and", rules: [rule("level")] }, sorts: [] }];
  await ws.savePage(linked);
  const doc = await ws.createPage({ type: "doc", title: "Doc" });
  doc.blocks = [{ id: "b1", type: "dbview", sourceId: linked.id, view: { filter: { op: "and", rules: [rule("level")] }, sorts: [] } }, { id: "b2", type: "p", text: "x", children: [{ id: "b3", type: "dbview", sourceId: db.id, view: { filter: { op: "and", rules: [rule("level")] }, sorts: [] } }] }];
  await ws.savePage(doc);
  await followFieldRenames(ws, db.id, "cj", [{ from: "level", to: "lvl" }]);
  const pages = await ws.listPages();
  assert.equal(pages.find((p) => p.id === db.id).views[0].filter.rules[0].path, "lvl");
  assert.equal(pages.find((p) => p.id === db.id).views[0].sorts[0].path, "lvl");
  assert.equal(pages.find((p) => p.id === linked.id).views[0].filter.rules[0].path, "lvl");
  const blocks = pages.find((p) => p.id === doc.id).blocks;
  assert.equal(blocks[0].view.filter.rules[0].path, "lvl");
  assert.equal(blocks[1].children[0].view.filter.rules[0].path, "lvl");
  assert.equal(remapBlockViewPaths([{ type: "dbview", sourceId: "zz", view: { filter: { rules: [rule("level")] } } }], new Set(["a"]), "cj", [{ from: "level", to: "x" }]).changed, false);
});

test("names-written rows follow a rename and a removal like id rows (M2)", () => {
  const col0 = { id: "cj", type: "json", typeText: "Dictionary{name: String, level: int}" };
  const col = migrateColumnToTree(col0, []).finalColumn;
  const lvl = col.schema.fields.find((f) => f.key === "level").id;
  const rows = [{ id: "r1", values: { cj: { name: "Ava", level: 7 } } }];
  const res = setColumnText(col, "Dictionary{name: String, lvl: int}", [], { answers: { [lvl]: "lvl" } });
  const changed = purgeRowValues(col, rows, res, [], []);
  assert.deepEqual(jsonView(res.column, []).toNames(changed[0].values.cj), { name: "Ava", lvl: 7 });
  const gone = setColumnText(col, "Dictionary{name: String}", [], { answers: { [lvl]: null } });
  const c2 = purgeRowValues(col, rows, gone, [], []);
  assert.deepEqual(jsonView(gone.column, []).toNames(c2[0].values.cj), { name: "Ava" }, "the removed field's names-written value is dropped too");
});

test("LOOKUP and rollups read JSON cells as names (M4)", () => {
  const lib = addType([], "U", T1).types;
  setTypesProvider(() => lib);
  const col = { id: "c", name: "u", type: "json", typeRef: lib[0].id };
  const stored = jsonView(col, lib).toIds({ name: "Ava", level: 2 });
  const row = { id: "r", values: { c: stored } };
  assert.deepEqual(computeRollup("show", col, [row]).value ?? computeRollup("show", col, [row]), computeRollup("show", col, [row]));
  const out = JSON.stringify(computeRollup("show", col, [row]));
  assert.ok(out.includes("Ava") && !/f_[a-z0-9]{7}/.test(out), out);
  setTitles("tdb", null, new Map(), { columns: [col], rows: new Map([["r", row]]) });
  const got = JSON.stringify(relatedValues({ config: { target: "tdb" } }, ["r"], "u"));
  assert.ok(got.includes("Ava") && !/f_[a-z0-9]{7}/.test(got), got);
  setTypesProvider(null);
});

test("fromText keeps what the names cannot show (prev), CSV import converts once, overlay prunes, skipped columns are listed (L)", async () => {
  const lib = addType([], "U", T1).types;
  const col = { id: "c", name: "u", type: "json", typeRef: lib[0].id };
  const v = jsonView(col, lib);
  const stored = v.toIds({ name: "A", level: 1 });
  assert.deepEqual(fromText(col, '{"name":"B","level":2}', { types: lib, prev: stored }), v.toIds({ name: "B", level: 2 }));
  assert.deepEqual(fromText(col, '{"name":"B"}', { types: lib, raw: true }), { name: "B" });
  const t = addType([], "Over", "int");
  rememberTypes(t.types);
  assert.ok(currentTypes().some((x) => x.id === t.type.id), "overlay bridges until the app has read the type");
  setTypesProvider(() => t.types);
  assert.ok(currentTypes().every((x) => x.id !== undefined) && currentTypes() === t.types, "once the provider has it, the overlay is dropped");
  setTypesProvider(null);
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "Broken" });
  await ws.updateColumns(db, [...db.columns, { id: "cj", name: "x", type: "json", typeText: "Foo(", config: {} }]);
  await ws.listPages();
  assert.equal(ws.skippedJsonColumns().length, 1);
  assert.equal(ws.skippedJsonColumns()[0].name, "x");
});

// ---- a json column that stays json with a hand-replaced tree (new ids): values move by name ----
const tstruct = (...fs) => ({ kind: "struct", fields: fs.map(([id, key, spec]) => ({ id, key, spec: spec ?? { kind: "string" } })) });
const tenum = (...cs) => ({ kind: "enum", choices: cs.map(([id, label]) => ({ id, label })) });
async function reidSetup(schema, values) {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "D" });
  await ws.updateColumns(db, [...db.columns, { id: "cj", name: "s", type: "json", schema, config: {} }]);
  const rows = [];
  for (const v of values) rows.push(await ws.createRow(db, { cj: v }));
  const page = (await ws.listPages()).find((p) => p.id === db.id);
  return { ws, db: page, rows };
}
const withSchema = (db, schema) => db.columns.map((c) => c.id === "cj" ? { ...c, schema } : c);

test("hand-replaced schema with new ids: values stay readable by names", async () => {
  const old = tstruct(["f_old1111", "name"], ["f_old2222", "kind", tenum(["c_old1111", "fire"], ["c_old2222", "ice"])]);
  const { ws, db } = await reidSetup(old, [{ f_old1111: "Ava", f_old2222: "c_old2222" }]);
  const next = tstruct(["f_new1111", "name"], ["f_new2222", "kind", tenum(["c_new1111", "fire"], ["c_new2222", "ice"])]);
  await ws.updateColumns(db, withSchema(db, next));
  const page = (await ws.listPages()).find((p) => p.id === db.id);
  const v = (await ws.listRows(db.id))[0].values.cj;
  assert.deepEqual(v, { f_new1111: "Ava", f_new2222: "c_new2222" });
  assert.deepEqual(jsonView(page.columns.find((c) => c.id === "cj")).toNames(v), { name: "Ava", kind: "ice" });
});

test("same ids: no row writes", async () => {
  const s = tstruct(["f_a111111", "name"]);
  const { ws, db, rows } = await reidSetup(s, [{ f_a111111: "Ava" }]);
  const before = (await ws.listRows(db.id))[0];
  await new Promise((r) => setTimeout(r, 5));
  await ws.updateColumns(db, withSchema(db, structuredClone(s)));
  const after = (await ws.listRows(db.id))[0];
  assert.equal(after.updatedAt, before.updatedAt);
  assert.deepEqual(after.values, before.values);
  void rows;
});

test("unmatched names stay as extras, matched ones move", async () => {
  const old = tstruct(["f_old1111", "name"], ["f_old2222", "gone"]);
  const { ws, db } = await reidSetup(old, [{ f_old1111: "Ava", f_old2222: "x" }]);
  await ws.updateColumns(db, withSchema(db, tstruct(["f_new1111", "name"])));
  const v = (await ws.listRows(db.id))[0].values.cj;
  assert.equal(v.f_new1111, "Ava");
  assert.equal(v.gone, "x", "the unmatched name is kept as an extra");
});

test("switching typeRef to another library type moves values by name", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const a = addType([], "A", "Dictionary{name: String}");
  const b = addType(a.types, "B", "Dictionary{name: String, extra: String}");
  repo.types = b.types;
  await ws.savePage(repo);
  setTypesProvider(() => b.types);
  try {
    const db = await ws.createPage({ type: "database", title: "D", parentId: repo.id });
    await ws.updateColumns(db, [...db.columns, { id: "cj", name: "u", type: "json", typeRef: a.type.id, config: {} }]);
    const key = Object.keys(a.type.schema.fields).length ? a.type.schema.fields[0].id : null;
    await ws.createRow(db, { cj: { [key]: "Ava" } });
    const page = (await ws.listPages()).find((p) => p.id === db.id);
    await ws.updateColumns(page, page.columns.map((c) => c.id === "cj" ? { ...c, typeRef: b.type.id } : c));
    const v = (await ws.listRows(db.id))[0].values.cj;
    const col = (await ws.listPages()).find((p) => p.id === db.id).columns.find((c) => c.id === "cj");
    assert.deepEqual(jsonView(col, b.types).toNames(v), { name: "Ava" });
  } finally { setTypesProvider(null); }
});

test("a row edited during conversion is not overwritten", async () => {
  const adapter = createMemoryAdapter();
  const ws = createWorkspace(adapter);
  const db0 = await ws.createPage({ type: "database", title: "D" });
  await ws.updateColumns(db0, [...db0.columns, { id: "cj", name: "s", type: "json", schema: tstruct(["f_old1111", "name"]), config: {} }]);
  await ws.createRow(db0, { cj: { f_old1111: "Ava" } });
  const db = (await ws.listPages()).find((p) => p.id === db0.id);
  const rowId = (await ws.listRows(db.id))[0].id;
  // another device writes the row right when the conversion re-reads it
  const realGet = adapter.get.bind(adapter);
  let hit = 0;
  adapter.get = async (store, id) => {
    if (store === "rows" && id === rowId && !hit++) {
      const r = await realGet(store, id);
      await adapter.set("rows", id, { ...r, values: { ...r.values, cj: { f_old1111: "Bob" } } });
    }
    return realGet(store, id);
  };
  await ws.updateColumns(db, withSchema(db, tstruct(["f_new1111", "name"])));
  assert.ok(hit >= 1, "the conversion re-read the row");
  assert.deepEqual((await ws.listRows(db.id))[0].values.cj, { f_old1111: "Bob" }, "left as the other writer saved it");
});
