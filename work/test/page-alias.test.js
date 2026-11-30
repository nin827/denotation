import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWikiSyntax, makeTitleResolver } from "../../source/app/js/links.js";
import { pageAliasProblem, createWorkspace } from "../../source/app/js/workspace.js";
import { rowLabel, pageIdent } from "../../source/app/js/sidebarSort.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";

const pages = [
  { id: "pa", title: "Alpha", alias: "Intro", type: "doc", blocks: [{ id: "b1", alias: "goal", type: "p", text: "x" }] },
  { id: "pb", title: "Beta", type: "doc", blocks: [{ id: "b2", type: "p", text: "y" }] },
  { id: "pc", title: "intro", type: "doc", blocks: [] },
  { id: "pd", title: "Gone", alias: "gone", trashedAt: 1, type: "doc", blocks: [] }
];
const conv = (s, list = pages) => parseWikiSyntax(s, makeTitleResolver(list), { pages: list }).text;

test("@@alias.block resolves a page by alias (case-insensitive), id first, then alias, then title", () => {
  assert.equal(conv("@@intro.goal"), "{{bref:pa|b1}}");
  assert.equal(conv("@@INTRO.goal"), "{{bref:pa|b1}}");
  assert.equal(conv("@@pa.goal"), "{{bref:pa|b1}}");
  assert.equal(conv("!@@intro"), "{{embed:pa|p|}}"); // alias wins over the page titled "intro"
  assert.equal(conv("@@Beta.b2"), "{{bref:pb|b2}}"); // title form still works
  assert.equal(conv("@@gone.x"), "@@gone.x"); // trashed pages do not answer
});
test("an alias used by two pages is ambiguous: it falls back to titles", () => {
  const dup = [...pages, { id: "pe", title: "E", alias: "intro", type: "doc", blocks: [] }];
  assert.equal(conv("!@@intro", dup), "{{embed:pc|p|}}");
});
test("pageAliasProblem", () => {
  const list = [...pages, { id: "r", type: "repo", name: "Notes", title: "N" }, { id: "d", type: "database", name: "tasks", title: "T" }];
  assert.equal(pageAliasProblem("fresh", list, "pb"), null);
  assert.equal(pageAliasProblem("intro", list, "pa"), null); // own alias
  assert.match(pageAliasProblem("INTRO", list, "pb"), /already uses/);
  assert.match(pageAliasProblem("notes", list, "pb"), /repository/);
  assert.match(pageAliasProblem("Tasks", list, "pb"), /database/);
  assert.match(pageAliasProblem("1bad", list, "pb"), /letter first/);
  assert.match(pageAliasProblem("a b", list, "pb"), /letter first/);
  assert.equal(pageAliasProblem("gone", list, "pb"), null); // trashed page's alias is free
});
test("File ID label shows the alias of a plain page, else the id; repos keep their name", () => {
  assert.equal(pageIdent({ id: "p1", type: "doc", alias: "intro" }), "intro");
  assert.equal(rowLabel({ id: "p1", type: "doc", title: "A", alias: "intro" }, false, true), "intro");
  assert.equal(rowLabel({ id: "p1", type: "doc", title: "A" }, false, true), "p1");
  assert.equal(pageIdent({ id: "r", type: "repo", name: "n", alias: "x" }), "n");
});
test("workspace: setPageAlias validates, saves, removes; duplicate drops the alias", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const a = await ws.createPage({ type: "doc", title: "A" });
  const b = await ws.createPage({ type: "doc", title: "B" });
  await ws.setPageAlias(a.id, "intro");
  assert.equal((await ws.getPage(a.id)).alias, "intro");
  await assert.rejects(() => ws.setPageAlias(b.id, "Intro"), /already uses/);
  const c = await ws.duplicatePage(a.id);
  assert.equal((await ws.getPage(c.id)).alias, undefined);
  await ws.setPageAlias(a.id, "");
  assert.equal((await ws.getPage(a.id)).alias, undefined);
});

test("bare @@page is a page link; x@@page hidden; unknown, glued and code stay text", () => {
  assert.equal(conv("see @@intro now"), "see {{link:pa}} now");
  assert.equal(conv("see x@@intro."), "see {{xlink:pa}}.");
  assert.equal(conv("@@Beta"), "{{link:pb}}");
  assert.equal(conv("@@pb"), "{{link:pb}}");
  assert.equal(conv("@@nobody here"), "@@nobody here");
  assert.equal(conv("mail a@@intro"), "mail a@@intro");
  assert.equal(conv("box@@intro"), "box@@intro");
  assert.equal(conv("`@@intro`"), "`@@intro`");
  assert.equal(conv("@@ alone and @@.x"), "@@ alone and @@.x");
  assert.equal(conv("@@intro.goal"), "{{bref:pa|b1}}");
  assert.equal(conv("!@@intro"), "{{embed:pa|p|}}");
});
test("a database (no blocks) can be linked by name-ish title; ambiguous alias falls back to the title", () => {
  const list = [...pages, { id: "pf", title: "Data", type: "database" }, { id: "pe", title: "E", alias: "intro", type: "doc", blocks: [] }];
  assert.equal(conv("@@Data", list), "{{link:pf}}");
  assert.equal(conv("@@intro", list), "{{link:pc}}"); // two aliases "intro": title "intro" wins
});
