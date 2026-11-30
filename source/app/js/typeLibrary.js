// The per-repository type library for Custom (JSON) columns (ticket 025; pure, no DOM).
//
// repo.types = [{ id, name, schema }]  (schema: a type tree, see typeTree.js). A JSON column holds one of
//   { type: "json", typeRef: "<type id>" }   linked to a library type (editing the type updates every linked column)
//   { type: "json", schema: <tree> }          its own tree (an unlinked copy, or a migrated column with no library type)
//   { type: "json", typeText: "..." }         legacy text, converted lazily by migrateColumnToTree
// Every function returns new objects; nothing here mutates its input or touches storage (the caller persists).
import { parseType, specOf, issueText, validate as validateSpec, summary as summarySpec } from "./typespec.js";
import {
  idGen, textToTree, treeToSpec, treeToText, valueToNames, valueToIds, applyEdit, treeIds, treeRefs, inlineRef,
  cloneTree, sanitizeTree, dropAll, treeDepth, STORE_DEPTH, deepFreeze
} from "./typeTree.js";

export const MAX_TYPES = 200;
export const MAX_TYPE_NAME = 60;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const low = (s) => String(s ?? "").trim().toLowerCase();

// ---------- library access ----------

export const typeById = (types, id) => (Array.isArray(types) ? types.find((t) => t?.id === id) : null) ?? null;

const EMPTY = Object.freeze([]);
let provider = () => EMPTY;
/**
 * Let columns find their library without a handle on the workspace: `fn()` returns the type list(s) of the open repositories,
 * flattened. Return the SAME array until a library changes (specs are cached per tree and array).
 */
export function setTypesProvider(fn) {
  provider = typeof fn === "function" ? fn : () => EMPTY;
}
const overlay = new Map(); // id -> type: saved by an editor a moment before the app re-read its pages
let overlayVersion = 0;
let memo = { base: null, version: -1, list: EMPTY };
/** An editor that just saved types tells the provider, so columns linked to them resolve before the pages are re-read. */
export function rememberTypes(list) {
  for (const t of list ?? []) if (t?.id) overlay.set(t.id, t);
  overlayVersion++;
}
export const currentTypes = () => {
  let base;
  try {
    base = provider();
  } catch {
    base = EMPTY;
  }
  if (!Array.isArray(base)) base = EMPTY;
  if (!overlay.size) return base;
  if (memo.base === base && memo.version === overlayVersion) return memo.list;
  const have = new Set(base.map((t) => t.id));
  for (const id of have) overlay.delete(id); // the app has read them: the overlay only bridges the gap
  if (!overlay.size) return base;
  memo = { base, version: overlayVersion, list: [...base, ...[...overlay.values()].filter((t) => !have.has(t.id))] };
  return memo.list;
};

/** Why a type name is not allowed ("" = fine): non-empty, at most MAX_TYPE_NAME characters, unique ignoring case. */
export function nameProblem(name, types, exceptId = null) {
  const t = String(name ?? "").trim();
  if (!t) return "Give the type a name.";
  if (t.length > MAX_TYPE_NAME) return `A type name has at most ${MAX_TYPE_NAME} characters.`;
  if (/[\u0000-\u001f]/.test(t)) return "A type name cannot hold control characters.";
  if ((types ?? []).some((x) => x.id !== exceptId && low(x.name) === low(t))) return `There is already a type called “${t}”.`;
  return "";
}

/**
 * "" when no type refers back to itself through other types, else a readable chain ("A → B → A"). Refs to missing types are
 * ignored here (they read as any).
 */
