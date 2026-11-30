import { test } from "node:test";
import assert from "node:assert/strict";
import * as G from "../../source/app/js/groups.js";
import { massProp, propChoices } from "../../source/app/js/massProps.js";
import { matchingCallouts, newRule } from "../../source/app/js/autoCallouts.js";
import { graphNodes } from "../../source/app/js/graph/workspaceLinks.js";
import { matches } from "../../source/app/js/graph/style.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { effectiveProps } from "../../source/app/js/repoProps.js";

const mk = () => {
  const repo = { id: "r", type: "repo", title: "R" };
  const pages = [
    repo,
    { id: "a", type: "doc", title: "A", parentId: "r", blocks: [] },
    { id: "a1", type: "doc", title: "A1", parentId: "a", blocks: [] },
    { id: "a2", type: "doc", title: "A2", parentId: "a", blocks: [], locked: true },
    { id: "b", type: "doc", title: "B", parentId: "r", blocks: [] },
    { id: "d", type: "database", title: "D", parentId: "r", columns: [] },
    { id: "gone", type: "doc", title: "Gone", parentId: "a", trashedAt: 5, blocks: [] },
    { id: "s", type: "sync", title: "S", blocks: [] }
  ];
  return { repo, pages };
};

test("groups: create, rename, colour, unique names, delete", () => {
  const { repo, pages } = mk();
  const g = G.createGroup(repo, "  Work  ", "blue");
  assert.equal(g.name, "Work");
  assert.equal(repo.groups[0].color, "blue");
  assert.throws(() => G.createGroup(repo, "work"), /already exists/);
  assert.throws(() => G.createGroup(repo, "  "), /name/);
  const g2 = G.createGroup(repo, "Home", "nope");
  assert.equal(g2.color, undefined);
  assert.throws(() => G.renameGroup(repo, g2.id, "WORK"), /already exists/);
  G.renameGroup(repo, g2.id, "House");
  G.setGroupColor(repo, g2.id, "green");
  assert.equal(G.repoGroups(repo)[1].color, "green");
  G.setGroupColor(repo, g2.id, null);
  assert.equal("color" in G.repoGroups(repo)[1], false);
  assert.equal(G.renameGroup(repo, "missing", "x"), null);
  const [a, b] = [pages[1], pages[4]];
  G.addMember(a, g.id);
  G.addMember(b, g.id);
  const changed = G.deleteGroup(repo, pages, g.id);
  assert.deepEqual(changed.map((p) => p.id).sort(), ["a", "b"]);
  assert.equal(a.groups, undefined);
  assert.deepEqual(repo.groups.map((x) => x.name), ["House"]);
  G.deleteGroup(repo, pages, g2.id);
  assert.equal(repo.groups, undefined);
});

test("groups: membership applies to plain pages and databases only", () => {
  const { repo, pages } = mk();
  const g = G.createGroup(repo, "G");
  assert.equal(G.addMember(pages[1], g.id), true);
  assert.equal(G.addMember(pages[1], g.id), false);
  assert.equal(G.addMember(pages[5], g.id), true);
  assert.equal(G.addMember(repo, g.id), false);
  assert.equal(G.addMember(pages.at(-1), g.id), false);
  assert.equal(G.addMember({ id: "row", dbId: "d", type: "doc" }, g.id), false);
  assert.deepEqual(G.members(pages, repo, g.id).map((p) => p.id), ["a", "d"]);
  assert.equal(G.removeMember(pages[1], g.id), true);
  assert.equal(G.removeMember(pages[1], g.id), false);
  assert.deepEqual(G.members(pages, repo, "unknown"), []);
});

test("groups: dangling ids are ignored and can be cleaned", () => {
  const { repo, pages } = mk();
  const g = G.createGroup(repo, "G");
  pages[1].groups = [g.id, "gone-id", 5, null];
  assert.deepEqual(G.groupNamesOf(pages[1], repo), ["G"]);
  assert.equal(G.cleanMembership(pages[1], repo), true);
  assert.deepEqual(pages[1].groups, [g.id]);
  assert.equal(G.cleanMembership(pages[1], repo), false);
  // a bad repo list never throws
  assert.deepEqual(G.repoGroups({ groups: [null, { id: "x" }, { id: "y", name: "" }, { id: "y", name: "Y", color: "zzz" }] }), [{ id: "y", name: "Y" }]);
  // a trashed member and one in another repository do not show
  const other = { id: "r2", type: "repo" };
  const far = { id: "f", type: "doc", parentId: "r2", groups: [g.id] };
  pages[2].groups = [g.id];
  pages[6].groups = [g.id];
  assert.deepEqual(G.members([...pages, other, far], repo, g.id).map((p) => p.id).sort(), ["a", "a1"]);
});

