// Names are lowercase: column, database and repository names with capital letters are lowercased on load (deduped
// with _2, _3 ...; the old name becomes the label / title when there is none), with every reference that follows them.
import test from "node:test";
import assert from "node:assert/strict";
import { rng, seedFor, RUNS } from "./fixtures/fuzz.js";
import {
  NAME_RULE, isColumnName, isLegacyName, lowerAscii, columnNameProblem, planColumnNames, migrateColumnNames, withColumnNames, toColumnName
} from "../../source/app/js/columnNames.js";
import { DB_NAME_RULE, dbNameProblem, planDbNames, migrateDbNames, dbNamesPending, newDbName } from "../../source/app/js/dbNames.js";
import { REPO_NAME_RULE, repoNameProblem, planRepoNames, migrateRepoNames, newRepoName } from "../../source/app/js/repoNames.js";
import { applyFormulas, followNamePaths } from "../../source/app/js/formula.js";
import { followNameRenames } from "../../source/app/js/renameFollow.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";

test("rules: lowercase only; capital letters refused with the rule; derivations are lowercase", () => {
  for (const r of [NAME_RULE, DB_NAME_RULE, REPO_NAME_RULE]) assert.match(r, /^Lowercase letters \(a–z\), digits and _ only, not starting with a digit, at most 64 characters$/);
  assert.equal(isColumnName("unit_price"), true);
  assert.equal(isColumnName("Unit_price"), false);
  assert.equal(isLegacyName("Unit_price"), true);
  assert.equal(isLegacyName("unit price"), false);
  assert.equal(isLegacyName("unit_price"), false);
  assert.match(columnNameProblem("Price"), /capital letters/);
  assert.match(dbNameProblem("Sales"), /capital letters/);
  assert.match(repoNameProblem("Notes"), /capital letters/);
  assert.equal(columnNameProblem("price"), null);
  // a clash ignoring case is still reported as a clash
  assert.match(columnNameProblem("PRICE", [{ id: "a", name: "price" }]), /already named/);
  assert.equal(lowerAscii("AbC_É"), "abc_É", "ASCII only, same length");
  assert.equal(toColumnName("Unit Price"), "unit_price");
  assert.equal(newDbName("Sales Q1", []), "sales_q1");
  assert.equal(newRepoName("My Notes", []), "my_notes");
});

test("planners: capital letters lowercased as they are; valid lowercase names reserved first; collisions get _2, _3", () => {
  const cols = (...names) => names.map((name, i) => ({ id: `c${i}`, name, type: "text" }));
  assert.deepEqual([...planColumnNames(cols("Foo", "foo"))], [[0, "foo_2"]]);
  assert.deepEqual([...planColumnNames(cols("Foo", "FOO"))], [[0, "foo"], [1, "foo_2"]]);
  assert.deepEqual([...planColumnNames(cols("_Foo", "A__B", "Foo bar"))], [[0, "_foo"], [1, "a__b"], [2, "foo_bar"]]);
  // a lowercased name is reserved before free text is converted
  assert.deepEqual([...planColumnNames(cols("foo bar", "Foo_Bar"))], [[1, "foo_bar"], [0, "foo_bar_2"]]);
  const dbs = [
    { id: "a", type: "database", title: "A", name: "Sales", createdAt: 1 },
    { id: "b", type: "database", title: "B", name: "sales", createdAt: 2 },
    { id: "c", type: "database", title: "Sales Data", name: "SalesData", createdAt: 3 },
    { id: "d", type: "database", title: "", name: "Stock", createdAt: 4 }
  ];
  assert.deepEqual(Object.fromEntries(planDbNames(dbs)), { a: "sales_2", c: "salesdata", d: "stock" });
  const migrated = migrateDbNames(dbs);
  assert.equal(migrated.find((p) => p.id === "d").title, "Stock", "an empty title becomes the old name");
  assert.equal(migrated.find((p) => p.id === "a").title, "A", "a title is kept");
  assert.equal(dbNamesPending(dbs.map((p) => migrated.find((m) => m.id === p.id) ?? p)), false);
  const repos = [{ id: "r1", type: "repo", title: "", name: "Notes", createdAt: 1 }, { id: "r2", type: "repo", title: "Work", name: "Work", createdAt: 2 }];
  assert.deepEqual(Object.fromEntries(planRepoNames(repos)), { r1: "notes", r2: "work" });
  assert.deepEqual(migrateRepoNames(repos).map((p) => [p.name, p.title]), [["notes", "Notes"], ["work", "Work"]]);
});

