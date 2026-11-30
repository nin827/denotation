import { validate, defaultValue, reconcile, summarize, isComposite } from "./schema.js";
import { newId } from "./ids.js";
import { newView, remapFilterValues, toText } from "./dbviews.js";
import { newBlock, walk, plainText, cloneBlock, ALIAS_RE } from "./blocks/model.js";
import { markdownToBlocks } from "./blocks/markdown.js";
import { tableFromCsv, parseCsv, rowsFromCsv } from "./csv.js";
import { tableData } from "./sources.js";
import { cleanProps, propsFromRow, valuesFromProps, propsSearchText, remapPropOptions } from "./pageProps.js";
import { diffOptions, optionEdit, isOptionEdit, remapOptionValue, takeColumnEdit } from "./choice.js";
import { choiceSlots, remapStructuredChoices } from "./structured.js";
import { cleanRules } from "./autoCallouts.js";
import * as grp from "./groups.js";
import { massProp, massModify } from "./massProps.js";
import { findInPages, replaceInPages } from "./findReplace.js";
import { propNamesPending, migratePropNames, followPropRenames } from "./propNames.js";
import { followTextRenames, followOwnFormulas, followGraphRules, graphUsage, followNameRenames } from "./renameFollow.js";
import { formulaShown } from "./formula.js";
import { createWorkspaceLinks } from "./graph/workspaceLinks.js";
import { termsOf, definitionText, termLabel, termDisplayOf } from "./terms.js";
import { repoDefs, setDefs, duplicateProps, effectiveProps } from "./repoProps.js";
import { constantById, formatConstant, statusById, findRepo } from "./constants.js";
import { noteRow, noteRowRemoved, notePage, loadRelated } from "./relations.js";
import { columnNamesPending, migrateColumnNames, columnsFromHeaders, followColumnRenames } from "./columnNames.js";
import { needsTreeMigration, migrateColumnToTree, jsonView, reidentifyValues, inlineColumnTypes, remapTypeIds } from "./typeLibrary.js";
import { repoNamesPending, migrateRepoNames, newRepoName, repoNameProblem, repoLabelProblem } from "./repoNames.js";
import { dbNamesPending, planDbNames, renamedDb, newDbName, dbNameProblem, primaryKeyProblem, cleanPrimaryKey, syncKey, withPrimaryKey, keySyncPending } from "./dbNames.js";
import { lowerAscii } from "./columnNames.js";
import { renameDatabaseRefs, renameDbColumnRefs } from "./formula.js";

// id -> page index per pages array, so isTrashed / ancestors over a whole list stay O(n) instead of rebuilding the map per call.
// Holds references, so in-place edits (trashedAt, parentId) are seen; a changed length drops it.
const indexCache = new WeakMap();
const indexOf = (pages, page) => {
  const hit = indexCache.get(pages);
  // Rebuild if the length changed or the asked-for page was replaced in place.
  if (hit && hit.n === pages.length && (!page || hit.byId.get(page.id) === page)) return hit.byId;
  const byId = new Map(pages.map((p) => [p.id, p]));
  indexCache.set(pages, { n: pages.length, byId });
  return byId;
};
// Ancestor walks have no depth cap (a deep page must not escape Trash or Archive). A parent chain longer than the number
// of pages must loop, so that count is the cycle guard.
const someAncestor = (byId, page, test) => {
  for (let p = page, n = 0; p && n <= byId.size; p = byId.get(p.parentId), n++) if (test(p)) return true;
  return false;
};
export const isTrashed = (pages, page) => someAncestor(indexOf(pages, page), page, (p) => p.trashedAt);
/** True when the page or one of its parents is archived (`archivedAt`). Archived pages are out of every listing. */
export const isArchived = (pages, page) => someAncestor(indexOf(pages, page), page, (p) => p.archivedAt);
/** Trashed or archived: left out of the tree, pickers, search and chips. */
export const isHidden = (pages, page) => isTrashed(pages, page) || isArchived(pages, page);
/** True when the page is a template or sits inside one (templates are listed apart from the tree). */
export const inTemplate = (pages, page) => someAncestor(indexOf(pages, page), page, (p) => p.template);
/** Does a row (or page) body hold anything written? An empty paragraph does not count. */
export const hasWrittenBlocks = (blocks) => Array.isArray(blocks) && blocks.some((b) => b && (b.type !== "p" || String(b.text ?? "").trim() || b.children?.length));
/** Text of a cell value for page properties and rules (composite values summarised, formulas formatted). */
export const valueText = (col, v) => {
  if (v == null) return "";
  if (col.type === "formula") return formulaShown(col.config?.expr, v);
  if (isComposite(col)) return summarize(col, v);
  return toText(col, v);
};
const OPTION_TYPES = ["select", "multiSelect"];
/**
 * What a column update renames or clears in stored values: the edit the column editor confirmed (choice.js setColumnEdit), else
 * the renames that are certain (an option changed in place, the list the same length), e.g. after editing columns as JSON.
 * Select / Choice: { map, clear }; Structured: { slots: { "line:<id>" | "field:<id>": { map } } }; null for nothing.
 */
/**
 * Why `alias` cannot be a page alias (a message), or null when fine: same character rule as block aliases, unique among live
 * pages (ignoring case) and not the identifier `name` of a repository or database. `selfId` = the page being edited.
 */
export function pageAliasProblem(alias, pages = [], selfId = null) {
  if (!ALIAS_RE.test(alias)) return "Use a letter first, then letters, digits, - or _ (up to 32)";
  const want = alias.toLowerCase();
  for (const p of pages) {
    if (!p || p.id === selfId || p.trashedAt) continue;
    if (typeof p.alias === "string" && p.alias.toLowerCase() === want) return `Another page already uses "${p.alias}"`;
    if ((p.type === "repo" || p.type === "database") && typeof p.name === "string" && p.name.toLowerCase() === want) return `"${p.name}" is the name of a ${p.type === "repo" ? "repository" : "database"}`;
  }
  return null;
}
const ALIAS_MAX = 32;
/** Pages that hold `page.alias` (plain pages and linked views; repositories and databases use `name`). */
const aliasHolder = (p) => !!p && typeof p.alias === "string" && !!p.alias && p.type !== "repo" && !(p.type === "database" && !p.sourceId);
/**
 * Page aliases are lowercase (ticket 034): Map(pageId -> new alias) for every alias with capital letters or that repeats
 * another (ignoring case). Like column names (columnNames.planNames): aliases already lowercase are kept first (live pages
 * before trashed ones, then oldest first); the others are lowercased in the same order, with _2, _3 ... (within 32
 * characters) when that alias, or a repository or database name, is taken. Deterministic and idempotent.
 */
