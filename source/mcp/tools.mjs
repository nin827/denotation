// Denotation MCP tools. Every call takes a fresh snapshot of the folder and permissions.json, checks
// the permission for the action, and only returns what `read` allows (titles of pages the assistant
// cannot read are never included).
import crypto from "node:crypto";
import { makeResolver } from "../app/js/permissions.js";
import { isTrashed, isArchived, descendantIds } from "../app/js/workspace.js";
import { markdownToBlocks } from "../app/js/blocks/markdown.js";
import { newBlock, plainText, walk } from "../app/js/blocks/model.js";
import { validate, defaultValue, isComputed, rollupText } from "../app/js/schema.js";
import { applyRollups, backlinkMap, rowTitle as relRowTitle } from "../app/js/relations.js";
import { splitOptions } from "../app/js/dbviews.js";
import { applyFormulas } from "../app/js/formula.js";
import { toText } from "../app/js/dbviews.js";
import { propsSearchText } from "../app/js/pageProps.js";
import { ToolError, fail, isObj, json, str, id, int, bool, oneOf, idList } from "./util.mjs";
import { NO_ACCESS, toMarkdown, repoFor, referenceOf, linksOf, evalOnDatabase, formulaEnv, formulaDatabases } from "./render.mjs";
import { withDbNames, findDbByRef, withKeys } from "../app/js/dbNames.js";
import { formulaDbRefs, formulaReadsRows } from "../app/js/formula.js";
import { formulaReferencedDbIds } from "../app/js/formulaRefresh.js";
import { collect, buildFiles, inlinePage, writeFiles, INLINE_DEFAULT, INLINE_MAX } from "./export.mjs";
import { findRepo, constantResolver } from "../app/js/constants.js";
import { setConstantsProvider, evalExpression, formatResult, formulaShown } from "../app/js/formula.js";
import { rollupShown } from "../app/js/schema.js";
import { jsonView, setTypesProvider, cleanTypes } from "../app/js/typeLibrary.js";
import { formatNumber } from "../app/js/numberFormat.js";
import { cleanProps, propText } from "../app/js/pageProps.js";
import { effectiveProps } from "../app/js/repoProps.js";
import { withPropNames } from "../app/js/propNames.js";
import { groupNamesOf } from "../app/js/groups.js";
import { withRepoNames, findRepoByRef, repoLabel, newRepoName, repoNameProblem } from "../app/js/repoNames.js";
import { withColumnNames, colLabel, isColumnName, toColumnName, uniqueName, LABEL_MAX } from "../app/js/columnNames.js";

export { ToolError };

const MD_MAX = 200 * 1024;
const NEW_COL_TYPES = ["text", "number", "checkbox", "date", "select", "multiSelect"];
const newId = () => crypto.randomUUID();
const md = (args, key) => str(args, key, { max: MD_MAX });

