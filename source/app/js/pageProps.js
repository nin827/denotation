// Page properties: `page.props = [{ id, name, type, value, options? }]` on any page that is not a database row.
// Pure (no DOM): cleaning, text for search / front matter / rules, and row values -> properties (archived row bodies).
import { newId } from "./ids.js";
import { cleanIconColor } from "./iconColor.js";
import { remapOptionValue, isOptionEdit } from "./choice.js";
import { colLabel, isColumnName, toColumnName, LABEL_MAX } from "./columnNames.js";
import { isPropName, toPropName, PROP_NAME_MAX } from "./propNames.js";

export const PROP_TYPES = [
  { id: "text", label: "Text", icon: "text-initial" },
  { id: "number", label: "Number", icon: "hash" },
  { id: "date", label: "Date", icon: "calendar" },
  { id: "select", label: "Select", icon: "circle-chevron-down" },
  { id: "multi", label: "Choice", icon: "tags" },
  { id: "checkbox", label: "Checkbox", icon: "square-check" },
  { id: "url", label: "URL", icon: "link" },
  { id: "page", label: "Page link", icon: "file-text" }
];
const TYPE_IDS = new Set(PROP_TYPES.map((t) => t.id));
export const PROPS_MAX = 50;
/** Longest property name (an identifier, see propNames.js). Labels and option texts stay at most 80 characters. */
export const NAME_MAX = PROP_NAME_MAX;
const OPTION_MAX = 80;
const TEXT_MAX = 5000;
const OPTIONS_MAX = 100;
const ID_RE = /^[A-Za-z0-9-]{1,100}$/;
export const typeLabel = (type) => PROP_TYPES.find((t) => t.id === type)?.label ?? "Text";
export const hasOptions = (type) => type === "select" || type === "multi";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function isDate(s) {
  const m = DATE_RE.exec(String(s ?? ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
/** Only http(s), mailto and relative links are kept as links. */
export function safeUrl(s) {
  // Browsers drop tab / CR / LF anywhere in a URL and leading C0 controls and spaces, so "java\tscript:" and
  // "\u0001javascript:" run as javascript:. Remove them the same way before the scheme check.
  const v = (typeof s === "string" ? s : typeof s === "number" ? String(s) : "").replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020\s]+|[\u0000-\u0020\s]+$/g, "");
  if (!v) return "";
  if (/^(https?:|mailto:)/i.test(v)) return parses(v) ? v : "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return "";
  // "//host" and "/\\host" are another origin (backslash counts as a slash in http URLs)
  if (/^[\\/]{2}/.test(v)) return "";
  return parses(v, "https://base.invalid/") ? v : "";
}
/** Does the URL parser accept `u` (a link it can't parse is dropped rather than kept as a dead href)? */
const parses = (u, base) => {
  try {
    new URL(u, base);
    return true;
  } catch {
    return false;
  }
};
const cleanOptions = (list) => {
  const out = [];
  for (const o of Array.isArray(list) ? list : []) {
    const s = String(o ?? "").trim().slice(0, OPTION_MAX);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= OPTIONS_MAX) break;
  }
  return out;
};
export const defaultFor = (type) => (type === "checkbox" ? false : type === "multi" ? [] : type === "number" || type === "date" || type === "select" || type === "page" ? null : "");

