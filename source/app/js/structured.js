// "Structured" columns: a string made of lines, each with a fixed header and separated items:
//
//     Thing: Apple. | Bee. | Cow.
//     Size: 3 | 10
//
// The column's config sets up the lines (config.lines): the header, whether the line is required or may repeat, the
// separator, whether items may contain commas, how many items, whether they must be unique, and what an item must be
// (text, number, whole number with a range, one of a list, or a Term). The stored value is the plain text, so it exports,
// searches and syncs like any string. Pure: no DOM (Node tests import it).
//
// Escapes: a backslash makes the next character part of an item (`a\| b | c` is two items when the separator is |).
// Terms are `{{term:<id>}}` tokens (js/terms.js, blocks/inline.js); separators inside a token never split an item.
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
export const LIMITS = { lines: 20, header: 40, items: 200, text: 20000, choices: 100 };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** A clean config: every line has an id, a header, a separator and an item rule; unknown keys dropped. */
export function cleanConfig(cfg) {
  const lines = [];
  const seen = new Set();
  for (const l of Array.isArray(cfg?.lines) ? cfg.lines.slice(0, LIMITS.lines) : []) {
    if (!isObj(l)) continue;
    const header = typeof l.header === "string" ? l.header.replace(/[\r\n:]/g, " ").trim().slice(0, LIMITS.header) : "";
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
  return { lines, extra: cfg?.extra === true };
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

/** Split one line's text after the header into items: separators inside `{{...}}` tokens or after a backslash do not split. */
export function splitItems(rest, sep = "|") {
  const items = [];
  let cur = "";
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (ch === "\\" && i + 1 < rest.length) {
      cur += rest[i + 1] === sep ? rest[i + 1] : ch + rest[i + 1];
      i += 2;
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
/** Does one item meet the line's item rule? Returns an error text or null. `opts.terms` ([{ id, category }]) checks term ids. */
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
    const id = termToken(item);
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
/**
 * Read `text` against `cfg`. Returns { lines: [{ line, header, def, items }], issues: [{ line, message }] } (line numbers are 1-based;
 * line 0 = the value as a whole). Never throws; text that breaks the rules still parses, so it can be shown and fixed.
 */
export function parseStructured(text, cfg, opts = {}) {
  const c = cleanConfig(cfg);
  const src = String(text ?? "");
  const issues = [];
  const lines = [];
  const raw = src.split(/\r?\n/);
  const counts = new Map();
  raw.forEach((ln, idx) => {
    if (!ln.trim()) return;
    const n = idx + 1;
    const m = /^\s*([^:]{1,60}?)\s*:(.*)$/.exec(ln);
    if (!m) {
      issues.push({ line: n, message: "start the line with a header and a colon, like \"Header: item\"" });
      lines.push({ line: n, header: "", def: null, items: [ln.trim()] });
      return;
    }
    const def = c.lines.find((l) => l.header.toLowerCase() === m[1].toLowerCase()) ?? null;
    if (!def) {
      if (!c.extra) issues.push({ line: n, message: `"${m[1]}" is not a header of this column (${c.lines.map((l) => l.header).join(", ") || "none set up"})` });
      lines.push({ line: n, header: m[1], def: null, items: [m[2].trim()] });
      return;
    }
    counts.set(def.id, (counts.get(def.id) ?? 0) + 1);
    if (counts.get(def.id) > 1 && !def.repeat) issues.push({ line: n, message: `"${def.header}" can only appear once` });
    const rest = m[2].trim();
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
/** Is the value acceptable? { ok: true, value } or { ok: false, error }. An empty value is always fine (nothing entered). */
export function validateStructured(value, cfg, opts = {}) {
  if (value == null || value === "") return { ok: true, value: "" };
  if (typeof value !== "string") return { ok: false, error: "Expected text" };
  if (value.length > LIMITS.text) return { ok: false, error: `Too long (at most ${LIMITS.text} characters)` };
  const { issues } = parseStructured(value, cfg, opts);
  if (issues.length) {
    const i = issues[0];
    return { ok: false, error: i.line ? `Line ${i.line}: ${i.message}` : i.message[0].toUpperCase() + i.message.slice(1) };
  }
  return { ok: true, value: normalizeStructured(value, cfg) };
}
const joiner = (sep) => (sep === "|" || sep === "/" ? ` ${sep} ` : `${sep} `);
/** Tidy spacing: `Header: a | b`, canonical header spelling, blank lines dropped. Anything it cannot read stays as it was. */
export function normalizeStructured(text, cfg) {
  const { lines } = parseStructured(text, cfg);
  const src = String(text ?? "").split(/\r?\n/).filter((l) => l.trim());
  return lines.map((l, i) => (l.def ? `${l.header}:${l.items.length ? ` ${l.items.join(joiner(l.def.sep))}` : ""}` : src[i]?.trim() ?? "")).join("\n");
}
/** A starting value: one empty line per required header (empty text when nothing is required). */
export function skeleton(cfg) {
  return cleanConfig(cfg).lines.filter((l) => l.required).map((l) => `${l.header}: `).join("\n");
}
/** Add a header line (with its separator-ready spacing) to the end of `text`. */
export function addLine(text, header) {
  const t = String(text ?? "").replace(/\s+$/, "");
  return `${t}${t ? "\n" : ""}${header}: `;
}
/** One-line summary for a table cell: "Thing: Apple | Bee | Cow; Size: 3". Term tokens read through `termText(id)` (else "term"). */
export function summaryStructured(text, cfg, max = 44, termText = null) {
  const show = (s) => String(s).replace(/\{\{term:([A-Za-z0-9_-]{1,64})\}\}/g, (_, id) => termText?.(id) ?? "term");
  const out = show(parseStructured(text, cfg).lines.map((l) => (l.def ? `${l.header}: ${l.items.join(joiner(l.def.sep))}` : l.header ? `${l.header}: ${l.items.join(" ")}` : l.items.join(" "))).join("; "));
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}
/** The text of a value with term tokens replaced by their names (`termText(id)`, else "term"): for search, CSV and Markdown. */
export const plainStructured = (text, termText = null) => String(text ?? "").replace(/\{\{term:([A-Za-z0-9_-]{1,64})\}\}/g, (_, id) => termText?.(id) ?? "term");
/** The items of line `header` in `text`, joined lines merged: [] when absent. */
export function itemsOf(text, cfg, header) {
  return parseStructured(text, cfg).lines.filter((l) => l.header.toLowerCase() === String(header).toLowerCase()).flatMap((l) => l.items);
}