export function checkCycles(types) {
  const by = new Map((types ?? []).map((t) => [t.id, t]));
  const state = new Map(); // 1 visiting, 2 done
  const stack = [];
  let found = "";
  const visit = (id) => {
    if (found) return;
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      const at = stack.indexOf(id);
      found = [...stack.slice(at), id].map((x) => by.get(x)?.name ?? x).join(" → ");
      return;
    }
    state.set(id, 1);
    stack.push(id);
    for (const r of treeRefs(by.get(id)?.schema)) if (by.has(r)) visit(r);
    stack.pop();
    state.set(id, 2);
  };
  for (const id of by.keys()) visit(id);
  return found;
}
/** Types that refer to `id`, directly or through others (ids). */
export function typesUsing(types, id) {
  const out = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of types ?? []) {
      if (out.has(t.id) || t.id === id) continue;
      const refs = treeRefs(t.schema);
      if (refs.has(id) || [...refs].some((r) => out.has(r))) {
        out.add(t.id);
        grew = true;
      }
    }
  }
  return [...out];
}

/**
 * A clean library from stored data: entries without a usable id / name / schema are dropped and reported in `problems`
 * (the caller should not overwrite storage with `types` when `problems` is not empty and the user did not ask), repeated names
 * get " 2", " 3"…, a repeated id keeps its first entry.
 */
export function cleanTypes(list) {
  const problems = [];
  const types = [];
  const ids = new Set();
  const names = new Set();
  for (const t of Array.isArray(list) ? list : []) {
    if (!isObj(t) || typeof t.id !== "string" || !t.id || ids.has(t.id)) {
      problems.push("A type without a usable id was skipped.");
      continue;
    }
    const schema = sanitizeTree(t.schema);
    if (!schema) {
      problems.push(`The type “${t.name}” has an unusable schema and was skipped.`);
      continue;
    }
    let name = String(t.name ?? "").trim().slice(0, MAX_TYPE_NAME) || "Type";
    for (let n = 2; names.has(low(name)); n++) name = `${String(t.name ?? "Type").trim().slice(0, MAX_TYPE_NAME - 4)} ${n}`;
    ids.add(t.id);
    names.add(low(name));
    types.push({ id: t.id, name, schema });
  }
  return { types: types.slice(0, MAX_TYPES), problems };
}

// ---------- editing the library ----------

const withTypes = (types, extra) => ({ status: "ok", types, ...extra });
const typeIdGen = (opts) => (opts.gen ?? idGen());
function replaceSchema(types, id, schema) {
  return types.map((t) => t.id === id ? { ...t, schema } : t);
}

/** Add a type from authoring text: { status: "ok", types, type } | { status: "error", error }. The library may not exceed MAX_TYPES. */
export function addType(types, name, text = "", opts = {}) {
  const list = Array.isArray(types) ? types : [];
  if (list.length >= MAX_TYPES) return { status: "error", error: "That is the most types a repository can hold." };
  const bad = nameProblem(name, list);
  if (bad) return { status: "error", error: bad };
  const gen = typeIdGen(opts);
  const used = new Set(list.map((t) => t.id));
  const id = gen("t_", used);
  const r = textToTree(text, null, list, { gen: opts.gen, seed: id, refLib: list });
  if (r.status !== "ok") return r.status === "error" ? r : { status: "error", error: "Unexpected question for a new type." };
  const type = { id, name: String(name).trim(), schema: r.tree };
  return withTypes([...list, type], { type });
}
export function renameType(types, id, name) {
  const bad = nameProblem(name, types, id);
  if (bad) return { status: "error", error: bad };
  if (!typeById(types, id)) return { status: "error", error: "That type no longer exists." };
  return withTypes(types.map((t) => t.id === id ? { ...t, name: String(name).trim() } : t));
}
/**
 * Save the text of a library type. Unchanged keys / words keep their ids; a key that disappeared must be answered
 * (`opts.answers`, see textToTree). Results as textToTree plus, on "ok": `types` (the new library), `dropped` (ids to purge from
 * every value that uses this type, see purgeRowValues) and `renames` (dotted name paths that changed, for filters and sorts).
 * A reference that would make a cycle is refused.
 */