/** A value cleaned for its type; never throws (bad values become the type's empty value). */
export function cleanValue(type, v, options = []) {
  switch (type) {
    case "number": {
      if (v === "" || v == null) return null;
      const n = typeof v === "number" ? v : Number(String(v).trim());
      return Number.isFinite(n) ? n : null;
    }
    case "checkbox":
      return v === true || v === "true" || v === 1 || v === "yes";
    case "date":
      return isDate(v) ? String(v) : null;
    case "select": {
      const s = v == null ? "" : String(v).trim();
      return s && options.includes(s) ? s : null; // a custom value is added to the options first (cleanProp)
    }
    case "multi": {
      const list = Array.isArray(v) ? v : v == null || v === "" ? [] : [v];
      return cleanOptions(list).filter((x) => options.includes(x));
    }
    case "url":
      return safeUrl(v).slice(0, TEXT_MAX);
    case "page":
      return typeof v === "string" && ID_RE.test(v) ? v : null;
    default:
      return v == null ? "" : String(typeof v === "object" ? JSON.stringify(v) : v).slice(0, TEXT_MAX);
  }
}
/** One property cleaned (or null if it is not an object). */
export function cleanProp(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const type = TYPE_IDS.has(p.type) ? p.type : "text";
  // The name is kept as written (never renamed here: propNames.migratePropNames converts old free-text names and keeps the
  // text as the label), up to 80 characters so an old name is not cut before it is converted. New names are identifiers.
  const out = { id: typeof p.id === "string" && ID_RE.test(p.id) ? p.id : newId(), name: String(p.name ?? "").trim().slice(0, LABEL_MAX) || "property", type };
  if (hasOptions(type)) out.options = cleanOptions(p.options);
  if (hasOptions(type)) {
    // values typed before the option existed are added as options, so nothing is dropped
    const vals = type === "multi" ? (Array.isArray(p.value) ? p.value : p.value ? [p.value] : []) : p.value ? [p.value] : [];
    for (const v of vals) {
      const s = String(v ?? "").trim().slice(0, OPTION_MAX);
      if (s && !out.options.includes(s) && out.options.length < OPTIONS_MAX) out.options.push(s);
    }
  }
  out.value = cleanValue(type, p.value, out.options);
  // optional display label (like a column label): shown instead of the name; the name stays what references and rules use
  const label = typeof p.label === "string" ? p.label.trim().slice(0, LABEL_MAX) : "";
  if (label && label !== out.name) out.label = label;
  if (typeof p.icon === "string" && p.icon.trim() && p.icon.length <= 200) {
    out.icon = p.icon.trim(); // a Lucide name, a custom icon (icon:custom/<name>) or an emoji, like column icons
    const ic = cleanIconColor(p.iconColor);
    if (ic != null) out.iconColor = ic;
  }
  if (p.repo === true) out.repo = true; // this entry only holds the page's value of a repo-wide property (repoProps.js)
  return out;
}
/** A whole props list cleaned: objects only, unique ids, at most PROPS_MAX. Returns [] for anything else. */
export function cleanProps(list) {
  const out = [];
  const seen = new Set();
  for (const p of Array.isArray(list) ? list : []) {
    const c = cleanProp(p);
    if (!c) continue;
    if (seen.has(c.id)) c.id = newId();
    seen.add(c.id);
    out.push(c);
    if (out.length >= PROPS_MAX) break;
  }
  return out;
}
/** A new property. A `name` that is not a valid property name becomes one (toPropName) and the text its label (unless `label` is given). */
export const newProp = (name, type = "text", options = [], label = null) => {
  const text = String(name ?? "").trim();
  const ok = isPropName(text);
  return cleanProp({ id: newId(), name: ok ? text : toPropName(text), label: label ?? (ok ? null : text), type, options, value: defaultFor(type) });
};

/**
 * A Select / Choice property with an option edit applied (`{ map: old -> new, clear }`, see choice.js): renamed options are
 * renamed in its options list and value, cleared ones leave the value. Other properties are returned unchanged.
 */
export function remapPropOptions(p, edit) {
  if (!p || !hasOptions(p.type) || !isOptionEdit(edit)) return p;
  const options = [];
  for (const o of Array.isArray(p.options) ? p.options : []) {
    const n = typeof o === "string" && edit.map?.has(o) ? edit.map.get(o) : o;
    if (!options.includes(n)) options.push(n);
  }
  return { ...p, options, value: remapOptionValue(p.value, edit) };
}
/** Converts a property to another type, keeping what still fits (text <-> select options etc.). */
export function convertProp(p, type) {
  const prev = propText(p);
  const next = { ...p, type };
  if (hasOptions(type)) {
    const vals = Array.isArray(p.value) ? p.value : prev ? prev.split(/,\s*/) : [];
    next.options = cleanOptions([...(p.options ?? []), ...vals]);
    next.value = type === "multi" ? vals : vals[0] ?? null;
  } else {
    delete next.options;
    next.value = type === "checkbox" ? p.value === true || /^(true|yes|1)$/i.test(prev) : type === "page" ? p.value : prev;
  }
  return cleanProp(next);
}

