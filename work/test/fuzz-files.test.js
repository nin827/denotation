// Seeded fuzz and regression tests for every path where bytes from outside become app data: JSON / Markdown / CSV
// import (vault.js, csv.js), ZIP reading (zip.js) and storage locations written by other devices or apps (layoutIo.js,
// folder.js). Expected everywhere: no crash or freeze, nothing executed, good data kept when one file is bad (the bad one
// is skipped and named with a reason), and a file the app couldn't parse is never overwritten.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzz, PROTO_JSON, XSS, protoSnapshot, assertNoPollution } from "./fixtures/fuzz.js";
import { importFiles, readMarkdownFile, validPage, validRow, fromJsonFiles, MAX_JSON_DEPTH } from "../../source/app/js/vault.js";
import { parseCsv, tableFromCsv, CSV_MAX_COLUMNS } from "../../source/app/js/csv.js";
import { readZip, createZip } from "../../source/app/js/zip.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createFolderAdapter } from "../../source/app/js/adapters/folder.js";
import { createLocationRegistry, memoryHandles } from "../../source/app/js/adapters/locations.js";
import { fakeFs } from "./fixtures/fake-fs.js";

const enc = new TextEncoder();
const T0 = 1_700_000_000_000;
const ws = () => createWorkspace(createMemoryAdapter());
/** Run fn and fail when it takes longer than ms (the quadratic / cubic regexes this file guards against take minutes). */
async function fast(label, ms, fn) {
  const t = performance.now();
  const out = await fn();
  const took = performance.now() - t;
  assert.ok(took < ms, `${label} took ${took.toFixed(0)} ms (limit ${ms} ms)`);
  return out;
}
const deep = (n) => `${"[".repeat(n)}${"]".repeat(n)}`;

// ---------- Markdown import: no freeze on adversarial text ----------
test("readMarkdownFile: a heading line with a long run of spaces is read in linear time", async () => {
  // was cubic: /^\s*# +(.+?)\s*#*\s*(?:\n|$)/ took 14 s for 4,000 spaces
  for (const s of ["# a" + " ".repeat(200000) + "b", "# " + "# ".repeat(100000), "#" + " ".repeat(200000), "# " + "#".repeat(200000) + " x"]) {
    await fast("h1", 1000, () => readMarkdownFile("a.md", s));
  }
  assert.equal(readMarkdownFile("a.md", "# Title ##\nbody").title, "Title");
  assert.equal(readMarkdownFile("a.md", "# C#\nbody").title, "C#");
  assert.equal(readMarkdownFile("a.md", "\n\n#   Spaced   \nbody").title, "Spaced");
  assert.equal(readMarkdownFile("a.md", "# Title\nbody").body, "body");
  assert.equal(readMarkdownFile("note.md", "#    \nbody").title, "note", "an empty heading falls back to the file name");
});

test("readMarkdownFile: long front-matter keys don't freeze the import", async () => {
  const lines = ["a" + " ".repeat(200000) + "b", "a" + " ".repeat(200000) + "!: x", "k" + " -".repeat(100000) + ":", "x".repeat(300000)];
  for (const l of lines) await fast("front matter", 1500, () => readMarkdownFile("a.md", `---\n${l}\n---\nbody`));
  const r = readMarkdownFile("a.md", "---\ntitle: T\nDue date: 2026-01-02\nstatus: open\n---\nbody");
  assert.equal(r.title, "T");
  assert.deepEqual(r.props.map((p) => p.label ?? p.name), ["Due date", "status"]);
});

test("Markdown import: bracket, link and image runs import in linear time", async () => {
  const bodies = [
    "[".repeat(300000),
    "[[".repeat(150000),
    "x[[a|".repeat(60000),
    "![\n".repeat(100000),
    "![[\n".repeat(80000),
    "[a](b ".repeat(50000),
    "[a](b".repeat(60000),
    "[a](".repeat(75000),
    "](".repeat(150000),
    "[a](b \"".repeat(40000)
  ];
  for (const body of bodies) {
    const r = await fast(`import ${JSON.stringify(body.slice(0, 8))}`, 4000, () => importFiles(ws(), [{ path: "a.md", data: enc.encode(body) }]));
    assert.equal(r.pages, 1);
  }
});

