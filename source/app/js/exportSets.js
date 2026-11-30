// Pure parts of the multi-item Export window (no DOM): the item list a preset keeps, unique file names and the rows and
// columns one database view selects. Node tests import it.
import { visibleRows } from "./dbviews.js";
import { orderColumns } from "./columns.js";

export const ITEMS_MAX = 50;
const ITEM_FORMATS = ["pdf", "md", "csv", "png"];
export const ITEM_NAME_MAX = 120;
/** The stand-in item for the row (or other thing) the window was opened from, exported through the opener's own code. */
export const SELF = "@self";
const ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Clean a saved item list: [{ pageId, viewId | null, name?, format? }], no duplicates (same page and view), bad entries dropped. */
export function cleanItems(v, { self = false } = {}) {
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(v) ? v : []) {
    if (!isObj(it) || typeof it.pageId !== "string" || !(ID.test(it.pageId) || self && it.pageId === SELF)) continue;
    const viewId = typeof it.viewId === "string" && ID.test(it.viewId) ? it.viewId : null;
    const key = `${it.pageId}\n${viewId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = typeof it.name === "string" ? it.name.trim().slice(0, ITEM_NAME_MAX) : "";
    out.push({ pageId: it.pageId, viewId, ...name ? { name } : {}, ...ITEM_FORMATS.includes(it.format) ? { format: it.format } : {} });
    if (out.length >= ITEMS_MAX) break;
  }
  return out;
}
/** Where several files go: a folder (when the browser can), a ZIP download or separate downloads. */
export const cleanOutput = (o) => ({ kind: isObj(o) && (o.kind === "zip" || o.kind === "individual") ? o.kind : "folder" });

/** Names made unique within one export: a repeat becomes "name (2).ext", "name (3).ext" (ignoring case). */
export function uniqueFileNames(names) {
  const used = new Set();
  return names.map((n) => {
    const dot = n.lastIndexOf(".");
    const stem = dot > 0 ? n.slice(0, dot) : n;
    const ext = dot > 0 ? n.slice(dot) : "";
    let name = n;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** The view of `host` (a database or linked view page) with id `viewId`, or null (= all rows and columns). */
export const viewOf = (host, viewId) => (viewId && Array.isArray(host?.views) ? host.views.find((v) => v.id === viewId) ?? null : null);

/**
 * The columns and rows a view shows: its filter and sort on the rows, its visible columns in the database's column order
 * (the first column always stays). No view: every column and row as stored.
 */
export function selectView(data, view, rows) {
  if (!view) return { columns: data.columns, rows };
  const hidden = new Set(view.hidden ?? []);
  const first = data.columns[0]?.id;
  const columns = orderColumns(data.columns, data.columnGroups).filter((c) => c.id === first || !hidden.has(c.id));
  return { columns, rows: visibleRows({ columns: data.columns }, { filter: view.filter ?? { op: "and", rules: [] }, sorts: view.sorts ?? [] }, rows) };
}

/** True when the (live) item kinds include at least one database AND at least one page ("database" | "page" | "self"). */
export const isMixed = (kinds) => kinds.includes("database") && kinds.some((k) => k === "page" || k === "self");
/** Custom "Databases as" is single-select but stored as an array: the first entry (in format order), else ["csv"]. */
export const customDbs = (dbs) => [ITEM_FORMATS.find((f) => Array.isArray(dbs) && dbs.includes(f)) ?? "csv"];
/**
 * The formats one item is written in: its own choice (CSV only for databases), else, with mixed items, the Custom choice
 * (opts.custom = { pages, dbs[] }), else the export-wide format (CSV falls back to Markdown for a page).
 */
export function formatsFor(kind, item, opts, mixed) {
  const db = kind === "database";
  const ok = (f) => ITEM_FORMATS.includes(f) && (f !== "csv" || db);
  if (ok(item?.format)) return [item.format];
  if (mixed) return db ? customDbs(opts.custom?.dbs) : [opts.custom?.pages ?? "md"];
  return [ok(opts.format) ? opts.format : "md"];
}
