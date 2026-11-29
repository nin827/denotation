// "Structured" columns: lines with a fixed header and separated items, like
//
//     **Thing**: Apple. | Bee. | Cow.
//     **Size**: 3 | 10
//
// STORED as data, shown as text. A value is an array of lines: [{ line: "<line id>", items: [...] }] (a line the set-up does
// not know, when other lines are allowed: { line: null, header, items: [text] }). Lines are found by their internal id and
// Terms by their term id, so renaming a header, a Term or a choice's neighbour never breaks a stored value; text is only the
// way it is shown, written and exported. Items are strings (text, choices), numbers (number, whole number) or term ids.
// The column's config (config.lines) sets up the lines: header, the character(s) after it (default ":"), required, may repeat,
// the item separator, whether items may contain commas, how many items, unique items and what an item must be.
// Headers read (and, with config.bold, write) as **Header**:. Pure: no DOM (Node tests import it).
//
// Text escapes: a backslash makes the next separator part of an item. Terms in text are `{{term:<id>}}` tokens (js/terms.js);
// a plain Term name is accepted too and turned into the id (CSV import, typing). Separators inside a token never split an item.
import { readToken } from "./blocks/inline.js";

export const ITEM_TYPES = [
  { id: "text", label: "Text" },
  { id: "number", label: "Number" },
  { id: "int", label: "Whole number" },
  { id: "choice", label: "One of a list" },
  { id: "term", label: "Term" }
];
export const SEPARATORS = [
  { id: "|", label: "Bar  |" },
  { id: ",", label: "Comma  ," },
  { id: ";", label: "Semicolon  ;" },
  { id: "/", label: "Slash  /" }
];
export const HEADER_ENDS = [":", "=", "-", ">", "→"];
export const LIMITS = { lines: 20, header: 40, items: 200, text: 20000, choices: 100 };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------- where Terms live (set by app.js) ----------
let provider = { text: () => null, find: () => null };
/** `text(termId)` -> the term's text or null; `find(text, category?)` -> a term id or null. Both look across the whole workspace. */
export function setTermProvider(p) {
  provider = { text: typeof p?.text === "function" ? p.text : () => null, find: typeof p?.find === "function" ? p.find : () => null };
}

// ---------- config ----------
/** A clean config: every line has an id, header, header end, separator and item rule; unknown keys dropped. */
export function cleanConfig(cfg) {
  const lines = [];
  const seen = new Set();
  for (const l of Array.isArray(cfg?.lines) ? cfg.lines.slice(0, LIMITS.lines) : []) {
    if (!isObj(l)) continue;
    const header = typeof l.header === "string" ? l.header.replace(/[\r\n*]/g, " ").trim().slice(0, LIMITS.header) : "";
    const item = isObj(l.item) ? l.item : {};
    const type = ITEM_TYPES.some((t) => t.id === item.type) ? item.type : "text";
    const clean = { type };
    if ((type === "number" || type === "int") && isNum(item.min)) clean.min = item.min;
    if ((type === "number" || type === "int") && isNum(item.max)) clean.max = item.max;
    if (type === "choice") clean.options = [...new Set((Array.isArray(item.options) ? item.options : []).filter((o) => typeof o === "string" && o.trim()).map((o) => o.trim()))].slice(0, LIMITS.choices);
    if (type === "term" && typeof item.category === "string" && item.category.trim()) clean.category = item.category.trim().slice(0, 40);
    let id = typeof l.id === "string" && ID.test(l.id) ? l.id : `l${lines.length + 1}`;
    while (seen.has(id)) id += "x";
    seen.add(id);
    const out = {
      id,
      header,
      hsep: typeof l.hsep === "string" && l.hsep.length >= 1 && l.hsep.length <= 3 && !/[\s\\{}*]/.test(l.hsep) ? l.hsep : ":",
      required: l.required === true,
      repeat: l.repeat === true,
      sep: typeof l.sep === "string" && l.sep.length >= 1 && l.sep.length <= 3 && !/[\s\\{}]/.test(l.sep) ? l.sep : "|",
      commaInItem: l.commaInItem !== false,
      item: clean,
      unique: l.unique === true
    };
    if (Number.isInteger(l.minItems) && l.minItems > 0) out.minItems = Math.min(l.minItems, LIMITS.items);
    if (Number.isInteger(l.maxItems) && l.maxItems > 0) out.maxItems = Math.min(l.maxItems, LIMITS.items);
    lines.push(out);
  }
  return { lines, extra: cfg?.extra === true, bold: cfg?.bold !== false };
}
/** Why a config cannot be used (empty header, duplicate headers, range or limits that cannot be met), or null. */
export function configProblem(cfg) {
  const c = cleanConfig(cfg);
  if (!c.lines.length && !c.extra) return "Set up at least one line";
  const names = new Set();
  for (const l of c.lines) {
    if (!l.header) return "Every line needs a header";
    const k = l.header.toLowerCase();
    if (names.has(k)) return `The header "${l.header}" is used twice`;
    names.add(k);
    if (l.item.type === "choice" && !l.item.options.length) return `Line "${l.header}": add the choices`;
    if (isNum(l.item.min) && isNum(l.item.max) && l.item.min > l.item.max) return `Line "${l.header}": the minimum is above the maximum`;
    if (l.minItems && l.maxItems && l.minItems > l.maxItems) return `Line "${l.header}": the fewest items is above the most`;
  }
  return null;
}