export function planPageAliases(pages) {
  const out = new Map();
  if (!Array.isArray(pages)) return out;
  const list = pages.filter(aliasHolder).sort((a, b) => ((a.trashedAt ? 1 : 0) - (b.trashedAt ? 1 : 0)) || ((a.createdAt ?? 0) - (b.createdAt ?? 0)) || String(a.id).localeCompare(String(b.id)));
  const taken = new Set();
  const rest = [];
  for (const p of list) {
    const k = p.alias.toLowerCase();
    if (p.alias === lowerAscii(p.alias) && !taken.has(k)) taken.add(k);
    else rest.push(p);
  }
  if (!rest.length) return out;
  const names = new Set(pages.filter((p) => p && (p.type === "repo" || (p.type === "database" && !p.sourceId)) && typeof p.name === "string").map((p) => p.name.toLowerCase()));
  const used = (s) => taken.has(s.toLowerCase()) || names.has(s.toLowerCase());
  for (const p of rest) {
    const base = lowerAscii(p.alias);
    let next = base;
    for (let n = 2; used(next); n++) {
      const tail = `_${n}`;
      next = `${base.slice(0, ALIAS_MAX - tail.length)}${tail}`;
    }
    taken.add(next.toLowerCase());
    if (next !== p.alias) out.set(p.id, next);
  }
  return out;
}
/** Does any page alias need planPageAliases? */
export const pageAliasesPending = (pages) => planPageAliases(pages).size > 0;
export function columnEditFor(prev, next) {
  const given = takeColumnEdit(next);
  if (given !== undefined) return given;
  if (!prev || !next) return null;
  if (OPTION_TYPES.includes(prev.type) && OPTION_TYPES.includes(next.type)) {
    const d = diffOptions(prev.config?.options, next.config?.options);
    return d.renames.length ? optionEdit(d.renames) : null;
  }
  if (prev.type === "structured" && next.type === "structured") {
    const before = new Map(choiceSlots(prev.config).map((x) => [x.key, x]));
    const slots = {};
    for (const x of choiceSlots(next.config)) {
      const b = before.get(x.key);
      const d = b ? diffOptions(b.options, x.options) : null;
      if (d?.renames.length) slots[x.key] = optionEdit(d.renames);
    }
    return Object.keys(slots).length ? { slots } : null;
  }
  return null;
}
/** A cell value with a column edit applied (see columnEditFor). */
const applyColumnEdit = (col, value, edit) => {
  if (!edit) return value;
  if (OPTION_TYPES.includes(col.type) && isOptionEdit(edit)) return remapOptionValue(value, edit);
  if (col.type === "structured" && edit.slots) return remapStructuredChoices(value, edit.slots);
  return value;
};
const freshBlocks = (blocks) => (Array.isArray(blocks) ? blocks.map((b) => cloneBlock(b)) : []);
export const ancestors = (pages, id) => {
  const byId = indexOf(pages);
  const chain = [];
  const seen = new Set();
  for (let p = byId.get(id); p && !seen.has(p); p = byId.get(p.parentId)) seen.add(p), chain.push(p);
  return chain.reverse();
};
export const descendantIds = (pages, id) => {
  const kids = new Map();
  for (const p of pages) if (p.parentId) (kids.get(p.parentId) ?? kids.set(p.parentId, []).get(p.parentId)).push(p.id);
  const out = new Set([id]);
  const todo = [id];
  while (todo.length) for (const k of kids.get(todo.pop()) ?? []) if (!out.has(k)) {
    out.add(k);
    todo.push(k);
  }
  return out;
};
export function createWorkspace(store) {
  const listeners = new Set();
  const notify = () => {
    for (const f of [...listeners]) {
      try {
        f();
      } catch {
      }
    }
  };
  // Page links (graph, backlinks): every write through the workspace re-indexes that one record.
  const links = createWorkspaceLinks();
  const track = (col, rec) => {
    try {
      if (col === "pages") links.updatePage(rec);
      else if (col === "rows") links.updateRow(rec);
    } catch {
    }
    // relation titles shown in other databases follow renamed rows and changed title columns
    try {
      if (col === "pages") notePage(rec);
      else if (col === "rows") noteRow(rec);
    } catch {
    }
  };
  const put = async (...a) => {
    await store.set(...a);
    track(a[0], a[2]);
    notify();
  };
  const del = async (...a) => {
    await store.remove(...a);
    links.remove(a[1]);
    if (a[0] === "rows") noteRowRemoved(a[1]);
    notify();
  };
  /** Rows are indexed lazily (graph, backlinks): lists them once, then saves keep the index current. */
  let rowsLoading = null;
  const ensureLinkRows = () => {
    if (links.rowsReady) return Promise.resolve(links);
    return rowsLoading ??= store.list("rows").then((rows) => {
      links.setRows(rows);
      return links;
    }).finally(() => {
      rowsLoading = null;
    });
  };
  const onDataChange = (f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  };
  const byCreated = (a, b) => a.createdAt - b.createdAt;
  /**
   * Column names (ticket 032): database pages from older versions (local data, sync pulls, imports, the MCP server) have
   * free-text column names. Every page list checks for them; when there are any, columnNames.migrateColumnNames converts
   * them (with the formulas, LOOKUP strings, row templates and rules that refer to them) and the changed pages are saved
   * at once with their updatedAt unchanged (a converted copy must never beat another device's newer edit in last-write-wins
   * merging; the conversion is the same everywhere). The
   * conversion is deterministic and idempotent: devices that convert the same page get the same result.
   * Names are lowercase only: column, database and repository names with capital letters are lowercased here too (deduped
   * with _2, _3 ...; the old name becomes the label / title when there is none), with the references that follow them.
   *
   * Extending: add the pending check to `namesPending` and a step to `migrateNames`; a step changes pages only through
   * `edit(id)` (or by putting its own copy into `changed`) and adds to `last` the pages whose own names it renames.
   */
  const namesPending = [columnNamesPending, dbNamesPending, repoNamesPending, propNamesPending, keySyncPending, pageAliasesPending];
  let migrating = null;
  const migrateNames = async () => {
    const list = await store.list("pages");
    const have = new Map(list.map((p) => [p.id, p]));
    const changed = new Map(); // id -> the copy to save
    const last = new Set(); // pages whose own names change: saved after the pages that refer to them
    const edit = (id) => changed.get(id) ?? changed.set(id, structuredClone(have.get(id))).get(id);
    // 1. column names, with the formulas (own [x], LOOKUP strings), row templates and rules that name them
    const { changed: cols, renames } = migrateColumnNames(list);
    for (const p of cols) changed.set(p.id, p);
    for (const id of renames.keys()) last.add(id);
    // 2. database names (dbNames.js, used by #column.<db>.<col> / #row.<db>.<row>)
    const dbRenames = planDbNames(list);
    for (const [id, name] of dbRenames) {
      const t = edit(id);
      Object.assign(t, renamedDb(t, name));
      last.add(id);
    }
    // 3. #column / #row / VALUE references to renamed databases and columns, resolved against the old names
    for (const [id, p] of followNameRenames(list, renames, dbRenames, (id) => changed.get(id))) changed.set(id, p);
    // 4. repository names (repo.name, see repoNames.js)
    for (const r of migrateRepoNames(list)) Object.assign(edit(r.id), { name: r.name, title: r.title });
    // 5. graph style rules naming a column by its old name follow the conversion (ticket 031): one map per repository (a name
    // that two databases convert differently is left alone), and a rule is kept while another property of the repository still uses the old name
    const perRepo = new Map(); // repoId -> Map(from -> to | null when ambiguous)
    for (const [dbId, m] of renames) {
      let repo = null;
      for (let p = have.get(have.get(dbId)?.parentId), n = 0; p && n < 100; p = have.get(p.parentId), n++) if (p.type === "repo") { repo = p; break; }
      if (!repo || !Array.isArray(repo.graphRules)) continue;
      const mm = perRepo.get(repo.id) ?? perRepo.set(repo.id, new Map()).get(repo.id);
      for (const r of m.values()) mm.set(r.from, mm.has(r.from) && mm.get(r.from) !== r.to ? null : r.to);
    }
    for (const [repoId, mm] of perRepo) {
      const propRenames = new Map([...mm].filter(([, to]) => to != null));
      const usage = graphUsage(list, repoId, (dbId, c) => renames.get(dbId)?.has(c.id));
      const next = followGraphRules((changed.get(repoId) ?? have.get(repoId)).graphRules, { propRenames, usage });
      if (next) edit(repoId).graphRules = next;
    }
    // 6. page property names (ticket 035, propNames.js): run on the pages as converted so far; the copies carry both conversions
    for (const p of migratePropNames(list.map((p) => changed.get(p.id) ?? p))) changed.set(p.id, p);
    // 7. key column = primary key (ticket 034, dbNames.syncKey): an explicit primary key marks its columns, else the first key
    // column becomes the primary key; other key marks are cleared
    for (const p of list) {
      const cur = changed.get(p.id) ?? p;
      if (cur?.type !== "database" || cur.sourceId) continue;
      const s = syncKey(cur);
      if (s === cur) continue;
      const t = edit(p.id);
      t.columns = s.columns;
      if (s.primaryKey === undefined) delete t.primaryKey;
      else t.primaryKey = s.primaryKey;
    }
    // 8. page aliases are lowercase and unique ignoring case (planPageAliases); links store page ids, so nothing else follows
    for (const [id, alias] of planPageAliases(list.map((p) => changed.get(p.id) ?? p))) {
      edit(id).alias = alias;
      last.add(id);
    }
    if (!changed.size) return 0;
    // updatedAt is kept: the conversion is deterministic, so devices that convert the same page write the same content, and a
    // converted copy must never beat another device's newer edit in last-write-wins merging.
    const order = [...changed.values()].sort((a, b) => (last.has(a.id) ? 1 : 0) - (last.has(b.id) ? 1 : 0));
    for (const p of order) {
      await store.set("pages", p.id, p);
      track("pages", p);
    }
    notify();
    return order.length;
  };
  const ensureColumnNames = async (list) => {
    if (!namesPending.some((pending) => pending(list))) return list;
    try {
      await (migrating ??= migrateNames().finally(() => {
        migrating = null;
      }));
    } catch {
      return list; // a store that cannot save (read-only, locked) keeps showing the old names
    }
    return store.list("pages");
  };
  /**
   * Lazy migration of Custom (JSON) columns (ticket 025): a column with legacy typeText becomes its own tree with internal ids and its
   * rows' values are rewritten from names to ids. Order: the column with the tree (the old text kept as `typeBackup`, marking the run
   * unfinished), then the changed rows, then the column without the backup. Deterministic (ids from the text and the column id), so
   * devices agree and an interrupted run simply continues. Every write re-reads its record first and changes only the column /
   * `values[column id]` if it is still what was converted (anything edited meanwhile is left alone); updatedAt is kept (a migrated
   * copy must not beat a newer edit elsewhere). A column that cannot be converted stays as it is and is listed by skippedJsonColumns().
   * Never throws (a store that cannot save keeps the old form).
   */
  let migratingJson = null;
  const jsonSkipped = new Map(); // "<db>:<col>:<typeText>" -> { dbId, dbTitle, colId, name, reason }
  const jsonKey = (db, col) => `${db.id}:${col.id}:${col.typeText ?? ""}`;
  const jsonPending = (p) => p.type === "database" && !p.sourceId && Array.isArray(p.columns) && p.columns.some((c) => needsTreeMigration(c) && !jsonSkipped.has(jsonKey(p, c)));
  const sameCol = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const patchColumn = async (dbId, colId, expect, next) => {
    const fresh = await store.get("pages", dbId);
    const cur = fresh?.columns?.find?.((c) => c.id === colId);
    if (!cur || !sameCol(cur, expect)) return false;
    fresh.columns = fresh.columns.map((c) => c.id === colId ? next : c);
    await put("pages", dbId, fresh); // no updatedAt change
    return true;
  };
  const migrateJsonTypes = async () => {
    for (const db of (await store.list("pages")).filter(jsonPending)) {
      for (const col of db.columns.filter((c) => needsTreeMigration(c) && !jsonSkipped.has(jsonKey(db, c)))) {
        const bad = (reason) => jsonSkipped.set(jsonKey(db, col), { dbId: db.id, dbTitle: db.title || "Untitled", colId: col.id, name: col.name, reason });
        const probe = migrateColumnToTree(col, []);
        if (probe.status !== "ok") {
          bad(probe.error ?? "the type text does not parse");
          continue;
        }
        const rowsNow = await listRows(db.id);
        const orig = new Map(rowsNow.map((r) => [r.id, r.values?.[col.id]]));
        const m = migrateColumnToTree(col, rowsNow);
        if (m.status !== "ok") {
          bad(m.error ?? "a value would not survive");
          continue;
        }
        let at = col;
        if (!col.schema) {
          if (!(await patchColumn(db.id, col.id, col, m.column))) continue; // changed meanwhile: next load
          at = m.column;
        }
        for (const row of m.rows) {
          const fresh = await store.get("rows", row.id);
          if (!fresh || JSON.stringify(fresh.values?.[col.id]) !== JSON.stringify(orig.get(row.id))) continue; // edited meanwhile: left as it is
          fresh.values = { ...fresh.values, [col.id]: row.values[col.id] };
          await put("rows", fresh.id, fresh); // no updatedAt change
        }
        await patchColumn(db.id, col.id, at, m.finalColumn);
      }
    }
  };
  const ensureJsonTypes = async (list) => {
    if (!list.some(jsonPending)) return list;
    try {
      await (migratingJson ??= migrateJsonTypes().finally(() => {
        migratingJson = null;
      }));
    } catch {
      return list;
    }
    return store.list("pages");
  };
  const listPages = async () => {
    const list = (await ensureJsonTypes(await ensureColumnNames(await store.list("pages")))).sort(byCreated);
    links.syncPages(list); // pages changed outside the workspace (sync pulls, imports) are re-indexed here
    return list;
  };
  const getPage = (id) => store.get("pages", id);
  const savePage = async (page) => {
    page.updatedAt = Date.now();
    await put("pages", page.id, page);
    return page;
  };
  const createPage = async ({ type = "doc", title = "Untitled", parentId = null, sourceId = null, viewType = null } = {}) => {
    const now = Date.now();
    const page = { id: newId(), type, title, parentId, createdAt: now, updatedAt: now };
    if (type === "repo") {
      page.parentId = null;
      page.name = newRepoName(title, await store.list("pages"));
    } else if (type === "database" && sourceId) {
      const src = await getPage(sourceId);
      if (!src || src.type !== "database") throw new Error("The source database was not found.");
      if (src.sourceId) return createPage({ type, title, parentId, sourceId: src.sourceId, viewType });
      page.sourceId = sourceId;
      page.columns = [];
      page.views = [newView(viewType || "table", src, viewType ? void 0 : "Table")];
      page.icon = "icon:link-2";
    } else if (type === "database") {
      page.name = newDbName(title, await store.list("pages"));
      page.columns = [{ id: newId(), name: "name", label: "Name", type: "text", config: {} }];
      page.rowPages = false; // new databases: rows are data only until Row pages is turned on
      if (viewType === "sheet") {
        page.columns.push({ id: newId(), name: "column_2", label: "Column 2", type: "text", config: {} }, { id: newId(), name: "column_3", label: "Column 3", type: "text", config: {} });
        page.views = [newView("sheet", page)];
        page.icon = "icon:sheet";
      }
    } else {
      page.blocks = [newBlock("p")];
    }
    await put("pages", page.id, page);
    if (type === "database" && viewType === "sheet" && !sourceId) for (let i = 0; i < 5; i++) await createRow(page);
    return page;
  };
  /**
   * Repository label (title, free text) and name (identifier, unique among repositories ignoring case). Either may be
   * left out. Throws with the reason when the name is not valid or taken. Returns the saved repository.
   */
  const renameRepo = async (id, { label, name } = {}) => {
    const repo = await getPage(id);
    if (!repo || repo.type !== "repo") throw new Error("That repository was not found.");
    if (label !== undefined) {
      const why = repoLabelProblem(label);
      if (why) throw new Error(why);
      repo.title = String(label).trim();
    }
    if (name !== undefined && name !== repo.name) {
      const why = repoNameProblem(name, await store.list("pages"), id);
      if (why) throw new Error(why);
      repo.name = name;
    }
    return savePage(repo);
  };
  /**
   * Database title (label) and name (identifier used by #column.<name>.<col> / #row.<name>.<row>; unique among databases ignoring
   * case). Either may be left out. A new name is followed by the formulas of every database that referred to the old one.
   * Throws with the reason when the name is not valid or taken. Returns the saved database.
   */
  const renameDatabase = async (id, { label, name } = {}) => {
    const db = await getPage(id);
    if (!db || db.type !== "database" || db.sourceId) throw new Error("That database was not found.");
    const list = await store.list("pages");
    const old = db.name;
    if (label !== undefined) {
      const t = String(label).trim();
      if (t.length > 200) throw new Error("The label is too long (200 characters at most)");
      db.title = t;
    }
    if (name !== undefined && name !== old) {
      const why = dbNameProblem(name, list, id);
      if (why) throw new Error(why);
      db.name = name;
      if (typeof old === "string" && old) {
        for (const p of list) {
          if (p.type !== "database" || p.sourceId || !Array.isArray(p.columns)) continue;
          const target = p.id === id ? db : p;
          let touched = false;
          const cols = target.columns.map((c) => {
            const e = c.type === "formula" || (c.type === "rollup" && c.config?.expr) ? c.config?.expr : null;
            const n = e ? renameDatabaseRefs(e, old, name, db.title) : e;
            if (!e || n === e) return c;
            touched = true;
            return { ...c, config: { ...c.config, expr: n } };
          });
          if (!touched) continue;
          target.columns = cols;
          if (p.id !== id) await savePage(target);
        }
      }
    }
    return savePage(db);
  };
  /** The primary key of a database: an array of its column ids (one or more); empty = the first text column. */
  const setPrimaryKey = async (id, ids) => {
    const db = await getPage(id);
    if (!db || db.type !== "database" || db.sourceId) throw new Error("That database was not found.");
    const why = primaryKeyProblem(db, ids);
    if (why) throw new Error(why);
    // the primary key is the key column: its text / number columns are marked key: true, the others unmarked
    const next = withPrimaryKey(db, ids);
    db.columns = next.columns;
    if (next.primaryKey === undefined) delete db.primaryKey;
    else db.primaryKey = next.primaryKey;
    return savePage(db);
  };
  const CSV_MAX_ROWS = 5e3;
  // imported cells: valid values as they are, others reconciled (choice keeps its known options) or defaulted
  const checked = (col, v) => {
    const r = validate(col, v);
    return r.ok ? r.value : reconcile(col, v);
  };
  const importCsv = async ({ text, title = "Imported data", parentId = null }) => {
    const t = tableFromCsv(parseCsv(text));
    if (!t.columns.length) throw new Error("That file has no data.");
    if (t.rows.length > CSV_MAX_ROWS) throw new Error(`Too many rows (${t.rows.length}). The limit is ${CSV_MAX_ROWS}.`);
    const db = await createPage({ type: "database", title, parentId });
    const named = columnsFromHeaders(t.columns.map((c) => c.name));
    db.columns = t.columns.map((c, i) => ({ id: newId(), ...named[i], type: c.type, config: {} }));
    await savePage(db);
    await createRows(db, t.rows.map((r) => Object.fromEntries(db.columns.map((c, i) => [c.id, checked(c, r[i])]))));
    return { db, rows: t.rows.length };
  };
  /**
   * Makes a real database from a table block (first row = column names, every column text, one row per table row)
   * as a page under `parentId`. The caller swaps the block for a view block. The key column becomes the primary key.
   */
  const createDatabaseFromTable = async ({ block, title = "Table", parentId = null }) => {
    const t = tableData(block);
    const db = await createPage({ type: "database", title: String(title).trim() || "Table", parentId });
    const named = columnsFromHeaders(t.columns.map((c) => c.name));
    db.columns = t.columns.map((c, i) => ({ id: newId(), ...named[i], type: "text", config: {} }));
    if (t.keyIndex > 0) Object.assign(db, withPrimaryKey(db, db.columns[t.keyIndex].id));
    await savePage(db);
    await createRows(db, t.rows.map((r) => Object.fromEntries(db.columns.map((c, i) => [c.id, r.values[t.columns[i].id]]))));
    return { db, rows: t.rows.length };
  };
  const appendCsv = async (db, text) => {
    // relation cells are matched by the titles of the target's rows, so load those first
    if (db.columns.some((c) => c.type === "relation")) await loadRelated({ getPage, listRows }, db.columns).catch(() => {});
    const { rows, matched } = rowsFromCsv(parseCsv(text), db.columns);
    if (!rows.length) throw new Error("That file has no rows.");
    if (!matched) throw new Error("No column of the file matches this database.");
    if (rows.length > CSV_MAX_ROWS) throw new Error(`Too many rows (${rows.length}). The limit is ${CSV_MAX_ROWS}.`);
    return createRows(db, rows.map((patch) => {
      const clean = {};
      for (const c of db.columns) if (c.id in patch) clean[c.id] = checked(c, patch[c.id]);
      return clean;
    }));
  };
  const listRows = async (dbId) => (await store.list("rows", { dbId })).sort(byCreated);
  // createdAt strictly increases within a session, so rows made in one millisecond (or one batch) keep their order.
  let lastCreated = 0;
  const makeRow = (db, patch = {}) => ({
    id: newId(),
    dbId: db.id,
    createdAt: (lastCreated = Math.max(Date.now(), lastCreated + 1e-3)),
    values: { ...Object.fromEntries(db.columns.filter((c) => c.type !== "backlink").map((c) => [c.id, defaultValue(c)])), ...patch }
  });
  /** Save many records of one collection in one batch (store.setMany when the adapter has it), then notify once. */
  const putMany = async (col, list) => {
    if (!list.length) return;
    if (typeof store.setMany === "function") await store.setMany(col, list);
    else for (const r of list) await store.set(col, r.id, r);
    for (const r of list) track(col, r);
    notify();
  };
  const createRow = async (db, patch = {}) => {
    const row = makeRow(db, patch);
    await put("rows", row.id, row);
    return row;
  };
  const createRows = async (db, patches) => {
    const rows = patches.map((p) => makeRow(db, p));
    await putMany("rows", rows);
    return rows;
  };
  const saveRow = (row) => {
    row.updatedAt = Date.now();
    return put("rows", row.id, row);
  };
  /** saveRow for many rows at once (formula recompute, paste, column changes). */
  const saveRows = (rows) => {
    const list = [...rows];
    const now = Date.now();
    for (const r of list) r.updatedAt = now;
    return putMany("rows", list);
  };
  const deleteRow = (id) => del("rows", id);
  /**
   * New columns for a database: every row is reconciled to them. Renamed columns (by name) are followed by LOOKUP strings in other
   * databases, row-template properties and automatic-callout rules (the caller renames this database's own formula references). Option renames (and clears the column editor confirmed) are
   * applied first, to row values, this database's view filters, linked views of it and its row templates, so nothing is lost.
   */
  const updateColumns = async (db, columns) => {
    const rows = await listRows(db.id);
    const oldColumns = Array.isArray(db.columns) ? db.columns : [];
    const before = new Map(oldColumns.map((c) => [c.id, c]));
    const edits = new Map();
    for (const c of columns) {
      const e = columnEditFor(before.get(c.id), c);
      if (e) edits.set(c.id, e);
    }
    followOwnFormulas(columns, before, edits); // formula literals compared with a renamed option
    // the key column is the primary key: a key switch turned on or off moves db.primaryKey with it (dbNames.syncKey)
    const keyedDb = syncKey({ ...db, columns }, oldColumns);
    columns = keyedDb.columns;
    if (keyedDb.primaryKey === undefined) delete db.primaryKey;
    else db.primaryKey = keyedDb.primaryKey;
    db.columns = columns;
    for (const [id, e] of edits) remapFilterValues(db.views, id, e);
    // renamed columns: LOOKUP strings in other databases, row templates and rules follow (the editor renames this database's formulas)
    if (columns.some((c) => before.has(c.id) && before.get(c.id).name !== c.name)) {
      const follow = followColumnRenames(await store.list("pages"), db, oldColumns, columns);
      if (follow.autoCallouts) db.autoCallouts = follow.autoCallouts;
      // formulas of other databases that read a renamed column of this one: #column.<db>.<col>, #row.<db>.<row>.<col>, VALUE("<db>", key, "<col>")
      const renamed = columns.filter((c) => before.has(c.id) && before.get(c.id).name !== c.name).map((c) => [before.get(c.id).name, c.name]);
      const out = new Map(follow.pages.map((p) => [p.id, p]));
      for (const p of await store.list("pages")) {
        if (p.id === db.id || p.type !== "database" || p.sourceId || !Array.isArray(p.columns)) continue;
        let target = out.get(p.id) ?? p;
        let touched = false;
        const cols = target.columns.map((c) => {
          const e = c.type === "formula" || (c.type === "rollup" && c.config?.expr) ? c.config?.expr : null;
          if (!e) return c;
          const n = renamed.reduce((x, [a, b]) => renameDbColumnRefs(x, db, a, b), e);
          if (n === e) return c;
          touched = true;
          return { ...c, config: { ...c.config, expr: n } };
        });
        if (!touched) continue;
        out.set(p.id, { ...target, columns: cols });
      }
      for (const p of out.values()) await savePage(p);
    }
    await savePage(db);
    if ([...edits.values()].some((e) => e.map?.size || e.clear?.size)) await followOptionEdits(db, columns, before, edits);
    const changed = [];
    // a Custom (JSON) column that becomes another type: its values (internal ids) are carried over as names
    const leaving = new Map(columns.filter((c) => c.type !== "json" && before.get(c.id)?.type === "json").map((c) => [c.id, jsonView(before.get(c.id))]));
    for (const row of rows) {
      const next = Object.fromEntries(columns.map((c) => [
        c.id,
        c.id in row.values ? reconcile(c, applyColumnEdit(c, leaving.has(c.id) && row.values[c.id] != null ? leaving.get(c.id).toNames(row.values[c.id]) : row.values[c.id], edits.get(c.id))) : defaultValue(c)
      ]));
      if (JSON.stringify(next) !== JSON.stringify(row.values)) {
        row.values = next;
        changed.push(row);
      }
    }
    await saveRows(changed);
    // a Custom (JSON) column that stays json with a replaced tree (new ids): values move by name; each row is re-read first
    for (const c of columns) {
      const o = before.get(c.id);
      if (c.type !== "json" || o?.type !== "json") continue;
      for (const m of reidentifyValues(o, c, rows)) {
        const fresh = await store.get("rows", m.id);
        if (!fresh || JSON.stringify(fresh.values?.[c.id]) !== JSON.stringify(m.from)) continue; // edited meanwhile: left as it is
        fresh.values = { ...fresh.values, [c.id]: m.to };
        fresh.updatedAt = Date.now();
        await put("rows", fresh.id, fresh);
      }
    }
    // last, so a failure part-way leaves rules that lag behind the data (as before this feature) rather than ahead of it
    await followNamesInText(db, oldColumns, edits);
  };
  /**
   * Names stored as text follow decided renames (ticket 031): automatic-callout rules (templates, rows), graph style rules of the
   * repository, view-block custom views and inline value() lookups. This database's rows are read again here (after their values
   * were saved), so only fields the follow changes are written over fresh data. Other databases' rows are listed only for a
   * column-name or option rename, and only those whose body holds a view block or inline formula are touched.
   */
  const followNamesInText = async (db, oldColumns, edits) => {
    const nameChanged = db.columns.some((c) => oldColumns.some((o) => o.id === c.id && o.name !== c.name));
    const labelChanged = db.columns.some((c) => oldColumns.some((o) => o.id === c.id && (o.label ?? "") !== (c.label ?? "")));
    const optionsChanged = [...edits.values()].some((e) => e.map?.size);
    if (!nameChanged && !labelChanged && !optionsChanged) return;
    const pages = (await store.list("pages")).filter((p) => p.id !== db.id);
    const own = await listRows(db.id);
    const others = nameChanged || optionsChanged
      ? (await store.list("rows")).filter((r) => r.dbId !== db.id && Array.isArray(r.blocks) && r.blocks.length && /"dbview"|\{\{=/.test(JSON.stringify(r.blocks)))
      : [];
    const out = followTextRenames({ db, pages, rows: [...own, ...others], oldColumns, edits });
    for (const p of out.pages) await savePage(p);
    if (out.rows.length) await saveRows(out.rows);
  };
  /** Linked views (their filters) and row templates (their Select / Choice properties) of a database follow option edits. */
  const followOptionEdits = async (db, columns, before, edits) => {
    for (const p of await listPages()) {
      if (p.id === db.id) continue;
      let dirty = false;
      if (p.sourceId === db.id && Array.isArray(p.views)) {
        for (const [id, e] of edits) if (remapFilterValues(p.views, id, e)) dirty = true;
      }
      if (p.templateFor === db.id && Array.isArray(p.props)) {
        p.props = p.props.map((prop) => {
          const name = String(prop?.name ?? "").toLowerCase();
          const col = columns.find((c) => edits.has(c.id) && OPTION_TYPES.includes(c.type) && [c.name, c.label, before.get(c.id)?.name, before.get(c.id)?.label].some((n) => n && String(n).trim().toLowerCase() === name));
          const next = col ? remapPropOptions(prop, edits.get(col.id)) : prop;
          if (next !== prop && JSON.stringify(next) !== JSON.stringify(prop)) dirty = true;
          return next;
        });
      }
      if (dirty) await savePage(p);
    }
  };
  const deletePage = async (id) => {
    const pages = await listPages();
    const doomed = descendantIds(pages, id);
    for (const p of pages) {
      if (!doomed.has(p.id)) continue;
      if (p.type === "database") {
        for (const r of await listRows(p.id)) await deleteRow(r.id);
      }
      await del("pages", p.id);
    }
    return [...doomed];
  };
  const trashPage = async (id) => {
    const p = await getPage(id);
    if (!p) return null;
    p.trashedAt = Date.now();
    delete p.archivedAt;
    return savePage(p);
  };
  const restorePage = async (id) => {
    const pages = await listPages();
    const p = pages.find((x) => x.id === id);
    if (!p) return null;
    delete p.trashedAt;
    delete p.archivedAt;
    rehome(pages, p);
    return savePage(p);
  };
  // Back to the parent it came from, or the root of its repository (else the first live one) when that is gone.
  const rehome = (pages, p) => {
    if (p.type === "repo") return;
    const parent = pages.find((x) => x.id === p.parentId);
    if (parent && !isHidden(pages, parent) && ["doc", "repo"].includes(parent.type)) return;
    const own = ancestors(pages, p.id).find((x) => x.type === "repo" && x.id !== p.id && !isHidden(pages, x));
    p.parentId = own?.id ?? pages.find((x) => x.type === "repo" && !isHidden(pages, x) && x.id !== p.id)?.id ?? null;
  };
  /** Archive: out of the tree, search and pickers, read-only until restored. */
  const archivePage = async (id) => {
    const p = await getPage(id);
    if (!p || p.type === "repo" || p.type === "sync") return null;
    p.archivedAt = Date.now();
    return savePage(p);
  };
  const listArchive = async () => {
    const pages = await listPages();
    return pages.filter((p) => p.archivedAt && p.type !== "sync" && !isTrashed(pages, p) && !isArchived(pages, { ...p, archivedAt: 0 })).sort((a, b) => b.archivedAt - a.archivedAt);
  };
  /**
   * Restores an archived page. A row body archived from a database goes back into its row when that row still exists,
   * its database has row pages on and the row body is empty; otherwise the page returns to its parent (or the root of
   * its repository). Returns { page } or { row }.
   */
  const unarchivePage = async (id) => {
    const pages = await listPages();
    const p = pages.find((x) => x.id === id);
    if (!p) return null;
    const from = p.archivedFrom;
    if (from?.rowId) {
      const row = await getRow(from.rowId);
      const db = row && pages.find((x) => x.id === row.dbId);
      if (row && db && !isHidden(pages, db) && db.rowPages !== false && !hasWrittenBlocks(row.blocks)) {
        row.blocks = p.blocks ?? [];
        await saveRow(row);
        await del("pages", p.id);
        return { row };
      }
    }
    delete p.archivedAt;
    rehome(pages, p);
    return { page: await savePage(p) };
  };
  /** Archived page -> Trash (it can still be restored from there). */
  const archiveToTrash = async (id) => {
    const p = await getPage(id);
    if (!p) return null;
    delete p.archivedAt;
    p.trashedAt = Date.now();
    return savePage(p);
  };
  /** Turns a row body into its own page (title, row values as properties, link back), archived or in the Trash. */
  const rowBodyToPage = async (db, row, mode = "archive") => {
    const nameCol = db.columns?.[0];
    const now = Date.now();
    const parent = (await listPages()).find((x) => x.id === db.parentId);
    const page = {
      id: newId(),
      type: "doc",
      title: (nameCol ? valueText(nameCol, row.values?.[nameCol.id]) : "").trim() || "Untitled",
      parentId: parent && ["doc", "repo"].includes(parent.type) ? parent.id : db.parentId ?? null,
      createdAt: now,
      updatedAt: now,
      props: propsFromRow(db.columns, row, valueText),
      archivedFrom: { dbId: db.id, rowId: row.id, dbTitle: db.title || "Untitled" },
      blocks: row.blocks
    };
    if (row.icon) page.icon = row.icon;
    if (row.iconFile) page.iconFile = row.iconFile;
    if (mode === "trash") page.trashedAt = now;
    else page.archivedAt = now;
    await put("pages", page.id, page);
    delete row.blocks;
    await saveRow(row);
    return page;
  };
  /** Rows of a database whose page body holds something. */
  const rowsWithBodies = async (dbId) => (await listRows(dbId)).filter((r) => hasWrittenBlocks(r.blocks));
  /**
   * Row pages on/off. Off with written row bodies needs `bodies`: "archive" or "trash" (each body becomes a page there);
   * without it nothing changes and { needs: n } is returned. Empty bodies are just dropped.
   */
  const setRowPages = async (dbId, on, { bodies = null } = {}) => {
    const db = await getPage(dbId);
    if (!db || db.type !== "database" || db.sourceId) return { ok: false };
    if (on) {
      db.rowPages = true;
      await savePage(db);
      return { ok: true, moved: 0 };
    }
    const written = await rowsWithBodies(db.id);
    if (written.length && !["archive", "trash"].includes(bodies)) return { ok: false, needs: written.length };
    for (const r of written) await rowBodyToPage(db, r, bodies);
    for (const r of await listRows(db.id)) {
      if (r.blocks) {
        delete r.blocks;
        await saveRow(r);
      }
    }
    db.rowPages = false;
    await savePage(db);
    return { ok: true, moved: written.length };
  };
  /** Marks a page as a template (optionally a row template for database `templateFor`), or back to a normal page. */
  const setTemplate = async (id, on, { templateFor } = {}) => {
    const p = await getPage(id);
    if (!p || p.type === "repo" || p.type === "sync") return null;
    if (on) p.template = true;
    else {
      delete p.template;
      delete p.templateFor;
    }
    if (on && templateFor !== undefined) {
      if (templateFor) p.templateFor = templateFor;
      else delete p.templateFor;
    }
    return savePage(p);
  };
  /** Live templates (not trashed or archived); `forDb` limits to row templates of that database, `pagesOnly` to page templates. */
  const listTemplates = async ({ forDb = null, pagesOnly = false } = {}) => {
    const pages = await listPages();
    return pages.filter((p) => p.template && p.type !== "sync" && !isHidden(pages, p) && (forDb ? p.templateFor === forDb : pagesOnly ? !p.templateFor : true));
  };
  // Rules get fresh ids; rules the template already pinned as blocks stay pinned on the copy.
  const copyRules = (t, target) => {
    const map = new Map();
    const rules = cleanRules(t.autoCallouts).map((r) => {
      const id = newId();
      map.set(r.id, id);
      return { ...r, id };
    });
    if (rules.length) target.autoCallouts = rules;
    const pinned = (Array.isArray(t.pinnedRules) ? t.pinnedRules : []).map((id) => map.get(id)).filter(Boolean);
    if (pinned.length) target.pinnedRules = pinned;
  };
  /** A new page from a template: blocks (fresh ids), properties and automatic-callout rules are copied. */
  const createFromTemplate = async (templateId, parentId) => {
    const t = await getPage(templateId);
    if (!t || !t.template) throw new Error("That template was not found.");
    const page = await createPage({ type: "doc", title: t.title || "Untitled", parentId });
    if (t.icon) page.icon = t.icon;
    if (t.iconFile) page.iconFile = t.iconFile;
    if (t.cover) page.cover = t.cover;
    for (const k of ["fullWidth", "smallText"]) if (t[k]) page[k] = true;
    page.blocks = t.blocks?.length ? freshBlocks(t.blocks) : page.blocks;
    const props = cleanProps(t.props).map((p) => ({ ...p, id: newId() }));
    if (props.length) page.props = props;
    copyRules(t, page);
    return savePage(page);
  };
  /** A new row from a row template: values from properties matched by column name, body and rules copied. */
  const createRowFromTemplate = async (db, templateId) => {
    const t = await getPage(templateId);
    if (!t || !t.template) throw new Error("That template was not found.");
    const patch = {};
    for (const [colId, v] of Object.entries(valuesFromProps(db.columns, t.props))) {
      const col = db.columns.find((c) => c.id === colId);
      const r = validate(col, v);
      if (r.ok) patch[colId] = r.value;
    }
    const nameCol = db.columns[0];
    if (nameCol && !(nameCol.id in patch) && nameCol.type === "text" && t.title) patch[nameCol.id] = t.title;
    const row = await createRow(db, patch);
    if (hasWrittenBlocks(t.blocks)) row.blocks = freshBlocks(t.blocks);
    copyRules(t, row);
    if (t.icon) row.icon = t.icon;
    if (t.iconFile) row.iconFile = t.iconFile;
    if (row.blocks || row.autoCallouts || row.icon || row.iconFile) await saveRow(row);
    return row;
  };
  const listTrash = async () => {
    const pages = await listPages();
    return pages.filter((p) => p.trashedAt && p.type !== "sync" && !isTrashed(pages, { ...p, trashedAt: 0 })).sort((a, b) => b.trashedAt - a.trashedAt);
  };
  const emptyTrash = async () => {
    const roots = await listTrash();
    let n = 0;
    for (const p of roots) n += (await deletePage(p.id)).length;
    return n;
  };
  const setFavorite = async (id, on) => {
    const p = await getPage(id);
    if (!p) return null;
    if (on) p.favorite = true;
    else delete p.favorite;
    return savePage(p);
  };
  /** Set (or, with an empty value, remove) a plain page's alias. Throws a readable Error when the alias is invalid or taken. */
  const setPageAlias = async (id, alias) => {
    const p = await getPage(id);
    if (!p) return null;
    const v = lowerAscii(String(alias ?? "").trim()); // aliases are lowercase
    if (v) {
      const bad = pageAliasProblem(v, await listPages(), id);
      if (bad) throw new Error(`${bad}.`);
      p.alias = v;
    } else delete p.alias;
    return savePage(p);
  };
  // Hidden pages are left out of the sidebar tree only (still linked, found, opened and graphed); absent = shown.
  const setHidden = async (id, on) => {
    const p = await getPage(id);
    if (!p || p.type === "repo" || p.type === "sync") return null;
    if (on) p.hidden = true;
    else delete p.hidden;
    return savePage(p);
  };
  // Sidebar order among siblings. A page's sort key is `order` if set, else its createdAt, so unordered pages need no write.
  // `ids` = the siblings as the sidebar shows them in their NEW order; only `movedId` is written (midpoint between its new
  // neighbours' keys). If the gap is used up, the shown siblings that already have an order are renumbered (rare).
  const reorderPages = async (parentId, ids, movedId) => {
    const pgs = [];
    for (const id of ids) {
      const p = await getPage(id);
      if (!p || (p.parentId ?? null) !== (parentId ?? null)) return 0;
      pgs.push(p);
    }
    const i = ids.indexOf(movedId);
    if (i < 0) return 0;
    const key = (p) => Number.isFinite(p.order) ? p.order : Number.isFinite(p.createdAt) ? p.createdAt : 0;
    const prev = i > 0 ? key(pgs[i - 1]) : null;
    const next = i < pgs.length - 1 ? key(pgs[i + 1]) : null;
    let order;
    if (prev === null && next === null) return 0;
    if (prev === null) order = next - 1;
    else if (next === null) order = prev + 1;
    else order = (prev + next) / 2;
    const ok = (prev === null || order > prev) && (next === null || order < next);
    if (ok) {
      if (pgs[i].order === order) return 0;
      pgs[i].order = order;
      await savePage(pgs[i]);
      return 1;
    }
    // no room between the neighbours: renumber the shown pages that already have an order, plus the moved one
    const base = Math.min(...pgs.map(key));
    let n = 0;
    for (const [k, p] of pgs.entries()) {
      if (p.id !== movedId && !Number.isFinite(p.order)) continue;
      const want = base + k;
      if (p.order === want) continue;
      p.order = want;
      await savePage(p);
      n++;
    }
    return n;
  };
  const movePage = async (id, parentId) => {
    const pages = await listPages();
    const p = pages.find((x) => x.id === id);
    const target = parentId ? pages.find((x) => x.id === parentId) : null;
    if (!p || p.type === "repo") return false;
    if (!parentId && pages.some((x) => x.type === "repo")) return false;
    if (parentId && (!target || !["doc", "repo"].includes(target.type) || descendantIds(pages, id).has(parentId))) return false;
    const repoOf = (pid) => {
      const by = new Map(pages.map((x) => [x.id, x]));
      for (let q = by.get(pid), n = 0; q && n < 100; q = by.get(q.parentId), n++) if (q.type === "repo") return q;
      return null;
    };
    const fromRepo = repoOf(id);
    p.parentId = parentId ?? null;
    delete p.order; // joins the new parent's list at the end
    const toRepo = repoOf(id);
    // columns linked to the old repository's types keep their type as their own copy (same ids: values stay valid)
    const others = [];
    if (fromRepo && fromRepo.id !== toRepo?.id && Array.isArray(fromRepo.types) && fromRepo.types.length) {
      for (const d of pages.filter((x) => descendantIds(pages, id).has(x.id) && x.type === "database" && !x.sourceId && Array.isArray(x.columns))) {
        const next = d.columns.map((c) => inlineColumnTypes(c, fromRepo.types));
        if (next.some((c, i) => c !== d.columns[i])) {
          d.columns = next;
          if (d !== p) others.push(d);
        }
      }
    }
    await savePage(p);
    for (const d of others) await savePage(d);
    return true;
  };
  const duplicatePage = async (id, { propMode = "break" } = {}) => {
    const pages = await listPages();
    const ids = descendantIds(pages, id);
    const idMap = new Map([...ids].map((old) => [old, newId()]));
    const now = Date.now();
    const clones = [];
    for (const old of pages.filter((p) => ids.has(p.id))) {
      const c = JSON.parse(JSON.stringify(old));
      delete c.order; // the copy sorts by its new createdAt
      c.id = idMap.get(old.id);
      c.parentId = old.id === id ? old.parentId : idMap.get(old.parentId);
      c.createdAt = c.updatedAt = now + clones.length;
      delete c.trashedAt;
      delete c.archivedAt;
      delete c.alias; // aliases are unique: the copy starts without one
      if (old.id === id) {
        c.title = `${old.title} (copy)`;
        delete c.favorite;
        if (c.type === "repo") c.name = newRepoName(c.title, pages);
      }
      if (c.sourceId && idMap.has(c.sourceId)) c.sourceId = idMap.get(c.sourceId);
      if (c.blocks) {
        const fresh = (b) => {
          b.id = newId();
          (b.children || []).forEach(fresh);
        };
        c.blocks.forEach(fresh);
        walk(c.blocks, (b) => {
          if (b.type === "page" && idMap.has(b.ref)) b.ref = idMap.get(b.ref);
        });
      }
      clones.push(c);
    }
    // properties: "unique" links the copy's local props to the original's (shared definitions on the repository); "break" makes
    // them independent (see repoProps.js). A copied repository keeps its own definitions, so its pages are left as they are.
    const savedExtra = [];
    if (!clones.some((c) => c.type === "repo")) {
      const repo = findRepo(pages, id);
      let defs = repoDefs(repo);
      const before = defs;
      for (const c of clones) {
        const src = pages.find((p) => idMap.get(p.id) === c.id);
        if (!src || !repo) continue;
        const had = JSON.stringify(src.props ?? null);
        defs = duplicateProps(src, c, repo, defs, propMode === "unique" ? "unique" : "break");
        if (JSON.stringify(src.props ?? null) !== had) savedExtra.push(src);
      }
      if (defs !== before) {
        setDefs(repo, defs);
        savedExtra.push(repo);
      }
    }
    // a copied repository gets its own types (new ids), and its copied columns point at them: editing the copy never touches the original
    const typeIds = new Map();
    for (const c of clones) if (c.type === "repo" && Array.isArray(c.types)) for (const t of c.types) typeIds.set(t.id, `t_${newId().replace(/-/g, "").slice(0, 12)}`);
    if (typeIds.size) {
      for (const c of clones) {
        if (c.type === "repo" && Array.isArray(c.types)) c.types = c.types.map((t) => ({ ...t, id: typeIds.get(t.id), schema: remapTypeIds(t.schema, typeIds) }));
        if (c.type === "database" && Array.isArray(c.columns)) {
          c.columns = c.columns.map((col) => col.type !== "json" ? col : {
            ...col,
            ...(typeIds.has(col.typeRef) ? { typeRef: typeIds.get(col.typeRef) } : {}),
            ...(col.schema ? { schema: remapTypeIds(col.schema, typeIds) } : {})
          });
        }
      }
    }
    // relations between databases copied together point at the copies (rows too); others keep pointing at the originals
    const copiedRows = [];
    const rowMap = new Map();
    for (const old of pages.filter((p) => ids.has(p.id) && p.type === "database")) {
      for (const r of await listRows(old.id)) {
        const c = JSON.parse(JSON.stringify(r));
        c.id = newId();
        c.dbId = idMap.get(old.id);
        rowMap.set(r.id, c.id);
        copiedRows.push(c);
      }
    }
    const remapped = new Map(); // copied db id -> its relation columns whose target was copied too
    for (const c of clones) {
      if (c.type !== "database" || !Array.isArray(c.columns)) continue;
      const cols = c.columns.filter((col) => col.type === "relation" && idMap.has(col.config?.target));
      for (const col of cols) col.config.target = idMap.get(col.config.target);
      // a copied back-reference follows its copied source database (the source relation column keeps its id)
      for (const col of c.columns) if (col.type === "backlink" && idMap.has(col.config?.target)) col.config.target = idMap.get(col.config.target);
      if (cols.length) remapped.set(c.id, cols);
    }
    for (const r of copiedRows) {
      for (const col of remapped.get(r.dbId) ?? []) {
        const v = r.values?.[col.id];
        if (Array.isArray(v)) r.values[col.id] = v.map((x) => rowMap.get(x) ?? x);
      }
    }
    for (const c of clones) await put("pages", c.id, c);
    for (const p of savedExtra) await savePage(p);
    for (const c of copiedRows) await put("rows", c.id, c);
    return clones.find((c) => c.id === idMap.get(id));
  };
  // ----- groups (groups.js): defined on the repository page, membership on the pages -----
  const repoById = async (id) => {
    const r = await getPage(id);
    return r?.type === "repo" ? r : null;
  };
  const addGroup = async (repoId, name, color = null) => {
    const repo = await repoById(repoId);
    if (!repo) throw new Error("The repository was not found.");
    const g = grp.createGroup(repo, name, color);
    await savePage(repo);
    return g;
  };
  const renameGroup = async (repoId, id, name) => {
    const repo = await repoById(repoId);
    const g = repo && grp.renameGroup(repo, id, name);
    if (g) await savePage(repo);
    return g;
  };
  const recolorGroup = async (repoId, id, color) => {
    const repo = await repoById(repoId);
    const g = repo && grp.setGroupColor(repo, id, color);
    if (g) await savePage(repo);
    return g;
  };
  const saveGroupRules = async (repoId, id, rules) => {
    const repo = await repoById(repoId);
    const g = repo && grp.setGroupRules(repo, id, rules);
    if (g) await savePage(repo);
    return g;
  };
  /** Deletes the group and takes its id off every page that lists it. */
  const removeGroup = async (repoId, id) => {
    const repo = await repoById(repoId);
    if (!repo) return false;
    const changed = grp.deleteGroup(repo, (await store.list("pages")).filter((p) => grp.isMember(p, id)), id);
    for (const p of changed) await savePage(p);
    await savePage(repo);
    return true;
  };
  /** Puts a page in a group (on) or takes it out. Returns false when nothing changed. */
  const setPageGroup = async (pageId, groupId, on) => {
    const p = await getPage(pageId);
    if (!p) return false;
    if (!(on ? grp.addMember(p, groupId) : grp.removeMember(p, groupId))) return false;
    await savePage(p);
    return true;
  };
  /** Mass property change (massProps.js) on the pages `ids`, read fresh from the store; locked pages are skipped. Returns the plan summary. */
  const massSetProps = async (ids, spec, { dryRun = false } = {}) => {
    const all = await store.list("pages");
    const want = new Set(ids);
    const byRepo = new Map();
    for (const p of all.filter((x) => want.has(x.id))) {
      const repo = grp.repoOf(all, p);
      const key = repo?.id ?? null;
      if (!byRepo.has(key)) byRepo.set(key, { repo, list: [] });
      byRepo.get(key).list.push(p);
    }
    const out = { total: 0, changes: 0, skipped: { locked: 0, has: 0, type: 0, full: 0, notShared: 0 } };
    for (const { repo, list } of byRepo.values()) {
      const r = massProp(list, repo, spec);
      out.total += r.total;
      out.changes += r.changes;
      for (const k of Object.keys(out.skipped)) out.skipped[k] += r.skipped[k];
      if (!dryRun) for (const i of r.items) if (i.status === "change") await savePage(i.next);
    }
    return out;
  };
  /** Groups the pages `ids` by repository: [{ repo, list }] (fresh records). */
  const groupByRepo = (all, ids) => {
    const want = new Set(ids);
    const byRepo = new Map();
    for (const p of all.filter((x) => want.has(x.id))) {
      const repo = grp.repoOf(all, p);
      const key = repo?.id ?? null;
      if (!byRepo.has(key)) byRepo.set(key, { repo, list: [] });
      byRepo.get(key).list.push(p);
    }
    return [...byRepo.values()];
  };
  /** Find and replace (findReplace.js) in the pages `ids`. dryRun: { found } only. Otherwise saves the changed pages once each and returns { matches, changed, locked, before } (before = the original records, for Undo). */
  const findReplace = async (ids, query, replacement, opts = {}, { dryRun = false } = {}) => {
    const all = await listPages();
    const out = { found: [], matches: 0, changed: 0, locked: [], before: [] };
    for (const { repo, list } of groupByRepo(all, ids)) {
      const o = { ...opts, repo };
      if (dryRun) {
        const f = findInPages(list, query, o);
        out.found.push(...f);
        out.matches += f.filter((x) => !x.locked).reduce((n, x) => n + x.count, 0);
        continue;
      }
      const r = replaceInPages(list, query, replacement, o);
      out.locked.push(...r.skipped.locked);
      out.matches += r.counts.matches;
      for (const copy of r.changed) {
        out.before.push(structuredClone(list.find((p) => p.id === copy.id)));
        await savePage(copy);
        out.changed++;
      }
    }
    return out;
  };
  /** Modify properties (massProps.massModify) on the pages `ids`: rename / retype / icon (set / remove also work). Definition changes are saved on the repository once; renames are followed by propNames.followPropRenames (rules). Returns the plan summary plus { repoChanged, before } (before = originals of everything saved, for Undo). */
  const massModifyProps = async (ids, spec, { dryRun = false } = {}) => {
    const all = await listPages();
    const out = { total: 0, changes: 0, repoChanged: 0, shared: false, problem: "", renames: [], before: [], skipped: { locked: 0, has: 0, type: 0, full: 0, notShared: 0, clash: 0, missing: 0 } };
    for (const { repo, list } of groupByRepo(all, ids)) {
      const r = massModify(list, repo, spec);
      if (r.problem) {
        out.problem = r.problem;
        continue;
      }
      out.total += r.total;
      out.changes += r.changes;
      out.shared ||= r.shared;
      if (r.repoNext) out.repoChanged++;
      for (const k of Object.keys(out.skipped)) out.skipped[k] += r.skipped[k] ?? 0;
      out.renames.push(...r.renames);
      if (dryRun) continue;
      const save = new Map(); // id -> record to save
      for (const i of r.items) if (i.status === "change") save.set(i.next.id, i.next);
      if (r.repoNext && repo) save.set(repo.id, r.repoNext);
      if (r.renames.length && repo) {
        const inRepo = all.filter((p) => p.id === repo.id || grp.repoOf(all, p)?.id === repo.id).map((p) => save.get(p.id) ?? p);
        for (const c of followPropRenames(inRepo, r.renames) ?? []) save.set(c.id, c);
      }
      const order = [...save.values()].sort((a, b) => (a.id === repo?.id ? 1 : 0) - (b.id === repo?.id ? 1 : 0));
      for (const rec of order) {
        out.before.push(structuredClone(all.find((p) => p.id === rec.id)));
        await savePage(rec);
      }
    }
    return out;
  };
  const createSync = async (blocks = [newBlock("p")]) => {
    const now = Date.now();
    const page = { id: newId(), type: "sync", title: "Synced block", parentId: null, createdAt: now, updatedAt: now, blocks };
    await put("pages", page.id, page);
    return page;
  };
  const search = async (query, limit = 30, { includeArchived = false } = {}) => {
    const q = String(query).trim().toLowerCase();
    if (!q) return [];
    const pages = (await listPages()).filter((p) => p.type !== "sync");
    const live = pages.filter((p) => !isTrashed(pages, p) && (includeArchived || !isArchived(pages, p)));
    const byId = new Map(pages.map((x) => [x.id, x]));
    const titleOf = (id) => byId.get(id)?.title || "Untitled";
    const snippetOf = (text) => {
      const i = text.toLowerCase().indexOf(q);
      if (i < 0) return "";
      return (i > 30 ? "\u2026" : "") + text.slice(Math.max(0, i - 30), i + 60).replace(/\n/g, " ");
    };
    // term chips are searched by their text and definition (the repository of each page holds its terms)
    const repoOf = (p) => {
      for (let q = p, n = 0; q && n <= byId.size; q = byId.get(q.parentId), n++) if (q.type === "repo") return q;
      return null;
    };
    // chips are searched as the text they show: terms (text + definition), constant values, status labels, page titles
    const termResolver = (repo) => (n) => {
      if (n.kind === "term") {
        const list = termsOf(repo);
        const t = list.find((x) => x.id === n.args[0]);
        const mode = termDisplayOf(repo);
        // searched by every name it has (full and abbreviation) plus the definition
        return t ? `${termLabel(t, mode)} ${t.text} ${t.abbr ?? ""} ${definitionText(t.definition, list, mode)}` : undefined;
      }
      if (n.kind === "const") {
        const c = constantById(repo, n.args[0]);
        return c ? formatConstant(c) : undefined;
      }
      if (n.kind === "status") return statusById(repo, n.args[0])?.label;
      if (n.kind === "page") return byId.get(n.args[0])?.title || undefined;
      return undefined;
    };
    const hits = [];
    for (const p of live) {
      const termInline = termResolver(repoOf(p));
      const inTitle = (p.title || "").toLowerCase().includes(q);
      const eprops = effectiveProps(p, repoOf(p));
      const body = `${eprops.length ? `${propsSearchText(eprops, titleOf)}\n` : ""}${p.blocks ? plainText(p.blocks, termInline) : ""}`;
      const snip = snippetOf(body);
      const archived = isArchived(pages, p);
      if (inTitle || snip) hits.push({ kind: "page", id: p.id, pageId: p.id, title: p.title || "Untitled", snippet: inTitle ? "" : snip, rank: inTitle ? 0 : 1, ...(archived ? { archived: true } : {}), ...(p.template ? { template: true } : {}) });
      if (p.type === "database") {
        const nameCol = p.columns[0]?.id;
        for (const r of await listRows(p.id)) {
          const title = String(r.values?.[nameCol] ?? "");
          const text = r.blocks ? plainText(r.blocks, termInline) : "";
          const rs = snippetOf(text);
          if (title.toLowerCase().includes(q) || rs) {
            hits.push({ kind: "row", id: r.id, pageId: p.id, title: title || "Untitled", snippet: rs, rank: title.toLowerCase().includes(q) ? 0 : 1 });
          }
        }
      }
    }
    return hits.sort((a, b) => a.rank - b.rank).slice(0, limit);
  };
  const ensureRepository = async () => {
    const pages = await listPages();
    let repo = pages.find((p) => p.type === "repo" && !p.trashedAt);
    const known = new Set(pages.map((p) => p.id));
    const loose = pages.filter((p) => p.type !== "repo" && p.type !== "sync" && (!p.parentId || !known.has(p.parentId)));
    if (!repo && !pages.length) return null;
    if (!repo) repo = await createPage({ type: "repo", title: "My repository" });
    for (const p of loose) {
      p.parentId = repo.id;
      await savePage(p);
    }
    return repo;
  };
  const TICKET_KINDS = ["Feedback", "Request"];
  // Feedback is stored as rows of the page flagged `ticketDb` (the flag keeps its old name so earlier tickets still work).
  const fileFeedback = async ({ kind = "Feedback", title, details = "", images = [], blocks = null }) => {
    if (!TICKET_KINDS.includes(kind)) throw new Error("Choose Feedback or Request.");
    if (!String(title ?? "").trim()) throw new Error("Give the feedback a title.");
    const pages = await listPages();
    let db = pages.find((p) => p.ticketDb && !p.trashedAt);
    if (!db) {
      const repo = pages.find((p) => p.type === "repo" && !p.trashedAt) ?? await ensureRepository();
      db = await createPage({ type: "database", title: "Feedback", parentId: repo?.id ?? null });
      const col = (name, label, type, config = {}) => ({ id: newId(), name, label, type, config });
      db.columns = [
        col("title", "Title", "text"),
        col("type", "Type", "select", { options: TICKET_KINDS }),
        col("status", "Status", "select", { options: ["Open", "In progress", "Done"] }),
        col("details", "Details", "text")
      ];
      db.ticketDb = true;
      db.rowPages = true; // each feedback item keeps its details as a row page
      db.icon = "icon:message-square-text";
      db.views = [newView("table", db, "All feedback"), newView("board", db, "By status")];
      db.views[1].groupBy = db.columns[2].id;
      await savePage(db);
    } else if (db.title === "Tickets") {
      // Earlier versions called this database "Tickets": rename it, data and columns stay as they are.
      db.title = "Feedback";
      if (db.icon === "icon:ticket") db.icon = "icon:message-square-text";
      for (const v of db.views ?? []) if (v.name === "All tickets") v.name = "All feedback";
      await savePage(db);
    }
    const [cTitle, cType, cStatus, cDetails] = db.columns;
    const md = String(details).replace(/!\[([^\]]*)\]\(attached:(\d+)\)/g, (m, alt, n) => images[Number(n) - 1] ? `![${alt}](${images[Number(n) - 1]})` : "");
    const content = blocks ?? markdownToBlocks(md);
    const summary = plainText(content).replace(/\s+/g, " ").trim().slice(0, 300);
    const row = await createRow(db, { [cTitle.id]: title.trim(), [cType.id]: kind, [cStatus.id]: "Open", [cDetails.id]: summary });
    if (blocks ? summary || content.some((b) => b.type !== "p") : md.trim()) {
      row.blocks = content;
      await saveRow(row);
    }
    return { db, row };
  };
  const getRow = (id) => store.get("rows", id);
  const exportAll = async () => ({
    app: "denotation",
    version: 1,
    exportedAt: (new Date()).toISOString(),
    pages: await store.list("pages"),
    rows: await store.list("rows")
  });
  const importAll = async (data) => {
    if (!data || data.app !== "denotation" && data.app !== "denotion" || !Array.isArray(data.pages) || !Array.isArray(data.rows)) {
      throw new Error("Not a Denotation export file");
    }
    await putMany("pages", data.pages);
    await putMany("rows", data.rows);
    return { pages: data.pages.length, rows: data.rows.length };
  };
  return {
    store,
    listPages,
    skippedJsonColumns: () => [...jsonSkipped.values()],
    renameRepo,
    renameDatabase,
    setPrimaryKey,
    getPage,
    savePage,
    createPage,
    deletePage,
    ensureRepository,
    fileFeedback,
    importCsv,
    createDatabaseFromTable,
    appendCsv,
    trashPage,
    restorePage,
    archivePage,
    unarchivePage,
    listArchive,
    archiveToTrash,
    rowsWithBodies,
    setRowPages,
    setTemplate,
    listTemplates,
    createFromTemplate,
    createRowFromTemplate,
    listTrash,
    emptyTrash,
    setFavorite,
    setPageAlias,
    setHidden,
    reorderPages,
    movePage,
    duplicatePage,
    addGroup,
    renameGroup,
    recolorGroup,
    saveGroupRules,
    removeGroup,
    setPageGroup,
    massSetProps,
    findReplace,
    massModifyProps,
    createSync,
    search,
    listRows,
    getRow,
    createRow,
    saveRow,
    saveRows,
    createRows,
    deleteRow,
    updateColumns,
    exportAll,
    importAll,
    onDataChange,
    links,
    ensureLinkRows
  };
}
