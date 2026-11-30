// Repository name (identifier) and label (title), and the repository home page settings (repo.home).
import test from "node:test";
import assert from "node:assert/strict";
import { rng, seedFor, RUNS, UNICODE } from "./fixtures/fuzz.js";
import {
  toRepoName, isRepoName, repoNameProblem, repoLabelProblem, planRepoNames, migrateRepoNames, withRepoNames, repoNamesPending,
  newRepoName, findRepoByRef, repoHomeOf, cleanRepoHome, setRepoHome, HOME_DEFAULT, NAME_MAX
} from "../../source/app/js/repoNames.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { callTool } from "../../source/mcp/tools.mjs";

const T = 1_700_000_000_000;
const repo = (id, title, extra = {}) => ({ id, type: "repo", title, parentId: null, createdAt: T, updatedAt: T, ...extra });

test("toRepoName: snake_case from the label, ASCII only, no leading digit, empty -> repository", () => {
  const cases = [
    ["My notes", "my_notes"],
    ["  Work   Projects ", "work_projects"],
    ["Café crème", "cafe_creme"],
    ["2026 plans", "r_2026_plans"],
    ["🔥", "repository"],
    ["", "repository"],
    ["Already_ok", "already_ok"],
    ["a".repeat(100), "a".repeat(NAME_MAX)]
  ];
  for (const [label, want] of cases) assert.equal(toRepoName(label), want, label);
});

test("seeded fuzz: labels always give valid, stable names; migration names are unique and deterministic", () => {
  const r = rng(seedFor("repo-names-fuzz"));
  const pieces = ["My notes", "my_notes", "MY_NOTES", "2026", "", " ", "repository", "Café", "🔥", "a-b", "x".repeat(70), ...UNICODE];
  for (let n = 0; n < 300 * RUNS; n++) {
    const label = r.chance(0.5) ? r.pick(pieces) : r.nasty(4);
    const name = toRepoName(label);
    assert.ok(isRepoName(name), JSON.stringify(label));
    assert.equal(toRepoName(name), name);
    const list = Array.from({ length: r.int(1, 8) }, (_, i) => repo(`r${i}`, r.pick(pieces), { createdAt: T + r.int(0, 3), ...(r.chance(0.4) ? { name: r.pick(pieces) } : {}) }));
    const where = `[fuzz seed=${r.seed} case=${n}]`;
    const next = withRepoNames(list);
    const names = next.map((p) => p.name.toLowerCase());
    assert.equal(new Set(names).size, names.length, `unique ${where}`);
    for (const p of next) assert.ok(isRepoName(p.name), `valid ${p.name} ${where}`);
    assert.deepEqual(withRepoNames(r.shuffle(list)).map((p) => [p.id, p.name]).sort(), next.map((p) => [p.id, p.name]).sort(), `deterministic ${where}`);
    assert.equal(repoNamesPending(next), false, where);
  }
});

test("repoNameProblem: shape, required, digits, duplicates ignoring case (self excluded)", () => {
  const pages = [repo("a", "Alpha", { name: "alpha" }), repo("b", "Beta", { name: "Beta" }), { id: "d", type: "doc", title: "x", name: "gamma" }];
  assert.equal(repoNameProblem("gamma", pages), null, "only repositories count");
  assert.equal(repoNameProblem("alpha", pages, "a"), null, "its own name");
  assert.match(repoNameProblem("ALPHA", pages, "b"), /already named "alpha"/);
  assert.match(repoNameProblem("beta", pages), /already named/);
  assert.match(repoNameProblem("", pages), /required/);
  assert.match(repoNameProblem("1abc", pages), /digit/);
  assert.match(repoNameProblem("my notes", pages), /not a valid name/i);
  assert.match(repoNameProblem("é", pages), /not a valid name/i);
  assert.match(repoNameProblem("a".repeat(65), pages), /too long/);
  assert.equal(repoNameProblem("_x9", pages), null);
  assert.equal(repoLabelProblem("Anything goes ✓"), null);
  assert.match(repoLabelProblem("x".repeat(201)), /too long/);
});

