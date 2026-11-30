// Ticket 031: names stored as text follow option and column renames.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { optionEdit, setColumnEdit } from "../../source/app/js/choice.js";
import { rewriteOptionLiterals, followGraphRules, followCalloutRules, renameValueColumn, graphUsage } from "../../source/app/js/renameFollow.js";
import { applyFormulas } from "../../source/app/js/formula.js";

const names = (n) => (ref) => ref.toLowerCase() === n;
const map = new Map([["Done", "Finished"]]);

test("formula literals: only exact comparisons with that column", () => {
  const r = (e) => rewriteOptionLiterals(e, names("status"), map);
  assert.equal(r('IF([Status] = "Done", 1, 0)'), 'IF([Status] = "Finished", 1, 0)');
  assert.equal(r('IF("Done" <> [status], 1, 0)'), 'IF("Finished" <> [status], 1, 0)');
  assert.equal(r('IF(#self.Status="Done","Done","x")'), 'IF(#self.Status="Finished","Done","x")');
  assert.equal(r('IF(EXACT([Status], "Done"), 1, 0)'), 'IF(EXACT([Status], "Finished"), 1, 0)');
  assert.equal(r('PROP("Status")="Done"'), 'PROP("Status")="Finished"');
  assert.equal(r('IF([Other] = "Done", 1, 0)'), 'IF([Other] = "Done", 1, 0)');
  assert.equal(r('"Done" & [Status]'), '"Done" & [Status]');
  assert.equal(r('[Status] = "Done" & "x"'), '[Status] = "Done" & "x"');
  assert.equal(r('CONCAT("Done", [Status])'), 'CONCAT("Done", [Status])');
  assert.equal(r('[Status] = "bad'), '[Status] = "bad');
});

test("rule helpers", () => {
  const rules = [{ when: { prop: "Status", op: "is", value: "done" } }, { when: { prop: "Status", op: "before", value: "Done" } }];
  const out = followCalloutRules(rules, { names: new Set(["status"]), valueMap: map });
  assert.equal(out[0].when.value, "Finished");
  assert.equal(out[1].when.value, "Done");
  assert.equal(followCalloutRules(rules, { names: new Set(["x"]), valueMap: map }), null);
  const g = followGraphRules([{ when: [{ prop: "Status", op: "is", value: "Done" }], color: 1 }], { names: new Set(["status"]), valueMap: map, propRenames: new Map([["Status", "state"]]) });
  assert.deepEqual(g[0].when, [{ prop: "state", op: "is", value: "Finished" }]);
});

test("inline value() column argument", () => {
  const t = 'a {{= value("Items", "k", "Old") + value("Other", "k", "Old")}} b';
  assert.equal(renameValueColumn(t, new Set(["items"]), new Map([["old", "fresh"]])), 'a {{= value("Items", "k", "fresh") + value("Other", "k", "Old")}} b');
});

test("option rename through the workspace follows everywhere", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const db = await ws.createPage({ type: "database", title: "Tasks", parentId: repo.id });
  const status = { id: "st", name: "status", type: "select", config: { options: ["Todo", "Done"] } };
  const f = { id: "fm", name: "flag", type: "formula", config: { expr: 'IF([status] = "Done", "yes", "no")' } };
  await ws.updateColumns(db, [...db.columns, status, f]);
  db.autoCallouts = [{ id: "r1", when: { prop: "status", op: "is", value: "Done" }, preset: "info", text: "t" }];
  await ws.savePage(db);
  const row = await ws.createRow(db, { st: "Done" });
  row.autoCallouts = [{ id: "r2", when: { prop: "status", op: "is", value: "Done" }, preset: "info", text: "t" }];
  await ws.saveRow(row);
  repo.graphRules = [{ when: [{ prop: "status", op: "is", value: "Done" }], color: 10 }];
  await ws.savePage(repo);
  const doc = await ws.createPage({ type: "doc", title: "D" });
  doc.blocks = [{ id: "b1", type: "dbview", sourceId: db.id, view: { id: "v", name: "Custom", type: "table", filter: { rules: [{ col: "st", op: "is", value: "Done" }] } } },
    { id: "b2", type: "p", text: `{{= value("Tasks", "k", "status")}}` }];
  await ws.savePage(doc);
  const next = structuredClone(db.columns).map((c) => (c.id === "st" ? { ...c, name: "state", config: { options: ["Todo", "Finished"] } } : c.id === "fm" ? { ...c, config: { expr: 'IF([state] = "Done", "yes", "no")' } } : c)); // the editor renames [status]
  setColumnEdit(next.find((c) => c.id === "st"), optionEdit([["Done", "Finished"]]));
  await ws.updateColumns(db, next);
  const d2 = await ws.getPage(db.id);
  assert.equal(d2.columns.find((c) => c.id === "fm").config.expr, 'IF([state] = "Finished", "yes", "no")');
  assert.equal(d2.autoCallouts[0].when.value, "Finished");
  assert.equal(d2.autoCallouts[0].when.prop, "state");
  const r2 = (await ws.listRows(db.id))[0];
  assert.equal(r2.values.st, "Finished");
  assert.equal(r2.autoCallouts[0].when.value, "Finished");
  assert.equal(r2.autoCallouts[0].when.prop, "state");
  const rp = await ws.getPage(repo.id);
  assert.deepEqual(rp.graphRules[0].when, [{ prop: "state", op: "is", value: "Finished" }]);
  const dp = await ws.getPage(doc.id);
  assert.equal(dp.blocks[0].view.filter.rules[0].value, "Finished");
  assert.equal(dp.blocks[1].text, `{{= value("Tasks", "k", "state")}}`);
  // formulas still evaluate to the same thing
  applyFormulas(d2.columns, [r2]);
  assert.equal(r2.values.fm, "yes");
});