/** Plain text of a value (search, rules, front matter). `titleOf(id)` names page links. */
// Stored props can be uncleaned (JSON import, sync, MCP): objects give no text, so a hostile toString never runs.
const scalarText = (v) => (v == null || typeof v === "object" || typeof v === "function" ? "" : String(v));
export function propText(p, titleOf = null) {
  const v = p?.value;
  if (v == null) return "";
  switch (p.type) {
    case "checkbox":
      return v ? "Yes" : "No";
    case "multi":
      return Array.isArray(v) ? v.map(scalarText).join(", ") : "";
    case "page":
      return titleOf ? titleOf(v) || "" : scalarText(v);
    default:
      return scalarText(v);
  }
}
/** All property names and values as one string for search (entries that are not objects are skipped). */
export const propsSearchText = (props, titleOf = null) => (Array.isArray(props)
  ? props.filter((p) => p && typeof p === "object").map((p) => `${typeof p.label === "string" && p.label.trim() && p.label.trim() !== p.name ? `${scalarText(p.label.trim())} (${scalarText(p.name)})` : scalarText(p.name)}: ${propText(p, titleOf)}`).join("\n")
  : "");

/**
 * Database row values as page properties (used when a row body becomes an archive page). `textOf(col, v)` turns a
 * value the property types cannot hold (arrays, dictionaries, JSON, formulas) into text. The title column is skipped.
 */
