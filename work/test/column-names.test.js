// Column name (identifier) and label (display) — ticket 032: toColumnName, the migration of older free-text names,
// formula rewriting, the workspace write-back, CSV, the columns JSON, templates, rules and the MCP server.
import test from "node:test";
import assert from "node:assert/strict";
import { rng, seedFor, RUNS, UNICODE } from "./fixtures/fuzz.js";
import {
  toColumnName, isColumnName, colLabel, columnNameProblem, planColumnNames, migrateColumnNames, withColumnNames,
  rewriteFormulaRefs, columnsFromHeaders, columnNamesPending, findColumnLoose, NAME_MAX, uniqueName
} from "../../source/app/js/columnNames.js";
import { applyFormulas, renameColumnRefs, previewFormula } from "../../source/app/js/formula.js";
import { applyRollups, indexRows } from "../../source/app/js/relations.js";
import { clearTitles, relatedValues } from "../../source/app/js/relationIndex.js";
import { validateColumn } from "../../source/app/js/schema.js";
import { columnsToJson, parseColumnsJson } from "../../source/app/js/columns.js";
import { databaseToCsv, parseCsv, rowsFromCsv } from "../../source/app/js/csv.js";
import { valuesFromProps, propsFromRow } from "../../source/app/js/pageProps.js";
import { rowPropMap, ruleMatches } from "../../source/app/js/autoCallouts.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { callTool } from "../../source/mcp/tools.mjs";

test("toColumnName: snake_case, ASCII only, no leading digit, empty -> col_<n>", () => {
  const cases = [
    ["Unit price", "unit_price"],
    ["  Unit   price  ", "unit_price"],
    ["Name", "name"],
    ["Scores (3)", "scores_3"],
    ["e-mail / phone", "e_mail_phone"],
    ["Café crème", "cafe_creme"],
    ["Ñandú", "nandu"],
    ["Größe", "groe"], // ö -> o; ß has no ASCII decomposition: dropped
    ["Price 💶", "price"],
    ["🔥🔥", "col_1"],
    ["价格", "col_1"],
    ["价格 Price", "price"],
    ["2024 total", "c_2024_total"],
    ["3", "c_3"],
    ["", "col_1"],
    ["   ", "col_1"],
    ["___", "col_1"],
    ["_private", "private"],
    ["already_snake", "already_snake"],
    ["CamelCase", "camelcase"],
    ["a__b", "a_b"],
    ["%", "col_1"],
    [null, "col_1"],
    [undefined, "col_1"],
    [42, "c_42"]
  ];
  for (const [inp, want] of cases) assert.equal(toColumnName(inp), want, JSON.stringify(inp));
  assert.equal(toColumnName("", 4), "col_5");
  assert.equal(toColumnName("x".repeat(100)).length, NAME_MAX);
  assert.equal(toColumnName(`${"a".repeat(63)} b`), "a".repeat(63)); // cut at 64, no trailing _
  for (const [inp] of cases) assert.equal(toColumnName(toColumnName(inp)), toColumnName(inp), `idempotent ${JSON.stringify(inp)}`);
});

test("planColumnNames: valid names kept, others converted, clashes get _2, _3 in column order", () => {
  const cols = (...names) => names.map((name, i) => ({ id: `c${i}`, name, type: "text" }));
  // names with capital letters are lowercased first (as they are), then free text is converted
  assert.deepEqual([...planColumnNames(cols("Name", "Unit price", "Qty"))], [[0, "name"], [2, "qty"], [1, "unit_price"]]);
  assert.deepEqual([...planColumnNames(cols("name", "Unit price", "qty"))], [[1, "unit_price"]]);
  // a converted name never takes a valid name that comes later
  assert.deepEqual([...planColumnNames(cols("Unit price", "unit_price"))], [[0, "unit_price_2"]]);
  assert.deepEqual([...planColumnNames(cols("Unit price", "Unit-price", "unit price"))], [[0, "unit_price"], [1, "unit_price_2"], [2, "unit_price_3"]]);
  // repeated names (ignoring case): a valid lowercase name is kept, the others get _2, _3 in column order
  assert.deepEqual([...planColumnNames(cols("Name", "name", "NAME"))], [[0, "name_2"], [2, "name_3"]]);
  assert.deepEqual([...planColumnNames(cols("name", "name"))], [[1, "name_2"]]);
  assert.deepEqual([...planColumnNames(cols("", "🔥", "价格"))], [[0, "col_1"], [1, "col_2"], [2, "col_3"]]);
  assert.deepEqual([...planColumnNames(cols("col_2", "", "🔥"))], [[1, "col_2_2"], [2, "col_3"]]);
  assert.deepEqual([...planColumnNames([{ id: "a", type: "text" }, { id: "b", name: 5, type: "text" }])], [[0, "col_1"], [1, "c_5"]]);
  assert.equal(planColumnNames(cols("a", "b", "c_d")).size, 0);
  assert.deepEqual([...planColumnNames(cols("a", "b", "C_d", "_Foo", "A__B"))], [[2, "c_d"], [3, "_foo"], [4, "a__b"]]);
  const long = "x".repeat(NAME_MAX);
  assert.deepEqual([...planColumnNames(cols(long, `${long} y`))], [[1, `${"x".repeat(NAME_MAX - 2)}_2`]]);
  assert.equal(uniqueName("a", new Set(["a", "a_2"])), "a_3");
});

