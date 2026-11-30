import test from "node:test";
import assert from "node:assert/strict";
import { cleanItems, cleanOutput, uniqueFileNames, selectView, viewOf, SELF, ITEMS_MAX, isMixed, formatsFor } from "../../source/app/js/exportSets.js";
import { sanitizeStore, withPreset, fileName, sanitizeOptions, planFiles, itemFileName } from "../../source/app/js/exportOpts.js";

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

const now = new Date(2026, 0, 5, 9, 7);
const ent = (kind, title, item = {}, viewName = "") => ({ kind, title, viewName, item: { pageId: title, viewId: null, ...item } });
test("cleanItems keeps per-item name and format, drops bad ones", () => {
  const r = cleanItems([{ pageId: "a", name: "  Out  ", format: "csv" }, { pageId: "b", name: 5, format: "docx" }, { pageId: "c", name: "   " }]);
  assert.deepEqual(r, [{ pageId: "a", viewId: null, name: "Out", format: "csv" }, { pageId: "b", viewId: null }, { pageId: "c", viewId: null }]);
});
test("per-item name wins, tokens and cleaning still apply", () => {
  const o = sanitizeOptions({ name: "{title} - {view}" });
  assert.equal(itemFileName({}, o, "Tasks", now, "md", "Open"), "Tasks - Open.md");
  assert.equal(itemFileName({ name: "Report {date}/x" }, o, "Tasks", now, "md"), "Report 2026-01-05 x.md");
});
test("isMixed needs a database and a page", () => {
  assert.equal(isMixed(["database", "page"]), true);
  assert.equal(isMixed(["database", "self"]), true);
  assert.equal(isMixed(["database", "database"]), false);
  assert.equal(isMixed(["page"]), false);
});
test("formatsFor: item format, Custom when mixed, export-wide otherwise; CSV only for databases", () => {
  const o = sanitizeOptions({ format: "csv", custom: { pages: "pdf", dbs: ["md", "csv"] } });
  assert.deepEqual(formatsFor("database", {}, o, false), ["csv"]);
  assert.deepEqual(formatsFor("page", {}, o, false), ["md"]);
  assert.deepEqual(formatsFor("database", {}, o, true), ["md"], "several stored entries keep the first");
  assert.deepEqual(formatsFor("page", {}, o, true), ["pdf"]);
  assert.deepEqual(formatsFor("database", { format: "pdf" }, o, true), ["pdf"]);
  assert.deepEqual(formatsFor("page", { format: "csv" }, o, true), ["pdf"]);
});
test("planFiles: custom expansion, per-item overrides and collisions", () => {
  const o = sanitizeOptions({ name: "{title}", custom: { pages: "md", dbs: ["csv"] } });
  const plan = planFiles([ent("database", "Sales"), ent("page", "Notes"), ent("page", "Notes"), ent("database", "Old", { format: "pdf", name: "Archive" }), ent("missing", "Gone")], o, now);
  assert.deepEqual(plan.map((f) => f.name), ["Sales.csv", "Notes.md", "Notes (2).md", "Archive.pdf"]);
  assert.deepEqual(plan.map((f) => f.index), [0, 1, 2, 3]);
  const plain = planFiles([ent("database", "A"), ent("database", "B")], sanitizeOptions({ format: "csv" }), now);
  assert.deepEqual(plain.map((f) => f.name), ["A.csv", "B.csv"]);
  const pages = planFiles([ent("page", "P")], sanitizeOptions({ format: "csv" }), now);
  assert.deepEqual(pages.map((f) => f.name), ["P.md"]);
});
test("custom options are cleaned and presets round trip per-item settings; old presets load", () => {
  assert.deepEqual(sanitizeOptions({ custom: { pages: "x", dbs: ["zip"] } }).custom, { pages: "md", dbs: ["csv"] });
  assert.deepEqual(sanitizeOptions({ custom: { pages: "pdf", dbs: ["md", "pdf", "md"] } }).custom, { pages: "pdf", dbs: ["pdf", "md"] });
  assert.deepEqual(sanitizeOptions({}).custom, { pages: "md", dbs: ["csv"] });
  let store = sanitizeStore({ presets: [{ id: "old", name: "Old", options: { format: "md" }, items: [{ pageId: "p1", viewId: null }] }] });
  assert.deepEqual(store.presets[0].items, [{ pageId: "p1", viewId: null }]);
  assert.equal(store.presets[0].options.custom.pages, "md");
  store = withPreset(store, "New", { custom: { pages: "pdf", dbs: ["csv", "md"] } }, { items: [{ pageId: "p1", name: "Out", format: "pdf" }], output: { kind: "zip" } });
  const again = sanitizeStore(JSON.parse(JSON.stringify(store))).presets.find((x) => x.name === "New");
  assert.deepEqual(again.items, [{ pageId: "p1", viewId: null, name: "Out", format: "pdf" }]);
  assert.deepEqual(again.options.custom, { pages: "pdf", dbs: ["md", "csv"] });
});

test("png options are cleaned and kept in presets; PNG works for pages and databases; jpeg changes the extension", () => {
  assert.deepEqual(sanitizeOptions({}).png, { scale: 2, jpeg: false, quality: 85 });
  assert.deepEqual(sanitizeOptions({ png: { scale: 3, jpeg: true, quality: 20 } }).png, { scale: 3, jpeg: true, quality: 50 });
  assert.deepEqual(sanitizeOptions({ png: { scale: 9, jpeg: "yes", quality: "x" } }).png, { scale: 2, jpeg: false, quality: 85 });
  assert.equal(sanitizeOptions({ format: "png" }).format, "png");
  assert.deepEqual(sanitizeOptions({ custom: { pages: "png", dbs: ["png", "csv"] } }).custom, { pages: "png", dbs: ["csv", "png"] });
  assert.deepEqual(formatsFor("page", {}, sanitizeOptions({ format: "png" }), false), ["png"]);
  assert.deepEqual(formatsFor("page", { format: "png" }, sanitizeOptions({}), false), ["png"]);
  assert.deepEqual(planFiles([ent("page", "P")], sanitizeOptions({ format: "png" }), now).map((f) => f.name), ["P.png"]);
  assert.deepEqual(planFiles([ent("database", "D")], sanitizeOptions({ format: "png" }), now).map((f) => f.name), ["D.png"]);
  const jpg = planFiles([ent("page", "P")], sanitizeOptions({ format: "png", png: { jpeg: true, quality: 70 } }), now);
  assert.deepEqual(jpg.map((f) => f.name), ["P.jpg"]);
  const store = withPreset(sanitizeStore(null), "Img", { format: "png", png: { scale: 3, jpeg: true, quality: 60 } });
  assert.deepEqual(sanitizeStore(JSON.parse(JSON.stringify(store))).presets[0].options.png, { scale: 3, jpeg: true, quality: 60 });
  assert.deepEqual(sanitizeStore({ presets: [{ name: "Old", options: { format: "pdf" } }] }).presets[0].options.png, { scale: 2, jpeg: false, quality: 85 });
});

test("cleanOutput accepts folder, zip and individual; anything else is a folder", () => {
  for (const k of ["folder", "zip", "individual"]) assert.equal(cleanOutput({ kind: k }).kind, k);
  for (const bad of [null, "zip", {}, { kind: "x" }, { kind: 3 }]) assert.equal(cleanOutput(bad).kind, "folder");
  let store = withPreset(sanitizeStore({}), "Sep", { format: "csv" }, { items: [{ pageId: "p1" }], output: { kind: "individual" } });
  assert.equal(sanitizeStore(JSON.parse(JSON.stringify(store))).presets[0].output.kind, "individual");
});
