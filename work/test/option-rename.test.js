import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createWorkspace, columnEditFor } from "../../source/app/js/workspace.js";
import { diffOptions, optionEdit, remapOptionValue, remapOptionConfig, setColumnEdit, takeColumnEdit } from "../../source/app/js/choice.js";
import { remapFilterValues, newView } from "../../source/app/js/dbviews.js";
import { remapPropOptions, cleanProp } from "../../source/app/js/pageProps.js";
import { remapStructuredChoices, choiceSlots, fromText } from "../../source/app/js/structured.js";

const setup = async (col) => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "DB" });
  await ws.updateColumns(db, [...db.columns, col]);
  return { ws, db };
};
const sel = (options, extra = {}) => ({ id: "c1", name: "Status", type: "select", config: { options, ...extra } });
const multi = (options, extra = {}) => ({ id: "c1", name: "Tags", type: "multiSelect", config: { options, ...extra } });
/** The column as the editor would save it: a fresh object (the editor works on a clone). */
const edited = (db, patch) => {
  const old = db.columns.find((c) => c.id === "c1");
  return { ...structuredClone(old), ...patch, config: { ...structuredClone(old.config), ...patch.config } };
};
const save = (ws, db, next) => ws.updateColumns(db, db.columns.map((c) => (c.id === next.id ? next : c)));
const values = async (ws, db) => (await ws.listRows(db.id)).map((r) => r.values.c1);

test("diffOptions: in-place rename, reorder, ambiguous and removed", () => {
  assert.deepEqual(diffOptions(["A", "B", "C"], ["A", "Bee", "C"]), { renames: [["B", "Bee"]], ask: [], removed: [] });
  assert.deepEqual(diffOptions(["A", "B", "C"], ["C", "A", "B"]), { renames: [], ask: [], removed: [] }, "reorder is not a change");
  assert.deepEqual(diffOptions(["A", "B"], ["A"]), { renames: [], ask: [], removed: ["B"] });
  assert.deepEqual(diffOptions(["A", "B"], ["A", "B", "C"]), { renames: [], ask: [], removed: [] }, "added only");
  // the count changed: a removed option next to a new one is only a question
  assert.deepEqual(diffOptions(["A", "B", "C"], ["A", "N", "B2", "C"]), { renames: [], ask: [["B", "N"]], removed: [] });
  // moved and renamed at once: asked
  assert.deepEqual(diffOptions(["A", "B", "C"], ["B", "C", "A2"]).ask, [["A", "A2"]]);
  // swap by rename (same length) and case-only rename
  assert.deepEqual(diffOptions(["low", "high"], ["Low", "High"]).renames, [["low", "Low"], ["high", "High"]]);
});

test("remapOptionValue: Select string, Choice array (unique), clears; other values untouched", () => {
  const e = optionEdit([["B", "Bee"]], ["C"]);
  assert.equal(remapOptionValue("B", e), "Bee");
  assert.equal(remapOptionValue("C", e), null);
  assert.equal(remapOptionValue("A", e), "A");
  assert.deepEqual(remapOptionValue(["A", "B", "C", "Bee", 5, "@abcdefgh"], e), ["A", "Bee", 5, "@abcdefgh"]);
  assert.equal(remapOptionValue(null, e), null);
  // swap A <-> B at once
  assert.deepEqual(remapOptionValue(["A", "B"], optionEdit([["A", "B"], ["B", "A"]])), ["B", "A"]);
});

test("remapOptionConfig: styles and pairs follow a rename; pairs on removed options are dropped", () => {
  const cfg = { options: ["Hot", "Cold", "Warm2"], styles: { Warm: { color: 30 }, Cool: { color: 210 } }, pairs: [["Warm", "Cold"], ["Cool", "Hot"], ["Gone", "Hot"]] };
  const out = remapOptionConfig(cfg, optionEdit([["Warm", "Warm2"]]));
  assert.deepEqual(out.styles, { Warm2: { color: 30 }, Cool: { color: 210 } });
  assert.deepEqual(out.pairs, [["Warm2", "Cold"]]);
});

