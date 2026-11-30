// Choice, relation and rollup columns: schema, rollup computation, filters / sorts, CSV, formulas, refresh, MCP.
import test from "node:test";
import assert from "node:assert/strict";
import { validate, reconcile, defaultValue, validateColumn, summarize, typeLabel, describe, isComputed, ROLLUP_FNS, rollupText, RELATION_MAX } from "../../source/app/js/schema.js";
import { applyRollups, computeRollup, loadRelated, indexRows, rowTitle, titleColumn, noteRow, noteRowRemoved, notePage } from "../../source/app/js/relations.js";
import { clearTitles, relationItems, relationTitles, idsForTitles, hasTitles } from "../../source/app/js/relationIndex.js";
import { visibleRows, toText, fromText, isEmpty, splitOptions, opsFor, isNumeric, calculate, groupRows } from "../../source/app/js/dbviews.js";
import { applyFormulas } from "../../source/app/js/formula.js";
import { databaseToCsv, parseCsv, rowsFromCsv } from "../../source/app/js/csv.js";
import { pivotFields } from "../../source/app/js/pivot.js";
import { refreshRelated } from "../../source/app/js/formulaRefresh.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createStore } from "../../source/app/js/store.js";
import { callTool } from "../../source/mcp/tools.mjs";

const MS = { id: "ms", name: "tags", type: "multiSelect", config: { options: ["red", "green", "blue", "a, b"], custom: "none" } };
const REL = { id: "rel", name: "items", type: "relation", config: { target: "db-items" } };
const REL1 = { id: "rel1", name: "owner", type: "relation", config: { target: "db-items", limit: 1 } };

// ---------- a small fixture: Orders relate to Items ----------
const items = {
  id: "db-items", type: "database", title: "Items", parentId: null,
  columns: [
    { id: "i-name", name: "Name", type: "text", config: {} },
    { id: "i-price", name: "Price", type: "number", config: {} },
    { id: "i-date", name: "Added", type: "date", config: {} },
    { id: "i-ok", name: "Stocked", type: "checkbox", config: {} },
    { id: "i-tags", name: "Tags", type: "multiSelect", config: { options: ["x", "y"], custom: "none" } }
  ]
};
const itemRows = () => [
  { id: "i1", dbId: "db-items", createdAt: 1, values: { "i-name": "Apple", "i-price": 2, "i-date": "2024-01-05", "i-ok": true, "i-tags": ["x"] } },
  { id: "i2", dbId: "db-items", createdAt: 2, values: { "i-name": "Pear", "i-price": 3.5, "i-date": "2024-03-01", "i-ok": false, "i-tags": ["x", "y"] } },
  { id: "i3", dbId: "db-items", createdAt: 3, values: { "i-name": "", "i-price": null, "i-date": null, "i-ok": true, "i-tags": [] } }
];
const related = (rows = itemRows(), db = items) => new Map([["db-items", { db, rows, byId: new Map(rows.map((r) => [r.id, r])) }]]);
const rollup = (fn, target, id = `r-${fn}`) => ({ id, name: `r_${fn}_${target}`.replace(/-/g, "_"), type: "rollup", config: { relation: "rel", target, fn } });

test("choice: validate keeps option order, rejects unknowns; reconcile drops them", () => {
  assert.deepEqual(validate(MS, ["blue", "red", "blue"]), { ok: true, value: ["red", "blue"] });
  assert.deepEqual(validate(MS, "green").value, ["green"]);
  assert.deepEqual(validate(MS, null).value, []);
  assert.equal(validate(MS, ["nope"]).ok, false);
  assert.equal(validate(MS, [1]).ok, false);
  assert.equal(validate(MS, { a: 1 }).ok, false);
  assert.deepEqual(reconcile(MS, ["nope", "blue", "red"]), ["red", "blue"]);
  assert.deepEqual(reconcile(MS, 42), []);
  assert.deepEqual(defaultValue(MS), []);
  assert.equal(summarize(MS, ["red", "blue"]), "red, blue");
  assert.equal(typeLabel(MS), "choice");
  assert.match(describe(MS), /Choice: red, green/);
});

test("relation: validate ids, dedupe, limit; reconcile cleans", () => {
  assert.deepEqual(validate(REL, ["i1", "i2", "i1"]).value, ["i1", "i2"]);
  assert.deepEqual(validate(REL, "i1").value, ["i1"]);
  assert.deepEqual(validate(REL, "").value, []);
  assert.equal(validate(REL, ["bad id!"]).ok, false);
  assert.equal(validate(REL, [3]).ok, false);
  assert.equal(validate(REL1, ["i1", "i2"]).ok, false);
  assert.equal(validate(REL, Array.from({ length: RELATION_MAX + 1 }, (_, i) => `r${i}`)).ok, false);
  assert.deepEqual(reconcile(REL1, ["i1", "i2"]), ["i1"]);
  assert.deepEqual(reconcile(REL, ["i1", 5, null, "x y", "i1"]), ["i1"]);
  assert.deepEqual(reconcile(REL, { not: "a list" }), []);
  assert.deepEqual(defaultValue(REL), []);
  assert.equal(typeLabel(REL1), "relation (1)");
});

test("rollup: computed, any value stored as is", () => {
  const c = rollup("sum", "i-price");
  assert.ok(isComputed(c) && isComputed({ type: "formula" }) && !isComputed(REL));
  assert.deepEqual(validate(c, 5), { ok: true, value: 5 });
  assert.equal(defaultValue(c), null);
  assert.equal(typeLabel(c), "rollup: sum");
  assert.equal(rollupText({ config: { fn: "percentChecked" } }, 50), "50%");
  assert.equal(rollupText({ config: { fn: "show" } }, ["a", 1, true, null]), "a, 1, true, ");
});

