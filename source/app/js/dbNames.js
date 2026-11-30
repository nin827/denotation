// Database names and primary keys for formula references (ticket 033). Pure and import-light (Node imports it through the
// MCP server).
//
// A database (a page with type "database", not a linked view with `sourceId`) keeps `title` as its LABEL: free text shown
// everywhere. Its NAME is an identifier, like a repository name (repoNames.js) or a column name: ASCII letters, digits and
// "_", not starting with a digit, at most 64 characters, unique among databases ignoring case. Formulas write
// #column.<name>.<col> and #row.<name>.<row>; `[Title]` in brackets also finds a database by its label.
//
// Older databases have no name. migrateDbNames() gives every database without a valid, unique name one derived from its
// title (snake_case, deduped with _2, _3 ...), deterministically (oldest first), so every device and the MCP server
// produce the same names; valid names are kept.
//
// PRIMARY KEY: `db.primaryKey` is a column id (older data) or an array of column ids (composite key). Without a valid
// key the first text column is the key. A row is found by id, or by its key written as the key's values: one value for
// a single key, `[a|b]` (parts separated by "|") for a composite key; "\|" is a literal "|" and "\\" a backslash.
import { NAME_MAX, NAME_RE, uniqueName } from "./columnNames.js";

export { NAME_MAX };
export const DB_NAME_RULE = "Letters (A–Z, a–z), digits and _ only, not starting with a digit, at most 64 characters";

const lower = (s) => String(s ?? "").trim().toLowerCase();
const isDb = (p) => !!p && typeof p === "object" && p.type === "database" && !p.sourceId;
/** Is `name` a well-formed database name (shape only)? */
export const isDbName = (name) => typeof name === "string" && name.length <= NAME_MAX && NAME_RE.test(name);
/** What a database is shown as: its title (the label). */
export const dbLabel = (db) => String(db?.title ?? "").trim() || "Untitled";

