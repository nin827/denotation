// MCP read extensions (rendered / raw Markdown, metadata, database details, get_reference, get_links,
// evaluate_formula) and the export tool (inline paging, folder writes, JSON round trip), called in-process.
// Every check also makes sure nothing the assistant may not read shows up (markers SECRET-*).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FolderStore } from "../../source/mcp/folder-store.mjs";
import { callTool, TOOLS } from "../../source/mcp/tools.mjs";
import { MARKER } from "../../source/mcp/export.mjs";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { importFiles, base64ToBytes } from "../../source/app/js/vault.js";

const NOW = 1_700_000_000_000;
const SECRETS = ["SECRET-TITLE", "SECRET-BODY", "SECRET-ROW", "SECRET-REPO", "SECRET-CONST", "SECRET-DIARY", "SECRET-SYNC"];
const PERMS = {
  version: 1,
  broad: { read: "no", create: "no", edit: "no", delete: "no" },
  pages: {
    "repo-open": { read: "yes" },
    "doc-secret": { read: "no" },
    "db-secret": { read: "no" },
    "row-eggs": { read: "no" },
    "sync-secret": { read: "no" }
  },
  updatedAt: NOW
};

function fixture(perms = PERMS) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "denotation-mcpx-"));
  const dir = path.join(root, "ws");
  fs.mkdirSync(path.join(dir, "pages"), { recursive: true });
  fs.mkdirSync(path.join(dir, "rows"));
  fs.writeFileSync(path.join(dir, "denotation.json"), JSON.stringify({ app: "denotation", format: "json", version: 1 }));
  const page = (id, type, title, parentId, extra = {}) => ({ id, type, title, parentId, createdAt: NOW + id.length, updatedAt: NOW, ...extra });
  const p = (id, text, extra = {}) => ({ id, type: "p", text, ...extra });
  const pages = [
    page("repo-open", "repo", "Open repo", null, {
      constants: [{ id: "c1", name: "rate", type: "number", value: 1234.5, format: { decimals: 2, thousands: true } }, { id: "c2", name: "launch", type: "date", value: "2029-03-04" }],
      statuses: [{ id: "s1", label: "In review", hue: 210 }],
      termDisplay: "both",
      termCategories: [{ name: "Physics", hue: 120 }],
      terms: [
        { id: "t1", text: "Velocity", abbr: "V", definition: "Speed with a direction, see {{term:t2}}", category: "Physics", level: 2 },
        { id: "t2", text: "Speed", definition: "How fast" },
        { id: "t3", text: "Motion", members: ["t1", "t2"] },
        { id: "t4", text: "Angular velocity", parentId: "t1" }
      ]
    }),
    page("doc-shared", "doc", "Shared notes", "repo-open", {
      icon: "📘", hidden: true, favorite: true,
      props: [{ id: "pr1", name: "Owner", type: "text", value: "Team" }, { id: "pr2", name: "See", type: "page", value: "doc-secret" }],
      blocks: [
        { id: "h", type: "h1", text: "Hello" },
        p("b1", "Rate {{const:c1}} on {{const:c2}}, state {{status:s1}}, term {{term:t1}}: {{tref:t1|description}}."),
        p("b2", "Links {{link:doc-child}} and {{link:doc-secret}} and {{page:doc-secret}}; ref {{bref:doc-child|blk-a}}."),
        p("b3", "Double {{= rate * 2}} and milk {{value:db-groc|Milk|c-qty}} and hidden {{value:db-secret|Plan|s-name}}."),
        p("b4", "{{embed:doc-secret|p|}}"),
        p("b5", "Lookup {{= VALUE(\"Secret base\", \"Plan\", \"name\")}}"),
        { id: "b6", type: "synced", ref: "sync-secret" },
        { id: "b7", type: "preview", dbId: "db-secret", keys: ["Plan"], snapshot: { rows: [{ name: "SECRET-ROW snapshot" }] } }
      ]
    }),
    page("doc-child", "doc", "Child page", "doc-shared", { blocks: [p("blk-a", "Intro text", { alias: "intro" }), { id: "h2x", type: "h2", text: "Part two" }] }),
    page("doc-secret", "doc", "SECRET-TITLE", "repo-open", { blocks: [p("s1b", "SECRET-BODY text {{link:doc-shared}}")] }),
    page("doc-under-secret", "doc", "Under secret", "doc-secret", { blocks: [p("u1", "inherits no")] }),
    page("doc-back", "doc", "Backlinker", "repo-open", { blocks: [p("bl1", "Points at {{link:doc-shared}}")] }),
    page("doc-arch", "doc", "Old archive", "repo-open", { archivedAt: NOW, blocks: [p("a1", "archived words")] }),
    page("doc-trash", "doc", "Old trash", "repo-open", { trashedAt: NOW, blocks: [p("t1b", "trashed words")] }),
    page("sync-secret", "sync", "", "repo-open", { blocks: [p("ss1", "SECRET-SYNC content")] }),
    page("db-groc", "database", "Groceries", "repo-open", {
      views: [{ id: "v1", name: "Big ones", type: "table", filter: { op: "and", rules: [{ col: "c-qty", op: "gt", value: 2 }] }, sorts: [{ col: "c-qty", dir: "desc" }], groupBy: null, hidden: [] }],
      columns: [
        { id: "c-name", name: "Name", type: "text", config: {}, description: "What to buy" },
        { id: "c-qty", name: "Qty", type: "number", config: { min: 0, format: { decimals: 1, suffix: " pcs" } } },
        { id: "c-cost", name: "Cost", type: "formula", config: { expr: "FORMATNUMBER([Qty]*rate, 2, \"$\")" } },
        { id: "c-kind", name: "Kind", type: "select", config: { options: ["Dairy", "Bakery"] } },
        { id: "c-rel", name: "Plan", type: "relation", config: { target: "db-secret" } },
        { id: "c-roll", name: "Plans", type: "rollup", config: { relation: "c-rel", target: "s-name", fn: "show" } }
      ]
    }),
    page("db-secret", "database", "Secret base", "repo-open", { columns: [{ id: "s-name", name: "name", type: "text", config: {} }] }),
    page("repo-hidden", "repo", "SECRET-REPO", null, { constants: [{ id: "hc", name: "hiddenrate", type: "text", value: "SECRET-CONST" }] }),
    page("doc-diary", "doc", "SECRET-DIARY", "repo-hidden", { blocks: [p("d1", "SECRET-DIARY {{link:doc-shared}} {{const:hc}}")] })
  ];
  const rows = [
    { id: "row-milk", dbId: "db-groc", createdAt: NOW, updatedAt: NOW, values: { "c-name": "Milk", "c-qty": 3, "c-cost": 3703.5, "c-kind": "Dairy", "c-rel": [], "c-roll": [] }, blocks: [p("rb", "Milk body {{const:c1}}")] },
    { id: "row-eggs", dbId: "db-groc", createdAt: NOW + 1, updatedAt: NOW, values: { "c-name": "SECRET-ROW eggs", "c-qty": 12 } },
    { id: "row-bread", dbId: "db-groc", createdAt: NOW + 2, updatedAt: NOW, values: { "c-name": "Bread", "c-qty": 1, "c-rel": ["row-plan"], "c-roll": ["SECRET-ROW plan"] } },
    { id: "row-plan", dbId: "db-secret", createdAt: NOW, updatedAt: NOW, values: { "s-name": "SECRET-ROW plan" } }
  ];
  for (const r of pages) fs.writeFileSync(path.join(dir, "pages", `${r.id}.json`), JSON.stringify(r));
  for (const r of rows) fs.writeFileSync(path.join(dir, "rows", `${r.id}.json`), JSON.stringify(r));
  if (perms) fs.writeFileSync(path.join(dir, "permissions.json"), JSON.stringify(perms));
  return { root, dir };
}