test("validateColumn: shapes always, cross references with ctx", () => {
  assert.equal(validateColumn(MS), null);
  assert.match(validateColumn({ ...MS, config: { options: ["a", "a"] } }), /unique/);
  assert.match(validateColumn({ ...MS, config: { options: [""] } }), /empty/);
  assert.equal(validateColumn(REL), null);
  assert.match(validateColumn({ ...REL, config: {} }), /database/);
  assert.match(validateColumn({ ...REL, config: { target: "db-items", limit: 2 } }), /Limit/);
  const getDb = (id) => (id === "db-items" ? items : id === "linked" ? { id, type: "database", sourceId: "db-items" } : null);
  assert.equal(validateColumn(REL, { getDb }), null);
  assert.match(validateColumn({ ...REL, config: { target: "gone" } }, { getDb }), /not found/);
  assert.match(validateColumn({ ...REL, config: { target: "linked" } }, { getDb }), /not found/);
  const r = rollup("sum", "i-price");
  assert.equal(validateColumn(r), null);
  assert.match(validateColumn({ ...r, config: { ...r.config, fn: "median" } }), /calculate/);
  assert.match(validateColumn({ ...r, config: { target: "x", fn: "sum" } }), /relation/);
  assert.equal(validateColumn(r, { columns: [REL, r], getDb }), null);
  assert.match(validateColumn(r, { columns: [r], getDb }), /relation column/);
  assert.match(validateColumn({ ...r, config: { ...r.config, target: "nope" } }, { columns: [REL, r], getDb }), /rolled-up/);
  // a self-relation rollup cannot roll up itself
  const self = { id: "s", type: "relation", name: "s", config: { target: "me" } };
  const me = { id: "me", type: "database", columns: [] };
  const loop = { id: "loop", name: "l", type: "rollup", config: { relation: "s", target: "loop", fn: "count" } };
  me.columns = [self, loop];
  assert.match(validateColumn(loop, { columns: me.columns, getDb: (id) => (id === "me" ? me : null) }), /itself/);
});

test("rollups: every function, dangling ids, empty relations", () => {
  clearTitles();
  indexRows(items, itemRows());
  const fns = {
    "show:i-name": ["Apple", "Pear"],
    "show:i-tags": ["x", "x", "y"],
    "count:i-name": 3,
    "countValues:i-name": 2,
    "countUnique:i-tags": 2,
    "countValues:i-tags": 3,
    "empty:i-name": 1,
    "notEmpty:i-name": 2,
    "empty:i-ok": 0,
    "sum:i-price": 5.5,
    "average:i-price": 2.75,
    "min:i-price": 2,
    "max:i-price": 3.5,
    "range:i-price": 1.5,
    "earliest:i-date": "2024-01-05",
    "latest:i-date": "2024-03-01",
    "range:i-date": 56,
    "min:i-date": "2024-01-05",
    "checked:i-ok": 2,
    "unchecked:i-ok": 1,
    "percentChecked:i-ok": 66.67
  };
  const cols = [REL, ...Object.keys(fns).map((k) => rollup(k.split(":")[0], k.split(":")[1], `r-${k}`))];
  const rows = [
    { id: "o1", values: { rel: ["i1", "i2", "gone", "i3", "i1"] } },
    { id: "o2", values: { rel: [] } },
    { id: "o3", values: {} }
  ];
  const changed = applyRollups(cols, rows, related());
  assert.equal(changed.length, 3);
  for (const [k, want] of Object.entries(fns)) assert.deepEqual(rows[0].values[`r-${k}`], want, k);
  // no related rows
  for (const r of rows.slice(1)) {
    for (const k of Object.keys(fns)) {
      const fn = k.split(":")[0];
      const want = fn === "show" ? [] : ["average", "min", "max", "range", "earliest", "latest", "percentChecked"].includes(fn) ? null : 0;
      assert.deepEqual(r.values[`r-${k}`] ?? null, want, `${r.id} ${k}`);
    }
  }
  // a second pass changes nothing
  assert.equal(applyRollups(cols, rows, related()).length, 0);
  assert.equal(ROLLUP_FNS.length, 16);
});

test("rollups: #REF! for a deleted relation or target column; trashed / missing target = no rows", () => {
  const rows = [{ id: "o1", values: { rel: ["i1"] } }];
  applyRollups([rollup("count", "i-name")], rows, related());
  assert.equal(rows[0].values["r-count"], "#REF!");
  applyRollups([REL, rollup("sum", "deleted-col")], rows, related());
  assert.equal(rows[0].values["r-sum"], "#REF!");
  const missing = new Map([["db-items", { db: null, rows: [], byId: new Map() }]]);
  applyRollups([REL, rollup("count", "i-name"), rollup("sum", "i-price")], rows, missing);
  assert.equal(rows[0].values["r-count"], 0);
  assert.equal(rows[0].values["r-sum"], 0);
  applyRollups([REL, rollup("count", "i-name")], rows, new Map());
  assert.equal(rows[0].values["r-count"], 0);
});