test("column migration: labels kept or created from the old name; idempotent", () => {
  const pages = [{
    id: "db", type: "database", title: "D", name: "d", createdAt: 1, columns: [
      { id: "a", name: "Price", type: "number", config: {} },
      { id: "b", name: "Qty", label: "Quantity", type: "number", config: {} },
      { id: "c", name: "price", type: "number", config: {} },
      { id: "f", name: "Total", type: "formula", config: { expr: "[Price] * [QTY] + [price] + #column.Price + #self.Qty" } }
    ]
  }];
  const { changed } = migrateColumnNames(pages);
  const db = changed[0];
  assert.deepEqual(db.columns.map((c) => [c.name, c.label ?? null]), [["price_2", "Price"], ["qty", "Quantity"], ["price", null], ["total", "Total"]]);
  assert.equal(db.columns[3].config.expr, "[price_2] * [qty] + [price] + #column.Price + #self.qty");
  // #column / #row parts follow in a second step, resolved against the old names
  const { renames } = migrateColumnNames(pages);
  const paths = followNameRenames(pages, renames, new Map(), () => db);
  assert.equal(paths.get("db").columns[3].config.expr, "[price_2] * [qty] + [price] + #column.price_2 + #self.qty");
  const next = withColumnNames(pages);
  assert.equal(migrateColumnNames(next).changed.length, 0, "idempotent");
});

test("followNamePaths: database and column parts, VALUE strings; bracketed titles stay", () => {
  const sales = { id: "s", type: "database", title: "Sales Book", name: "Sales", columns: [{ id: "amt", name: "Amount" }, { id: "amt2", name: "amount" }] };
  const resolveDb = (seg) => (seg.br ? seg.v.toLowerCase() === "sales book" || seg.v.toLowerCase() === "sales" : seg.v.toLowerCase() === "sales") ? sales : null;
  const dbTo = (db, seg) => (seg.br && seg.v.toLowerCase() === "sales book" ? null : "sales");
  const colTo = (db, t) => (t === "Amount" ? "amount_2" : null);
  const rw = (e) => followNamePaths(e, { resolveDb, dbTo, colTo });
  assert.equal(rw("SUM(#column.Sales.Amount) + #row.Sales.k1.amount"), "SUM(#column.sales.amount_2) + #row.sales.k1.amount");
  assert.equal(rw("SUM(#column.[Sales Book].Amount)"), "SUM(#column.[Sales Book].amount_2)");
  assert.equal(rw('VALUE("Sales", "k1", "Amount") & "#column.Sales.Amount"'), 'VALUE("sales", "k1", "amount_2") & "#column.Sales.Amount"');
  assert.equal(rw("#column.Other.Amount + [Amount]"), "#column.Other.Amount + [Amount]");
});

// ---------- workspace + seeded fuzz: formula results unchanged by the migration ----------