test("Select rename: rows, styles and view filters follow (editor edit attached)", async () => {
  const { ws, db } = await setup(sel(["Todo", "Doing", "Done"], { styles: { Done: { color: 120 } } }));
  await ws.createRow(db, { c1: "Done" });
  await ws.createRow(db, { c1: "Todo" });
  await ws.createRow(db, { c1: "my own" }); // a custom value
  db.views = [newView("table", db)];
  db.views[0].filter.rules.push({ col: "c1", op: "is", value: "Done" });
  await ws.savePage(db);
  const next = edited(db, { config: { options: ["Todo", "Doing", "Finished"] } });
  next.config = remapOptionConfig(next.config, optionEdit([["Done", "Finished"]]));
  setColumnEdit(next, optionEdit([["Done", "Finished"]]));
  await save(ws, db, next);
  assert.deepEqual(await values(ws, db), ["Finished", "Todo", "my own"]);
  const stored = await ws.getPage(db.id);
  assert.deepEqual(stored.columns.find((c) => c.id === "c1").config.styles, { Finished: { color: 120 } });
  assert.equal(stored.views[0].filter.rules[0].value, "Finished");
});

test("Choice rename with custom values off: nothing is dropped (sure rename without the editor, e.g. JSON edit)", async () => {
  const { ws, db } = await setup(multi(["red", "green", "blue"], { custom: "none", pairMode: "restrict", pairs: [["red", "green"]] }));
  await ws.createRow(db, { c1: ["red", "blue"] });
  await ws.createRow(db, { c1: ["green"] });
  // the old bug: renaming "green" to "lime" dropped it from every row (reconcile drops unknown items)
  const next = edited(db, { config: { options: ["red", "lime", "blue"], pairs: [["red", "lime"]] } });
  await save(ws, db, next);
  assert.deepEqual(await values(ws, db), [["red", "blue"], ["lime"]]);
});

test("Choice reorder only: values untouched (re-sorted into option order by reconcile)", async () => {
  const { ws, db } = await setup(multi(["a", "b", "c"]));
  await ws.createRow(db, { c1: ["a", "c"] });
  await save(ws, db, edited(db, { config: { options: ["c", "b", "a"] } }));
  assert.deepEqual(await values(ws, db), [["c", "a"]]);
});

test("ambiguous: answered 'not renamed' -> removed; Keep keeps custom values, Clear clears", async () => {
  const { ws, db } = await setup(multi(["x", "y"]));
  await ws.createRow(db, { c1: ["x", "y"] });
  // y was removed and z added (different count): the editor asked, the answer was "no", and Keep was chosen
  let next = edited(db, { config: { options: ["x", "z", "w"] } });
  setColumnEdit(next, optionEdit([], []));
  await save(ws, db, next);
  assert.deepEqual(await values(ws, db), [["x", "y"]], "kept as a custom value (custom text allowed)");
  // now Clear
  next = edited(db, { config: { options: ["x", "z", "w"] } });
  setColumnEdit(next, optionEdit([], ["y"]));
  await save(ws, db, next);
  assert.deepEqual(await values(ws, db), [["x"]]);
});

test("ambiguous: answered 'renamed' -> rows follow even when the count changed", async () => {
  const { ws, db } = await setup(sel(["Low", "High"]));
  await ws.createRow(db, { c1: "Low" });
  const next = edited(db, { config: { options: ["Lowest", "Mid", "High"] } });
  assert.deepEqual(diffOptions(["Low", "High"], ["Lowest", "Mid", "High"]).ask, [["Low", "Lowest"]]);
  setColumnEdit(next, optionEdit([["Low", "Lowest"]]));
  await save(ws, db, next);
  assert.deepEqual(await values(ws, db), ["Lowest"]);
});

