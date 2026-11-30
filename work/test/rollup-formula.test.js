// FORMATNUMBER and rollups with an optional formula (#self): evaluation, errors, rename, validation, seeded fuzz.
import test from "node:test";
import assert from "node:assert/strict";
import { fuzz } from "./fixtures/fuzz.js";
import { evalExpression, check, previewFormula, applyFormulas, renameColumnRefs, isErrorValue } from "../../source/app/js/formula.js";
import { applyRollups } from "../../source/app/js/relations.js";
import { validateColumn, typeLabel, describe, rollupText, ROLLUP_FNS } from "../../source/app/js/schema.js";
import { formatNumber } from "../../source/app/js/numberFormat.js";
import { clearTitles } from "../../source/app/js/relationIndex.js";

const ev = (s) => evalExpression(s).value;

test("FORMATNUMBER: decimals, affixes, thousands and the Number column formatter", () => {
  assert.equal(ev("FORMATNUMBER(1234567.891)"), "1234567.891");
  assert.equal(ev("FORMATNUMBER(1234567.891, 2)"), "1234567.89");
  assert.equal(ev('FORMATNUMBER(1234567.891, 2, "$", "", ",")'), "$1,234,567.89");
  assert.equal(ev('FORMATNUMBER(1234.5, 1, "", " kg", ".")'), "1.234,5 kg");
  assert.equal(ev('FORMATNUMBER(1234567, 0, "", "", " ")'), "1 234 567");
  assert.equal(ev(`FORMATNUMBER(1234567, , , , "'")`), "1'234'567");
  assert.equal(ev('FORMATNUMBER(-9876.5, "auto", "EUR ", "", ",")'), "-EUR 9,876.5");
  assert.equal(ev("FORMATNUMBER(0.5, 0)"), formatNumber(0.5, { decimals: 0 }));
  assert.equal(ev('FORMATNUMBER(5, 10, "", "", "")'), "5.0000000000");
  assert.equal(ev("formatnumber(2, 1)"), "2.0");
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

test("#self: tokenizer keeps working and #self is rejected outside rollups", () => {
  assert.equal(check("#self + 1").ok, false);
  assert.match(check("#self").error, /only valid in a rollup formula/);
  assert.match(evalExpression("1 + #self").detail, /rollup formula/);
  assert.equal(check("#self + 1", { allowSelf: true }).ok, true);
  assert.equal(check("#SELF", { allowSelf: true }).ok, true);
  assert.equal(check("#selfish", { allowSelf: true }).ok, false);
  assert.equal(check("#REF!", { allowSelf: true }).ok, false);
  assert.equal(ev('"#self" & "#REF!"'), "#self#REF!");
  assert.equal(ev('IFERROR(1/0, "#DIV/0!")'), "#DIV/0!");
  const plain = [{ id: "f", name: "F", type: "formula", config: { expr: "#self" } }];
  const rows = [{ id: "r", values: {} }];
  applyFormulas(plain, rows);
  assert.equal(rows[0].values.f, "#ERROR!");
  assert.equal(previewFormula("#self", plain, rows).ok, false);
  assert.equal(previewFormula("#self * 2", plain, rows, 0, { self: 4 }).value, 8);
  assert.match(validateColumn({ name: "F", type: "formula", config: { expr: "#self" } }), /only valid in a rollup formula/);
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
  assert.equal(run([ro({ expr: 'FORMATNUMBER(SUM(#self), 2, "$")' })]).ro, "$8000.00");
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
  const col = (config) => ({ name: "R", type: "rollup", config: { relation: "rel", target: "t-n", ...config } });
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