test("Markdown import: links between imported pages still resolve", async () => {
  const w = ws();
  const r = await importFiles(w, [
    { path: "V/One.md", data: "# One\n\nSee [two](Two.md), [[Two]], [[Two|alias]] and x[[Two]].\n\n![[pic.png]]" },
    { path: "V/Two.md", data: "# Two\n\n[back](./One.md \"title\")" },
    { path: "V/pic.png", data: new Uint8Array([137, 80, 78, 71]) }
  ]);
  assert.equal(r.pages, 2);
  const pages = await w.listPages();
  const one = pages.find((p) => p.title === "One");
  const two = pages.find((p) => p.title === "Two");
  const text = one.blocks.map((b) => b.text ?? b.src ?? "").join("\n");
  assert.match(text, new RegExp(`\\[two\\]\\(#page-${two.id}\\)`));
  assert.match(text, new RegExp(`\\{\\{link:${two.id}\\}\\}`));
  assert.match(text, new RegExp(`\\[alias\\]\\(#page-${two.id}\\)`));
  assert.match(text, new RegExp(`\\{\\{xlink:${two.id}\\}\\}`));
  assert.ok(one.blocks.some((b) => b.type === "image" && b.src.startsWith("data:image/png;base64,")));
  assert.ok(two.blocks.some((b) => b.type === "page" && b.ref === one.id), "a line that is only a link becomes a page link block");
});

test("Markdown import: unclosed fences, brackets, {{ tokens and $$ math never throw", async () => {
  const bits = ["```", "```js", "$$", "$x", "{{", "{{link:", "{{img:javascript:alert(1)|1|1|x}}", "[[", "](", "<details>", "<summary>", "</details>", "| a |", "|---|", "> ", "- [ ", "---", "\\", "\u0000", "\ud800", ...XSS.slice(0, 10)];
  await fuzz("files-md-unclosed", 150, async (r) => {
    const body = Array.from({ length: r.int(1, 40) }, () => r.pick(bits) + (r.chance(0.5) ? r.text(8) : "")).join(r.pick(["\n", "\r\n", "\r", "", " "]));
    const w = ws();
    const out = await importFiles(w, [{ path: `${r.id()}.md`, data: r.chance(0.5) ? enc.encode(body) : body }]);
    assert.equal(out.pages, 1);
    for (const p of await w.listPages()) assert.doesNotThrow(() => JSON.stringify(p));
  });
});

// ---------- CSV ----------
test("CSV: a very wide header is read fast and refused clearly over the column limit", async () => {
  // was quadratic: 2,000 equal header names took 160 ms, 20,000 took ~15 s
  const wide = (n) => `${"a,".repeat(n)}a\n${"1,".repeat(n)}1`;
  const t = await fast("csv 900 cols", 1000, () => tableFromCsv(parseCsv(wide(CSV_MAX_COLUMNS - 1))));
  assert.equal(t.columns.length, CSV_MAX_COLUMNS);
  assert.equal(new Set(t.columns.map((c) => c.name.toLowerCase())).size, CSV_MAX_COLUMNS, "names stay unique");
  assert.equal(t.columns[1].name, "a 2");
  await fast("csv 200k cols", 3000, () => assert.throws(() => tableFromCsv(parseCsv(wide(200000))), /Too many columns \(200001\)\. The limit is \d+\./));
  await assert.rejects(ws().importCsv({ text: wide(5000) }), /Too many columns/);
});

test("CSV: unclosed quotes, mixed line endings and huge fields parse without throwing", async () => {
  const bits = ['"', '""', ",", ";", "\t", "|", "\r", "\n", "\r\n", "a", "=1+1", "-2", "@x", "\ufeff", "x".repeat(1000)];
  await fuzz("files-csv", 400, (r) => {
    const text = Array.from({ length: r.int(0, 60) }, () => r.pick(bits)).join("");
    const grid = parseCsv(text);
    assert.ok(Array.isArray(grid));
    for (const row of grid) for (const c of row) assert.equal(typeof c, "string");
    tableFromCsv(grid);
  });
  assert.deepEqual(parseCsv('a,b\n"open,1\n2,3'), [["a", "b"], ["open,1\n2,3"]], "an unclosed quote keeps the rest as one cell");
});

