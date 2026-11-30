// Relation and rollup columns: row titles, loading related databases, and the pure rollup computation.
// A relation cell holds row ids of its target database (config.target). A rollup column (config.relation = a relation
// column of the same database, config.target = a column of the related database, config.fn) is computed from the
// related rows' cached values and cached in row.values like a formula. Rollups read the related rows as they are stored,
// so a rollup of a formula or of another rollup is as fresh as that database's own cache (one level, never recursive,
// so relation cycles cannot loop). Rollups run before formulas, so formulas can read them.
import { jsonView } from "./typeLibrary.js";
import { choiceLabel } from "./choice.js";
import { ROLLUP_FNS, isComposite, summarize, isRowId } from "./schema.js";
export { rollupKind, rollupText } from "./schema.js";
import { toText, isEmpty } from "./dbviews.js";
import { newId } from "./ids.js";
import { toColumnName, uniqueName, LABEL_MAX } from "./columnNames.js";
import { primaryKeyColumns } from "./dbNames.js";
import { check, evalRollupExpr, isRowLocalFormula } from "./formula.js";
import { setTitles, titleEntry, indexedDbs, forgetTitles, relationTitles, isRelLike, setBackBroken } from "./relationIndex.js";

const SHOW_MAX = 1000;
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const DAY = 864e5;
const dayOf = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;

/** The column that names a database's rows: its primary key column if set, else its first text column, else null. */
export function titleColumn(db) {
  // primaryKey is a column id or an array of them (composite): the title is the first key column
  return primaryKeyColumns(db)[0] ?? null;
}
const titleText = (col, row) => (col ? toText(col, row?.values?.[col.id]).trim() : "") || "Untitled";
/** The title of a row as relation cells show it. */
export const rowTitle = (db, row) => titleText(titleColumn(db), row);

/** True when `page` or one of its ancestors is in the trash (`byId` = Map of pages; without it only the page counts). */
function trashed(page, byId) {
  for (let p = page, n = 0; p && n < 1e4; p = byId?.get(p.parentId), n++) if (p.trashedAt) return true;
  return false;
}
/** Index the titles of a target database's rows (a missing or trashed target indexes nothing: every id dangles). */
export function indexRows(db, rows, id = db?.id) {
  const col = db ? titleColumn(db) : null;
  const titles = new Map();
  const byId = new Map();
  if (db) {
    for (const r of rows ?? []) {
      if (!r || typeof r.id !== "string") continue;
      titles.set(r.id, titleText(col, r));
      byId.set(r.id, r);
    }
  }
  setTitles(id, col, titles, db ? { columns: db.columns ?? [], rows: byId, title: db.title ?? "" } : null);
}
/** Keep the title index current after a row was saved through the workspace. */
export function noteRow(row) {
  const e = row && titleEntry(row.dbId);
  if (e && typeof row.id === "string") {
    const t = titleText(e.col, row);
    if (e.titles.get(row.id) !== t) e.by = null; // the title -> id lookup (relationIndex.idsForTitles) is rebuilt on next use
    e.titles.set(row.id, t);
    e.data?.rows.set(row.id, row);
  }
}
/** ... after a row was deleted. */
export function noteRowRemoved(id) {
  for (const dbId of indexedDbs()) {
    const e = titleEntry(dbId);
    if (e?.titles.delete(id)) e.by = null;
    e?.data?.rows.delete(id);
  }
}
/** ... after a page was saved: a target whose title column changed, or that was trashed, is dropped (reloaded next time). */
export function notePage(page) {
  const e = page && titleEntry(page.id);
  if (!e) return;
  const col = titleColumn(page);
  if (page.trashedAt || col?.id !== e.col?.id || col?.type !== e.col?.type) forgetTitles(page.id);
}

/** Database ids a set of columns needs loaded: relation targets, plus the targets of relations that rollups roll up. */
function neededTargets(columns) {
  const out = new Set();
  // targets come from stored (possibly synced or imported) column definitions: only id-shaped strings are looked up
  for (const c of columns ?? []) if (isRelLike(c) && isRowId(c.config?.target)) out.add(c.config.target);
  return out;
}
/**
 * Load the databases that `columns` relate to: Map(dbId -> { db, rows, byId }) with db = null when missing or trashed
 * (then every id dangles). Each database is loaded once (pass the same `cache` Map to share loads across databases).
 * Also indexes their row titles, and the titles of relation columns those rollups roll up (one more level, titles only).
 * `ws` provides getPage / listRows; `pages` (optional) lets trashed ancestors count; `self` = { db, rows } is used as is.
 */