test("seeded fuzz: converted names are always valid, unique, deterministic and idempotent", () => {
  const r = rng(seedFor("column-names-fuzz"));
  const pieces = ["Unit price", "Name", "name", "NAME", "Qty", "2024", "Scores (3)", "", " ", "_", "é", "Café", "价格", "🔥", "a-b", "x".repeat(70), "col_1", "col_2", "c_1", "Total %", ...UNICODE];
  for (let n = 0; n < 400 * RUNS; n++) {
    const len = r.int(1, 12);
    const columns = Array.from({ length: len }, (_, i) => ({ id: `c${i}`, name: r.chance(0.7) ? r.pick(pieces) : r.chance(0.5) ? r.text(20) : `${r.pick(pieces)} ${r.pick(pieces)}`, type: "text" }));
    const where = `[fuzz seed=${r.seed} case=${n}] ${JSON.stringify(columns.map((c) => c.name))}`;
    const plan = planColumnNames(columns);
    const again = planColumnNames(structuredClone(columns));
    assert.deepEqual([...plan], [...again], `deterministic ${where}`);
    const after = columns.map((c, i) => ({ ...c, name: plan.has(i) ? plan.get(i) : c.name }));
    for (const c of after) assert.ok(isColumnName(c.name), `valid ${c.name} ${where}`);
    assert.equal(new Set(after.map((c) => c.name.toLowerCase())).size, after.length, `unique ${where}`);
    assert.equal(planColumnNames(after).size, 0, `idempotent ${where}`);
    // a valid name that is the first of its kind is never changed
    const seen = new Set();
    columns.forEach((c, i) => {
      if (isColumnName(c.name) && !seen.has(c.name.toLowerCase())) assert.ok(!plan.has(i), `kept ${c.name} ${where}`);
      if (isColumnName(c.name)) seen.add(c.name.toLowerCase());
    });
    // the page-level migration agrees with the plan and is idempotent too
    const pages = [{ id: "db", type: "database", columns }];
    const { changed } = migrateColumnNames(pages);
    if (plan.size) assert.deepEqual(changed[0].columns.map((c) => c.name), after.map((c) => c.name), where);
    else assert.equal(changed.length, 0, where);
    assert.equal(migrateColumnNames(withColumnNames(pages)).changed.length, 0, where);
    assert.equal(columns.every((c, i) => c.name === (pages[0].columns[i].name)), true, `input untouched ${where}`);
  }
});

