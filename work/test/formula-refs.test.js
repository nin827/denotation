// Ticket 033: #column / #row references, element-wise arrays, FILTER / UNIQUE / RANK / INDEX / MATCH / SORT / JOIN, #column
// cycles, database names and primary keys, reference rewriting on renames, dependency detection, seeded fuzz and a
// linear-time guard for a 10k-row SUM(#column.x) column.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzz, record } from "./fixtures/fuzz.js";
import {
  applyFormulas, evalExpression, previewFormula, check, formulaCycles, formulaDbRefs, formulaRefs,
  renameColumnRefs, renameDbColumnRefs, renameDatabaseRefs, isErrorValue
} from "../../source/app/js/formula.js";
import {
  toDbName, isDbName, newDbName, dbNameProblem, planDbNames, dbNamesPending, migrateDbNames, withDbNames, findDbByRef,
  primaryKeyColumns, primaryKeyIds, primaryKeyProblem, cleanPrimaryKey, splitKey, joinKey
} from "../../source/app/js/dbNames.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { formulaReferencedDbIds, loadFormulaEnv, refreshRelated } from "../../source/app/js/formulaRefresh.js";

const C = (id, name, type = "text", config = {}) => ({ id, name, type, config });
const F = (id, name, expr) => C(id, name, "formula", { expr });
const R = (dbId, i, values) => ({ id: `${dbId}-r${i}`, dbId, values });

const SALES = {
  id: "d-sales", type: "database", name: "sales", title: "Sales 2025", createdAt: 1,
  columns: [C("fruit", "fruit"), C("price", "price", "number"), C("qty", "qty", "number"), C("status", "status")]
};
const SALES_ROWS = [
  R("d-sales", 1, { fruit: "Apple", price: 2, qty: 10, status: "Done" }),
  R("d-sales", 2, { fruit: "Pear", price: 3, qty: 5, status: "Open" }),
  R("d-sales", 3, { fruit: "Fig", price: 7, qty: 1, status: "Done" })
];
const ENV = [{ db: SALES, rows: SALES_ROWS }];
const ev = (src, databases = ENV) => evalExpression(src, { databases });
const val = (src, databases = ENV) => ev(src, databases).value;

// ---------- parsing ----------
test("#column / #row tokens: segments, brackets, errors", () => {
  assert.equal(check("SUM(#column.sales.price)").ok, true);
  assert.equal(check("#column.[Sales 2025].price").ok, true);
  assert.equal(check("#row.sales.[a|b].price").ok, true);
  assert.equal(check("#COLUMN.price").ok, true); // case-insensitive
  for (const bad of ["#column", "#column.", "#row", "#row.[x", "#columns.a", "#rowx.a", "#column.-a"]) assert.equal(check(bad).ok, false, bad);
  // #self still parses as before
  assert.equal(check("#self", { allowRow: true }).ok, true);
  assert.equal(check("#self.a", { allowRow: true }).ok, true);
});

// ---------- #column ----------
test("#column.<db>.<col> and [Title]: stored row order, values by type", () => {
  assert.equal(val("SUM(#column.sales.price)"), 12);
  assert.equal(val("SUM(#column.[Sales 2025].price)"), 12);
  assert.equal(val("SUM(#column.[sales].price)"), 12); // a bracket also falls back to the name
  assert.equal(val("JOIN(#column.sales.fruit)"), "Apple, Pear, Fig");
  assert.equal(val("INDEX(#column.sales.fruit, 3)"), "Fig");
  assert.equal(val("COUNT(#column.SALES.Price)"), 3); // names ignore case
  assert.equal(ev("#column.nope.price").error, "#REF!");
  assert.equal(ev("#column.sales.nope").error, "#NAME?");
  assert.equal(ev("#column.price").error, "#REF!"); // no database of its own here
});
test("#column without a database part reads this database", () => {
  const cols = [C("n", "n", "number"), F("t", "total", "SUM(#column.n)")];
  const rows = [R("d", 1, { n: 1 }), R("d", 2, { n: 2 }), R("d", 3, { n: 4 })];
  applyFormulas(cols, rows);
  assert.deepEqual(rows.map((r) => r.values.t), [7, 7, 7]);
  // qualified with its own name, or its own bracketed title
  const db = { id: "d", name: "mine", title: "My Table", columns: cols };
  const c2 = [C("n", "n", "number"), F("t", "total", "SUM(#column.mine.n) + SUM(#column.[My Table].n)")];
  applyFormulas(c2, rows, { db: { ...db, columns: c2 } });
  assert.deepEqual(rows.map((r) => r.values.t), [14, 14, 14]);
});
test("an ambiguous database title is an error that names the count; the name still works", () => {
  const a = { ...SALES, id: "a", name: "sales_a", title: "Same" };
  const b = { ...SALES, id: "b", name: "sales_b", title: "Same" };
  const env = [{ db: a, rows: SALES_ROWS }, { db: b, rows: SALES_ROWS }];
  const r = ev("SUM(#column.[Same].price)", env);
  assert.equal(r.error, "#REF!");
  assert.match(r.detail, /2 databases are titled/);
  assert.equal(val("SUM(#column.sales_b.price)", env), 12);
});

