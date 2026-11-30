// Two-way relations (ticket 023): the computed, read-only "backlink" column of the related database.
import test from "node:test";
import assert from "node:assert/strict";
import { validate, defaultValue, validateColumn, summarize, typeLabel, isComputed, COLUMN_TYPES } from "../../source/app/js/schema.js";
import { applyRollups, applyBacklinks, backlinkMap, loadRelated, indexRows, hasRelations, findBacklink, newBacklink } from "../../source/app/js/relations.js";
import { clearTitles, backlinkInfo, relationTitles } from "../../source/app/js/relationIndex.js";
import { visibleRows, toText, fromText, isEmpty, opsFor, groupRows } from "../../source/app/js/dbviews.js";
import { applyFormulas } from "../../source/app/js/formula.js";
import { databaseToCsv } from "../../source/app/js/csv.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createStore } from "../../source/app/js/store.js";
import { callTool } from "../../source/mcp/tools.mjs";
import { hydrateRelated } from "../../source/app/js/relations.js";
import { relatedValues } from "../../source/app/js/relationIndex.js";
import { isColumnName } from "../../source/app/js/columnNames.js";

// Tasks (A) relate to Projects (B): "Project" column; Projects get the back column "Tasks (Project)".
const projects = { id: "db-p", type: "database", title: "Projects", columns: [
  { id: "p-name", name: "name", type: "text", config: {} },
  { id: "p-tasks", name: "tasks_project", label: "Tasks (Project)", type: "backlink", config: { target: "db-t", relation: "t-proj" } }
] };
const tasks = { id: "db-t", type: "database", title: "Tasks", columns: [
  { id: "t-name", name: "name", type: "text", config: {} },
  { id: "t-hours", name: "hours", type: "number", config: {} },
  { id: "t-proj", name: "project", type: "relation", config: { target: "db-p" } }
] };
const pRows = () => [
  { id: "p1", dbId: "db-p", createdAt: 1, values: { "p-name": "Alpha", "p-tasks": [] } },
  { id: "p2", dbId: "db-p", createdAt: 2, values: { "p-name": "Beta" } },
  { id: "p3", dbId: "db-p", createdAt: 3, values: { "p-name": "Gamma" } }
];
const tRows = () => [
  { id: "t1", dbId: "db-t", createdAt: 1, values: { "t-name": "Write", "t-hours": 2, "t-proj": ["p1"] } },
  { id: "t2", dbId: "db-t", createdAt: 2, values: { "t-name": "Test", "t-hours": 3, "t-proj": ["p1", "p2"] } },
  { id: "t3", dbId: "db-t", createdAt: 3, values: { "t-name": "Ship", "t-hours": 5, "t-proj": [] } }
];
const rel = (db = tasks, rows = tRows()) => new Map([[db.id, { db, rows, byId: new Map(rows.map((r) => [r.id, r])) }]]);

test("backlink: schema shape, computed, never validated from input", () => {
  const col = projects.columns[1];
  assert.ok(COLUMN_TYPES.includes("backlink"));
  assert.equal(isComputed(col), true);
  assert.equal(defaultValue(col), undefined);
  assert.deepEqual(validate(col, ["t1", "x"]), { ok: true, value: undefined });
  assert.equal(typeLabel(col), "back-reference");
  assert.equal(validateColumn(col), null);
  assert.match(validateColumn({ ...col, config: { target: "db-t" } }), /relation column/);
  assert.match(validateColumn({ ...col, config: { relation: "x" } }), /source database/);
  assert.equal(hasRelations([col]), true);
  // a source that is gone never blocks saving
  assert.equal(validateColumn(col, { columns: projects.columns, getDb: () => null }), null);
});

test("applyBacklinks: the rows of the source whose relation includes each row, in source order", () => {
  const rows = pRows();
  applyBacklinks(projects.columns, rows, rel());
  assert.deepEqual(rows.map((r) => r.values["p-tasks"]), [["t1", "t2"], ["t2"], []]);
  assert.deepEqual([...backlinkMap(tRows(), "t-proj")], [["p1", ["t1", "t2"]], ["p2", ["t2"]]]);
});

test("backlink values are never stored: non-enumerable, invisible to JSON, and applyRollups reports no change", () => {
  const rows = pRows();
  const changed = applyRollups(projects.columns, rows, rel());
  assert.deepEqual(changed, []);
  assert.deepEqual(rows[0].values["p-tasks"], ["t1", "t2"]);
  assert.equal(JSON.stringify(rows[0].values).includes("p-tasks"), false);
  assert.equal("p-tasks" in structuredClone(rows[0]).values, false);
  // recomputing after the source changed follows it
  const src = tRows();
  src[2].values["t-proj"] = ["p1"];
  applyBacklinks(projects.columns, rows, rel(tasks, src));
  assert.deepEqual(rows[0].values["p-tasks"], ["t1", "t2", "t3"]);
});