export async function loadRelated(ws, columns, { cache = new Map(), pages = null, self = null } = {}) {
  const byId = pages ? new Map(pages.map((p) => [p.id, p])) : null;
  const load = async (id) => {
    if (cache.has(id)) {
      const hit = cache.get(id);
      if (!titleEntry(id)) indexRows(hit.db, hit.rows, id);
      return hit;
    }
    let entry;
    if (self?.db?.id === id) entry = { db: self.db, rows: self.rows, byId: new Map(self.rows.map((r) => [r.id, r])) };
    else {
      let db = null;
      try {
        db = byId?.get(id) ?? await ws.getPage(id);
      } catch {
        db = null;
      }
      if (!db || db.type !== "database" || db.sourceId || trashed(db, byId)) entry = { db: null, rows: [], byId: new Map() };
      else {
        const rows = await ws.listRows(id).catch(() => []);
        entry = { db, rows, byId: new Map(rows.map((r) => [r.id, r])) };
      }
    }
    cache.set(id, entry);
    indexRows(entry.db, entry.rows, id);
    return entry;
  };
  const targets = neededTargets(columns);
  for (const id of targets) await load(id);
  // a rollup of a relation column shows that relation's titles: index its target too
  for (const c of columns ?? []) {
    if (c?.type !== "rollup") continue;
    const rel = columns.find((x) => x.id === c.config?.relation && isRelLike(x));
    const t = rel && cache.get(rel.config?.target);
    const tc = t?.db?.columns?.find((x) => x.id === c.config?.target);
    if (isRelLike(tc) && isRowId(tc.config?.target)) await load(tc.config.target);
  }
  const out = new Map();
  for (const id of targets) out.set(id, cache.get(id));
  return out;
}
/**
 * loadRelated, then fill the backlink columns of `rows` (for read paths that only render: previews, charts, pivots,
 * exports). `rows` are the database's own rows (a self relation reads them too). Returns loadRelated's Map.
 */
export async function hydrateRelated(ws, columns, rows, opts = {}) {
  const related = await loadRelated(ws, columns, { ...opts, self: opts.self ?? null });
  applyBacklinks(columns, rows, related);
  return related;
}
/** Does a database have columns whose values come from other databases? */
export const hasRelations = (columns) => (columns ?? []).some((c) => c?.type === "relation" || c?.type === "rollup" || c?.type === "backlink");

const sameValue = (a, b) => a === b || (a !== null && b !== null && typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));
const round = (n) => Number(n.toPrecision(12));
const scalarOf = (v) => (v == null || typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : JSON.stringify(v));

/** The values a related row contributes for target column `tc` (relation -> titles, lists flattened one level). */
function valuesOf(tc, v0, titles) {
  const v = tc.type === "json" && v0 != null ? jsonView(tc).toNames(v0) : v0; // names, never internal ids
  if (isRelLike(tc)) return titles(tc, Array.isArray(v) ? v : []);
  if (Array.isArray(v) && tc.type === "multiSelect") return v.map((x) => (typeof x === "number" ? x : choiceLabel(tc.config, x)));
  if (Array.isArray(v)) return v.map(scalarOf);
  if (v != null && typeof v === "object") return [isComposite(tc) ? summarize(tc, v) : JSON.stringify(v)];
  return [v];
}
const blank = (v) => v === null || v === undefined || v === "";

/**
 * One rollup result. `related` = the live related rows (dangling ids already dropped), `tc` = the target column.
 * Counts are numbers (0 for no rows); sum is 0 for none; average / min / max / range / earliest / latest /
 * percentChecked are null when there is nothing to compute; percentChecked is 0-100 (two decimals); range of dates is in
 * days; show is an array of the values (at most SHOW_MAX).
 */