test("groups: folderMembers is the page plus sub-pages (no trashed, no sync, no rows)", () => {
  const { pages } = mk();
  assert.deepEqual(G.folderMembers(pages, "a").map((p) => p.id), ["a", "a1", "a2"]);
  assert.deepEqual(G.folderMembers(pages, "b").map((p) => p.id), ["b"]);
  assert.deepEqual(G.folderMembers(pages, "nope"), []);
});

test("groups: a copied repository keeps its group ids, and the copy is independent", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const page = await ws.createPage({ type: "doc", title: "P", parentId: repo.id });
  const g = await ws.addGroup(repo.id, "Team", "red");
  await ws.setPageGroup(page.id, g.id, true);
  const copy = await ws.duplicatePage(repo.id);
  const all = await ws.listPages();
  const pcopy = all.find((p) => p.parentId === copy.id);
  assert.deepEqual(G.groupNamesOf(pcopy, copy), ["Team"]);
  await ws.renameGroup(copy.id, g.id, "Crew");
  assert.deepEqual(G.groupNamesOf(await ws.getPage(page.id), await ws.getPage(repo.id)), ["Team"]);
  assert.deepEqual(G.groupNamesOf(await ws.getPage(pcopy.id), await ws.getPage(copy.id)), ["Crew"]);
  // deleting the group removes it from the pages
  assert.equal(await ws.removeGroup(repo.id, g.id), true);
  assert.equal((await ws.getPage(page.id)).groups, undefined);
  assert.equal((await ws.getPage(repo.id)).groups, undefined);
  assert.equal(await ws.setPageGroup(page.id, g.id, false), false);
});

const base = (extra = {}) => ({ name: "Status", type: "select", mode: "set", overwrite: false, value: "Done", options: ["Todo"], ...extra });
const sel = (v, opts = ["Todo", "Done"]) => ({ id: "p1", name: "Status", type: "select", options: opts, value: v });

test("mass set: only where empty vs overwrite", () => {
  const repo = { id: "r", type: "repo" };
  const pages = [
    { id: "a", type: "doc", parentId: "r", props: [sel("Todo")] },
    { id: "b", type: "doc", parentId: "r", props: [sel(null)] },
    { id: "c", type: "doc", parentId: "r" },
    { id: "d", type: "database", parentId: "r", columns: [] }
  ];
  let r = massProp(pages, repo, base());
  const st = (id) => r.items.find((i) => i.page.id === id);
  assert.equal(st("a").status, "has");
  assert.equal(st("b").next.props[0].value, "Done");
  assert.equal(st("c").next.props[0].name, "status", "a typed name becomes an identifier");
  assert.equal(st("c").next.props[0].label, "Status", "the typed text is the label");
  assert.equal(st("c").next.props[0].value, "Done");
  assert.deepEqual(st("c").next.props[0].options, ["Todo", "Done"]);
  assert.equal(r.changes, 3);
  assert.equal(r.skipped.has, 1);
  assert.equal(pages[2].props, undefined, "the input is not mutated");
  r = massProp(pages, repo, base({ overwrite: true }));
  assert.equal(st("a").next.props[0].value, "Done");
  assert.equal(r.changes, 4);
  // same value: nothing to do
  r = massProp([{ id: "x", type: "doc", props: [sel("Done")] }], repo, base({ overwrite: true }));
  assert.equal(r.changes, 0);
});

test("mass set: remove, locked pages, type mismatch", () => {
  const repo = { id: "r", type: "repo" };
  const pages = [
    { id: "a", type: "doc", props: [sel("Todo")] },
    { id: "b", type: "doc", locked: true, props: [sel("Todo")] },
    { id: "c", type: "doc", props: [{ id: "p9", name: "status", type: "text", value: "x" }] },
    { id: "d", type: "doc", props: [{ id: "p8", name: "Other", type: "text", value: "x" }] }
  ];
  let r = massProp(pages, repo, { name: "Status", type: "select", mode: "remove" });
  assert.equal(r.items.find((i) => i.page.id === "a").next.props, undefined);
  assert.equal(r.items.find((i) => i.page.id === "b").status, "locked");
  assert.equal(r.skipped.locked, 1);
  assert.equal(r.items.find((i) => i.page.id === "d").status, "same");
  assert.equal(r.changes, 2);
  r = massProp(pages, repo, base({ overwrite: true }));
  assert.equal(r.items.find((i) => i.page.id === "c").status, "type");
  assert.equal(r.items.find((i) => i.page.id === "b").status, "locked");
  assert.equal(r.items.find((i) => i.page.id === "d").next.props.length, 2);
});