test("rollups of a relation (titles), of a rollup and of a formula read the target's cached values", () => {
  clearTitles();
  const parts = { id: "db-parts", type: "database", columns: [{ id: "p-name", name: "Part", type: "text", config: {} }] };
  indexRows(parts, [{ id: "p1", values: { "p-name": "Bolt" } }, { id: "p2", values: { "p-name": "Nut" } }]);
  const db = { ...items, columns: [...items.columns,
    { id: "i-parts", name: "Parts", type: "relation", config: { target: "db-parts" } },
    { id: "i-f", name: "F", type: "formula", config: { expr: "[Price]*10" } },
    { id: "i-r", name: "R", type: "rollup", config: { relation: "i-parts", target: "p-name", fn: "count" } }] };
  const rows = itemRows();
  rows[0].values["i-parts"] = ["p1", "p2", "gone"];
  rows[0].values["i-f"] = 20;
  rows[0].values["i-r"] = 2;
  rows[1].values["i-f"] = 35;
  rows[1].values["i-r"] = 0;
  const cols = [REL, rollup("show", "i-parts"), rollup("sum", "i-f"), rollup("sum", "i-r", "r-sum-r")];
  const o = [{ id: "o", values: { rel: ["i1", "i2"] } }];
  applyRollups(cols, o, related(rows, db));
  assert.deepEqual(o[0].values["r-show"], ["Bolt", "Nut"]);
  assert.equal(o[0].values["r-sum"], 55);
  const o2 = [{ id: "o", values: { rel: ["i1"] } }];
  applyRollups([REL, rollup("sum", "i-r", "rr")], o2, related(rows, db));
  assert.equal(o2[0].values.rr, 2);
  assert.equal(computeRollup("nope", items.columns[0], []), "#REF!");
});

test("relation titles: primary key, first text column, Untitled; index follows saves and deletes", () => {
  clearTitles();
  assert.equal(titleColumn(items).id, "i-name");
  assert.equal(titleColumn({ columns: [{ id: "n", type: "number" }, { id: "t", type: "text" }] }).id, "t");
  assert.equal(titleColumn({ primaryKey: "n", columns: [{ id: "n", type: "number" }, { id: "t", type: "text" }] }).id, "n");
  assert.equal(titleColumn({ columns: [{ id: "n", type: "number" }] }), null);
  assert.equal(rowTitle({ columns: [{ id: "n", type: "number" }] }, { values: { n: 1 } }), "Untitled");
  indexRows(items, itemRows());
  assert.deepEqual(relationItems(REL, ["i3", "zz", "i1"]), [{ id: "i3", title: "Untitled" }, { id: "i1", title: "Apple" }]);
  noteRow({ id: "i1", dbId: "db-items", values: { "i-name": "Green apple" } });
  noteRow({ id: "i9", dbId: "db-items", values: { "i-name": "Plum" } });
  assert.deepEqual(relationTitles(REL, ["i1", "i9"]), ["Green apple", "Plum"]);
  noteRowRemoved("i9");
  assert.deepEqual(relationTitles(REL, ["i9"]), []);
  assert.deepEqual(idsForTitles(REL, ["pear", "PLUM", "i1", "Pear"]), ["i2", "i1"]);
  notePage({ ...items, primaryKey: "i-price" });
  assert.equal(hasTitles("db-items"), false);
  assert.deepEqual(relationTitles({ config: { target: "never" } }, ["a"]), []);
});

test("filters, sorts, emptiness and text of the new types", () => {
  clearTitles();
  indexRows(items, itemRows());
  const cnt = rollup("count", "i-name", "cnt");
  const show = rollup("show", "i-name", "show");
  const columns = [{ id: "t", name: "T", type: "text", config: {} }, MS, REL, cnt, show];
  const rows = [
    { id: "a", values: { t: "a", ms: ["red", "blue"], rel: ["i2"], cnt: 1, show: ["Pear"] } },
    { id: "b", values: { t: "b", ms: [], rel: ["gone"], cnt: 0, show: [] } },
    { id: "c", values: { t: "c", ms: ["green"], rel: ["i1", "i2"], cnt: 2, show: ["Apple", "Pear"] } },
    { id: "d", values: { t: "d", ms: ["a, b"], rel: [], cnt: "#REF!", show: [] } }
  ];
  const ids = (rules, sorts = [], op = "and") => visibleRows({ columns }, { filter: { op, rules }, sorts }, rows).map((r) => r.id);
  assert.deepEqual(ids([{ col: "ms", op: "contains", value: "blue" }]), ["a"]);
  assert.deepEqual(ids([{ col: "ms", op: "not_contains", value: "red" }]), ["b", "c", "d"]);
  assert.deepEqual(ids([{ col: "ms", op: "empty" }]), ["b"]);
  assert.deepEqual(ids([{ col: "rel", op: "contains", value: "apple" }]), ["c"]);
  assert.deepEqual(ids([{ col: "rel", op: "empty" }]), ["b", "d"], "dangling-only relation counts as empty");
  assert.deepEqual(ids([{ col: "rel", op: "not_empty" }]), ["a", "c"]);
  assert.deepEqual(ids([{ col: "cnt", op: "gte", value: "1" }]), ["a", "c"]);
  assert.deepEqual(ids([{ col: "show", op: "contains", value: "apple" }]), ["c"]);
  assert.deepEqual(ids([], [{ col: "rel", dir: "asc" }]), ["c", "a", "b", "d"]);
  assert.deepEqual(ids([], [{ col: "cnt", dir: "desc" }]), ["c", "a", "b", "d"]);
  assert.deepEqual(ids([], [{ col: "ms", dir: "asc" }]), ["d", "c", "a", "b"]);
  assert.deepEqual(opsFor(cnt), opsFor({ type: "number" }));
  assert.deepEqual(opsFor(MS), ["contains", "not_contains", "empty", "not_empty"]);
  assert.ok(isNumeric(cnt) && !isNumeric(show));
  assert.equal(calculate(cnt, rows, "sum"), 3);
  assert.ok(isEmpty(REL, ["gone"]) && !isEmpty(REL, ["i1"]));
  assert.equal(toText(REL, ["i1", "gone", "i2"]), "Apple, Pear");
  assert.equal(toText(MS, ["red", "a, b"]), "red, a, b");
  assert.equal(toText(cnt, 2), "2");
  const groups = groupRows(rows, columns, "ms").map((g) => g.label);
  assert.ok(groups.includes("red, blue") && groups.includes("No value"));
  assert.ok(pivotFields(columns).some((c) => c.id === "rel"));
});