// ---------- #row ----------
const FRUIT = {
  id: "d-f", type: "database", name: "fruit_prices", title: "Fruit prices", createdAt: 2,
  columns: [C("n", "name"), C("c", "color"), C("p", "price", "number")]
};
const FRUIT_ROWS = [
  R("d-f", 1, { n: "Apple", c: "red", p: 4 }),
  R("d-f", 2, { n: "Apple", c: "green", p: 5 }),
  R("d-f", 3, { n: "Pear", c: "green", p: 6 })
];
test("#row: by row id and by primary key (default = first text column), dictionary and cell", () => {
  const env = [{ db: FRUIT, rows: FRUIT_ROWS }];
  assert.equal(val("#row.fruit_prices.[d-f-r3].price", env), 6);
  assert.equal(val("#row.fruit_prices.Pear.price", env), 6);
  assert.equal(val("#row.fruit_prices.pear.price", env), 6); // loose match ignoring case
  assert.equal(val("#row.[Fruit prices].[Pear].color", env), "green");
  assert.equal(val("#row.fruit_prices.Pear.title", env), "Pear");
  assert.equal(val("#row.fruit_prices.Pear.id", env), "d-f-r3");
  assert.equal(val('#row.fruit_prices.Pear.price * 2 + #row.fruit_prices.[d-f-r1].price', env), 16);
  assert.deepEqual(JSON.parse(val("#row.fruit_prices.Pear", env)), { id: "d-f-r3", title: "Pear", name: "Pear", color: "green", price: 6 });
  // missing row, several rows
  const miss = ev("#row.fruit_prices.Kiwi.price", env);
  assert.equal(miss.error, "#N/A");
  assert.match(miss.detail, /Row not found/);
  const dup = ev("#row.fruit_prices.Apple.price", env);
  assert.equal(dup.ok, false);
  assert.match(dup.detail, /matches 2 rows/);
  assert.equal(val("IFNA(#row.fruit_prices.Kiwi.price, 0)", env), 0);
  assert.equal(val("IFERROR(#row.fruit_prices.Apple.price, -1)", env), -1);
  assert.equal(ev("#row.fruit_prices.Pear.nope", env).error, "#NAME?");
  assert.equal(ev("#row.nodb.Pear", env).error, "#REF!");
});
test("#row with a composite primary key [a|b]; escaping", () => {
  const db = { ...FRUIT, primaryKey: ["n", "c"] };
  const env = [{ db, rows: FRUIT_ROWS }];
  assert.equal(val("#row.fruit_prices.[Apple|green].price", env), 5);
  assert.equal(val("#row.fruit_prices.[apple|RED].price", env), 4);
  assert.equal(val("#row.fruit_prices.[Pear|green].price", env), 6);
  assert.equal(ev("#row.fruit_prices.[Pear|red].price", env).error, "#N/A");
  assert.equal(ev("#row.fruit_prices.[Pear].price", env).error, "#REF!"); // the key has 2 parts
  assert.equal(val("#row.fruit_prices.[d-f-r2].price", env), 5); // an id always works
  // a key part containing "|": written \|
  const rows = [R("d-f", 1, { n: "a|b", c: "x", p: 1 }), R("d-f", 2, { n: "a", c: "b|x", p: 2 })];
  const e2 = [{ db, rows }];
  assert.equal(val("#row.fruit_prices.[a\\|b|x].price", e2), 1);
  assert.equal(val("#row.fruit_prices.[a|b\\|x].price", e2), 2);
  assert.deepEqual(splitKey("a\\|b|c\\\\"), ["a|b", "c\\"]);
  assert.equal(joinKey(["a|b", "c\\"]), "a\\|b|c\\\\");
  // a single-column key may contain "|" unescaped
  const single = [{ db: FRUIT, rows: [R("d-f", 1, { n: "x|y", c: "", p: 9 })] }];
  assert.equal(val("#row.fruit_prices.[x|y].price", single), 9);
});
test("#row: primaryKey as a single column id (older data) and the id wins over a key", () => {
  const db = { ...FRUIT, primaryKey: "c" };
  const env = [{ db, rows: FRUIT_ROWS }];
  assert.equal(val("#row.fruit_prices.red.price", env), 4);
  assert.equal(ev("#row.fruit_prices.green.price", env).ok, false); // 2 rows
  const tricky = [{ db: FRUIT, rows: [R("d-f", 1, { n: "d-f-r2", c: "", p: 1 }), R("d-f", 2, { n: "other", c: "", p: 2 })] }];
  assert.equal(val("#row.fruit_prices.[d-f-r2].price", tricky), 2);
});
test("#row.<row> is a row of this database (dictionary); #row.<db>.<row>[.<col>] names the database", () => {
  const cols = [C("t", "name"), C("v", "value", "number"), F("o", "other", "#row.mine.[b].value + #row.[Mine].b.value"), F("p", "pairs", "#row.[b]")];
  const db = { id: "d", name: "mine", title: "Mine", columns: cols };
  const rows = [R("d", 1, { t: "a", v: 1 }), R("d", 2, { t: "b", v: 20 })];
  applyFormulas(cols, rows, { db });
  assert.deepEqual(rows.map((r) => r.values.o), [40, 40]);
  assert.match(rows[0].values.p, /"value":20/); // a dictionary, as text
  assert.match(previewFormula("#row.b", cols, rows, 0, { db }).value, /"value":20/);
  assert.equal(evalExpression("#row.a", { databases: [{ db, rows }] }).error, "#REF!"); // inline: needs a database name
  // no 2-part "row.col of this database": #row.<db>.<row> is always database + row
  assert.equal(previewFormula("#row.b.value", cols, rows, 0, { db }).value, "#REF!");
});
test("rows of other databases come from `databases`; this database from its own live rows", () => {
  const cols = [C("n", "name"), C("q", "qty", "number"),
    F("pr", "price", 'VALUE("sales", [name], "price")'), F("tot", "total", "[qty] * [price]"), F("all", "grand", "SUM(#column.total)")];
  const sales = { ...SALES, columns: [C("n", "n"), C("price", "price", "number")] };
  const srows = [R("d-sales", 1, { n: "Apple", price: 2 }), R("d-sales", 2, { n: "Pear", price: 3 })];
  const rows = [R("d", 1, { n: "Apple", q: 10 }), R("d", 2, { n: "Pear", q: 2 })];
  applyFormulas(cols, rows, { db: { id: "d", name: "orders", title: "Orders", columns: cols }, databases: [{ db: sales, rows: srows }] });
  assert.deepEqual(rows.map((r) => r.values.pr), [2, 3]);
  assert.deepEqual(rows.map((r) => r.values.tot), [20, 6]);
  assert.deepEqual(rows.map((r) => r.values.all), [26, 26]); // #column of a formula column computed first
});