// ---------- text: splitting ----------
/** Split one line's text after the header into items: separators inside `{{...}}` tokens or after a backslash do not split. */
export function splitItems(rest, sep = "|") {
  const items = [];
  let cur = "";
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (ch === "\\" && i + 1 < rest.length) {
      cur += rest.startsWith(sep, i + 1) ? sep : ch + rest[i + 1];
      i += rest.startsWith(sep, i + 1) ? 1 + sep.length : 2;
    } else if (ch === "{" && rest[i + 1] === "{") {
      const t = readToken(rest, i);
      if (t) {
        cur += rest.slice(i, t.end);
        i = t.end;
      } else {
        cur += ch;
        i++;
      }
    } else if (rest.startsWith(sep, i)) {
      items.push(cur.trim());
      cur = "";
      i += sep.length;
    } else {
      cur += ch;
      i++;
    }
  }
  items.push(cur.trim());
  return items;
}
const termToken = (s) => {
  const t = /^\{\{term:([A-Za-z0-9_-]{1,64})\}\}$/.exec(s);
  return t ? t[1] : null;
};
/** The term id an item text means: a `{{term:id}}` token, else a Term's name (looked up). Null when it is neither. */
function termIdOf(item, def, opts) {
  const tok = termToken(item);
  if (tok) return tok;
  return (opts.find ?? provider.find)(item, def.item.category) ?? null;
}
/** Does one item (text) meet the line's item rule? An error text or null. `opts.terms` ([{ id, category }]) checks term ids. */
function itemProblem(l, item, opts) {
  const r = l.item;
  if (!item) return "empty item";
  if (r.type === "number" || r.type === "int") {
    const n = Number(item);
    if (!/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(item) || !Number.isFinite(n)) return `"${item}" is not a number`;
    if (r.type === "int" && !Number.isInteger(n)) return `"${item}" is not a whole number`;
    if (isNum(r.min) && n < r.min) return `${item} is below ${r.min}`;
    if (isNum(r.max) && n > r.max) return `${item} is above ${r.max}`;
  } else if (r.type === "choice") {
    if (!r.options.includes(item)) return `"${item}" is not one of: ${r.options.join(", ")}`;
  } else if (r.type === "term") {
    const id = termIdOf(item, l, opts);
    if (!id) return `"${item}" is not a Term`;
    if (opts.terms) {
      const t = opts.terms.find((x) => x.id === id);
      if (!t) return "that Term does not exist";
      if (r.category && String(t.category ?? "").toLowerCase() !== r.category.toLowerCase()) return `that Term is not in the category "${r.category}"`;
    }
  }
  if (l.sep !== "," && !l.commaInItem && r.type !== "term" && item.includes(",")) return `"${item}" contains a comma`;
  return null;
}

// ---------- text: reading ----------
/**
 * Read `text` against `cfg`. Returns { lines: [{ line, header, def, items }], issues: [{ line, message }] } (line numbers are 1-based;
 * line 0 = the value as a whole). Never throws; text that breaks the rules still parses, so it can be shown and fixed.
 * Headers may be written **Header**: and end with the line's header end (":" unless set otherwise).
 */