test("splitOptions keeps options with commas; fromText maps titles to ids", () => {
  assert.deepEqual(splitOptions("red, a, b, blue", MS.config.options), ["red", "a, b", "blue"]);
  assert.deepEqual(splitOptions("a, b", MS.config.options), ["a, b"]);
  assert.deepEqual(splitOptions("x,  y,x", null), ["x", "y"]);
  assert.deepEqual(splitOptions("  ", null), []);
  clearTitles();
  indexRows(items, itemRows());
  assert.deepEqual(fromText(REL, "pear, Apple, nothing"), ["i2", "i1"]);
  assert.equal(fromText(rollup("sum", "i-price"), "5"), undefined);
});

test("CSV round trip: choice and relation by text, rollups exported and never imported", () => {
  clearTitles();
  indexRows(items, itemRows());
  const r = rollup("sum", "i-price", "sum");
  const columns = [{ id: "t", name: "Name", type: "text", config: {} }, MS, REL, r];
  const rows = [
    { id: "a", values: { t: "One", ms: ["red", "a, b"], rel: ["i1", "i2", "gone"], sum: 5.5 } },
    { id: "b", values: { t: "Two", ms: [], rel: [], sum: 0 } }
  ];
  const csv = databaseToCsv(columns, rows);
  assert.match(csv, /"red, a, b"/);
  assert.match(csv, /"Apple, Pear"/);
  assert.match(csv, /5\.5/);
  const back = rowsFromCsv(parseCsv(csv), columns).rows;
  assert.deepEqual(validate(MS, back[0].ms).value, ["red", "a, b"]);
  assert.deepEqual(back[0].rel, ["i1", "i2"]);
  assert.equal("sum" in back[0], false);
  assert.deepEqual(back[1].ms, []);
});

test("formulas read choice as a list and relations as titles, and can read rollups", () => {
  clearTitles();
  indexRows(items, itemRows());
  const cnt = rollup("count", "i-name", "cnt");
  const columns = [MS, REL, cnt,
    { id: "f1", name: "F1", type: "formula", config: { expr: "[Tags]" } },
    { id: "f2", name: "F2", type: "formula", config: { expr: "[Items]" } },
    { id: "f3", name: "F3", type: "formula", config: { expr: "[R_count_i_name] * 10" } }];
  const rows = [{ id: "a", values: { ms: ["red", "blue"], rel: ["i1", "gone", "i2"] } }];
  applyRollups(columns, rows, related());
  applyFormulas(columns, rows);
  assert.equal(rows[0].values.f1, "red, blue");
  assert.equal(rows[0].values.f2, "Apple, Pear");
  assert.equal(rows[0].values.f3, 20);
  // explicit resolver override
  applyFormulas(columns, rows, { relationTitles: () => ["X"] });
  assert.equal(rows[0].values.f2, "X");
});

test("seeded fuzz: validate/reconcile never throw and reconcile always yields a valid value", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const junk = () => pick([null, undefined, "", "red", "i1", "a b", 3, true, {}, [], ["red", "red"], ["blue", 4], ["x-1", "y_2"], Array(3).fill("i1"), [null], "__proto__", ["__proto__"], { length: 2 }]);
  for (let i = 0; i < 3000; i++) {
    for (const col of [MS, REL, REL1, rollup("sum", "x")]) {
      const v = junk();
      const r = validate(col, v);
      assert.equal(typeof r.ok, "boolean");
      const fixed = reconcile(col, v);
      assert.equal(validate(col, fixed).ok, true, `${col.type} ${JSON.stringify(v)}`);
    }
  }
  // rollups over junk related values never throw
  const cols = [REL, ...ROLLUP_FNS.map((f) => rollup(f.id, pick(["i-name", "i-price", "i-tags", "i-ok", "i-date"])))];
  for (let i = 0; i < 300; i++) {
    const rows = itemRows().map((r) => ({ ...r, values: Object.fromEntries(Object.keys(r.values).map((k) => [k, junk()])) }));
    const own = [{ id: "o", values: { rel: junk() } }];
    applyRollups(cols, own, related(rows));
    for (const c of cols.slice(1)) assert.ok(c.id in own[0].values || ["average", "min", "max", "range", "earliest", "latest", "percentChecked"].includes(c.config.fn));
  }
});

// ---------- workspace: loading, refresh, duplicate ----------
async function makeWs() {
  const ws = createWorkspace(await createStore({ adapter: "memory" }));
  const a = await ws.createPage({ type: "database", title: "Items" });
  const b = await ws.createPage({ type: "database", title: "Orders" });
  const relCol = { id: "rel", name: "Items", type: "relation", config: { target: a.id } };
  b.columns.push(relCol, { id: "n", name: "N", type: "rollup", config: { relation: "rel", target: a.columns[0].id, fn: "count" } });
  await ws.savePage(b);
  const i1 = await ws.createRow(a, { [a.columns[0].id]: "Apple" });
  const i2 = await ws.createRow(a, { [a.columns[0].id]: "Pear" });
  const o = await ws.createRow(b, { rel: [i1.id, i2.id] });
  return { ws, a, b, i1, i2, o };
}