export function computeRollup(fn, tc, related, titles = relationTitles) {
  const per = related.map((r) => r?.values?.[tc.id]);
  // derived lists are built only for the functions that read them (count, empty and the checkbox counts read none: most rollups of a big database)
  let vs = null;
  let ns = null;
  let ds = null;
  const lists = {
    get vals() {
      if (!vs) {
        vs = [];
        for (const v of per) for (const x of valuesOf(tc, v, titles)) if (!blank(x)) vs.push(x);
      }
      return vs;
    },
    get nums() {
      return (ns ??= this.vals.filter((x) => typeof x === "number" && Number.isFinite(x)));
    },
    get dates() {
      return (ds ??= this.vals.filter(isDate).sort());
    }
  };
  switch (fn) {
    case "show":
      return lists.vals.slice(0, SHOW_MAX);
    case "count":
      return related.length;
    case "countValues":
      return lists.vals.length;
    case "countUnique":
      return new Set(lists.vals.map((x) => `${typeof x}:${x}`)).size;
    case "empty":
      return per.filter((v) => tc.type !== "checkbox" && (isRelLike(tc) ? !titles(tc, Array.isArray(v) ? v : []).length : isEmpty(tc, v))).length;
    case "notEmpty":
      return related.length - computeRollup("empty", tc, related, titles);
    case "sum":
      return round(lists.nums.reduce((a, b) => a + b, 0));
    case "average":
      return lists.nums.length ? round(lists.nums.reduce((a, b) => a + b, 0) / lists.nums.length) : null;
    case "min":
      return lists.nums.length ? Math.min(...lists.nums) : lists.dates[0] ?? null;
    case "max":
      return lists.nums.length ? Math.max(...lists.nums) : lists.dates.at(-1) ?? null;
    case "range":
      if (lists.nums.length) return round(Math.max(...lists.nums) - Math.min(...lists.nums));
      return lists.dates.length ? dayOf(lists.dates.at(-1)) - dayOf(lists.dates[0]) : null;
    case "earliest":
      return lists.dates[0] ?? null;
    case "latest":
      return lists.dates.at(-1) ?? null;
    case "checked":
      return per.filter((v) => v === true).length;
    case "unchecked":
      return per.filter((v) => v !== true).length;
    case "percentChecked":
      return related.length ? Math.round(per.filter((v) => v === true).length / related.length * 1e4) / 100 : null;
    default:
      return "#REF!";
  }
}

/**
 * Backlink support (two-way relations). A backlink column in database B ({ type: "backlink", config: { target: source
 * database A, relation: A's relation column } }) shows, for each row of B, the rows of A whose relation includes it. The
 * value is a list of A row ids (like a relation cell), computed from A's rows and never stored: `backlinkMap` inverts
 * the relation in one pass, `applyBacklinks` puts the result on `row.values[col.id]` as a NON-ENUMERABLE property, so
 * the cell reads like any other but never reaches the saved record (JSON / structured clone skip it).
 */
export function backlinkMap(srcRows, relId) {
  const inv = new Map();
  for (const r of srcRows ?? []) {
    const ids = r?.values?.[relId];
    if (!Array.isArray(ids) || typeof r.id !== "string") continue;
    for (const t of new Set(ids)) {
      if (typeof t !== "string") continue;
      const list = inv.get(t);
      if (list) list.push(r.id);
      else inv.set(t, [r.id]);
    }
  }
  return inv;
}
/** Fill the backlink columns of `rows` (mutated, nothing reported as changed: values are never saved). A missing source or relation gives []. */
export function applyBacklinks(columns, rows, related) {
  const bcols = (columns ?? []).filter((c) => c?.type === "backlink");
  if (!bcols.length || !rows?.length) return;
  for (const c of bcols) {
    const cfg = c.config ?? {};
    const src = isRowId(cfg.target) ? related?.get(cfg.target) : null;
    const rel = src?.db?.columns?.find((x) => x.id === cfg.relation && x.type === "relation");
    const inv = rel ? backlinkMap(src.rows, rel.id) : null;
    const own = rows.find((r) => r?.dbId != null)?.dbId;
    setBackBroken(c.id, !!rel && own != null && rel.config?.target !== own);
    for (const row of rows) {
      if (!row.values || typeof row.values !== "object") row.values = {};
      const mine = inv && (row.dbId == null || rel.config?.target === row.dbId);
      const ids = (mine && inv.get(row.id)) || [];
      const d = Object.getOwnPropertyDescriptor(row.values, c.id);
      if (d && !d.enumerable && sameValue(d.value, ids)) continue;
      Object.defineProperty(row.values, c.id, { value: ids, enumerable: false, writable: true, configurable: true });
    }
  }
}

/** The backlink column of `columns` that mirrors relation column `relId` of database `srcId`, or null. */
export const findBacklink = (columns, srcId, relId) => (columns ?? []).find((c) => c?.type === "backlink" && c.config?.target === srcId && c.config?.relation === relId) ?? null;
/**
 * A new backlink column for the target database's `columns`: name "<source>_<relation>" (a valid, unique column name),
 * label "<Source database> (<relation label>)" (the person can rename it), config { target: srcId, relation: relId }.
 */
