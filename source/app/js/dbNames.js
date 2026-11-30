// Database names and primary keys for formula references (ticket 033). Pure and import-light (Node imports it through the
// MCP server).
//
// A database (a page with type "database", not a linked view with `sourceId`) keeps `title` as its LABEL: free text shown
// everywhere. Its NAME is an identifier, like a repository name (repoNames.js) or a column name: lowercase ASCII letters,
// digits and "_", not starting with a digit, at most 64 characters, unique among databases ignoring case. Formulas write
// #column.<name>.<col> and #row.<name>.<row>; `[Title]` in brackets also finds a database by its label.
//
// Older databases have no name. migrateDbNames() gives every database without a valid, unique name one derived from its
// title (snake_case, deduped with _2, _3 ...), deterministically (oldest first), so every device and the MCP server
// produce the same names; valid names are kept. Names of the older rule with capital letters are lowercased (deduped),
// and an empty title becomes the old name.
//
// PRIMARY KEY: `db.primaryKey` is a column id (older data) or an array of column ids (composite key). Without a valid
// key the first text column is the key. A row is found by id, or by its key written as the key's values: one value for
// a single key, `[a|b]` (parts separated by "|") for a composite key; "\|" is a literal "|" and "\\" a backslash.
//
// KEY COLUMN = PRIMARY KEY (ticket 034): the columns of an explicit primary key that can be key columns (text, number) carry
// `key: true` (keyCheck.js marks their blank and duplicate values), and no other column does. syncKey() keeps the two
// together: on a column save it follows the switch that changed (a column turned on becomes the single primary key, one
// turned off leaves it); on load (no previous columns) an explicit primary key wins, else the first key column becomes it.
// The default key (the first text column, no primaryKey) is never marked.
import { NAME_MAX, NAME_RE, LEGACY_NAME_RE, uniqueName, planNames, isLegacyName } from "./columnNames.js";
import { canBeKey, isKeyColumn } from "./keyCheck.js";

export { NAME_MAX };
export const DB_NAME_RULE = "Lowercase letters (a–z), digits and _ only, not starting with a digit, at most 64 characters";

const lower = (s) => String(s ?? "").trim().toLowerCase();
const isDb = (p) => !!p && typeof p === "object" && p.type === "database" && !p.sourceId;
/** Is `name` a well-formed database name (shape only)? */
export const isDbName = (name) => typeof name === "string" && name.length <= NAME_MAX && NAME_RE.test(name);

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
  if (!LEGACY_NAME_RE.test(name)) return `Not a valid name: ${DB_NAME_RULE} (no spaces). Put display text in the title`;
  const clash = ordered(pages).find((p) => p.id !== selfId && typeof p.name === "string" && p.name.toLowerCase() === name.toLowerCase());
  if (clash) return `Another database is already named "${clash.name}" (names are unique, ignoring case)`;
  if (!NAME_RE.test(name)) return `Name "${name}" has capital letters: ${DB_NAME_RULE}`;
  return null;
}

/**
 * Map(dbId -> new name) for every database whose name is missing, invalid, has capital letters or repeats an older one
 * (ignoring case). Capital letters are lowercased (columnNames.planNames: valid names reserved first, then lowercased
 * ones, then names derived from the title).
 */
export function planDbNames(pages) {
  const list = ordered(pages);
  const plan = planNames(list, (p) => p.name, (p) => toDbName(p.title));
  return new Map([...plan].map(([i, name]) => [list[i].id, name]));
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
/** A copy of database `p` with its planned name; an old name with capital letters becomes the title when the title is empty. */
export const renamedDb = (p, name) => {
  const out = { ...p, name };
  if (isLegacyName(p.name) && !String(p.title ?? "").trim()) out.title = p.name;
  return out;
};
/** Copies of the databases that get a (new) name; the input is not changed. */
export function migrateDbNames(pages) {
  const plan = planDbNames(pages);
  if (!plan.size) return [];
  return (pages ?? []).filter((p) => isDb(p) && plan.has(p.id)).map((p) => renamedDb(p, plan.get(p.id)));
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

// ---------- key columns and the primary key ----------

const sameIds = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
/** `db` with primaryKey `pk` (undefined = removed) and `key: true` on exactly the columns of `ids` that can be keys; the same object when nothing changes. */
function keyed(db, ids, pk) {
  const want = new Set(ids);
  let colsChanged = false;
  const columns = db.columns.map((c) => {
    const on = !!c && want.has(c.id) && canBeKey(c);
    if (on && c.key !== true) {
      colsChanged = true;
      return { ...c, key: true };
    }
    if (!on && c?.key === true) {
      colsChanged = true;
      const { key, ...rest } = c;
      return rest;
    }
    return c;
  });
  const pkSame = pk === undefined ? !("primaryKey" in db) || db.primaryKey === undefined : JSON.stringify(pk) === JSON.stringify(db.primaryKey);
  if (!colsChanged && pkSame) return db;
  const out = { ...db, columns: colsChanged ? columns : db.columns };
  if (pk === undefined) delete out.primaryKey;
  else out.primaryKey = pk;
  return out;
}
/** A copy of database `db` whose primary key is `ids` (a column id or an array; empty = the default), its key columns marked to match. */
export function withPrimaryKey(db, ids) {
  if (!db || !Array.isArray(db.columns)) return db;
  const pk = cleanPrimaryKey(ids);
  return keyed(db, pk === undefined ? [] : Array.isArray(pk) ? pk : [pk], pk);
}
/**
 * `db` with `col.key` and `db.primaryKey` made consistent (the same object when they already are). Pure.
 * - `prevColumns` given (a column save): a column whose key switch was turned on becomes the single primary key (the first
 *   in column order if several were); one turned off leaves the primary key (a composite key keeps its other parts).
 * - Then, and on load: an explicit primary key wins and marks its text / number columns, unmarking the others; without
 *   one, the first key column (column order) becomes the primary key and the others are unmarked.
 */
export function syncKey(db, prevColumns = null) {
  if (!db || !Array.isArray(db.columns)) return db;
  const cols = db.columns;
  const base = primaryKeyIds(db);
  let ids = base;
  const saving = Array.isArray(prevColumns);
  if (saving) {
    const was = new Set(prevColumns.filter(isKeyColumn).map((c) => c.id));
    const on = cols.filter((c) => isKeyColumn(c) && !was.has(c.id));
    const off = new Set(cols.filter((c) => was.has(c?.id) && !isKeyColumn(c)).map((c) => c.id));
    if (on.length) ids = [on[0].id];
    else if (off.size) ids = base.filter((id) => !off.has(id));
  }
  if (!ids.length) {
    const k = cols.find(isKeyColumn);
    if (k) ids = [k.id];
  }
  // on load the stored primary key is kept as it is when it still says the same (older forms, ids of removed columns)
  if (!saving && (sameIds(ids, base) || !ids.length)) return keyed(db, ids, db.primaryKey);
  return withPrimaryKey(db, ids);
}
/** Does any database of the list need syncKey? (Cheap check for every read.) */
export const keySyncPending = (pages) => Array.isArray(pages) && pages.some((p) => isDb(p) && syncKey(p) !== p);
/** The page list with syncKey applied to every database (unchanged pages kept as they are), for readers that do not save. */
export function withKeys(pages) {
  if (!keySyncPending(pages)) return pages;
  return pages.map((p) => (isDb(p) ? syncKey(p) : p));
}