test("rewriteFormulaRefs: brackets, #self, PROP and LOOKUP strings; text and other names untouched", () => {
  const map = { "unit price": "unit_price", "qty (n)": "qty_n", "items": "line_items" };
  const col = (ref) => map[ref.toLowerCase()] ?? null;
  const lookup = (rel, c) => (rel.toLowerCase() === "items" && c.toLowerCase() === "unit price" ? "unit_price" : null);
  const rw = (e) => rewriteFormulaRefs(e, { col, lookup });
  assert.equal(rw("[Unit price] * [Qty (n)]"), "[unit_price] * [qty_n]");
  assert.equal(rw('[Unit price] & "[Unit price]"'), '[unit_price] & "[Unit price]"');
  assert.equal(rw("#self.[Unit price] + #self.[qty (n)]"), "#self.[unit_price] + #self.[qty_n]");
  assert.equal(rw("#self.Items + #self.Itemsx + #self"), "#self.line_items + #self.Itemsx + #self");
  assert.equal(rw('PROP("Unit price") + prop( "qty (n)" ) + PROP([x])'), 'PROP("unit_price") + prop( "qty_n" ) + PROP([x])');
  assert.equal(rw('SUM(LOOKUP([Items], "Unit price"))'), 'SUM(LOOKUP([line_items], "unit_price"))');
  assert.equal(rw('lookup( [items] ; "unit price" )'), 'lookup( [line_items] ; "unit_price" )');
  assert.equal(rw('LOOKUP([Items], "Other") & XLOOKUP("Unit price")'), 'LOOKUP([line_items], "Other") & XLOOKUP("Unit price")');
  assert.equal(rw('LOOKUP([Items], [Unit price])'), "LOOKUP([line_items], [unit_price])");
  assert.equal(rw('"a""b" & [Unit price] & Unit_price & const_name'), '"a""b" & [unit_price] & Unit_price & const_name');
  assert.equal(rw("[Unit price].key"), "[unit_price].key");
  assert.equal(rw("IF([Missing], 1, 2)"), "IF([Missing], 1, 2)");
  assert.equal(rw('"unterminated [Unit price]'), '"unterminated [Unit price]');
  assert.equal(rw("[unclosed"), "[unclosed");
  // renameColumnRefs (the column editor) also follows PROP("...")
  assert.equal(renameColumnRefs('PROP("Price") * [price] & "Price"', "Price", "cost"), 'PROP("cost") * [cost] & "Price"');
});

// ---------- the migration of a whole workspace ----------

const T = 1000;
const oldPages = () => [
  { id: "repo", type: "repo", title: "R", name: "r", parentId: null, createdAt: T, updatedAt: T },
  {
    id: "items", type: "database", title: "Items", parentId: "repo", createdAt: T, updatedAt: T,
    columns: [
      { id: "i-name", name: "Name", type: "text", config: {} },
      { id: "i-price", name: "Unit price", type: "number", config: {} },
      { id: "i-qty", name: "Qty (n)", type: "number", config: {} },
      { id: "i-unit", name: "unit_price", type: "number", config: {} }, // a valid name the converted one must not take
      { id: "i-total", name: "Line total", type: "formula", config: { expr: '[Unit price] * #self.[Qty (n)] + PROP("unit_price") * 0 + LEN("[Unit price]")' } },
      { id: "i-cafe", name: "Café", type: "text", config: {} }
    ],
    autoCallouts: [{ id: "r1", when: { prop: "Unit price", op: "after", value: "10" }, text: "Pricey" }]
  },
  {
    id: "orders", type: "database", title: "Orders", parentId: "repo", createdAt: T, updatedAt: T,
    columns: [
      { id: "o-name", name: "Order name", type: "text", config: {} },
      { id: "o-rel", name: "Line items", type: "relation", config: { target: "items" } },
      { id: "o-sum", name: "Sum of prices", type: "rollup", config: { relation: "o-rel", target: "i-price", fn: "sum" } },
      { id: "o-roll", name: "Doubled", type: "rollup", config: { relation: "o-rel", target: "i-qty", fn: "sum", expr: "#self * [Discount %]" } },
      { id: "o-disc", name: "Discount %", type: "number", config: {} },
      { id: "o-look", name: "Prices", type: "formula", config: { expr: 'SUM(LOOKUP([Line items], "Unit price")) + SUM(LOOKUP([Line items], "unit_price")) + SUM(LOOKUP([Line items], "i-qty"))' } },
      { id: "o-cafe", name: "Cafe list", type: "formula", config: { expr: 'LOOKUP([Line items], "café")' } },
      { id: "o-f", name: "Total", type: "formula", config: { expr: "[Sum of prices] + [Doubled] + [prices]" } }
    ]
  },
  { id: "linked", type: "database", title: "Linked", parentId: "repo", createdAt: T, updatedAt: T, sourceId: "items", columns: [] },
  { id: "tpl", type: "doc", title: "Item template", parentId: "repo", createdAt: T, updatedAt: T, template: true, templateFor: "items",
    props: [{ id: "p1", name: "Unit price", type: "number", value: 5 }, { id: "p2", name: "qty (n)", type: "number", value: 2 }, { id: "p3", name: "Note", type: "text", value: "x" }],
    autoCallouts: [{ id: "r2", when: { prop: "Qty (n)", op: "not empty", value: "" }, text: "Has qty" }] },
  { id: "doc", type: "doc", title: "Doc", parentId: "repo", createdAt: T, updatedAt: T, props: [{ id: "p9", name: "Unit price", type: "text", value: "page prop stays" }] }
];
const oldRows = () => [
  { id: "i1", dbId: "items", createdAt: 1, values: { "i-name": "Apple", "i-price": 2, "i-qty": 3, "i-unit": 100, "i-cafe": "au lait" } },
  { id: "i2", dbId: "items", createdAt: 2, values: { "i-name": "Pear", "i-price": 4.5, "i-qty": 1, "i-unit": 200, "i-cafe": "noir" } },
  { id: "o1", dbId: "orders", createdAt: 3, values: { "o-name": "First", "o-rel": ["i1", "i2"], "o-disc": 10 } },
  { id: "o2", dbId: "orders", createdAt: 4, values: { "o-name": "Second", "o-rel": ["i2"], "o-disc": 0 } }
];
/** Every computed value of the workspace, the way the app computes them (rollups, then formulas). */
function computeAll(pages, rowsIn) {
  clearTitles();
  const rows = structuredClone(rowsIn);
  const db = (id) => pages.find((p) => p.id === id);
  const items = db("items");
  const itemRows = rows.filter((r) => r.dbId === "items");
  applyFormulas(items.columns, itemRows);
  indexRows(items, itemRows);
  const orders = db("orders");
  const orderRows = rows.filter((r) => r.dbId === "orders");
  const related = new Map([["items", { db: items, rows: itemRows, byId: new Map(itemRows.map((r) => [r.id, r])) }]]);
  applyRollups(orders.columns, orderRows, related);
  applyFormulas(orders.columns, orderRows);
  return Object.fromEntries(rows.map((r) => [r.id, r.values]));
}