const variant = (r, s) => [...s].map((ch) => (r.chance(0.3) ? (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()) : ch)).join("");
function makeWorkspace(r) {
  const nDb = r.int(2, 3);
  const dbNames = ["Sales", "sales", "SALES", "Items", "items_x", "Stock", undefined];
  const keyNames = ["Key", "key", "KEY", "Name"];
  const numNames = ["Amount", "amount", "AMOUNT", "Qty", "qty", "Price_X", "price_x", "_Foo", "A__B", "Unit price"];
  const pages = [{ id: "repo", type: "repo", title: r.pick(["", "Repo"]), name: r.pick(["Repo", "repo", "REPO_1", undefined]), createdAt: 1, updatedAt: 11, parentId: null }];
  const rows = [];
  for (let d = 0; d < nDb; d++) {
    const columns = [{ id: `d${d}k`, name: r.pick(keyNames), type: "text", config: {} }];
    const n = r.int(2, 4);
    for (let j = 0; j < n; j++) columns.push({ id: `d${d}n${j}`, name: r.pick(numNames), type: "number", config: {} });
    pages.push({ id: `d${d}`, type: "database", title: `T${d}`, name: r.pick(dbNames), parentId: "repo", createdAt: 10 + d, updatedAt: 100 + d, columns });
    for (let k = 0; k < 3; k++) {
      const values = { [`d${d}k`]: `k${k}` };
      for (const c of columns.slice(1)) values[c.id] = r.int(-5, 20);
      rows.push({ id: `d${d}r${k}`, dbId: `d${d}`, createdAt: 1000 + d * 10 + k, updatedAt: 2000 + d * 10 + k, values });
    }
  }
  const dbs = pages.filter((p) => p.type === "database");
  for (const db of dbs) {
    const nums = db.columns.filter((c) => c.type === "number");
    for (let f = 0; f < 3; f++) {
      const terms = [];
      for (let t = r.int(1, 4); t > 0; t--) {
        const other = r.pick(dbs);
        const oc = r.pick(other.columns.filter((c) => c.type === "number"));
        const named = typeof other.name === "string" && other.name;
        const dbRef = named && r.chance(0.7) ? variant(r, other.name) : `[${variant(r, other.title)}]`;
        const key = `k${r.int(0, 3)}`;
        const own = r.pick(nums);
        const bare = /^[A-Za-z_][A-Za-z0-9_]*$/.test(own.name);
        const k = r.int(0, 5);
        if (k === 0) terms.push(`N([${variant(r, own.name)}])`);
        else if (k === 1 && bare) terms.push(`N(#self.${variant(r, own.name)})`);
        else if (k === 2 && bare) terms.push(`SUM(#column.${variant(r, own.name)})`);
        else if (k === 3 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(oc.name)) terms.push(`SUM(#column.${dbRef}.${variant(r, oc.name)})`);
        else if (k === 4) terms.push(`N(#row.${dbRef}.${key}.[${variant(r, oc.name)}])`);
        else terms.push(`N(VALUE("${named ? variant(r, other.name) : other.title}", "${key}", "${variant(r, oc.name)}"))`);
      }
      db.columns.push({ id: `${db.id}f${f}`, name: r.pick(["Total", "total_x", `F${f}`, `f${f}`]), type: "formula", config: { expr: terms.join(" + ") } });
    }
  }
  return { pages, rows };
}
/** Formula results of every database (formulas only read data columns, so one pass is enough). */
function compute(pages, rowsIn) {
  const rows = structuredClone(rowsIn);
  const dbs = pages.filter((p) => p.type === "database" && !p.sourceId);
  const rowsOf = (db) => rows.filter((x) => x.dbId === db.id);
  const out = {};
  for (const db of dbs) {
    const mine = rowsOf(db);
    applyFormulas(db.columns, mine, { db, databases: dbs.filter((o) => o.id !== db.id).map((o) => ({ db: o, rows: rowsOf(o) })) });
    for (const row of mine) for (const c of db.columns) if (c.type === "formula") out[`${row.id}:${c.id}`] = row.values[c.id];
  }
  return out;
}
async function loadInto(pages, rows) {
  const adapter = createMemoryAdapter();
  for (const p of pages) await adapter.set("pages", p.id, structuredClone(p));
  for (const x of rows) await adapter.set("rows", x.id, structuredClone(x));
  let sets = 0;
  const ws = createWorkspace({ ...adapter, set: async (...a) => { sets++; return adapter.set(...a); } });
  return { adapter, ws, sets: () => sets };
}