// ---------- JSON backup import ----------
test("validPage / validRow refuse records nested deeper than MAX_JSON_DEPTH (they break JSON.stringify and sync)", () => {
  const deepPage = JSON.parse(`{"id":"p1","type":"doc","title":"x","blocks":[],"junk":${deep(MAX_JSON_DEPTH + 5)}}`);
  assert.equal(validPage(deepPage), false);
  assert.equal(validRow(JSON.parse(`{"id":"r1","dbId":"d","values":{"c":${deep(MAX_JSON_DEPTH + 5)}}}`)), false);
  assert.equal(validPage(JSON.parse(`{"id":"p1","type":"doc","blocks":[],"x":${deep(50)}}`)), true);
  // a really deep one (JSON.parse copes, the recursive walkers would not)
  assert.equal(validPage(JSON.parse(`{"id":"p1","type":"doc","blocks":[],"x":${deep(100000)}}`)), false);
});

/** A random damaged version of a good JSON text. */
function damage(r, text) {
  switch (r.int(0, 11)) {
    case 0: return text.slice(0, r.int(0, text.length - 1)); // truncated (missing } or ])
    case 1: return text + r.pick(["}", "]", "garbage", "\u0000", ",", "{}"]); // trailing garbage
    case 2: return `\ufeff${text}`; // BOM: fine
    case 3: return "";
    case 4: return r.pick(["[]", "null", "1", '"x"', "true", "[{}]"]); // wrong type
    case 5: return text.replace(/"updatedAt":\s*\d+/, `"updatedAt":"${r.int(0, 9)}"`); // a string for a number: fine
    case 6: return text.replace(/^\{/, `{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},`);
    case 7: return text.replace(/^\{/, `{"junk":${deep(r.int(600, 5000))},`);
    case 8: return text.replace(/"id":\s*"[^"]*"/, `"id":"${r.pick(["other", "../x", "", "a b"])}"`); // id doesn't match the file name
    case 9: return text.replace(/^\{/, `{"big":"${"x".repeat(r.int(1000, 300000))}",`); // huge string: fine
    case 10: return r.pick(PROTO_JSON);
    default: return text;
  }
}

test("JSON backup import: damaged records are skipped and named with a reason; the good ones are kept", async () => {
  const before = protoSnapshot();
  await fuzz("files-json-import", 60, async (r) => {
    const n = r.int(1, 8);
    const files = [{ path: "denotation.json", data: JSON.stringify({ app: "denotation", format: "json", version: 1 }) }];
    const expect = new Set();
    const bad = new Set();
    for (let i = 0; i < n; i++) {
      const id = `p${i}`;
      const good = JSON.stringify({ id, type: "doc", title: `T${i}`, parentId: null, createdAt: T0, updatedAt: T0 + i, blocks: [] });
      const text = damage(r, good);
      const path = `pages/${id}.json`;
      files.push({ path, data: r.chance(0.5) ? enc.encode(text) : text });
      let parsed = null;
      try {
        parsed = JSON.parse(text.replace(/^\ufeff/, ""));
      } catch {
        // damaged
      }
      if (parsed && validPage(parsed) && parsed.id === id) expect.add(id);
      else bad.add(path);
    }
    const w = ws();
    const out = await importFiles(w, files);
    assert.equal(out.format, "json");
    const got = new Set((await w.listPages()).map((p) => p.id));
    assert.deepEqual([...got].sort(), [...expect].sort());
    assert.equal(out.skipped, bad.size);
    assert.deepEqual(out.skippedFiles.map((s) => s.path).sort(), [...bad].sort());
    for (const s of out.skippedFiles) assert.ok(typeof s.reason === "string" && s.reason.length > 5, s.reason);
    for (const p of await w.listPages()) assert.doesNotThrow(() => JSON.stringify(p));
  });
  assertNoPollution(before, "json import");
});

test("fromJsonFiles: a BOM is fine; skippedFiles says why each file was left out", () => {
  const ok = JSON.stringify({ id: "a", type: "doc", blocks: [] });
  const r = fromJsonFiles([
    { path: "pages/a.json", data: `\ufeff${ok}` },
    { path: "pages/b.json", data: ok.slice(0, -1) },
    { path: "pages/c.json", data: ok },
    { path: "rows/d.json", data: "[]" }
  ]);
  assert.deepEqual(r.pages.map((p) => p.id), ["a"]);
  assert.deepEqual(r.skippedFiles.map((s) => s.path), ["pages/b.json", "pages/c.json", "rows/d.json"]);
  assert.match(r.skippedFiles[0].reason, /not valid JSON/);
  assert.match(r.skippedFiles[1].reason, /file name/);
  assert.match(r.skippedFiles[2].reason, /not a/);
});

test("Markdown import: a file over the size limit is skipped and named", async () => {
  const big = "x".repeat(2 * 1024 * 1024 + 10);
  const out = await importFiles(ws(), [{ path: "V/ok.md", data: "# ok" }, { path: "V/big.md", data: big }]);
  assert.equal(out.pages, 1);
  assert.equal(out.skipped, 1);
  assert.deepEqual(out.skippedFiles.map((s) => s.path), ["V/big.md"]);
  assert.match(out.skippedFiles[0].reason, /too large/i);
});

// ---------- ZIP ----------
test("ZIP: random damage to an archive gives files or a clear Error, never a hang or a crash", async () => {
  const base = await createZip([
    { path: "denotation.json", data: JSON.stringify({ app: "denotation", format: "json", version: 1 }) },
    { path: "pages/a.json", data: JSON.stringify({ id: "a", type: "doc", blocks: [] }) },
    { path: "pages/b.json", data: "x".repeat(3000) }
  ]);
  await fuzz("files-zip-damage", 200, async (r) => {
    const z = base.slice(0, r.chance(0.3) ? r.int(0, base.length) : base.length);
    for (let k = r.int(0, 6); k > 0 && z.length; k--) z[r.int(0, z.length - 1)] = r.int(0, 255);
    try {
      const out = await readZip(z);
      for (const f of out) assert.ok(f.data instanceof Uint8Array);
    } catch (e) {
      assert.ok(e instanceof Error, String(e));
      assert.ok(e.message.length > 0, `${e.name}: empty message (${e.stack})`);
    }
  });
});

test("ZIP: duplicate names, drive letters and absolute paths", async () => {
  const dup = await createZip([
    { path: "denotation.json", data: JSON.stringify({ app: "denotation", format: "json", version: 1 }) },
    { path: "pages/a.json", data: JSON.stringify({ id: "a", type: "doc", title: "first", blocks: [], updatedAt: 1 }) },
    { path: "pages/a.json", data: JSON.stringify({ id: "a", type: "doc", title: "second", blocks: [], updatedAt: 2 }) }
  ]);
  const w = ws();
  const r = await importFiles(w, await readZip(dup));
  assert.equal(r.pages, 1, "one record per id");
  assert.equal((await w.getPage("a")).title, "second", "the newest copy of a duplicated record wins");
  for (const p of ["C:/x.md", "c:x.md", "/etc/x.md", "\\\\server\\x.md", "a/../../x.md"]) {
    await assert.rejects(readZip(await createZip([{ path: p, data: "x" }])), /Unsafe path/, p);
  }
});

// ---------- storage locations written by other devices or apps ----------
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
};
function device() {
  const cache = createMemoryAdapter();
  const storage = memStorage();
  const adapter = createFolderAdapter(cache, { storage, registry: createLocationRegistry({ storage, handles: memoryHandles() }), mergeOnFocus: false, cooldownMs: 0, pollMs: 0, files: null });
  return { cache, adapter };
}
const repo = (id, title, extra = {}) => ({ id, type: "repo", title, parentId: null, name: title.toLowerCase(), createdAt: T0 + 1, updatedAt: T0 + 1, blocks: [], ...extra });
const doc = (id, title, parentId, extra = {}) => ({ id, type: "doc", title, parentId, createdAt: T0 + 2, updatedAt: T0 + 2, blocks: [], ...extra });

test("location: a record saved with a BOM (Windows editors) is read, not skipped", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.adapter.connect(dir);
  dir.put("notes/repo.json", `\ufeff${dir.read("notes/repo.json")}`);
  dir.put("notes/pages/d1.json", `\ufeff${JSON.stringify(doc("d1", "From Windows", "r1"))}`);
  const b = device();
  await b.adapter.connect(dir);
  assert.equal((await b.cache.get("pages", "d1"))?.title, "From Windows");
  assert.equal(b.adapter.status().state, "synced");
});

test("location: a damaged record file is never overwritten, the others sync, and the file is named with a reason", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.cache.set("pages", "d2", doc("d2", "Other", "r1"));
  await a.adapter.connect(dir);
  const damaged = '{"id":"d1","type":"doc","title":"Edited on the other device, cut off by a cra';
  dir.put("notes/pages/d1.json", damaged);
  // this device edits both pages; d2 syncs, d1 must not replace the damaged file (it may hold newer work)
  await a.adapter.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Intro 2", updatedAt: T0 + 10 });
  await a.adapter.set("pages", "d2", { ...(await a.cache.get("pages", "d2")), title: "Other 2", updatedAt: T0 + 10 });
  await a.adapter.syncNow();
  assert.equal(dir.read("notes/pages/d1.json"), damaged, "the damaged file is left as it is");
  assert.equal(JSON.parse(dir.read("notes/pages/d2.json")).title, "Other 2");
  assert.equal((await a.cache.get("pages", "d1")).title, "Intro 2", "the local copy is kept");
  const probs = a.adapter.status().locations[0].readProblems ?? [];
  assert.deepEqual(probs.map((p) => p.path), ["notes/pages/d1.json"]);
  assert.match(probs[0].reason, /not valid JSON/);
  // once the user fixes (or removes) the file, the next sync writes this device's copy
  dir.remove("notes/pages/d1.json");
  await a.adapter.syncNow();
  assert.equal(JSON.parse(dir.read("notes/pages/d1.json")).title, "Intro 2");
  assert.deepEqual(a.adapter.status().locations[0].readProblems, []);
});