test("migration: names converted, formulas / rollups / LOOKUP / templates / rules follow, values unchanged", () => {
  const pages = oldPages();
  const before = computeAll(pages, oldRows());
  // sanity: the old formulas work with the old names
  assert.equal(before.i1["i-total"], 2 * 3 + LEN("[Unit price]"));
  assert.equal(before.o1["o-look"], 2 + 4.5 + 100 + 200 + 3 + 1);
  assert.equal(before.o1["o-roll"], 40);
  assert.equal(before.o1["o-cafe"], "au lait, noir");
  const snapshot = JSON.stringify(pages);
  const { changed, renames } = migrateColumnNames(pages);
  assert.equal(JSON.stringify(pages), snapshot, "input not changed");
  // the referring template first, the renamed databases last
  assert.deepEqual(changed.map((p) => p.id), ["tpl", "items", "orders"]);
  const by = Object.fromEntries(changed.map((p) => [p.id, p]));
  assert.deepEqual(by.items.columns.map((c) => c.name), ["name", "unit_price_2", "qty_n", "unit_price", "line_total", "cafe"]);
  assert.deepEqual(by.orders.columns.map((c) => c.name), ["order_name", "line_items", "sum_of_prices", "doubled", "discount", "prices", "cafe_list", "total"]);
  // free text converted: label left empty; capital letters lowercased: the old name becomes the label (the display is unchanged)
  assert.deepEqual(by.items.columns.map((c) => c.label ?? null), ["Name", null, null, null, null, null]);
  assert.deepEqual(by.orders.columns.map((c) => c.label ?? null), [null, null, null, "Doubled", null, "Prices", null, "Total"]);
  assert.equal(by.items.columns[4].config.expr, '[unit_price_2] * #self.[qty_n] + PROP("unit_price") * 0 + LEN("[Unit price]")');
  assert.equal(by.orders.columns[3].config.expr, "#self * [discount]");
  assert.equal(by.orders.columns[5].config.expr, 'SUM(LOOKUP([line_items], "unit_price_2")) + SUM(LOOKUP([line_items], "unit_price")) + SUM(LOOKUP([line_items], "i-qty"))');
  assert.equal(by.orders.columns[6].config.expr, 'LOOKUP([line_items], "cafe")');
  assert.equal(by.orders.columns[7].config.expr, "[sum_of_prices] + [doubled] + [prices]");
  assert.deepEqual(by.tpl.props.map((p) => p.name), ["unit_price_2", "qty_n", "Note"]);
  assert.equal(by.tpl.autoCallouts[0].when.prop, "qty_n");
  assert.equal(by.items.autoCallouts[0].when.prop, "unit_price_2");
  assert.equal(renames.get("items").get("i-price").from, "Unit price");
  // page properties of other pages and linked views are not touched
  assert.equal(by.doc, undefined);
  assert.equal(by.linked, undefined);
  // same values after recomputing with the new names
  const next = withColumnNames(pages);
  assert.deepEqual(computeAll(next, oldRows()), before);
  // idempotent and deterministic
  assert.equal(migrateColumnNames(next).changed.length, 0);
  assert.equal(columnNamesPending(next), false);
  assert.equal(columnNamesPending(pages), true);
  assert.equal(JSON.stringify(migrateColumnNames(oldPages()).changed), JSON.stringify(changed));
});
function LEN(s) {
  return s.length;
}

