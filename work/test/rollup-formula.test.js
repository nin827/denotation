// FORMATNUMBER and rollups with an optional formula (#self): evaluation, errors, rename, validation, seeded fuzz.
import test from "node:test";
import assert from "node:assert/strict";
import { fuzz } from "./fixtures/fuzz.js";
import { evalExpression, check, previewFormula, applyFormulas, renameColumnRefs, isErrorValue, displayFormatOf, outerCall, formulaShown } from "../../source/app/js/formula.js";
import { applyRollups } from "../../source/app/js/relations.js";
import { validateColumn, typeLabel, describe, rollupText, rollupShown, rollupKind, ROLLUP_FNS } from "../../source/app/js/schema.js";
import { formatNumber } from "../../source/app/js/numberFormat.js";
import { clearTitles } from "../../source/app/js/relationIndex.js";

const ev = (s) => evalExpression(s).value;

test("FORMATNUMBER returns the number itself; arithmetic works on it", () => {
  assert.equal(ev("FORMATNUMBER(1234567.891)"), 1234567.891);
  assert.equal(ev("FORMATNUMBER(1234567.891, 2)"), 1234567.891);
  assert.equal(ev('FORMATNUMBER(1234567.891, 2, "$", "", ",") + 1'), 1234568.891);
  assert.equal(ev("formatnumber(2, 1) * 3"), 6);
  assert.equal(ev(`FORMATNUMBER(1234567, , , , "'")`), 1234567);
  assert.equal(ev('FORMATNUMBER(5, 10, "", "", "")'), 5);
  assert.equal(ev('FORMATNUMBER(-9876.5, "auto", "EUR ", "", ",")'), -9876.5);
});
test("FORMATNUMBER: bad input gives the usual errors", () => {
  assert.equal(ev('FORMATNUMBER("abc")'), "#VALUE!");
  assert.equal(ev('FORMATNUMBER("12")'), "#VALUE!");
  assert.equal(ev("FORMATNUMBER(TRUE)"), "#VALUE!");
  assert.equal(ev("FORMATNUMBER()"), "#VALUE!");
  assert.equal(ev("FORMATNUMBER(1/0)"), "#DIV/0!");
  assert.equal(ev("FORMATNUMBER(1, 11)"), "#NUM!");
  assert.equal(ev("FORMATNUMBER(1, -1)"), "#NUM!");
  assert.equal(ev("FORMATNUMBER(1, 1.5)"), "#NUM!");
  assert.equal(ev('FORMATNUMBER(1, "x")'), "#NUM!");
  assert.equal(ev('FORMATNUMBER(1, 0, "123456789")'), "#VALUE!");
  assert.equal(ev('FORMATNUMBER(1, 0, "", "123456789")'), "#VALUE!");
  assert.equal(ev('FORMATNUMBER(1, 0, "", "", ";")'), "#VALUE!");
  assert.equal(ev("FORMATNUMBER(1, 0, 5)"), "#VALUE!");
});
test("displayFormatOf: outermost FORMATNUMBER with constant arguments only", () => {
  assert.deepEqual(displayFormatOf('FORMATNUMBER(#self.Price * 2, 2, "$", "", ",")'), { decimals: 2, prefix: "$", suffix: "", thousands: "," });
  assert.deepEqual(displayFormatOf("FORMATNUMBER([A])"), { decimals: "auto", prefix: "", suffix: "", thousands: "none" });
  assert.deepEqual(displayFormatOf(`formatnumber([A], , "~", " kg", ".")`), { decimals: "auto", prefix: "~", suffix: " kg", thousands: "." });
  assert.deepEqual(displayFormatOf("(FORMATNUMBER([A], 1))"), { decimals: 1, prefix: "", suffix: "", thousands: "none" });
  assert.equal(displayFormatOf("FORMATNUMBER([A], [B])"), null); // not constant
  assert.equal(displayFormatOf('FORMATNUMBER([A], 2, [P])'), null);
  assert.equal(displayFormatOf("FORMATNUMBER([A], 2) + 1"), null); // not outermost
  assert.equal(displayFormatOf("ROUND(FORMATNUMBER([A], 2), 1)"), null);
  assert.equal(displayFormatOf("[A]"), null);
  assert.equal(displayFormatOf("FORMATNUMBER([A], 99)"), null); // invalid args
  assert.equal(displayFormatOf("FORMATNUMBER("), null);
  assert.equal(displayFormatOf(""), null);
  assert.equal(outerCall("FORMATNUMBER(1)"), "FORMATNUMBER");
  assert.equal(outerCall("1 + FORMATNUMBER(1)"), null);
  assert.equal(formulaShown('FORMATNUMBER([A], 2, "$", "", ",")', 1234567.891), "$1,234,567.89");
  assert.equal(formulaShown('FORMATNUMBER([A], 1, "", " kg", ".")', 1234.5), "1.234,5 kg");
  assert.equal(formulaShown("FORMATNUMBER([A], 0)", 0.5), formatNumber(0.5, { decimals: 0 }));
  assert.equal(formulaShown("FORMATNUMBER([A], 2) + 1", 3), "3");
  assert.equal(formulaShown('FORMATNUMBER([A], 2, "$")', "#VALUE!"), "#VALUE!");
  assert.equal(formulaShown('FORMATNUMBER([A], 2, "$")', null), "");
});

