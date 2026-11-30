import test from "node:test";
import assert from "node:assert/strict";
import { cleanItems, cleanOutput, uniqueFileNames, selectView, viewOf, SELF, ITEMS_MAX } from "../../source/app/js/exportSets.js";
import { sanitizeStore, withPreset, fileName, sanitizeOptions } from "../../source/app/js/exportOpts.js";

const cols = [{ id: "a", name: "Name", type: "text" }, { id: "b", name: "Qty", type: "number" }, { id: "c", name: "Note", type: "text", label: "Remark" }];
const data = { columns: cols, columnGroups: [] };
const rows = [
  { id: "1", values: { a: "x", b: 5, c: "n1" } },
  { id: "2", values: { a: "y", b: 1, c: "n2" } },
  { id: "3", values: { a: "z", b: 9, c: "n3" } }
];

test("cleanItems drops bad entries and duplicates", () => {
  const r = cleanItems([{ pageId: "p1", viewId: "v1" }, { pageId: "p1", viewId: "v1" }, { pageId: "p1" }, { pageId: "bad id!" }, null, { pageId: SELF }, { pageId: "p2", viewId: 5 }]);
  assert.deepEqual(r, [{ pageId: "p1", viewId: "v1" }, { pageId: "p1", viewId: null }, { pageId: "p2", viewId: null }]);
  assert.equal(cleanItems([{ pageId: SELF }], { self: true }).length, 1);
  assert.deepEqual(cleanItems("x"), []);
  assert.equal(cleanItems(Array.from({ length: 80 }, (_, i) => ({ pageId: `p${i}` }))).length, ITEMS_MAX);
});
test("cleanOutput defaults to folder", () => {
  assert.equal(cleanOutput(null).kind, "folder");
  assert.equal(cleanOutput({ kind: "zip" }).kind, "zip");
  assert.equal(cleanOutput({ kind: "x" }).kind, "folder");
});
test("uniqueFileNames numbers repeats, ignoring case", () => {
  assert.deepEqual(uniqueFileNames(["a.csv", "A.csv", "b.csv", "a.csv", "noext"]), ["a.csv", "A (2).csv", "b.csv", "a (3).csv", "noext"]);
});
test("file name template: title, view, date, time", () => {
  const now = new Date(2026, 0, 5, 9, 7);
  const o = sanitizeOptions({ name: "{title} - {view} {date} {time}" });
  assert.equal(fileName(o, "Tasks", now, "csv", "Open"), "Tasks - Open 2026-01-05 0907.csv");
  assert.equal(fileName(o, "Tasks", now, "csv"), "Tasks - All 2026-01-05 0907.csv");
});
test("selectView applies filter, sort and visible columns", () => {
  const view = { id: "v", name: "Big", hidden: ["c"], filter: { op: "and", rules: [{ col: "b", op: "gt", value: 2 }] }, sorts: [{ col: "b", dir: "desc" }] };
  const r = selectView(data, view, rows);
  assert.deepEqual(r.columns.map((c) => c.id), ["a", "b"]);
  assert.deepEqual(r.rows.map((x) => x.id), ["3", "1"]);
  const all = selectView(data, null, rows);
  assert.equal(all.columns.length, 3);
  assert.equal(all.rows.length, 3);
  // the first column never hides
  assert.deepEqual(selectView(data, { hidden: ["a"] }, rows).columns.map((c) => c.id), ["a", "b", "c"]);
});
test("viewOf finds a view or null", () => {
  assert.equal(viewOf({ views: [{ id: "v" }] }, "v").id, "v");
  assert.equal(viewOf({ views: [{ id: "v" }] }, "x"), null);
  assert.equal(viewOf({}, null), null);
});
test("presets keep items; old presets without items stay format-only", () => {
  let store = sanitizeStore({ presets: [{ id: "old", name: "Old", options: { format: "md" } }] });
  assert.equal(store.presets[0].items, undefined);
  store = withPreset(store, "Set", { format: "csv" }, { items: [{ pageId: "p1", viewId: "v1" }, { pageId: SELF }], output: { kind: "zip" } });
  const p = store.presets.find((x) => x.name === "Set");
  assert.deepEqual(p.items, [{ pageId: "p1", viewId: "v1" }]);
  assert.equal(p.output.kind, "zip");
  const again = sanitizeStore(JSON.parse(JSON.stringify(store)));
  assert.deepEqual(again.presets.find((x) => x.name === "Set").items, p.items);
  assert.equal(withPreset(store, "Plain", { format: "pdf" }).presets.find((x) => x.name === "Plain").items, undefined);
});
