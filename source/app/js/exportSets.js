// Pure parts of the multi-item Export window (no DOM): the item list a preset keeps, unique file names and the rows and
// columns one database view selects. Node tests import it.
import { visibleRows } from "./dbviews.js";
import { orderColumns } from "./columns.js";

export const ITEMS_MAX = 50;
/** The stand-in item for the row (or other thing) the window was opened from, exported through the opener's own code. */
export const SELF = "@self";
const ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Clean a saved item list: [{ pageId, viewId | null }], no duplicates (same page and view), bad entries dropped. */
export function cleanItems(v, { self = false } = {}) {
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(v) ? v : []) {
    if (!isObj(it) || typeof it.pageId !== "string" || !(ID.test(it.pageId) || self && it.pageId === SELF)) continue;
    const viewId = typeof it.viewId === "string" && ID.test(it.viewId) ? it.viewId : null;
    const key = `${it.pageId}\n${viewId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ pageId: it.pageId, viewId });
    if (out.length >= ITEMS_MAX) break;
  }
  return out;
}
/** Where several files go: a folder (when the browser can) or a ZIP download. */
export const cleanOutput = (o) => ({ kind: isObj(o) && o.kind === "zip" ? "zip" : "folder" });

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