// ---------- arrays ----------
test("element-wise operators, comparisons, IF and unary minus", () => {
  assert.equal(val("SUM(#column.sales.price * #column.sales.qty)"), 20 + 15 + 7);
  assert.equal(val("SUM(#column.sales.price * 2)"), 24);
  assert.equal(val("SUM(1 + #column.sales.price)"), 15);
  assert.equal(val("SUM(-#column.sales.price)"), -12);
  assert.equal(val('COUNTIF(#column.sales.status = "Done", TRUE)'), 2);
  assert.equal(val('SUM(IF(#column.sales.status = "Done", #column.sales.price, 0))'), 9);
  assert.equal(val('JOIN(#column.sales.fruit & "!")'), "Apple!, Pear!, Fig!");
  assert.equal(val("SUM(#column.sales.price ^ 2)"), 4 + 9 + 49);
  // mismatched sizes
  const odd = [{ db: SALES, rows: SALES_ROWS }, { db: { ...SALES, id: "o", name: "other", title: "Other" }, rows: SALES_ROWS.slice(0, 2) }];
  assert.equal(ev("SUM(#column.sales.price + #column.other.price)", odd).error, "#VALUE!");
  // an element error is the result of SUM, but IFERROR per element works
  const z = [{ db: { ...SALES, id: "z", name: "z" }, rows: [R("z", 1, { price: 1, qty: 0 }), R("z", 2, { price: 2, qty: 1 })] }];
  assert.equal(ev("SUM(#column.z.price / #column.z.qty)", z).error, "#DIV/0!");
  assert.equal(val("SUM(IF(#column.z.qty = 0, 0, #column.z.price / #column.z.qty))", z), 2);
});
test("FILTER / UNIQUE / RANK / INDEX / MATCH / SORT / JOIN", () => {
  assert.equal(val('JOIN(FILTER(#column.sales.fruit, #column.sales.status = "Done"))'), "Apple, Fig");
  assert.equal(val('FILTER(#column.sales.fruit, #column.sales.price > 100, "none")'), "none");
  assert.equal(val("COUNT(FILTER(#column.sales.price, #column.sales.price > 100))"), 0);
  assert.equal(ev("FILTER(#column.sales.fruit, FILTER(#column.sales.price, #column.sales.price > 2))").error, "#VALUE!");
  assert.equal(val('JOIN(UNIQUE(#column.sales.status))'), "Done, Open");
  assert.equal(val("JOIN(UNIQUE(FILTER(#column.sales.fruit, #column.sales.price > 0)), \"/\")"), "Apple/Pear/Fig");
  assert.equal(val("RANK(3, #column.sales.price)"), 2);
  assert.equal(val("RANK(3, #column.sales.price, 1)"), 2);
  assert.equal(val("RANK(7, #column.sales.price)"), 1);
  assert.equal(val("RANK(2, #column.sales.price, 1)"), 1);
  assert.equal(ev("RANK(4, #column.sales.price)").error, "#N/A");
  assert.equal(val("RANK(2, 2 + 0 * #column.sales.price)"), 1);
  assert.equal(val("INDEX(#column.sales.price, 2)"), 3);
  assert.equal(ev("INDEX(#column.sales.price, 4)").error, "#REF!");
  assert.equal(val('MATCH("pear", #column.sales.fruit)'), 2);
  assert.equal(ev('MATCH("kiwi", #column.sales.fruit)').error, "#N/A");
  assert.equal(val("MATCH(5, SORT(#column.sales.price), 1)"), 2);
  assert.equal(val("MATCH(5, SORT(#column.sales.price, -1), -1)"), 1);
  assert.equal(val("MATCH(3, SORT(#column.sales.price, -1), -1)"), 2);
  assert.equal(ev("MATCH(1, SORT(#column.sales.price), 1)").error, "#N/A");
  assert.equal(val("JOIN(SORT(#column.sales.fruit))"), "Apple, Fig, Pear");
  assert.equal(val("JOIN(SORT(#column.sales.fruit, -1))"), "Pear, Fig, Apple");
  assert.equal(val('JOIN(SORT(#column.sales.fruit, "desc"))'), "Pear, Fig, Apple");
  assert.equal(val("JOIN(SORT(#column.sales.fruit, 1, #column.sales.price))"), "Apple, Pear, Fig");
  assert.equal(val("JOIN(SORT(#column.sales.fruit, -1, #column.sales.qty))"), "Apple, Pear, Fig");
  // INDEX(MATCH): the classic lookup
  assert.equal(val('INDEX(#column.sales.price, MATCH("Fig", #column.sales.fruit))'), 7);
  // functions that already took ranges
  assert.equal(val("AVERAGE(#column.sales.price)"), 4);
  assert.equal(val("MIN(#column.sales.price)") + val("MAX(#column.sales.price)"), 9);
  assert.equal(val("COUNT(#column.sales.price)"), 3);
  assert.equal(val("MEDIAN(#column.sales.price)"), 3);
  assert.equal(val('SUMIF(#column.sales.status, "Done", #column.sales.price)'), 9);
  assert.equal(val("SORT(#column.sales.price) = SORT(#column.sales.price)"), "TRUE, TRUE, TRUE");
});
test("a column array is shared (frozen): functions never change it", () => {
  const cols = [C("n", "n", "number"), F("a", "a", "JOIN(SORT(#column.n, -1))"), F("b", "b", "JOIN(UNIQUE(#column.n))"), F("c", "c", "JOIN(#column.n)")];
  const rows = [R("d", 1, { n: 3 }), R("d", 2, { n: 1 }), R("d", 3, { n: 3 })];
  applyFormulas(cols, rows);
  assert.deepEqual(rows[0].values, { n: 3, a: "3, 3, 1", b: "3, 1", c: "3, 1, 3" });
});
test("#column inside lists: relation-like array cells stay arrays", () => {
  const cols = [C("t", "tags", "multiSelect", { options: ["a", "b"] }), F("f", "f", "COUNT(#column.tags)")];
  const rows = [R("d", 1, { t: ["a"] }), R("d", 2, { t: [] })];
  applyFormulas(cols, rows);
  assert.equal(rows[0].values.f, 0); // arrays of lists are not numbers
});

