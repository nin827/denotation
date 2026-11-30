// After a repository constant changes, databases keep stale formula caches (row.values) until opened, and the MCP server
// reads those caches. This recomputes them in the background: one database at a time, rows saved in chunks, with a yield
// to the browser between steps. Pure of the DOM: the scheduler is injectable so tests run it synchronously.
import { applyFormulas, formulaDbRefs } from "./formula.js";
import { findDbByRef } from "./dbNames.js";
import { constantResolver, findRepo } from "./constants.js";
import { applyRollups, loadRelated, hasRelations, rowTitle } from "./relations.js";

const CHUNK = 200;
/** Run `fn` when the browser is idle (or soon after, where requestIdleCallback is missing). */
const whenIdle = (fn) => new Promise((resolve, reject) => {
  const run = () => Promise.resolve().then(fn).then(resolve, reject);
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 50);
});
const computes = (db) => db.type === "database" && !db.sourceId && !db.trashedAt && db.columns?.some((c) => c.type === "formula" || c.type === "rollup");
const hasFormula = (db) => db.type === "database" && !db.sourceId && !db.trashedAt && db.columns?.some((c) => c.type === "formula");

/**
 * Ids of the other databases whose rows the formulas (and rollup formulas) of `db` read through #column.<db>.<col> /
 * #row.<db>.<row> references. `pages` = every page (databases are found by name, or by title in brackets).
 */
export function formulaReferencedDbIds(pages, db) {
  const out = new Set();
  const dbs = (pages ?? []).filter((p) => p?.type === "database" && !p.sourceId && !p.trashedAt);
  for (const c of db?.columns ?? []) {
    const expr = c.type === "formula" ? c.config?.expr : c.type === "rollup" ? c.config?.expr : null;
    if (!expr) continue;
    for (const ref of formulaDbRefs(expr)) {
      const r = findDbByRef(dbs, ref.v, { bracket: ref.br });
      if (r.db && r.db.id !== db.id) out.add(r.db.id);
    }
  }
  return out;
}
/**
 * The other databases' rows a database's formulas read, as the `databases` option of applyFormulas: [{ db, rows }].
 * `cache` (dbId -> { db, rows, byId }, shared with loadRelated) makes each database load once per refresh.
 */
export async function loadFormulaEnv(ws, pages, db, { cache = new Map() } = {}) {
  const out = [];
  for (const id of formulaReferencedDbIds(pages, db)) {
    let e = cache.get(id);
    if (!e) {
      const page = pages.find((p) => p.id === id);
      const rows = page ? await ws.listRows(id).catch(() => []) : [];
      e = { db: page ?? null, rows, byId: new Map(rows.map((r) => [r.id, r])) };
      cache.set(id, e);
    }
    if (e.db) out.push({ db: e.db, rows: e.rows, title: (r) => rowTitle(e.db, r) }); // title: what #row.<db>.<row>.title shows
  }
  return out;
}

/**
 * Recompute one database's rollups (from its related databases, loaded through `cache`) then its formulas, and save
 * the rows that changed in chunks. Returns the number saved, or -1 when cancelled.
 */
async function recompute(ws, pages, db, { schedule, isStale, cache, constants }) {
  const rows = await ws.listRows(db.id);
  // this database's own rows stand for itself (self relations), and later databases that roll it up read them fresh
  cache.set(db.id, { db, rows, byId: new Map(rows.map((r) => [r.id, r])) });
  const related = hasRelations(db.columns) ? await loadRelated(ws, db.columns, { cache, pages }) : new Map();
  const changed = new Set(applyRollups(db.columns, rows, related));
  const databases = await loadFormulaEnv(ws, pages, db, { cache });
  for (const r of applyFormulas(db.columns, rows, { ...(constants ? { constants } : {}), db, databases, title: (r) => rowTitle(db, r) })) changed.add(r);
  const list = [...changed];
  let saved = 0;
  for (let i = 0; i < list.length; i += CHUNK) {
    if (isStale()) return -1;
    const part = list.slice(i, i + CHUNK);
    await (ws.saveRows ? ws.saveRows(part) : Promise.all(part.map((r) => ws.saveRow(r))));
    saved += part.length;
    if (i + CHUNK < list.length) await schedule(() => {});
  }
  return saved;
}

/**
 * After the rows of database `dbId` changed, recompute the rollups (and formulas) of the databases that relate to it or whose
 * formulas read it (#column.<db>.<col>, #row.<db>.<row>),
 * so their caches (read by other views and the MCP server) stay current. One level: databases that roll those up are
 * refreshed when they are opened. Returns the number of rows saved; a newer call can cancel through `isStale()`.
 * `known` (optional) = Map(dbId -> { db, rows, byId }) of databases the caller holds in memory, so a big one is not listed again.
 */
export async function refreshRelated(ws, pages, dbId, { schedule = whenIdle, isStale = () => false, known = null } = {}) {
  // known: dbId -> { db, rows, byId } the caller already holds (the open view's own rows): not read from storage again
  const cache = new Map(known ?? []);
  let saved = 0;
  for (const db of pages) {
    if (db.id === dbId || !computes(db)) continue;
    const related = db.columns.some((c) => (c.type === "relation" || c.type === "backlink") && c.config?.target === dbId);
    if (!related && !formulaReferencedDbIds(pages, db).has(dbId)) continue;
    const n = await schedule(() => (isStale() ? -1 : recompute(ws, pages, db, { schedule, isStale, cache })));
    if (n < 0 || isStale()) break;
    saved += n;
  }
  return saved;
}

/**
 * Recompute the formula (and rollup) columns of every database that belongs to repository `repoId`. `pages` is the page list,
 * `ws` provides listRows / saveRows. Returns the number of rows saved. A newer call can cancel an older one through
 * `isStale()` (checked between steps).
 */
export async function refreshFormulaCaches(ws, pages, repoId, { schedule = whenIdle, isStale = () => false } = {}) {
  const repo = pages.find((p) => p.id === repoId);
  if (!repo) return 0;
  const constants = constantResolver(repo);
  let saved = 0;
  const cache = new Map(); // each related database is loaded once for the whole refresh
  for (const db of pages) {
    if (!hasFormula(db) || findRepo(pages, db.id)?.id !== repoId) continue;
    const n = await schedule(() => (isStale() ? -1 : recompute(ws, pages, db, { schedule, isStale, cache, constants })));
    if (n > 0) saved += n;
    if (isStale()) break;
  }
  return saved;
}
