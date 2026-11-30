// Sub-items: tree order, folding, loops, parent column setup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nestRows, wouldLoop, enableSubItems, disableSubItems, subItemsColumn } from "../../source/app/js/subItems.js";

const C = "par";
const row = (id, parent = null) => ({ id, values: { [C]: parent ? [parent] : [] } });
const shape = (list) => list.map((x) => `${"-".repeat(x.depth)}${x.row.id}${x.kids ? `(${x.kids})` : ""}`);

test("rows come in tree order, sub-items under their parent in list order", () => {
  const rows = [row("b1", "a"), row("a"), row("c"), row("b2", "a"), row("x", "b1")];
  assert.deepEqual(shape(nestRows(rows, C)), ["a(2)", "-b1(1)", "--x", "-b2", "c"]);
});

test("a folded row hides everything under it", () => {
  const rows = [row("a"), row("b", "a"), row("c", "b"), row("d")];
  assert.deepEqual(shape(nestRows(rows, C, new Set(["a"]))), ["a(1)", "d"]);
});

test("a sub-item whose parent is not shown starts at the top", () => {
  assert.deepEqual(shape(nestRows([row("b", "gone"), row("c")], C)), ["b", "c"]);
});

test("loops are broken and every row shows exactly once", () => {
  const rows = [row("a", "b"), row("b", "a"), row("c", "c")];
  const out = nestRows(rows, C);
  assert.deepEqual(out.map((x) => x.row.id).sort(), ["a", "b", "c"]);
  assert.equal(out.length, 3);
});

test("seeded fuzz: every row exactly once, depth never jumps by more than one", () => {
  let s = 7;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let n = 0; n < 200; n++) {
    const ids = Array.from({ length: 1 + Math.floor(rnd() * 12) }, (_, i) => `r${i}`);
    const rows = ids.map((id) => row(id, rnd() < 0.7 ? ids[Math.floor(rnd() * ids.length)] : null));
    const out = nestRows(rows, C);
    assert.deepEqual(out.map((x) => x.row.id).sort(), [...ids].sort());
    out.forEach((x, i) => assert.ok(i === 0 ? x.depth === 0 : x.depth <= out[i - 1].depth + 1));
  }
});

test("wouldLoop refuses self and ancestors", () => {
  const rows = [row("a"), row("b", "a"), row("c", "b")];
  assert.equal(wouldLoop(rows, C, "a", "a"), true);
  assert.equal(wouldLoop(rows, C, "a", "c"), true);
  assert.equal(wouldLoop(rows, C, "c", "a"), false);
  assert.equal(wouldLoop(rows, C, "b", null), false);
});

test("enableSubItems adds a Parent item relation once and reuses it", () => {
  const db = { id: "db", columns: [{ id: "t", name: "title", type: "text", config: {} }] };
  const { col, added } = enableSubItems(db);
  assert.ok(added);
  assert.equal(col.name, "parent_item");
  assert.deepEqual(col.config, { target: "db", limit: 1 });
  assert.equal(subItemsColumn(db), col);
  disableSubItems(db);
  assert.equal(subItemsColumn(db), null);
  assert.equal(db.columns.length, 2, "the column stays");
  assert.equal(enableSubItems(db).added, false);
});