// ---------- cycles ----------
test("a formula column cannot use #column of itself or of a column that depends on it", () => {
  const cols = [C("n", "n", "number"),
    F("a", "a", "SUM(#column.a)"),
    F("b", "b", "SUM(#column.c)"), F("c", "c", "[b] + 1"),
    F("d", "d", "SUM(#column.n)"), F("e", "e", "SUM(#column.d) + [d]")];
  const rows = [R("x", 1, { n: 1 }), R("x", 2, { n: 2 })];
  const cyc = formulaCycles(cols);
  assert.deepEqual([...cyc.keys()].sort(), ["a", "b"]);
  assert.match(cyc.get("a"), /its own formula/);
  assert.match(cyc.get("b"), /depends on this column/);
  applyFormulas(cols, rows);
  assert.equal(rows[0].values.a, "#ERROR!");
  assert.equal(rows[0].values.b, "#ERROR!");
  assert.equal(rows[0].values.c, "#ERROR!"); // reads b
  assert.equal(rows[0].values.d, 3);
  assert.equal(rows[0].values.e, 9); // #column of another formula column: fine, computed first
  // the editor's preview names the problem
  const p = previewFormula("SUM(#column.c)", cols, rows, 0, { colId: "b" });
  assert.equal(p.ok, false);
  assert.match(p.error, /Circular/);
  assert.equal(previewFormula("SUM(#column.n)", cols, rows, 0, { colId: "d" }).value, 3);
  // qualified with its own name
  const db = { id: "x", name: "mine", title: "Mine", columns: cols };
  assert.equal(formulaCycles([F("q", "q", "SUM(#column.mine.q)")], { db }).has("q"), true);
  assert.equal(formulaCycles([F("q", "q", "SUM(#column.other.q)")], { db }).has("q"), false);
});

// ---------- names, keys ----------
test("database names: derived from the title, unique, migration is deterministic and idempotent", () => {
  assert.equal(toDbName("Sales 2025"), "sales_2025");
  assert.equal(toDbName("2025 sales"), "d_2025_sales");
  assert.equal(toDbName("Café Prix"), "cafe_prix");
  assert.equal(toDbName("日本語"), "database");
  assert.equal(toDbName("a".repeat(100)).length, 64);
  const pages = [
    { id: "b", type: "database", title: "Sales", createdAt: 2 },
    { id: "a", type: "database", title: "Sales", createdAt: 1 },
    { id: "c", type: "database", title: "Other", name: "keep_me", createdAt: 3 },
    { id: "d", type: "database", title: "Linked", sourceId: "a" },
    { id: "r", type: "repo", title: "Sales" },
    { id: "e", type: "database", title: "X", name: "Keep_Me", createdAt: 4 }
  ];
  assert.equal(dbNamesPending(pages), true);
  const plan = planDbNames(pages);
  assert.equal(plan.get("a"), "sales");
  assert.equal(plan.get("b"), "sales_2");
  assert.equal(plan.get("e"), "keep_me_2"); // repeats an older name ignoring case: lowercased, deduped
  assert.equal(plan.has("c") || plan.has("d") || plan.has("r"), false);
  const migrated = withDbNames(pages);
  assert.equal(dbNamesPending(migrated), false);
  assert.deepEqual(migrateDbNames(migrated), []);
  assert.deepEqual(withDbNames(pages).map((p) => p.name), migrated.map((p) => p.name));
  assert.equal(isDbName("sales_2"), true);
  assert.equal(isDbName("2x"), false);
  assert.equal(newDbName("Sales", migrated), "sales_3");
  assert.match(dbNameProblem("a b", migrated), /not a valid name/i);
  assert.match(dbNameProblem("SALES", migrated, "b"), /already named/);
  assert.match(dbNameProblem("SALES", migrated, "a"), /capital letters/); // names are lowercase
  assert.equal(dbNameProblem("sales", migrated, "a"), null);
});
test("findDbByRef: bare = name, bracket = title then name", () => {
  const pages = [{ id: "a", type: "database", name: "sales", title: "Sales 2025" }, { id: "b", type: "database", name: "x", title: "Sales" }];
  assert.equal(findDbByRef(pages, "SALES").db.id, "a");
  assert.equal(findDbByRef(pages, "Sales 2025").error, "not found");
  assert.equal(findDbByRef(pages, "Sales 2025", { bracket: true }).db.id, "a");
  assert.equal(findDbByRef(pages, "sales", { bracket: true }).db.id, "b"); // title first
  assert.equal(findDbByRef(pages, "x", { bracket: true }).db.id, "b");
  assert.equal(findDbByRef(pages, "", {}).error, "not found");
});
test("primary key helpers", () => {
  const db = { columns: [C("a", "a"), C("b", "b", "number"), C("r", "r", "relation", { target: "x" })] };
  assert.deepEqual(primaryKeyColumns(db).map((c) => c.id), ["a"]);
  assert.deepEqual(primaryKeyColumns({ ...db, primaryKey: ["b", "a"] }).map((c) => c.id), ["b", "a"]);
  assert.deepEqual(primaryKeyColumns({ ...db, primaryKey: "b" }).map((c) => c.id), ["b"]);
  assert.deepEqual(primaryKeyIds({ ...db, primaryKey: ["r", "gone", "a", "a"] }), ["a"]);
  assert.deepEqual(primaryKeyColumns({ columns: [C("n", "n", "number")] }), []);
  assert.equal(primaryKeyProblem(db, ["a", "b"]), null);
  assert.match(primaryKeyProblem(db, ["a", "a"]), /twice/);
  assert.match(primaryKeyProblem(db, ["zz"]), /does not exist/);
  assert.match(primaryKeyProblem(db, ["r"]), /relation/);
  assert.equal(cleanPrimaryKey([]), undefined);
  assert.equal(cleanPrimaryKey(["a"]), "a");
  assert.deepEqual(cleanPrimaryKey(["a", "b"]), ["a", "b"]);
});