test("an attached edit wins over the automatic one and is read once", () => {
  const prev = sel(["A", "B"]);
  const next = sel(["A", "C"]);
  assert.deepEqual([...columnEditFor(prev, next).map], [["B", "C"]], "automatic: in-place rename");
  setColumnEdit(next, optionEdit([], []));
  assert.equal(columnEditFor(prev, next).map.size, 0, "the person said it was not a rename");
  assert.equal(takeColumnEdit(next), undefined, "consumed");
});

test("linked views and row templates follow a rename", async () => {
  const { ws, db } = await setup(sel(["Open", "Closed"]));
  await ws.createRow(db, { c1: "Closed" });
  const linked = await ws.createPage({ type: "database", title: "Linked", sourceId: db.id });
  linked.views[0].filter.rules.push({ col: "c1", op: "is", value: "Closed" });
  await ws.savePage(linked);
  const tpl = await ws.createPage({ title: "Tpl" });
  tpl.template = true;
  tpl.templateFor = db.id;
  tpl.props = [cleanProp({ id: "p1", name: "status", type: "select", options: ["Open", "Closed"], value: "Closed" })];
  await ws.savePage(tpl);
  await save(ws, db, edited(db, { config: { options: ["Open", "Shut"] } }));
  assert.equal((await ws.getPage(linked.id)).views[0].filter.rules[0].value, "Shut");
  const t = await ws.getPage(tpl.id);
  assert.deepEqual([t.props[0].options, t.props[0].value], [["Open", "Shut"], "Shut"]);
});

test("remapFilterValues: only exact values of that column, not JSON paths", () => {
  const views = [{ filter: { rules: [{ col: "c1", op: "is", value: "A" }, { col: "c2", op: "is", value: "A" }, { col: "c1", path: "x", value: "A" }] } }];
  assert.equal(remapFilterValues(views, "c1", optionEdit([["A", "B"]])), true);
  assert.deepEqual(views[0].filter.rules.map((r) => r.value), ["B", "A", "A"]);
  assert.equal(remapFilterValues(views, "c1", optionEdit([["Q", "R"]])), false);
});

test("page property: rename carries the value, clear removes it", () => {
  const p = cleanProp({ id: "p", name: "Tags", type: "multi", options: ["a", "b"], value: ["a", "b"] });
  assert.deepEqual(remapPropOptions(p, optionEdit([["a", "A"]], ["b"])), { ...p, options: ["A", "b"], value: ["A"] });
  const s = cleanProp({ id: "q", name: "S", type: "select", options: ["x"], value: "x" });
  assert.equal(remapPropOptions(s, optionEdit([["x", "y"]])).value, "y");
  const t = { id: "r", name: "T", type: "text", value: "x" };
  assert.equal(remapPropOptions(t, optionEdit([["x", "y"]])), t);
});

test("Structured: renaming a choice of a line or a block field follows in rows", async () => {
  const cfg = {
    fields: [{ id: "f1", name: "Size", item: { type: "choice", options: ["S", "M", "L"] } }],
    lines: [
      { id: "l1", header: "Kind", item: { type: "choice", options: ["cat", "dog"] } },
      { id: "l2", header: "Box", fields: ["f1"], item: { type: "text" } }
    ]
  };
  const col = { id: "c1", name: "Info", type: "structured", config: cfg };
  assert.deepEqual(choiceSlots(cfg).map((x) => x.key), ["line:l1", "field:f1"]);
  const { ws, db } = await setup(col);
  const v = fromText("Kind: dog\nBox: M", cfg).value;
  await ws.createRow(db, { c1: v });
  const next = edited(db, {});
  next.config.lines[0].item.options = ["cat", "hound"];
  next.config.fields[0].item.options = ["S", "Medium", "L"];
  await save(ws, db, next);
  const [after] = await values(ws, db);
  assert.deepEqual(after, [{ line: "l1", items: ["hound"] }, { line: "l2", fields: { f1: "Medium" }, extra: [] }]);
  assert.equal(remapStructuredChoices("raw text", { "line:l1": optionEdit([["a", "b"]]) }), "raw text");
});