test("#self: tokenizer keeps working and #self is rejected outside rollups", () => {
  assert.equal(check("#self + 1").ok, false);
  assert.match(check("#self").error, /only valid in a rollup or formula column/);
  assert.match(check("#self.Price").error, /only valid in a rollup or formula column/);
  assert.match(evalExpression("1 + #self").detail, /rollup or formula column/);
  assert.match(evalExpression("#self.id").detail, /rollup or formula column/);
  assert.equal(check("#self + 1", { allowSelf: true }).ok, true);
  assert.equal(check("#SELF", { allowSelf: true }).ok, true);
  assert.equal(check("#selfish", { allowSelf: true }).ok, false);
  assert.equal(check("#REF!", { allowSelf: true }).ok, false);
  assert.equal(ev('"#self" & "#REF!"'), "#self#REF!");
  assert.equal(ev('IFERROR(1/0, "#DIV/0!")'), "#DIV/0!");
  const plain = [{ id: "f", name: "F", type: "formula", config: { expr: "#self" } }];
  const rows = [{ id: "r", values: {} }];
  applyFormulas(plain, rows);
  assert.equal(rows[0].values.f, "Untitled"); // a formula column: #self is the row
  assert.equal(previewFormula("#self * 2", plain, rows, 0, { self: 4 }).value, 8);
  assert.equal(validateColumn({ name: "f", type: "formula", config: { expr: "#self.id" } }), null);
});

// ---------- rollups ----------
const target = { id: "db-t", columns: [{ id: "t-n", name: "N", type: "number", config: {} }, { id: "t-s", name: "S", type: "text", config: {} }] };
const trows = [1500, 2500, null, 4000].map((n, i) => ({ id: `t${i}`, dbId: "db-t", values: { "t-n": n, "t-s": `s${i}` } }));
const relMap = () => new Map([["db-t", { db: target, rows: trows, byId: new Map(trows.map((r) => [r.id, r])) }]]);
const REL = { id: "rel", name: "Items", type: "relation", config: { target: "db-t" } };
const QTY = { id: "qty", name: "Qty", type: "number", config: {} };
const ro = (config, id = "ro") => ({ id, name: `Roll ${id}`, type: "rollup", config: { relation: "rel", target: "t-n", ...config } });
const run = (cols, values = { rel: ["t0", "t1", "t2", "t3"], qty: 3 }) => {
  const rows = [{ id: "o1", values: { ...values } }];
  applyRollups([REL, QTY, ...cols], rows, relMap(), { titles: (c, ids) => ids });
  return rows[0].values;
};