// ---------- following renames ----------
test("renameColumnRefs follows #column / #row refs of its own database", () => {
  const own = { name: "mine", title: "Mine" };
  assert.equal(renameColumnRefs('SUM(#column.n) + [n] + #self.n + "#column.n"', "N", "qty"), 'SUM(#column.qty) + [qty] + #self.qty + "#column.n"');
  assert.equal(renameColumnRefs("#column.mine.n + #column.[Mine].n + #row.mine.r.n + #column.other.n", "n", "qty", own), "#column.mine.qty + #column.[Mine].qty + #row.mine.r.qty + #column.other.n");
  assert.equal(renameColumnRefs("#column.mine.n", "n", "qty"), "#column.mine.n"); // without the database page, qualified refs are not assumed to be ours
  assert.equal(renameColumnRefs("#column.[a b]", "a b", "ab"), "#column.[ab]");
  assert.equal(renameColumnRefs("#row.[x y].q", "q", "r"), "#row.[x y].q"); // 2 segments: db.row, no column part
  assert.equal(renameColumnRefs("#row.n.[a|b]", "n", "m"), "#row.n.[a|b]");
});
test("renameDbColumnRefs follows another database's column; renameDatabaseRefs its name", () => {
  const sales = { name: "sales", title: "Sales 2025" };
  assert.equal(renameDbColumnRefs("SUM(#column.sales.price) + #row.sales.x.price + #column.price + #column.other.price", sales, "price", "cost"), "SUM(#column.sales.cost) + #row.sales.x.cost + #column.price + #column.other.price");
  assert.equal(renameDbColumnRefs("SUM(#column.[Sales 2025].price)", sales, "PRICE", "cost"), "SUM(#column.[Sales 2025].cost)");
  assert.equal(renameDatabaseRefs('SUM(#column.sales.price) + #row.SALES.x.y + "#column.sales.a" + #column.[Sales 2025].price', "sales", "shop"), 'SUM(#column.shop.price) + #row.shop.x.y + "#column.sales.a" + #column.[Sales 2025].price');
  assert.equal(renameDatabaseRefs("#column.price", "price", "x"), "#column.price"); // one segment is a column, not a database
});
test("formulaDbRefs / formulaRefs.dbRefs list the databases a formula names", () => {
  assert.deepEqual(formulaDbRefs("SUM(#column.sales.price) + #row.[My db].x.y + #column.q + #row.a + #row.sales.z"), [{ v: "sales", br: false }, { v: "My db", br: true }]);
  assert.deepEqual(formulaDbRefs("("), []);
  assert.deepEqual(formulaRefs("#column.sales.price").dbRefs, [{ v: "sales", br: false }]);
});

// ---------- dependency refresh ----------
test("refreshRelated recomputes databases whose formulas read the changed database", async () => {
  const pages = [
    { ...SALES, id: "d-sales" },
    { id: "d-rep", type: "database", name: "report", title: "Report", columns: [C("t", "t"), F("tot", "tot", "SUM(#column.sales.price)"), F("one", "one", '#row.[Sales 2025].Fig.price')] },
    { id: "d-no", type: "database", name: "plain", title: "Plain", columns: [C("t", "t"), F("x", "x", "1 + 1")] },
    { id: "d-self", type: "database", name: "selfie", title: "Selfie", columns: [C("n", "n", "number"), F("s", "s", "SUM(#column.selfie.n)")] }
  ];
  assert.deepEqual([...formulaReferencedDbIds(pages, pages[1])], ["d-sales"]);
  assert.deepEqual([...formulaReferencedDbIds(pages, pages[3])], []);
  const store = new Map([
    ["d-sales", SALES_ROWS.map((r) => ({ ...r, values: { ...r.values } }))],
    ["d-rep", [R("d-rep", 1, { t: "a" }), R("d-rep", 2, { t: "b" })]],
    ["d-no", [R("d-no", 1, { t: "a" })]],
    ["d-self", [R("d-self", 1, { n: 5 })]]
  ]);
  const saved = [];
  const ws = {
    listRows: async (id) => (store.get(id) ?? []).map((r) => ({ ...r, values: { ...r.values } })),
    saveRows: async (rows) => { for (const r of rows) { saved.push(r.id); const l = store.get(r.dbId); l[l.findIndex((x) => x.id === r.id)] = r; } },
    getPage: async (id) => pages.find((p) => p.id === id)
  };
  const env = await loadFormulaEnv(ws, pages, pages[1]);
  assert.equal(env.length, 1);
  assert.equal(env[0].db.id, "d-sales");
  const n = await refreshRelated(ws, pages, "d-sales", { schedule: (fn) => fn() });
  assert.equal(n, 2);
  assert.deepEqual(store.get("d-rep").map((r) => [r.values.tot, r.values.one]), [[12, 7], [12, 7]]);
  assert.deepEqual(saved.sort(), ["d-rep-r1", "d-rep-r2"]);
  // the sales rows change: the report follows
  store.get("d-sales")[2].values.price = 70;
  await refreshRelated(ws, pages, "d-sales", { schedule: (fn) => fn() });
  assert.deepEqual(store.get("d-rep").map((r) => [r.values.tot, r.values.one]), [[75, 70], [75, 70]]);
  // a database that does not read it is left alone
  assert.equal(store.get("d-no")[0].values.x, undefined);
});