const rule = (prop, value = "x", id = "r") => ({ id, when: { prop, op: "is", value }, preset: "info", text: "t" });
const textCol = (id, name, extra = {}) => ({ id, name, type: "text", config: {}, ...extra });

test("value() renames: a swap and a chain are applied once", () => {
  const t = '{{= value("D", "k", "a") & value("D", "k", "b")}}';
  const refs = new Set(["d"]);
  assert.equal(renameValueColumn(t, refs, new Map([["a", "b"], ["b", "a"]])), '{{= value("D", "k", "b") & value("D", "k", "a")}}');
  assert.equal(renameValueColumn(t, refs, new Map([["a", "b"], ["b", "c"]])), '{{= value("D", "k", "b") & value("D", "k", "c")}}');
});

test("callout rules: a column swap and chain rename each rule once (database, template, row)", async () => {
  for (const [map, expect] of [[[["a", "b"], ["b", "a"]], ["b", "a"]], [[["a", "b"], ["b", "c"]], ["b", "c"]]]) {
    const ws = createWorkspace(createMemoryAdapter());
    const db = await ws.createPage({ type: "database", title: "D" });
    await ws.updateColumns(db, [textCol("c1", "a"), textCol("c2", "b")]);
    const rules = () => [rule("a", "x", "r1"), rule("b", "x", "r2")];
    db.autoCallouts = rules();
    await ws.savePage(db);
    const tpl = await ws.createPage({ type: "doc", title: "T" });
    Object.assign(tpl, { template: true, templateFor: db.id, autoCallouts: rules() });
    await ws.savePage(tpl);
    const row = await ws.createRow(db, {});
    row.autoCallouts = rules();
    await ws.saveRow(row);
    await ws.updateColumns(db, [textCol("c1", map[0][1]), textCol("c2", map[1][1])]);
    const props = (h) => h.autoCallouts.map((r) => r.when.prop);
    assert.deepEqual(props(await ws.getPage(db.id)), expect, "database");
    assert.deepEqual(props(await ws.getPage(tpl.id)), expect, "template");
    assert.deepEqual(props((await ws.listRows(db.id))[0]), expect, "row");
  }
});

test("inline value(): a column swap through the workspace", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "D" });
  await ws.updateColumns(db, [textCol("c1", "a"), textCol("c2", "b")]);
  const doc = await ws.createPage({ type: "doc", title: "Doc" });
  doc.blocks = [{ id: "b", type: "p", text: '{{= value("D", "k", "a") & value("D", "k", "b")}}' }];
  await ws.savePage(doc);
  await ws.updateColumns(db, [textCol("c1", "b"), textCol("c2", "a")]);
  assert.equal((await ws.getPage(doc.id)).blocks[0].text, '{{= value("D", "k", "b") & value("D", "k", "a")}}');
});

test("graph rules are kept while another database or page property of the repository still uses the old text", async () => {
  const seed = async (extra) => {
    const ws = createWorkspace(createMemoryAdapter());
    const repo = await ws.createPage({ type: "repo", title: "R" });
    const db = await ws.createPage({ type: "database", title: "A", parentId: repo.id });
    await ws.updateColumns(db, [{ id: "s", name: "status", type: "select", config: { options: ["Todo", "Done"] } }]);
    repo.graphRules = [{ when: [{ prop: "status", op: "is", value: "Done" }], color: 5 }];
    await ws.savePage(repo);
    await extra(ws, repo);
    const next = [{ id: "s", name: "state", type: "select", config: { options: ["Todo", "Finished"] } }];
    setColumnEdit(next[0], optionEdit([["Done", "Finished"]]));
    await ws.updateColumns(db, next);
    return (await ws.getPage(repo.id)).graphRules[0].when[0];
  };
  assert.deepEqual(await seed(async () => {}), { prop: "state", op: "is", value: "Finished" });
  // another database with a Select of the same name and option
  const other = await seed(async (ws, repo) => {
    const b = await ws.createPage({ type: "database", title: "B", parentId: repo.id });
    await ws.updateColumns(b, [{ id: "s2", name: "status", type: "select", config: { options: ["Done"] } }]);
  });
  assert.deepEqual(other, { prop: "status", op: "is", value: "Done" });
  // a page property of that name
  const pageProp = await seed(async (ws, repo) => {
    const d = await ws.createPage({ type: "doc", title: "P", parentId: repo.id });
    d.props = [{ id: "p1", name: "status", type: "text", value: "Done" }];
    await ws.savePage(d);
  });
  assert.deepEqual(pageProp, { prop: "status", op: "is", value: "Done" });
  const u = graphUsage([{ id: "r", type: "repo" }, { id: "d", type: "database", parentId: "r", columns: [{ id: "x", name: "n", label: "L", type: "text" }] }], "r");
  assert.ok(u.has("n") && u.has("L") && u.get("n").open);
});