test("loadRelated loads each target once, indexes titles, treats trashed targets as dangling", async () => {
  clearTitles();
  const { ws, a, b, i1 } = await makeWs();
  let lists = 0;
  const spy = { getPage: ws.getPage, listRows: (id) => (lists++, ws.listRows(id)) };
  const cols = [...b.columns, { id: "rel2", name: "Again", type: "relation", config: { target: a.id } }];
  const rel = await loadRelated(spy, cols);
  assert.equal(lists, 1);
  assert.equal(rel.get(a.id).rows.length, 2);
  assert.deepEqual(relationTitles(cols[1], [i1.id]), ["Apple"]);
  // titles follow a rename through the workspace
  i1.values[a.columns[0].id] = "Red apple";
  await ws.saveRow(i1);
  assert.deepEqual(relationTitles(cols[1], [i1.id]), ["Red apple"]);
  await ws.trashPage(a.id);
  const pages = await ws.listPages();
  const gone = await loadRelated(ws, cols, { pages });
  assert.equal(gone.get(a.id).db, null);
  assert.deepEqual(relationTitles(cols[1], [i1.id]), []);
});

test("refreshRelated recomputes rollups in databases that relate to a changed one", async () => {
  const { ws, a, b, o } = await makeWs();
  const now = { schedule: (fn) => Promise.resolve().then(fn) };
  let saved = await refreshRelated(ws, await ws.listPages(), a.id, now);
  assert.equal(saved, 1);
  assert.equal((await ws.getRow(o.id)).values.n, 2);
  await ws.createRow(a, { [a.columns[0].id]: "Plum" });
  const row = await ws.getRow(o.id);
  row.values.rel.push((await ws.listRows(a.id))[2].id);
  await ws.saveRow(row);
  saved = await refreshRelated(ws, await ws.listPages(), a.id, now);
  assert.equal((await ws.getRow(o.id)).values.n, 3);
  // nothing relates to b
  assert.equal(await refreshRelated(ws, await ws.listPages(), b.id, now), 0);
});

test("duplicating databases together remaps relation targets and row ids", async () => {
  const { ws, a, b } = await makeWs();
  const parent = await ws.createPage({ type: "doc", title: "Folder" });
  a.parentId = parent.id;
  b.parentId = parent.id;
  await ws.savePage(a);
  await ws.savePage(b);
  const copy = await ws.duplicatePage(parent.id);
  const pages = await ws.listPages();
  const a2 = pages.find((p) => p.parentId === copy.id && p.title === "Items");
  const b2 = pages.find((p) => p.parentId === copy.id && p.title === "Orders");
  assert.equal(b2.columns.find((c) => c.id === "rel").config.target, a2.id);
  const ids2 = new Set((await ws.listRows(a2.id)).map((r) => r.id));
  const [o2] = await ws.listRows(b2.id);
  assert.equal(o2.values.rel.length, 2);
  assert.ok(o2.values.rel.every((id) => ids2.has(id)));
});

test("workspace CSV append matches relation titles and keeps known choice options", async () => {
  clearTitles();
  const { ws, a, b } = await makeWs();
  b.columns.push({ id: "ms", name: "Tags", type: "multiSelect", config: { options: ["x", "y"], custom: "none" } });
  await ws.updateColumns(b, b.columns);
  const before = (await ws.listRows(b.id)).length;
  await ws.appendCsv(b, "Name,Items,Tags,N\nNew,\"pear, nothing\",\"y, zzz\",99\n");
  const rows = await ws.listRows(b.id);
  const added = rows[before];
  const pear = (await ws.listRows(a.id)).find((r) => r.values[a.columns[0].id] === "Pear");
  assert.deepEqual(added.values.rel, [pear.id]);
  assert.deepEqual(added.values.ms, ["y"]);
  assert.notEqual(added.values.n, 99);
});