export function setTypeText(types, id, text, opts = {}) {
  const t = typeById(types, id);
  if (!t) return { status: "error", error: "That type no longer exists." };
  const r = textToTree(text, t.schema, types, { ...opts, seed: opts.seed ?? id, refLib: types });
  if (r.status !== "ok") return r;
  const next = replaceSchema(types, id, r.tree);
  const cyc = checkCycles(next);
  if (cyc) return { status: "error", error: `Types cannot refer to themselves: ${cyc}.` };
  return { ...r, types: next };
}
/** The authoring text of a library type. */
export const typeText = (types, id) => {
  const t = typeById(types, id);
  return t ? treeToText(t.schema, types) : "";
};

/** Where a type is used: { types: [type], columns: [column] } (columns from the list you pass, directly or through other types). */
export function typeUsage(types, id, columns = []) {
  const viaTypes = typesUsing(types, id);
  const all = new Set([id, ...viaTypes]);
  return {
    types: viaTypes.map((x) => typeById(types, x)).filter(Boolean),
    columns: columns.filter((c) => c?.type === "json" && ((c.typeRef && all.has(c.typeRef)) || (c.schema && [...treeRefs(c.schema)].some((r) => all.has(r)))))
  };
}
/**
 * Delete a type without breaking anything: every column linked to it gets a copy of its tree (same ids, so values stay valid)
 * and loses typeRef; types and column trees that referred to it get the tree in place of the ref. `columns` is any list of
 * json columns (all databases of the repository); the result `columns` keeps their order, unchanged ones as they were.
 * Ask the user first when typeUsage is not empty.
 */
export function removeType(types, id, columns = []) {
  const t = typeById(types, id);
  if (!t) return { status: "ok", types, columns, unlinked: [] };
  const schema = t.schema;
  const unlinked = [];
  let tooDeep = false;
  const fit = (node) => {
    if (treeDepth(node) > STORE_DEPTH) tooDeep = true;
    return deepFreeze(node);
  };
  const nextTypes = types.filter((x) => x.id !== id).map((x) => treeRefs(x.schema).has(id) ? { ...x, schema: fit(inlineRef(x.schema, id, schema)) } : x);
  const nextCols = columns.map((c) => {
    if (c?.type !== "json") return c;
    if (c.typeRef === id) {
      const { typeRef: _drop, ...rest } = c;
      unlinked.push(c.id);
      return { ...rest, schema: deepFreeze(cloneTree(schema)) };
    }
    if (c.schema && treeRefs(c.schema).has(id)) return { ...c, schema: fit(inlineRef(c.schema, id, schema)) };
    return c;
  });
  if (tooDeep) return { status: "error", error: `Copying “${t.name}” into the types that use it would nest them too deeply (more than ${STORE_DEPTH} levels). Simplify them first.` };
  return { status: "ok", types: nextTypes, columns: nextCols, unlinked };
}

// ---------- columns ----------

/** The tree of a column, or null (legacy text, no type, or a typeRef the library does not have). */
export function columnTree(col, types = currentTypes()) {
  if (col?.type !== "json") return null;
  if (typeof col.typeRef === "string" && col.typeRef) return typeById(types, col.typeRef)?.schema ?? null;
  return isObj(col.schema) ? col.schema : null;
}
/**
 * How a Custom (JSON) column reads and writes its values. One object serves every call site:
 *   mode      "tree" | "legacy" (typeText, not migrated yet) | "missing" (typeRef the library lacks) | "none"
 *   spec      the typespec spec of names (use for validate / summary / specAt / leafPaths / the form editor)
 *   text      the authoring text of the type
 *   linked    { id, name } of the library type, or null
 *   toNames(v)         stored value -> names
 *   toIds(v, prev?)    names -> stored value (prev: the stored value being replaced)
 *   issues(v)          validation issues of a stored value
 *   summary(v, max)    one-line text of a stored value
 */