test("workspace: the first page list converts and saves once through the normal save path", async () => {
  const adapter = createMemoryAdapter();
  for (const p of oldPages()) await adapter.set("pages", p.id, p);
  for (const r of oldRows()) await adapter.set("rows", r.id, r);
  let sets = 0;
  const store = { ...adapter, set: async (...a) => { sets++; return adapter.set(...a); } };
  const ws = createWorkspace(store);
  let notified = 0;
  ws.onDataChange(() => notified++);
  const list = await ws.listPages();
  assert.equal(sets, 4, "three databases, plus the doc whose free-text property names become identifiers (ticket 035)");
  assert.ok(notified >= 1);
  const items = list.find((p) => p.id === "items");
  assert.deepEqual(items.columns.map((c) => c.name), ["name", "unit_price_2", "qty_n", "unit_price", "line_total", "cafe"]);
  assert.equal(items.updatedAt, T, "converted with its updatedAt unchanged: the same conversion on every device, and never newer than another device's edit");
  assert.equal((await adapter.get("pages", "doc")).updatedAt, T, "the property-name conversion keeps updatedAt");
  assert.equal((await adapter.get("pages", "orders")).columns[5].config.expr.includes('"unit_price_2"'), true);
  // a second list saves nothing
  await ws.listPages();
  await ws.getPage("items");
  assert.equal(sets, 4);
  // rows are untouched (values are stored by column id)
  assert.deepEqual((await adapter.get("rows", "o1")).values, oldRows()[2].values);
  // a new row from the converted template gets its values
  const row = await ws.createRowFromTemplate(items, "tpl");
  assert.equal(row.values["i-price"], 5);
  assert.equal(row.values["i-qty"], 2);
  // data arriving later from an older device (sync pull, import) is converted on the next list
  const base = sets;
  const stale = oldPages().find((p) => p.id === "orders");
  stale.updatedAt = Date.now() + 1000;
  await adapter.set("pages", "orders", stale);
  const again = await ws.listPages();
  assert.equal(again.find((p) => p.id === "orders").columns[0].name, "order_name");
  assert.equal(sets, base + 1);
});

test("workspace: a store that cannot save still lists the pages (old names kept)", async () => {
  const adapter = createMemoryAdapter();
  for (const p of oldPages()) await adapter.set("pages", p.id, p);
  const ws = createWorkspace({ ...adapter, set: async () => { throw new Error("locked"); } });
  const list = await ws.listPages();
  assert.equal(list.find((p) => p.id === "items").columns[1].name, "Unit price");
});

test("workspace: new databases, CSV import and tables get proper names and labels", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "D" });
  assert.deepEqual(db.columns.map((c) => [c.name, c.label]), [["name", "Name"]]);
  const sheet = await ws.createPage({ type: "database", title: "S", viewType: "sheet" });
  assert.deepEqual(sheet.columns.map((c) => [c.name, colLabel(c)]), [["name", "Name"], ["column_2", "Column 2"], ["column_3", "Column 3"]]);
  const { db: imp } = await ws.importCsv({ text: "Unit price,Qty,qty,2024,Café\n1,2,3,4,x\n" });
  assert.deepEqual(imp.columns.map((c) => [c.name, c.label ?? null]), [["unit_price", "Unit price"], ["qty", "Qty"], ["qty_2", "qty 2"], ["c_2024", "2024"], ["cafe", "Café"]]);
  const fb = await ws.fileFeedback({ title: "Hello" });
  assert.deepEqual(fb.db.columns.map((c) => [c.name, c.label]), [["title", "Title"], ["type", "Type"], ["status", "Status"], ["details", "Details"]]);
  for (const p of await ws.listPages()) if (p.columns) for (const c of p.columns) assert.equal(validateColumn(c), null, c.name);
});

