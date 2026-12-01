import { rawOf } from "./structured.js";
import { fromText, toText } from "./dbviews.js";
import { isComputed } from "./schema.js";
import { colLabel } from "./columnNames.js";
import { jsonView } from "./typeLibrary.js";

const DELIMS = [",", ";", "	", "|"];
function parseDelimited(text, delim) {
  // CR / CRLF end a row only outside quotes; inside a quoted cell every character, \r included, is kept as it is
  const s = String(text).replace(/^﻿/, "");
  const rows = [[]];
  let cell = "";
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "" && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
    } else if (ch === delim) {
      rows[rows.length - 1].push(cell);
      cell = "";
      wasQuoted = false;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      rows[rows.length - 1].push(cell);
      cell = "";
      wasQuoted = false;
      rows.push([]);
    } else cell += ch;
  }
  if (cell !== "" || wasQuoted || rows[rows.length - 1].length) rows[rows.length - 1].push(cell);
  if (!rows[rows.length - 1].length) rows.pop();
  return rows;
}
function sniffDelimiter(text) {
  let best = ",";
  let bestScore = -1;
  for (const d of DELIMS) {
    const grid = parseDelimited(String(text).slice(0, 2e4), d).slice(0, 30);
    const width2 = grid[0]?.length ?? 0;
    if (width2 < 2) continue;
    const consistent = grid.filter((r) => r.length === width2).length / grid.length;
    const score = consistent * 1e3 + width2;
    if (consistent >= 0.8 && score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}
export const parseCsv = (text, delim) => parseDelimited(text, delim ?? sniffDelimiter(text));
export function toCsv(grid, delim = ",") {
  const esc = (c) => {
    const t = c == null ? "" : String(c);
    return t.includes(delim) || /["\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return grid.map((r) => r.length === 1 && (r[0] == null || r[0] === "") ? '""' : r.map(esc).join(delim)).join("\r\n");
}
const NUM = /^-?(0|[1-9]\d*)(\.\d+)?(e[+-]?\d+)?$/i;
const BOOL = /^(true|false|yes|no)$/i;
const isDate = (t) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
function guessType(values) {
  const v = values.map((x) => String(x ?? "").trim()).filter((x) => x !== "");
  if (!v.length) return "text";
  if (v.every((x) => NUM.test(x) && Number.isFinite(Number(x)))) return "number";
  if (v.every((x) => BOOL.test(x))) return "checkbox";
  if (v.every(isDate)) return "date";
  return "text";
}
const cleanNames = (headers) => {
  const seen = new Set();
  const next = new Map(); // lower-case base -> the next suffix to try (so many equal headers stay linear)
  return headers.map((h, i) => {
    const base = String(h ?? "").trim() || `Column ${i + 1}`;
    let name = base;
    let n = next.get(base.toLowerCase()) ?? 2;
    while (seen.has(name.toLowerCase())) name = `${base} ${n++}`;
    next.set(base.toLowerCase(), n);
    seen.add(name.toLowerCase());
    return name;
  });
};
const width = (grid) => grid.reduce((m, r) => Math.max(m, r.length), 0);
const fit = (r, w) => Array.from({ length: w }, (_, i) => r[i] ?? "");
const blank = (r) => r.every((c) => String(c).trim() === "");
/** Most columns a CSV import makes (a database record holds every column; thousands would pass the ~250 KB record limit). */
export const CSV_MAX_COLUMNS = 1000;
export function tableFromCsv(grid) {
  const lines = grid.filter((r) => !blank(r));
  if (!lines.length) return { columns: [], rows: [] };
  const w = Math.max(1, width(lines));
  if (w > CSV_MAX_COLUMNS) throw new Error(`Too many columns (${w}). The limit is ${CSV_MAX_COLUMNS}.`);
  const names = cleanNames(fit(lines[0], w));
  const body = lines.slice(1).map((r) => fit(r, w));
  const columns = names.map((name, i) => ({ name, type: guessType(body.map((r) => r[i])) }));
  const rows = body.map((r) => r.map((t, i) => fromText(columns[i], t)));
  return { columns, rows };
}
/**
 * `opts.types`: the repository's type library, so Custom (JSON) columns read and write names, never internal ids (ticket 025);
 * without it the provider set by `setTypesProvider` is used.
 */
export function rowsFromCsv(grid, columns, opts = {}) {
  const lines = grid.filter((r) => !blank(r));
  if (!lines.length) return { rows: [], matched: 0 };
  const heads = lines[0].map((x) => String(x).trim().toLowerCase());
  // a header matches a column's name first (names are unique), else its label (ignoring case)
  const byName = columns.map((c) => heads.indexOf(String(c.name).trim().toLowerCase()));
  const used = new Set(byName.filter((i) => i >= 0));
  const map = columns.map((c, k) => {
    if (byName[k] >= 0) return byName[k];
    const label = typeof c.label === "string" ? c.label.trim().toLowerCase() : "";
    const at = label ? heads.findIndex((x, i) => x === label && !used.has(i)) : -1;
    if (at >= 0) used.add(at);
    return at;
  });
  const matched = map.filter((i) => i >= 0).length;
  const positional = matched === 0;
  const body = positional ? lines : lines.slice(1);
  const rows = body.map((r) => {
    const values = {};
    columns.forEach((c, i) => {
      const at = positional ? i : map[i];
      // computed columns (formula, rollup) are never imported; relation cells match the target's row titles (loadRelated first)
      if (at < 0 || at >= r.length || isComputed(c)) return;
      const v = fromText(c, r[at], { types: opts.types }); // JSON cells: names in the file, ids stored
      if (v !== void 0) values[c.id] = v;
    });
    return values;
  });
  return { rows, matched: positional ? Math.min(columns.length, width(lines)) : matched };
}
/**
 * A cell as written to an exported CSV: text that a spreadsheet would run as a formula (starts with = + - @, tab or
 * CR) gets a leading ' so it opens as text (CSV formula injection). Plain numbers such as -5 are left alone.
 * Export only: import keeps cells as they are.
 */
export const csvSafeCell = (v) => {
  const t = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(t) && !NUM.test(t) ? `'${t}` : t;
};
/**
 * `opts.structuredRaw`: Structured columns as raw JSON (the stored form) instead of their text; `opts.structuredIds` keeps the
 * internal line and Term ids in it (default: names). JSON columns always export names (`opts.types`: the type library).
 */
export function databaseToCsv(columns, rows, delim = ",", opts = {}) {
  const views = new Map(columns.filter((c) => c.type === "json").map((c) => [c, jsonView(c, opts.types)]));
  const named = (c, v) => (v != null && views.has(c) ? views.get(c).toNames(v) : v);
  const cell = (c, v) => (opts.structuredRaw && c.type === "structured" ? rawOf(v, c.config, { ids: !!opts.structuredIds }) : toText(c, named(c, v)));
  return toCsv([columns.map((c) => csvSafeCell(colLabel(c))), ...rows.map((r) => columns.map((c) => csvSafeCell(cell(c, r.values?.[c.id]))))], delim);
}
