// The starter workspace (js/starter.js): structure, data, references and validity, run against the memory adapter.
import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { buildStarter, addDays, STARTER_ROWS } from "../../source/app/js/starter.js";
import { normalizeBlocks, walk, find } from "../../source/app/js/blocks/model.js";
import { scanTokens } from "../../source/app/js/blocks/inline.js";
import { validateColumn, validate } from "../../source/app/js/schema.js";
import { isColumnName } from "../../source/app/js/columnNames.js";
import { isDbName, primaryKeyIds } from "../../source/app/js/dbNames.js";
import { isRepoName } from "../../source/app/js/repoNames.js";
import { visibleRows, groupRows, rowsByDate } from "../../source/app/js/dbviews.js";
import { check } from "../../source/app/js/formula.js";
import { cleanTerms, cleanCategories, termsOf, isGroup } from "../../source/app/js/terms.js";
import { cleanStatuses, statusList } from "../../source/app/js/constants.js";
import { repoGroups, members, canGroup, groupIdsOf } from "../../source/app/js/groups.js";
import { plotFromArg } from "../../source/app/js/plot/plot.js";

const TODAY = new Date(2026, 11, 1);
const KB250 = 250 * 1024;
const make = async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const out = await buildStarter(ws, { today: TODAY });
  return { ws, out };
};
const textOf = (b) => [b.text, ...(b.cells ?? []).flat()].filter((x) => typeof x === "string").join("\n");

test("addDays: calendar days from a base, across months and years", () => {
  assert.equal(addDays(TODAY, 0), "2026-12-01");
  assert.equal(addDays(TODAY, 31), "2027-01-01");
  assert.equal(addDays(TODAY, -1), "2026-11-30");
});

test("starter: a repository with the pages and three databases of 30 rows", async () => {
  const { ws, out } = await make();
  const pages = await ws.listPages();
  assert.equal(out.repo.title, "Getting started");
  assert.equal(out.repo.name, "getting_started");
  assert.ok(isRepoName(out.repo.name));
  const kids = pages.filter((p) => p.parentId === out.repo.id);
  assert.deepEqual(kids.filter((p) => p.type === "doc" && !p.template).map((p) => p.title), ["Welcome", "Try this", "Writing basics", "Links and references", "Maths, graphs and charts", "Using databases"]);
  assert.deepEqual(kids.filter((p) => p.type === "database").map((p) => p.title).sort(), ["Column type demo", "People", "Projects", "Tasks"]);
  assert.equal((await ws.listRows(kids.find((p) => p.title === "Column type demo").id)).length, 1);
  for (const db of kids.filter((p) => p.type === "database" && p.title !== "Column type demo")) {
    assert.equal((await ws.listRows(db.id)).length, STARTER_ROWS, db.title);
    assert.ok(isDbName(db.name), db.name);
    assert.ok(db.views.length >= 5, `${db.title} has several views`);
  }
  // a Welcome page is first, in the order made
  const sorted = [...kids].sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt));
  assert.equal(sorted[0].title, "Welcome");
});

test("starter: column names are valid, every column validates, key columns are the primary keys", async () => {
  const { ws } = await make();
  const pages = await ws.listPages();
  const getDb = (id) => pages.find((p) => p.id === id);
  for (const db of pages.filter((p) => p.type === "database")) {
    assert.equal(new Set(db.columns.map((c) => c.name)).size, db.columns.length, `${db.title}: unique names`);
    for (const c of db.columns) {
      assert.ok(isColumnName(c.name), `${db.title}.${c.name}`);
      assert.equal(validateColumn(c, { columns: db.columns, getDb }), null, `${db.title}.${c.name}`);
    }
    if (db.title === "Column type demo") continue;
    assert.deepEqual(primaryKeyIds(db), [db.columns[0].id]);
    assert.equal(db.columns[0].key, true);
  }
  const kinds = new Set(pages.filter((p) => p.type === "database").flatMap((db) => db.columns.map((c) => c.type)));
  for (const t of ["text", "number", "select", "multiSelect", "date", "checkbox", "relation", "backlink", "rollup", "formula", "array", "dictionary"]) assert.ok(kinds.has(t), t);
});