// ---------- performance ----------
test("SUM(#column.x) over 10k rows is linear: arrays and aggregates are built once per recompute", () => {
  const time = (n) => {
    const cols = [C("x", "x", "number"), C("k", "k"), F("s", "s", "SUM(#column.x)"), F("sh", "sh", "[x] / SUM(#column.x)"),
      F("rk", "rk", "RANK([x], #column.x)"), F("m", "m", "INDEX(#column.x, MATCH([k], #column.k))")];
    const rows = Array.from({ length: n }, (_, i) => R("d", i, { x: (i * 7919) % 1000 + 1, k: `k${i}` }));
    const t0 = performance.now();
    applyFormulas(cols, rows);
    const ms = performance.now() - t0;
    assert.equal(rows[0].values.s, rows.reduce((a, r) => a + r.values.x, 0));
    assert.equal(rows[5].values.m, rows[5].values.x);
    return ms;
  };
  time(500); // warm up
  const a = time(2500);
  const b = time(10000);
  record("10k rows, 5 #column formula columns (SUM, share, RANK, INDEX/MATCH)", b, `2.5k: ${a.toFixed(0)} ms`);
  assert.ok(b < 1500, `10k rows took ${b.toFixed(0)} ms`);
  assert.ok(b < Math.max(a, 8) * 10, `4x the rows took ${(b / a).toFixed(1)}x the time (2.5k: ${a.toFixed(0)} ms, 10k: ${b.toFixed(0)} ms)`);
});