test("self relation: a database that relates to itself gets its own back column", () => {
  const db = { id: "db-s", type: "database", title: "Notes", columns: [
    { id: "n", name: "name", type: "text", config: {} },
    { id: "par", name: "parent", type: "relation", config: { target: "db-s", limit: 1 } },
    { id: "kids", name: "notes_parent", type: "backlink", config: { target: "db-s", relation: "par" } }
  ] };
  const rows = [
    { id: "a", dbId: "db-s", values: { n: "A", par: [] } },
    { id: "b", dbId: "db-s", values: { n: "B", par: ["a"] } },
    { id: "c", dbId: "db-s", values: { n: "C", par: ["a"] } }
  ];
  applyRollups(db.columns, rows, rel(db, rows));
  assert.deepEqual(rows.map((r) => r.values.kids), [["b", "c"], [], []]);
});

test("source removed: missing database, trashed database or deleted relation column give [] and a 'removed' state", async () => {
  clearTitles();
  const rows = pRows();
  applyBacklinks(projects.columns, rows, new Map([["db-t", { db: null, rows: [], byId: new Map() }]]));
  assert.deepEqual(rows[0].values["p-tasks"], []);
  applyBacklinks(projects.columns, rows, new Map());
  assert.deepEqual(rows[0].values["p-tasks"], []);
  // relation column deleted in the source
  const noRel = { ...tasks, columns: tasks.columns.slice(0, 2) };
  applyBacklinks(projects.columns, rows, rel(noRel));
  assert.deepEqual(rows[1].values["p-tasks"], []);
  const col = projects.columns[1];
  assert.equal(backlinkInfo(col).state, "unloaded");
  indexRows(noRel, tRows(), "db-t");
  assert.equal(backlinkInfo(col).state, "removed");
  indexRows(null, [], "db-t");
  assert.equal(backlinkInfo(col).state, "removed");
  indexRows(tasks, tRows(), "db-t");
  assert.deepEqual(backlinkInfo(col), { state: "ok", title: "Tasks", relLabel: "project" });
});

test("display, filters, sorts, groups, CSV and formulas read a backlink as the source rows' titles", () => {
  clearTitles();
  indexRows(tasks, tRows(), "db-t");
  const rows = pRows();
  applyRollups(projects.columns, rows, rel());
  const col = projects.columns[1];
  assert.equal(toText(col, rows[0].values["p-tasks"]), "Write, Test");
  assert.equal(summarize(col, ["t1"]), "Write");
  assert.equal(fromText(col, "x"), undefined);
  assert.equal(isEmpty(col, rows[2].values["p-tasks"]), true);
  assert.deepEqual(opsFor(col), ["contains", "not_contains", "empty", "not_empty"]);
  const view = (rules, sorts = []) => ({ filter: { op: "and", rules }, sorts });
  const names = (list) => list.map((r) => r.values["p-name"]);
  assert.deepEqual(names(visibleRows(projects, view([{ col: "p-tasks", op: "contains", value: "test" }]), rows)), ["Alpha", "Beta"]);
  assert.deepEqual(names(visibleRows(projects, view([{ col: "p-tasks", op: "empty" }]), rows)), ["Gamma"]);
  assert.deepEqual(names(visibleRows(projects, view([{ col: "p-tasks", op: "not_empty" }], [{ col: "p-tasks", dir: "asc" }]), rows)), ["Beta", "Alpha"]);
  assert.deepEqual(groupRows(rows, projects.columns, "p-tasks").map((g) => g.label), ["Test", "Write, Test", "No value"]);
  assert.match(databaseToCsv(projects.columns, rows), /Tasks \(Project\)\r?\nAlpha,"Write, Test"/);
  // a formula reads [tasks_project] as a list of titles
  const withF = [...projects.columns, { id: "f", name: "n", type: "formula", config: { expr: "COUNTA([tasks_project])" } }];
  applyFormulas(withF, rows);
  assert.deepEqual(rows.map((r) => r.values.f), [2, 1, 0]);
});