test("mass set: repo-wide and linked properties write value entries, definitions stay", () => {
  const repo = { id: "r", type: "repo", pageProps: [{ id: "w1", name: "Level", type: "number", scope: "repo" }, { id: "l1", name: "Team", type: "text", scope: "linked" }] };
  const pages = [
    { id: "a", type: "doc", parentId: "r" },
    { id: "b", type: "doc", parentId: "r", props: [{ id: "w1", name: "Level", type: "number", value: 2, repo: true }] },
    { id: "c", type: "doc", parentId: "r", props: [{ id: "l1", name: "Team", type: "text", value: "", repo: true }] }
  ];
  let r = massProp(pages, repo, { name: "level", type: "number", mode: "set", overwrite: false, value: "5" });
  assert.equal(effectiveProps(r.items[0].next, repo)[0].value, 5);
  assert.equal(r.items[1].status, "has");
  r = massProp(pages, repo, { name: "Level", type: "number", mode: "set", overwrite: true, value: 7 });
  assert.equal(effectiveProps(r.items[1].next, repo)[0].value, 7);
  assert.equal(repo.pageProps.length, 2);
  r = massProp(pages, repo, { name: "Team", type: "text", mode: "set", overwrite: false, value: "X" });
  assert.equal(r.items[0].status, "not-shared");
  assert.equal(r.items[2].next.props[0].value, "X");
  assert.equal(r.skipped.notShared, 2); // a and b do not hold the linked property
  r = massProp(pages, repo, { name: "Level", type: "number", mode: "remove" });
  assert.equal(r.items[1].next.props, undefined);
  assert.equal(r.items[0].status, "same");
  assert.deepEqual(propChoices(pages, repo).map((c) => c.name), ["Level", "Team"]);
});

test("mass set through the workspace: saves changed pages, skips locked, dry run writes nothing", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const repo = await ws.createPage({ type: "repo", title: "R" });
  const a = await ws.createPage({ type: "doc", title: "A", parentId: repo.id });
  const b = await ws.createPage({ type: "doc", title: "B", parentId: repo.id });
  b.locked = true;
  await ws.savePage(b);
  const spec = { name: "Note", type: "text", mode: "set", overwrite: false, value: "hi" };
  const dry = await ws.massSetProps([a.id, b.id], spec, { dryRun: true });
  assert.deepEqual([dry.total, dry.changes, dry.skipped.locked], [2, 1, 1]);
  assert.equal((await ws.getPage(a.id)).props, undefined);
  const done = await ws.massSetProps([a.id, b.id], spec);
  assert.equal(done.changes, 1);
  assert.equal((await ws.getPage(a.id)).props[0].value, "hi");
  assert.equal((await ws.getPage(b.id)).props, undefined);
});

test("group callouts: page rules first, then every group's rules, once each", () => {
  const { repo, pages } = mk();
  const g1 = G.createGroup(repo, "One");
  const g2 = G.createGroup(repo, "Two");
  const r1 = newRule("Status", "is", "Todo", "info", "from one");
  const r2 = newRule("Status", "is", "Todo", "warning", "from two");
  G.setGroupRules(repo, g1.id, [r1]);
  G.setGroupRules(repo, g2.id, [r2, newRule("Status", "is", "Never", "info", "no")]);
  const a = pages[1];
  const a1 = pages[2];
  a.autoCallouts = [newRule("Status", "is", "Todo", "info", "own")];
  G.addMember(a, g2.id);
  G.addMember(a, g1.id); // listed in the other order: repo order decides
  const props = new Map([["status", { type: "select", value: "Todo", text: "Todo" }]]);
  const chain = [a1, a, repo]; // a sub-page: the nearest rules come from its parent, the group from the parent too
  const texts = (c) => matchingCallouts(c, props, undefined, G.groupRuleHolders(c)).map((x) => x.rule.text);
  assert.deepEqual(texts(chain), ["own", "from one", "from two"]);
  const b = pages[4];
  assert.deepEqual(texts([b, repo]), []);
  G.addMember(b, g1.id);
  assert.deepEqual(texts([b, repo]), ["from one"]);
  // no repository in the chain: no groups
  assert.deepEqual(G.chainGroups([a]), []);
  // without group holders the old behaviour is unchanged
  assert.deepEqual(matchingCallouts([a], props).map((x) => x.rule.text), ["own"]);
  // a row of a grouped database
  const d = pages[5];
  G.addMember(d, g1.id);
  assert.deepEqual(texts([{ id: "row1", dbId: "d" }, d, repo]), ["from one"]);
});

test("graph: group condition and node group names", () => {
  const { repo, pages } = mk();
  const g = G.createGroup(repo, "Team A");
  G.addMember(pages[1], g.id);
  pages[2].groups = ["stale-id"];
  const nodes = graphNodes(pages, []);
  const n = nodes.find((x) => x.id === "a");
  assert.deepEqual(n.groups, ["Team A"]);
  assert.equal(nodes.find((x) => x.id === "a1").groups, undefined);
  assert.equal(matches(n, { field: "group", op: "is", value: "team a" }), true);
  assert.equal(matches(n, { field: "group", op: "is", value: "other" }), false);
  assert.equal(matches(n, { field: "group", op: "notEmpty" }), true);
  assert.equal(matches(nodes.find((x) => x.id === "b"), { field: "group", op: "empty" }), true);
  assert.equal(matches(nodes.find((x) => x.id === "b"), { field: "group", op: "isNot", value: "Team A" }), true);
});
