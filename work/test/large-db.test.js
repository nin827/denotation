// Large-database performance work: computed columns recomputed for the edited rows only must equal a full recompute.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFormulas, isRowLocalFormula } from "../../source/app/js/formula.js";
import { applyRollups, rowLocalColumns, indexRows, noteRow, noteRowRemoved } from "../../source/app/js/relations.js";
import { clearTitles, idsForTitles } from "../../source/app/js/relationIndex.js";

const rng = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

test("isRowLocalFormula: row-wide readers are not local", () => {
  for (const ok of ["[n1] * 2 + [n2]", 'IF([n1] > 5, "a", "b")', "LOOKUP([rel], \"x\")", "#self", "1+1", "SUM([n1], [n2])", "bad (("]) assert.equal(isRowLocalFormula(ok), true, ok);
  for (const bad of ["SUM(ALL([n1]))", "ROW()", "ROWS()", '[n1] / SUM(ALL([n1]))', 'VALUE("db", "k", "c")', "#column.n1"]) assert.equal(isRowLocalFormula(bad), false, bad);
});

test("rowLocalColumns: backlinks, self relations and row-wide formulas turn it off", () => {
  const cols = (...x) => [{ id: "a", name: "a", type: "number", config: {} }, ...x];
  assert.equal(rowLocalColumns(cols({ id: "f", name: "f", type: "formula", config: { expr: "[a]+1" } }), "db"), true);
  assert.equal(rowLocalColumns(cols({ id: "f", name: "f", type: "formula", config: { expr: "[a]/SUM(ALL([a]))" } }), "db"), false);
  assert.equal(rowLocalColumns(cols({ id: "r", name: "r", type: "relation", config: { target: "other" } }), "db"), true);
  assert.equal(rowLocalColumns(cols({ id: "r", name: "r", type: "relation", config: { target: "db" } }), "db"), false);
  assert.equal(rowLocalColumns(cols({ id: "b", name: "b", type: "backlink", config: { target: "x", relation: "y" } }), "db"), false);
  assert.equal(rowLocalColumns(cols({ id: "u", name: "u", type: "rollup", config: { relation: "r", target: "t", expr: "#self" } }), "db"), true);
  assert.equal(rowLocalColumns(cols({ id: "u", name: "u", type: "rollup", config: { relation: "r", target: "t", expr: "SUM(ALL([a]))" } }), "db"), false);
});

test("recomputing only the edited rows equals recomputing every row (seeded fuzz, local formulas + rollups)", () => {
  clearTitles();
  const rnd = rng(5);
  const tcols = [{ id: "tn", name: "tn", type: "text", config: {} }, { id: "tv", name: "tv", type: "number", config: {} }];
  const target = { id: "tdb", type: "database", title: "T", columns: tcols, primaryKey: "tn" };
  const trows = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, dbId: "tdb", values: { tn: `T${i}`, tv: Math.floor(rnd() * 20) } }));
  indexRows(target, trows);
  const related = new Map([["tdb", { db: target, rows: trows, byId: new Map(trows.map((r) => [r.id, r])) }]]);
  const columns = [
    { id: "a", name: "a", type: "number", config: {} },
    { id: "b", name: "b", type: "number", config: {} },
    { id: "rel", name: "rel", type: "relation", config: { target: "tdb" } },
    { id: "ru", name: "ru", type: "rollup", config: { relation: "rel", target: "tv", fn: "sum" } },
    { id: "ru2", name: "ru2", type: "rollup", config: { relation: "rel", target: "tv", fn: "count", expr: "#self + [a]" } },
    { id: "f1", name: "f1", type: "formula", config: { expr: "[a] * 2 + [b] + [ru]" } },
    { id: "f2", name: "f2", type: "formula", config: { expr: 'IF([f1] > 20, "hi", "lo")' } }
  ];
  assert.equal(rowLocalColumns(columns, "db"), true);
  const mk = () => Array.from({ length: 80 }, (_, i) => ({ id: `r${i}`, dbId: "db", values: { a: Math.floor(rnd() * 9), b: Math.floor(rnd() * 9), rel: [`t${Math.floor(rnd() * 30)}`, `t${Math.floor(rnd() * 30)}`] } }));
  const base = mk();
  const full = structuredClone(base);
  const part = structuredClone(base);
  const run = (rows, only) => {
    applyRollups(columns, only ?? rows, related, { db: { id: "db" } });
    applyFormulas(columns, only ?? rows, { db: { id: "db" }, databases: [] });
  };
  run(full);
  run(part);
  for (let step = 0; step < 60; step++) {
    const picks = [...new Set(Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => Math.floor(rnd() * 80)))];
    for (const i of picks) {
      const v = Math.floor(rnd() * 9);
      const key = rnd() < 0.5 ? "a" : "b";
      full[i].values[key] = v;
      part[i].values[key] = v;
      if (rnd() < 0.3) {
        const rel = [`t${Math.floor(rnd() * 30)}`];
        full[i].values.rel = rel;
        part[i].values.rel = [...rel];
      }
    }
    run(full);
    run(part, picks.map((i) => part[i]));
    assert.deepEqual(part.map((r) => r.values), full.map((r) => r.values), `step ${step}`);
  }
});