test("rollup formula: function then formula, formula only, #self as scalar and list", () => {
  assert.equal(run([ro({ fn: "sum", expr: "ROUND(#self / 1000, 1)" })]).ro, 8);
  assert.equal(run([ro({ expr: "MAX(#self) - MIN(#self)" })]).ro, 2500);
  assert.equal(run([ro({ expr: 'FORMATNUMBER(SUM(#self), 2, "$")' })]).ro, 8000);
  assert.equal(run([ro({ fn: "sum", expr: "#self * [Qty]" })]).ro, 24000);
  assert.equal(run([ro({ fn: "count", expr: "#self + 1" })]).ro, 5);
  assert.equal(run([ro({ expr: "COUNT(#self)" })]).ro, 3);
  assert.equal(run([ro({ fn: "show", expr: "INDEX(#self, 2)" })]).ro, 2500);
  assert.deepEqual(run([ro({ fn: "show" })]).ro, [1500, 2500, 4000]);
  assert.equal(run([ro({ fn: "sum" })]).ro, 8000);
});
test("rollup formula: no related rows, errors, broken configs", () => {
  assert.equal(run([ro({ expr: "COUNT(#self)" })], { rel: [], qty: 1 }).ro, 0);
  assert.equal(run([ro({ fn: "sum", expr: "1 / (#self - 8000)" })]).ro, "#DIV/0!");
  assert.equal(run([ro({ expr: "[Nope]" })]).ro, "#NAME?");
  assert.equal(run([ro({ expr: "1 +" })]).ro, "#ERROR!");
  assert.equal(run([ro({ expr: "FORMATNUMBER(#self)" })]).ro, "#VALUE!"); // a list is not a number
  assert.equal(run([ro({ fn: "nope", expr: "1" })]).ro, "#REF!");
  assert.equal(run([ro({})]).ro, "#REF!");
  assert.equal(run([ro({ fn: "", expr: "  " })]).ro, "#REF!");
  assert.equal(run([ro({ fn: "sum", target: "gone", expr: "1" })]).ro, "#REF!");
  assert.equal(run([ro({ fn: "sum", expr: "#self", relation: "gone" })]).ro, "#REF!");
});
test("rollup formula: cached in row.values, only changed rows reported", () => {
  const rows = [{ id: "o", values: { rel: ["t0"], qty: 1 } }];
  const cols = [REL, QTY, ro({ fn: "sum", expr: "#self + 1" })];
  assert.equal(applyRollups(cols, rows, relMap(), { titles: (c, i) => i }).length, 1);
  assert.equal(rows[0].values.ro, 1501);
  assert.equal(applyRollups(cols, rows, relMap(), { titles: (c, i) => i }).length, 0);
});

test("rename: [Name] refs inside rollup formulas are rewritten, strings are not", () => {
  assert.equal(renameColumnRefs('#self * [Qty] & "[Qty]"', "Qty", "Amount"), '#self * [Amount] & "[Qty]"');
  assert.equal(renameColumnRefs("#self + [qty]", "Qty", "Q2"), "#self + [Q2]");
});