export function jsonView(col, types = currentTypes()) {
  const linkedType = typeof col?.typeRef === "string" && col.typeRef ? typeById(types, col.typeRef) : null;
  const tree = columnTree(col, types);
  if (tree) {
    const spec = treeToSpec(tree, types);
    return {
      mode: "tree", tree, spec, get text() { return treeToText(tree, types); }, linked: linkedType ? { id: linkedType.id, name: linkedType.name } : null, lib: types,
      toNames: (v) => valueToNames(v, tree, types),
      toIds: (v, prev) => valueToIds(v, tree, types, { prev }),
      issues: (v) => validateSpec(spec, valueToNames(v, tree, types)),
      summary: (v, max) => summarySpec(spec, valueToNames(v, tree, types), max)
    };
  }
  const legacy = col?.type === "json" && !col.typeRef && !col.schema;
  const text = legacy ? String(col.typeText ?? "") : "";
  const spec = legacy ? specOf(text) : { kind: "any" };
  const same = (v) => v;
  return {
    mode: col?.typeRef ? "missing" : legacy && text.trim() ? "legacy" : "none",
    tree: null, spec, text, linked: null, lib: types,
    toNames: same, toIds: same,
    issues: (v) => validateSpec(spec, v),
    summary: (v, max) => summarySpec(spec, v, max)
  };
}
/** One line for column descriptions: "Custom (JSON): <type text or @Name>". */
export function jsonTypeLabel(col, types = currentTypes()) {
  const v = jsonView(col, types);
  if (v.linked) return `@${v.linked.name}`;
  return v.text.trim() || "any";
}
/**
 * Save the text of a column's own tree (not linked): { status: "ok", column, dropped, converted, renames } | ask | error, as
 * setTypeText. `opts.repoTypes` is THIS repository's type list: `@Name` is resolved against it only (`types` is just where ids are
 * looked up and may hold other repositories' types). A column with no tree yet (none) starts one from the text; a legacy column
 * (typeText) must go through migrateColumnToTree first so its values become ids.
 */
export function setColumnText(col, text, types = currentTypes(), opts = {}) {
  if (col?.typeRef) return { status: "error", error: "This column uses a library type: edit the type instead." };
  const prev = isObj(col.schema) ? col.schema : null;
  if (!prev && String(col.typeText ?? "").trim()) return { status: "error", error: "Convert the column first." };
  const r = textToTree(text, prev, types, { ...opts, seed: opts.seed ?? col.id, refLib: opts.repoTypes });
  if (r.status !== "ok") return r;
  const { typeText: _t, ...rest } = col;
  return { ...r, column: { ...rest, schema: r.tree } };
}
/** Make a column's own tree a library type and link the column to it (ids unchanged, so no value changes). */
export function typeFromColumn(col, name, types = currentTypes(), opts = {}) {
  const tree = isObj(col?.schema) ? col.schema : null;
  if (!tree) return { status: "error", error: "This column has no converted type yet." };
  if (types.length >= MAX_TYPES) return { status: "error", error: "That is the most types a repository can hold." };
  const bad = nameProblem(name, types);
  if (bad) return { status: "error", error: bad };
  const id = typeIdGen(opts)("t_", new Set(types.map((t) => t.id)));
  const type = { id, name: String(name).trim(), schema: cloneTree(tree) };
  const { schema: _s, typeText: _t, ...rest } = col;
  return { status: "ok", types: [...types, type], type, column: { ...rest, typeRef: id } };
}
/** Unlink: the column gets a copy of the type's tree (values unchanged). */
export function unlinkColumn(col, types = currentTypes()) {
  const t = typeById(types, col?.typeRef);
  if (!t) return { status: "error", error: "That type no longer exists." };
  const { typeRef: _r, ...rest } = col;
  return { status: "ok", column: { ...rest, schema: cloneTree(t.schema) } };
}
/**
 * Point a column at another library type (or an own tree). Values move by name: stored ids -> names under the old tree ->
 * ids under the new one; what the new type does not know stays as extras. Returns { status, column, rows } where `rows` are
 * only the changed rows (new objects). Nothing is written until the caller persists them (rows first, then the column).
 */
