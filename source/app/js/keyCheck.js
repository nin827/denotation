// Key columns: a text or number column marked `key: true` should hold a distinct, non-blank value in every row.
// Pure (no DOM): the table and sheet views mark the rows this returns. Text is compared trimmed and case-sensitive;
// numbers numerically. Separate from the database-level primary key (dbNames.js) that formulas use.

/** True for a column that can be a key column (text or number). */
export const canBeKey = (col) => !!col && (col.type === "text" || col.type === "number");
/** True for a column that is currently a key column. */
export const isKeyColumn = (col) => canBeKey(col) && col.key === true;

/** The comparable form of a cell value, or null when it is blank (empty text, no number). */
function keyOf(col, v) {
  if (v === null || v === undefined) return null;
  if (col.type === "number") {
    if (typeof v === "string" && !v.trim()) return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? `n${n === 0 ? 0 : n}` : null;
  }
  const s = String(v).trim();
  return s ? `t${s}` : null;
}

/**
 * The problems of a key column: Map(rowId -> "blank" | "duplicate") for every row whose value is blank or equals
 * another row's value. Rows with no problem are absent. Give it ALL rows of the database, not a filtered view.
 */
export function keyProblems(rows, col) {
  const out = new Map();
  if (!isKeyColumn(col) || !Array.isArray(rows)) return out;
  const seen = new Map(); // key -> first row id
  for (const row of rows) {
    const k = keyOf(col, row?.values?.[col.id]);
    if (k === null) {
      out.set(row.id, "blank");
      continue;
    }
    if (seen.has(k)) {
      out.set(row.id, "duplicate");
      out.set(seen.get(k), "duplicate");
    } else seen.set(k, row.id);
  }
  return out;
}

/** The label shown (title and screen reader text) for a problem. */
export const keyProblemLabel = (p) => (p === "blank" ? "Blank key" : p === "duplicate" ? "Duplicate key" : "");