test("migration: missing, invalid and duplicate names get one; valid names kept; oldest repository keeps a shared name", () => {
  const pages = [
    repo("new", "Notes", { createdAt: T + 5 }),
    repo("ok", "Whatever", { name: "notes", createdAt: T + 1 }),
    repo("bad", "Work stuff", { name: "work stuff", createdAt: T + 2 }),
    repo("dup", "Other", { name: "NOTES", createdAt: T + 3 }),
    repo("none", "", { createdAt: T + 4 }),
    { id: "doc", type: "doc", title: "Doc", parentId: "ok", createdAt: T }
  ];
  const before = structuredClone(pages);
  assert.equal(repoNamesPending(pages), true);
  const plan = planRepoNames(pages);
  assert.deepEqual(Object.fromEntries(plan), { bad: "work_stuff", dup: "notes_2", none: "repository", new: "notes_3" });
  const changed = migrateRepoNames(pages);
  assert.deepEqual(changed.map((p) => p.id).sort(), ["bad", "dup", "new", "none"]);
  assert.deepEqual(pages, before, "input not changed");
  const next = withRepoNames(pages);
  assert.equal(next.find((p) => p.id === "ok").name, "notes");
  assert.equal(next.find((p) => p.id === "ok"), pages[1], "unchanged pages kept as they are");
  assert.equal(repoNamesPending(next), false);
  assert.equal(migrateRepoNames(next).length, 0, "idempotent");
  // deterministic whatever the list order
  assert.deepEqual(Object.fromEntries(planRepoNames([...pages].reverse())), Object.fromEntries(plan));
  assert.equal(withRepoNames([]).length, 0);
  assert.equal(repoNamesPending(null), false);
});

test("findRepoByRef: id, then name, then name ignoring case, then label", () => {
  const pages = [repo("r1", "Main", { name: "work" }), repo("r2", "Work", { name: "main" })];
  assert.equal(findRepoByRef(pages, "r2").id, "r2");
  assert.equal(findRepoByRef(pages, "work").id, "r1", "the name wins over another repository's label");
  assert.equal(findRepoByRef(pages, "MAIN").id, "r2");
  pages.push(repo("r3", "Library", { name: "lib" }));
  assert.equal(findRepoByRef(pages, "library").id, "r3");
  assert.equal(findRepoByRef(pages, "nope"), null);
  assert.equal(findRepoByRef(pages, ""), null);
});

test("home settings: defaults, cleaning and setRepoHome", () => {
  assert.deepEqual(repoHomeOf({}), { ...HOME_DEFAULT });
  assert.deepEqual(repoHomeOf({ home: { contents: "list", position: "above" } }), { contents: "list", position: "above" });
  assert.deepEqual(repoHomeOf({ home: { contents: "grid", position: 3 } }), { ...HOME_DEFAULT });
  assert.deepEqual(repoHomeOf({ home: ["x"] }), { ...HOME_DEFAULT });
  assert.equal(cleanRepoHome({ contents: "cards", position: "below" }), null);
  assert.equal(cleanRepoHome(null), null);
  assert.deepEqual(cleanRepoHome({ contents: "hidden", position: "below", junk: 1 }), { contents: "hidden" });
  const r = repo("r", "R");
  setRepoHome(r, { contents: "list" });
  assert.deepEqual(r.home, { contents: "list" });
  setRepoHome(r, { position: "above" });
  assert.deepEqual(r.home, { contents: "list", position: "above" });
  setRepoHome(r, { contents: "cards", position: "below" });
  assert.equal("home" in r, false, "back to defaults removes the field");
});