// ---------- seeded fuzz ----------
const FN = ["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "JOIN", "UNIQUE", "SORT", "FILTER", "RANK", "INDEX", "MATCH", "MEDIAN", "IF", "IFERROR", "UNIQUE_COUNT", "LARGE", "ABS"];
const REFS = [
  "#column.n", "#column.t", "#column.f", "#column.g", "#column.sales.price", "#column.sales.fruit", "#column.[Sales 2025].qty", "#column.nope.x", "#column.zz",
  "#row.sales.Apple.price", "#row.sales.[Pear]", "#row.sales.[x|y].price", "#row.[Sales 2025].[d-sales-r1].fruit", "#row.sales.Kiwi", "#row.n", "#row.[a|b]",
  "#row.sales.Fig.title", "#row.sales.Fig.nope", "#column.mine.n", "#row.mine.[r-1].n", "[n]", "[t]", "#self.n"
];
function fexpr(r, depth = 0) {
  if (depth > 3 || r.chance(0.3)) return r.chance(0.7) ? r.pick(REFS) : r.pick(["1", "2.5", '"Done"', '"x"', "TRUE", "0", '""']);
  return r.pick([
    () => `${fexpr(r, depth + 1)} ${r.pick(["+", "-", "*", "/", "^", "&", "=", "<>", "<", ">", "<=", ">="])} ${fexpr(r, depth + 1)}`,
    () => `-${fexpr(r, depth + 1)}`,
    () => `(${fexpr(r, depth + 1)})`,
    () => `${r.pick(FN)}(${Array.from({ length: r.int(1, 3) }, () => fexpr(r, depth + 1)).join(", ")})`,
    () => `IF(${fexpr(r, depth + 1)}, ${fexpr(r, depth + 1)}, ${fexpr(r, depth + 1)})`
  ])();
}
const okValue = (v) => v === null || ["number", "string", "boolean"].includes(typeof v);

test("fuzz: random #column / #row expressions never throw and return plain values", async () => {
  let worst = 0;
  let worstSrc = "";
  const n = await fuzz("formula-refs-inline", 5000, (r) => {
    const src = fexpr(r);
    const t0 = performance.now();
    const res = ev(src);
    const ms = performance.now() - t0;
    if (ms > worst) [worst, worstSrc] = [ms, src];
    assert.equal(typeof res.ok, "boolean", src);
    assert.ok(okValue(res.value), `non-plain value from ${src}`);
    if (!res.ok) assert.ok(isErrorValue(res.error), res.error);
    formulaDbRefs(src);
    assert.equal(typeof renameColumnRefs(src, "n", "m", { name: "mine" }), "string");
    assert.equal(typeof renameDatabaseRefs(src, "sales", "shop"), "string");
    assert.equal(typeof renameDbColumnRefs(src, SALES, "price", "cost"), "string");
  });
  record(`#column/#row inline: worst of ${n}`, worst, worstSrc.slice(0, 60));
  assert.ok(worst < 250, `${worst.toFixed(0)} ms: ${worstSrc}`);
});
test("fuzz: garbage built from the new tokens never throws; rewriting keeps what it does not touch", async () => {
  await fuzz("formula-refs-garbage", 5000, (r) => {
    const src = Array.from({ length: r.int(0, 16) }, () => r.pick(["#column", "#row", "#Column", ".", "[", "]", "[a", "a]", "|", "\\", "sales", "price", "(", ")", ",", "\"", " ", "#", "#self", "1", "+", "[a|b]", "[x y]", "..", r.nasty(1)])).join("");
    const res = evalExpression(src, { databases: ENV });
    assert.equal(typeof res.ok, "boolean");
    assert.equal(typeof check(src).ok, "boolean");
    const out = renameDatabaseRefs(src, "sales", "shop");
    assert.equal(typeof out, "string");
    // a rewrite that finds nothing to rename returns the text as it was
    if (!/sales/i.test(src)) assert.equal(out, src);
    formulaDbRefs(src);
    splitKey(src);
  });
});
test("fuzz: applyFormulas over random databases with #column / #row columns (cycles, missing rows) never throws", async () => {
  await fuzz("formula-refs-apply", 300, (r) => {
    const fcols = Array.from({ length: r.int(1, 4) }, (_, i) => F(["f", "g", "h", "i"][i], ["f", "g", "h", "i"][i], r.chance(0.2) ? `SUM(#column.${r.pick(["f", "g", "h", "i", "n"])})` : fexpr(r)));
    const cols = [C("n", "n", "number"), C("t", "t"), ...fcols];
    const rows = Array.from({ length: r.int(0, 25) }, (_, i) => R("x", i, { n: r.pick([r.int(-5, 5), "3", null, "q"]), t: r.pick(["a", "Done", "", null]) }));
    const srows = Array.from({ length: r.int(0, 12) }, (_, i) => R("d-sales", i, { fruit: r.pick(["Apple", "Pear", "Fig", "Fig"]), price: r.int(0, 9), qty: r.int(0, 9), status: r.pick(["Done", "Open"]) }));
    const db = { id: "x", name: "mine", title: "Mine", columns: cols };
    applyFormulas(cols, rows, { db, databases: r.chance(0.8) ? [{ db: SALES, rows: srows }] : [] });
    for (const row of rows) for (const f of fcols) assert.ok(okValue(row.values[f.id]) || row.values[f.id] === undefined, `${f.config.expr} -> ${typeof row.values[f.id]}`);
    if (rows.length) previewFormula(r.pick(fcols).config.expr, cols, rows, r.int(0, rows.length - 1), { db, databases: ENV, colId: "f" });
    formulaCycles(cols, { db });
  });
});

// ---------- review regressions ----------
test("compat: formulas without #column / FILTER behave as before on list cells and ALL()", () => {
  const cols = [C("n", "Name"), C("t", "Tags", "multiSelect"), C("x", "x", "number"), F("f", "F", "")];
  const mk = () => [R("d", 1, { n: "a", t: [], x: 1 }), R("d", 2, { n: "b", t: ["p", "q"], x: 0 }), R("d", 3, { n: "c", t: ["p"], x: 2 })];
  const run = (e) => {
    const c = cols.map((x) => ({ ...x, config: { ...x.config } }));
    c[3].config.expr = e;
    const rows = mk();
    applyFormulas(c, rows);
    return rows.map((r) => r.values.f ?? null);
  };
  // the results of the engine before arrays were added
  assert.deepEqual(run('[Tags] & "!"'), ["!", "p, q!", "p!"]);
  assert.deepEqual(run('IF([Tags] = "", "none", "some")'), ["some", "some", "some"]);
  assert.deepEqual(run("IF([Tags], 1, 2)"), ["#VALUE!", "#VALUE!", "#VALUE!"]);
  assert.deepEqual(run('[Tags] = "p"'), [false, false, false]);
  assert.deepEqual(run("SUM(ALL([x]) / [x])"), [1, "#DIV/0!", 0.5]);
  assert.deepEqual(run("INDEX(ALL([Tags]), 2)"), ["q", "q", "q"]);
  assert.deepEqual(run("INDEX(ALL([x]), 1.5)"), [null, null, null]);
  assert.deepEqual(run("ALL([x]) * 2"), [2, 2, 2]);
  assert.deepEqual(run("SUM(1/ALL([x]))"), [1, 1, 1]);
  assert.deepEqual(run("-[Tags]"), [0, "#VALUE!", "#VALUE!"]);
  // strict error propagation is for #column arrays only
  const e = [C("x", "x", "number"), F("e", "E", "1/[x]"), F("s", "S", 'SUM(ALL([E])) & "|" & AVERAGE(ALL([E])) & "|" & MAX(ALL([E]))'), F("c", "C", "SUM(#column.E)")];
  const rows = [R("d", 1, { x: 1 }), R("d", 2, { x: 0 }), R("d", 3, { x: 2 })];
  applyFormulas(e, rows);
  assert.equal(rows[0].values.s, "1.5|0.75|1");
  assert.equal(rows[0].values.c, "#DIV/0!");
});
test("a one-item spilled array behaves like a longer one (IF, operators)", () => {
  const one = [{ db: { ...SALES, id: "o", name: "one" }, rows: SALES_ROWS.slice(0, 1) }];
  assert.equal(val('IF(#column.one.price > 1, "big", "small")', one), "big");
  assert.equal(val("SUM(#column.one.price * 3)", one), 6);
  const two = [{ db: { ...SALES, id: "o", name: "one" }, rows: SALES_ROWS.slice(0, 2) }];
  assert.equal(val('JOIN(IF(#column.one.price > 2, "big", "small"))', two), "small, big");
});
test("a primary key that is a formula column: the row index follows its computed values; #row reads order columns", () => {
  const cols = [C("n", "Name"), C("x", "x", "number"), F("b", "B", "#row.fruit.APPLE.x"), F("k", "K", "UPPER([Name])")];
  const db = { id: "d1", name: "fruit", title: "Fruit", columns: cols, primaryKey: "k" };
  const rows = [R("d1", 1, { n: "apple", x: 7 }), R("d1", 2, { n: "pear", x: 2 })];
  applyFormulas(cols, rows, { db });
  assert.deepEqual(rows.map((r) => r.values.b), [7, 7]);
  rows[0].values.n = "pear2";
  applyFormulas(cols, rows, { db });
  assert.equal(rows[0].values.b, "#N/A");
});
test("#row cycles are detected like #column cycles", () => {
  const cols = [C("n", "Name"), F("a", "A", "#row.fruit.apple.B"), F("b", "B", "#row.fruit.apple.A")];
  const db = { id: "d1", name: "fruit", title: "Fruit", columns: cols };
  const cyc = formulaCycles(cols, { db });
  assert.deepEqual([...cyc.keys()].sort(), ["a", "b"]);
  const rows = [R("d1", 1, { n: "apple" })];
  applyFormulas(cols, rows, { db });
  assert.deepEqual([rows[0].values.a, rows[0].values.b], ["#ERROR!", "#ERROR!"]);
});
test("#row.<db>.<row>.title is the row title the caller gives (relations.rowTitle), else the first key column", () => {
  const other = { id: "d2", name: "sales", title: "Sales", columns: [C("t", "label"), C("s", "sku", "number")], primaryKey: "s" };
  const orows = [R("d2", 1, { t: "Banana", s: 42 })];
  const read = (title) => evalExpression("#row.sales.42.title", { databases: [{ db: other, rows: orows, ...(title ? { title } : {}) }] }).value;
  assert.equal(read(null), "42");
  assert.equal(read((r) => r.values.t), "Banana");
});
test("rename helpers follow VALUE(\"db\", key, \"col\") strings and bracketed database names", () => {
  const sales = { name: "sales", title: "Sales 2025" };
  assert.equal(renameDbColumnRefs('VALUE("sales", [k], "price") + value("Sales 2025","a","Price") + VALUE("other","a","price")', sales, "price", "cost"), 'VALUE("sales", [k], "cost") + value("Sales 2025","a","cost") + VALUE("other","a","price")');
  assert.equal(renameDatabaseRefs('VALUE("sales","r","x") + #row.[sales].q.z + #column.[Sales 2025].p + "VALUE(\"sales\",1,\"x\")"', "sales", "shop", "Sales 2025"), 'VALUE("shop","r","x") + #row.[shop].q.z + #column.[Sales 2025].p + "VALUE(\"sales\",1,\"x\")"');
  // a title equal to the old name is a title reference, left alone
  assert.equal(renameDatabaseRefs("#row.[sales].q", "sales", "shop", "Sales stuff"), "#row.[shop].q");
  assert.equal(renameDatabaseRefs("#row.[sales].q", "sales", "shop", "sales"), "#row.[sales].q");
});
test("row-dependent grouped lookups over #column stay fast; hopeless ones end in an error, not a freeze", () => {
  const n = 20000;
  const cols = [C("g", "g"), C("x", "x", "number"), F("a", "a", "SUMIF(#column.g, [g], #column.x)"), F("b", "b", "SUM(FILTER(#column.x, #column.g = [g]))"), F("c", "c", "COUNTIF(#column.g, [g]) + AVERAGEIF(#column.g, [g], #column.x)")];
  const rows = Array.from({ length: n }, (_, i) => R("d", i, { g: `k${i % 100}`, x: i }));
  const t0 = performance.now();
  applyFormulas(cols, rows);
  const ms = performance.now() - t0;
  assert.equal(rows[5].values.a, rows[5].values.b);
  assert.equal(rows[5].values.c, 200 + rows[5].values.a / 200);
  assert.ok(ms < 2000, `${ms.toFixed(0)} ms`);
  const slow = [C("x", "x", "number"), F("f", "f", "SUM(IF(#column.x > [x], 1, 0))")];
  const big = Array.from({ length: 30000 }, (_, i) => R("d", i, { x: i }));
  const t1 = performance.now();
  applyFormulas(slow, big);
  assert.ok(performance.now() - t1 < 8000);
  assert.equal(big[29999].values.f, "#VALUE!"); // over the work budget: an error, not a freeze
  assert.equal(big[0].values.f > 0 || big[0].values.f === "#VALUE!", true);
});
test("text results are capped", () => {
  assert.equal(evalExpression('JOIN(FILTER(REPT("a", 1000), TRUE), REPT("b", 1000))').ok, true);
  const big = [{ db: { ...SALES, id: "b", name: "big" }, rows: Array.from({ length: 3000 }, (_, i) => R("b", i, { fruit: "x".repeat(500), price: i })) }];
  assert.equal(ev('JOIN(#column.big.fruit, ",")', big).error, "#VALUE!");
  assert.equal(evalExpression('REPT("a", 1000) & REPT("b", 1000)').ok, true);
});

test("workspace: databases get names on the first list; renameDatabase and a column rename rewrite other databases' formulas; setPrimaryKey", async () => {
  const adapter = createMemoryAdapter();
  const T = 1_700_000_000_000;
  const sales = { id: "s", type: "database", title: "Sales 2025", parentId: null, createdAt: T, updatedAt: T, columns: [C("f", "fruit"), C("p", "price", "number")] };
  const rep = { id: "r", type: "database", title: "Report", parentId: null, createdAt: T + 1, updatedAt: T + 1, columns: [C("t", "name"), F("x", "tot", 'SUM(#column.sales_2025.price) + VALUE("sales_2025", "a", "price") + #row.sales_2025.a.price')] };
  await adapter.set("pages", "s", sales);
  await adapter.set("pages", "r", rep);
  const ws = createWorkspace(adapter);
  const list = await ws.listPages();
  assert.deepEqual(list.map((p) => p.name), ["sales_2025", "report"]);
  const made = await ws.createPage({ type: "database", title: "Sales 2025" });
  assert.equal(made.name, "sales_2025_2");
  const cur = await ws.getPage("s");
  await ws.updateColumns(cur, cur.columns.map((c) => (c.id === "p" ? { ...c, name: "cost" } : c)));
  assert.equal((await ws.getPage("r")).columns[1].config.expr, 'SUM(#column.sales_2025.cost) + VALUE("sales_2025", "a", "cost") + #row.sales_2025.a.cost');
  await ws.renameDatabase("s", { label: "Shop", name: "shop" });
  assert.equal((await ws.getPage("r")).columns[1].config.expr, 'SUM(#column.shop.cost) + VALUE("shop", "a", "cost") + #row.shop.a.cost');
  await assert.rejects(ws.renameDatabase("s", { name: "REPORT" }), /already named/);
  await assert.rejects(ws.renameDatabase("s", { name: "a b" }), /not a valid name/i);
  await ws.setPrimaryKey("s", ["f", "p"]);
  assert.deepEqual((await ws.getPage("s")).primaryKey, ["f", "p"]);
  await ws.setPrimaryKey("s", ["p"]);
  assert.equal((await ws.getPage("s")).primaryKey, "p");
  await ws.setPrimaryKey("s", []);
  assert.equal("primaryKey" in (await ws.getPage("s")), false);
  await assert.rejects(ws.setPrimaryKey("s", ["zz"]), /does not exist/);
});
