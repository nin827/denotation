import { colLabel } from "./columnNames.js";
import { textOf } from "./structured.js";
import { choiceLabels, itemFromText } from "./choice.js";
import { summarize, rollupKind, rollupText } from "./schema.js";
import { relationTitles, hasTitles, idsForTitles, isRelLike } from "./relationIndex.js";
import { newId } from "./ids.js";
import { specAt, getPath, scalarKind } from "./typespec.js";
import { jsonView } from "./typeLibrary.js";
import { resolveDisplay, HIDE_WIDTH, isDisplay } from "./columns.js";

export const VIEW_TYPES = [
  { id: "table", label: "Table", icon: "table" },
  { id: "sheet", label: "Sheet", icon: "sheet" },
  { id: "board", label: "Board", icon: "kanban" },
  { id: "list", label: "List", icon: "list" },
  { id: "gallery", label: "Gallery", icon: "layout-grid" },
  { id: "calendar", label: "Calendar", icon: "calendar" },
  { id: "feed", label: "Feed", icon: "newspaper" },
  { id: "chart", label: "Chart", icon: "chart-column" },
  { id: "dashboard", label: "Dashboard", icon: "layout-dashboard" }
];
export const typeInfo = (id) => VIEW_TYPES.find((t) => t.id === id) ?? VIEW_TYPES[0];
const emptyFilter = () => ({ op: "and", rules: [] });
export function newView(type, db, name) {
  const cols = db.columns;
  const v = { id: newId(), name: name ?? typeInfo(type).label, type, filter: emptyFilter(), sorts: [], groupBy: null, hidden: [] };
  if (type === "board") v.groupBy = (cols.find((c) => c.type === "select") ?? cols.find((c) => c.type === "checkbox"))?.id ?? null;
  if (type === "chart") v.chart = { type: "bar", x: (cols.find((c) => c.type === "select") ?? cols.find((c) => c.type === "checkbox"))?.id ?? null, agg: "count", y: null };
  if (type === "calendar") v.dateCol = cols.find((c) => c.type === "date")?.id ?? null;
  return v;
}
export function ensureViews(db) {
  if (!Array.isArray(db.views) || !db.views.length) db.views = [newView("table", db)];
  const ids = new Set(db.columns.map((c) => c.id));
  for (const v of db.views) {
    v.filter ?? (v.filter = emptyFilter());
    v.filter.rules = (v.filter.rules || []).filter((r) => ids.has(r.col));
    v.sorts = (v.sorts || []).filter((s) => ids.has(s.col));
    v.hidden = (v.hidden || []).filter((id) => ids.has(id));
    if (v.groupBy && !ids.has(v.groupBy)) v.groupBy = null;
    if (v.dateCol && !ids.has(v.dateCol)) v.dateCol = null;
    if (v.chart) {
      if (!ids.has(v.chart.x)) v.chart.x = null;
      if (v.chart.y && !ids.has(v.chart.y)) {
        v.chart.y = null;
        v.chart.agg = "count";
      }
    }
    for (const key of ["calc", "widths", "wrap", "display"]) if (v[key]) {
      for (const k of Object.keys(v[key])) if (!ids.has(k) || key === "display" && !isDisplay(v[key][k])) delete v[key][k];
    }
    if (Array.isArray(v.collapsedGroups)) {
      const gids = new Set((db.columnGroups || []).map((g) => g.id));
      v.collapsedGroups = v.collapsedGroups.filter((id) => gids.has(id));
      if (!v.collapsedGroups.length) delete v.collapsedGroups;
    }
  }
  return db.views;
}
/**
 * Filter values that name an option of column `colId` follow a rename (`edit.map`: old -> new text). Returns true when a
 * view changed. Cleared options are left in the rule (it then matches nothing, which the filter panel shows).
 */