export function newBacklink({ srcId, srcTitle, relId, relName, relLabel }, columns) {
  const title = String(srcTitle ?? "").trim() || "Untitled";
  const taken = new Set((columns ?? []).map((c) => String(c?.name ?? "").toLowerCase()));
  return {
    id: newId(),
    name: uniqueName(toColumnName(`${title}_${relName}`, (columns ?? []).length), taken),
    label: `${title} (${relLabel || relName})`.slice(0, LABEL_MAX),
    type: "backlink",
    config: { target: srcId, relation: relId }
  };
}

const isRollupFn = (fn) => ROLLUP_FNS.some((f) => f.id === fn);

/**
 * Recompute every rollup column of `rows` (mutated). `related` is loadRelated's Map. Returns the rows that changed.
 * A rollup whose relation column or target column is gone gets "#REF!". Pure apart from reading the title index
 * (pass opts.titles(col, ids) to override it).
 */
export function applyRollups(columns, rows, related, opts = {}) {
  applyBacklinks(columns, rows, related); // before the rollups: a rollup can roll up a backlink
  const rcols = (columns ?? []).filter((c) => c?.type === "rollup");
  if (!rcols.length || !rows?.length) return [];
  const titles = opts.titles ?? relationTitles;
  const ctxRows = opts.allRows ?? rows; // the rows a rollup formula's [Col] / ALL() read (default: the rows being computed)
  const changed = new Set();
  for (const c of rcols) {
    const cfg = c.config ?? {};
    const rel = columns.find((x) => x.id === cfg.relation && isRelLike(x));
    const target = rel ? related?.get(rel.config?.target) : null;
    const tc = target?.db?.columns?.find((x) => x.id === cfg.target);
    // the related database itself missing or trashed: no related rows (not an error); a deleted column: #REF!
    const fn = typeof cfg.fn === "string" && cfg.fn ? cfg.fn : null;
    const exprSrc = typeof cfg.expr === "string" && cfg.expr.trim() ? cfg.expr : null;
    const parsed = exprSrc ? check(exprSrc, { allowSelf: true }) : null;
    const shared = { cache: new Map(), memo: new Map() };
    const broken = !rel || (fn ? !isRollupFn(fn) : !exprSrc) || (target?.db && !tc) || tc?.id === c.id;
    // with no function the formula's #self is the list of related values (what "show" gives)
    const calc = fn ?? "show";
    for (const [ri, row] of rows.entries()) {
      if (!row.values || typeof row.values !== "object") row.values = {};
      let v;
      if (broken) v = "#REF!";
      else if (!target?.db || !tc) v = computeRollup(calc, { id: "", type: "text" }, [], titles);
      else {
        const ids = Array.isArray(row.values[rel.id]) ? row.values[rel.id] : [];
        const live = [];
        const seen = new Set();
        for (const id of ids) {
          const r = typeof id === "string" && !seen.has(id) ? target.byId.get(id) : null;
          if (r) {
            seen.add(id);
            live.push(r);
          }
        }
        v = computeRollup(calc, tc, live, titles);
      }
      if (!broken && parsed) {
        try {
          v = evalRollupExpr(parsed, columns, ctxRows, ctxRows === rows ? ri : ctxRows.indexOf(row), v, shared, { relationTitles: titles, db: opts.db, databases: opts.databases });
        } catch {
          v = "#ERROR!";
        }
        shared.cache.delete(c.id);
      }
      const old = row.values[c.id];
      if (!sameValue(old, v) && !(old === undefined && v === null)) {
        row.values[c.id] = v;
        changed.add(row);
      }
    }
  }
  return [...changed];
}

/**
 * Can the computed columns (rollups, then formulas) of a database be recomputed for just the rows that were edited?
 * Yes when no column reads other rows of this database: no backlink columns, no relation back to the database itself
 * (a related row's cached values would change), and no formula or rollup formula using ALL / ROW / ROWS / VALUE / #column /
 * #row. Then a row's computed cells depend on that row alone, so recomputing the edited rows gives the same result as
 * recomputing every row.
 */
export function rowLocalColumns(columns, dbId) {
  for (const c of columns ?? []) {
    if (c?.type === "backlink") return false;
    if (c?.type === "relation" && c.config?.target === dbId) return false;
    if (c?.type === "formula" && !isRowLocalFormula(c.config?.expr)) return false;
    if (c?.type === "rollup" && c.config?.expr && !isRowLocalFormula(c.config.expr, { allowSelf: true })) return false;
  }
  return true;
}
