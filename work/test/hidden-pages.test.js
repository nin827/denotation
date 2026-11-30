import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { isMarkedHidden, hiddenIds, treePages, favouritePages } from "../../source/app/js/sidebarTree.js";
import { sanitizePrefs, DEFAULTS } from "../../source/app/js/prefs.js";
import { toJsonFiles, toMarkdownFiles, fromJsonFiles, importFiles, readMarkdownFile, asText } from "../../source/app/js/vault.js";
import { frontMatter } from "../../source/app/js/pageProps.js";
import { newBlock } from "../../source/app/js/blocks/model.js";

const P = (id, parentId, extra = {}) => ({ id, parentId, type: "doc", title: id, ...extra });

test("hiddenIds: a hidden page hides its children, grandchildren and nothing else", () => {
  const pages = [P("r", null, { type: "repo" }), P("a", "r"), P("b", "a", { hidden: true }), P("c", "b"), P("d", "c"), P("e", "r")];
  assert.deepEqual([...hiddenIds(pages)].sort(), ["b", "c", "d"]);
  assert.deepEqual(treePages(pages, false).map((p) => p.id), ["r", "a", "e"]);
  assert.equal(treePages(pages, true).length, pages.length);
});

test("hiddenIds survives parent cycles; only hidden === true counts", () => {
  const pages = [P("x", "y"), P("y", "x"), P("z", null, { hidden: "yes" }), P("w", null, { hidden: false })];
  assert.equal(hiddenIds(pages).size, 0);
  assert.equal(isMarkedHidden(pages[2]), false);
  assert.equal(treePages(pages).length, 4);
});

test("favourites keep hidden pages and skip repositories", () => {
  const pages = [P("r", null, { type: "repo", favorite: true }), P("a", "r", { favorite: true, hidden: true }), P("b", "r"), P("c", "r", { favorite: true })];
  assert.deepEqual(favouritePages(pages).map((p) => p.id), ["a", "c"]);
  assert.deepEqual(treePages(pages).map((p) => p.id), ["r", "b", "c"]);
});

test("prefs: showHidden, printMode and favOpen default, sanitize and round-trip", () => {
  assert.equal(DEFAULTS.showHidden, false);
  assert.equal(DEFAULTS.printMode, false);
  assert.equal(DEFAULTS.favOpen, true);
  const p = sanitizePrefs({ showHidden: true, printMode: true, favOpen: false });
  assert.deepEqual([p.showHidden, p.printMode, p.favOpen], [true, true, false]);
  const q = sanitizePrefs({ showHidden: "yes", printMode: 1, favOpen: 0 });
  assert.deepEqual([q.showHidden, q.printMode, q.favOpen], [false, false, true]);
  assert.deepEqual(sanitizePrefs(JSON.parse(JSON.stringify(p))), p);
});

test("workspace.setHidden sets and clears page.hidden, refuses repositories, and sync/JSON keep it", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const a = await ws.createPage({ title: "Secret", parentId: repo.id });
  assert.equal("hidden" in a, false);
  assert.equal((await ws.setHidden(a.id, true)).hidden, true);
  assert.equal((await ws.getPage(a.id)).hidden, true);
  assert.equal(await ws.setHidden(repo.id, true), null);
  const files = toJsonFiles({ pages: await ws.listPages(), rows: [] });
  const back = fromJsonFiles(files);
  assert.equal(back.pages.find((p) => p.id === a.id).hidden, true);
  assert.equal("hidden" in (await ws.setHidden(a.id, false)), false);
  const copy = await ws.duplicatePage((await ws.setHidden(a.id, true)).id);
  assert.equal(copy.hidden, true);
});

test("Markdown export writes `hidden: true` and import restores it without making a property", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const a = await ws.createPage({ title: "Quiet", parentId: repo.id });
  a.blocks = [newBlock("p", { text: "hello" })];
  a.hidden = true;
  await ws.savePage(a);
  const files = toMarkdownFiles({ pages: await ws.listPages(), rows: [] });
  const md = asText(files.find((f) => f.path.endsWith("Quiet.md")).data);
  assert.match(md, /^---\ntitle: "Quiet"\nhidden: true\n---/);
  const r = readMarkdownFile("Quiet.md", md);
  assert.equal(r.hidden, true);
  assert.equal(r.props, undefined);
  const ws2 = createWorkspace(createMemoryAdapter());
  await importFiles(ws2, files, { name: "Back" });
  const got = (await ws2.listPages()).find((p) => p.title === "Quiet");
  assert.equal(got.hidden, true);
  assert.equal(got.props, undefined);
  assert.equal(frontMatter("T", [], null), 'title: "T"');
  assert.equal(readMarkdownFile("n.md", "---\ntitle: N\n---\nbody").hidden, undefined);
});