export function remapFilterValues(views, colId, edit) {
  if (!Array.isArray(views) || !edit?.map?.size) return false;
  let changed = false;
  for (const v of views) {
    for (const r of v?.filter?.rules ?? []) {
      if (r?.col !== colId || r.path) continue;
      if (typeof r.value === "string" && edit.map.has(r.value)) {
        r.value = edit.map.get(r.value);
        changed = true;
      }
    }
  }
  return changed;
}
const OPS = {
  text: ["contains", "not_contains", "is", "is_not", "starts", "empty", "not_empty"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "empty", "not_empty"],
  checkbox: ["checked", "unchecked"],
  date: ["is", "before", "after", "empty", "not_empty"],
  select: ["is", "is_not", "empty", "not_empty"],
  array: ["contains", "empty", "not_empty"],
  multiSelect: ["contains", "not_contains", "empty", "not_empty"],
  relation: ["contains", "not_contains", "empty", "not_empty"],
  backlink: ["contains", "not_contains", "empty", "not_empty"],
  dictionary: ["contains", "empty", "not_empty"],
  json: ["contains", "not_contains", "empty", "not_empty"]
};
export const OP_LABEL = {
  contains: "contains",
  not_contains: "does not contain",
  is: "is",
  is_not: "is not",
  starts: "starts with",
  empty: "is empty",
  not_empty: "is not empty",
  eq: "=",
  neq: "\u2260",
  gt: ">",
  gte: "\u2265",
  lt: "<",
  lte: "\u2264",
  checked: "is checked",
  unchecked: "is unchecked",
  before: "is before",
  after: "is after"
};
export const needsValue = (op) => !["empty", "not_empty", "checked", "unchecked"].includes(op);
/** Filter operators of a column; for a Custom (JSON) column with a dotted path, those of the field's type. */
export const opsFor = (col, path) => col?.type === "json" && path ? OPS[pathCol(col, path).type] : col?.type === "rollup" ? OPS[rollupCol(col).type] : OPS[col?.type] ?? OPS.text;
/** A stand-in column for a rollup, typed by what its function gives: number, date, or text (lists, min / max). */
const ROLLUP_AS = { number: "number", date: "date", list: "array", any: "text" };
export const rollupCol = (col) => ({ id: col.id, name: col.name, ...(col.label ? { label: col.label } : {}), type: ROLLUP_AS[rollupKind(col)], config: {} });
/** A stand-in column for a field of a Custom (JSON) column: { type: "number" | "checkbox" | "text" }. */
export const pathCol = (col, path) => ({ id: `${col.id}.${path}`, name: `${col.name}.${path}`, ...(col.label ? { label: `${colLabel(col)}.${path}` } : {}), type: scalarKind(specAt(jsonView(col).spec, path)), config: {} });
/** The value a filter / sort reads: the whole cell, or a field of a Custom (JSON) cell at a dotted path. */
const ruleValue = (col, values, path) => {
  const v = values?.[col.id];
  return col.type === "json" && path ? getPath(jsonView(col).toNames(v), path) : v;
};
const jsonText = (v) => v == null ? "" : typeof v === "string" ? v : JSON.stringify(v);
export const isNumeric = (col) => col.type === "number" || col.type === "formula" || col.type === "rollup" && rollupKind(col) === "number";
/** Text of a choice / relation cell for filters and sorts (relation: the related rows' titles). */
const listText = (col, v) => isRelLike(col) ? relationTitles(col, v).join(", ") : Array.isArray(v) ? choiceLabels(col.config, v).join(", ") : "";
export function isEmpty(col, v) {
  if (col.type === "checkbox") return false;
  // relation: only live related rows count (dangling ids of deleted rows are ignored once the target is loaded)
  if (isRelLike(col)) return !Array.isArray(v) || !v.length || hasTitles(col.config?.target) && !relationTitles(col, v).length;
  if (v == null || v === "") return true;
  if (col.type === "structured") return textOf(v, col.config).trim() === "";
  if (Array.isArray(v)) return v.every((x) => x == null || x === "");
  if (typeof v === "object") return Object.values(v).every((x) => x == null || x === "");
  return false;
}
const low = (v) => String(v ?? "").toLowerCase();
const flat = (v) => Array.isArray(v) ? v.join(" ") : typeof v === "object" && v ? Object.entries(v).map(([k, x]) => `${k} ${x}`).join(" ") : String(v ?? "");
function matchRule(col, value, rule) {
  if (col.type === "rollup") return matchRule(rollupCol(col), typeof value === "string" && value.startsWith("#") ? null : value, rule);
  const { op } = rule;
  const arg = rule.value;
  if (op === "empty") return isEmpty(col, value);
  if (op === "not_empty") return !isEmpty(col, value);
  if (op === "checked") return value === true;
  if (op === "unchecked") return value !== true;
  if (arg === void 0 || arg === null || arg === "") return true;
  if (col.type === "structured") value = textOf(value, col.config, { bold: false });
  switch (col.type) {
    case "number": {
      if (value == null) return op === "neq";
      const a = Number(arg);
      return { eq: value === a, neq: value !== a, gt: value > a, gte: value >= a, lt: value < a, lte: value <= a }[op] ?? true;
    }
    case "date":
      if (!value) return false;
      return { is: value === arg, before: value < arg, after: value > arg }[op] ?? true;
    case "select":
      return op === "is" ? value === arg : op === "is_not" ? value !== arg : true;
    case "array":
    case "dictionary":
      return op === "contains" ? low(flat(value)).includes(low(arg)) : true;
    case "multiSelect":
    case "relation":
    case "backlink": {
      const has = low(listText(col, value)).includes(low(arg));
      return op === "contains" ? has : op === "not_contains" ? !has : true;
    }
    default: {
      const t = low(value);
      const q = low(arg);
      return { contains: t.includes(q), not_contains: !t.includes(q), is: t === q, is_not: t !== q, starts: t.startsWith(q) }[op] ?? true;
    }
  }
}
function matchJson(col, value0, rule) {
  const value = value0 == null ? value0 : jsonView(col).toNames(value0); // filters see names, never internal ids
  if (rule.path) {
    const sub = pathCol(col, rule.path);
    const v = getPath(value, rule.path);
    return matchRule(sub, sub.type === "text" && v != null && typeof v === "object" ? JSON.stringify(v) : v, rule);
  }
  const { op } = rule;
  if (op === "empty") return isEmpty(col, value);
  if (op === "not_empty") return !isEmpty(col, value);
  if (rule.value === void 0 || rule.value === null || rule.value === "") return true;
  const has = low(jsonText(value)).includes(low(rule.value));
  return op === "not_contains" ? !has : op === "contains" ? has : true;
}
function applyFilter(rows, columns, filter) {
  const rules = (filter?.rules || []).filter((r) => columns.some((c) => c.id === r.col) && r.op);
  if (!rules.length) return rows;
  const byId = new Map(columns.map((c) => [c.id, c]));
  const one = (col, value, r) => col.type === "json" ? matchJson(col, value, r) : matchRule(col, value, r);
  const test = (row) => rules.map((r) => one(byId.get(r.col), row.values?.[r.col], r));
  return rows.filter((row) => filter.op === "or" ? test(row).some(Boolean) : test(row).every(Boolean));
}
const collator = new Intl.Collator(void 0, { numeric: true, sensitivity: "base" }); // same ordering as localeCompare with these options, built once
function compareValues(col, a, b) {
  switch (col.type) {
    case "multiSelect":
    case "relation":
    case "backlink":
      return collator.compare(listText(col, a), listText(col, b));
    case "rollup":
      if (typeof a === "number" && typeof b === "number") return a - b;
      return collator.compare(rollupText(col, a), rollupText(col, b));
    case "number":
    case "checkbox":
      return Number(a) - Number(b);
    case "select": {
      const o = col.config?.options || [];
      return o.indexOf(a) - o.indexOf(b);
    }
    case "array":
      return (a?.length ?? 0) - (b?.length ?? 0);
    case "dictionary":
      return Object.keys(a || {}).length - Object.keys(b || {}).length;
    case "json":
      {
      const view = jsonView(col);
      return collator.compare(jsonText(view.toNames(a)), jsonText(view.toNames(b)));
    }
    case "structured":
      return collator.compare(toText(col, a), toText(col, b));
    case "formula":
      if (typeof a === "number" && typeof b === "number") return a - b;
    // else fall through to text
    // eslint-disable-next-line no-fallthrough
    default:
      return collator.compare(String(a), String(b));
  }
}
// the text compareValues compares for these column types (formula: a number against a number compares as numbers)
const SORT_TEXT = {
  multiSelect: listText,
  relation: listText,
  backlink: listText,
  rollup: (col, v) => rollupText(col, v),
  structured: (col, v) => toText(col, v),
  json: (col, v) => jsonText(jsonView(col).toNames(v)),
  formula: (col, v) => String(v)
};
function applySorts(rows, columns, sorts) {
  const keys = (sorts || []).map((s) => {
    let col = columns.find((c) => c.id === s.col);
    const path = col?.type === "json" && s.path ? s.path : "";
    return { col: path ? pathCol(col, path) : col, src: col, path, dir: s.dir === "desc" ? -1 : 1 };
  }).filter((k) => k.col);
  if (!keys.length) return rows;
  // read each sort value and its emptiness once per row, not once per comparison
  const vals = keys.map(({ src, path }) => rows.map((r) => ruleValue(src, r.values, path)));
  const empty = keys.map(({ col }, k) => vals[k].map((v) => isEmpty(col, v)));
  // columns compared as text: the text of each cell is built once per row, not on every comparison (a relation title list costs a join each time)
  const strs = keys.map(({ col }, k) => {
    const of = SORT_TEXT[col.type];
    return of ? vals[k].map((v, i) => (empty[k][i] ? null : of(col, v))) : null;
  });
  const order = Array.from(rows, (_, i) => i);
  order.sort((ia, ib) => {
    for (let k = 0; k < keys.length; k++) {
      const ea = empty[k][ia];
      const eb = empty[k][ib];
      if (ea || eb) {
        if (ea && eb) continue;
        return ea ? 1 : -1;
      }
      const sk = strs[k];
      const t = keys[k].col.type;
      const va = vals[k][ia];
      const vb = vals[k][ib];
      const c = (sk ? ((t === "rollup" || t === "formula") && typeof va === "number" && typeof vb === "number" ? va - vb : collator.compare(sk[ia], sk[ib])) : compareValues(keys[k].col, va, vb)) * keys[k].dir;
      if (c) return c;
    }
    return ia - ib;
  });
  return order.map((i) => rows[i]);
}
export const visibleRows = (db, view, rows) => applySorts(applyFilter(rows, db.columns, view.filter), db.columns, view.sorts);
const groupCollator = new Intl.Collator(void 0, { numeric: true });
export function groupRows(rows, columns, colId) {
  const col = columns.find((c) => c.id === colId);
  if (!col) return [{ key: "all", label: "", value: void 0, rows }];
  const at = (r) => r.values?.[col.id];
  if (col.type === "checkbox") {
    return [
      { key: "on", label: "Checked", value: true, rows: rows.filter((r) => at(r) === true) },
      { key: "off", label: "Unchecked", value: false, rows: rows.filter((r) => at(r) !== true) }
    ];
  }
  const groups = [];
  const index = new Map();
  const add = (key, label, value) => {
    const g = { key, label, value, rows: [] };
    groups.push(g);
    index.set(key, g);
    return g;
  };
  if (col.type === "select") for (const o of col.config?.options || []) add(`v:${o}`, o, o);
  const none = { key: "none", label: "No value", value: null, rows: [] };
  for (const r of rows) {
    const v = at(r);
    if (isEmpty(col, v)) {
      none.rows.push(r);
      continue;
    }
    const text = col.type === "array" || col.type === "dictionary" || col.type === "json" ? summarize(col, v) : ["multiSelect", "relation", "backlink", "rollup", "structured"].includes(col.type) ? toText(col, v) : String(v);
    (index.get(`v:${text}`) ?? add(`v:${text}`, text, col.type === "select" || col.type === "text" ? text : void 0)).rows.push(r);
  }
  if (col.type !== "select") groups.sort((a, b) => groupCollator.compare(a.label, b.label));
  groups.push(none);
  return groups.filter((g) => g.rows.length || col.type === "select" || g === none);
}
export const canMoveBetween = (col) => !!col && ["select", "checkbox", "text"].includes(col.type);
const pad = (n) => String(n).padStart(2, "0");
export const isoDate = (y, m, d) => `${String(y).padStart(4, "0")}-${pad(m + 1)}-${pad(d)}`;
export function monthGrid(year, month) {
  const first = new Date(Date.UTC(year, month, 1));
  const start = new Date(Date.UTC(year, month, 1 - first.getUTCDay()));
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const week = [];
    for (let d = 0; d < 7; d++) {
      const day = new Date(start.getTime() + (w * 7 + d) * 864e5);
      week.push({ iso: isoDate(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()), day: day.getUTCDate(), inMonth: day.getUTCMonth() === month });
    }
    if (w >= 4 && !week.some((x) => x.inMonth)) break;
    weeks.push(week);
  }
  return weeks;
}
export function shiftMonth(year, month, delta) {
  const t = year * 12 + month + delta;
  return { year: Math.floor(t / 12), month: (t % 12 + 12) % 12 };
}
export function rowsByDate(rows, dateColId) {
  const m = new Map();
  for (const r of rows) {
    const d = r.values?.[dateColId];
    if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(r);
    }
  }
  return m;
}
export function colLetter(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
export function parseTsv(text) {
  const rows = [[]];
  let cell = "";
  let quoted = false;
  const s = String(text).replace(/\r\n?/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === "	") {
      rows[rows.length - 1].push(cell);
      cell = "";
    } else if (ch === "\n") {
      rows[rows.length - 1].push(cell);
      cell = "";
      rows.push([]);
    } else cell += ch;
  }
  if (cell !== "" || rows[rows.length - 1].length) rows[rows.length - 1].push(cell);
  if (!rows[rows.length - 1].length) rows.pop();
  return rows;
}
export const toTsv = (grid) => grid.map((r) => r.map((c) => /[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join("	")).join("\n");
export const CALCS = [
  { id: "none", label: "None" },
  { id: "count", label: "Count all" },
  { id: "filled", label: "Count filled" },
  { id: "empty", label: "Count empty" },
  { id: "sum", label: "Sum", numeric: true },
  { id: "avg", label: "Average", numeric: true },
  { id: "min", label: "Min", numeric: true },
  { id: "max", label: "Max", numeric: true }
];
export function calculate(col, rows, calc) {
  const vals = rows.map((r) => r.values?.[col.id]);
  const filled = vals.filter((v) => !isEmpty(col, v));
  switch (calc) {
    case "count":
      return rows.length;
    case "filled":
      return col.type === "checkbox" ? vals.filter((v) => v === true).length : filled.length;
    case "empty":
      return col.type === "checkbox" ? vals.filter((v) => v !== true).length : vals.length - filled.length;
    default: {
      if (!isNumeric(col) || !["sum", "avg", "min", "max"].includes(calc)) return null;
      const n = (col.type === "formula" || col.type === "rollup" ? filled.filter((v) => typeof v === "number") : filled).map(Number).filter(Number.isFinite);
      if (!n.length) return null;
      const sum = n.reduce((a, b) => a + b, 0);
      const r = { sum, avg: sum / n.length, min: Math.min(...n), max: Math.max(...n) }[calc];
      return Math.round(r * 1e6) / 1e6;
    }
  }
}
export function toText(col, v) {
  if (v == null) return "";
  switch (col.type) {
    case "checkbox":
      return v ? "true" : "false";
    case "array":
      return Array.isArray(v) ? v.map((x) => x ?? "").join(", ") : String(v);
    case "multiSelect":
      return Array.isArray(v) ? choiceLabels(col.config, v).join(", ") : String(v);
    case "relation":
    case "backlink":
      return relationTitles(col, v).join(", ");
    case "rollup":
      return rollupText(col, v);
    case "dictionary":
      return v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).length ? JSON.stringify(v) : "" : String(v);
    case "json":
      return JSON.stringify(jsonView(col).toNames(v));
    case "structured":
      return textOf(v, col.config, { bold: false });
    default:
      return String(v);
  }
}
/**
 * Text -> cell value. `opts.prev` (the stored value being replaced) keeps what a JSON cell's names cannot show; `opts.types` is the
 * type library for linked JSON columns (default: the provider); `opts.raw` keeps parsed JSON as it is (names, no conversion).
 */
export function fromText(col, text, opts = {}) {
  const t = String(text ?? "");
  switch (col.type) {
    case "checkbox":
      return /^\s*(true|1|yes|y|x|checked)\s*$/i.test(t);
    case "number":
      return t.trim() === "" ? null : t.trim();
    case "date":
    case "select":
      return t.trim() === "" ? null : t.trim();
    case "array":
      return t.trim() === "" ? [] : t.split(/\s*,\s*/);
    case "multiSelect": {
      const pieces = splitOptions(t, col.config?.options);
      // text the column can read as a custom value, a number or an @Title reference stays; the rest fails validation later
      return pieces.map((x) => itemFromText(col.config, x) ?? x);
    }
    // titles (or row ids) of the target's rows, comma-separated; needs the target's titles loaded (loadRelated)
    case "relation":
      return t.trim() === "" ? [] : idsForTitles(col, splitOptions(t, null));
    case "formula":
    case "rollup":
    case "backlink":
      return void 0;
    case "dictionary": {
      if (t.trim() === "") return {};
      try {
        return JSON.parse(t);
      } catch {
        return void 0;
      }
    }
    // JSON text; anything that does not parse is kept as a plain string (then flagged against the type)
    case "json": {
      if (t.trim() === "") return null;
      try {
        return opts.raw ? JSON.parse(t) : jsonView(col, opts.types).toIds(JSON.parse(t), opts.prev);
      } catch {
        return t;
      }
    }
    default:
      return t;
  }
}
/**
 * Split comma-separated text into options: the longest run of comma-joined pieces that is an option wins, so an option
 * whose name has a comma still matches; other pieces are kept as they are (validate rejects them, reconcile drops them).
 */
export function splitOptions(text, options) {
  const t = String(text ?? "").trim();
  if (!t) return [];
  const known = new Set(Array.isArray(options) ? options : []);
  if (known.has(t)) return [t];
  const parts = t.split(",");
  const out = [];
  for (let i = 0; i < parts.length;) {
    let j = parts.length;
    for (; j > i + 1; j--) if (known.has(parts.slice(i, j).join(",").trim())) break;
    const piece = parts.slice(i, j).join(",").trim();
    if (piece && !out.includes(piece)) out.push(piece);
    i = j;
  }
  return out;
}
export const CHART_TYPES = [{ id: "bar", label: "Bar" }, { id: "line", label: "Line" }, { id: "pie", label: "Pie" }];
export const CHART_AGGS = [{ id: "count", label: "Count" }, { id: "sum", label: "Sum" }, { id: "avg", label: "Average" }, { id: "min", label: "Min" }, { id: "max", label: "Max" }];
export function chartData(db, chart, rows) {
  const x = db.columns.find((c) => c.id === chart?.x);
  if (!x) return [];
  const y = db.columns.find((c) => c.id === chart.y && isNumeric(c));
  const agg = y ? chart.agg : "count";
  return groupRows(rows, db.columns, x.id).filter((g) => g.rows.length || x.type === "select" && g.key !== "none").map((g) => ({ label: g.label || "No value", value: agg === "count" || !y ? g.rows.length : calculate(y, g.rows, agg) ?? 0 }));
}
export function dashboardData(db, rows) {
  const tiles = [{ label: "Rows", value: rows.length }];
  for (const c of db.columns) {
    if (isNumeric(c)) {
      for (const [id, label] of [["sum", "Sum"], ["avg", "Average"]]) {
        const v = calculate(c, rows, id);
        if (v !== null) tiles.push({ label: `${label} of ${colLabel(c)}`, value: v });
      }
    } else if (c.type === "checkbox") tiles.push({ label: `${colLabel(c)} (checked)`, value: calculate(c, rows, "filled") });
  }
  const charts = db.columns.filter((c) => c.type === "select" || c.type === "checkbox").slice(0, 4).map((c) => ({ col: c, data: chartData(db, { x: c.id, agg: "count" }, rows) }));
  return { tiles, charts };
}
const COL_WIDTH = Object.freeze({ min: 60, max: 800, def: 160 });
export const WIDTH_PRESETS = [{ label: "Narrow", px: 100 }, { label: "Medium", px: 160 }, { label: "Wide", px: 260 }, { label: "Extra wide", px: 400 }];
export const clampWidth = (px) => Math.min(COL_WIDTH.max, Math.max(COL_WIDTH.min, Math.round(Number(px)) || COL_WIDTH.def));
const STUB_WIDTH = 104;
export const colWidth = (view, col) => col?.stub ? STUB_WIDTH : resolveDisplay(view, col) === "hide" ? HIDE_WIDTH : clampWidth(view.widths?.[col.id] ?? COL_WIDTH.def);
export const isWrapped = (view, col) => resolveDisplay(view, col) === "wrap";
/**
 * How many of the shown `cols` are frozen. `view.freeze` counts real columns, so a collapsed-group stub (which stands for
 * `count` columns) is frozen only when all the columns it hides fall inside that count: collapsing never freezes extras.
 */
export function freezeCount(view, cols) {
  const want = Math.max(0, Number(view.freeze) || 0);
  let real = 0;
  let n = 0;
  for (const c of cols) {
    const span = c?.stub ? Math.max(1, c.count || 1) : 1;
    if (real + span > want) break;
    real += span;
    n++;
  }
  return n;
}
export function freezeOffsets(view, cols, lead = 0) {
  const n = freezeCount(view, cols);
  const out = [];
  let x = lead;
  for (let i = 0; i < n; i++) {
    out.push(x);
    x += colWidth(view, cols[i]);
  }
  return out;
}