test("rollup over a backlink, and LOOKUP through it", () => {
  clearTitles();
  indexRows(tasks, tRows(), "db-t");
  const cols = [...projects.columns,
    { id: "sum", name: "total_hours", type: "rollup", config: { relation: "p-tasks", target: "t-hours", fn: "sum" } },
    { id: "cnt", name: "n_tasks", type: "rollup", config: { relation: "p-tasks", target: "t-name", fn: "count" } },
    { id: "lk", name: "hours_list", type: "formula", config: { expr: 'SUM(LOOKUP([tasks_project], "hours"))' } }];
  const rows = pRows();
  applyRollups(cols, rows, rel());
  assert.deepEqual(rows.map((r) => r.values.sum), [5, 3, 0]);
  assert.deepEqual(rows.map((r) => r.values.cnt), [2, 1, 0]);
  applyFormulas(cols, rows);
  assert.deepEqual(rows.map((r) => r.values.lk), [5, 3, 0]);
  assert.equal(validateColumn(cols[2], { columns: cols, getDb: (id) => (id === "db-t" ? tasks : projects) }), null);
});

test("newBacklink: valid unique name, '<Source> (<relation>)' label, config", () => {
  const col = newBacklink({ srcId: "db-t", srcTitle: "Task list", relId: "t-proj", relName: "project", relLabel: "Project" }, projects.columns);
  assert.equal(isColumnName(col.name), true);
  assert.equal(col.name, "task_list_project");
  assert.equal(col.label, "Task list (Project)");
  assert.deepEqual(col.config, { target: "db-t", relation: "t-proj" });
  const again = newBacklink({ srcId: "db-t", srcTitle: "Task list", relId: "t-proj", relName: "project", relLabel: "Project" }, [...projects.columns, col]);
  assert.equal(again.name, "task_list_project_2");
  assert.equal(newBacklink({ srcId: "x", srcTitle: "", relId: "r", relName: "r" }, []).label, "Untitled (r)");
  assert.equal(findBacklink([...projects.columns, col], "db-t", "t-proj").id, "p-tasks");
  assert.equal(findBacklink(projects.columns, "db-t", "other"), null);
});

test("workspace: loadRelated loads the source of a backlink, column edits keep nothing stored", async () => {
  clearTitles();
  const ws = createWorkspace(await createStore({ adapter: "memory" }));
  const a = await ws.createPage({ type: "database", title: "Tasks" });
  const b = await ws.createPage({ type: "database", title: "Projects" });
  await ws.updateColumns(a, [...a.columns, { id: "rel", name: "project", type: "relation", config: { target: b.id } }]);
  const back = newBacklink({ srcId: a.id, srcTitle: "Tasks", relId: "rel", relName: "project", relLabel: "project" }, b.columns);
  await ws.updateColumns(b, [...b.columns, back]);
  const p1 = await ws.createRow(b, { [b.columns[0].id]: "Alpha" });
  const t1 = await ws.createRow(a, { [a.columns[0].id]: "Write", rel: [p1.id] });
  const fresh = await ws.getPage(b.id);
  const related = await loadRelated(ws, fresh.columns, { pages: await ws.listPages() });
  assert.equal(related.get(a.id).rows.length, 1);
  const rows = await ws.listRows(b.id);
  applyRollups(fresh.columns, rows, related);
  assert.deepEqual(rows[0].values[back.id], [t1.id]);
  assert.deepEqual(relationTitles(back, rows[0].values[back.id]), ["Write"]);
  await ws.saveRow(rows[0]); // saving after hydration stores no ids
  const stored = (await ws.listRows(b.id)).find((r) => r.id === p1.id);
  assert.notDeepEqual(stored.values[back.id], [t1.id]);
  assert.equal(findBacklink((await ws.getPage(b.id)).columns, a.id, "rel").id, back.id);
});

test("defaultValue is undefined and makeRow / createRow store no key for a backlink", async () => {
  assert.equal(defaultValue(projects.columns[1]), undefined);
  const ws = createWorkspace(await createStore({ adapter: "memory" }));
  const b = await ws.createPage({ type: "database", title: "Projects" });
  const col = { id: "bk", name: "x", type: "backlink", config: { target: "db-t", relation: "r" } };
  await ws.updateColumns(b, [...b.columns, col]);
  const row = await ws.createRow(b, {});
  assert.equal("bk" in row.values, false);
  assert.equal(JSON.stringify((await ws.getRow(row.id)).values).includes("bk"), false);
  assert.equal(validate(col, ["x"]).value, undefined);
});