// ---------- snapshot ----------
async function snapshot(store) {
  const [{ pages: rawPages, rows }, perms] = await Promise.all([store.load(), store.readPermissions()]);
  // Column names from older versions are read converted (columnNames.js), exactly as the app converts them; the app
  // saves the conversion. Writes of existing pages start from the record as stored (rawPage), so this server never
  // saves half a conversion.
  // Repositories without a name get one the same way (repoNames.js); the app saves it.
  // Databases without a name get one too (dbNames.js, for #column.<db>.<col>); the app saves it.
  // Page property names too (propNames.js): free-text names read as identifiers, the old text as the label.
  const pages = withKeys(withPropNames(withDbNames(withRepoNames(withColumnNames(rawPages)))));
  const rawMap = new Map(rawPages.map((p) => [p.id, p]));
  const rawPage = (x) => rawMap.get(x) ?? null;
  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const rowMap = new Map(rows.map((r) => [r.id, r]));
  const can = makeResolver(perms, pageMap, rowMap);
  const livePage = (p) => !!p && p.type !== "sync" && !isTrashed(pages, p);
  const liveRow = (r) => !!r && livePage(pageMap.get(r.dbId)) && pageMap.get(r.dbId).type === "database";
  const isLive = (x) => (pageMap.has(x) ? livePage(pageMap.get(x)) : liveRow(rowMap.get(x)));
  const allowed = (x, action) => can(x, action).allowed;
  const readable = (x) => isLive(x) && allowed(x, "read");
  const rowTitle = (r) => {
    const db = pageMap.get(r.dbId);
    const col = db?.columns?.[0];
    return col ? toText(col, r.values?.[col.id]).trim() || "Untitled" : "Untitled";
  };
  const titleOf = (x) => (pageMap.has(x) ? pageMap.get(x).title || "Untitled" : rowMap.has(x) ? rowTitle(rowMap.get(x)) : "Untitled");
  // Never reveal the title of something the assistant cannot read.
  const label = (x) => (readable(x) ? `"${titleOf(x)}"` : `${rowMap.has(x) && !pageMap.has(x) ? "row" : "page"} ${x}`);
  const need = (x, action) => {
    if (!allowed(x, action)) fail(`Denotation: permission denied: ${action} on ${x ? label(x) : "the workspace"}`);
  };
  const rowsOf = (dbId) => rows.filter((r) => r.dbId === dbId);
  const archived = (p) => !!p && isArchived(pages, p);
  // relation targets: a live source database, else every id dangles
  const targetDb = (col) => {
    const db = pageMap.get(col?.config?.target);
    return db && db.type === "database" && !db.sourceId && livePage(db) ? db : null;
  };
  /** Live related rows of a relation cell (dangling ids dropped); onlyReadable hides rows the assistant cannot read. */
  const relatedRows = (col, ids, onlyReadable) => {
    const db = targetDb(col);
    if (!db || !Array.isArray(ids)) return [];
    return ids.map((x) => rowMap.get(x)).filter((r) => r && r.dbId === db.id && (!onlyReadable || allowed(r.id, "read")));
  };
  // full titles: what the app computes into caches (formulas, rollups); shown titles: readable rows only
  const relTitles = (col, ids) => relatedRows(col, ids, false).map((r) => relRowTitle(targetDb(col), r));
  const related = (columns) => {
    const out = new Map();
    for (const c of columns) {
      if ((c.type !== "relation" && c.type !== "backlink") || out.has(c.config?.target)) continue;
      const db = targetDb(c);
      const list = db ? rowsOf(db.id) : [];
      out.set(c.config?.target, { db, rows: list, byId: new Map(list.map((r) => [r.id, r])) });
    }
    return out;
  };
  // Does a relation cell of `row` reach a live row the assistant cannot read? Rollups over it, and the row's formulas
  // (which can read [Relation] as titles), were computed from that row, so they are withheld.
  // a backlink's ids are computed from the source database's rows (never stored); cached per column
  const backCache = new Map();
  const idsOf = (col, row) => {
    if (col.type !== "backlink") return row?.values?.[col.id];
    const src = targetDb(col);
    const key = `${col.config?.target}:${col.config?.relation}`;
    if (!backCache.has(key)) backCache.set(key, src?.columns?.some((c) => c.id === col.config?.relation && c.type === "relation") ? backlinkMap(rowsOf(src.id), col.config.relation) : new Map());
    return backCache.get(key).get(row?.id) ?? [];
  };
  const isRel = (c) => c.type === "relation" || c.type === "backlink";
  // Does a formula read rows the assistant cannot see (#column / #row of an unreadable database, or of a database with unreadable rows)?
  const databasePages = pages.filter((p) => p.type === "database" && !p.sourceId && livePage(p));
  const hiddenCache = new Map();
  const hiddenRows = (dbId) => {
    if (!hiddenCache.has(dbId)) hiddenCache.set(dbId, rowsOf(dbId).some((r) => !allowed(r.id, "read")));
    return hiddenCache.get(dbId);
  };
  const readsHidden = (db, col) => {
    const expr = col.config?.expr;
    if (typeof expr !== "string" || !expr || !formulaReadsRows(expr)) return false;
    if (hiddenRows(db.id)) return true;
    for (const ref of formulaDbRefs(expr)) {
      const hit = findDbByRef(databasePages, ref.v, { bracket: ref.br }).db;
      if (hit && hit.id !== db.id && (!allowed(hit.id, "read") || hiddenRows(hit.id))) return true;
    }
    return false;
  };
  const hidesRow = (col, row) => relatedRows(col, idsOf(col, row), false).some((r) => !allowed(r.id, "read"));
  /** A cell as the tools show it: relation -> [{ id, title }] of readable rows; computed values built from unreadable rows are withheld. */
  const cellOut = (db, col, row) => {
    const v = row?.values?.[col.id];
    if (isRel(col)) return relatedRows(col, idsOf(col, row), true).map((r) => ({ id: r.id, title: relRowTitle(targetDb(col), r) }));
    if (col.type === "rollup") {
      const rel = db.columns.find((c) => c.id === col.config?.relation && isRel(c));
      if (rel && hidesRow(rel, row)) return NO_ACCESS;
      // a rollup formula can also read the row's other relation columns as titles
      if (col.config?.expr && db.columns.some((c) => isRel(c) && hidesRow(c, row))) return NO_ACCESS;
      if (readsHidden(db, col)) return NO_ACCESS;
    }
    if (col.type === "formula" && (readsHidden(db, col) || db.columns.some((c) => isRel(c) && hidesRow(c, row)))) return NO_ACCESS;
    if (col.type === "json" && v != null) return jsonView(col).toNames(v); // names, never the internal ids
    return v ?? null;
  };
  const cellText = (db, col, row) => {
    const out = cellOut(db, col, row);
    if (out === NO_ACCESS) return "";
    if (isRel(col)) return out.map((x) => x.title).join(", ");
    if (col.type === "rollup") return rollupText(col, out);
    return toText(col, out);
  };
  const readablePages = pages.filter((p) => livePage(p) && allowed(p.id, "read"));
  /** A copy of a row without what it shows from unreadable rows: relation ids of unreadable rows dropped, withheld computed cells blank. */
  const safeRow = (db, r) => {
    const values = { ...(r.values ?? {}) };
    for (const c of db?.columns ?? []) {
      if (c.type === "backlink") values[c.id] = cellOut(db, c, r).map((x) => x.id);
      else if (c.type === "relation" && Array.isArray(values[c.id])) values[c.id] = values[c.id].filter((x) => !rowMap.has(x) || allowed(x, "read"));
      else if (isComputed(c) && cellOut(db, c, r) === NO_ACCESS) values[c.id] = null;
    }
    return { ...r, values };
  };
  const safeCache = new Map();
  /** Readable rows of a database (redacted copies; cached per snapshot, do not mutate). */
  const safeRows = (dbId) => {
    if (!safeCache.has(dbId)) {
      const db = pageMap.get(dbId);
      safeCache.set(dbId, rowsOf(dbId).filter((r) => allowed(r.id, "read")).map((r) => safeRow(db, r)));
    }
    return safeCache.get(dbId);
  };
  // Database formulas resolve constants through the database's repository, as the app does (installFormulaConstants).
  setConstantsProvider((dbId) => {
    const repo = findRepo(pages, dbId);
    return repo ? constantResolver(repo) : null;
  });
  // Custom (JSON) columns read their repository's type library through this (types are looked up by id)
  const typeList = pages.filter((p) => p.type === "repo" && Array.isArray(p.types)).flatMap((r) => cleanTypes(r.types).types);
  setTypesProvider(() => typeList);
  return { pages, rows, pageMap, rawPage, rowMap, perms, can, allowed, readable, isLive, livePage, label, need, titleOf, rowTitle, rowsOf, archived, targetDb, relatedRows, relTitles, related, cellOut, cellText, readablePages, safeRow, safeRows };
}

/** Markdown -> blocks; `![..](embedded:<blockId>)` lines get the image of that block in `old` back. */
const blocksFrom = (text, old = []) => {
  const images = new Map();
  const fileOf = new Map(); // preview src -> its "file:<id>" reference (ticket 029), so a Markdown round trip keeps the original
  walk(old, (b) => {
    if (b.type === "image" && String(b.src ?? "").startsWith("data:")) {
      images.set(b.id, b.src);
      if (typeof b.file === "string" && b.file.startsWith("file:")) fileOf.set(b.src, b.file);
    }
  });
  const src = String(text ?? "").replace(/\(embedded:([A-Za-z0-9-]{1,100})\)/g, (m, ref) => (images.has(ref) ? `(${images.get(ref)})` : "(embedded-image)"));
  const blocks = src.trim() ? markdownToBlocks(src) : [];
  walk(blocks, (b) => {
    if (b.type === "image" && !b.file && fileOf.has(b.src)) b.file = fileOf.get(b.src);
  });
  return blocks.length ? blocks : [newBlock("p")];
};

/**
 * A repository argument: a page id (any page or row id passes through), else a repository name, else a label (see
 * repoNames.findRepoByRef), among repositories the assistant may read. Unknown text is refused.
 */
