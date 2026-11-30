import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { sortSiblings, movedOrder } from "../../source/app/js/sidebarTree.js";
import { sanitizePrefs, DEFAULTS, SETTINGS_TABS } from "../../source/app/js/prefs.js";

test("sortSiblings: no order keeps the list; order and createdAt share one scale", () => {
  const a = { id: "a", createdAt: 100 }, b = { id: "b", createdAt: 200 }, c = { id: "c", createdAt: 300 }, d = { id: "d", createdAt: 400 };
  const plain = [a, b, c];
  assert.equal(sortSiblings(plain), plain);
  assert.deepEqual(sortSiblings([a, b, { ...c, order: 150 }, d]).map((p) => p.id), ["a", "c", "b", "d"]);
  assert.deepEqual(sortSiblings([{ ...a, order: "x" }, { ...b, order: 50 }]).map((p) => p.id), ["b", "a"]);
});

test("movedOrder: delta, before/after target, no-ops", () => {
  const ids = ["a", "b", "c", "d"];
  assert.deepEqual(movedOrder(ids, "b", { delta: 1 }), ["a", "c", "b", "d"]);
  assert.deepEqual(movedOrder(ids, "b", { delta: -1 }), ["b", "a", "c", "d"]);
  assert.equal(movedOrder(ids, "a", { delta: -1 }), null);
  assert.equal(movedOrder(ids, "d", { delta: 1 }), null);
  assert.deepEqual(movedOrder(ids, "d", { targetId: "a" }), ["d", "a", "b", "c"]);
  assert.deepEqual(movedOrder(ids, "a", { targetId: "c", after: true }), ["b", "c", "a", "d"]);
  assert.equal(movedOrder(ids, "b", { targetId: "a", after: true }), null);
  assert.equal(movedOrder(ids, "zz", { delta: 1 }), null);
});

test("prefs: settingsTab and tplOpen are sanitised", () => {
  assert.equal(DEFAULTS.settingsTab, "appearance");
  assert.equal(sanitizePrefs({ settingsTab: "ai" }).settingsTab, "ai");
  assert.equal(sanitizePrefs({ settingsTab: "nope" }).settingsTab, "appearance");
  assert.ok(SETTINGS_TABS.includes("about"));
  assert.equal(sanitizePrefs(null).tplOpen, false);
  assert.equal(sanitizePrefs({ tplOpen: true }).tplOpen, true);
  assert.equal(sanitizePrefs({ tplOpen: "yes" }).tplOpen, false);
});

test("workspace.reorderPages writes only the moved page (midpoint key); movePage clears order", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const ps = [];
  for (const [i, t] of ["1", "2", "3", "4"].entries()) {
    const p = await ws.createPage({ parentId: repo.id, title: t });
    p.createdAt = 1000 * (i + 1); // distinct createdAt (pages made in one millisecond tie and take the renumber path)
    await ws.savePage(p);
    ps.push(p);
  }
  const [p1, p2, p3, p4] = ps;
  const get = async (p) => await ws.getPage(p.id);
  assert.equal(await ws.reorderPages(repo.id, [p1.id, p3.id, p2.id, p4.id], p3.id), 1);
  assert.equal((await get(p3)).order, (p1.createdAt + p2.createdAt) / 2);
  for (const p of [p1, p2, p4]) assert.equal((await get(p)).order, undefined, "siblings are not written");
  assert.equal(await ws.reorderPages(repo.id, [p4.id, p1.id, p3.id, p2.id], p4.id), 1);
  assert.equal((await get(p4)).order, p1.createdAt - 1);
  assert.equal(await ws.reorderPages(repo.id, [p4.id, p1.id, p3.id, p2.id], p2.id), 1);
  assert.equal((await get(p2)).order, (await get(p3)).order + 1);
  assert.equal(await ws.reorderPages(null, [p1.id], p1.id), 0); // wrong parent is ignored
  assert.ok(await ws.movePage(p4.id, p1.id));
  assert.equal((await get(p4)).order, undefined);
});

test("workspace.reorderPages renumbers only when the gap is used up", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const a = await ws.createPage({ parentId: repo.id, title: "a" });
  const b = await ws.createPage({ parentId: repo.id, title: "b" });
  const c = await ws.createPage({ parentId: repo.id, title: "c" });
  for (const [p, o] of [[a, 10], [b, 10], [c, 10]]) { const x = await ws.getPage(p.id); x.order = o; await ws.savePage(x); }
  assert.ok(await ws.reorderPages(repo.id, [a.id, c.id, b.id], c.id) >= 1);
  const o = async (p) => (await ws.getPage(p.id)).order;
  assert.ok(await o(a) < await o(c) && await o(c) < await o(b));
});
