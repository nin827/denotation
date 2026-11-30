// Ticket 035: group / folder mass actions through the workspace (find and replace, modify properties) and the
// load-time property-name migration wired into listPages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { effectiveProps, repoDefs } from "../../source/app/js/repoProps.js";

const setup = async () => {
  const store = createMemoryAdapter();
  const ws = createWorkspace(store);
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const a = await ws.createPage({ type: "doc", title: "Alpha cat", parentId: repo.id });
  const b = await ws.createPage({ type: "doc", title: "Beta", parentId: repo.id });
  return { store, ws, repo, a, b };
};

test("findReplace: dry run finds, replace saves only changed pages, locked skipped, tokens kept", async () => {
  const { ws, a, b } = await setup();
  a.blocks = [{ id: "x1", type: "p", text: "a cat {{link:cat}} and Cat" }];
  await ws.savePage(a);
  b.locked = true;
  b.title = "cat";
  await ws.savePage(b);
  const c = await ws.createPage({ type: "doc", title: "Nothing here", parentId: a.parentId });
  const cBefore = (await ws.getPage(c.id)).updatedAt;
  const dry = await ws.findReplace([a.id, b.id, c.id], "cat", "dog", { matchCase: true }, { dryRun: true });
  assert.ok(dry.found.some((f) => f.pageId === a.id));
  assert.equal((await ws.getPage(a.id)).title, "Alpha cat", "dry run writes nothing");
  const done = await ws.findReplace([a.id, b.id, c.id], "cat", "dog", { matchCase: true });
  const a2 = await ws.getPage(a.id);
  assert.equal(a2.title, "Alpha dog");
  assert.equal(a2.blocks[0].text, "a dog {{link:cat}} and Cat");
  assert.deepEqual(done.locked, [b.id]);
  assert.equal((await ws.getPage(b.id)).title, "cat");
  assert.equal((await ws.getPage(c.id)).updatedAt, cBefore, "unchanged page keeps updatedAt");
  assert.equal(done.before.length, 1);
});

test("massModifyProps: rename a local property follows callout rules; Global rename changes the definition once", async () => {
  const { ws, repo, a, b } = await setup();
  a.props = [{ id: "p1", name: "status", type: "text", value: "x" }];
  a.autoCallouts = [{ id: "r1", when: { prop: "status", op: "is", value: "x" }, preset: "info", text: "hi" }];
  await ws.savePage(a);
  const r = await ws.massModifyProps([a.id, b.id], { action: "rename", name: "status", newName: "state", label: "State" });
  assert.equal(r.problem, "");
  const a2 = await ws.getPage(a.id);
  assert.equal(a2.props[0].name, "state");
  assert.equal(a2.props[0].label, "State");
  assert.equal(a2.autoCallouts[0].when.prop, "state");
  // Global definition
  const R = await ws.getPage(repo.id);
  R.pageProps = [{ id: "g1", name: "due", type: "text", scope: "repo" }];
  await ws.savePage(R);
  const b2 = await ws.getPage(b.id);
  b2.props = [{ id: "g1", name: "due", type: "text", value: "soon", repo: true }];
  await ws.savePage(b2);
  const g = await ws.massModifyProps([a.id, b.id], { action: "rename", name: "due", newName: "due_on" });
  assert.equal(g.problem, "");
  const R2 = await ws.getPage(repo.id);
  assert.deepEqual(repoDefs(R2).map((d) => d.name), ["due_on"]);
  const eff = effectiveProps(await ws.getPage(b.id), R2);
  assert.equal(eff.find((e) => e.id === "g1").name, "due_on");
  assert.equal(eff.find((e) => e.id === "g1").value, "soon");
});

test("listPages migrates free-text property names without touching updatedAt", async () => {
  const store = createMemoryAdapter();
  const now = 1000;
  await store.set("pages", "r", { id: "r", type: "repo", title: "R", name: "r", parentId: null, createdAt: now, updatedAt: now, pageProps: [{ id: "g", name: "Due date", type: "date", scope: "repo" }] });
  await store.set("pages", "p", { id: "p", type: "doc", title: "P", parentId: "r", createdAt: now + 1, updatedAt: now + 1,
    props: [{ id: "a", name: "Owner Name", type: "text", value: "me" }, { id: "g", name: "Due date", type: "date", value: "2026-01-02", repo: true }],
    autoCallouts: [{ id: "c", when: { prop: "Owner Name", op: "is", value: "me" }, preset: "info", text: "x" }] });
  const ws = createWorkspace(store);
  await ws.listPages();
  const p = await store.get("pages", "p");
  const r = await store.get("pages", "r");
  assert.equal(p.updatedAt, now + 1);
  assert.equal(r.updatedAt, now);
  assert.equal(p.props[0].name, "owner_name");
  assert.equal(p.props[0].label, "Owner Name");
  assert.equal(p.props[0].value, "me");
  assert.equal(r.pageProps[0].name, "due_date");
  assert.equal(r.pageProps[0].label, "Due date");
  assert.equal(effectiveProps(p, r).find((e) => e.id === "g").value, "2026-01-02");
  assert.equal(p.autoCallouts[0].when.prop, "owner_name");
  const snap = JSON.stringify(await store.list("pages"));
  await ws.listPages();
  assert.equal(JSON.stringify(await store.list("pages")), snap, "idempotent");
});