export function parseText(text, cfg, opts = {}) {
  const c = cleanConfig(cfg);
  const src = String(text ?? "");
  const issues = [];
  const lines = [];
  const defs = [...c.lines].sort((a, b) => b.header.length - a.header.length).map((d) => ({ d, re: new RegExp(`^\\s*(?:\\*\\*)?${escRe(d.header)}(?:\\*\\*)?\\s*${escRe(d.hsep)}(?:\\*\\*)?(.*)$`, "i") }));
  const counts = new Map();
  src.split(/\r?\n/).forEach((ln, idx) => {
    if (!ln.trim()) return;
    const n = idx + 1;
    let hit = null;
    for (const x of defs) {
      const m = x.re.exec(ln);
      if (m) {
        hit = { def: x.d, rest: m[1] };
        break;
      }
    }
    if (!hit) {
      const g = /^\s*(?:\*\*)?([^:*]{1,60}?)(?:\*\*)?\s*:(?:\*\*)?(.*)$/.exec(ln);
      if (!g) {
        issues.push({ line: n, message: `start the line with a header and "${c.lines[0]?.hsep ?? ":"}", like "Header${c.lines[0]?.hsep ?? ":"} item"` });
        lines.push({ line: n, header: "", def: null, items: [ln.trim()] });
      } else {
        if (!c.extra) issues.push({ line: n, message: `"${g[1].trim()}" is not a header of this column (${c.lines.map((l) => l.header).join(", ") || "none set up"})` });
        lines.push({ line: n, header: g[1].trim(), def: null, items: [g[2].trim()] });
      }
      return;
    }
    const def = hit.def;
    counts.set(def.id, (counts.get(def.id) ?? 0) + 1);
    if (counts.get(def.id) > 1 && !def.repeat) issues.push({ line: n, message: `"${def.header}" can only appear once` });
    const rest = hit.rest.trim();
    const items = rest === "" ? [] : splitItems(rest, def.sep);
    lines.push({ line: n, header: def.header, def, items });
    const seen = new Set();
    for (const it of items) {
      const bad = itemProblem(def, it, opts);
      if (bad) issues.push({ line: n, message: `${def.header}: ${bad}` });
      else if (def.unique) {
        const k = it.toLowerCase();
        if (seen.has(k)) issues.push({ line: n, message: `${def.header}: "${it}" appears twice` });
        seen.add(k);
      }
    }
    if (def.minItems && items.length < def.minItems) issues.push({ line: n, message: `${def.header}: needs at least ${def.minItems} item${def.minItems === 1 ? "" : "s"}` });
    if (def.maxItems && items.length > def.maxItems) issues.push({ line: n, message: `${def.header}: at most ${def.maxItems} item${def.maxItems === 1 ? "" : "s"}` });
  });
  if (src.trim()) for (const l of c.lines) if (l.required && !counts.get(l.id)) issues.push({ line: 0, message: `the line "${l.header}:" is required` });
  return { lines, issues };
}
/** Text -> stored value ({ value, issues }): lines by id, numbers as numbers, Terms as ids (names looked up). Never throws. */
export function fromText(text, cfg, opts = {}) {
  const { lines, issues } = parseText(text, cfg, opts);
  const value = lines.map((l) => {
    if (!l.def) return { line: null, header: l.header, items: l.items };
    const t = l.def.item.type;
    return {
      line: l.def.id,
      items: l.items.map((it) => (t === "number" || t === "int" ? (Number.isFinite(Number(it)) && it !== "" ? Number(it) : it) : t === "term" ? termIdOf(it, l.def, opts) ?? it : it))
    };
  });
  return { value, issues };
}

// ---------- value -> text ----------
const joiner = (sep) => (sep === "|" || sep === "/" ? ` ${sep} ` : `${sep} `);
const isEntry = (e) => isObj(e) && Array.isArray(e.items) && (e.line === null || typeof e.line === "string");
/**
 * A stored value as text. `tokens`: Terms as {{term:id}} (for editing and round trips); otherwise as their names.
 * `bold`: headers as **Header**:. A string (a value that never matched the lines) is returned as it is.
 */