test("starter: values are valid, relations resolve both ways, rollups and formulas are computed", async () => {
  const { ws, out } = await make();
  const { people, projects, tasks } = out.databases;
  const dbs = { people: await ws.getPage(people.id), projects: await ws.getPage(projects.id), tasks: await ws.getPage(tasks.id) };
  const rows = Object.fromEntries(await Promise.all(Object.entries(dbs).map(async ([k, db]) => [k, await ws.listRows(db.id)])));
  // every stored value passes its column's validation
  for (const [k, db] of Object.entries(dbs)) {
    for (const r of rows[k]) {
      for (const c of db.columns) {
        if (c.type === "backlink" || c.type === "formula" || c.type === "rollup") continue;
        assert.equal(validate(c, r.values[c.id]).ok, true, `${db.title}.${c.name} = ${JSON.stringify(r.values[c.id])}`);
      }
    }
  }
  const ids = (list) => new Set(list.map((r) => r.id));
  const col = (db, name) => db.columns.find((c) => c.name === name);
  const pid = ids(rows.people);
  const jid = ids(rows.projects);
  for (const r of rows.projects) for (const id of r.values[col(dbs.projects, "lead").id]) assert.ok(pid.has(id));
  for (const r of rows.tasks) {
    for (const id of r.values[col(dbs.tasks, "project").id]) assert.ok(jid.has(id));
    for (const id of r.values[col(dbs.tasks, "assignee").id]) assert.ok(pid.has(id));
  }
  // two-way: back-references point at the relation columns of the other databases
  const back = col(dbs.projects, "tasks");
  assert.equal(back.type, "backlink");
  assert.equal(back.config.relation, col(dbs.tasks, "project").id);
  assert.equal(col(dbs.people, "projects").config.relation, col(dbs.projects, "lead").id);
  assert.equal(col(dbs.people, "tasks").config.relation, col(dbs.tasks, "assignee").id);
  // rollups: every task is counted once, per project and per person
  const count = col(dbs.projects, "task_count").id;
  assert.equal(rows.projects.reduce((s, r) => s + r.values[count], 0), STARTER_ROWS);
  assert.ok(rows.projects.some((r) => r.values[count] === 0), "some projects have no tasks");
  assert.ok(rows.projects.some((r) => r.values[count] >= 2));
  const pct = col(dbs.projects, "percent_done").id;
  for (const r of rows.projects) {
    // a project with no tasks has no percentage; the others are 0 to 100
    if (r.values[count] === 0) assert.equal(r.values[pct], null);
    else assert.ok(r.values[pct] >= 0 && r.values[pct] <= 100, String(r.values[pct]));
  }
  const open = col(dbs.people, "open_tasks").id;
  const notDone = rows.tasks.filter((r) => !r.values[col(dbs.tasks, "done").id]).length;
  assert.equal(rows.people.reduce((s, r) => s + r.values[open], 0), notDone);
  // formulas: days left is DAYS(due, today) for an open task, empty for a done one
  const due = col(dbs.tasks, "due").id;
  const done = col(dbs.tasks, "done").id;
  const left = col(dbs.tasks, "days_left").id;
  for (const r of rows.tasks) {
    if (r.values[done]) assert.equal(r.values[left], "");
    else assert.equal(typeof r.values[left], "number", String(r.values[left]));
  }
  assert.ok(rows.tasks.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.values[due])));
  // done tasks follow their column
  const st = col(dbs.tasks, "status").id;
  for (const r of rows.tasks) assert.equal(r.values[done], r.values[st] === "Done");
  // key values are unique and not empty
  for (const [k, db] of Object.entries(dbs)) {
    const keys = rows[k].map((r) => String(r.values[db.columns[0].id]).trim().toLowerCase());
    assert.equal(new Set(keys).size, STARTER_ROWS, `${db.title}: unique keys`);
    assert.ok(keys.every(Boolean));
  }
});