test("workspace: names lowercased on the first list, updatedAt untouched, labels kept, second list saves nothing", async () => {
  const pages = [
    { id: "repo", type: "repo", title: "", name: "MyRepo", createdAt: 1, updatedAt: 5, parentId: null },
    { id: "a", type: "database", title: "Sales", name: "Sales", parentId: "repo", createdAt: 2, updatedAt: 6, columns: [
      { id: "ak", name: "Key", type: "text", config: {} }, { id: "aa", name: "Amount", type: "number", config: {} }] },
    { id: "b", type: "database", title: "Report", name: "report", parentId: "repo", createdAt: 3, updatedAt: 7, columns: [
      { id: "bk", name: "key", type: "text", config: {} },
      { id: "bf", name: "Total", type: "formula", config: { expr: 'SUM(#column.Sales.Amount) + #row.SALES.k1.amount + VALUE("Sales", "k1", "Amount")' } }] }
  ];
  const rows = [
    { id: "r1", dbId: "a", createdAt: 1, updatedAt: 9, values: { ak: "k1", aa: 4 } },
    { id: "r2", dbId: "a", createdAt: 2, updatedAt: 9, values: { ak: "k2", aa: 6 } },
    { id: "r3", dbId: "b", createdAt: 3, updatedAt: 9, values: { bk: "x" } }
  ];
  const before = compute(pages, rows);
  const { adapter, ws, sets } = await loadInto(pages, rows);
  const list = await ws.listPages();
  const by = Object.fromEntries(list.map((p) => [p.id, p]));
  assert.deepEqual([by.repo.name, by.repo.title], ["myrepo", "MyRepo"]);
  assert.deepEqual([by.a.name, by.a.title], ["sales", "Sales"]);
  assert.deepEqual(by.a.columns.map((c) => [c.name, c.label]), [["key", "Key"], ["amount", "Amount"]]);
  assert.equal(by.b.columns[1].config.expr, 'SUM(#column.sales.amount) + #row.sales.k1.amount + VALUE("Sales", "k1", "amount")', "VALUE's database text is a title first: kept");
  for (const p of pages) assert.equal((await adapter.get("pages", p.id)).updatedAt, p.updatedAt, `updatedAt of ${p.id}`);
  for (const x of rows) assert.deepEqual(await adapter.get("rows", x.id), x, `row ${x.id} untouched`);
  assert.deepEqual(compute(list, rows), before);
  const n = sets();
  await ws.listPages();
  assert.equal(sets(), n, "a second list saves nothing");
});

test("seeded fuzz: mixed-case names across databases; formulas give the same results after the migration", async () => {
  const r = rng(seedFor("lowercase-names-fuzz"));
  for (let n = 0; n < 60 * RUNS; n++) {
    const { pages, rows } = makeWorkspace(r);
    const where = `[fuzz seed=${r.seed} case=${n}]`;
    const before = compute(pages, rows);
    const { adapter, ws, sets } = await loadInto(pages, rows);
    const list = await ws.listPages();
    for (const p of list) {
      if (typeof p.name === "string") assert.ok(isColumnName(p.name), `${p.id} name ${p.name} ${where}`);
      for (const c of p.columns ?? []) assert.ok(isColumnName(c.name), `column ${c.name} ${where}`);
      const old = pages.find((x) => x.id === p.id);
      assert.equal(p.updatedAt, old.updatedAt, `updatedAt ${p.id} ${where}`);
      // what is shown does not change: the label of a lowercased column, the title of a database / repository
      for (const c of p.columns ?? []) {
        const o = old.columns.find((x) => x.id === c.id);
        if (o && isLegacyName(o.name)) assert.equal(c.label ?? c.name, o.label ?? o.name, `label ${where}`);
      }
      if (old.title) assert.equal(p.title, old.title, `title ${where}`);
    }
    for (const x of rows) assert.deepEqual(await adapter.get("rows", x.id), x, `row untouched ${where}`);
    assert.deepEqual(compute(list, rows), before, `${where} ${JSON.stringify(pages.filter((p) => p.columns).map((p) => [p.name, p.columns.map((c) => c.name), p.columns.filter((c) => c.config.expr).map((c) => c.config.expr)]))}`);
    const saved = sets();
    await ws.listPages();
    assert.equal(sets(), saved, `idempotent ${where}`);
  }
});