export function textOf(value, cfg, { tokens = false, bold = null, termText = null } = {}) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return String(value);
  const c = cleanConfig(cfg);
  const b = bold ?? c.bold;
  const name = (id) => termText?.(id) ?? provider.text(id) ?? "term";
  return value.filter(isEntry).map((e) => {
    const def = e.line ? c.lines.find((l) => l.id === e.line) : null;
    const header = def ? def.header : typeof e.header === "string" ? e.header : "?";
    const sep = def?.sep ?? "|";
    const items = e.items.map((it) => {
      if (def?.item.type === "term" && typeof it === "string") return tokens ? `{{term:${it}}}` : name(it);
      const s = String(it ?? "");
      return tokens && sep !== "" ? s.split(sep).join(`\\${sep}`) : s;
    });
    if (!header) return items.join(" ");
    const hs = def?.hsep ?? ":";
    return `${b ? `**${header}**` : header}${hs}${items.length ? ` ${items.join(joiner(sep))}` : ""}`;
  }).join("\n");
}
/** Pieces of a one-line summary: [{ bold, text }] (headers bold), trimmed to `max` characters, lines joined by "; ". */
export function segments(value, cfg, { max = 44, termText = null } = {}) {
  if (value == null || value === "") return [];
  const out = [];
  let used = 0;
  const push = (bold, text) => {
    if (used >= max || !text) return;
    const t = used + text.length > max ? `${text.slice(0, Math.max(0, max - used - 1))}…` : text;
    out.push({ bold, text: t });
    used += text.length;
  };
  if (!Array.isArray(value)) {
    push(false, String(value));
    return out;
  }
  const c = cleanConfig(cfg);
  const name = (id) => termText?.(id) ?? provider.text(id) ?? "term";
  value.filter(isEntry).forEach((e, i) => {
    if (i) push(false, "; ");
    const def = e.line ? c.lines.find((l) => l.id === e.line) : null;
    const header = def ? def.header : typeof e.header === "string" ? e.header : "?";
    const sep = def?.sep ?? "|";
    const items = e.items.map((it) => (def?.item.type === "term" && typeof it === "string" ? name(it) : String(it ?? ""))).join(joiner(sep));
    if (header) {
      push(c.bold, `${header}${def?.hsep ?? ":"}`);
      push(false, items ? ` ${items}` : "");
    } else push(false, items);
  });
  return out;
}
/** One-line plain summary for a cell or tooltip. */
export const summaryStructured = (value, cfg, max = 44, termText = null) => segments(value, cfg, { max, termText }).map((s) => s.text).join("");

// ---------- checking a value ----------
/**
 * Is the value acceptable? { ok: true, value } (the stored form) or { ok: false, error }. Empty is always fine. A string is read as
 * text (legacy values, CSV, typing); an array is checked through its text form, so there is one set of rules.
 */
export function validateStructured(value, cfg, opts = {}) {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return { ok: true, value: [] };
  let text;
  if (typeof value === "string") text = value;
  else if (Array.isArray(value)) {
    if (!value.every(isEntry)) return { ok: false, error: "Not a list of lines" };
    text = textOf(value, cfg, { tokens: true, bold: false });
  } else return { ok: false, error: "Expected text or lines" };
  if (text.length > LIMITS.text) return { ok: false, error: `Too long (at most ${LIMITS.text} characters)` };
  const r = fromText(text, cfg, opts);
  if (r.issues.length) {
    const i = r.issues[0];
    return { ok: false, error: i.line ? `Line ${i.line}: ${i.message}` : i.message[0].toUpperCase() + i.message.slice(1) };
  }
  return { ok: true, value: r.value };
}
/** A starting text for the editor: one empty line per required header. */
export function skeleton(cfg) {
  const c = cleanConfig(cfg);
  return c.lines.filter((l) => l.required).map((l) => `${c.bold ? `**${l.header}**` : l.header}${l.hsep} `).join("\n");
}
/** Add a line for `lineId` to the end of `text`. */
export function addLine(text, cfg, lineId) {
  const c = cleanConfig(cfg);
  const l = c.lines.find((x) => x.id === lineId);
  if (!l) return String(text ?? "");
  const t = String(text ?? "").replace(/\s+$/, "");
  return `${t}${t ? "\n" : ""}${c.bold ? `**${l.header}**` : l.header}${l.hsep} `;
}
/** The items (as text) of the line with header `header`, all its lines merged. */
export function itemsOf(value, cfg, header) {
  const c = cleanConfig(cfg);
  const def = c.lines.find((l) => l.header.toLowerCase() === String(header).toLowerCase());
  if (!def || !Array.isArray(value)) return [];
  return value.filter((e) => isEntry(e) && e.line === def.id).flatMap((e) => e.items);
}

/**
 * The raw JSON text of a stored value for export. With `ids` it is the stored form (line ids and term ids, for backups and
 * re-import); without, it reads naturally: header names for lines, Term names for Terms. Strings (values that never matched
 * the lines) are exported as JSON strings. Empty values give "".
 */
export function rawOf(value, cfg, { ids = false, termText = null } = {}) {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return "";
  if (ids || !Array.isArray(value)) return JSON.stringify(value);
  const c = cleanConfig(cfg);
  const name = (id) => termText?.(id) ?? provider.text(id) ?? id;
  return JSON.stringify(value.filter(isEntry).map((e) => {
    const def = e.line ? c.lines.find((l) => l.id === e.line) : null;
    return { line: def ? def.header : typeof e.header === "string" ? e.header : null, items: e.items.map((it) => (def?.item.type === "term" && typeof it === "string" ? name(it) : it)) };
  }));
}