/** Title to a database name: accents stripped, other non-ASCII dropped, lower case, runs of other characters one "_", "d_" before a leading digit, at most 64 characters. Empty -> "database". */
export function toDbName(title) {
  let s = String(title ?? "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (/^[0-9]/.test(s)) s = `d_${s}`;
  s = s.slice(0, NAME_MAX).replace(/_+$/, "");
  return s || "database";
}
const ordered = (pages) => (Array.isArray(pages) ? pages.filter(isDb) : []).slice().sort((a, b) => ((a.createdAt ?? 0) - (b.createdAt ?? 0)) || String(a.id).localeCompare(String(b.id)));
const takenNames = (pages, selfId = null) => new Set(ordered(pages).filter((p) => p.id !== selfId && typeof p.name === "string").map((p) => p.name.toLowerCase()));
/** A fresh, unused name for a new database with this title. */
export const newDbName = (title, pages) => uniqueName(toDbName(title), takenNames(pages));

/** Why `name` cannot name a database among `pages` (excluding the database `selfId`), or null when it can. */
export function dbNameProblem(name, pages = [], selfId = null) {
  if (typeof name !== "string" || !name.trim()) return "Name is required";
  if (name.length > NAME_MAX) return `Name is too long (${NAME_MAX} characters at most)`;
  if (/^[0-9]/.test(name)) return "Name cannot start with a digit";
  if (!NAME_RE.test(name)) return `Not a valid name: ${DB_NAME_RULE} (no spaces). Put display text in the title`;
  const clash = ordered(pages).find((p) => p.id !== selfId && typeof p.name === "string" && p.name.toLowerCase() === name.toLowerCase());
  if (clash) return `Another database is already named "${clash.name}" (names are unique, ignoring case)`;
  return null;
}

/** Map(dbId -> new name) for every database whose name is missing, invalid or repeats an older one (ignoring case). */
export function planDbNames(pages) {
  const taken = new Set();
  const bad = [];
  for (const p of ordered(pages)) {
    if (isDbName(p.name) && !taken.has(p.name.toLowerCase())) taken.add(p.name.toLowerCase());
    else bad.push(p);
  }
  const out = new Map();
  for (const p of bad) {
    const name = uniqueName(toDbName(p.title), taken);
    taken.add(name.toLowerCase());
    out.set(p.id, name);
  }
  return out;
}
/** Does any database of the list need a name? (Cheap check for every read.) */
export const dbNamesPending = (pages) => {
  if (!Array.isArray(pages)) return false;
  const seen = new Set();
  for (const p of pages) {
    if (!isDb(p)) continue;
    if (!isDbName(p.name)) return true;
    const k = p.name.toLowerCase();
    if (seen.has(k)) return true;
    seen.add(k);
  }
  return false;
};
/** Copies of the databases that get a (new) name; the input is not changed. */
export function migrateDbNames(pages) {
  const plan = planDbNames(pages);
  if (!plan.size) return [];
  return (pages ?? []).filter((p) => isDb(p) && plan.has(p.id)).map((p) => ({ ...p, name: plan.get(p.id) }));
}
/** The page list with migrateDbNames applied (unchanged pages kept as they are), for readers that do not save. */
export function withDbNames(pages) {
  const changed = migrateDbNames(pages);
  if (!changed.length) return pages;
  const next = new Map(changed.map((p) => [p.id, p]));
  return pages.map((p) => next.get(p?.id) ?? p);
}

/**
 * The database a formula reference names. A bare reference (`sales_2025`) is a name (exact, then ignoring case); a bracketed one
 * (`[Sales 2025]`, pass { bracket: true }) is a title (ignoring case, trimmed) and falls back to the name. `list` = database
 * pages. Returns { db } | { error: "not found" | "ambiguous", count }.
 */
export function findDbByRef(list, ref, { bracket = false } = {}) {
  const dbs = ordered(list);
  const r = String(ref ?? "").trim();
  if (!r) return { error: "not found", count: 0 };
  const byName = () => dbs.find((p) => p.name === r) ?? dbs.find((p) => typeof p.name === "string" && lower(p.name) === lower(r));
  if (!bracket) {
    const hit = byName();
    return hit ? { db: hit } : { error: "not found", count: 0 };
  }
  const titled = dbs.filter((p) => lower(p.title) === lower(r));
  if (titled.length === 1) return { db: titled[0] };
  if (titled.length > 1) {
    const exact = titled.filter((p) => String(p.title).trim() === r);
    if (exact.length === 1) return { db: exact[0] };
    return { error: "ambiguous", count: titled.length };
  }
  const hit = byName();
  return hit ? { db: hit } : { error: "not found", count: 0 };
}

// ---------- primary key ----------

/** The column ids named by `db.primaryKey` (a string or an array), in order, only those that are columns (not relations). */
export function primaryKeyIds(db) {
  const cols = Array.isArray(db?.columns) ? db.columns : [];
  const raw = Array.isArray(db?.primaryKey) ? db.primaryKey : db?.primaryKey ? [db.primaryKey] : [];
  const out = [];
  for (const id of raw) {
    const c = cols.find((x) => x?.id === id);
    if (c && c.type !== "relation" && c.type !== "backlink" && !out.includes(c.id)) out.push(c.id);
  }
  return out;
}
/** The key columns of a database: its primaryKey columns, else its first text column, else none. */
export function primaryKeyColumns(db) {
  const cols = Array.isArray(db?.columns) ? db.columns : [];
  const ids = primaryKeyIds(db);
  if (ids.length) return ids.map((id) => cols.find((c) => c.id === id));
  const t = cols.find((c) => c?.type === "text");
  return t ? [t] : [];
}
/** Why `ids` cannot be the primary key of `db` (a column id or an array of them), or null. */
export function primaryKeyProblem(db, ids) {
  const list = Array.isArray(ids) ? ids : ids ? [ids] : [];
  if (!list.length) return null; // empty = the default
  if (list.length > 8) return "A primary key has at most 8 columns";
  if (new Set(list).size !== list.length) return "A column appears twice in the primary key";
  for (const id of list) {
    const c = (db?.columns ?? []).find((x) => x?.id === id);
    if (!c) return "The primary key names a column that does not exist";
    if (c.type === "relation" || c.type === "backlink") return "A relation column cannot be part of the primary key";
  }
  return null;
}
/** What to store as `db.primaryKey` for these ids: undefined (remove the field) when empty, a string for one column (older readers), an array for several. */
export const cleanPrimaryKey = (ids) => {
  const list = (Array.isArray(ids) ? ids : ids ? [ids] : []).filter((x) => typeof x === "string" && x);
  return list.length === 0 ? undefined : list.length === 1 ? list[0] : list;
};

/** Split the text of a key reference into its parts: "a|b" -> ["a", "b"]; "\|" is a literal "|", "\\" a backslash. */
export function splitKey(text) {
  const parts = [];
  let cur = "";
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && (s[i + 1] === "|" || s[i + 1] === "\\")) cur += s[++i];
    else if (ch === "|") {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts;
}
/** The text of a key as a formula writes it inside brackets: parts joined with "|", "|" and "\" escaped. */
export const joinKey = (parts) => (parts ?? []).map((p) => String(p ?? "").replace(/[\\|]/g, "\\$&")).join("|");
