// MCP rendering of {{cref}} / {{pref}} technical references: values, "(no access)" for unreadable targets, token fallback for
// deleted ones, and the same text in exports (PRE_KINDS).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FolderStore } from "../../source/mcp/folder-store.mjs";
import { callTool } from "../../source/mcp/tools.mjs";

const NOW = 1_700_000_000_000;
const page = (id, type, title, parentId, extra = {}) => ({ id, type, title, parentId, createdAt: NOW, updatedAt: NOW, ...extra });
const BODY = "col {{cref:db-open|c1|description}} / {{cref:db-open|c1|name}} / {{cref:db-open|c1|label}} / secret {{cref:db-secret|s1|description}} / gone {{cref:db-gone|c9|name}} / "
  + "prop {{pref:doc-open|p1}} / secret {{pref:doc-secret|p2}} / gone {{pref:doc-gone|p3}} / badprop {{pref:doc-open|zz}}";

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "denotation-mcpr-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "ws");
  fs.mkdirSync(path.join(dir, "pages"), { recursive: true });
  fs.mkdirSync(path.join(dir, "rows"));
  fs.writeFileSync(path.join(dir, "denotation.json"), JSON.stringify({ app: "denotation", format: "json", version: 1 }));
  const pages = [
    page("repo-open", "repo", "Open repo", null),
    page("doc-open", "doc", "Open doc", "repo-open", { props: [{ id: "p1", name: "Status", type: "text", value: "Draft" }], blocks: [{ id: "b1", type: "p", text: BODY }] }),
    page("db-open", "database", "Open db", "repo-open", { columns: [{ id: "c1", name: "price", label: "Unit price", type: "number", config: {}, description: "In euro" }] }),
    page("db-secret", "database", "SECRET-DB", "repo-open", { columns: [{ id: "s1", name: "x", type: "text", config: {}, description: "SECRET-DESC" }] }),
    page("doc-secret", "doc", "SECRET-DOC", "repo-open", { props: [{ id: "p2", name: "Owner", type: "text", value: "SECRET-PROP" }], blocks: [] })
  ];
  for (const r of pages) fs.writeFileSync(path.join(dir, "pages", `${r.id}.json`), JSON.stringify(r));
  fs.writeFileSync(path.join(dir, "permissions.json"), JSON.stringify({ version: 1, broad: { read: "no", create: "no", edit: "no", delete: "no" }, pages: { "repo-open": { read: "yes" }, "db-secret": { read: "no" }, "doc-secret": { read: "no" } }, updatedAt: NOW }));
  const store = await new FolderStore(dir).init();
  return async (name, args = {}) => {
    const res = await callTool(store, name, args);
    return { error: !!res.isError, text: res.content[0].text, data: res.isError ? null : JSON.parse(res.content[0].text) };
  };
}

test("read_page renders cref / pref: values, no access, deleted targets", async (t) => {
  const call = await setup(t);
  const r = await call("read_page", { id: "doc-open" });
  assert.equal(r.error, false, r.text);
  assert.match(r.data.markdown, /col In euro \/ price \/ Unit price \/ secret \(no access\) \/ gone Column \/ prop Draft \/ secret \(no access\) \/ gone Page property \/ badprop Page property/);
  for (const m of ["SECRET-DESC", "SECRET-PROP", "SECRET-DB", "SECRET-DOC"]) assert.ok(!r.text.includes(m), m);
  const raw = await call("read_page", { id: "doc-open", raw: true });
  assert.ok(raw.data.markdown.includes("{{cref:db-open|c1|label}}") && raw.data.markdown.includes("{{pref:doc-open|p1}}"));
});
test("export pre-renders cref / pref like read_page", async (t) => {
  const call = await setup(t);
  const r = await call("export", {});
  assert.equal(r.error, false, r.text);
  const f = r.data.files.find((x) => x.path.endsWith("Open doc.md"));
  assert.ok(f, r.data.files.map((x) => x.path).join(", "));
  assert.match(f.text, /col In euro \/ price \/ Unit price \/ secret \(no access\)/);
  assert.ok(!f.text.includes("{{cref") && !f.text.includes("{{pref"), f.text);
  assert.ok(!r.text.includes("SECRET-DESC") && !r.text.includes("SECRET-PROP"));
});