// ---------- MCP ----------
function memoryFolder(pages, rows, perms) {
  const state = { pages: structuredClone(pages), rows: structuredClone(rows) };
  return {
    state,
    readOnly: false,
    assertWritable() {},
    async load() { return structuredClone(state); },
    async readPermissions() { return perms; },
    async writeRecord(kind, rec) {
      const list = state[kind];
      const i = list.findIndex((x) => x.id === rec.id);
      if (i >= 0) list[i] = structuredClone(rec);
      else list.push(structuredClone(rec));
    },
    async deleteRow(id) { state.rows = state.rows.filter((r) => r.id !== id); }
  };
}
test("MCP: relation titles shown only for readable rows, rollups withheld from unreadable databases, writes by id or title", async () => {
  const T = 1;
  const pages = [
    { id: "repo", type: "repo", title: "R", parentId: null, createdAt: T },
    { id: "db-items", type: "database", title: "Items", parentId: "repo", createdAt: T, columns: items.columns },
    { id: "db-secret", type: "database", title: "Secret", parentId: "repo", createdAt: T, columns: [{ id: "s-name", name: "Name", type: "text", config: {} }] },
    { id: "db-orders", type: "database", title: "Orders", parentId: "repo", createdAt: T, columns: [
      { id: "o-name", name: "Name", type: "text", config: {} },
      { id: "rel", name: "Items", type: "relation", config: { target: "db-items" } },
      { id: "srel", name: "Secrets", type: "relation", config: { target: "db-secret" } },
      { id: "sum", name: "Total", type: "rollup", config: { relation: "rel", target: "i-price", fn: "sum" } },
      { id: "scount", name: "Secret count", type: "rollup", config: { relation: "srel", target: "s-name", fn: "count" } },
      { id: "ms", name: "Tags", type: "multiSelect", config: { options: ["a", "b"], custom: "none" } },
      { id: "f", name: "F", type: "formula", config: { expr: "[Items]" } }
    ] },
    { id: "db-leak", type: "database", title: "Leak", parentId: "repo", createdAt: T, columns: [
      { id: "l-name", name: "Name", type: "text", config: {} },
      { id: "l-sec", name: "Secrets", type: "relation", config: { target: "db-secret" } },
      { id: "l-f", name: "SF", type: "formula", config: { expr: "[Secrets]" } },
      { id: "l-items", name: "Items", type: "relation", config: { target: "db-items" } },
      { id: "l-show", name: "Shown", type: "rollup", config: { relation: "l-items", target: "i-name", fn: "show" } }
    ] }
  ];
  const rows = [
    ...itemRows(),
    { id: "s1", dbId: "db-secret", createdAt: T, values: { "s-name": "Launch codes" } },
    { id: "o1", dbId: "db-orders", createdAt: T, values: { "o-name": "First", rel: ["i1", "gone"], srel: ["s1"], sum: 2, scount: 1, ms: ["a"] } },
    { id: "lk", dbId: "db-leak", createdAt: T, values: { "l-name": "zebra", "l-sec": ["s1"], "l-f": "Launch codes", "l-items": [], "l-show": [] } },
    { id: "lk2", dbId: "db-leak", createdAt: T, values: { "l-name": "yak", "l-sec": [], "l-f": "", "l-items": ["i1", "i2"], "l-show": ["Apple", "Pear"] } }
  ];
  const perms = { version: 1, broad: { read: "no", create: "no", edit: "no", delete: "no" }, pages: { repo: { read: "yes", create: "yes", edit: "yes" }, "db-secret": { read: "no" }, i2: { read: "no" } }, updatedAt: T };
  const store = memoryFolder(pages, rows, perms);
  const call = async (name, args) => {
    const r = await callTool(store, name, args);
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  // a formula reading an unreadable relation, and a rollup over a row-level unreadable row, are withheld
  const leak = await call("read_page", { id: "db-leak" });
  assert.ok(!JSON.stringify(leak).includes("Launch codes"));
  assert.ok(!JSON.stringify(leak).includes("Pear"));
  assert.equal(leak.rows[0].values.sf, "(no access)");
  assert.equal(leak.rows[1].values.shown, "(no access)");
  assert.deepEqual(leak.rows[1].values.items, [{ id: "i1", title: "Apple" }]);
  assert.equal((await call("search", { query: "launch" })).results.length, 0);
  assert.equal((await call("search", { query: "pear" })).results.some((h) => h.id === "lk2"), false);
  const db = await call("read_page", { id: "db-orders" });
  const v = db.rows[0].values;
  assert.deepEqual(v.items, [{ id: "i1", title: "Apple" }]);
  assert.deepEqual(v.secrets, []);
  assert.equal(v.secret_count, "(no access)"); // "Secret count" is read converted (ticket 032)
  assert.equal(v.total, 2);
  assert.deepEqual(db.columns.find((c) => c.name === "total"), { id: "sum", name: "total", label: "Total", type: "rollup", relation: "rel", target: "i-price", fn: "sum" });
  assert.equal(db.columns.find((c) => c.id === "scount").name, "secret_count");
  assert.ok(!JSON.stringify(db).includes("Launch codes"));
  // write by title and id; rollups and formulas recomputed
  perms.pages.i2 = { read: "yes" };
  await call("update_row", { id: "o1", values: { Items: ["Pear", "i1"], Tags: ["b", "a"] } });
  const o1 = store.state.rows.find((r) => r.id === "o1");
  assert.deepEqual(o1.values.rel, ["i2", "i1"]);
  assert.deepEqual(o1.values.ms, ["a", "b"]);
  assert.equal(o1.values.sum, 5.5);
  assert.equal(o1.values.f, "Pear, Apple");
  await call("add_row", { databaseId: "db-orders", values: { Name: "Second", Items: "Apple, Pear" } });
  assert.equal(store.state.rows.at(-1).values.sum, 5.5);
  // refused: computed columns, unknown titles, unreadable rows, unknown options
  for (const values of [{ Total: 3 }, { Items: ["Banana"] }, { Secrets: ["s1"] }, { Secrets: ["Launch codes"] }, { Tags: ["c"] }]) {
    const r = await callTool(store, "update_row", { id: "o1", values });
    assert.equal(r.isError, true, JSON.stringify(values));
    assert.ok(!r.content[0].text.includes("Launch codes") || JSON.stringify(values).includes("Launch codes"));
  }
  // search text uses readable titles
  const hits = await call("search", { query: "pear" });
  assert.ok(hits.results.some((h) => h.id === "o1"));
  const secret = await call("search", { query: "launch" });
  assert.equal(secret.results.length, 0);
  // create a database with a choice column
  const made = await call("create_page", { title: "New", parentId: "repo", type: "database", columns: [{ name: "Tags", type: "multiSelect", options: ["p", "q"] }] });
  const page = store.state.pages.find((p) => p.id === made.created.id);
  assert.deepEqual(page.columns[0].config.options, ["p", "q"]);
});

test("LOOKUP([Relation], \"Column\") lists the related rows' values", () => {
  clearTitles();
  indexRows(items, itemRows());
  const cols = [{ id: "n", name: "N", type: "text", config: {} }, REL, { id: "f", name: "F", type: "formula", config: { expr: 'LOOKUP([Items], "Price")' } },
    { id: "g", name: "G", type: "formula", config: { expr: 'SUM(LOOKUP([Items], "price"))' } }, { id: "h", name: "H", type: "formula", config: { expr: 'LOOKUP([Items], "Nope")' } },
    { id: "k", name: "K", type: "formula", config: { expr: 'LOOKUP([N], "Price")' } }];
  const rows = [{ id: "o1", dbId: "o", values: { rel: ["i1", "i2", "gone", "i3"] } }];
  applyFormulas(cols, rows);
  assert.equal(rows[0].values.f, "2, 3.5");
  assert.equal(rows[0].values.g, 5.5);
  assert.equal(rows[0].values.h, "#REF!");
  assert.equal(rows[0].values.k, "#VALUE!");
  noteRow({ ...itemRows()[0], values: { ...itemRows()[0].values, "i-price": 10 } });
  applyFormulas(cols, rows);
  assert.equal(rows[0].values.g, 13.5);
});

test("Choice column: maximum and pair rules", () => {
  const mk = (config) => ({ id: "c", name: "c", type: "multiSelect", config: { options: ["a", "b", "c"], custom: "none", ...config } });
  assert.equal(validate(mk({ max: 2 }), ["a", "b", "c"]).ok, false);
  assert.deepEqual(validate(mk({ max: 2 }), ["a", "c"]), { ok: true, value: ["a", "c"] });
  const restrict = mk({ pairMode: "restrict", pairs: [["a", "b"]] });
  assert.equal(validate(restrict, ["a", "b"]).ok, false);
  assert.equal(validate(restrict, ["b", "c"]).ok, true);
  const allow = mk({ pairMode: "allow", pairs: [["a", "b"]] });
  assert.equal(validate(allow, ["a", "b"]).ok, true);
  assert.equal(validate(allow, ["a", "c"]).ok, false);
  assert.equal(validate(allow, ["c"]).ok, true);
  assert.deepEqual(reconcile(mk({ max: 1 }), ["b", "c"]), ["b"]);
  assert.deepEqual(reconcile(restrict, ["a", "b", "c"]), ["a", "c"]);
  assert.match(validateColumn(mk({ max: 0, pairMode: "restrict", pairs: [["a", "z"]] })) ?? "", /pair/i);
  assert.equal(validateColumn(mk({ max: 3 })), null);
  assert.equal(typeLabel(mk({})), "choice");
});

import { columnsToJson, parseColumnsJson } from "../../source/app/js/columns.js";
test("column description: validated, kept by the columns JSON, trimmed, optional", () => {
  const col = { id: "c1", name: "status", type: "text", config: {}, description: "Use **short** words, see [guide](https://example.com)" };
  assert.equal(validateColumn(col), null);
  assert.match(validateColumn({ ...col, description: "x".repeat(501) }), /description/i);
  assert.match(validateColumn({ ...col, description: 5 }), /description/i);
  const json = columnsToJson([col, { id: "c2", name: "other", type: "text", config: {} }], []);
  assert.equal(JSON.parse(json).columns[0].description, col.description);
  assert.equal("description" in JSON.parse(json).columns[1], false);
  const back = parseColumnsJson(json);
  assert.equal(back.ok, true);
  assert.equal(back.columns[0].description, col.description);
  assert.equal("description" in back.columns[1], false);
  assert.equal(parseColumnsJson(JSON.stringify({ columns: [{ name: "a", type: "text", description: 3 }] })).ok, false);
  assert.equal("description" in parseColumnsJson(JSON.stringify({ columns: [{ name: "a", type: "text", description: "  " }] })).columns[0], false);
});

import { setRefProvider, itemFromText, choiceLabel, choiceLabels, refId } from "../../source/app/js/choice.js";
test("Choice: custom text / numbers and @ page references", () => {
  const pagesById = { "11111111-aaaa": { title: "Alpha", Owner: "Ann" }, "22222222-bbbb": { title: "Beta" } };
  setRefProvider({
    label: (id, show) => { const p = pagesById[id]; return p ? (show && p[show]) || p.title : null; },
    find: (q) => Object.entries(pagesById).filter(([, p]) => p.title.toLowerCase().includes(String(q).toLowerCase())).map(([id, p]) => ({ id, title: p.title })),
    exact: (t) => Object.entries(pagesById).find(([, p]) => p.title.toLowerCase() === String(t).toLowerCase())?.[0] ?? null
  });
  const mk = (config) => ({ id: "c", name: "c", type: "multiSelect", config: { options: ["a", "b"], custom: "none", ...config } });
  // closed by default
  assert.equal(validate(mk({}), ["a", "zzz"]).ok, false);
  assert.equal(validate(mk({}), ["@11111111-aaaa"]).ok, false);
  // custom text / number / any
  assert.deepEqual(validate(mk({ custom: "text" }), ["zzz", "a", "yyy"]), { ok: true, value: ["a", "zzz", "yyy"] });
  assert.equal(validate(mk({ custom: "text" }), [5]).ok, false);
  assert.deepEqual(validate(mk({ custom: "number" }), ["b", 5, "7.5"]), { ok: true, value: ["b", 5, 7.5] });
  assert.equal(validate(mk({ custom: "number" }), ["word"]).ok, false);
  assert.deepEqual(validate(mk({ custom: "any" }), ["x", "3"]).value, ["x", 3]);
  assert.equal(validate(mk({ custom: "text" }), ["x".repeat(81)]).ok, false);
  assert.deepEqual(validate(mk({ custom: "text" }), ["zzz", "zzz", " zzz "]).value, ["zzz"]);
  // limits and pair rules count customs, pairs only concern options
  assert.equal(validate(mk({ custom: "text", max: 2 }), ["a", "b", "x"]).ok, false);
  assert.equal(validate(mk({ custom: "text", pairMode: "restrict", pairs: [["a", "b"]] }), ["a", "x"]).ok, true);
  // references
  const refs = mk({ refs: true, refShow: "" });
  assert.deepEqual(validate(refs, ["@11111111-aaaa", "a"]).value, ["a", "@11111111-aaaa"]);
  assert.equal(refId(refs.config, "@11111111-aaaa"), "11111111-aaaa");
  assert.equal(refId({}, "@11111111-aaaa"), null);
  assert.deepEqual(choiceLabels(refs.config, ["a", "@11111111-aaaa", "@gone-gone-1"]), ["a", "@Alpha", "@(missing page)"]);
  assert.equal(choiceLabel({ refs: true, refShow: "Owner" }, "@11111111-aaaa"), "@Ann");
  assert.equal(choiceLabel({ refs: true, refShow: "Owner" }, "@22222222-bbbb"), "@Beta"); // no such property: the Title
  // reading typed text: @Title and @@Title become references, numbers and text per the column
  const all = { options: ["a"], custom: "any", refs: true };
  assert.equal(itemFromText(all, "@Alpha"), "@11111111-aaaa");
  assert.equal(itemFromText(all, "@@beta"), "@22222222-bbbb");
  assert.equal(itemFromText(all, "@Nope"), null);
  assert.equal(itemFromText(all, "42"), 42);
  assert.equal(itemFromText(all, "hello"), "hello");
  assert.equal(itemFromText({ options: ["a"], custom: "none" }, "hello"), null);
  assert.equal(itemFromText({ options: ["a"] }, "hello"), "hello"); // custom values are on unless the column says none
  // text and CSV see names; filters, sorts and CSV go through toText
  assert.equal(toText(refs, ["a", "@11111111-aaaa"]), "a, @Alpha");
  assert.deepEqual(fromText(mk({ custom: "any", refs: true }), "a, @Alpha, 9, zed"), ["a", "@11111111-aaaa", 9, "zed"]);
  // reconcile drops what the column no longer allows, keeps what it still does
  assert.deepEqual(reconcile(mk({ custom: "text" }), ["a", "x", 5, "@11111111-aaaa"]), ["a", "x", "@11111111-aaaa"]); // without references it is just text
  assert.deepEqual(reconcile(mk({ custom: "any", refs: true, max: 2 }), ["a", 5, "x"]), ["a", 5]);
  assert.match(validateColumn(mk({ custom: "weird" })) ?? "", /Custom values/);
  assert.match(validateColumn(mk({ refs: "yes" })) ?? "", /References/);
  assert.equal(validateColumn(mk({ custom: "any", refs: true, refShow: "Owner" })), null);
});

test("column icon: validated, kept by the columns JSON, optional", () => {
  const col = { id: "c1", name: "owner", type: "text", config: {}, icon: "icon:user" };
  assert.equal(validateColumn(col), null);
  assert.equal(validateColumn({ ...col, icon: "\u{1F600}" }), null);
  assert.match(validateColumn({ ...col, icon: "<img onerror=x>" }), /icon/i);
  assert.match(validateColumn({ ...col, icon: 5 }), /icon/i);
  const json = columnsToJson([col, { id: "c2", name: "b", type: "text", config: {} }], []);
  assert.equal(JSON.parse(json).columns[0].icon, "icon:user");
  assert.equal("icon" in JSON.parse(json).columns[1], false);
  assert.equal(parseColumnsJson(json).columns[0].icon, "icon:user");
  assert.equal(parseColumnsJson(JSON.stringify({ columns: [{ name: "a", type: "text", icon: "bad icon" }] })).ok, false);
});

test("every dropdown takes a custom value unless the column says none", () => {
  const sel = { id: "s", name: "s", type: "select", config: { options: ["a", "b"] } };
  assert.deepEqual(validate(sel, "a"), { ok: true, value: "a" });
  assert.deepEqual(validate(sel, " mine "), { ok: true, value: "mine" });
  assert.equal(validate(sel, "x".repeat(81)).ok, false);
  assert.equal(validate(sel, 5).ok, false);
  assert.equal(validate(sel, "").value, null);
  const multi = { id: "m", name: "m", type: "multiSelect", config: { options: ["a"] } };
  assert.deepEqual(validate(multi, ["a", "mine", 3]).value, ["a", "mine", 3]); // unset = any
  assert.equal(validate({ ...multi, config: { options: ["a"], custom: "none" } }, ["mine"]).ok, false);
});

import { cleanStyles, styleOf, optionStyleProblem, hueAttr, isFormatted } from "../../source/app/js/optionStyle.js";
test("select option colours and icons: cleaned, formatted or plain, validated", () => {
  const cfg = { options: ["Open", "Closed"], styles: { Open: { color: 150, icon: "icon:circle-dot" }, Closed: { color: "grey" }, Gone: { color: 30 }, Bad: 5 } };
  assert.deepEqual(cleanStyles(cfg.styles, cfg.options), { Open: { color: 150, icon: "icon:circle-dot" }, Closed: { color: "grey" } });
  assert.deepEqual(cleanStyles({ Open: { color: 77, icon: "<x>" } }, ["Open"]), {});
  assert.deepEqual(styleOf(cfg, "Open"), { color: 150, icon: "icon:circle-dot" });
  assert.equal(styleOf({ ...cfg, render: "plain" }, "Open"), null);
  assert.equal(styleOf(cfg, "custom value"), null);
  assert.equal(isFormatted({}), true);
  assert.equal(isFormatted({ render: "plain" }), false);
  assert.equal(hueAttr({ color: 150 }), "--h:150");
  assert.equal(hueAttr({ color: "grey" }), "--grey:1");
  assert.equal(hueAttr({ icon: "icon:x" }), "");
  const sel = (config) => ({ id: "s", name: "s", type: "select", config: { options: ["Open"], ...config } });
  assert.equal(validateColumn(sel({ styles: { Open: { color: 150 } }, render: "formatted" })), null);
  assert.match(validateColumn(sel({ render: "fancy" })) ?? "", /Render/);
  assert.match(validateColumn(sel({ styles: { Open: { color: 77 } } })) ?? "", /colour/);
  assert.match(validateColumn(sel({ styles: { Open: { icon: "bad icon" } } })) ?? "", /icon/);
  assert.match(optionStyleProblem({ styles: [] }) ?? "", /object/);
});