test("starter: saved views are consistent and show rows", async () => {
  const { ws, out } = await make();
  for (const db0 of Object.values(out.databases)) {
    if (db0.title === "Column type demo") continue;
    const db = await ws.getPage(db0.id);
    const rows = await ws.listRows(db.id);
    const known = new Set(db.columns.map((c) => c.id));
    const types = new Set(db.views.map((v) => v.type));
    for (const t of ["table", "board", "calendar"]) assert.ok(types.has(t), `${db.title}: ${t}`);
    assert.ok(db.views.some((v) => v.filter.rules.length), `${db.title}: a filtered view`);
    assert.ok(db.views.some((v) => v.sorts.length), `${db.title}: a sorted view`);
    assert.equal(new Set(db.views.map((v) => v.id)).size, db.views.length);
    for (const v of db.views) {
      assert.ok(v.name && v.name !== "undefined");
      for (const r of v.filter.rules) assert.ok(known.has(r.col));
      for (const s of v.sorts) assert.ok(known.has(s.col));
      if (v.groupBy) assert.ok(known.has(v.groupBy));
      if (v.dateCol) assert.ok(known.has(v.dateCol));
      const shown = visibleRows(db, v, rows);
      if (v.type === "table" && !v.filter.rules.length) assert.equal(shown.length, STARTER_ROWS);
      else assert.ok(shown.length > 0 && shown.length <= STARTER_ROWS, `${db.title}/${v.name}: ${shown.length}`);
      if (v.type === "board") {
        const groups = groupRows(shown, db.columns, v.groupBy);
        assert.ok(groups.length >= 3, `${db.title}/${v.name}: board columns`);
      }
      if (v.type === "calendar") assert.ok(rowsByDate(shown, v.dateCol).size > 5, `${db.title}/${v.name}: dates`);
    }
  }
});

test("starter: due dates sit around the base date, so the calendar and days left look alive", async () => {
  const { ws, out } = await make();
  const db = await ws.getPage(out.databases.projects.id);
  const due = db.columns.find((c) => c.name === "due").id;
  const rows = await ws.listRows(db.id);
  const ds = rows.map((r) => r.values[due]).sort();
  assert.ok(ds[0] < "2026-12-01" && ds[ds.length - 1] > "2026-12-01");
  assert.ok(ds[0] >= addDays(TODAY, -21) && ds[ds.length - 1] <= addDays(TODAY, 41));
});

