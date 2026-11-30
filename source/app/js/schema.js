import { check, outerCall, formulaShown } from "./formula.js";
import { parseType } from "./typespec.js";
import { jsonView, jsonTypeLabel } from "./typeLibrary.js";
import { sanitizeTree } from "./typeTree.js";
import { relationTitles } from "./relationIndex.js";
import { cleanIcon } from "./terms.js";
import { normBg } from "./blocks/model.js";
import { optionStyleProblem } from "./optionStyle.js";
import { validateNumberConfig, rangeProblem } from "./numberFormat.js";
import { allowsNumber, numberFromText, refId, itemOk, choiceLabel, choiceLabels, choiceConfigProblem } from "./choice.js";
import { columnNameProblem, labelProblem } from "./columnNames.js";
import { validateStructured, configProblem as structuredProblem, summaryStructured } from "./structured.js";

export const SCALAR_TYPES = ["text", "number", "checkbox", "date"];
export const COLUMN_TYPES = [...SCALAR_TYPES, "select", "multiSelect", "relation", "rollup", "backlink", "dictionary", "array", "json", "structured", "formula"];
/** Display names of column types (sentence case), for pickers and descriptions. */
export const COLUMN_TYPE_LABELS = {
  text: "Text", number: "Number", checkbox: "Checkbox", date: "Date", select: "Select", multiSelect: "Choice",
  relation: "Relation", rollup: "Rollup", backlink: "Back-reference", dictionary: "Dictionary", array: "Array", json: "Custom (JSON)",
  structured: "Structured", formula: "Formula"
};
const columnTypeName = (type) => COLUMN_TYPE_LABELS[type] ?? String(type ?? "");
/** Columns whose value is structured (edited in a dialog, shown as a summary). */
export const isComposite = (col) => col?.type === "array" || col?.type === "dictionary" || col?.type === "json";
/** Columns whose value is computed (formula, rollup, backlink): never typed in. Formulas and rollups are cached in row.values; backlinks are only filled in memory (relations.js). */
export const isComputed = (col) => col?.type === "formula" || col?.type === "rollup" || col?.type === "backlink";
/** Rollup functions: what a rollup column computes over the related rows' values of its target column. */
export const ROLLUP_FNS = [
  { id: "show", label: "Show values" },
  { id: "count", label: "Count related rows" },
  { id: "countValues", label: "Count values" },
  { id: "countUnique", label: "Count unique values" },
  { id: "empty", label: "Count empty" },
  { id: "notEmpty", label: "Count not empty" },
  { id: "sum", label: "Sum" },
  { id: "average", label: "Average" },
  { id: "min", label: "Min" },
  { id: "max", label: "Max" },
  { id: "range", label: "Range (max − min)" },
  { id: "earliest", label: "Earliest date" },
  { id: "latest", label: "Latest date" },
  { id: "checked", label: "Count checked" },
  { id: "unchecked", label: "Count unchecked" },
  { id: "percentChecked", label: "Percent checked" }
];
const rollupFnLabel = (id) => ROLLUP_FNS.find((f) => f.id === id)?.label ?? String(id ?? "");
/** Most related rows (ids) one relation cell holds: keeps each row record well under the size limit. */
export const RELATION_MAX = 1000;
const ID_LIKE = /^[A-Za-z0-9_-]{1,100}$/;
/** Is `v` shaped like a page / row id (what relation cells and targets may hold)? */
export const isRowId = (v) => typeof v === "string" && ID_LIKE.test(v);
/** Rollup functions that give a number (sort, filter, sum and chart them as numbers). */
const NUMERIC_FNS = new Set(["count", "countValues", "countUnique", "empty", "notEmpty", "sum", "average", "range", "checked", "unchecked", "percentChecked"]);
/** How a rollup's value behaves: "number", "date" (earliest / latest), "list" (show) or "any" (min / max: numbers or dates). */
export function rollupKind(col) {
  const fn = col?.config?.fn;
  if (col?.config?.expr) return outerCall(col.config.expr) === "FORMATNUMBER" ? "number" : "any"; // a formula can give anything, except FORMATNUMBER(...) on top: a number
  if (NUMERIC_FNS.has(fn)) return "number";
  if (fn === "earliest" || fn === "latest") return "date";
  if (fn === "show") return "list";
  return "any";
}
/** Tooltip of a rollup cell, and of one that shows an error. */
export const rollupTitle = (col) => (col?.config?.expr ? `Rollup formula: ${col.config.expr}` : `Rollup: ${rollupFnLabel(col?.config?.fn)}`);
export const rollupErrorTitle = (col, v) => (col?.config?.expr && v !== "#REF!" ? `${v}: error in the rollup formula` : `${v}: the relation or rolled-up column was deleted`);
/** Text of a rollup value as cells show it: lists joined, percentChecked with "%". */
export function rollupText(col, v) {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((x) => (x == null ? "" : typeof x === "boolean" ? (x ? "true" : "false") : String(x))).join(", ");
  if (col?.config?.fn === "percentChecked" && !col.config.expr && typeof v === "number") return `${v}%`;
  return String(v);
}
/** A rollup value as a cell shows it: like rollupText, but a number under a constant FORMATNUMBER formula is formatted. */
export const rollupShown = (col, v) => (col?.config?.expr && typeof v === "number" ? formulaShown(col.config.expr, v) : rollupText(col, v));
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isLooseScalar = (v) => v === null || typeof v === "string" || typeof v === "boolean" || typeof v === "number" && Number.isFinite(v);
export function defaultScalar(type) {
  switch (type) {
    case "text":
      return "";
    case "number":
      return null;
    case "checkbox":
      return false;
    case "date":
      return null;
    default:
      throw new Error(`Unknown scalar type: ${type}`);
  }
}
function isValidDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
export function coerceScalar(type, v) {
  switch (type) {
    case "text":
      return v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    case "number": {
      const s = typeof v === "string" ? v.trim() : v;
      if (s === "" || s == null) return null;
      if (typeof s === "boolean") throw new Error("Not a number");
      const n = typeof s === "number" ? s : Number(s);
      if (!Number.isFinite(n)) throw new Error("Not a number");
      return n;
    }
    case "checkbox":
      if (typeof v === "boolean") return v;
      if (v === "true") return true;
      if (v === "false" || v == null || v === "") return false;
      throw new Error("Not a checkbox value");
    case "date":
      if (v === "" || v == null) return null;
      if (typeof v !== "string" || !isValidDate(v)) throw new Error("Date must be YYYY-MM-DD");
      return v;
    default:
      throw new Error(`Unknown scalar type: ${type}`);
  }
}
const safeScalar = (type, v) => {
  try {
    return coerceScalar(type, v);
  } catch {
    return defaultScalar(type);
  }
};
function normalizeDictionary(cfg, value) {
  if (!isPlainObject(value)) throw new Error("Expected an object");
  if (cfg.mode === "strict") {
    const fields = cfg.fields || [];
    const known = new Set(fields.map((f) => f.key));
    for (const k of Object.keys(value)) {
      if (!known.has(k)) throw new Error(`Unknown key "${k}"`);
    }
    const out2 = {};
    for (const f of fields) {
      const raw = f.key in value ? value[f.key] : defaultScalar(f.type);
      try {
        out2[f.key] = coerceScalar(f.type, raw);
      } catch (e) {
        throw new Error(`${f.key}: ${e.message}`);
      }
    }
    return out2;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k.trim() === "") throw new Error("Keys cannot be empty");
    if (!isLooseScalar(v)) throw new Error(`${k}: values must be text, number or checkbox`);
    out[k] = v;
  }
  return out;
}
function normalizeArray(cfg, value) {
  if (!Array.isArray(value)) throw new Error("Expected an array");
  const itemType = cfg.itemType || "text";
  const size = cfg.size ?? null;
  if (size != null && value.length !== size) {
    throw new Error(`Expected exactly ${size} items, got ${value.length}`);
  }
  return value.map((v, i) => {
    try {
      return coerceScalar(itemType, v);
    } catch (e) {
      throw new Error(`Item ${i + 1}: ${e.message}`);
    }
  });
}
/** The pairs of a Choice column's config: [[a, b]] of two different option strings (anything else ignored). */
export const choicePairs = (cfg) => (Array.isArray(cfg?.pairs) ? cfg.pairs : []).filter((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1] === "string" && p[0] !== p[1]);
const choiceMax = (cfg) => (Number.isInteger(cfg?.max) && cfg.max >= 1 ? cfg.max : 0);
/**
 * Why option `id` cannot be added to the chosen `list` of a Choice column, or null when it can: the column's maximum
 * (config.max, 0 = no limit), and pair rules (config.pairMode "restrict": a listed pair cannot be chosen together;
 * "allow": two options can only be chosen together when they are a listed pair).
 */
