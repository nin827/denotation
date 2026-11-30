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
// Headers read (and, with config.bold, write) as **Header**:. config.render "formatted" (default) shows Terms as coloured chips, "plain" as text. Pure: no DOM (Node tests import it).
//
// BLOCK LINES: a line may be a block of named fields, like "Issue: <X> | <Customer> | <Y>": config.fields is a column-wide library of
// shared fields ({ id, name, item rule, required }) and a line lists the ones it uses (line.fields, in library order); items are
// then matched to fields by position, with line.extend allowing further open items after them (shown as "(Extend)").
// Such a line is stored as { line, fields: { <fieldId>: value }, extra: [...] }, so field renames and reordering never move data.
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
export const LIMITS = { lines: 20, fields: 40, header: 40, items: 200, text: 20000, choices: 100 };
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
const cleanItem = (raw) => {
  const item = isObj(raw) ? raw : {};
  const type = ITEM_TYPES.some((t) => t.id === item.type) ? item.type : "text";
  const clean = { type };
  if ((type === "number" || type === "int") && isNum(item.min)) clean.min = item.min;
  if ((type === "number" || type === "int") && isNum(item.max)) clean.max = item.max;
  if (type === "choice") clean.options = [...new Set((Array.isArray(item.options) ? item.options : []).filter((o) => typeof o === "string" && o.trim()).map((o) => o.trim()))].slice(0, LIMITS.choices);
  if (type === "term" && typeof item.category === "string" && item.category.trim()) clean.category = item.category.trim().slice(0, 40);
  return clean;
};
const uniqueId = (raw, seen, fallback) => {
  let id = typeof raw === "string" && ID.test(raw) ? raw : fallback;
  while (seen.has(id)) id += "x";
  seen.add(id);
  return id;
};
/** A clean config: every line has an id, header, header end, separator and item rule; unknown keys dropped. Shared fields in `fields`. */
export function cleanConfig(cfg) {
  const fields = [];
  const fseen = new Set();
  for (const f of Array.isArray(cfg?.fields) ? cfg.fields.slice(0, LIMITS.fields) : []) {
    if (!isObj(f)) continue;
    fields.push({
      id: uniqueId(f.id, fseen, `f${fields.length + 1}`),
      name: typeof f.name === "string" ? f.name.replace(/[\r\n]/g, " ").trim().slice(0, LIMITS.header) : "",
      item: cleanItem(f.item),
      required: f.required === true
    });
  }
  const lines = [];
  const seen = new Set();
  for (const l of Array.isArray(cfg?.lines) ? cfg.lines.slice(0, LIMITS.lines) : []) {
    if (!isObj(l)) continue;
    const header = typeof l.header === "string" ? l.header.replace(/[\r\n*]/g, " ").trim().slice(0, LIMITS.header) : "";
    const out = {
      id: uniqueId(l.id, seen, `l${lines.length + 1}`),
      header,
      hsep: typeof l.hsep === "string" && l.hsep.length >= 1 && l.hsep.length <= 3 && !/[\s\\{}*]/.test(l.hsep) ? l.hsep : ":",
      required: l.required === true,
      repeat: l.repeat === true,
      sep: typeof l.sep === "string" && l.sep.length >= 1 && l.sep.length <= 3 && !/[\s\\{}]/.test(l.sep) ? l.sep : "|",
      commaInItem: l.commaInItem !== false,
      item: cleanItem(l.item),
      unique: l.unique === true
    };
    // the fields this line uses (shared library ids, library order); `extend` allows further open items after them
    const want = new Set(Array.isArray(l.fields) ? l.fields : []);
    const used = fields.filter((f) => want.has(f.id)).map((f) => f.id);
    if (used.length) {
      out.fields = used;
      out.extend = l.extend === true;
    }
    if (Number.isInteger(l.minItems) && l.minItems > 0) out.minItems = Math.min(l.minItems, LIMITS.items);
    if (Number.isInteger(l.maxItems) && l.maxItems > 0) out.maxItems = Math.min(l.maxItems, LIMITS.items);
    lines.push(out);
  }
  return { lines, fields, extra: cfg?.extra === true, bold: cfg?.bold !== false, render: cfg?.render === "plain" ? "plain" : "formatted" };
}
/** Why a config cannot be used (empty header, duplicate headers, range or limits that cannot be met), or null. */
export function configProblem(cfg) {
  const c = cleanConfig(cfg);
  if (!c.lines.length && !c.extra) return "Set up at least one line";
  const fnames = new Set();
  for (const f of c.fields) {
    if (!f.name) return "Every field needs a name";
    if (fnames.has(f.name.toLowerCase())) return `The field "${f.name}" is used twice`;
    fnames.add(f.name.toLowerCase());
    if (f.item.type === "choice" && !f.item.options.length) return `Field "${f.name}": add the choices`;
    if (isNum(f.item.min) && isNum(f.item.max) && f.item.min > f.item.max) return `Field "${f.name}": the minimum is above the maximum`;
  }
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
    if (def.fields) {
      // a block line: items are matched to the line's fields by position, then open (Extend) items
      const fdefs = def.fields.map((id) => c.fields.find((f) => f.id === id));
      const pseudo = (f) => ({ item: f.item, sep: def.sep, commaInItem: def.commaInItem, header: def.header });
      fdefs.forEach((f, i) => {
        const seg = items[i] ?? "";
        if (seg === "") {
          if (f.required) issues.push({ line: n, message: `${def.header}: "${f.name}" is required` });
          return;
        }
        const bad = itemProblem(pseudo(f), seg, opts);
        if (bad) issues.push({ line: n, message: `${def.header}: ${f.name}: ${bad}` });
      });
      const extras = items.slice(fdefs.length);
      if (extras.length && !def.extend) issues.push({ line: n, message: `${def.header}: only ${fdefs.length} field${fdefs.length === 1 ? "" : "s"}; turn on (Extend) to add more items` });
      else {
        const seen = new Set();
        for (const it of extras) {
          const bad = itemProblem(def, it, opts);
          if (bad) issues.push({ line: n, message: `${def.header}: (Extend) ${bad}` });
          else if (def.unique) {
            const k = it.toLowerCase();
            if (seen.has(k)) issues.push({ line: n, message: `${def.header}: "${it}" appears twice` });
            seen.add(k);
          }
        }
      }
      lines.push({ line: n, header: def.header, def, items, block: { fields: fdefs } });
      return;
    }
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
const typedItem = (rule, it, opts) => {
  if (rule.item.type === "number" || rule.item.type === "int") return Number.isFinite(Number(it)) && it !== "" ? Number(it) : it;
  if (rule.item.type === "term") return termIdOf(it, rule, opts) ?? it;
  return it;
};
/** Text -> stored value ({ value, issues }): lines by id, numbers as numbers, Terms as ids (names looked up). Never throws. */
export function fromText(text, cfg, opts = {}) {
  const { lines, issues } = parseText(text, cfg, opts);
  const value = lines.map((l) => {
    if (!l.def) return { line: null, header: l.header, items: l.items };
    if (l.block) {
      const fields = {};
      l.block.fields.forEach((f, i) => {
        if (l.items[i]) fields[f.id] = typedItem({ item: f.item }, l.items[i], opts);
      });
      return { line: l.def.id, fields, extra: l.items.slice(l.block.fields.length).map((it) => typedItem(l.def, it, opts)) };
    }
    return { line: l.def.id, items: l.items.map((it) => typedItem(l.def, it, opts)) };
  });
  return { value, issues };
}

// ---------- value -> text ----------
const joiner = (sep) => (sep === "|" || sep === "/" ? ` ${sep} ` : `${sep} `);
const isEntry = (e) => isObj(e) && (Array.isArray(e.items) || isObj(e.fields)) && (e.line === null || typeof e.line === "string");
/**
 * An entry's items as text, in display order. A block line gives its fields in order (empty text for unset ones; trailing empty
 * fields are dropped unless extra items follow), then the extra items. `tokens`: Terms as tokens and separators escaped.
 */
function entryParts(e, def, c, { tokens, name }) {
  const sep = def?.sep ?? "|";
  // tokens "auto" (the editor): a Term by its name when that name finds exactly this Term, else as a token
  const termOut = (id, rule) => {
    if (tokens !== "auto") return tokens ? `{{term:${id}}}` : name(id);
    const t = provider.text(id);
    return t && !t.includes(sep) && !/[{}\\]/.test(t) && provider.find(t, rule.category) === id ? t : `{{term:${id}}}`;
  };
  const one = (rule, it) => (rule?.type === "term" && typeof it === "string"
    ? { text: termOut(it, rule), term: it }
    // an unknown line (no def) is read back as one raw item, never split, so its separators are not escaped
    : { text: tokens && def ? String(it ?? "").split(sep).join(`\\${sep}`) : String(it ?? ""), term: null });
  if (def?.fields) {
    const slots = def.fields.map((fid, i) => {
      const f = c.fields.find((x) => x.id === fid);
      const v = isObj(e.fields) ? e.fields[fid] : e.items?.[i];
      return v == null || v === "" ? { text: "", term: null } : one(f?.item, v);
    });
    const extras = (isObj(e.fields) ? e.extra ?? [] : (e.items ?? []).slice(def.fields.length)).map((it) => one(def.item, it));
    if (!extras.length) while (slots.length && slots[slots.length - 1].text === "") slots.pop();
    return [...slots, ...extras];
  }
  if (isObj(e.fields)) return [...Object.values(e.fields), ...(e.extra ?? [])].map((it) => one(null, it));
  return (e.items ?? []).map((it) => one(def?.item, it));
}
/** The text of a Term id: the caller's `termText`, else the Term provider; `fallback` when unknown (default "term"; null = the id itself). */
const termName = (termText, fallback = "term") => (id) => termText?.(id) ?? provider.text(id) ?? fallback ?? id;
const entryTexts = (e, def, c, o) => entryParts(e, def, c, o).map((p) => p.text);
const headerOf = (e, def) => (def ? def.header : typeof e.header === "string" ? e.header : "?");
/**
 * A stored value as text. `tokens`: Terms as {{term:id}} (round trips), "auto" (editing: by name when the name is unambiguous);
 * otherwise as their names.
 * `bold`: headers as **Header**:. A string (a value that never matched the lines) is returned as it is.
 */
export function textOf(value, cfg, { tokens = false, bold = null, termText = null } = {}) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return String(value);
  const c = cleanConfig(cfg);
  const b = bold ?? c.bold;
  const name = termName(termText);
  return value.filter(isEntry).map((e) => {
    const def = e.line ? c.lines.find((l) => l.id === e.line) : null;
    const header = headerOf(e, def);
    const items = entryTexts(e, def, c, { tokens, name });
    if (!header) return items.join(" ");
    return `${b ? `**${header}**` : header}${def?.hsep ?? ":"}${items.length ? ` ${items.join(joiner(def?.sep ?? "|"))}` : ""}`;
  }).join("\n");
}
/** Pieces of a one-line summary: [{ bold, text }] (headers bold), trimmed to `max` characters, lines joined by "; ". */
export function segments(value, cfg, { max = 44, termText = null } = {}) {
  if (value == null || value === "") return [];
  const out = [];
  let used = 0;
  const push = (bold, text, term = null) => {
    if (used >= max || !text) return;
    const t = used + text.length > max ? `${text.slice(0, Math.max(0, max - used - 1))}\u2026` : text;
    out.push(term ? { bold, text: t, term } : { bold, text: t });
    used += text.length;
  };
  if (!Array.isArray(value)) {
    push(false, String(value));
    return out;
  }
  const c = cleanConfig(cfg);
  const name = termName(termText);
  value.filter(isEntry).forEach((e, i) => {
    if (i) push(false, "; ");
    const def = e.line ? c.lines.find((l) => l.id === e.line) : null;
    const header = headerOf(e, def);
    const parts = entryParts(e, def, c, { tokens: false, name });
    if (header) push(c.bold, `${header}${def?.hsep ?? ":"}`);
    parts.forEach((it, k) => {
      if (k) push(false, joiner(def?.sep ?? "|"));
      else if (header) push(false, " ");
      push(false, it.text, it.term);
    });
  });
  return out;
}
/**
 * The value as blocks for a preview: [{ header, fields: [{ name, text, term }], items: [text], extra: [text] }]. A block line fills
 * `fields` (then `extra` for open items); any other line lists its texts under `items`.
 */