test("sorting by relation, multi-select, rollup, formula and structured columns matches the original comparator (seeded fuzz)", async () => {
  const now = await import("../../source/app/js/dbviews.js");
  const orig = await import("./fixtures/dbviews.sortorig.js");
  clearTitles();
  const rnd = rng(21);
  const tdb = { id: "tdb", type: "database", title: "T", columns: [{ id: "tn", name: "tn", type: "text", config: {} }], primaryKey: "tn" };
  const words = ["alpha", "Beta", "item 2", "item 10", "éa", "ea", "", "zz"];
  const trows = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, dbId: "tdb", values: { tn: words[i % words.length] + (i % 3 ? "" : ` ${i}`) } }));
  indexRows(tdb, trows);
  const columns = [
    { id: "rel", name: "rel", type: "relation", config: { target: "tdb" } },
    { id: "ms", name: "ms", type: "multiSelect", config: { options: ["x", "y", "z"], custom: "none" } },
    { id: "ru", name: "ru", type: "rollup", config: { relation: "rel", target: "tn", fn: "show" } },
    { id: "ru2", name: "ru2", type: "rollup", config: { relation: "rel", target: "tn", fn: "count" } },
    { id: "f", name: "f", type: "formula", config: { expr: "1" } }
  ];
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let round = 0; round < 80; round++) {
    const rows = Array.from({ length: Math.floor(rnd() * 70) }, (_, i) => ({
      id: `r${i}`,
      values: {
        rel: rnd() < 0.2 ? [] : Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => `t${Math.floor(rnd() * 14)}`),
        ms: rnd() < 0.2 ? [] : ["x", "y", "z"].filter(() => rnd() < 0.5),
        ru: rnd() < 0.2 ? null : Array.from({ length: Math.floor(rnd() * 3) }, () => pick(words)),
        ru2: rnd() < 0.2 ? null : Math.floor(rnd() * 5),
        f: rnd() < 0.15 ? null : pick([1, 2.5, "text", "Text 10", "Text 2", 10, true])
      }
    }));
    const sorts = columns.filter(() => rnd() < 0.5).map((c) => ({ col: c.id, dir: pick(["asc", "desc"]) }));
    const db = { columns };
    assert.deepEqual(now.visibleRows(db, { sorts }, rows).map((r) => r.id), orig.visibleRows(db, { sorts }, rows).map((r) => r.id), `round ${round}`);
  }
});

test("refreshRelated with `known` rows does not list the changed database again, and gives the same result", async () => {
  const { createWorkspace } = await import("../../source/app/js/workspace.js");
  const { createStore } = await import("../../source/app/js/store.js");
  const { refreshRelated } = await import("../../source/app/js/formulaRefresh.js");
  clearTitles();
  const ws = createWorkspace(await createStore({ adapter: "memory" }));
  const a = await ws.createPage({ type: "database", title: "Items" });
  const b = await ws.createPage({ type: "database", title: "Orders" });
  b.columns.push({ id: "rel", name: "rel", type: "relation", config: { target: a.id } }, { id: "n", name: "n", type: "rollup", config: { relation: "rel", target: a.columns[0].id, fn: "count" } });
  await ws.savePage(b);
  const i1 = await ws.createRow(a, { [a.columns[0].id]: "Apple" });
  const i2 = await ws.createRow(a, { [a.columns[0].id]: "Pear" });
  await ws.createRow(b, { rel: [i1.id, i2.id] });
  const now = { schedule: (fn) => Promise.resolve().then(fn) };
  const rows = await ws.listRows(a.id);
  const listed = [];
  const spy = { ...ws, listRows: (id) => (listed.push(id), ws.listRows(id)) };
  const pages = await ws.listPages();
  const known = new Map([[a.id, { db: a, rows, byId: new Map(rows.map((r) => [r.id, r])) }]]);
  const saved = await refreshRelated(spy, pages, a.id, { ...now, known });
  assert.equal(saved, 1);
  assert.deepEqual(listed, [b.id], "only the dependent database was read");
  assert.equal((await ws.listRows(b.id))[0].values.n, 2);
});

test("idsForTitles: the title lookup is cached per entry and follows saved, renamed and deleted rows", () => {
  clearTitles();
  const tdb = { id: "tdb", type: "database", title: "T", columns: [{ id: "tn", name: "tn", type: "text", config: {} }], primaryKey: "tn" };
  const rows = [{ id: "a", dbId: "tdb", values: { tn: "Apple" } }, { id: "b", dbId: "tdb", values: { tn: "Pear" } }];
  indexRows(tdb, rows);
  const col = { id: "rel", type: "relation", config: { target: "tdb" } };
  assert.deepEqual(idsForTitles(col, ["apple", "PEAR", "nope"]), ["a", "b"]);
  noteRow({ id: "c", dbId: "tdb", values: { tn: "Plum" } });
  assert.deepEqual(idsForTitles(col, ["plum"]), ["c"]);
  noteRow({ id: "a", dbId: "tdb", values: { tn: "Apricot" } });
  assert.deepEqual(idsForTitles(col, ["apple", "apricot"]), ["a"]);
  noteRowRemoved("b");
  assert.deepEqual(idsForTitles(col, ["pear", "plum"]), ["c"]);
});
