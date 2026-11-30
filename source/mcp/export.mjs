// Mass export for the Denotation MCP server: picks the readable pages / rows in a scope, redacts what they quote from
// unreadable records, builds files with the app's own exporters (vault.js: JSON records, Markdown + CSV) and returns
// them inline (paged) or writes them to a folder outside the workspace.
//
// Folder rules (outDir): an absolute path; its real path is never the workspace folder or inside it (nor inside the
// --export-root when one is set it must be inside that); it must be new, empty, or a folder an earlier export made (it
// holds the marker file `.denotation-export`). No symlink is followed below it; names come from the exporter (safe
// file names). Existing files are replaced only with overwrite: true. Writes go to a temp file, then rename.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { toJsonFiles, toMarkdownFiles, cleanPath, bytesToBase64 } from "../app/js/vault.js";
import { descendantIds, isTrashed } from "../app/js/workspace.js";
import { walk } from "../app/js/blocks/model.js";
import { fail } from "./util.mjs";
import { prerenderBlocks } from "./render.mjs";

export const MARKER = ".denotation-export";
export const INLINE_DEFAULT = 256 * 1024;
export const INLINE_MAX = 2 * 1024 * 1024;
const FILE_INLINE_MAX = 4 * 1024 * 1024; // a single file larger than this is never returned inline
const FILES_MAX = 50000;

/**
 * The records to export: { pages, rows, skipped, notFound, counts }. scope: workspace | subtree (id) | ids (ids).
 * Pages in the trash are never included; archived pages only with includeArchived (or when the subtree root is archived).
 */
export function collect(s, { scope, rootId, ids, includeArchived }) {
  let skipped = 0;
  let notFound = 0;
  const pages = new Map(); // id -> page (as read, column names converted)
  const rowSets = new Map(); // source database id -> "all" | Set of row ids
  const live = (p) => s.livePage(p) && (includeArchived || !s.archived(p));
  const addPage = (p) => {
    if (!s.allowed(p.id, "read")) {
      skipped++;
      return;
    }
    pages.set(p.id, p);
    if (p.type === "database") {
      const src = p.sourceId ? s.pageMap.get(p.sourceId) : p;
      if (!src || !s.livePage(src)) return;
      if (src !== p) {
        if (!s.allowed(src.id, "read")) return; // a linked view of an unreadable source exports without rows
        pages.set(src.id, src); // the source carries the columns and rows
      }
      rowSets.set(src.id, "all");
    }
  };
  if (scope === "workspace") {
    for (const p of s.pages) if (live(p)) addPage(p);
  } else if (scope === "subtree") {
    const root = s.pageMap.get(rootId);
    if (!root || !s.livePage(root)) fail(s.rowMap.has(rootId) ? 'That id is a database row; use scope "ids" for rows.' : `Denotation: no page with id ${rootId}.`);
    s.need(rootId, "read");
    if (s.archived(root)) includeArchived = true;
    const below = descendantIds(s.pages, rootId);
    for (const p of s.pages) if (below.has(p.id) && live(p)) addPage(p);
  } else {
    for (const x of ids) {
      const p = s.pageMap.get(x);
      if (p) {
        if (s.livePage(p)) addPage(p);
        else notFound++;
        continue;
      }
      const r = s.rowMap.get(x);
      if (!r || !s.isLive(x)) {
        notFound++;
        continue;
      }
      if (!s.allowed(x, "read")) {
        skipped++;
        continue;
      }
      const db = s.pageMap.get(r.dbId);
      if (!s.allowed(db.id, "read")) {
        skipped++;
        continue;
      }
      pages.set(db.id, db); // the row's database is its container (columns, file name)
      const set = rowSets.get(db.id);
      if (set !== "all") rowSets.set(db.id, (set ?? new Set()).add(x));
    }
  }
  // rows: readable rows of each exported database, redacted
  const rows = [];
  for (const [dbId, set] of rowSets) {
    const db = s.pageMap.get(dbId);
    for (const r of s.rowsOf(dbId)) {
      if (set !== "all" && !set.has(r.id)) continue;
      if (!s.allowed(r.id, "read")) {
        skipped++;
        continue;
      }
      rows.push(s.safeRow(db, r));
    }
  }
  // synced-block sources the exported pages and rows show (readable, not trashed)
  const want = new Set();
  const scan = (blocks) => walk(Array.isArray(blocks) ? blocks : [], (b) => {
    if (b.type === "synced" && typeof b.ref === "string") want.add(b.ref);
  });
  for (const p of pages.values()) scan(p.blocks);
  for (const r of rows) scan(r.blocks);
  for (const x of want) {
    const p = s.pageMap.get(x);
    if (p && p.type === "sync" && !pages.has(x) && !isTrashed(s.pages, p) && s.allowed(x, "read")) pages.set(x, p);
  }
  const list = [...pages.values()].map((p) => redactPage(s, p));
  const counts = {
    pages: list.filter((p) => p.type !== "database" && p.type !== "sync").length,
    databases: list.filter((p) => p.type === "database").length,
    rows: rows.length
  };
  return { pages: list, rows, skipped, notFound, counts, includeArchived };
}