test("starter: blocks are valid, every token parses and every reference resolves", async () => {
  const { ws, out } = await make();
  const pages = await ws.listPages();
  const byId = new Map(pages.map((p) => [p.id, p]));
  const docs = pages.filter((p) => p.type === "doc" && !p.template);
  assert.equal(docs.length, 6);
  const repo = byId.get(out.repo.id);
  const rowsById = new Map();
  for (const db of pages.filter((p) => p.type === "database")) for (const r of await ws.listRows(db.id)) rowsById.set(r.id, r);
  const constIds = new Set(repo.constants.map((c) => c.id));
  const termIds = new Set(repo.terms.map((t) => t.id));
  let formulas = 0;
  let plots = 0;
  const types = new Set();
  for (const page of docs) {
    // normalising changes nothing: the blocks are already valid
    assert.deepEqual(normalizeBlocks(structuredClone(page.blocks)), page.blocks, page.title);
    walk(page.blocks, (b) => {
      types.add(b.type);
      const text = textOf(b);
      const toks = scanTokens(text).filter((t) => t.node);
      assert.equal((text.match(/\{\{/g) ?? []).length, toks.length, `${page.title}: a token in "${text.slice(0, 60)}" does not parse`);
      for (const { node } of toks) {
        const a = node.args;
        if (["link", "xlink", "page"].includes(node.kind)) assert.ok(byId.has(a[0]), `${node.kind} target`);
        if (node.kind === "bref" || node.kind === "embed") {
          const target = byId.get(a[0]);
          assert.ok(target, `${node.kind} page`);
          for (const bid of node.kind === "bref" ? [a[1]] : a[2].split(",")) assert.ok(find(target.blocks, bid), `${node.kind} block`);
        }
        if (node.kind === "const") assert.ok(constIds.has(a[0]));
        if (node.kind === "term") assert.ok(termIds.has(a[0]));
        if (node.kind === "status") assert.ok(repo.statuses.some((x) => x.id === a[0]), "status id");
        if (node.kind === "tref") assert.ok(termIds.has(a[0]) && ["description", "name"].includes(a[1]), "tref");
        if (node.kind === "value") {
          const db = byId.get(a[0]);
          assert.ok(db && db.columns.some((c) => c.id === a[2]), "value chip database and column");
          assert.ok([...rowsById.values()].some((r) => r.dbId === db.id && r.values[db.columns[0].id] === a[1]), "value chip key");
        }
        if (node.kind === "formula") {
          formulas++;
          assert.equal(check(a[0]).ok, true, a[0]);
          // a database is found by id, or by title when only one has it
          for (const m of a[0].matchAll(/value\("([^"]+)"/g)) {
            const hits = pages.filter((p) => p.type === "database" && (p.id === m[1] || p.title.toLowerCase() === m[1].toLowerCase()));
            assert.equal(hits.length, 1, `formula database ${m[1]}`);
            assert.equal(hits[0].parentId, repo.id, "formula reads this repository's database");
          }
        }
        if (node.kind === "plot") {
          plots++;
          assert.ok(plotFromArg(a[0]));
        }
      }
      if (b.type === "dbview") {
        const db = byId.get(b.sourceId);
        assert.ok(db?.views.some((v) => v.id === b.viewId), "dbview view");
      }
      if (b.type === "pivot") {
        const db = byId.get(b.source);
        assert.ok(db.columns.some((c) => c.id === b.rowBy) && db.columns.some((c) => c.id === b.colBy));
      }
      if (b.type === "preview") assert.ok(byId.get(b.dbId));
      if (b.type === "chart" && b.s === "d") assert.ok(byId.get(b.d)?.columns.some((c) => c.id === b.c));
      if (b.type === "plot") {
        plots++;
        assert.ok(b.fns.length >= 2);
      }
    });
  }
  for (const t of ["p", "h1", "h2", "h3", "h4", "bullet", "numbered", "todo", "toggle", "quote", "callout", "code", "divider", "table", "columns", "toc", "math", "plot", "chart", "flow", "icon", "dbview", "pivot", "preview"]) {
    if (t === "h1") continue; // titles are the page names
    assert.ok(types.has(t), `a ${t} block is shown`);
  }
  assert.ok(formulas >= 2 && plots >= 2);
  // a foldable heading
  const basics = docs.find((d) => d.title === "Writing basics");
  let foldable = false;
  walk(basics.blocks, (b) => { if (/^h\d$/.test(b.type) && b.fold) foldable = true; });
  assert.ok(foldable);
  // the Try this checklist has 8 to 14 to-dos, none ticked
  const tryPage = docs.find((d) => d.title === "Try this");
  const todos = tryPage.blocks.filter((b) => b.type === "todo");
  assert.ok(todos.length >= 8 && todos.length <= 14, String(todos.length));
  assert.ok(todos.every((b) => !b.checked));
});

test("starter: sample terms and statuses validate and are used", async () => {
  const { ws, out } = await make();
  const repo = await ws.getPage(out.repo.id);
  // terms: clean (nothing dropped), in several categories with subcategories, levels, abbreviations, colours, icons, branches and a group
  const terms = termsOf(repo);
  assert.equal(terms.length, repo.terms.length);
  assert.deepEqual(cleanTerms(structuredClone(repo.terms)), repo.terms);
  assert.ok(terms.length >= 10 && terms.length <= 14, String(terms.length));
  const cats = new Set(terms.map((t) => t.category));
  assert.ok(cats.size >= 2 && cats.size <= 3, [...cats].join());
  assert.ok(terms.some((t) => t.subcategory), "a subcategory");
  assert.ok(terms.some((t) => t.level >= 1), "a level");
  assert.ok(terms.some((t) => t.abbr), "an abbreviation");
  assert.ok(terms.some((t) => t.hue !== undefined) && terms.some((t) => t.icon), "colour and icon");
  assert.ok(terms.some((t) => isGroup(t) && t.members.length === 2), "a group");
  const byId = new Map(terms.map((t) => [t.id, t]));
  const branches = terms.filter((t) => t.parentId);
  assert.ok(branches.length >= 2);
  for (const t of branches) assert.ok(byId.get(t.parentId) && !byId.get(t.parentId).parentId, `${t.text}: a branch of a base term`);
  assert.equal(new Set(terms.map((t) => t.text.toLowerCase())).size, terms.length);
  // definitions mention terms that exist
  for (const t of terms) for (const m of (t.definition ?? "").matchAll(/\{\{term:([^}]+)\}\}/g)) assert.ok(byId.has(m[1]), `${t.text}: mention`);
  assert.ok(terms.some((t) => /\{\{term:/.test(t.definition ?? "")), "a mention in a definition");
  // category records
  assert.deepEqual(cleanCategories(structuredClone(repo.termCategories)), repo.termCategories);
  for (const c of repo.termCategories) assert.ok(cats.has(c.name), c.name);
  // statuses
  assert.ok(repo.statuses.length >= 4);
  assert.deepEqual(cleanStatuses(structuredClone(repo.statuses)), repo.statuses);
  assert.deepEqual(statusList(repo), repo.statuses);
  for (const l of ["Draft", "In review", "Done", "Blocked"]) assert.ok(repo.statuses.some((s) => s.label === l), l);
  assert.equal(new Set(repo.statuses.map((s) => s.hue)).size, repo.statuses.length, "distinct colours");
  // used in the guide pages: several term chips and every status
  const text = JSON.stringify((await ws.listPages()).filter((p) => p.blocks).map((p) => p.blocks));
  assert.ok((text.match(/\{\{term:/g) ?? []).length >= 3);
  for (const st of repo.statuses) assert.ok(text.includes(`{{status:${st.id}}}`), st.id);
});

test("starter: templates and groups are valid and wired", async () => {
  const { ws, out } = await make();
  const pages = await ws.listPages();
  const repo = pages.find((p) => p.id === out.repo.id);
  // templates: page templates and one row template for Tasks
  const templates = await ws.listTemplates();
  assert.deepEqual(templates.map((t) => t.title).sort(), ["Meeting notes", "Project brief", "Tasks row", "Weekly review"]);
  const pageTpl = await ws.listTemplates({ pagesOnly: true });
  assert.equal(pageTpl.length, 3);
  for (const t of templates) {
    assert.equal(t.parentId, repo.id);
    assert.deepEqual(normalizeBlocks(structuredClone(t.blocks)), t.blocks, t.title);
  }
  const tasksDb = pages.find((p) => p.id === out.databases.tasks.id);
  const rowTpl = await ws.listTemplates({ forDb: tasksDb.id });
  assert.equal(rowTpl.length, 1);
  // a row from the template: values come from its properties by column name, and they validate
  const row = await ws.createRowFromTemplate(tasksDb, rowTpl[0].id);
  const val = (n) => row.values[tasksDb.columns.find((c) => c.name === n).id];
  assert.equal(val("status"), "Todo");
  assert.equal(val("priority"), "Medium");
  assert.equal(val("hours"), 4);
  assert.deepEqual(val("labels"), ["Feature"]);
  assert.ok(row.blocks?.length);
  assert.equal((await ws.listRows(tasksDb.id)).length, STARTER_ROWS + 1);
  // a page from a page template
  const made = await ws.createFromTemplate(pageTpl.find((t) => t.title === "Meeting notes").id, repo.id);
  assert.equal(made.title, "Meeting notes");
  assert.ok(!made.template && made.blocks.length > 5);
  // groups
  const groups = repoGroups(repo);
  assert.deepEqual(groups.map((g) => g.name), ["Start here", "Reference"]);
  assert.equal(groups.length, repo.groups.length);
  for (const g of groups) {
    const inside = members(await ws.listPages(), repo, g.id);
    assert.ok(inside.length >= 2, `${g.name} has members`);
    for (const m of inside) assert.ok(canGroup(m) && m.parentId === repo.id);
  }
  for (const p of pages) for (const id of groupIdsOf(p)) assert.ok(groups.some((g) => g.id === id), "a group id of the repository");
  const names = (g) => members(pages, repo, g.id).map((m) => m.title);
  assert.ok(names(groups[0]).includes("Welcome") && names(groups[0]).includes("Try this"));
  // the Welcome and Try this pages mention both
  const text = JSON.stringify(pages.filter((p) => p.blocks && !p.template).map((p) => p.blocks));
  for (const w of ["Groups:", "Templates:", "From template", "New row from template"]) assert.ok(text.includes(w), w);
});

test("starter: records stay small, text has no personal details and no external addresses beyond example.com", async () => {
  const { ws, out } = await make();
  const all = [...await ws.listPages(), ...(await Promise.all(Object.values(out.databases).map((d) => ws.listRows(d.id)))).flat()];
  for (const rec of all) assert.ok(JSON.stringify(rec).length < KB250, rec.title ?? rec.id);
  const text = JSON.stringify(all);
  for (const m of text.matchAll(/[\w.+-]+@([\w.-]+)/g)) assert.equal(m[1], "example.com", m[0]);
  for (const m of text.matchAll(/https?:\/\/([^/"\\\s)]+)/g)) assert.equal(m[1], "example.com", m[0]);
  assert.ok(!/<img|<script|javascript:/i.test(text));
});

test("starter: building again adds a second repository and leaves everything else alone", async () => {
  const { ws, out } = await make();
  const before = new Map((await ws.listPages()).map((p) => [p.id, JSON.stringify(p)]));
  const rowsBefore = (await ws.listRows(out.databases.tasks.id)).length;
  const again = await buildStarter(ws, { today: TODAY });
  assert.notEqual(again.repo.id, out.repo.id);
  assert.equal(again.repo.name, "getting_started_2");
  assert.equal(again.repo.title, "Getting started 2");
  const after = await ws.listPages();
  for (const [id, json] of before) assert.equal(JSON.stringify(after.find((p) => p.id === id)), json, "an existing page changed");
  assert.equal((await ws.listRows(out.databases.tasks.id)).length, rowsBefore);
  assert.equal((await ws.listRows(again.databases.tasks.id)).length, STARTER_ROWS);
  // names stay unique and the second copy's formulas name its own databases
  const dbs = after.filter((p) => p.type === "database");
  assert.equal(new Set(dbs.map((d) => d.name)).size, dbs.length);
  assert.notEqual(again.databases.projects.name, out.databases.projects.name);
  const links = after.find((p) => p.parentId === again.repo.id && p.title === "Links and references");
  const f = JSON.stringify(links.blocks);
  assert.ok(f.includes(`value(\\"${again.databases.projects.id}\\"`), "the copy's formula names its own database by id");
  const first = after.find((p) => p.parentId === out.repo.id && p.title === "Links and references");
  assert.ok(JSON.stringify(first.blocks).includes('value(\\"Projects\\"'), "the first copy keeps the plain title");
});

test("starter: the same call gives the same data (no randomness)", async () => {
  const strip = async (ws, out) => {
    const rows = {};
    for (const [k, db] of Object.entries(out.databases)) {
      const page = await ws.getPage(db.id);
      const names = new Map(page.columns.map((c) => [c.id, c.name]));
      rows[k] = (await ws.listRows(db.id)).map((r) => Object.fromEntries(Object.entries(r.values).filter(([id]) => names.get(id) !== "lead" && names.get(id) !== "project" && names.get(id) !== "assignee").map(([id, v]) => [names.get(id), v])));
    }
    return rows;
  };
  const a = await make();
  const b = await make();
  assert.deepEqual(await strip(a.ws, a.out), await strip(b.ws, b.out));
});