export function relinkColumn(col, rows, typeId, types = currentTypes()) {
  const target = typeById(types, typeId);
  if (!target) return { status: "error", error: "That type no longer exists." };
  const from = columnTree(col, types);
  const { schema: _s, typeText: _t, ...rest } = col;
  const column = { ...rest, typeRef: typeId };
  if (col.typeRef === typeId) return { status: "ok", column: col, rows: [] };
  const changed = [];
  for (const r of rows ?? []) {
    const v = r.values?.[col.id];
    if (v === undefined) continue;
    const names = from ? valueToNames(v, from, types) : v;
    const next = valueToIds(names, target.schema, types);
    if (!jsonEqual(next, v)) changed.push({ ...r, values: { ...r.values, [col.id]: next } });
  }
  return { status: "ok", column, rows: changed };
}
/** Ids (fields and choices, refs followed) of a column's tree. */
function resolvedIds(tree, types, seen = new Set(), out = new Set()) {
  treeIds(tree, out);
  for (const r of treeRefs(tree)) {
    if (seen.has(r)) continue;
    seen.add(r);
    const t = typeById(types, r);
    if (t) resolvedIds(t.schema, types, seen, out);
  }
  return out;
}
const mentions = (v, ids, depth = 0) => {
  if (depth > 200 || v == null) return false;
  if (typeof v === "string") return ids.has(v);
  if (Array.isArray(v)) return v.some((x) => mentions(x, ids, depth + 1));
  if (isObj(v)) return Object.keys(v).some((k) => ids.has(k) || mentions(v[k], ids, depth + 1));
  return false;
};
/**
 * A json column that stays json but whose tree was replaced (a hand-edited schema, another typeRef) with ids the old tree did not
 * have: a stored value is read by names under the old tree and written by names under the new one. Only values that mention an
 * id the new tree no longer has are touched, so a same-ids schema (and a value the column editor already brought along) is a
 * no-op; names the new tree does not know stay as extras. Returns [{ id, from, to }] (row id, old stored value, new one).
 */
export function reidentifyValues(oldCol, newCol, rows, oldTypes = currentTypes(), newTypes = oldTypes) {
  const from = columnTree(oldCol, oldTypes);
  const to = columnTree(newCol, newTypes);
  if (!from || !to || (oldCol.typeRef === newCol.typeRef && jsonEqual(from, to))) return [];
  const newIds = resolvedIds(to, newTypes);
  const stale = new Set([...resolvedIds(from, oldTypes)].filter((i) => !newIds.has(i)));
  if (!stale.size) return [];
  const out = [];
  for (const r of rows ?? []) {
    const v = r.values?.[newCol.id];
    if (v == null || !mentions(v, stale)) continue;
    const next = valueToIds(valueToNames(v, from, oldTypes), to, newTypes);
    if (!jsonEqual(next, v)) out.push({ id: r.id, from: v, to: next });
  }
  return out;
}

/**
 * Bring rows through a confirmed edit: `change` is the ok-result of setTypeText / setColumnText (its `dropped` entries lose their
 * values, its `converted` positions are re-read by name). `col` is the column as it was, `oldTypes` / `newTypes` the library before
 * and after. `opts.typeId` is the library type that was edited (omit for an edit of a column's own tree). Returns the changed rows
 * only (new objects); rows are never mutated.
 */
export function purgeRowValues(col, rows, change, oldTypes = currentTypes(), newTypes = oldTypes, opts = {}) {
  const tree = columnTree(col, oldTypes);
  const typeId = opts.typeId ?? null;
  if (!tree) return [];
  const start = col.typeRef ? col.typeRef === typeId : typeId === null;
  const out = [];
  for (const r of rows ?? []) {
    const v = r.values?.[col.id];
    if (v === undefined || v === null) continue;
    // a value written with names (an older device, an import) is brought to ids first, so renames and removals reach it too
    const norm = valueToIds(v, tree, oldTypes);
    const res = applyEdit(norm, tree, change, oldTypes, { start, rootId: typeId, libNew: newTypes });
    if (!jsonEqual(res.value, v)) out.push({ ...r, values: { ...r.values, [col.id]: res.value } });
  }
  return out;
}