export function blockView(value, cfg, { termText = null } = {}) {
  if (!Array.isArray(value)) return [];
  const c = cleanConfig(cfg);
  const name = termName(termText);
  return value.filter(isEntry).map((e) => {
    const def = e.line ? c.lines.find((l) => l.id === e.line) : null;
    const texts = entryParts(e, def, c, { tokens: false, name });
    const header = headerOf(e, def);
    if (!def?.fields) return { header, fields: [], items: texts.map((t) => t.text), extra: [] };
    const n = def.fields.length;
    return {
      header,
      fields: def.fields.map((fid, i) => ({ name: c.fields.find((f) => f.id === fid)?.name ?? "?", text: texts[i]?.text ?? "", term: texts[i]?.term ?? null })),
      items: [],
      extra: texts.slice(n).map((t) => t.text)
    };
  });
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
/**
 * The raw JSON text of a stored value for export. With `ids` it is the stored form (line, field and term ids, for backups and
 * re-import); without, it reads naturally: header and field names, Term names. Strings (values that never matched the lines) are
 * exported as JSON strings. Empty values give "".
 */
export function rawOf(value, cfg, { ids = false, termText = null } = {}) {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return "";
  if (ids || !Array.isArray(value)) return JSON.stringify(value);
  const c = cleanConfig(cfg);
  const name = termName(termText, null);
  const val = (rule, it) => (rule?.type === "term" && typeof it === "string" ? name(it) : it);
  return JSON.stringify(value.filter(isEntry).map((e) => {
    const def = e.line ? c.lines.find((l) => l.id === e.line) : null;
    const line = def ? def.header : typeof e.header === "string" ? e.header : null;
    if (isObj(e.fields)) {
      const fields = {};
      for (const [fid, v] of Object.entries(e.fields)) {
        const f = c.fields.find((x) => x.id === fid);
        fields[f?.name ?? fid] = val(f?.item, v);
      }
      return { line, fields, extra: (e.extra ?? []).map((it) => val(def?.item, it)) };
    }
    return { line, items: e.items.map((it) => val(def?.item, it)) };
  }));
}

// ---------- renaming choices ----------
/** The "One of a list" item rules of a config: [{ key: "line:<id>" | "field:<id>", label, options }]. */
export function choiceSlots(cfg) {
  const c = cleanConfig(cfg);
  return [
    ...c.lines.filter((l) => l.item.type === "choice").map((l) => ({ key: `line:${l.id}`, label: l.header, options: l.item.options })),
    ...c.fields.filter((f) => f.item.type === "choice").map((f) => ({ key: `field:${f.id}`, label: f.name, options: f.item.options }))
  ];
}
/**
 * A stored value with choice renames applied: `edits` = { "line:<id>" | "field:<id>": { map: Map(old -> new) } } (see choiceSlots).
 * Items of a line follow its line edit (also a block line's extra items); block fields follow their field edit. Strings (text that
 * never matched the lines) and unknown lines are left as they are.
 */
export function remapStructuredChoices(value, edits) {
  if (!Array.isArray(value) || !edits) return value;
  const one = (edit, v) => (typeof v === "string" && edit?.map?.has(v) ? edit.map.get(v) : v);
  let changed = false;
  const out = value.map((e) => {
    if (!isObj(e) || typeof e.line !== "string") return e;
    const le = Object.hasOwn(edits, `line:${e.line}`) ? edits[`line:${e.line}`] : null;
    const next = { ...e };
    if (Array.isArray(e.items) && le) next.items = e.items.map((v) => one(le, v));
    if (Array.isArray(e.extra) && le) next.extra = e.extra.map((v) => one(le, v));
    if (isObj(e.fields)) {
      next.fields = Object.fromEntries(Object.entries(e.fields).map(([fid, v]) => [fid, one(Object.hasOwn(edits, `field:${fid}`) ? edits[`field:${fid}`] : null, v)]));
    }
    if (JSON.stringify(next) !== JSON.stringify(e)) changed = true;
    return next;
  });
  return changed ? out : value;
}