test("duplicatePage remaps a copied back-reference to the copied source; a mismatched relation reads as removed", async () => {
  clearTitles();
  const ws = createWorkspace(await createStore({ adapter: "memory" }));
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const a = await ws.createPage({ type: "database", title: "Tasks", parentId: repo.id });
  const b = await ws.createPage({ type: "database", title: "Projects", parentId: repo.id });
  await ws.updateColumns(a, [...a.columns, { id: "rel", name: "project", type: "relation", config: { target: b.id } }]);
  await ws.updateColumns(b, [...b.columns, { id: "bk", name: "tasks", type: "backlink", config: { target: a.id, relation: "rel" } }]);
  const copy = await ws.duplicatePage(repo.id);
  const pages = await ws.listPages();
  const kids = pages.filter((p) => p.parentId === copy.id);
  const a2 = kids.find((p) => p.title.startsWith("Tasks")), b2 = kids.find((p) => p.title.startsWith("Projects"));
  assert.equal(b2.columns.find((c) => c.type === "backlink").config.target, a2.id);
  assert.equal(a2.columns.find((c) => c.type === "relation").config.target, b2.id);
  // a back column whose relation points elsewhere is "removed"
  const rows = [{ id: "x", dbId: "other", values: {} }];
  applyBacklinks(b2.columns.map((c) => (c.type === "backlink" ? { ...c, config: { target: a.id, relation: "rel" } } : c)), rows, new Map([[a.id, { db: a, rows: [], byId: new Map() }]]));
  assert.equal(backlinkInfo({ id: "bk", config: { target: a.id, relation: "rel" } }).state, "removed");
});

test("hydrateRelated fills backlinks for read-only paths; rollup / LOOKUP over another database's back column is refused", async () => {
  clearTitles();
  const ws = createWorkspace(await createStore({ adapter: "memory" }));
  const a = await ws.createPage({ type: "database", title: "Tasks" });
  const b = await ws.createPage({ type: "database", title: "Projects" });
  await ws.updateColumns(a, [...a.columns, { id: "rel", name: "project", type: "relation", config: { target: b.id } }]);
  const bk = { id: "bk", name: "tasks", type: "backlink", config: { target: a.id, relation: "rel" } };
  await ws.updateColumns(b, [...b.columns, bk]);
  const p = await ws.createRow(b, {});
  const t = await ws.createRow(a, { rel: [p.id] });
  const rows = await ws.listRows(b.id);
  await hydrateRelated(ws, (await ws.getPage(b.id)).columns, rows);
  assert.deepEqual(rows[0].values.bk, [t.id]);
  // another database cannot roll up / look up a back column
  const c = { id: "ru", name: "ru", type: "rollup", config: { relation: "rel", target: "bk", fn: "count" } };
  const getDb = (id) => (id === b.id ? { ...b, columns: [...b.columns, bk] } : a);
  assert.match(validateColumn(c, { columns: [...a.columns, { id: "rel", name: "project", type: "relation", config: { target: b.id } }, c], getDb }), /back-reference/);
  indexRows(await ws.getPage(b.id), await ws.listRows(b.id), b.id);
  assert.equal(relatedValues({ config: { target: b.id } }, [p.id], "tasks"), null);
});

test("MCP: backlinks read as readable source titles, withheld pieces dropped", async () => {
  const T = 1;
  const pages = [
    { id: "repo", type: "repo", title: "R", parentId: null, createdAt: T },
    { id: "db-p", type: "database", title: "Projects", parentId: "repo", createdAt: T, columns: projects.columns },
    { id: "db-t", type: "database", title: "Tasks", parentId: "repo", createdAt: T, columns: tasks.columns }
  ];
  const rows = [...pRows().map((r) => ({ ...r, values: { "p-name": r.values["p-name"] } })), ...tRows()];
  const perms = { version: 1, broad: { read: "no", create: "no", edit: "no", delete: "no" }, pages: { repo: { read: "yes" }, t2: { read: "no" } }, updatedAt: T };
  const store = { readOnly: false, assertWritable() {}, async load() { return structuredClone({ pages, rows }); }, async readPermissions() { return perms; }, async writeRecord() {}, async deleteRow() {} };
  const r = await callTool(store, "read_page", { id: "db-p" });
  const out = JSON.parse(r.content[0].text);
  assert.deepEqual(out.rows[0].values.tasks_project, [{ id: "t1", title: "Write" }]);
  assert.deepEqual(out.rows[1].values.tasks_project, []);
  assert.deepEqual(out.columns.find((c) => c.type === "backlink").relation, "t-proj");
  assert.ok(!JSON.stringify(out).includes("Test"));
});