// ---------- lazy migration (typeText -> tree) ----------

/** Deep equality of JSON values ignoring key order. */
export function jsonEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
  if (isObj(a)) {
    if (!isObj(b)) return false;
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]));
  }
  return false;
}
/**
 * Follow field renames in view filters and sorts: rules / sorts of column `colId` with a dotted `path` ("stats.hp") whose path
 * starts with a renamed one get the new name. `renames` = [{ from, to }] (the `renames` of setTypeText / setColumnText).
 * Returns a new views array, or null when nothing changed. Never mutates.
 */
export function remapViewPaths(views, colId, renames) {
  if (!Array.isArray(views) || !renames?.length) return null;
  const sorted = [...renames].sort((a, b) => b.from.length - a.from.length);
  const fix = (path) => {
    for (const r of sorted) {
      if (path === r.from) return r.to;
      if (path.startsWith(`${r.from}.`)) return r.to + path.slice(r.from.length);
    }
    return path;
  };
  let changed = false;
  const item = (x) => {
    if (!isObj(x) || x.col !== colId || typeof x.path !== "string" || !x.path) return x;
    const path = fix(x.path);
    if (path === x.path) return x;
    changed = true;
    return { ...x, path };
  };
  const next = views.map((v) => {
    if (!isObj(v)) return v;
    const rules = Array.isArray(v.filter?.rules) ? v.filter.rules.map(item) : null;
    const sorts = Array.isArray(v.sorts) ? v.sorts.map(item) : null;
    return { ...v, ...(rules ? { filter: { ...v.filter, rules } } : {}), ...(sorts ? { sorts } : {}) };
  });
  return changed ? next : null;
}
/** A copy of a tree with the type ids of its ref nodes mapped through `map` (Map old id -> new id). */
export function remapTypeIds(node, map, depth = 0) {
  if (!node || depth > STORE_DEPTH) return node;
  switch (node.kind) {
    case "ref": return map.has(node.type) ? { ...node, type: map.get(node.type) } : { ...node };
    case "array":
    case "map": return { ...node, of: remapTypeIds(node.of, map, depth + 1) };
    case "struct": return { ...node, fields: node.fields.map((f) => ({ ...f, spec: remapTypeIds(f.spec, map, depth + 1) })) };
    case "union": return { ...node, alts: node.alts.map((a) => remapTypeIds(a, map, depth + 1)) };
    default: return node;
  }
}
/**
 * The column with its type spelt out: a typeRef becomes its own `schema` and every ref inside is inlined (same ids, so values stay
 * valid). For a database that leaves its repository. Columns without refs come back as they are.
 */