test("validateColumn: the name rule, uniqueness with ctx, and the label", () => {
  const c = { id: "a", name: "unit_price", type: "text", config: {} };
  assert.equal(validateColumn(c), null);
  assert.match(validateColumn({ ...c, name: "Unit price" }), /not valid/);
  assert.match(validateColumn({ ...c, name: "2x" }), /digit/);
  assert.match(validateColumn({ ...c, name: "" }), /required/);
  assert.match(validateColumn({ ...c, name: "x".repeat(65) }), /too long/);
  assert.match(validateColumn({ ...c, name: "Café" }), /not valid/);
  assert.equal(validateColumn({ ...c, name: "_x9" }), null);
  assert.match(validateColumn(c, { columns: [c, { id: "b", name: "Unit_Price" }] }), /already named/);
  assert.equal(validateColumn(c, { columns: [c, { id: "b", name: "other" }] }), null);
  assert.equal(validateColumn({ ...c, label: "Unit price (€)" }), null);
  assert.match(validateColumn({ ...c, label: "x".repeat(81) }), /too long/);
  assert.match(validateColumn({ ...c, label: 5 }), /text/);
  assert.equal(columnNameProblem("ok", [{ id: "a", name: "OK" }], "a"), null, "the column itself does not clash");
});

test("formulas resolve names only, never labels; unknown names stay #NAME?", () => {
  const cols = [
    { id: "p", name: "unit_price", label: "Unit price", type: "number" },
    { id: "f1", name: "f1", type: "formula", config: { expr: "[unit_price] * 2 + #self.unit_price" } },
    { id: "f2", name: "f2", type: "formula", config: { expr: "[Unit price]" } },
    { id: "f3", name: "f3", type: "formula", config: { expr: "#self.[Unit price]" } },
    { id: "f4", name: "f4", type: "formula", config: { expr: "[UNIT_PRICE]" } }
  ];
  const rows = [{ id: "r", values: { p: 3 } }];
  applyFormulas(cols, rows);
  assert.equal(rows[0].values.f1, 9);
  assert.equal(rows[0].values.f2, "#NAME?");
  assert.equal(rows[0].values.f3, "#NAME?");
  assert.equal(rows[0].values.f4, 3);
  assert.equal(previewFormula("[unit_price]", cols, rows).value, 3);
});

test("LOOKUP: names, ids, an old column string still finds the converted column, labels never do", () => {
  clearTitles();
  const items = { id: "items", type: "database", columns: [{ id: "n", name: "name", type: "text" }, { id: "p", name: "unit_price", label: "Price", type: "number" }] };
  indexRows(items, [{ id: "i1", values: { n: "A", p: 2 } }]);
  const rel = { id: "rel", name: "items", type: "relation", config: { target: "items" } };
  assert.deepEqual(relatedValues(rel, ["i1"], "unit_price"), [2]);
  assert.deepEqual(relatedValues(rel, ["i1"], "p"), [2]);
  assert.deepEqual(relatedValues(rel, ["i1"], "Unit price"), [2]);
  assert.equal(relatedValues(rel, ["i1"], "Price"), null);
  assert.equal(relatedValues(rel, ["i1"], "Unit_Prices"), null);
});

test("CSV: headers are labels (or names); import matches a name first, then a label; round trip", () => {
  const columns = [
    { id: "a", name: "name", label: "Name", type: "text" },
    { id: "b", name: "unit_price", label: "Unit price", type: "number" },
    { id: "c", name: "qty", type: "number" },
    { id: "d", name: "x", label: "qty", type: "text" } // a label equal to another column's name
  ];
  const rows = [{ id: "r1", values: { a: "Apple", b: 2.5, c: 3, d: "one" } }, { id: "r2", values: { a: "Pear, ripe", b: null, c: 1, d: "" } }];
  const csv = databaseToCsv(columns, rows);
  assert.equal(csv.split("\r\n")[0], "Name,Unit price,qty,qty");
  const back = rowsFromCsv(parseCsv(csv), columns);
  assert.equal(back.matched, 4);
  assert.deepEqual(back.rows.map((r) => [r.a, r.b, r.c, r.d]), [["Apple", "2.5", "3", "one"], ["Pear, ripe", null, "1", ""]]);
  // names work as headers too, case-insensitively
  const byName = rowsFromCsv(parseCsv("UNIT_PRICE,name\n7,Fig\n"), columns);
  assert.deepEqual(byName.rows, [{ a: "Fig", b: "7" }]);
  // labels never resolve when they are not the header
  // a header that is neither a name nor a label matches nothing: the file is read by position (header as data)
  assert.deepEqual(rowsFromCsv(parseCsv("Cost\n1\n"), columns).rows.map((r) => r.a), ["Cost", "1"]);
});

