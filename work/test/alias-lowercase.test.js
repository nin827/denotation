// Ticket 034: page aliases are lowercase. planPageAliases (the load-time step in migrateNames), setPageAlias lowercasing,
// and @@Alias in any case still resolving.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planPageAliases, pageAliasesPending, createWorkspace } from "../../source/app/js/workspace.js";
import { parseWikiSyntax, makeTitleResolver } from "../../source/app/js/links.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { ALIAS_RE } from "../../source/app/js/blocks/model.js";

const P = (id, alias, extra = {}) => ({ id, type: "doc", title: id, alias, createdAt: Number(id.replace(/\D/g, "")) || 0, updatedAt: 9, blocks: [], ...extra });

test("capital letters are lowercased; clashes get _2, _3 (oldest first, lowercase ones kept)", () => {
  const plan = planPageAliases([P("p1", "Intro"), P("p2", "intro"), P("p3", "INTRO"), P("p4", "Notes"), P("p5", "ok")]);
  assert.deepEqual([...plan], [["p1", "intro_2"], ["p3", "intro_3"], ["p4", "notes"]]);
});

test("live pages win over trashed ones; repository and database names are avoided; length stays within 32", () => {
  const long = "A".repeat(32);
  const plan = planPageAliases([
    P("p1", "Gone", { trashedAt: 5 }),
    P("p2", "GONE"),
    P("p3", "Sales"),
    { id: "d1", type: "database", name: "sales", title: "Sales", createdAt: 0, columns: [] },
    P("p4", long),
    P("p5", long.toLowerCase())
  ]);
  assert.equal(plan.get("p2"), "gone");
  assert.equal(plan.get("p1"), "gone_2");
  assert.equal(plan.get("p3"), "sales_2");
  assert.equal(plan.get("p4"), `${"a".repeat(30)}_2`);
  assert.equal(plan.has("p5"), false);
  for (const a of plan.values()) assert.match(a, ALIAS_RE);
});

test("repositories and databases (names) and empty aliases are not planned", () => {
  assert.equal(planPageAliases([{ id: "r", type: "repo", alias: "X", createdAt: 1 }, { id: "d", type: "database", alias: "Y", createdAt: 1 }, P("p1", "")]).size, 0);
  // a linked view of a database holds its own alias
  assert.equal(planPageAliases([{ id: "v", type: "database", sourceId: "d", alias: "View", createdAt: 1 }]).get("v"), "view");
});

test("fuzz: plans are unique ignoring case, lowercase, valid and idempotent", () => {
  let seed = 99;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const pool = ["a", "A", "ab", "Ab", "aB", "x_2", "X_2", "x", "X", "b".repeat(32), "B".repeat(32), "b".repeat(30) + "_2"];
  for (let t = 0; t < 300; t++) {
    const pages = Array.from({ length: rnd(10) }, (_, i) => P(`p${i}`, pool[rnd(pool.length)], rnd(4) === 0 ? { trashedAt: 1 } : {}));
    const plan = planPageAliases(pages);
    const after = pages.map((p) => (plan.has(p.id) ? { ...p, alias: plan.get(p.id) } : p));
    const all = after.map((p) => p.alias);
    assert.equal(new Set(all.map((a) => a.toLowerCase())).size, all.length, JSON.stringify(all));
    for (const a of all) {
      assert.equal(a, a.toLowerCase());
      assert.match(a, ALIAS_RE);
    }
    assert.equal(pageAliasesPending(after), false, JSON.stringify(all));
    // live pages that were already lowercase and unique keep their alias
    for (const p of pages) if (!p.trashedAt && p.alias === p.alias.toLowerCase() && pages.filter((o) => !o.trashedAt && o.alias.toLowerCase() === p.alias && o.createdAt < p.createdAt).length === 0) assert.equal(plan.has(p.id), false);
  }
});

test("migration on load: aliases lowercased, updatedAt kept, idempotent; @@Alias still resolves", async () => {
  const store = createMemoryAdapter();
  const pages = [P("p1", "Intro", { updatedAt: 101 }), P("p2", "intro", { updatedAt: 102 }), P("p3", "Notes", { updatedAt: 103 }), P("p4", "plain", { updatedAt: 104 })];
  for (const p of pages) await store.set("pages", p.id, p);
  const ws = createWorkspace(store);
  const list = await ws.listPages();
  const by = (id) => list.find((p) => p.id === id);
  assert.equal(by("p1").alias, "intro_2");
  assert.equal(by("p2").alias, "intro");
  assert.equal(by("p3").alias, "notes");
  assert.equal(by("p4").alias, "plain");
  for (const p of pages) assert.equal(by(p.id).updatedAt, p.updatedAt, p.id);
  assert.equal(pageAliasesPending(list), false);
  assert.deepEqual(await ws.listPages(), list);
  // typed references in any case resolve (links.js matches aliases ignoring case)
  const conv = (s) => parseWikiSyntax(s, makeTitleResolver(list), { pages: list }).text;
  assert.equal(conv("see @@NOTES"), "see {{link:p3}}");
  assert.equal(conv("see @@Intro_2"), "see {{link:p1}}");
});

test("setPageAlias stores the alias lowercase", async () => {
  const ws = createWorkspace(createMemoryAdapter());
  const a = await ws.createPage({ type: "doc", title: "A" });
  await ws.setPageAlias(a.id, "  MyPage ");
  assert.equal((await ws.getPage(a.id)).alias, "mypage");
});