test("location: damaged files from another app are skipped with reasons; good records keep syncing", async () => {
  const before = protoSnapshot();
  await fuzz("files-location", 25, async (r) => {
    const dir = fakeFs("Vault");
    const a = device();
    await a.cache.set("pages", "r1", repo("r1", "Notes"));
    await a.adapter.connect(dir);
    const good = new Set();
    const writes = new Map();
    for (let i = 0; i < r.int(1, 6); i++) {
      const id = `d${i}`;
      const text = damage(r, JSON.stringify(doc(id, `T${i}`, "r1", { updatedAt: T0 + 100 + i })));
      const path = `notes/pages/${id}.json`;
      dir.put(path, text);
      writes.set(path, text);
      let v = null;
      try {
        v = JSON.parse(text.replace(/^\ufeff/, ""));
      } catch {
        // damaged
      }
      if (v && validPage(v) && v.id === id) good.add(id);
    }
    const b = device();
    await b.adapter.connect(dir);
    const got = (await b.cache.list("pages")).map((p) => p.id).filter((id) => id !== "r1");
    assert.deepEqual(got.sort(), [...good].sort());
    for (const [path, text] of writes) {
      const id = /\/(d\d+)\.json$/.exec(path)[1];
      if (!good.has(id)) assert.equal(dir.read(path), text, `${path} untouched`);
    }
    const probs = b.adapter.status().locations[0].readProblems;
    assert.equal(probs.length, writes.size - good.size);
    for (const p of probs) assert.ok(p.reason.length > 5);
    for (const p of await b.cache.list("pages")) assert.doesNotThrow(() => JSON.stringify(p));
  });
  assertNoPollution(before, "location");
});