test("columns JSON: label shown and kept; bad names refused with the rule", () => {
  const cols = [{ id: "a", name: "unit_price", label: "Unit price", type: "number", config: {} }, { id: "b", name: "qty", type: "number", config: {} }];
  const text = columnsToJson(cols, []);
  const parsed = JSON.parse(text);
  assert.deepEqual(parsed.columns.map((c) => Object.keys(c).slice(0, 3)), [["id", "name", "label"], ["id", "name", "type"]]);
  const r = parseColumnsJson(text);
  assert.equal(r.ok, true);
  assert.equal(r.columns[0].label, "Unit price");
  assert.equal("label" in r.columns[1], false);
  const bad = (columns) => parseColumnsJson(JSON.stringify({ columns }));
  assert.match(bad([{ name: "Unit price", type: "text" }]).error, /columns\[0\] \("Unit price"\): Column name "Unit price" is not valid: Lowercase letters/);
  assert.match(bad([{ name: "1st", type: "text" }]).error, /digit/);
  assert.match(bad([{ name: "a", type: "text" }, { name: "a", type: "text" }]).error, /already called/);
  assert.match(bad([{ name: "a", type: "text" }, { name: "A", type: "text" }]).error, /already called/, "capitals are lowered, then the clash shows");
  assert.equal(bad([{ name: "Unit_Price", type: "text" }]).columns[0].name, "unit_price", "pasted capitals are lowered (ticket 035)");
  assert.match(bad([{ name: "a", label: 3, type: "text" }]).error, /"label" must be text/);
  assert.match(bad([{ name: "a", label: "x".repeat(81), type: "text" }]).error, /too long/);
  assert.equal(bad([{ name: "a", label: "  ", type: "text" }]).columns[0].label, undefined);
});

test("templates, rules and record properties match names, labels and old names", () => {
  const columns = [{ id: "t", name: "name", label: "Name", type: "text" }, { id: "p", name: "unit_price", label: "Price (€)", type: "number" }, { id: "q", name: "qty_n", type: "number" }];
  const props = [{ name: "Name", type: "text", value: "Widget" }, { name: "price (€)", type: "number", value: 4 }, { name: "Qty (n)", type: "number", value: 2 }];
  assert.deepEqual(valuesFromProps(columns, props), { t: "Widget", p: 4, q: 2 });
  // a property named exactly like a column name wins over a label match
  assert.deepEqual(valuesFromProps(columns, [{ name: "unit_price", type: "number", value: 1 }, { name: "Price (€)", type: "number", value: 9 }]).p, 1);
  // archived row bodies show labels
  assert.deepEqual(propsFromRow(columns, { values: { t: "x", p: 1, q: 2 } }).map((p) => [p.name, p.label]), [["unit_price", "Price (€)"], ["qty_n", undefined]], "names are identifiers, labels shown");
  const m = rowPropMap(columns, { values: { t: "Row", p: 12, q: null } });
  assert.equal(ruleMatches({ when: { prop: "unit_price", op: "after", value: "10" } }, m), true);
  assert.equal(ruleMatches({ when: { prop: "Price (€)", op: "after", value: "10" } }, m), true);
  assert.equal(ruleMatches({ when: { prop: "Qty (n)", op: "empty", value: "" } }, m), true, "an old rule finds qty_n");
  assert.equal(findColumnLoose(columns, "Qty (n)").id, "q");
  assert.equal(findColumnLoose(columns, "Price (€)").id, "p");
  assert.equal(findColumnLoose(columns, "Price (€)", { labels: false }), null);
  assert.equal(findColumnLoose(columns, "qty"), null);
});