function repoRef(s, args, key, { required = false } = {}) {
  const v = str(args, key, { required, max: 200 });
  if (v === undefined) return undefined;
  const t = v.trim();
  if (s.pageMap.has(t) || s.rowMap.has(t)) return t;
  const hit = findRepoByRef(s.readablePages.filter((p) => p.type === "repo"), t);
  if (hit) return hit.id;
  if (/^[A-Za-z0-9-]{1,100}$/.test(t)) return t; // an id that is not there: the caller reports it
  fail(`"${key}" is not a valid Denotation id, repository name or label.`);
}
/** name and label of a repository (title is the label). */
const repoIds = (p) => (p?.type === "repo" ? { name: p.name ?? null, label: repoLabel(p) } : {});

function columnKeyMap(columns) {
  const counts = new Map();
  for (const c of columns) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
  return new Map(columns.map((c) => [c.id, counts.get(c.name) > 1 ? `${c.name} (${c.id})` : c.name]));
}
/** typeText (and the linked type's name) of a json column, as names: never the tree or its ids. */
const jsonTypeInfo = (c) => {
  const v = jsonView(c);
  return { ...(v.text.trim() ? { typeText: v.text } : {}), ...(v.linked ? { typeName: v.linked.name } : {}) };
};
const describeColumn = (c, details = false) => {
  const cfg = isObj(c.config) ? c.config : {};
  return {
    id: c.id, name: c.name, label: colLabel(c), type: c.type,
    ...(typeof c.description === "string" && c.description.trim() ? { description: c.description.trim() } : {}),
    ...(c.type === "select" || c.type === "multiSelect" ? { options: cfg.options ?? [] } : {}),
    ...(c.type === "relation" ? { target: cfg.target ?? null, limit: cfg.limit === 1 ? 1 : null } : {}),
    ...(c.type === "backlink" ? { target: cfg.target ?? null, relation: cfg.relation ?? null } : {}),
    ...(c.type === "rollup" ? { relation: cfg.relation ?? null, target: cfg.target ?? null, fn: cfg.fn ?? null, ...(cfg.expr ? { expr: cfg.expr } : {}) } : {}),
    ...(c.type === "formula" ? { expr: cfg.expr ?? "" } : {}),
    ...(c.type === "number" && (cfg.format || cfg.min != null || cfg.max != null) ? { number: { ...(cfg.min != null ? { min: cfg.min } : {}), ...(cfg.max != null ? { max: cfg.max } : {}), ...(cfg.rangeMode ? { rangeMode: cfg.rangeMode } : {}), ...(cfg.format ? { format: cfg.format } : {}) } } : {}),
    ...(c.type === "json" ? jsonTypeInfo(c) : {}),
    // details: the whole stored column config (option styles, structured layout, number visuals, display mode, icon)
    ...(details ? { config: cfg, ...(c.display ? { display: c.display } : {}), ...(c.icon ? { icon: c.icon } : {}) } : {})
  };
};
/** A cell as the app shows it (FORMATNUMBER / number formats applied, choices as labels, relations as readable titles). */
const shownText = (s, db, col, row) => {
  const v = s.cellOut(db, col, row);
  if (v === NO_ACCESS) return NO_ACCESS;
  if (v == null) return "";
  if (col.type === "relation" || col.type === "backlink") return v.map((x) => x.title).join(", ");
  if (col.type === "formula") return formulaShown(col.config?.expr, v);
  if (col.type === "rollup") return rollupShown(col, v);
  if (col.type === "number" && typeof v === "number" && col.config?.format) return formatNumber(v, col.config.format);
  return toText(col, v);
};
/** Page metadata: properties (page-type values as readable titles), icon, flags and times. */
const pageMeta = (s, p) => {
  const props = cleanProps(effectiveProps(p, findRepo(s.pages, p.id)));
  const titleOf = (x) => (s.readable(x) ? s.titleOf(x) : NO_ACCESS);
  return {
    ...(typeof p.icon === "string" && p.icon ? { icon: p.icon } : {}),
    ...(p.iconFile?.name ? { iconFile: { name: p.iconFile.name, type: p.iconFile.type ?? null } } : {}),
    ...(p.createdAt ? { createdAt: p.createdAt } : {}),
    ...(p.updatedAt ? { updatedAt: p.updatedAt } : {}),
    ...(s.archived(p) ? { archived: true, ...(p.archivedAt ? { archivedAt: p.archivedAt } : {}) } : {}),
    ...(typeof p.alias === "string" && p.alias ? { alias: p.alias } : {}),
    ...(p.hidden === true ? { hidden: true } : {}),
    ...(p.favorite === true ? { favorite: true } : {}),
    ...(Array.isArray(p.groups) && p.groups.length && groupNamesOf(p, findRepo(s.pages, p.id)).length ? { groups: groupNamesOf(p, findRepo(s.pages, p.id)) } : {}),
    ...(p.template ? { template: true, ...(p.templateFor ? { templateFor: p.templateFor } : {}) } : {}),
    ...(props.length ? { props: props.map((x) => ({ name: x.name, ...(x.label ? { label: x.label } : {}), type: x.type, value: x.type === "page" && x.value && !s.readable(x.value) ? null : x.value, text: propText(x, titleOf), ...(x.options?.length ? { options: x.options } : {}) })) } : {})
  };
};


/**
 * Relation input: row ids or titles (a list, or one string; titles may be comma-separated) of readable live rows of the
 * target database. Unknown ids or titles are refused.
 */
function relationInput(s, col, value) {
  const t = s.targetDb(col);
  if (!t) fail(`Column "${col.name}": the related database is missing.`);
  if (value == null || value === "") return [];
  const list = typeof value === "string" ? (s.rowMap.get(value)?.dbId === t.id ? [value] : splitOptions(value, null)) : value;
  if (!Array.isArray(list) || list.length > 1000) fail(`Column "${col.name}": give a list of row ids or titles.`);
  const rows = s.rowsOf(t.id).filter((r) => s.allowed(r.id, "read"));
  const byTitle = new Map();
  for (const r of rows) {
    const k = relRowTitle(t, r).trim().toLowerCase();
    if (k && !byTitle.has(k)) byTitle.set(k, r.id);
  }
  return list.map((x) => {
    if (typeof x !== "string") fail(`Column "${col.name}": related rows are row ids or titles.`);
    const r = s.rowMap.get(x);
    if (r && r.dbId === t.id && s.allowed(r.id, "read")) return x;
    const id = byTitle.get(x.trim().toLowerCase());
    if (!id) fail(`Column "${col.name}": no row "${x.slice(0, 100)}" in the related database.`);
    return id;
  });
}
/**
 * Turn { "<column id, name or label>": value } into clean values for `db`. A key is matched to a column id first, then
 * a name (exact, then ignoring case), then a label (ignoring case): names are unique, labels need not be.
 */
