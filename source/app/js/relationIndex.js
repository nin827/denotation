// Titles of the rows that relation columns point at, per target database: { col, titles: Map(rowId -> title) }.
// Filled by relations.js (loadRelated / indexRows) when a database that relates to others is opened, and kept current by
// the workspace as rows are saved or deleted. Pure (imports only the pure columnNames.js) so formula.js, schema.js and dbviews.js can read it
// (display, filters, sorts, CSV, formulas see relation cells as titles). A row id missing from a loaded index is dangling
// (deleted row): it is skipped. A target that was never loaded shows nothing until it is.
import { isColumnName, toColumnName } from "./columnNames.js";

const index = new Map();

/** Remember the titles of a target database's rows. `col` is its title column (or null: every title "Untitled"). */
export function setTitles(dbId, col, titles, data = null) {
  if (typeof dbId === "string") index.set(dbId, { col: col ?? null, titles: titles instanceof Map ? titles : new Map(), data });
}
export const hasTitles = (dbId) => index.has(dbId);
export const titleEntry = (dbId) => index.get(dbId) ?? null;
export const forgetTitles = (dbId) => index.delete(dbId);
export const clearTitles = () => index.clear();
/** Every indexed database (for incremental updates). */
export const indexedDbs = () => index.keys();

/** The live related rows of a relation cell: [{ id, title }], dangling ids skipped, ids kept in cell order. */
export function relationItems(col, ids) {
  const entry = index.get(col?.config?.target);
  if (!entry || !Array.isArray(ids)) return [];
  const out = [];
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const title = entry.titles.get(id);
    if (title !== undefined) out.push({ id, title });
  }
  return out;
}
/** Titles of a relation cell (dangling ids skipped). */
export const relationTitles = (col, ids) => relationItems(col, ids).map((x) => x.title);
/**
 * Row ids of a target database whose titles match `titles` (case-insensitive, first match wins; a row id is accepted
 * too). Unknown titles are dropped.
 */
export function idsForTitles(col, titles) {
  const entry = index.get(col?.config?.target);
  if (!entry) return [];
  const by = new Map();
  for (const [id, t] of entry.titles) {
    const k = String(t).trim().toLowerCase();
    if (k && !by.has(k)) by.set(k, id);
  }
  const out = [];
  for (const t of titles ?? []) {
    const s = String(t ?? "").trim();
    const id = by.get(s.toLowerCase()) ?? (entry.titles.has(s) ? s : undefined);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

const normName = (s) => String(s).trim().toLowerCase();
/**
 * LOOKUP support: the values of column `name` (a name or id) in the related rows of a relation cell, in cell order, lists
 * flattened one level, blanks skipped; relation columns read as titles. Returns null when the column does not exist
 * (a #REF! for the formula) and [] when the target database was never loaded or is missing.
 */
export function relatedValues(col, ids, name) {
  const entry = index.get(col?.config?.target);
  const data = entry?.data;
  if (!data) return [];
  const cols = data.columns ?? [];
  // a column string written before names were converted ("Unit price") still finds its column (unit_price); labels never do
  const tc = cols.find((c) => c.id === name) ?? cols.find((c) => c.name === name) ?? cols.find((c) => normName(c.name) === normName(name)) ??
    (isColumnName(String(name).trim()) ? undefined : cols.find((c) => String(c.name).toLowerCase() === toColumnName(name)));
  if (!tc) return null;
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const row = typeof id === "string" ? data.rows.get(id) : null;
    if (!row) continue;
    const v = row.values?.[tc.id];
    const list = tc.type === "relation" ? relationTitles(tc, v) : Array.isArray(v) ? v : [v];
    for (const x of list) if (x !== null && x !== undefined && x !== "") out.push(typeof x === "object" ? JSON.stringify(x) : x);
  }
  return out;
}
