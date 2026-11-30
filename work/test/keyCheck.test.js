import test from "node:test";
import assert from "node:assert/strict";
import { keyProblems, canBeKey, isKeyColumn, keyProblemLabel } from "../../source/app/js/keyCheck.js";
import { validateColumn } from "../../source/app/js/schema.js";
import { parseColumnsJson, columnsToJson } from "../../source/app/js/columns.js";

const text = { id: "c1", name: "code", type: "text", key: true, config: {} };
const num = { id: "c2", name: "n", type: "number", key: true, config: {} };
const mk = (col, vals) => vals.map((v, i) => ({ id: `r${i}`, values: { [col.id]: v } }));

test("text: blank and duplicate rows are flagged, unique ones are not", () => {
  const m = keyProblems(mk(text, ["a", "b", "a", "", null, undefined, "  ", "c"]), text);
  assert.equal(m.size, 6);
  assert.equal(m.get("r0"), "duplicate");
  assert.equal(m.get("r2"), "duplicate");
  for (const id of ["r3", "r4", "r5", "r6"]) assert.equal(m.get(id), "blank");
  assert.equal(m.has("r1"), false);
  assert.equal(m.has("r7"), false);
});

test("text: trimmed, ignoring case by default", () => {
  const m = keyProblems(mk(text, ["a", " a ", "A", "b"]), text);
  assert.equal(m.get("r0"), "duplicate");
  assert.equal(m.get("r1"), "duplicate");
  assert.equal(m.get("r2"), "duplicate");
  assert.equal(m.has("r3"), false);
});

test("text: keyCase sensitive keeps case apart (still trimmed)", () => {
  const sens = { ...text, keyCase: "sensitive" };
  const m = keyProblems(mk(sens, ["a", " a ", "A"]), sens);
  assert.equal(m.get("r0"), "duplicate");
  assert.equal(m.get("r1"), "duplicate");
  assert.equal(m.has("r2"), false);
});

test("number: numeric comparison, blank when empty", () => {
  const m = keyProblems(mk(num, [1, "1", 1.0, 2, null, "", 0, -0, NaN]), num);
  assert.equal(m.get("r0"), "duplicate");
  assert.equal(m.get("r1"), "duplicate");
  assert.equal(m.get("r2"), "duplicate");
  assert.equal(m.has("r3"), false);
  assert.equal(m.get("r4"), "blank");
  assert.equal(m.get("r5"), "blank");
  assert.equal(m.get("r6"), "duplicate");
  assert.equal(m.get("r7"), "duplicate");
  assert.equal(m.get("r8"), "blank");
});

test("a column that is not a key, or not text/number, has no problems", () => {
  assert.equal(keyProblems(mk(text, ["a", "a"]), { ...text, key: false }).size, 0);
  assert.equal(keyProblems(mk(text, ["a", "a"]), { ...text, type: "checkbox" }).size, 0);
  assert.equal(keyProblems(null, text).size, 0);
  assert.equal(canBeKey({ type: "date" }), false);
  assert.equal(isKeyColumn(text), true);
  assert.equal(keyProblemLabel("blank"), "Blank key");
  assert.equal(keyProblemLabel("duplicate"), "Duplicate key");
});

test("fuzz: matches a brute-force check", () => {
  let seed = 12345;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let t = 0; t < 300; t++) {
    const isNum = rnd(2) === 0;
    const sens = !isNum && rnd(2) === 0;
    const col = isNum ? num : sens ? { ...text, keyCase: "sensitive" } : text;
    const pool = isNum ? [1, 2, 3, "2", null, "", 0] : ["a", "b", " a", "A", "", "  ", null, "b "];
    const vals = Array.from({ length: rnd(12) }, () => pool[rnd(pool.length)]);
    const rows = mk(col, vals);
    const norm = (v) => (v == null ? null : isNum ? (String(v).trim() === "" ? null : Number(v)) : (sens ? String(v).trim() : String(v).trim().toLowerCase()) || null);
    const expect = new Map();
    rows.forEach((r, i) => {
      const k = norm(vals[i]);
      if (k === null) expect.set(r.id, "blank");
      else if (rows.some((o, j) => j !== i && norm(vals[j]) === k)) expect.set(r.id, "duplicate");
    });
    assert.deepEqual([...keyProblems(rows, col)].sort(), [...expect].sort(), JSON.stringify(vals));
  }
});

test("schema and columns JSON keep key only on text/number columns", () => {
  assert.equal(validateColumn({ id: "a", name: "a", type: "text", key: true, config: {} }), null);
  assert.ok(validateColumn({ id: "a", name: "a", type: "date", key: true, config: {} }));
  assert.ok(validateColumn({ id: "a", name: "a", type: "text", key: "yes", config: {} }));
  const json = columnsToJson([{ ...text }, { id: "d", name: "d", type: "date", key: true, config: {} }], []);
  const out = JSON.parse(json).columns;
  assert.equal(out[0].key, true);
  assert.equal(out[1].key, undefined);
  const back = parseColumnsJson(json);
  assert.equal(back.ok, true);
  assert.equal(back.columns[0].key, true);
  assert.equal(parseColumnsJson(JSON.stringify({ columns: [{ name: "d", type: "date", key: true }] })).ok, false);
});