test("location: a damaged denotation.json stops the sync with a clear message; nothing is written over it", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  for (const bad of ['{"app":"denotation","layout":2,"encrypted":tr', "[]", '"x"', "garbage"]) {
    dir.put("denotation.json", bad);
    await a.adapter.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: `T ${bad.length}`, updatedAt: Date.now() });
    const before = dir.files().map((f) => [f, dir.read(f)]);
    await assert.rejects(a.adapter.syncNow(), (e) => e.code === "unreadable" && /denotation\.json can't be read/.test(e.message));
    assert.deepEqual(dir.files().map((f) => [f, dir.read(f)]), before, "nothing changed");
  }
  // a BOM is fine
  dir.put("denotation.json", `﻿${JSON.stringify({ app: "denotation", format: "json", version: 1, layout: 2 })}`);
  await a.adapter.syncNow();
  assert.equal(JSON.parse(dir.read("denotation.json")).layout, 2);
});

test("location: a damaged permissions.json is not overwritten by this browser's copy", async () => {
  const { syncPermissions } = await import("../../source/app/js/adapters/folderPermissions.js");
  const { PERMISSIONS_KEY, PERMISSIONS_FILE } = await import("../../source/app/js/permissions.js");
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.adapter.connect(dir);
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const ls = memStorage();
  ls.setItem(PERMISSIONS_KEY, JSON.stringify({ broad: { read: "yes" }, pages: {}, updatedAt: Date.now() }));
  Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });
  try {
    dir.put(PERMISSIONS_FILE, '{"broad":{"read":"no"},"upda');
    await syncPermissions(a.adapter);
    assert.equal(dir.read(PERMISSIONS_FILE), '{"broad":{"read":"no"},"upda', "left as it is");
    dir.put(PERMISSIONS_FILE, `﻿${JSON.stringify({ broad: { read: "no" }, pages: {}, updatedAt: 1 })}`);
    await syncPermissions(a.adapter);
    assert.equal(JSON.parse(dir.read(PERMISSIONS_FILE)).broad.read, "yes", "a readable older file (BOM and all) is updated");
  } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had);
    else delete globalThis.localStorage;
  }
});