function cleanValues(db, input, s = null, prevValues = null) {
  if (input == null) return {};
  if (!isObj(input)) fail('"values" must be an object of { "column name, label or id": value }.');
  const out = {};
  const low = (v) => String(v ?? "").trim().toLowerCase();
  for (const [key, value] of Object.entries(input)) {
    const col = db.columns.find((c) => c.id === key) ??
      db.columns.find((c) => c.name === key) ??
      db.columns.find((c) => low(c.name) === low(key)) ??
      db.columns.find((c) => typeof c.label === "string" && c.label.trim() && low(c.label) === low(key));
    if (!col) fail(`No column "${key}". Columns: ${db.columns.map((c) => (c.label && colLabel(c) !== c.name ? `${c.name} (${colLabel(c)})` : c.name)).join(", ")}.`);
    if (Object.hasOwn(out, col.id)) fail(`Column "${col.name}" is given twice.`);
    if (isComputed(col)) fail(`Column "${col.name}" is a ${col.type}; its value is computed.`);
    const r = validate(col, col.type === "relation" && s ? relationInput(s, col, value) : value);
    if (!r.ok) fail(`Column "${col.name}": ${r.error}`);
    out[col.id] = col.type === "json" && r.value != null ? jsonView(col).toIds(r.value, prevValues?.[col.id]) : r.value; // names in, ids stored
  }
  return out;
}
const withFormulas = (db, allRows, row, s = null) => {
  const list = allRows.filter((r) => r.id !== row.id).map((r) => ({ ...r, values: { ...r.values } }));
  list.push(row);
  list.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  // rollups first (formulas read them), from the snapshot's related databases, as the app computes them
  if (s) {
    const related = s.related(db.columns);
    if (related.has(db.id)) related.set(db.id, { db, rows: list, byId: new Map(list.map((r) => [r.id, r])) });
    applyRollups(db.columns, [row], related, { titles: s.relTitles, allRows: list });
  }
  applyFormulas(db.columns, list, s ? {
    relationTitles: s.relTitles,
    db,
    databases: [...formulaReferencedDbIds(s.pages, db)].map((id) => s.pageMap.get(id)).filter(Boolean).map((p) => ({ db: p, rows: s.rowsOf(p.id), title: (r) => relRowTitle(p, r) }))
  } : {});
  return row;
};

// ---------- tool definitions ----------
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const ID = { type: "string", description: "A Denotation page or row id (from list_pages / search)." };
const REPO_OR_ID = { type: "string", description: "A Denotation page or row id (from list_pages / search); a repository's name or label also works." };
const MD = { type: "string", description: "Body as Markdown (headings, lists, to-dos, quotes, code, tables, links)." };
const VALUES = { type: "object", description: 'Cell values keyed by column name (as read_page lists it), label or id, e.g. { "name": "Milk", "done": true }. A key matches an id first, then a name, then a label.', additionalProperties: true };

