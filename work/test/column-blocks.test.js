// Columns block: count limits, back to plain blocks, and dropping a block at another block's side.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newBlock, find, remove, columnsSetCount, unwrapColumns, besideRoom, placeBeside, COLUMN_LIMITS } from "../../source/app/js/blocks/model.js";

const p = (text) => newBlock("p", { text });

test("column count stays between 2 and 4", () => {
  assert.deepEqual(COLUMN_LIMITS, { min: 2, max: 4 });
  const c = newBlock("columns", { count: 9 });
  assert.equal(c.children.length, 4);
  columnsSetCount(c, 1);
  assert.equal(c.children.length, 2);
});

test("unwrapColumns keeps the content in column order and drops blank paragraphs", () => {
  const c = newBlock("columns", { count: 3 });
  c.children[0].children = [p("a")];
  c.children[2].children = [p("c"), p("")];
  const list = [p("before"), c, p("after")];
  assert.ok(unwrapColumns(list, c.id));
  assert.deepEqual(list.map((b) => b.text), ["before", "a", "c", "after"]);
  const empty = newBlock("columns", { count: 2 });
  const l2 = [empty];
  unwrapColumns(l2, empty.id);
  assert.equal(l2.length, 1);
  assert.equal(l2[0].type, "p");
});

test("placeBeside pairs two plain blocks into columns", () => {
  const a = p("a");
  const b = p("b");
  const list = [a, b];
  remove(list, b.id);
  assert.ok(placeBeside(list, b, a.id, "left"));
  assert.equal(list.length, 1);
  assert.equal(list[0].type, "columns");
  assert.deepEqual(list[0].children.map((col) => col.children[0].text), ["b", "a"]);
});

test("placeBeside adds a column next to a block inside columns, up to 4", () => {
  const c = newBlock("columns", { count: 3 });
  c.children[1].children = [p("mid")];
  const list = [c];
  const mid = c.children[1].children[0];
  assert.ok(besideRoom(list, mid.id));
  assert.ok(placeBeside(list, p("new"), mid.id, "right"));
  assert.equal(c.children.length, 4);
  assert.equal(c.children[2].children[0].text, "new");
  assert.equal(besideRoom(list, mid.id), false);
  assert.equal(placeBeside(list, p("x"), mid.id, "right"), false);
  assert.equal(besideRoom(list, c.id), false);
  assert.equal(besideRoom(list, c.children[0].id), false, "a column itself is not a side target");
  assert.ok(find(list, mid.id));
});