async function setup(t, perms, opts) {
  const f = fixture(perms);
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const store = await new FolderStore(f.dir, opts).init();
  const call = async (name, args = {}) => {
    const res = await callTool(store, name, args);
    const text = res.content[0].text;
    for (const m of SECRETS) assert.ok(!text.includes(m), `${name}(${JSON.stringify(args)}) leaked ${m}: ${text.slice(0, 400)}`);
    return { error: !!res.isError, text, data: res.isError ? null : JSON.parse(text) };
  };
  return { ...f, store, call };
}

test("read_page renders chips as text, raw keeps tokens, metadata included", async (t) => {
  const { call } = await setup(t);
  const r = await call("read_page", { id: "doc-shared" });
  const md = r.data.markdown;
  assert.match(md, /Rate 1,234\.50 on 2029-03-04, state In review, term \*\*Velocity \(V\)\*\*: Speed with a direction, see Speed\./);
  assert.match(md, /\[Child page\]\(#page-doc-child\)/);
  assert.match(md, /and \(no access\) and \(no access\); ref @intro/);
  assert.match(md, /Double 2469 and milk 3 and/); // inline formula with the constant; a value chip shows the cell as stored
  assert.match(md, /hidden value:db-secret|hidden Plan/); // unreadable database: the key, not the value
  assert.match(md, /Lookup #REF!/); // VALUE() over an unreadable database
  assert.ok(md.includes("(no access)"), "embed of an unreadable page");
  assert.equal(r.data.hidden, true);
  assert.equal(r.data.favorite, true);
  assert.equal(r.data.icon, "📘");
  assert.deepEqual(r.data.props.map((x) => [x.name, x.text, x.value]), [["owner", "Team", "Team"], ["see", "(no access)", null]]);
  const raw = await call("read_page", { id: "doc-shared", raw: true });
  for (const tok of ["{{const:c1}}", "{{status:s1}}", "{{term:t1}}", "{{link:doc-secret}}", "{{= rate * 2}}", "{{bref:doc-child|blk-a}}"]) assert.ok(raw.data.markdown.includes(tok), tok);
  const row = await call("read_page", { id: "row-milk" });
  assert.match(row.data.markdown, /Milk body 1,234\.50/);
  assert.equal(row.data.createdAt, NOW);
});

test("read_page on a database: column config, views with details, values as text, withheld cells", async (t) => {
  const { call } = await setup(t);
  const plain = await call("read_page", { id: "db-groc" });
  const cols = Object.fromEntries(plain.data.columns.map((c) => [c.name, c]));
  assert.equal(cols.name.description, "What to buy");
  assert.equal(cols.cost.expr, "FORMATNUMBER([qty]*rate, 2, \"$\")");
  assert.deepEqual(cols.qty.number, { min: 0, format: { decimals: 1, suffix: " pcs" } });
  assert.equal(plain.data.views, undefined);
  assert.deepEqual(plain.data.rows.map((r) => r.id), ["row-milk", "row-bread"], "row-level deny");
  const bread = plain.data.rows[1].values;
  assert.deepEqual(bread.plan, []);
  assert.equal(bread.plans, "(no access)");
  const det = await call("read_page", { id: "db-groc", details: true, valuesAs: "text" });
  assert.equal(det.data.views[0].name, "Big ones");
  assert.deepEqual(det.data.columns.find((c) => c.name === "kind").config.options, ["Dairy", "Bakery"]);
  const milk = det.data.rows[0].values;
  assert.equal(milk.qty, "3.0 pcs");
  assert.equal(milk.cost, "$3703.50");
  assert.equal((await call("read_page", { id: "db-groc", valuesAs: "words" })).error, true);
});

test("get_reference: constants, statuses, terms with groups; unreadable repository denied without its title", async (t) => {
  const { call } = await setup(t);
  const ref = await call("get_reference", { id: "doc-child" });
  assert.equal(ref.data.id, "repo-open");
  assert.deepEqual(ref.data.constants.map((c) => [c.name, c.value, c.text]), [["rate", 1234.5, "1,234.50"], ["launch", "2029-03-04", "2029-03-04"]]);
  assert.deepEqual(ref.data.statuses, [{ id: "s1", label: "In review", hue: 210 }]);
  const terms = Object.fromEntries(ref.data.terms.map((x) => [x.id, x]));
  assert.equal(terms.t1.label, "Velocity (V)");
  assert.equal(terms.t1.definition, "Speed with a direction, see Speed");
  assert.equal(terms.t1.level, 2);
  assert.equal(terms.t3.group, true);
  assert.deepEqual(terms.t3.members, ["t1", "t2"]);
  assert.equal(terms.t4.parentId, "t1");
  assert.equal(ref.data.termCategories[0].name, "Physics");
  const all = await call("get_reference", {});
  assert.deepEqual(all.data.repositories.map((r) => r.id), ["repo-open"]);
  const denied = await call("get_reference", { id: "doc-diary" });
  assert.equal(denied.error, true);
  assert.match(denied.text, /permission denied/);
});

test("get_links: outgoing, backlinks only from readable pages, headings and aliases", async (t) => {
  const { call } = await setup(t);
  const l = await call("get_links", { id: "doc-shared" });
  const out = Object.fromEntries(l.data.outgoing.map((x) => [x.id, x]));
  assert.equal(out["doc-child"].title, "Child page");
  assert.equal(out["doc-secret"].access, false);
  assert.equal(out["doc-secret"].title, undefined);
  assert.deepEqual(l.data.backlinks.map((x) => x.id), ["doc-back"]); // not the unreadable secret page or diary
  const child = await call("get_links", { id: "doc-child" });
  assert.deepEqual(child.data.aliases.map((a) => [a.blockId, a.alias]), [["blk-a", "intro"]]);
  assert.deepEqual(child.data.headings.map((h) => h.text), ["Part two"]);
  assert.deepEqual(child.data.backlinks.map((x) => x.id), ["doc-shared"]);
  assert.equal((await call("get_links", { id: "doc-secret" })).error, true);
});

test("evaluate_formula: row context, constants, readable rows only, permission checks", async (t) => {
  const { call } = await setup(t);
  const a = await call("evaluate_formula", { databaseId: "db-groc", rowId: "row-bread", expression: "[Qty] * rate" });
  assert.equal(a.data.value, 1234.5);
  const b = await call("evaluate_formula", { databaseId: "db-groc", expression: "=SUM(ALL([Qty]))" });
  assert.equal(b.data.value, 4, "row-eggs (no read) is left out");
  const f = await call("evaluate_formula", { databaseId: "db-groc", expression: "FORMATNUMBER([Qty], 1)" });
  assert.equal(f.data.value, 3);
  assert.equal(f.data.shown, "3.0");
  const rel = await call("evaluate_formula", { rowId: "row-bread", expression: "[Plan]" });
  assert.ok(!rel.text.includes("SECRET"));
  assert.match((await call("evaluate_formula", { databaseId: "db-secret", expression: "1" })).text, /permission denied/);
  assert.match((await call("evaluate_formula", { rowId: "row-eggs", expression: "1" })).text, /permission denied/);
  const inl = await call("evaluate_formula", { pageId: "doc-child", expression: "rate + 1" });
  assert.equal(inl.data.value, 1235.5);
  const noRepo = await call("evaluate_formula", { expression: "hiddenrate" });
  assert.equal(noRepo.data.ok, false);
  const look = await call("evaluate_formula", { expression: 'VALUE("Groceries", "Milk", "Qty")' });
  assert.equal(look.data.value, 3);
  const bad = await call("evaluate_formula", { databaseId: "db-groc", expression: "[Qty" });
  assert.equal(bad.data.ok, false);
});

const fileMap = (files) => new Map(files.map((f) => [f.path, f.text ?? f.base64]));
async function allInline(call, args) {
  const files = [];
  let cursor;
  let first;
  for (let n = 0; n < 200; n++) {
    const r = await call("export", { ...args, ...(cursor ? { cursor } : {}) });
    assert.equal(r.error, false, r.text);
    first ??= r.data;
    files.push(...r.data.files);
    cursor = r.data.nextCursor;
    if (!cursor) break;
  }
  return { files, first };
}

test("export markdown inline: readable pages only, chips rendered, skipped counted, archived rule", async (t) => {
  const { call } = await setup(t);
  const { files, first } = await allInline(call, {});
  const m = fileMap(files);
  const shared = [...m.keys()].find((k) => k.endsWith("Shared notes.md"));
  assert.ok(shared, [...m.keys()].join(", "));
  assert.match(m.get(shared), /Rate 1,234\.50/);
  assert.match(m.get(shared), /hidden: true/);
  assert.ok([...m.keys()].some((k) => k.endsWith("Groceries.csv")));
  assert.ok(![...m.keys()].some((k) => k.includes("Old archive") || k.includes("Old trash")));
  assert.ok(first.skipped >= 3, JSON.stringify(first));
  assert.match(first.note, /skipped: no permission/);
  const csv = [...m.entries()].find(([k]) => k.endsWith("Groceries.csv"))[1];
  assert.ok(csv.includes("Milk") && csv.includes("Bread") && !csv.includes("eggs"));
  const withArch = await allInline(call, { includeArchived: true });
  assert.ok(withArch.files.some((f) => f.path.includes("Old archive")));
  const csvOnly = await allInline(call, { format: "csv" });
  assert.ok(csvOnly.files.length && csvOnly.files.every((f) => f.path.endsWith(".csv")));
});

test("export scopes: subtree, repository, database, ids; inherited no is skipped", async (t) => {
  const { call } = await setup(t);
  const sub = await allInline(call, { scope: "subtree", id: "doc-shared", format: "json" });
  const ids = sub.files.filter((f) => f.path.startsWith("pages/")).map((f) => f.path).sort();
  assert.deepEqual(ids, ["pages/doc-child.json", "pages/doc-shared.json"]);
  const rec = JSON.parse(sub.files.find((f) => f.path === "pages/doc-shared.json").text);
  assert.equal(rec.blocks.find((b) => b.type === "preview").snapshot, undefined, "snapshot of an unreadable database dropped");
  assert.equal((await call("export", { scope: "subtree", id: "doc-secret" })).error, true);
  const repo = await call("export", { scope: "repository", id: "repo-open", format: "json" });
  assert.ok(!repo.data.files.some((f) => f.path === "pages/doc-under-secret.json"), "a child of an unreadable page inherits no");
  assert.equal((await call("export", { scope: "repository", id: "doc-shared" })).error, true);
  const db = await call("export", { scope: "database", id: "db-groc", format: "json" });
  const rows = db.data.files.filter((f) => f.path.startsWith("rows/")).map((f) => JSON.parse(f.text));
  assert.deepEqual(rows.map((r) => r.id).sort(), ["row-bread", "row-milk"]);
  const bread = rows.find((r) => r.id === "row-bread");
  assert.deepEqual(bread.values["c-rel"], [], "relation ids of unreadable rows dropped");
  assert.equal(bread.values["c-roll"], null, "withheld rollup blank");
  const picked = await call("export", { scope: "ids", ids: ["row-milk", "doc-secret", "nope-1", "doc-child"], format: "json" });
  assert.deepEqual(picked.data.files.map((f) => f.path).sort(), ["denotation.json", "pages/db-groc.json", "pages/doc-child.json", "rows/row-milk.json"]);
  assert.equal(picked.data.skipped, 1);
  assert.equal(picked.data.notFound, 1);
  assert.equal((await call("export", { scope: "ids" })).error, true);
  assert.equal((await call("export", { format: "pdf" })).error, true);
});

test("export inline paging: small pages, cursor continues, stale cursor refused", async (t) => {
  const { call, dir } = await setup(t, { ...PERMS, broad: { read: "yes", create: "no", edit: "no", delete: "no" }, pages: { ...PERMS.pages, "repo-hidden": { read: "no" } } });
  const full = await call("export", { format: "json", maxBytes: 2 * 1024 * 1024 });
  assert.equal(full.data.nextCursor, null);
  const paged = await allInline(call, { format: "json", maxBytes: 16384 });
  assert.deepEqual(paged.files.map((f) => f.path), full.data.files.map((f) => f.path));
  // big workspace so a page boundary exists
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, "pages", `bulk-${i}.json`), JSON.stringify({ id: `bulk-${i}`, type: "doc", title: `Bulk ${i}`, parentId: "repo-open", createdAt: NOW + 100 + i, updatedAt: NOW, blocks: [{ id: "x", type: "p", text: "y".repeat(2000) }] }));
  const p1 = await call("export", { format: "json", maxBytes: 16384 });
  assert.ok(p1.data.nextCursor, "more pages");
  assert.ok(p1.data.bytes <= 16384);
  const p2 = await call("export", { format: "json", maxBytes: 16384, cursor: p1.data.nextCursor });
  assert.equal(p2.data.from, p1.data.files.length);
  fs.writeFileSync(path.join(dir, "pages", "bulk-new.json"), JSON.stringify({ id: "bulk-new", type: "doc", title: "New", parentId: "repo-open", createdAt: NOW, updatedAt: NOW }));
  const stale = await call("export", { format: "json", maxBytes: 16384, cursor: p1.data.nextCursor });
  assert.equal(stale.error, true);
  assert.match(stale.text, /changed/);
  assert.equal((await call("export", { cursor: "zzz" })).error, true);
});

test("export to a folder: outside the workspace only, new/empty/marked folders, overwrite rule, no symlinks", async (t) => {
  const { call, root, dir } = await setup(t);
  const out = path.join(root, "out");
  const w = await call("export", { outDir: out });
  assert.equal(w.error, false, w.text);
  assert.ok(w.data.written > 2);
  assert.ok(fs.existsSync(path.join(out, MARKER)));
  const shared = w.data.files.find((f) => f.endsWith("Shared notes.md"));
  assert.match(fs.readFileSync(path.join(out, shared), "utf8"), /Rate 1,234\.50/);
  for (const f of w.data.files) assert.ok(!path.relative(out, path.join(out, f)).startsWith(".."));
  const again = await call("export", { outDir: out });
  assert.equal(again.error, true);
  assert.match(again.text, /already exist/);
  const over = await call("export", { outDir: out, overwrite: true });
  assert.equal(over.error, false, over.text);
  assert.ok(over.data.replaced > 0);
  // inside the workspace (directly, nested, or through a symlink) is refused
  for (const bad of [dir, path.join(dir, "pages"), path.join(dir, "exp-new")]) {
    const r = await call("export", { outDir: bad });
    assert.equal(r.error, true, bad);
    assert.match(r.text, /inside the workspace/);
  }
  assert.ok(!fs.existsSync(path.join(dir, "exp-new")));
  fs.symlinkSync(dir, path.join(root, "ws-link"));
  assert.match((await call("export", { outDir: path.join(root, "ws-link") })).text, /inside the workspace/);
  assert.match((await call("export", { outDir: "relative/dir" })).text, /absolute/);
  // a non-empty folder without the marker
  const busy = path.join(root, "busy");
  fs.mkdirSync(busy);
  fs.writeFileSync(path.join(busy, "keep.txt"), "mine");
  assert.match((await call("export", { outDir: busy })).text, /not empty/);
  assert.equal(fs.readFileSync(path.join(busy, "keep.txt"), "utf8"), "mine");
  // a symlinked folder inside an earlier export is never written through
  const out2 = path.join(root, "out2");
  const first = await call("export", { outDir: out2, scope: "subtree", id: "repo-open" });
  const sub = first.data.files.find((f) => f.includes("/")).split("/")[0];
  fs.rmSync(path.join(out2, sub), { recursive: true });
  const elsewhere = path.join(root, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(out2, sub));
  const viaLink = await call("export", { outDir: out2, scope: "subtree", id: "repo-open", overwrite: true });
  assert.equal(viaLink.error, true);
  assert.match(viaLink.text, /link/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  assert.match((await call("export", { outDir: out, cursor: "1:abcdefabcdef" })).text, /only for inline/);
});

test("export to a folder respects --export-root", async (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const allowed = path.join(f.root, "exports");
  fs.mkdirSync(allowed);
  const store = await new FolderStore(f.dir, { exportRoot: allowed }).init();
  const bad = await callTool(store, "export", { outDir: path.join(f.root, "other") });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /export-root/);
  const ok = await callTool(store, "export", { outDir: path.join(allowed, "x"), format: "csv" });
  assert.equal(ok.isError, undefined, ok.content[0].text);
});

test("export works on a --read-only server and JSON re-imports with the app's importer", async (t) => {
  const { call } = await setup(t, PERMS, { readOnly: true });
  const { files } = await allInline(call, { format: "json", includeArchived: true });
  const ws = createWorkspace(createMemoryAdapter());
  const r = await importFiles(ws, files.map((f) => ({ path: f.path, data: f.text ?? base64ToBytes(f.base64) })));
  assert.equal(r.format, "json");
  const pages = await ws.listPages();
  const ids = pages.map((p) => p.id).sort();
  assert.ok(ids.includes("doc-shared") && ids.includes("doc-arch") && ids.includes("db-groc"));
  assert.ok(!ids.includes("doc-secret") && !ids.includes("repo-hidden") && !ids.includes("doc-trash"));
  assert.deepEqual((await ws.listRows("db-groc")).map((x) => x.id).sort(), ["row-bread", "row-milk"]);
});

test("export is listed for read-only servers and every read tool hides unreadable data for every id", async (t) => {
  const { call, store } = await setup(t);
  assert.ok(TOOLS.find((x) => x.name === "export"));
  const ids = ["repo-open", "doc-shared", "doc-child", "doc-secret", "doc-under-secret", "doc-back", "doc-arch", "doc-trash", "sync-secret", "db-groc", "db-secret", "repo-hidden", "doc-diary", "row-milk", "row-eggs", "row-bread", "row-plan"];
  for (const x of ids) {
    await call("read_page", { id: x });
    await call("read_page", { id: x, raw: true, details: true, valuesAs: "text" });
    await call("get_links", { id: x });
    await call("get_reference", { id: x });
    await call("evaluate_formula", { pageId: x, expression: "1" });
    await call("export", { scope: "subtree", id: x, format: "markdown" });
    await call("export", { scope: "ids", ids: [x], format: "json" });
  }
  for (const format of ["markdown", "json", "csv"]) await allInline(call, { format, includeArchived: true });
  assert.ok(store);
});