export const TOOLS = [
  {
    name: "list_pages",
    description: "List the pages, repositories and databases the assistant may read, as a tree (id, title, type, parentId, depth; repositories also name and label) with what it may do on each. Archived pages are left out unless includeArchived is true.",
    inputSchema: obj({ includeArchived: { type: "boolean", description: "Also list archived pages (marked archived: true)." } }),
    annotations: { readOnlyHint: true },
    write: false
  },
  {
    name: "read_page",
    description: "Read one page: a doc as Markdown; a database as its columns and rows; a row as its values and body. Chips (links, constants, statuses, Terms, @@ block references, value lookups, inline formulas) read as their text; pass raw: true for the stored tokens (use that when you will rewrite the body with update_page / update_row). Pages carry their properties, icon, flags (archived, hidden, template, favorite) and times. details: true adds database views, column groups, full column config, presets and automatic callout rules. valuesAs: \"text\" gives cells as the app shows them (number formats, FORMATNUMBER) instead of raw values.",
    inputSchema: obj({
      id: REPO_OR_ID,
      offset: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 2000 },
      raw: { type: "boolean", description: "Markdown with the stored chip tokens ({{link:id}}, {{const:id}}, ...) instead of their text." },
      details: { type: "boolean", description: "Databases: views, column groups, full column config, presets. Pages: automatic callout rules." },
      valuesAs: { type: "string", enum: ["raw", "text"], description: "Cell values as stored (raw, default) or as the app shows them (text)." }
    }, ["id"]),
    annotations: { readOnlyHint: true },
    write: false
  },
  {
    name: "search",
    description: "Search page titles, page text, page properties and database rows the assistant may read. Archived pages are left out unless includeArchived is true.",
    inputSchema: obj({ query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 100 }, includeArchived: { type: "boolean" } }, ["query"]),
    annotations: { readOnlyHint: true },
    write: false
  },
  {
    name: "list_files",
    description: "List the files stored with the workspace (images and attachments in each repository's files/ folder): id, name, type, size, checksum, alt text, caption, the repository they are in. The content of a file is never returned. Only files of repositories the assistant may read are listed.",
    inputSchema: obj({}),
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_reference",
    description: "Reference data of a repository: constants (value and formatted text), statuses, Terms (abbreviation, label, definition, category, subcategory, branch parentId, level, groups with members) and term categories. Give a repository id, or any page or row id to use its repository; leave id out for every readable repository. Needs read on the repository.",
    inputSchema: obj({ id: REPO_OR_ID }),
    annotations: { readOnlyHint: true },
    write: false
  },
  {
    name: "get_links",
    description: "Links of a page or row: outgoing links and embeds (with titles of readable targets), sub-pages, backlinks from readable pages and rows, headings (ids for embeds) and block aliases (for @@ references).",
    inputSchema: obj({ id: ID }, ["id"]),
    annotations: { readOnlyHint: true },
    write: false
  },
  {
    name: "evaluate_formula",
    description: "Evaluate a Denotation formula without saving anything. With databaseId (and optionally rowId) it runs like a formula column on that row (default the first readable row): [Column], #self, ALL(...), constants of the repository. Without a database it runs like an inline formula: constants (pageId picks the repository), VALUE(db, key, col) and PRESET(name, key) over readable databases. Only readable rows take part. Needs read on the database (or page).",
    inputSchema: obj({
      expression: { type: "string", description: "The formula, without a leading =." },
      databaseId: ID, rowId: ID, pageId: ID
    }, ["expression"]),
    annotations: { readOnlyHint: true },
    write: false
  },
  {
    name: "export",
    description: "Export many pages at once. scope: workspace (default, everything readable), subtree (id: a repository, page or database and everything under it) or ids (exactly these pages, databases and rows). format: markdown (pages as Markdown with front matter, databases as CSV, like the app's Markdown export), json (Denotation records, like the app's JSON export; re-importable) or csv (databases only). Without outDir the files come back inline, paged by maxBytes; pass nextCursor as cursor for the next page. With outDir (an absolute path outside the workspace; new, empty or an earlier export folder) the files are written there. Items the assistant may not read are skipped and counted.",
    inputSchema: obj({
      scope: { type: "string", enum: ["workspace", "subtree", "ids", "repository", "database"], description: "repository and database are subtree with a check of the id's type." },
      id: REPO_OR_ID,
      ids: { type: "array", items: { type: "string" }, maxItems: 1000 },
      format: { type: "string", enum: ["markdown", "json", "csv"] },
      includeArchived: { type: "boolean", description: "Also export archived pages (default false; an archived subtree root implies it)." },
      outDir: { type: "string", description: "Absolute folder path to write to, outside the workspace folder." },
      overwrite: { type: "boolean", description: "Replace files an earlier export wrote in outDir." },
      cursor: { type: "string", description: "nextCursor from the previous inline page." },
      maxBytes: { type: "integer", minimum: 16384, maximum: INLINE_MAX, description: "Inline page size (default 262144)." }
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    write: false
  },
  {
    name: "create_page",
    description: "Create a page (type doc, default) or database under a repository or doc page, or a new repository (type repo, no parentId). Needs create permission on the parent.",
    inputSchema: obj({
      title: { type: "string", description: "The title. For a repository this is its label (shown in the app)." },
      parentId: { type: "string", description: "Id of a repository or doc page (from list_pages); a repository's name or label also works." },
      type: { type: "string", enum: ["doc", "database", "repo"] },
      name: { type: "string", description: "Type repo only: the repository's name (identifier: letters, digits and _, not starting with a digit, unique among repositories ignoring case). Default: made from the title (\"My notes\" -> my_notes)." },
      markdown: MD,
      columns: {
        type: "array",
        description: "Database columns (type database only). Default: one text column named \"name\" (label \"Name\"). A name is the identifier formulas use: letters, digits and _, not starting with a digit, unique; any other text is converted to one (\"Unit price\" -> unit_price) and kept as the label. The label (optional, max 80 characters) is what the app shows.",
        items: obj({ name: { type: "string" }, label: { type: "string" }, type: { type: "string", enum: NEW_COL_TYPES }, options: { type: "array", items: { type: "string" } } }, ["name"])
      }
    }, ["title"]),
    annotations: { readOnlyHint: false, destructiveHint: false },
    write: true
  },
  {
    name: "update_page",
    description: "Change a page's title and/or replace its body with Markdown (docs and repositories; databases: title only). Needs edit permission.",
    inputSchema: obj({ id: ID, title: { type: "string" }, markdown: MD }, ["id"]),
    annotations: { readOnlyHint: false, destructiveHint: true },
    write: true
  },
  {
    name: "delete_page",
    description: "Move a page (and everything under it) to the trash, like the app does. Needs delete permission.",
    inputSchema: obj({ id: ID }, ["id"]),
    annotations: { readOnlyHint: false, destructiveHint: true },
    write: true
  },
  {
    name: "add_row",
    description: "Add a row to a database. Needs create permission on the database.",
    inputSchema: obj({ databaseId: ID, values: VALUES, markdown: MD }, ["databaseId"]),
    annotations: { readOnlyHint: false, destructiveHint: false },
    write: true
  },
  {
    name: "update_row",
    description: "Change a row's values and/or replace its page body with Markdown. Needs edit permission on the row (rows inherit from their database).",
    inputSchema: obj({ id: ID, values: VALUES, markdown: MD }, ["id"]),
    annotations: { readOnlyHint: false, destructiveHint: true },
    write: true
  },
  {
    name: "refresh",
    description: "Tell the open app to pick up changes in the workspace folder. Every write tool already does this; call it after editing the folder's files directly. With ids, those pages and rows are first re-stamped (updatedAt = now) so the app takes the files as they are instead of its own copy (needs edit permission on each). The app pulls on its next check (about 30 s), when its window regains focus, or when the owner presses Refresh.",
    inputSchema: obj({ ids: { type: "array", items: ID, maxItems: 1000 } }, []),
    annotations: { readOnlyHint: false, destructiveHint: false },
    write: true
  },
  {
    name: "delete_row",
    description: "Delete a database row permanently. Needs delete permission on the row (rows inherit from their database).",
    inputSchema: obj({ id: ID }, ["id"]),
    annotations: { readOnlyHint: false, destructiveHint: true },
    write: true
  }
];

export const listTools = (store) => TOOLS.filter((t) => !t.write || !store.readOnly).map(({ write, ...t }) => t);

// ---------- handlers ----------
const handlers = {
  async list_pages(store, args) {
    const withArchived = bool(args, "includeArchived");
    const s = await snapshot(store);
    const visible = s.pages.filter((p) => s.livePage(p) && s.allowed(p.id, "read") && (withArchived || !s.archived(p)));
    const ids = new Set(visible.map((p) => p.id));
    const kids = new Map();
    for (const p of visible) {
      const key = p.parentId && ids.has(p.parentId) ? p.parentId : null;
      if (!kids.has(key)) kids.set(key, []);
      kids.get(key).push(p);
    }
    const out = [];
    const walk = (key, depth) => {
      for (const p of kids.get(key) ?? []) {
        const can = Object.fromEntries(["create", "edit", "delete"].map((a) => [a, s.allowed(p.id, a)]));
        out.push({ id: p.id, title: p.title || "Untitled", type: p.type, ...repoIds(p), parentId: p.parentId ?? null, depth, can, ...(s.archived(p) ? { archived: true } : {}), ...(p.template ? { template: true } : {}), ...(p.hidden === true ? { hidden: true } : {}) });
        if (out.length < 5000) walk(p.id, depth + 1);
      }
    };
    walk(null, 0);
    return json({ pages: out, canCreateRepository: s.allowed(null, "create") });
  },

  async list_files(store) {
    const s = await snapshot(store);
    const all = await store.listFiles();
    const out = [];
    for (const f of all) {
      if (f.repoId ? !s.readable(f.repoId) : !s.allowed(null, "read")) continue;
      out.push({ id: f.id, name: f.name, type: f.type, size: f.size, sha256: f.sha256, ...(f.width ? { width: f.width, height: f.height } : {}), ...(f.alt ? { alt: f.alt } : {}), ...(f.caption ? { caption: f.caption } : {}), repositoryId: f.repoId, repository: f.repoId ? s.pageMap.get(f.repoId)?.title || "Untitled" : null });
    }
    return json({ files: out });
  },

  async read_page(store, args) {
    const s = await snapshot(store);
    const target = repoRef(s, args, "id", { required: true });
    const offset = int(args, "offset", 0, 0, 1e6);
    const limit = int(args, "limit", 200, 1, 2000);
    const raw = bool(args, "raw");
    const details = bool(args, "details");
    const valuesAs = oneOf(args, "valuesAs", ["raw", "text"], "raw");
    if (!s.isLive(target)) fail(`Denotation: no page or row with id ${target}.`);
    s.need(target, "read");
    const cell = (db, c, r) => (valuesAs === "text" ? shownText(s, db, c, r) : s.cellOut(db, c, r));
    const row = !s.pageMap.has(target) ? s.rowMap.get(target) : null;
    if (row) {
      const db = s.pageMap.get(row.dbId);
      const names = columnKeyMap(db.columns);
      return json({
        kind: "row", id: row.id, databaseId: db.id, database: s.readable(db.id) ? db.title || "Untitled" : undefined, title: s.rowTitle(row),
        ...(typeof row.icon === "string" && row.icon ? { icon: row.icon } : {}),
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
        ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
        values: Object.fromEntries(db.columns.map((c) => [names.get(c.id), cell(db, c, row)])),
        markdown: toMarkdown(s, row.blocks, row.id, { raw })
      });
    }
    const page = s.pageMap.get(target);
    const children = s.pages.filter((p) => p.parentId === page.id && s.livePage(p) && s.allowed(p.id, "read")).map((p) => ({ id: p.id, title: p.title || "Untitled", type: p.type }));
    const head = { kind: page.type, id: page.id, title: page.title || "Untitled", ...repoIds(page), parentId: page.parentId ?? null, ...pageMeta(s, page) };
    if (page.type !== "database") {
      const extra = details && Array.isArray(page.autoCallouts) && page.autoCallouts.length ? { autoCallouts: page.autoCallouts } : {};
      return json({ ...head, ...extra, markdown: toMarkdown(s, page.blocks, page.id, { raw }), children });
    }
    let src = page;
    if (page.sourceId) {
      src = s.pageMap.get(page.sourceId);
      if (!src || !s.livePage(src)) fail("Denotation: the source of this linked database is missing.");
      s.need(src.id, "read");
    }
    const names = columnKeyMap(src.columns);
    const all = s.rowsOf(src.id).filter((r) => s.allowed(r.id, "read"));
    const rows = all.slice(offset, offset + limit).map((r) => ({
      id: r.id,
      values: Object.fromEntries(src.columns.map((c) => [names.get(c.id), cell(src, c, r)])),
      hasBody: !!plainText(r.blocks ?? []).trim()
    }));
    // details: views (filters, sorts, groups, layout) of this page, column groups, key / preset settings
    const more = details ? {
      views: Array.isArray(page.views) ? page.views : [],
      ...(Array.isArray(src.columnGroups) && src.columnGroups.length ? { columnGroups: src.columnGroups } : {}),
      ...(src.primaryKey ? { primaryKey: src.primaryKey } : {}),
      ...(Array.isArray(src.previewPresets) && src.previewPresets.length ? { previewPresets: src.previewPresets } : {}),
      ...(Array.isArray(src.chipPresets) && src.chipPresets.length ? { chipPresets: src.chipPresets } : {}),
      ...(src.rowPages === false ? { rowPages: false } : {}),
      ...(Array.isArray(page.autoCallouts) && page.autoCallouts.length ? { autoCallouts: page.autoCallouts } : {}),
      ...(page.dataSource ? { dataSource: page.dataSource } : {})
    } : {};
    return json({
      ...head,
      ...(page.sourceId ? { linkedTo: src.id } : {}),
      columns: src.columns.map((c) => describeColumn(c, details)), ...more, totalRows: all.length, offset, rows, children
    });
  },

  async search(store, args) {
    const query = str(args, "query", { required: true, max: 200 }).trim().toLowerCase();
    const limit = int(args, "limit", 30, 1, 100);
    const withArchived = bool(args, "includeArchived");
    if (!query) fail("Give a search query.");
    const s = await snapshot(store);
    const snip = (text) => {
      const i = text.toLowerCase().indexOf(query);
      return i < 0 ? "" : (i > 30 ? "…" : "") + text.slice(Math.max(0, i - 30), i + 80).replace(/\n/g, " ");
    };
    const hits = [];
    for (const p of s.pages) {
      if (!s.livePage(p)) continue;
      const arch = s.archived(p);
      if (arch && !withArchived) continue;
      if (s.allowed(p.id, "read")) {
        const inTitle = (p.title || "").toLowerCase().includes(query);
        const props = propsSearchText(effectiveProps(p, findRepo(s.pages, p.id)));
        const body = snip(`${props ? `${props}\n` : ""}${p.blocks ? plainText(p.blocks) : ""}`);
        if (inTitle || body) hits.push({ kind: p.type, id: p.id, title: p.title || "Untitled", snippet: inTitle ? undefined : body, rank: inTitle ? 0 : 1, ...(arch ? { archived: true } : {}) });
      }
      if (p.type === "database" && !p.sourceId) {
        for (const r of s.rowsOf(p.id)) {
          if (!s.allowed(r.id, "read")) continue;
          const text = p.columns.map((c) => s.cellText(p, c, r)).join(" · ");
          const title = s.rowTitle(r);
          const body = snip(`${text}\n${r.blocks ? plainText(r.blocks) : ""}`);
          if (title.toLowerCase().includes(query) || body) {
            hits.push({ kind: "row", id: r.id, databaseId: p.id, title, snippet: body || undefined, rank: title.toLowerCase().includes(query) ? 0 : 1 });
          }
        }
      }
    }
    return json({ results: hits.sort((a, b) => a.rank - b.rank).slice(0, limit).map(({ rank, ...h }) => h) });
  },

  async get_reference(store, args) {
    const s = await snapshot(store);
    const target = repoRef(s, args, "id");
    if (target === undefined) {
      return json({ repositories: s.readablePages.filter((p) => p.type === "repo" && !s.archived(p)).map(referenceOf) });
    }
    if (!s.isLive(target)) fail(`Denotation: no page or row with id ${target}.`);
    s.need(target, "read");
    const at = s.pageMap.has(target) ? target : s.rowMap.get(target).dbId;
    let repo = s.pageMap.get(at);
    for (let n = 0; repo && repo.type !== "repo" && n < 1000; n++) repo = s.pageMap.get(repo.parentId);
    if (!repo || repo.type !== "repo" || !s.livePage(repo)) fail("Denotation: that page is not inside a repository.");
    s.need(repo.id, "read");
    return json(referenceOf(repo));
  },

  async get_links(store, args) {
    const target = id(args, "id", { required: true });
    const s = await snapshot(store);
    if (!s.isLive(target)) fail(`Denotation: no page or row with id ${target}.`);
    s.need(target, "read");
    return json(linksOf(s, target));
  },

  async evaluate_formula(store, args) {
    const expr = str(args, "expression", { required: true, max: 2000 }).replace(/^\s*=/, "");
    let dbId = id(args, "databaseId");
    const rowId = id(args, "rowId");
    const pageId = id(args, "pageId");
    if (!expr.trim()) fail("Give an expression.");
    const s = await snapshot(store);
    if (rowId) {
      if (s.pageMap.has(rowId) || !s.rowMap.has(rowId) || !s.isLive(rowId)) fail(`Denotation: no row with id ${rowId}.`);
      s.need(rowId, "read");
      const own = s.rowMap.get(rowId).dbId;
      if (dbId && dbId !== own && s.pageMap.get(dbId)?.sourceId !== own) fail("That row is not in that database.");
      dbId ??= own;
    }
    if (dbId) {
      const page = s.pageMap.get(dbId);
      if (!page || !s.livePage(page) || page.type !== "database") fail(`Denotation: no database with id ${dbId}.`);
      s.need(dbId, "read");
      const db = page.sourceId ? s.pageMap.get(page.sourceId) : page;
      if (!db || !s.livePage(db)) fail("Denotation: the source of this linked database is missing.");
      s.need(db.id, "read");
      const rows = s.safeRows(db.id);
      const index = rowId ? rows.findIndex((r) => r.id === rowId) : 0;
      return json(evalOnDatabase(s, db, rows, Math.max(0, index), expr));
    }
    let repo = null;
    if (pageId) {
      if (!s.isLive(pageId)) fail(`Denotation: no page or row with id ${pageId}.`);
      s.need(pageId, "read");
      repo = repoFor(s, pageId);
    }
    const r = evalExpression(expr, { ...formulaEnv(s, repo), ...formulaDatabases(s, expr) });
    return json(r.ok ? { ok: true, value: r.value ?? null, shown: formatResult(r.value) } : { ok: false, error: r.error, detail: r.detail });
  },

  async export(store, args) {
    let scope = oneOf(args, "scope", ["workspace", "subtree", "ids", "repository", "database"], undefined);
    const s = await snapshot(store);
    const rootId = repoRef(s, args, "id");
    const ids = idList(args, "ids");
    const format = oneOf(args, "format", ["markdown", "json", "csv"], "markdown");
    const includeArchived = bool(args, "includeArchived");
    const outDir = str(args, "outDir", { max: 4096 });
    const overwrite = bool(args, "overwrite");
    const cursor = str(args, "cursor", { max: 100 });
    const maxBytes = int(args, "maxBytes", INLINE_DEFAULT, 16384, INLINE_MAX);
    scope ??= ids ? "ids" : rootId ? "subtree" : "workspace";
    if (outDir !== undefined && cursor !== undefined) fail('"cursor" is only for inline exports (without outDir).');
    if (scope === "repository" || scope === "database") {
      if (!rootId) fail(`Give the ${scope}'s id.`);
      const p = s.pageMap.get(rootId);
      const want = scope === "repository" ? "repo" : "database";
      if (!p || !s.livePage(p) || p.type !== want) fail(`Denotation: no ${scope} with id ${rootId}.`);
      scope = "subtree";
    }
    if (scope === "subtree" && !rootId) fail('scope "subtree" needs "id".');
    if (scope === "ids" && !ids) fail('scope "ids" needs "ids".');
    if (scope === "workspace" && (rootId || ids)) fail('scope "workspace" takes no id or ids.');
    const picked = collect(s, { scope, rootId, ids, includeArchived });
    const files = buildFiles(s, picked, format);
    const summary = {
      format, scope,
      exported: { ...picked.counts, files: files.length },
      ...(picked.skipped ? { skipped: picked.skipped, note: `${picked.skipped} item(s) skipped: no permission.` } : {}),
      ...(picked.notFound ? { notFound: picked.notFound } : {})
    };
    if (outDir !== undefined) return json({ ...summary, ...(await writeFiles(store, files, { outDir, overwrite, format })) });
    return json({ ...summary, ...inlinePage(files, { cursor, maxBytes }) });
  },

  async create_page(store, args) {
    const title = str(args, "title", { required: true }).trim() || "Untitled";
    const type = str(args, "type") ?? "doc";
    if (!["doc", "database", "repo"].includes(type)) fail('"type" must be doc, database or repo.');
    const s = await snapshot(store);
    const parentId = repoRef(s, args, "parentId");
    const body = md(args, "markdown");
    const now = Date.now();
    const page = { id: newId(), type, title, parentId: null, createdAt: now, updatedAt: now };
    const repoName = str(args, "name", { max: 100 });
    if (repoName !== undefined && type !== "repo") fail('"name" is only for type repo (the repository\'s identifier).');
    if (type === "repo") {
      if (parentId) fail("A repository has no parent; leave out parentId.");
      s.need(null, "create");
      if (repoName !== undefined) {
        const why = repoNameProblem(repoName.trim().toLowerCase(), s.pages, null);
        if (why) fail(`${why}.`);
      }
      page.name = repoName !== undefined ? repoName.trim().toLowerCase() : newRepoName(title, s.pages);
    } else {
      if (!parentId) fail("Give parentId (a repository or doc page). Use list_pages to find one.");
      const parent = s.pageMap.get(parentId);
      if (!parent || !s.livePage(parent)) fail(`Denotation: no page with id ${parentId}.`);
      s.need(parentId, "create");
      if (!["doc", "repo"].includes(parent.type)) fail("Pages can only be created inside a repository or a doc page.");
      page.parentId = parentId;
    }
    if (type === "database") {
      if (body) fail("A database has no Markdown body; add rows with add_row.");
      const cols = args.columns ?? [{ name: "name", label: "Name", type: "text" }];
      if (!Array.isArray(cols) || !cols.length || cols.length > 50) fail('"columns" must be a list of 1 to 50 columns.');
      const taken = new Set();
      page.columns = cols.map((c, i) => {
        if (!isObj(c) || typeof c.name !== "string" || !c.name.trim() || c.name.length > 100) fail("Each column needs a name (max 100 characters).");
        if (c.label != null && (typeof c.label !== "string" || c.label.length > LABEL_MAX)) fail(`A column label is text of at most ${LABEL_MAX} characters.`);
        const given = c.name.trim();
        const name = isColumnName(given) && !taken.has(given.toLowerCase()) ? given : uniqueName(toColumnName(given, i), taken);
        taken.add(name.toLowerCase());
        const label = (typeof c.label === "string" ? c.label.trim() : name !== given ? given.slice(0, LABEL_MAX).trim() : "") || "";
        const t = c.type ?? "text";
        if (!NEW_COL_TYPES.includes(t)) fail(`Column type must be one of ${NEW_COL_TYPES.join(", ")}.`);
        const config = {};
        if (t === "select" || t === "multiSelect") {
          const opts = c.options ?? [];
          if (!Array.isArray(opts) || opts.length > 100 || opts.some((o) => typeof o !== "string" || !o.trim() || o.length > 100)) fail("Select options must be non-empty strings.");
          config.options = [...new Set(opts.map((o) => o.trim()))];
        }
        return { id: newId(), name, ...(label ? { label } : {}), type: t, config };
      });
    } else {
      if (args.columns != null) fail('"columns" is only for type database.');
      page.blocks = blocksFrom(body);
    }
    await store.writeRecord("pages", page);
    return json({ created: { id: page.id, title: page.title, type: page.type, parentId: page.parentId } });
  },

  async update_page(store, args) {
    const target = id(args, "id", { required: true });
    const title = str(args, "title");
    const body = md(args, "markdown");
    if (title === undefined && body === undefined) fail("Give a new title and/or markdown.");
    const s = await snapshot(store);
    if (!s.pageMap.has(target) && s.rowMap.has(target)) fail("That id is a database row; use update_row.");
    const page = s.pageMap.get(target);
    if (!page || !s.livePage(page)) fail(`Denotation: no page with id ${target}.`);
    s.need(target, "edit");
    if (body !== undefined && page.type === "database") fail("A database has no Markdown body; change rows with update_row.");
    const rec = s.rawPage(target); // as stored (column names are converted by the app, not here)
    if (title !== undefined) rec.title = title.trim() || "Untitled";
    if (body !== undefined) rec.blocks = blocksFrom(body, rec.blocks);
    rec.updatedAt = Date.now();
    await store.writeRecord("pages", rec);
    return json({ updated: { id: rec.id, title: s.allowed(rec.id, "read") ? rec.title : undefined } });
  },

  async delete_page(store, args) {
    const target = id(args, "id", { required: true });
    const s = await snapshot(store);
    if (!s.pageMap.has(target) && s.rowMap.has(target)) fail("That id is a database row; use delete_row.");
    const page = s.pageMap.get(target);
    if (!page || !s.livePage(page)) fail(`Denotation: no page with id ${target}.`);
    s.need(target, "delete");
    // Trashing hides everything below, so every page (and row) underneath must allow delete too.
    const below = descendantIds(s.pages, target);
    for (const p of s.pages) {
      if (!below.has(p.id) || !s.livePage(p)) continue;
      s.need(p.id, "delete");
      if (p.type === "database") for (const r of s.rowsOf(p.id)) s.need(r.id, "delete");
    }
    const rec = s.rawPage(target);
    rec.trashedAt = Date.now();
    rec.updatedAt = rec.trashedAt;
    await store.writeRecord("pages", rec);
    return json({ trashed: { id: rec.id }, note: "Moved to the trash; it can be restored in the app." });
  },

  async add_row(store, args) {
    const dbId = id(args, "databaseId", { required: true });
    const body = md(args, "markdown");
    const s = await snapshot(store);
    let db = s.pageMap.get(dbId);
    if (!db || !s.livePage(db) || db.type !== "database") fail(`Denotation: no database with id ${dbId}.`);
    if (db.sourceId) {
      db = s.pageMap.get(db.sourceId);
      if (!db || !s.livePage(db)) fail("Denotation: the source of this linked database is missing.");
    }
    s.need(db.id, "create");
    const values = { ...Object.fromEntries(db.columns.map((c) => [c.id, defaultValue(c)])), ...cleanValues(db, args.values, s) };
    const now = Date.now();
    const row = { id: newId(), dbId: db.id, createdAt: now, updatedAt: now, values };
    if (body && body.trim()) row.blocks = blocksFrom(body);
    withFormulas(db, s.rowsOf(db.id), row, s);
    await store.writeRecord("rows", row);
    return json({ created: { id: row.id, databaseId: db.id } });
  },

  async update_row(store, args) {
    const target = id(args, "id", { required: true });
    const body = md(args, "markdown");
    if (args.values == null && body === undefined) fail("Give values and/or markdown.");
    const s = await snapshot(store);
    const row = s.pageMap.has(target) ? null : s.rowMap.get(target);
    if (!row || !s.isLive(target)) fail(`Denotation: no row with id ${target}.`);
    s.need(target, "edit");
    const db = s.pageMap.get(row.dbId);
    row.values = { ...row.values, ...cleanValues(db, args.values, s, row.values) };
    if (body !== undefined) row.blocks = blocksFrom(body, row.blocks);
    row.updatedAt = Date.now();
    withFormulas(db, s.rowsOf(db.id), row, s);
    await store.writeRecord("rows", row);
    return json({ updated: { id: row.id } });
  },

  async refresh(store, args) {
    const ids = idList(args, "ids") ?? [];
    const s = await snapshot(store);
    const now = Date.now();
    const todo = ids.map((x) => {
      const page = s.pageMap.get(x);
      const rec = page ?? s.rowMap.get(x);
      if (!rec || !s.isLive(x)) fail(`Denotation: no page or row with id ${x}.`);
      s.need(x, "edit");
      return [page ? "pages" : "rows", rec];
    });
    for (const [col, rec] of todo) await store.writeRecord(col, { ...rec, updatedAt: now });
    if (!todo.length) await store.bumpStamp();
    return json({ refreshed: todo.length, note: "The app pulls on its next check (about 30 s), on focus, or when Refresh is pressed." });
  },

  async delete_row(store, args) {
    const target = id(args, "id", { required: true });
    const s = await snapshot(store);
    const row = s.pageMap.has(target) ? null : s.rowMap.get(target);
    if (!row || !s.isLive(target)) fail(`Denotation: no row with id ${target}.`);
    s.need(target, "delete");
    await store.deleteRow(row.id);
    return json({ deleted: { id: row.id } });
  }
};

/** Run one tool. Returns an MCP CallToolResult; tool failures come back as isError results. */
export async function callTool(store, name, args) {
  const def = TOOLS.find((t) => t.name === name);
  if (!def || !Object.hasOwn(handlers, name)) return null;
  if (args != null && !isObj(args)) return { content: [{ type: "text", text: "Arguments must be an object." }], isError: true };
  try {
    if (def.write) store.assertWritable();
    const text = await handlers[name](store, args ?? {});
    return { content: [{ type: "text", text }] };
  } catch (e) {
    const msg = e instanceof ToolError || String(e?.message ?? "").startsWith("Denotation:") ? e.message : `Denotation: ${e?.message ?? e}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