export function choiceBlock(cfg, list, id) {
  const max = choiceMax(cfg);
  if (max && list.length >= max) return `At most ${max}`;
  const pairs = choicePairs(cfg);
  const together = (a, b) => pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  // pair rules are about the listed options; custom values and references combine freely
  const options = Array.isArray(cfg?.options) ? cfg.options : [];
  if (!options.includes(id)) return null;
  for (const o of list) {
    if (!options.includes(o)) continue;
    if (cfg?.pairMode === "restrict" && together(o, id)) return `Not together with "${o}"`;
    if (cfg?.pairMode === "allow" && !together(o, id)) return `Only allowed with its listed partners, not "${o}"`;
  }
  return null;
}
/**
 * Choice (type id `multiSelect`): an array of items, unique, the listed options first (in option order) then custom values and @ page
 * references in the order given, within the maximum and pair rules. Custom text / numbers and references only where the column
 * allows them (js/choice.js). `strict` throws on the first bad item; otherwise bad items are dropped (reconcile).
 */
function normalizeMulti(cfg, value, strict = true) {
  if (value == null || value === "") return [];
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list)) {
    if (strict) throw new Error("Expected a list of options");
    return [];
  }
  const options = Array.isArray(cfg.options) ? cfg.options : [];
  const want = new Set();
  const extra = [];
  for (const raw of list) {
    let v = raw;
    // typed numbers arrive as text from inputs and CSV: a number where numbers are allowed
    if (typeof v === "string" && !options.includes(v) && refId(cfg, v) === null) {
      v = v.trim();
      if (allowsNumber(cfg) && numberFromText(v) !== null) v = numberFromText(v);
    }
    if (!itemOk(cfg, v)) {
      if (strict) throw new Error(`"${typeof v === "string" ? v : JSON.stringify(v)}" is not an option`);
      continue;
    }
    if (typeof v === "string" && options.includes(v)) want.add(v);
    else if (!extra.includes(v)) extra.push(v);
  }
  const out = [...options.filter((o) => want.has(o)), ...extra];
  const kept = [];
  for (const o of out) {
    const why = choiceBlock(cfg, kept, o);
    if (why) {
      if (strict) throw new Error(`"${choiceLabel(cfg, o)}": ${why}`);
      continue;
    }
    kept.push(o);
  }
  return kept;
}
/** Relation: an array of row ids of the target database, unique, in the order added; at most `limit` (1 = single). */
function normalizeRelation(cfg, value) {
  if (value == null || value === "") return [];
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list)) throw new Error("Expected a list of row ids");
  const out = [];
  for (const v of list) {
    if (typeof v !== "string" || !ID_LIKE.test(v)) throw new Error("Related rows must be row ids");
    if (!out.includes(v)) out.push(v);
  }
  const limit = cfg.limit === 1 ? 1 : RELATION_MAX;
  if (out.length > limit) throw new Error(limit === 1 ? "Only one related row is allowed" : `At most ${RELATION_MAX} related rows`);
  return out;
}
function normalize(col, value) {
  const cfg = col.config || {};
  switch (col.type) {
    case "select":
      if (value == null || value === "") return null;
      // listed options, or a custom value (every dropdown accepts one; the picker offers it last as "(Custom)")
      if (typeof value !== "string" || !value.trim() || value.length > 80) throw new Error(`"${value}" is not a valid value`);
      return (cfg.options || []).includes(value) ? value : value.trim();
    case "multiSelect":
      return normalizeMulti(cfg, value);
    case "relation":
      return normalizeRelation(cfg, value);
    // Structured: lines stored by id (see structured.js); text is read into that form, Terms are checked by shape here
    case "structured": {
      const r = validateStructured(value, cfg);
      if (!r.ok) throw new Error(r.error);
      return r.value;
    }
    case "formula":
    case "rollup":
      return value === void 0 ? null : value;
    // a backlink is computed from the source database's rows and never stored: whatever is given is dropped (undefined)
    case "backlink":
      return void 0;
    // Custom (JSON): any JSON value is stored as written; mismatches with the type text are flagged, never dropped
    case "json":
      return value === void 0 ? null : value;
    // results are computed, never typed in
    case "dictionary":
      return normalizeDictionary(cfg, value);
    case "array":
      return normalizeArray(cfg, value);
    case "number": {
      const n = coerceScalar("number", value);
      const why = n === null || cfg.rangeMode !== "block" ? "" : rangeProblem(n, cfg);
      if (why) throw new Error(why);
      return n;
    }
    default:
      return coerceScalar(col.type, value);
  }
}
export function validate(col, value) {
  try {
    return { ok: true, value: normalize(col, value) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
export function defaultValue(col) {
  const cfg = col.config || {};
  switch (col.type) {
    case "select":
    case "formula":
    case "rollup":
    case "json":
      return null;
    case "multiSelect":
    case "relation":
      return [];
    case "backlink": // computed in memory, never stored: no default (callers skip undefined)
      return void 0;
    case "structured":
      return [];
    case "dictionary":
      if (cfg.mode === "strict") {
        return Object.fromEntries((cfg.fields || []).map((f) => [f.key, defaultScalar(f.type)]));
      }
      return {};
    case "array": {
      const itemType = cfg.itemType || "text";
      return cfg.size == null ? [] : Array.from({ length: cfg.size }, () => defaultScalar(itemType));
    }
    default:
      return defaultScalar(col.type);
  }
}
export function reconcile(col, value) {
  const r = validate(col, value);
  if (r.ok) return r.value;
  const cfg = col.config || {};
  // number: an out-of-range value is kept (the cell flags it); changing a range never loses data
  if (col.type === "number") return safeScalar("number", value);
  // choice: unknown options dropped; relation: anything but row ids dropped, cut to the limit
  if (col.type === "multiSelect") return normalizeMulti(cfg, value, false);
  // structured: text that breaks the lines is kept as written (never dropped); the editor flags it
  if (col.type === "structured") return typeof value === "string" || Array.isArray(value) ? value : [];
  if (col.type === "relation") {
    const list = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
    const ids = [...new Set(list.filter((v) => typeof v === "string" && ID_LIKE.test(v)))];
    return ids.slice(0, cfg.limit === 1 ? 1 : RELATION_MAX);
  }
  if (col.type === "array" && Array.isArray(value)) {
    const itemType = cfg.itemType || "text";
    let items = value.map((v) => safeScalar(itemType, v));
    if (cfg.size != null) {
      items = items.slice(0, cfg.size);
      while (items.length < cfg.size) items.push(defaultScalar(itemType));
    }
    return items;
  }
  if (col.type === "dictionary" && isPlainObject(value)) {
    if (cfg.mode === "strict") {
      return Object.fromEntries((cfg.fields || []).map((f) => [
        f.key,
        f.key in value ? safeScalar(f.type, value[f.key]) : defaultScalar(f.type)
      ]));
    }
    return Object.fromEntries(
      Object.entries(value).filter(([k, v]) => k.trim() !== "" && isLooseScalar(v))
    );
  }
  return defaultValue(col);
}
/**
 * Why a column definition is invalid (or null). Shape checks always run. Pass `ctx` = { columns, getDb(id) } (the
 * database's columns and a lookup of database pages) to also check what relation and rollup columns point at. The
 * columns JSON editor and imported data leave it out, so a deleted target never blocks saving (the cell shows #REF!).
 * The name must be a column name (columnNames.js); with `ctx.columns` it must also be unique there (ignoring case).
 */
export function validateColumn(col, ctx = null) {
  const badName = columnNameProblem(col.name, ctx?.columns ?? [], col.id);
  if (badName) return badName;
  const badLabel = labelProblem(col.label);
  if (badLabel) return badLabel;
  if (col.icon != null && !(typeof col.icon === "string" && cleanIcon(col.icon) === col.icon)) return "The icon is not valid";
  if (col.iconColor != null && normBg(col.iconColor) !== col.iconColor) return "The icon colour must be one of the block colours or grey";
  if (col.description != null && (typeof col.description !== "string" || col.description.length > 500)) return "The description must be text of at most 500 characters";
  if (!COLUMN_TYPES.includes(col.type)) return `Unknown type "${col.type}"`;
  if (col.key !== undefined && typeof col.key !== "boolean") return "\"key\" must be true or false";
  if (col.key === true && col.type !== "text" && col.type !== "number") return "Only a text or number column can be a key column";
  const cfg = col.config || {};
  if (col.type === "relation") {
    if (typeof cfg.target !== "string" || !ID_LIKE.test(cfg.target)) return "Choose the database to relate to";
    if (cfg.limit != null && cfg.limit !== 1) return "Limit must be 1 (one row) or empty (any number)";
    if (ctx?.getDb) {
      const t = ctx.getDb(cfg.target);
      if (!t || t.type !== "database" || t.sourceId) return "The related database was not found";
    }
  }
  if (col.type === "backlink") {
    // shape only: a removed source never blocks saving (the cell shows "Source removed")
    if (typeof cfg.target !== "string" || !ID_LIKE.test(cfg.target)) return "The back-reference needs its source database";
    if (typeof cfg.relation !== "string" || !cfg.relation) return "The back-reference needs its source relation column";
  }
  if (col.type === "rollup") {
    if (typeof cfg.relation !== "string" || !cfg.relation) return "Choose a relation column";
    if (typeof cfg.target !== "string" || !cfg.target) return "Choose the column to roll up";
    const hasFn = cfg.fn != null && cfg.fn !== "";
    if (cfg.expr != null && typeof cfg.expr !== "string") return "The rollup formula must be text";
    const hasExpr = typeof cfg.expr === "string" && cfg.expr.trim() !== "";
    if (hasExpr && cfg.expr.length > 2000) return "The rollup formula is too long (2000 characters at most)";
    if (!hasFn && !hasExpr) return "Choose a function or write a formula";
    if (hasFn && !ROLLUP_FNS.some((f) => f.id === cfg.fn)) return "Choose what to calculate";
    if (hasExpr) {
      const r = check(cfg.expr, { allowSelf: true });
      if (!r.ok) return `Formula: ${r.error}`;
    }
    if (ctx?.columns) {
      const rel = ctx.columns.find((c) => c.id === cfg.relation);
      if (!rel || (rel.type !== "relation" && rel.type !== "backlink")) return "The relation column was not found";
      if (ctx.getDb) {
        const t = ctx.getDb(rel.config?.target);
        const tc = t?.columns?.find((c) => c.id === cfg.target);
        if (!tc) return "The rolled-up column was not found";
        if (tc.type === "backlink") return "A back-reference column of another database cannot be rolled up";
        if (tc.id === col.id) return "A rollup cannot roll up itself";
      }
    }
  }
  if (col.type === "number") {
    const bad = validateNumberConfig(col.config);
    if (bad) return bad;
  }
  if (col.type === "select") {
    const bad = optionStyleProblem(cfg);
    if (bad) return bad;
  }
  if (col.type === "select" || col.type === "multiSelect") {
    const o = cfg.options || [];
    if (o.some((x) => typeof x !== "string" || !x.trim())) return "Options cannot be empty";
    if (new Set(o).size !== o.length) return "Options must be unique";
    if (col.type === "multiSelect") {
      const bad = choiceConfigProblem(cfg);
      if (bad) return bad;
      if (cfg.max != null && cfg.max !== 0 && !(Number.isInteger(cfg.max) && cfg.max >= 1)) return "Maximum must be a whole number, 1 or more";
      if (cfg.pairMode != null && !["none", "restrict", "allow"].includes(cfg.pairMode)) return "Pair rule must be none, restrict or allow";
      for (const p of Array.isArray(cfg.pairs) ? cfg.pairs : []) {
        if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1] || !o.includes(p[0]) || !o.includes(p[1])) return "Each pair needs two different options from the list";
      }
    }
  }
  if (col.type === "structured") {
    const bad = structuredProblem(cfg);
    if (bad) return bad;
  }
  if (col.type === "json") {
    if (col.typeText != null && typeof col.typeText !== "string") return "Type must be text";
    if (col.typeRef != null && (typeof col.typeRef !== "string" || !col.typeRef)) return "Linked type must be an id";
    if (col.schema != null && !sanitizeTree(col.schema)) return "Type tree is not valid";
    if (col.typeRef == null && col.schema == null) {
      const r = parseType(col.typeText ?? "");
      if (!r.ok) return `Type: ${r.error}`;
    }
  }
  if (col.type === "formula") {
    const r = check(cfg.expr ?? "", { allowRow: true });
    if (!r.ok) return `Formula: ${r.error}`;
  }
  if (col.type === "dictionary") {
    if (!["strict", "loose"].includes(cfg.mode)) return "Choose strict or loose";
    if (cfg.mode === "strict") {
      const f = cfg.fields || [];
      if (!f.length) return "Strict dictionaries need at least one key";
      if (f.some((x) => !x.key || !x.key.trim())) return "Keys cannot be empty";
      if (new Set(f.map((x) => x.key)).size !== f.length) return "Keys must be unique";
      if (f.some((x) => !SCALAR_TYPES.includes(x.type))) return "Invalid key type";
    }
  }
  if (col.type === "array") {
    if (!SCALAR_TYPES.includes(cfg.itemType)) return "Invalid item type";
    if (cfg.size != null && !(Number.isInteger(cfg.size) && cfg.size >= 1 && cfg.size <= 1e3)) {
      return "Size must be a whole number between 1 and 1000";
    }
  }
  return null;
}
const fmt = (v) => v === null || v === void 0 ? "\u2205" : String(v);
const truncate = (s, n) => s.length > n ? `${s.slice(0, n - 1)}\u2026` : s;
export function summarize(col, value) {
  if (value == null) return "";
  if (col.type === "multiSelect") return Array.isArray(value) ? truncate(choiceLabels(col.config, value).join(", "), 44) : String(value);
  if (col.type === "relation" || col.type === "backlink") return truncate(relationTitles(col, value).join(", "), 44);
  if (col.type === "structured") return summaryStructured(value, col.config, 44);
  if (col.type === "rollup") return truncate(rollupText(col, value), 44);
  if (col.type === "json") return jsonView(col).summary(value, 44);
  if (col.type === "dictionary") {
    if (typeof value !== "object" || Array.isArray(value)) return truncate(String(value), 44);
    const entries = Object.entries(value);
    if (!entries.length) return "";
    return truncate(`{ ${entries.map(([k, v]) => `${k}: ${fmt(v)}`).join(", ")} }`, 44);
  }
  if (col.type === "array") {
    if (!Array.isArray(value)) return truncate(String(value), 44);
    if (!value.length) return "";
    return truncate(`[${value.map(fmt).join(", ")}]`, 44);
  }
  return String(value);
}
export function typeLabel(col) {
  const cfg = col.config || {};
  if (col.type === "dictionary") return `{${cfg.mode === "strict" ? "strict" : "loose"}}`;
  if (col.type === "array") return `${cfg.itemType || "text"}[${cfg.size ?? ""}]`;
  if (col.type === "json") return "json";
  if (col.type === "multiSelect") return "choice";
  if (col.type === "structured") return "structured";
  if (col.type === "relation") return cfg.limit === 1 ? "relation (1)" : "relation";
  if (col.type === "backlink") return "back-reference";
  if (col.type === "rollup") return `rollup: ${[cfg.fn, cfg.expr ? "formula" : ""].filter(Boolean).join(" + ") || "?"}`;
  return col.type;
}
export function describe(col) {
  const cfg = col.config || {};
  if (col.type === "dictionary") {
    return cfg.mode === "strict" ? `Dictionary (strict): ${(cfg.fields || []).map((f) => `${f.key}:${f.type}`).join(", ")}` : "Dictionary (loose): any keys";
  }
  if (col.type === "array") {
    return cfg.size == null ? `Array of ${cfg.itemType || "text"}, any length` : `Array of ${cfg.itemType || "text"}, exactly ${cfg.size} items`;
  }
  if (col.type === "formula") return `Formula: ${cfg.expr || ""}`;
  if (col.type === "json") return `Custom (JSON): ${jsonTypeLabel(col)}`;
  if (col.type === "select") return `Select: ${(cfg.options || []).join(", ") || "(no options)"}`;
  if (col.type === "multiSelect") return `Choice${choiceMax(cfg) ? ` (up to ${choiceMax(cfg)})` : ""}${cfg.pairMode === "restrict" ? ", some pairs restricted" : cfg.pairMode === "allow" ? ", only listed pairs" : ""}: ${(cfg.options || []).join(", ") || "(no options)"}`;
  if (col.type === "structured") return `Structured: ${(cfg.lines || []).map((l) => l.header).filter(Boolean).join(", ") || "(no lines)"}`;
  if (col.type === "relation") return `Relation${cfg.limit === 1 ? " (one row)" : ""}: rows of another database`;
  if (col.type === "backlink") return "Back-reference: the rows of another database that relate to this row (read-only)";
  if (col.type === "rollup") return cfg.expr ? `Rollup: ${cfg.fn ? `${rollupFnLabel(cfg.fn)}, then ` : ""}formula ${cfg.expr} over a related column` : `Rollup: ${rollupFnLabel(cfg.fn)} of a related column`;
  return columnTypeName(col.type);
}
