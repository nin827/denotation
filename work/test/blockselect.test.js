import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG, filterCatalog, parseArgs, labelFor } from "../../source/app/js/blocks/catalog.js";
import { find, move, newBlock, unwrapColumns } from "../../source/app/js/blocks/model.js";

test("catalog: one Columns entry, typed counts still work", () => {
  assert.equal(CATALOG.filter((e) => e.sized === "columns").length, 1);
  assert.ok(!CATALOG.some((e) => /^columns[234]$/.test(e.id)));
  const e = filterCatalog("columns 3")[0];
  assert.equal(e.id, "columns");
  const args = parseArgs("columns 3");
  assert.equal(labelFor(e, args), "3 columns");
  assert.equal(e.make(args).children.length, 3);
  assert.equal(e.make({}).children.length, 2);
  assert.equal(filterCatalog("columns")[0].id, "columns");
});

test("moving several blocks one after another keeps their order", () => {
  const mk = (id) => ({ ...newBlock("p"), id });
  const blocks = ["a", "b", "c", "d", "e"].map(mk);
  // move b and d after e, the way the editor does for a multi-drag
  let at = "e";
  for (const id of ["b", "d"]) {
    assert.ok(move(blocks, id, at, "after"));
    at = id;
  }
  assert.deepEqual(blocks.map((b) => b.id), ["a", "c", "e", "b", "d"]);
  for (const id of ["e", "b"]) assert.ok(move(blocks, id, "a", "before"));
  assert.deepEqual(blocks.map((b) => b.id), ["e", "b", "a", "c", "d"]);
});

test("unwrapColumns keeps the blocks in reading order", () => {
  const cols = newBlock("columns", { count: 2 });
  cols.children[0].children = [{ ...newBlock("p"), id: "x", text: "x" }];
  cols.children[1].children = [{ ...newBlock("p"), id: "y", text: "y" }];
  const blocks = [cols];
  assert.ok(unwrapColumns(blocks, cols.id));
  assert.deepEqual(blocks.map((b) => b.text), ["x", "y"]);
  assert.equal(find(blocks, "y").index, 1);
});