test("columnsFromHeaders and colLabel", () => {
  assert.deepEqual(columnsFromHeaders(["Name", "name", "Unit price", "", "x y"]), [{ name: "name", label: "Name" }, { name: "name_2", label: "name" }, { name: "unit_price", label: "Unit price" }, { name: "col_4" }, { name: "x_y", label: "x y" }]);
  assert.equal(colLabel({ name: "a", label: "A" }), "A");
  assert.equal(colLabel({ name: "a", label: "  " }), "a");
  assert.equal(colLabel({ name: "a" }), "a");
  assert.equal(colLabel(null), "");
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

test("MCP: old names read converted (name + label), writes by name or label, raw pages written back unconverted", async () => {
  const pages = oldPages();
  pages.find((p) => p.id === "items").columns[0].label = "Item";
  const perms = { version: 1, broad: { read: "yes", create: "yes", edit: "yes", delete: "yes" }, pages: {}, updatedAt: 1 };
  const store = memoryFolder(pages, oldRows(), perms);
  const call = async (name, args) => {
    const r = await callTool(store, name, args);
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const db = await call("read_page", { id: "items" });
  assert.deepEqual(db.columns.map((c) => [c.name, c.label]), [["name", "Item"], ["unit_price_2", "unit_price_2"], ["qty_n", "qty_n"], ["unit_price", "unit_price"], ["line_total", "line_total"], ["cafe", "cafe"]]);
  assert.deepEqual(Object.keys(db.rows[0].values), ["name", "unit_price_2", "qty_n", "unit_price", "line_total", "cafe"]);
  // write by name, by label (name first), and formulas recompute with the converted names
  await call("add_row", { databaseId: "items", values: { Item: "Fig", unit_price_2: 3, QTY_N: 2 } });
  const fig = store.state.rows.at(-1);
  assert.deepEqual([fig.values["i-name"], fig.values["i-price"], fig.values["i-qty"]], ["Fig", 3, 2]);
  assert.equal(fig.values["i-total"], 6 + LEN("[Unit price]"));
  const err = await callTool(store, "add_row", { databaseId: "items", values: { "Unit price": 1 } });
  assert.equal(err.isError, true);
  assert.match(err.content[0].text, /Columns: name \(Item\), unit_price_2/);
  // an update of a database page writes the stored record (the app converts and saves the names)
  await call("update_page", { id: "items", title: "Items 2" });
  const saved = store.state.pages.find((p) => p.id === "items");
  assert.equal(saved.title, "Items 2");
  assert.equal(saved.columns[1].name, "Unit price");
  await call("delete_page", { id: "orders" });
  assert.equal(store.state.pages.find((p) => p.id === "orders").columns[0].name, "Order name");
  // new databases: names checked, free text converted and kept as the label
  const made = await call("create_page", { title: "New", parentId: "repo", type: "database", columns: [{ name: "Unit price", type: "number" }, { name: "qty", label: "Quantity", type: "number" }, { name: "QTY" }] });
  const page = store.state.pages.find((p) => p.id === made.created.id);
  assert.deepEqual(page.columns.map((c) => [c.name, c.label ?? null]), [["unit_price", "Unit price"], ["qty", "Quantity"], ["qty_2", "QTY"]]);
  const def = await call("create_page", { title: "Default", parentId: "repo", type: "database" });
  assert.deepEqual(store.state.pages.find((p) => p.id === def.created.id).columns.map((c) => [c.name, c.label]), [["name", "Name"]]);
  const bad = await callTool(store, "create_page", { title: "Bad", parentId: "repo", type: "database", columns: [{ name: "a", label: "x".repeat(81) }] });
  assert.equal(bad.isError, true);
});

test("workspace.updateColumns: a renamed column is followed by LOOKUP strings elsewhere, templates and rules", async () => {
  const adapter = createMemoryAdapter();
  const ws = createWorkspace(adapter);
  const migrated = withColumnNames(oldPages());
  for (const p of migrated) await adapter.set("pages", p.id, p);
  for (const r of oldRows()) await adapter.set("rows", r.id, r);
  const items = await ws.getPage("items");
  const next = items.columns.map((c) => (c.id === "i-price" ? { ...c, name: "price", label: "Price" } : c));
  await ws.updateColumns(items, next);
  const orders = await adapter.get("pages", "orders");
  assert.equal(orders.columns[5].config.expr, 'SUM(LOOKUP([line_items], "price")) + SUM(LOOKUP([line_items], "unit_price")) + SUM(LOOKUP([line_items], "i-qty"))');
  assert.deepEqual((await adapter.get("pages", "tpl")).props.map((p) => p.name), ["price", "qty_n", "Note"]);
  assert.equal((await adapter.get("pages", "items")).autoCallouts[0].when.prop, "price");
  // a label change alone touches nothing else
  const before = JSON.stringify(await adapter.get("pages", "orders"));
  const items2 = await ws.getPage("items");
  await ws.updateColumns(items2, items2.columns.map((c) => (c.id === "i-price" ? { ...c, label: "Unit price (€)" } : c)));
  assert.equal(JSON.stringify(await adapter.get("pages", "orders")), before);
  assert.equal(computeAll(await ws.listPages(), oldRows()).o1["o-look"], 2 + 4.5 + 100 + 200 + 3 + 1);
});