test("validation: function or formula required, formula checked", () => {
  const col = (config) => ({ name: "r", type: "rollup", config: { relation: "rel", target: "t-n", ...config } });
  assert.equal(validateColumn(col({ fn: "sum" })), null);
  assert.equal(validateColumn(col({ expr: "SUM(#self)" })), null);
  assert.equal(validateColumn(col({ fn: null, expr: "SUM(#self)" })), null);
  assert.equal(validateColumn(col({ fn: "sum", expr: "#self / 2" })), null);
  assert.equal(validateColumn(col({})), "Choose a function or write a formula");
  assert.equal(validateColumn(col({ fn: "", expr: " " })), "Choose a function or write a formula");
  assert.equal(validateColumn(col({ fn: "bogus" })), "Choose what to calculate");
  assert.match(validateColumn(col({ expr: "1 +" })), /^Formula: /);
  assert.match(validateColumn(col({ expr: 5 })), /must be text/);
  assert.match(validateColumn(col({ expr: "1".repeat(2001) })), /too long/);
  assert.equal(typeLabel(col({ fn: "sum", expr: "1" })), "rollup: sum + formula");
  assert.equal(typeLabel(col({ expr: "1" })), "rollup: formula");
  assert.match(describe(col({ expr: "SUM(#self)" })), /formula SUM\(#self\)/);
  assert.equal(rollupText(col({ fn: "percentChecked", expr: "#self" }), 50), "50");
  assert.match(validateColumn(col({ expr: "#self.Qty" })), /use \[Column\]/);
});

test("fuzz: random rollup configs never throw and never leak NaN", async () => {
  const EXPRS = ["#self", "SUM(#self)", "#self / 0", "#self * [Qty]", "ROUND(#self, 1)", "FORMATNUMBER(#self, 2, \"$\", \"\", \",\")", "MAX(#self) - MIN(#self)", "COUNT(#self)", "#self &", "[Missing] + #self", "LEN(#self)", "IF(#self > 3, #self, 0)", "AVERAGE(#self)", "ALL([Qty])", "#self ^ 1000", "SQRT(#self)", "LN(#self)", "\"#self\"", "#", "#SELF + #Self"];
  const FNS = [...ROLLUP_FNS.map((f) => f.id), null, "", "bogus", undefined];
  await fuzz("rollup-expr", 1500, (r) => {
    clearTitles();
    const cfg = { relation: r.pick(["rel", "rel", "gone"]), target: r.pick(["t-n", "t-n", "t-s", "zz"]), fn: r.pick(FNS), expr: r.pick([...EXPRS, undefined, "", "  "]) };
    const ids = r.some(["t0", "t1", "t2", "t3", "dead"], r.int(0, 6));
    const rows = [{ id: "o", values: { rel: ids, qty: r.pick([3, null, "x", 0]) } }, { id: "p", values: {} }, { id: "q" }];
    const out = applyRollups([REL, QTY, ro(cfg)], rows, relMap(), { titles: (c, i) => i });
    assert.ok(Array.isArray(out));
    for (const row of rows) {
      const v = row.values?.ro;
      const bad = (x) => typeof x === "number" && !Number.isFinite(x);
      assert.ok(!bad(v) && !(Array.isArray(v) && v.some(bad)), `non-finite ${v} for ${JSON.stringify(cfg)}`);
      if (typeof v === "string" && /^#[A-Z\/0-9]+[!?]$/.test(v)) assert.ok(isErrorValue(v), v);
    }
  });
});

test("rollup: FORMATNUMBER on top is numeric and displays formatted; export text stays raw", () => {
  const c = ro({ fn: "sum", expr: 'FORMATNUMBER(#self, 2, "$", "", ",")' });
  assert.equal(rollupKind(c), "number");
  assert.equal(rollupKind(ro({ fn: "sum", expr: "#self + 1" })), "any");
  assert.equal(rollupKind(ro({ fn: "sum", expr: "FORMATNUMBER(#self) + 1" })), "any");
  assert.equal(run([c]).ro, 8000);
  assert.equal(rollupShown(c, 8000), "$8,000.00");
  assert.equal(rollupText(c, 8000), "8000");
  assert.equal(rollupShown(ro({ fn: "sum", expr: "FORMATNUMBER(#self, [Qty])" }), 8000), "8000"); // non-constant: plain
});

// ---------- #self in formula columns ----------
const FC = (expr, id = "f") => ({ id, name: `F ${id}`, type: "formula", config: { expr } });
const FCOLS = [
  { id: "n", name: "Name", type: "text", config: {} },
  { id: "p", name: "Price", type: "number", config: {} },
  { id: "u", name: "Unit price", type: "number", config: {} },
  { id: "t", name: "Tags", type: "multiSelect", config: { options: ["a"] } }
];
const frun = (exprs, values = { n: "Widget", p: 5, u: 7 }, cols = FCOLS, opts) => {
  const rows = [{ id: "row1", values: { ...values } }];
  applyFormulas([...cols, ...exprs.map((e, i) => FC(e, `f${i}`))], rows, opts);
  return exprs.map((_, i) => rows[0].values[`f${i}`]);
};
test("#self.Col reads this row like [Col]; #self.[Col name], case rules, id, title, bare #self", () => {
  assert.deepEqual(frun(["#self.Price", "#self.price * 2", "#self.[Unit price] + #self.Price", "#self.[unit PRICE]", "#self.Price = [Price]"]), [5, 10, 12, 7, true]);
  assert.deepEqual(frun(["#self.id", "#self.ID", "#self.title", "#self", "#SELF & \"!\"", "UPPER(#self.Name)"]), ["row1", "row1", "Widget", "Widget", "Widget!", "WIDGET"]);
  assert.deepEqual(frun(["#self.Nope", "#self.[No such]", "#self.5"]), ["#NAME?", "#NAME?", "#ERROR!"]);
  assert.deepEqual(frun(['FORMATNUMBER(#self.Price * 2, 2, "$", "", ",") + 1']), [11]);
  assert.deepEqual(frun(["#self.Price", "#self"], { n: "", p: 1 }), [1, "Untitled"]);
  // the row title comes from the caller (relations.rowTitle: primary key) when given
  assert.deepEqual(frun(["#self", "#self.title"], { n: "Widget" }, FCOLS, { title: (r) => `T-${r.id}` }), ["T-row1", "T-row1"]);
  assert.equal(check("#self.Price + #self.[A b]").ok, false); // no row context: default check
  assert.equal(check("#self.Price + #self.[A b]", { allowRow: true }).ok, true);
  assert.equal(check("#self.", { allowRow: true }).ok, false);
  assert.equal(check("#self.[x", { allowRow: true }).ok, false);
});
test("#self.title / #self.id: a real column of that name wins; bare #self stays the title", () => {
  const cols = [{ id: "a", name: "title", type: "text", config: {} }, { id: "b", name: "Id", type: "text", config: {} }, { id: "c", name: "Real", type: "text", config: {} }];
  assert.deepEqual(frun(["#self.title", "#self.id", "#self"], { a: "col-title", b: "col-id", c: "Real one" }, cols, { title: () => "pk-title" }), ["col-title", "col-id", "pk-title"]);
});
test("#self.Col in rollup formulas is an error with a clear message; plain #self is unchanged", () => {
  assert.match(check("#self.Qty * 2", { allowSelf: true }).error, /use \[Column\]/);
  assert.equal(run([ro({ expr: "#self.Qty" })]).ro, "#ERROR!");
  assert.match(validateColumn({ name: "r", type: "rollup", config: { relation: "rel", target: "t-n", expr: "#self.Qty" } }), /^Formula: .*use \[Column\]/);
  assert.equal(run([ro({ fn: "sum", expr: "#self * [Qty]" })]).ro, 24000);
});
test("rename rewrites #self.Old and #self.[Old]; strings and other columns stay", () => {
  assert.equal(renameColumnRefs("#self.Price + #self.[Price] + [Price]", "Price", "Cost"), "#self.Cost + #self.[Cost] + [Cost]");
  assert.equal(renameColumnRefs("#self.price * 2", "Price", "Unit cost"), "#self.[Unit cost] * 2");
  assert.equal(renameColumnRefs("#self.[Unit price] & #self.Priced", "Unit price", "UP"), "#self.[UP] & #self.Priced");
  assert.equal(renameColumnRefs('"#self.Price" & #self.id & #self', "Price", "X"), '"#self.Price" & #self.id & #self');
  assert.equal(renameColumnRefs("#self.Pricex", "Price", "X"), "#self.Pricex");
});
test("fuzz: random #self.* formulas never throw or leak NaN", async () => {
  const PARTS = ["#self", "#self.Price", "#self.[Unit price]", "#self.id", "#self.title", "#self.Zip", "[Price]", "1", "\"x\"", "#self.[", "#self.", "FORMATNUMBER(#self.Price, 2)", "FORMATNUMBER(#self.Name)"];
  const OPS = [" + ", " & ", " * ", " / ", ", ", " = "];
  await fuzz("self-col", 1500, (r) => {
    const e = r.pick(["", "UPPER(", "ROUND(", "LEN(", "IF(1, "]);
    const src = `${e}${r.pick(PARTS)}${r.pick(OPS)}${r.pick(PARTS)}${e ? ")" : ""}`;
    const out = frun([src], { n: r.pick(["", "A", null]), p: r.pick([0, 5, null, "x"]), u: 2 });
    for (const v of out) assert.ok(!(typeof v === "number" && !Number.isFinite(v)), src);
    const d = displayFormatOf(src);
    assert.ok(d === null || typeof d === "object");
  });
});