export function inlineColumnTypes(col, types = currentTypes()) {
  if (col?.type !== "json") return col;
  let tree = typeof col.typeRef === "string" && col.typeRef ? typeById(types, col.typeRef)?.schema ?? null : isObj(col.schema) ? col.schema : null;
  if (!tree) return col;
  for (let n = 0; n < 64 && treeRefs(tree).size; n++) {
    for (const id of treeRefs(tree)) tree = inlineRef(tree, id, typeById(types, id)?.schema ?? { kind: "any" });
  }
  const { typeRef: _r, ...rest } = col;
  return { ...rest, schema: deepFreeze(cloneTree(tree)) };
}
/** remapViewPaths for the view blocks ({ type: "dbview", sourceId, view }) of a block list. Returns { blocks, changed }; never mutates. */
export function remapBlockViewPaths(blocks, sourceIds, colId, renames) {
  let changed = false;
  const go = (list) => Array.isArray(list) ? list.map((b) => {
    if (!isObj(b)) return b;
    let out = b;
    if (b.type === "dbview" && isObj(b.view) && sourceIds.has(b.sourceId)) {
      const v = remapViewPaths([b.view], colId, renames);
      if (v) {
        out = { ...out, view: v[0] };
        changed = true;
      }
    }
    if (Array.isArray(b.children) && b.children.length) {
      const kids = go(b.children);
      if (kids.some((k, i) => k !== b.children[i])) out = { ...out, children: kids };
    }
    return out;
  }) : list;
  const next = go(blocks);
  return { blocks: changed ? next : blocks, changed };
}
/** A json column that still has to be converted: legacy typeText with text, or an interrupted run (marked explicitly by `typeBackup`, the old text kept while rows are converted). */
export const needsTreeMigration = (col) => col?.type === "json" && !col.typeRef && (isObj(col.schema) ? typeof col.typeBackup === "string" : String(col.typeText ?? "").trim() !== "");
/**
 * Convert a legacy column (typeText) to its own tree and its rows' values from names to ids, all or nothing.
 *
 *   migrateColumnToTree(column, rows, { seed?, lib?, repoTypes? })   (repoTypes: this repository's list, only needed if the text uses @Name)
 *   -> { status: "ok", column, finalColumn, rows, converted }
 *        column       step 1: the input without typeText, plus `schema` and `typeBackup` (the old text, marking the run as unfinished)
 *        rows         the CHANGED rows only, values in ids
 *        finalColumn  step 3: the same without `typeBackup`
 *   -> { status: "skip" }                nothing to do (not json, linked, or already finished)
 *   -> { status: "error", error }        the text does not parse / a value would not survive: nothing changes
 *
 * Persist in this order: `column` (the tree appears; rows still holding names read correctly meanwhile, because a field with no id
 * entry adopts the entry under its name), then `rows`, then `finalColumn`. A column with `typeBackup` is such an interrupted run:
 * call again and it continues with the stored tree. Only `typeBackup` marks it: a `typeText` that an older app typed next to a
 * `schema` is not read (the column keeps its tree). Ids come from the type text and the seed (default: the column id), so two
 * devices that migrate the same column produce the same ids, and values already in ids pass through unchanged. Unknown keys and
 * words stay as written (extras); every row is checked to read back to exactly its old value before anything is returned.
 * Neither input is mutated.
 */
export function migrateColumnToTree(column, rows, opts = {}) {
  if (column?.type !== "json" || column.typeRef) return { status: "skip" };
  const resuming = isObj(column.schema) && typeof column.typeBackup === "string";
  if (isObj(column.schema) && !resuming) return { status: "skip" };
  const lib = opts.lib ?? [];
  let tree = column.schema;
  if (!resuming) {
    const r = textToTree(String(column.typeText ?? ""), null, lib, { seed: opts.seed ?? column.id ?? "", refLib: opts.repoTypes });
    if (r.status !== "ok") return { status: "error", error: r.error ?? "The type could not be converted." };
    tree = r.tree;
  }
  const changed = [];
  for (const row of rows ?? []) {
    const v = row?.values?.[column.id];
    if (v === undefined || v === null) continue;
    const ids = valueToIds(v, tree, lib);
    const back = valueToNames(ids, tree, lib);
    if (!jsonEqual(back, v) && !jsonEqual(ids, v)) return { status: "error", error: `A value in row ${row.id ?? "?"} would not survive the conversion; nothing was changed.` };
    if (!jsonEqual(ids, v)) changed.push({ ...row, values: { ...row.values, [column.id]: ids } });
  }
  const { typeText: oldText, typeBackup, ...rest } = column;
  return {
    status: "ok",
    column: { ...rest, schema: tree, typeBackup: resuming ? typeBackup : String(oldText ?? "") },
    finalColumn: { ...rest, schema: tree },
    rows: changed,
    converted: changed.length
  };
}

export { dropAll, issueText, parseType, treeIds, valueToNames, valueToIds, textToTree, treeToText, treeToSpec };