export function propsFromRow(columns, row, textOf = (c, v) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v))) {
  const out = [];
  const taken = new Set();
  for (const [i, col] of (columns ?? []).entries()) {
    if (i === 0) continue;
    const v = row?.values?.[col.id];
    let p;
    // the column name becomes the property name (lowercase identifier, unique), what the column shows its label
    const name = uniquePropName(String(col.name ?? ""), i, taken);
    const label = colLabel(col);
    if (["text", "number", "checkbox", "date"].includes(col.type)) p = { name, label, type: col.type, value: v };
    else if (col.type === "select") p = { name, label, type: "select", options: col.config?.options ?? [], value: v };
    else if (col.type === "multiSelect") p = { name, label, type: "multi", options: col.config?.options ?? [], value: Array.isArray(v) ? v : [] };
    else p = { name, label, type: "text", value: textOf(col, v) };
    out.push(cleanProp(p));
  }
  return out.slice(0, PROPS_MAX);
}
/** Text as a property name (valid text lower-cased, else toPropName) not yet in `taken` (lower-case names; the result is added). */
function uniquePropName(text, index, taken) {
  const t = String(text ?? "").trim();
  const base = isPropName(t.toLowerCase()) ? t.toLowerCase() : toPropName(t, index);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, NAME_MAX - String(n).length - 1).replace(/_+$/, "") || "prop"}_${n}`;
  taken.add(name);
  return name;
}
/**
 * Values for a new row from template properties, matched to columns by name, then label (case-insensitive; a property's
 * label counts too), then a property written before column names were converted (its snake_case form). Title column included.
 */
export function valuesFromProps(columns, props) {
  const list = (props ?? []).filter((p) => p && typeof p.name === "string");
  const byName = new Map();
  for (const p of list) if (!byName.has(p.name.toLowerCase())) byName.set(p.name.toLowerCase(), p);
  for (const p of list) {
    const l = typeof p.label === "string" ? p.label.trim().toLowerCase() : "";
    if (l && !byName.has(l)) byName.set(l, p);
  }
  const legacy = new Map();
  for (const p of list) if (!isColumnName(p.name.trim()) && !legacy.has(toColumnName(p.name))) legacy.set(toColumnName(p.name), p);
  const out = {};
  for (const col of columns ?? []) {
    const name = String(col.name).toLowerCase();
    const label = typeof col.label === "string" ? col.label.trim().toLowerCase() : "";
    const p = byName.get(name) ?? (label ? byName.get(label) : undefined) ?? legacy.get(name);
    if (!p || col.type === "formula" || col.type === "rollup" || col.type === "relation" || col.type === "backlink") continue;
    if (col.type === "multiSelect") {
      out[col.id] = Array.isArray(p.value) ? p.value : typeof p.value === "string" && p.value ? [p.value] : [];
      continue;
    }
    out[col.id] = col.type === "select" || col.type === "text" || col.type === "number" || col.type === "checkbox" || col.type === "date" ? p.value : null;
    if (col.type === "text") out[col.id] = propText(p);
  }
  return out;
}

const yamlString = (s) => (/^[\w][\w .,/@()+-]*$/.test(s) && !/^(true|false|null|yes|no|~|-?\d[\d.e+-]*)$/i.test(s) && !/[:#]\s|\s$/.test(s) ? s : JSON.stringify(s));
const yamlKey = (s) => (/^[A-Za-z_][\w -]*$/.test(s) && !/\s$/.test(s) ? s : JSON.stringify(s));
/** YAML front-matter lines (without the --- fences) for a title and its properties. */
export function frontMatter(title, props, titleOf = null, { hidden = false } = {}) {
  const lines = [`title: ${JSON.stringify(String(title ?? ""))}`];
  if (hidden) lines.push("hidden: true"); // page hidden from the sidebar (round-trips through Markdown)
  for (const p of Array.isArray(props) ? props : []) {
    if (p.name.toLowerCase() === "title" || (hidden && p.name.toLowerCase() === "hidden")) continue;
    const v = p.value;
    let out;
    if (p.type === "multi") out = Array.isArray(v) && v.length ? `[${v.map((x) => JSON.stringify(x)).join(", ")}]` : "[]";
    else if (p.type === "checkbox") out = v ? "true" : "false";
    else if (p.type === "number") out = v == null ? "" : String(v);
    else if (v == null || v === "") out = "";
    else out = yamlString(propText(p, titleOf));
    lines.push(`${yamlKey(p.name)}:${out === "" ? "" : ` ${out}`}`);
  }
  return lines.join("\n");
}
/** Reads simple `key: value` front-matter lines back as properties (title skipped). Types are guessed. */
export function propsFromFrontMatter(text) {
  const out = [];
  const taken = new Set();
  for (const line of String(text ?? "").split("\n")) {
    // key: a quoted name, or plain text up to the first ":" (checked in linear time: the former lazy key pattern
    // backtracked quadratically on a long key-like line)
    const q = /^("(?:[^"\\]|\\.)*")\s*:\s*(.*)$/.exec(line);
    const at = q ? -1 : line.indexOf(":");
    const plain = q ? null : line.slice(0, at).trimEnd();
    const m = q ?? (at > 0 && /^[A-Za-z_][\w -]*$/.test(plain) ? [line, plain, line.slice(at + 1).trimStart()] : null);
    if (!m) continue;
    let name = m[1];
    if (name.startsWith('"')) {
      try {
        name = JSON.parse(name);
      } catch {
        continue;
      }
    }
    if (name.toLowerCase() === "title") continue;
    // a free-text key ("Due date") becomes a property name (due_date, unique in this file) with the key as its label
    const key = String(name).trim();
    name = uniquePropName(key, out.length, taken);
    const label = name === key ? null : key;
    let raw = m[2].trim();
    let p;
    const unq = (s) => {
      if (/^".*"$/.test(s)) {
        try {
          return JSON.parse(s);
        } catch {
          return s.slice(1, -1);
        }
      }
      return /^'.*'$/.test(s) ? s.slice(1, -1).replace(/''/g, "'") : s;
    };
    if (/^\[.*\]$/.test(raw)) {
      const items = raw.slice(1, -1).split(",").map((s) => unq(s.trim())).filter(Boolean);
      p = { name, type: "multi", options: items, value: items };
    } else if (/^(true|false)$/i.test(raw)) p = { name, type: "checkbox", value: /^true$/i.test(raw) };
    else if (/^-?\d+(\.\d+)?$/.test(raw)) p = { name, type: "number", value: Number(raw) };
    else {
      raw = unq(raw);
      if (isDate(raw)) p = { name, type: "date", value: raw };
      else if (/^https?:\/\//i.test(raw)) p = { name, type: "url", value: raw };
      else p = { name, type: "text", value: raw };
    }
    if (label) p.label = label;
    out.push(cleanProp(p));
    if (out.length >= PROPS_MAX) break;
  }
  return out;
}

/**
 * Ids of properties whose name clashes (ignoring case and spaces at the ends) with another of the same kind on the page:
 * two or more page properties, or two or more repo-wide / linked ones (`repoWide`). A page property named like a repo-wide
 * one is not a clash.
 */
export function duplicatePropIds(list) {
  const groups = new Map();
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || typeof p !== "object") continue;
    const key = `${p.repoWide ? "w" : "p"}:${String(p.name ?? "").trim().toLowerCase()}`;
    const g = groups.get(key);
    if (g) g.push(p.id);
    else groups.set(key, [p.id]);
  }
  const out = new Set();
  for (const ids of groups.values()) if (ids.length > 1) for (const id of ids) out.add(id);
  return out;
}
/** What a property shows: its label, else its name. */
export const propLabel = (p) => (p?.label || p?.name || "").trim();