// ---------- the MCP server reading the same folders ----------
test("MCP: a damaged denotation.json refuses reads and writes and is never rewritten; a BOM is fine", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { FolderStore } = await import("../../source/mcp/folder-store.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "denotation-fuzzfiles-"));
  try {
    fs.mkdirSync(path.join(root, "pages"));
    const page = { id: "a", type: "doc", title: "Alpha", parentId: null, createdAt: 1, blocks: [] };
    fs.writeFileSync(path.join(root, "pages", "a.json"), `﻿${JSON.stringify(page)}`);
    fs.writeFileSync(path.join(root, "denotation.json"), `﻿${JSON.stringify({ app: "denotation", format: "json", version: 1 })}`);
    const store = await new FolderStore(root).init();
    assert.deepEqual((await store.load()).pages.map((p) => p.id), ["a"], "BOM files are read");
    const damaged = '{"app":"denotation","encrypted":tr';
    fs.writeFileSync(path.join(root, "denotation.json"), damaged);
    await assert.rejects(store.load(), /denotation\.json can't be read/);
    await assert.rejects(store.writeRecord("pages", { ...page, title: "B" }), /denotation\.json can't be read/);
    assert.equal(fs.readFileSync(path.join(root, "denotation.json"), "utf8"), damaged);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, "pages", "a.json"), "utf8").slice(1)).title, "Alpha");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("UI text: the import summary names skipped files (first 5, then a count); the storage row names unreadable files", async () => {
  const { summary, readProblemsText } = await import("../../source/app/js/ui/vaultUi.js");
  const files = Array.from({ length: 7 }, (_, i) => ({ path: `pages/p${i}.json`, reason: "it is not valid JSON (the file is damaged or cut off)" }));
  const s = summary({ format: "json", pages: 3, rows: 0, skipped: 7, skippedFiles: files });
  assert.match(s, /^Restored 3 pages and 0 rows\. \(7 skipped\) Skipped: pages\/p0\.json \(it is not valid JSON/);
  assert.match(s, /pages\/p4\.json \(.*\) and 2 more\.$/);
  assert.doesNotMatch(s, /p5\.json/);
  assert.equal(summary({ format: "json", pages: 1, rows: 2, skipped: 0, skippedFiles: [] }), "Restored 1 pages and 2 rows.");
  assert.equal(readProblemsText([]), "");
  assert.equal(readProblemsText(files.slice(0, 1)), "1 file couldn't be read and was left as it is: pages/p0.json (it is not valid JSON (the file is damaged or cut off)). Fix or remove it; it syncs again after that.");
  assert.match(readProblemsText(files), /^7 files couldn't be read and were left as they are: .* and 4 more\. Fix or remove them; they sync again after that\.$/);
});