test("migration: a graph rule on an old spaced name is converted (a page property of that name converts to the same name, ticket 035)", async () => {
  const run = async (withProp) => {
    const adapter = createMemoryAdapter();
    await adapter.set("pages", "repo", { id: "repo", type: "repo", title: "R", createdAt: 1, updatedAt: 1, graphRules: [{ when: [{ prop: "Unit price", op: "gt", value: "3" }], color: 1 }] });
    await adapter.set("pages", "db", { id: "db", type: "database", title: "D", parentId: "repo", createdAt: 2, updatedAt: 1, columns: [{ id: "c", name: "Unit price", type: "number", config: {} }], views: [] });
    if (withProp) await adapter.set("pages", "doc", { id: "doc", type: "doc", title: "P", parentId: "repo", createdAt: 3, updatedAt: 1, props: [{ id: "p", name: "Unit price", type: "text", value: "9" }] });
    const ws = createWorkspace(adapter);
    await ws.listPages();
    return (await adapter.get("pages", "repo")).graphRules[0].when[0].prop;
  };
  assert.equal(await run(false), "unit_price");
  assert.equal(await run(true), "unit_price");
});

test("inline value() by title: only when the title resolves to the renamed database", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const first = await ws.createPage({ type: "database", title: "Tasks" });
  const second = await ws.createPage({ type: "database", title: "Tasks" });
  first.createdAt = 1;
  second.createdAt = 2;
  await ws.savePage(first);
  await ws.savePage(second);
  await ws.updateColumns(second, [textCol("c1", "old")]);
  const doc = await ws.createPage({ type: "doc", title: "Doc" });
  doc.blocks = [{ id: "b", type: "p", text: '{{= value("Tasks", "k", "old")}} {{= value("' + second.id + '", "k", "old")}}' }];
  await ws.savePage(doc);
  await ws.updateColumns(second, [textCol("c1", "fresh")]);
  assert.equal((await ws.getPage(doc.id)).blocks[0].text, '{{= value("Tasks", "k", "old")}} {{= value("' + second.id + '", "k", "fresh")}}');
});

test("view blocks in other databases' row bodies follow an option rename", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "T" });
  await ws.updateColumns(db, [{ id: "s", name: "s", type: "select", config: { options: ["A", "B"] } }]);
  const other = await ws.createPage({ type: "database", title: "O" });
  const row = await ws.createRow(other, {});
  row.blocks = [{ id: "v", type: "dbview", sourceId: db.id, view: { id: "v1", name: "Custom", type: "table", filter: { rules: [{ col: "s", op: "is", value: "A" }] } } }];
  await ws.saveRow(row);
  const next = [{ id: "s", name: "s", type: "select", config: { options: ["A2", "B"] } }];
  setColumnEdit(next[0], optionEdit([["A", "A2"]]));
  await ws.updateColumns(db, next);
  assert.equal((await ws.listRows(other.id))[0].blocks[0].view.filter.rules[0].value, "A2");
});

test("EXACT() is case-sensitive; a surviving option with the exact text keeps its literal", () => {
  const isS = names("status");
  const m = new Map([["Done", "Finished"]]);
  assert.equal(rewriteOptionLiterals('EXACT([Status], "done")', isS, m), 'EXACT([Status], "done")');
  assert.equal(rewriteOptionLiterals('EXACT([Status], "Done")', isS, m), 'EXACT([Status], "Finished")');
  assert.equal(rewriteOptionLiterals('[Status] = "done"', isS, m), '[Status] = "Finished"');
  assert.equal(rewriteOptionLiterals('[Status] = "done"', isS, m, { keep: new Set(["done", "Finished"]) }), '[Status] = "done"');
  const rules = [rule("status", "done")];
  assert.equal(followCalloutRules(rules, { names: new Set(["status"]), valueMap: m, keep: new Set(["done"]) }), null);
});

test("label renames match a rule's property exactly", () => {
  const rules = [rule("Unit price", "1", "a"), rule("unit price", "1", "b")];
  const out = followCalloutRules(rules, { labelRenames: new Map([["Unit price", "Price"]]) });
  assert.deepEqual(out.map((r) => r.when.prop), ["Price", "unit price"]);
});