test("workspace: the first page list names repositories once; new and duplicated repositories get unique names; renameRepo", async () => {
  const adapter = createMemoryAdapter();
  await adapter.set("pages", "a", repo("a", "My notes", { createdAt: T }));
  await adapter.set("pages", "b", repo("b", "My Notes", { createdAt: T + 1, blocks: [{ id: "x", type: "p", text: "hi" }] }));
  await adapter.set("pages", "c", repo("c", "Kept", { name: "kept_name", createdAt: T + 2 }));
  let sets = 0;
  const store = { ...adapter, set: async (...a) => { sets++; return adapter.set(...a); } };
  const ws = createWorkspace(store);
  const list = await ws.listPages();
  assert.equal(sets, 2);
  assert.deepEqual(list.map((p) => p.name), ["my_notes", "my_notes_2", "kept_name"]);
  assert.equal(list[0].updatedAt, T, "converted with its updatedAt unchanged (a stale copy must not beat a newer edit elsewhere)");
  assert.equal((await adapter.get("pages", "b")).blocks[0].text, "hi");
  await ws.listPages();
  assert.equal(sets, 2, "a second list saves nothing");
  const made = await ws.createPage({ type: "repo", title: "Kept name" });
  assert.equal(made.name, "kept_name_2");
  const copy = await ws.duplicatePage("c");
  assert.equal(copy.name ?? (await ws.getPage(copy.id)).name, "kept_copy");
  // rename: label free, name validated, label change leaves the name
  await ws.renameRepo("a", { label: "Renamed label" });
  assert.equal((await ws.getPage("a")).name, "my_notes");
  await assert.rejects(ws.renameRepo("a", { name: "MY_NOTES_2" }), /already named/);
  await assert.rejects(ws.renameRepo("a", { name: "bad name" }), /not a valid name/i);
  await ws.renameRepo("a", { label: "L", name: "fresh" });
  const a = await ws.getPage("a");
  assert.deepEqual([a.title, a.name], ["L", "fresh"]);
  await assert.rejects(ws.renameRepo("nope", { name: "x" }), /not found/);
});

function memoryFolder(pages, perms) {
  const state = { pages: structuredClone(pages), rows: [] };
  return {
    state,
    readOnly: false,
    assertWritable() {},
    async load() { return structuredClone(state); },
    async readPermissions() { return perms; },
    async writeRecord(kind, rec) {
      const list = state[kind];
      const i = list.findIndex((x) => x.id === rec.id);
      if (i >= 0) list[i] = structuredClone(rec);
      else list.push(structuredClone(rec));
    },
    async deleteRow() {}
  };
}

test("MCP: repositories show name and label; tools take a repository id, name or label; repo blocks are read", async () => {
  const pages = [
    repo("r1", "Main repo", { blocks: [{ id: "h", type: "h1", text: "Welcome" }, { id: "p", type: "p", text: "Home text" }] }),
    repo("r2", "Second", { name: "second", createdAt: T + 1 }),
    { id: "d1", type: "doc", title: "Doc", parentId: "r1", createdAt: T, updatedAt: T, blocks: [] }
  ];
  const perms = { version: 1, broad: { read: "yes", create: "yes", edit: "yes", delete: "yes" }, pages: {}, updatedAt: 1 };
  const store = memoryFolder(pages, perms);
  const call = async (name, args) => {
    const r = await callTool(store, name, args);
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const listed = await call("list_pages", {});
  const r1 = listed.pages.find((p) => p.id === "r1");
  assert.deepEqual([r1.name, r1.label], ["main_repo", "Main repo"], "a missing name reads derived");
  assert.equal("name" in listed.pages.find((p) => p.id === "d1"), false);
  const read = await call("read_page", { id: "main_repo" });
  assert.equal(read.id, "r1");
  assert.equal(read.label, "Main repo");
  assert.match(read.markdown, /# Welcome/);
  assert.match(read.markdown, /Home text/);
  assert.equal((await call("read_page", { id: "Second" })).id, "r2", "by label");
  assert.equal((await call("get_reference", { id: "second" })).name, "second");
  const made = await call("create_page", { title: "Child", parentId: "second" });
  assert.equal(store.state.pages.find((p) => p.id === made.created.id).parentId, "r2");
  const nr = await call("create_page", { title: "Main repo", type: "repo" });
  assert.equal(store.state.pages.find((p) => p.id === nr.created.id).name, "main_repo_2");
  const named = await call("create_page", { title: "X", type: "repo", name: "x_repo" });
  assert.equal(store.state.pages.find((p) => p.id === named.created.id).name, "x_repo");
  const dup = await callTool(store, "create_page", { title: "Y", type: "repo", name: "SECOND" });
  assert.equal(dup.isError, true);
  const bad = await callTool(store, "read_page", { id: "no such repo" });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /not a valid Denotation id/);
});
