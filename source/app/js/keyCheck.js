// Key columns: a text or number column marked `key: true` should hold a distinct, non-blank value in every row.
// Pure (no DOM): the table and sheet views mark the rows this returns. Text is compared trimmed and ignoring case, unless
// the column has `keyCase: "sensitive"`; numbers numerically. The key column IS the database primary key (dbNames.js
// syncKey keeps `col.key` and `db.primaryKey` together): with a composite primary key every part that can be a key column
// is marked, and the check applies to the combination (pass the database as the third argument).

/** True for a column that can be a key column (text or number). */
export const canBeKey = (col) => !!col && (col.type === "text" || col.type === "number");
/** True for a column that is currently a key column. */
export const isKeyColumn = (col) => canBeKey(col) && col.key === true;
/** True when a key column compares text with case ("Apple" and "apple" differ); the default ignores case. */
export const keyCaseSensitive = (col) => col?.keyCase === "sensitive";

/** The comparable form of a cell value, or null when it is blank (empty text, no number). */
function keyOf(col, v) {
  if (v === null || v === undefined) return null;
  if (col.type === "number") {
    if (typeof v === "string" && !v.trim()) return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? `n${n === 0 ? 0 : n}` : null;
  }
  if (col.type !== "text") {
    // a part of a composite key that is not text or number (a date, a choice ...): compared as stored
    const s = typeof v === "string" ? v.trim() : Array.isArray(v) && !v.length ? "" : JSON.stringify(v);
    return s ? `j${s}` : null;
  }
  const s = String(v).trim();
  if (!s) return null;
  return `t${keyCaseSensitive(col) ? s : s.toLowerCase()}`;
}

/** The columns of a composite primary key of `db` that `col` belongs to, or null (single or no primary key). */
function compositeOf(db, col) {
  const raw = db?.primaryKey;
  if (!Array.isArray(raw) || raw.length < 2 || !raw.includes(col.id)) return null;
  const cols = Array.isArray(db.columns) ? db.columns : [];
  const parts = raw.map((id) => cols.find((c) => c?.id === id)).filter((c) => c && c.type !== "relation" && c.type !== "backlink");
  return parts.length > 1 ? parts : null;
}

/**
 * The problems of a key column: Map(rowId -> "blank" | "duplicate") for every row whose value is blank or equals
 * another row's value. Rows with no problem are absent. Give it ALL rows of the database, not a filtered view.
 * With `db` and a composite primary key that holds `col`, the whole key is checked: a row is "blank" when any part is
 * blank, "duplicate" when all parts equal another row's.
 */
export function keyProblems(rows, col, db = null) {
  const out = new Map();
  if (!isKeyColumn(col) || !Array.isArray(rows)) return out;
  const parts = compositeOf(db, col) ?? [col];
  const seen = new Map(); // key -> first row id
  for (const row of rows) {
    const ks = parts.map((c) => keyOf(c, row?.values?.[c.id]));
    if (ks.some((k) => k === null)) {
      out.set(row.id, "blank");
      continue;
    }
    const k = ks.join("\u0000");
    if (seen.has(k)) {
      out.set(row.id, "duplicate");
      out.set(seen.get(k), "duplicate");
    } else seen.set(k, row.id);
  }
  return out;
}

/** The label shown (title and screen reader text) for a problem. */
export const keyProblemLabel = (p) => (p === "blank" ? "Blank key" : p === "duplicate" ? "Duplicate key" : "");