/** A copy of a readable page without what it quotes from unreadable records. */
function redactPage(s, p) {
  const out = structuredClone(p);
  if (out.archivedFrom && typeof out.archivedFrom === "object" && !s.readable(out.archivedFrom.dbId)) delete out.archivedFrom.dbTitle;
  walk(Array.isArray(out.blocks) ? out.blocks : [], (b) => {
    // a record preview keeps a snapshot of the previewed rows: dropped when that database is not readable
    if (b.type === "preview" && b.snapshot !== undefined && !s.readable(b.dbId)) delete b.snapshot;
  });
  return out;
}

/** Files for one format: [{ path, data: string | Uint8Array }]. */
export function buildFiles(s, picked, format, now = new Date()) {
  if (format === "json") return toJsonFiles({ pages: picked.pages, rows: picked.rows }, now);
  // Markdown / CSV: chips the exporter cannot resolve are pre-rendered, archived flags dropped when they were asked for
  const pages = picked.pages.map((p) => {
    const q = { ...p, blocks: prerenderBlocks(s, p.blocks, p.id) };
    if (picked.includeArchived) delete q.archivedAt;
    return q;
  });
  const rows = picked.rows.map((r) => ({ ...r, blocks: prerenderBlocks(s, r.blocks, r.id) }));
  const files = toMarkdownFiles({ pages, rows });
  return format === "csv" ? files.filter((f) => f.path.endsWith(".csv")) : files;
}

const sizeOf = (f) => (typeof f.data === "string" ? Buffer.byteLength(f.data) : f.data.byteLength);
const fingerprint = (files) => crypto.createHash("sha256").update(files.map((f) => `${f.path}\u0000${sizeOf(f)}`).join("\n")).digest("hex").slice(0, 12);

/** One page of files for an inline answer. cursor = "<index>:<fingerprint>" from the previous page. */
export function inlinePage(files, { cursor, maxBytes }) {
  const fp = fingerprint(files);
  let start = 0;
  if (cursor) {
    const m = /^(\d{1,7}):([0-9a-f]{12})$/.exec(cursor);
    if (!m) fail('"cursor" is not a cursor from an earlier export call.');
    if (m[2] !== fp) fail("Denotation: the export changed since that cursor was made (the workspace or permissions changed); start again without a cursor.");
    start = Number(m[1]);
    if (start > files.length) fail('"cursor" is past the end of the export.');
  }
  const out = [];
  let used = 0;
  let i = start;
  for (; i < files.length; i++) {
    const f = files[i];
    const n = sizeOf(f);
    if (n > FILE_INLINE_MAX) {
      out.push({ path: f.path, omitted: `too large to return inline (${n} bytes); export with outDir` });
      continue;
    }
    const entry = typeof f.data === "string" ? { path: f.path, text: f.data } : { path: f.path, base64: bytesToBase64(f.data) };
    const cost = typeof f.data === "string" ? n : entry.base64.length;
    if (out.length && used + cost > maxBytes) break;
    out.push(entry);
    used += cost;
  }
  return { files: out, totalFiles: files.length, from: start, nextCursor: i < files.length ? `${i}:${fp}` : null, bytes: used };
}

// ---------- writing to a folder ----------
const inside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
const lstat = (p) => fs.lstat(p).catch(() => null);

/** Resolve and check outDir; creates it (one level) when missing. Returns its real path. */
async function prepareDir(store, outDir) {
  if (typeof outDir !== "string" || !outDir || outDir.length > 4096 || outDir.includes("\u0000")) fail('"outDir" must be a folder path.');
  if (!path.isAbsolute(outDir)) fail('"outDir" must be an absolute path.');
  const want = path.resolve(outDir);
  const root = store.root;
  const blocked = (real) => inside(real, root);
  let real;
  let fresh = false;
  const st = await lstat(want);
  if (!st) {
    const parent = await fs.realpath(path.dirname(want)).catch(() => null);
    if (!parent) fail("Denotation: the folder that should hold outDir does not exist.");
    real = path.join(parent, path.basename(want));
    if (blocked(real)) fail("Denotation: outDir is inside the workspace folder; choose a folder outside it.");
    await checkExportRoot(store, real);
    await fs.mkdir(real).catch((e) => fail(`Denotation: could not create outDir (${e.code ?? e.message}).`));
    fresh = true;
  } else {
    real = await fs.realpath(want);
    if (!(await fs.stat(real)).isDirectory()) fail("Denotation: outDir is not a folder.");
    if (blocked(real)) fail("Denotation: outDir is inside the workspace folder; choose a folder outside it.");
    await checkExportRoot(store, real);
    const entries = await fs.readdir(real);
    if (entries.length) {
      const m = await lstat(path.join(real, MARKER));
      if (!m || !m.isFile()) fail(`Denotation: outDir is not empty and was not made by a Denotation export (no ${MARKER} file); choose a new or empty folder.`);
    }
  }
  return { real, fresh };
}
async function checkExportRoot(store, real) {
  if (!store.exportRoot) return;
  const r = await fs.realpath(store.exportRoot).catch(() => null);
  if (!r || !inside(real, r)) fail("Denotation: outDir must be inside the export folder this server was started with (--export-root).");
}

/** Check every target, then write. Returns { written, files }. */
export async function writeFiles(store, files, { outDir, overwrite, format }) {
  if (files.length > FILES_MAX) fail(`Denotation: the export has more than ${FILES_MAX} files; export a smaller scope.`);
  const { real, fresh } = await prepareDir(store, outDir);
  const root = store.root;
  const permFile = store.permissionsPath ? path.resolve(store.permissionsPath) : null;
  const plan = [];
  const conflicts = [];
  const seen = new Set();
  for (const f of files) {
    const rel = cleanPath(f.path);
    const parts = rel ? rel.split("/") : [];
    if (!rel || rel !== f.path || parts.some((x) => x.startsWith(".") || x.length > 255) || parts[0] === MARKER) fail(`Denotation: refused unsafe export path "${String(f.path).slice(0, 120)}".`);
    if (seen.has(rel.toLowerCase())) continue;
    seen.add(rel.toLowerCase());
    const target = path.join(real, ...parts);
    if (!inside(target, real) || inside(target, root) || (permFile && target === permFile)) fail("Denotation: refused an export path outside outDir or inside the workspace.");
    // no symlink and no non-folder anywhere on the way
    let cur = real;
    for (const seg of parts.slice(0, -1)) {
      cur = path.join(cur, seg);
      const st = await lstat(cur);
      if (st && (st.isSymbolicLink() || !st.isDirectory())) fail(`Denotation: refused to write through "${path.relative(real, cur)}" (a link or a file, not a folder).`);
    }
    const st = await lstat(target);
    if (st) {
      if (st.isSymbolicLink() || !st.isFile()) fail(`Denotation: refused to replace "${rel}" (a link or a folder).`);
      conflicts.push(rel);
    }
    plan.push({ rel, parts, target, data: f.data });
  }
  if (conflicts.length && !overwrite) {
    fail(`Denotation: ${conflicts.length} file(s) already exist in outDir (e.g. "${conflicts[0]}"); pass overwrite: true to replace them, or choose a new folder.`);
  }
  const marker = path.join(real, MARKER);
  const mst = await lstat(marker);
  if (mst && !mst.isFile()) fail(`Denotation: ${MARKER} in outDir is not a file.`);
  await atomicWrite(marker, JSON.stringify({ app: "denotation", export: true, format, exportedAt: new Date().toISOString() }, null, 2));
  for (const p of plan) {
    let cur = real;
    for (const seg of p.parts.slice(0, -1)) {
      cur = path.join(cur, seg);
      const st = await lstat(cur);
      if (!st) await fs.mkdir(cur).catch((e) => { if (e.code !== "EEXIST") throw e; });
      const again = await lstat(cur);
      if (!again || again.isSymbolicLink() || !again.isDirectory()) fail(`Denotation: refused to write through "${path.relative(real, cur)}".`);
    }
    if ((await fs.realpath(path.dirname(p.target))) !== path.dirname(p.target)) fail("Denotation: refused a path that leaves outDir.");
    const st = await lstat(p.target);
    if (st && (st.isSymbolicLink() || !st.isFile())) fail(`Denotation: refused to replace "${p.rel}".`);
    if (st && !overwrite) fail(`Denotation: "${p.rel}" appeared while exporting; nothing more was written.`);
    await atomicWrite(p.target, p.data);
  }
  return { outDir: real, created: fresh, written: plan.length, replaced: conflicts.length, files: plan.slice(0, 200).map((p) => p.rel) };
}

async function atomicWrite(file, data) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file).slice(0, 80)}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  try {
    await fs.writeFile(tmp, data, { flag: "wx", mode: 0o644 });
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}
