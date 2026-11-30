// Column names and labels (ticket 032). Pure, import-free (Node imports it through the MCP server).
//
// A database column has a NAME, the identifier formulas use ([unit_price], #self.unit_price, LOOKUP([Items], "price")):
// lowercase ASCII letters, digits and "_", not starting with a digit (so it never reads as a number), at most 64
// characters, unique in its database ignoring case. Its optional LABEL is free text (at most 80 characters) shown wherever the
// column is displayed; colLabel(col) is the label, or the name when there is none. Labels never resolve in formulas.
//
// Older data allowed any text as a name ("Unit price"). migrateColumnNames() converts such names to snake_case
// (toColumnName), deterministically, so every device and the MCP server produce the same names; valid names are kept
// as they are. Formulas, LOOKUP strings that reach the database through a relation, row-template properties and
// automatic-callout rules are rewritten to the new names at the same time. Labels are left empty.
// Names of the older rule with capital letters ("UnitPrice") are lowercased as they are ("unitprice", deduped with _2,
// _3 ...), and the old name becomes the label when there is none, so the display does not change.

export const NAME_MAX = 64;
export const LABEL_MAX = 80;
export const NAME_RE = /^[a-z_][a-z0-9_]*$/;
/** The older rule (any case): names of this shape are migrated by lowercasing them. */
export const LEGACY_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The naming rule, as the column editor and errors show it. */
export const NAME_RULE = "Lowercase letters (a–z), digits and _ only, not starting with a digit, at most 64 characters";
/** A name of the older rule with capital letters (valid apart from its case): migrated to name.toLowerCase(). */
export const isLegacyName = (name) => typeof name === "string" && name.length <= NAME_MAX && LEGACY_NAME_RE.test(name) && !NAME_RE.test(name);
/** Capital ASCII letters to lowercase, nothing else (the length stays the same, so a caret position stays valid). */
export const lowerAscii = (s) => String(s ?? "").replace(/[A-Z]+/g, (m) => m.toLowerCase());

const lower = (s) => String(s ?? "").trim().toLowerCase();
/** Is `name` a well-formed column name (shape only; uniqueness is checked against the database)? */
export const isColumnName = (name) => typeof name === "string" && name.length <= NAME_MAX && NAME_RE.test(name);
/** What a column is shown as: its label, else its name. */
export const colLabel = (col) => {
  const l = col?.label;
  return typeof l === "string" && l.trim() ? l.trim() : String(col?.name ?? "");
};

/**
 * Text to a column name: accents stripped (é -> e), other non-ASCII characters dropped, lower case, every run of other
 * characters one "_", no "_" at either end, "c_" before a leading digit, at most 64 characters. Empty -> col_<index+1>.
 * toColumnName(toColumnName(x)) === toColumnName(x).
 */
export function toColumnName(text, index = 0) {
  let s = String(text ?? "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (/^[0-9]/.test(s)) s = `c_${s}`;
  s = s.slice(0, NAME_MAX).replace(/_+$/, "");
  return s || `col_${(Number.isInteger(index) && index >= 0 ? index : 0) + 1}`;
}
/** `base`, or base_2, base_3 ... (kept within 64 characters), whichever is not in `taken` (lower-case names). */
export function uniqueName(base, taken) {
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const tail = `_${n}`;
    const name = `${base.slice(0, NAME_MAX - tail.length).replace(/_+$/, "") || "col"}${tail}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}
/**
 * Why `name` cannot name a column of `columns` (excluding the column with id `selfId`), or null when it can.
 */
export function columnNameProblem(name, columns = [], selfId = null) {
  if (typeof name !== "string" || !name.trim()) return "Column name is required";
  if (name.length > NAME_MAX) return `Column name is too long (${NAME_MAX} characters at most)`;
  if (/^[0-9]/.test(name)) return "Column name cannot start with a digit";
  if (!LEGACY_NAME_RE.test(name)) return `Column name "${name}" is not valid: ${NAME_RULE} (no spaces). Put display text in the label`;
  const clash = (columns ?? []).find((c) => c && c.id !== selfId && lower(c.name) === name.toLowerCase());
  if (clash) return `Another column is already named "${clash.name}" (names are unique, ignoring case)`;
  if (!NAME_RE.test(name)) return `Column name "${name}" has capital letters: ${NAME_RULE}`;
  return null;
}
/** Why `label` is not a valid column label, or null. Empty or missing is fine. */
export function labelProblem(label) {
  if (label == null || label === "") return null;
  if (typeof label !== "string") return "The label must be text";
  if (label.length > LABEL_MAX) return `The label is too long (${LABEL_MAX} characters at most)`;
  return null;
}
/**
 * Names (and labels) for columns made from header texts (CSV import, a table turned into a database): a header that is
 * already a valid, unused name is the name; otherwise the name is its snake_case form (unique) and the header the label.
 */
export function columnsFromHeaders(headers) {
  const taken = new Set();
  return (headers ?? []).map((raw, i) => {
    const text = String(raw ?? "").trim();
    if (isColumnName(text) && !taken.has(text.toLowerCase())) {
      taken.add(text.toLowerCase());
      return { name: text };
    }
    const name = uniqueName(toColumnName(text, i), taken);
    taken.add(name.toLowerCase());
    const label = text.slice(0, LABEL_MAX).trim();
    return label && label !== name ? { name, label } : { name };
  });
}

/**
 * Which names need a change, and to what; shared by columns, databases and repositories. `items` are in a deterministic
 * order, `nameOf(item)` is the stored name and `derive(item, index)` the name made from free text. Valid, unique (ignoring
 * case) names are reserved first; then names of the older rule with capital letters are lowercased as they are
 * ("SalesData" -> "salesdata", or "salesdata_2" when taken); then the rest (missing, free text, repeats) are derived.
 * Returns Map(index -> new name).
 */
export function planNames(items, nameOf, derive) {
  const taken = new Set();
  const legacy = [];
  const bad = [];
  items.forEach((it, i) => {
    const n = nameOf(it);
    if (isColumnName(n) && !taken.has(n)) taken.add(n);
    else if (isLegacyName(n)) legacy.push(i);
    else bad.push(i);
  });
  const out = new Map();
  for (const i of legacy) {
    const name = uniqueName(nameOf(items[i]).toLowerCase(), taken);
    taken.add(name.toLowerCase());
    out.set(i, name);
  }
  for (const i of bad) {
    const name = uniqueName(derive(items[i], i), taken);
    taken.add(name.toLowerCase());
    out.set(i, name);
  }
  return out;
}
/**
 * New names for a column list: Map(index -> new name) for every column whose name is not valid (free text, capital
 * letters) or repeats an earlier one (ignoring case). See planNames for the order.
 */
export function planColumnNames(columns) {
  const list = Array.isArray(columns) ? columns : [];
  return planNames(list, (c) => c?.name, (c, i) => toColumnName(c?.name, i));
}
/** A database page (not a linked view) whose columns need new names. */
const isSourceDb = (p) => !!p && p.type === "database" && !p.sourceId && Array.isArray(p.columns);
const needsColumnNames = (page) => isSourceDb(page) && planColumnNames(page.columns).size > 0;
/** Does any page of the list need migrateColumnNames? (Cheap check for every read.) */
export const columnNamesPending = (pages) => Array.isArray(pages) && pages.some(needsColumnNames);

// ---------- formula rewriting ----------

const IDENT_BEFORE = /[A-Za-z0-9_.]/;
const STR = '"((?:[^"]|"")*)"';
const LOOKUP_RE = new RegExp(`^LOOKUP(\\s*\\(\\s*)\\[([^\\]]*)\\](\\s*[,;]\\s*)${STR}`, "i");
const PROP_RE = new RegExp(`^PROP(\\s*\\(\\s*)${STR}(?=\\s*\\))`, "i");
const unq = (s) => s.replace(/""/g, '"');
const quote = (s) => `"${String(s).replace(/"/g, '""')}"`;
/**
 * Rewrites the column references of a formula, keeping everything else (spacing, strings, case) as written.
 * `col(ref)` -> the new name for a column reference of this database ([ref], #self.ref, #self.[ref], PROP("ref")), or
 * null to keep it; `lookup(relRef, colRef)` -> the new name for the column string of LOOKUP([relRef], "colRef"), or null.
 */
export function rewriteFormulaRefs(expr, { col = () => null, lookup = () => null } = {}) {
  const src = String(expr ?? "");
  let out = "";
  let i = 0;
  const bracket = (ref) => {
    const n = col(ref.trim());
    return n == null ? `[${ref}]` : `[${n}]`;
  };
  while (i < src.length) {
    const ch = src[i];
    const rest = src.slice(i);
    if (ch === '"') {
      let j = i + 1;
      while (j < src.length && !(src[j] === '"' && src[j + 1] !== '"')) j += src[j] === '"' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if ((ch === "L" || ch === "l" || ch === "P" || ch === "p") && !(i > 0 && IDENT_BEFORE.test(src[i - 1]))) {
      const m = LOOKUP_RE.exec(rest);
      if (m) {
        const [whole, open, rel, comma, s] = m;
        const n = lookup(rel.trim(), unq(s));
        out += `${whole.slice(0, 6)}${open}${bracket(rel)}${comma}${n == null ? `"${s}"` : quote(n)}`;
        i += whole.length;
        continue;
      }
      const p = PROP_RE.exec(rest);
      if (p) {
        const [whole, open, s] = p;
        const n = col(unq(s).trim());
        out += `${whole.slice(0, 4)}${open}${n == null ? `"${s}"` : quote(n)}`;
        i += whole.length;
        continue;
      }
    }
    if (ch === "#") {
      const m = /^#self\.(?:\[([^\]]*)\]|([A-Za-z_][A-Za-z0-9_]*))/i.exec(rest);
      if (m) {
        const ref = m[1] ?? m[2];
        const n = col(ref.trim());
        if (n == null) out += m[0];
        else out += `${m[0].slice(0, 6)}${m[1] !== void 0 || !LEGACY_NAME_RE.test(n) ? `[${n}]` : n}`;
        i += m[0].length;
        continue;
      }
    }
    if (ch === "[") {
      const j = src.indexOf("]", i);
      if (j > 0) {
        out += bracket(src.slice(i + 1, j));
        i = j + 1;
        continue;
      }
    }
    // an identifier is copied whole, so LOOKUP / PROP are only seen at the start of one
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
    if (id) {
      out += id[0];
      i += id[0].length;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}
/** The column a formula reference names, as formulas resolve it: exact name first, then ignoring case. */
const findByName = (columns, ref) => (columns ?? []).find((c) => c?.name === ref) ?? (columns ?? []).find((c) => typeof c?.name === "string" && lower(c.name) === lower(ref));
/** The column LOOKUP's second argument names (an id, or a name as findByName). */
const findLookupCol = (columns, ref) => (columns ?? []).find((c) => c?.id === ref) ?? findByName(columns, ref);
/**
 * A soft reference to a column (a rule's property, an inline value() lookup) that may have been written before names
 * were converted: exact name, name ignoring case, label ignoring case (unless `labels` is false: formulas never resolve
 * labels), then the converted form of the text ("Unit price" finds unit_price).
 */
export function findColumnLoose(columns, ref, { labels = true } = {}) {
  const cols = Array.isArray(columns) ? columns : [];
  const hit = findByName(cols, ref) ?? (labels ? cols.find((c) => typeof c?.label === "string" && c.label.trim() && lower(c.label) === lower(ref)) : undefined);
  if (hit) return hit;
  const conv = toColumnName(ref);
  return isColumnName(String(ref ?? "").trim()) ? null : cols.find((c) => typeof c?.name === "string" && c.name.toLowerCase() === conv) ?? null;
}

// ---------- the migration ----------

const clone = (v) => JSON.parse(JSON.stringify(v));
/**
 * Converts the column names of every database page that needs it (see planColumnNames) and rewrites what refers to
 * them by name. Pure: the input is not changed. Returns { changed, renames }:
 *   changed  - copies of every page that changed, the pages that only refer to renamed columns first and the
 *              databases whose columns were renamed last (save in this order: a partly saved migration then never
 *              loses the old -> new mapping, because a database keeps its old names until it is saved itself)
 *   renames  - Map(dbId -> Map(colId -> { from, to }))
 */
export function migrateColumnNames(pages) {
  const list = Array.isArray(pages) ? pages.filter((p) => p && typeof p === "object") : [];
  const renames = new Map();
  for (const p of list) {
    if (!isSourceDb(p)) continue;
    const plan = planColumnNames(p.columns);
    if (!plan.size) continue;
    const m = new Map();
    for (const [i, to] of plan) {
      const c = p.columns[i];
      if (c && typeof c === "object") m.set(c.id ?? `#${i}`, { from: c.name, to, index: i, keepLabel: isLegacyName(c.name) && !(typeof c.label === "string" && c.label.trim()) });
    }
    if (m.size) renames.set(p.id, m);
  }
  if (!renames.size) return { changed: [], renames };
  const out = rewriteReferences(list, renames);
  const byId = new Map(list.map((p) => [p.id, p]));
  // the renamed columns themselves (free text: label left empty; capital letters: the old name becomes the label when there is none)
  for (const [dbId, m] of renames) {
    if (!out.has(dbId)) out.set(dbId, clone(byId.get(dbId)));
    const p = out.get(dbId);
    for (const { from, to, index, keepLabel } of m.values()) {
      p.columns[index].name = to;
      if (keepLabel) p.columns[index].label = from;
    }
  }
  const changed = [...out.values()].sort((a, b) => (renames.has(a.id) ? 1 : 0) - (renames.has(b.id) ? 1 : 0));
  return { changed, renames };
}
/**
 * What refers to renamed columns by name, rewritten: Map(id -> changed copy). `list` holds the pages with the OLD names;
 * `renames` = Map(dbId -> Map(colId -> { to })). Covers (1) formulas and rollup formulas: a database's own columns
 * (unless `own` is false) and LOOKUP column strings that reach a renamed database through a relation, and (2) row
 * templates' properties and automatic-callout rules of the renamed databases and of their templates.
 */
function rewriteReferences(list, renames, { own = true } = {}) {
  const byId = new Map(list.map((p) => [p.id, p]));
  const newNameOf = (dbId, col) => {
    if (!col) return null;
    const r = renames.get(dbId)?.get(col.id);
    return r ? r.to : null;
  };
  const out = new Map();
  const copyOf = (p) => {
    if (!out.has(p.id)) out.set(p.id, clone(p));
    return out.get(p.id);
  };
  for (const p of list) {
    if (!isSourceDb(p)) continue;
    const cols = p.columns;
    const ownCol = own ? (ref) => newNameOf(p.id, findByName(cols, ref)) : () => null;
    const lookup = (relRef, colRef) => {
      const rel = findByName(cols, relRef);
      if (!rel || (rel.type !== "relation" && rel.type !== "backlink")) return null;
      const t = byId.get(rel.config?.target);
      if (!isSourceDb(t) || !renames.has(t.id)) return null;
      const tc = findLookupCol(t.columns, colRef);
      return tc && tc.id !== colRef ? newNameOf(t.id, tc) : null;
    };
    cols.forEach((c, i) => {
      const expr = c?.config?.expr;
      if (typeof expr !== "string" || !(c.type === "formula" || c.type === "rollup")) return;
      const next = rewriteFormulaRefs(expr, { col: ownCol, lookup });
      if (next !== expr) copyOf(p).columns[i].config.expr = next;
    });
  }
  for (const p of list) {
    const dbId = p.templateFor && renames.has(p.templateFor) ? p.templateFor : renames.has(p.id) && isSourceDb(p) ? p.id : null;
    if (!dbId) continue;
    const cols = byId.get(dbId).columns;
    // exact name first, then ignoring case (as formulas resolve), so "foo" stays with column foo when Foo is renamed foo_2
    const softNew = (ref) => newNameOf(dbId, findByName(cols, ref.trim()));
    if (p.templateFor === dbId && Array.isArray(p.props)) {
      p.props.forEach((prop, i) => {
        const n = prop && typeof prop.name === "string" ? softNew(prop.name) : null;
        if (n) copyOf(p).props[i].name = n;
      });
    }
    if (Array.isArray(p.autoCallouts)) {
      p.autoCallouts.forEach((r, i) => {
        const n = r?.when && typeof r.when.prop === "string" ? softNew(r.when.prop) : null;
        if (n) copyOf(p).autoCallouts[i].when.prop = n;
      });
    }
  }
  return out;
}
/**
 * After the column editor or the columns JSON renamed columns of `db` (its own formulas already follow, see
 * formula.renameColumnRefs): LOOKUP strings in other databases, row-template properties and rules that named the old
 * names. `pages` = every page as stored, `oldColumns` = db's columns before the edit, `newColumns` = after.
 * Returns { pages: changed copies of other pages, autoCallouts: db's rules renamed (or null when unchanged) }.
 */
export function followColumnRenames(pages, db, oldColumns, newColumns) {
  const was = new Map((oldColumns ?? []).map((c, i) => [c?.id, { c, i }]));
  const m = new Map();
  for (const c of newColumns ?? []) {
    const w = was.get(c?.id);
    if (w && typeof w.c.name === "string" && typeof c.name === "string" && w.c.name !== c.name) m.set(c.id, { from: w.c.name, to: c.name, index: w.i });
  }
  if (!m.size || !db) return { pages: [], autoCallouts: null };
  const list = (pages ?? []).filter((p) => p && p.id !== db.id);
  list.push({ ...db, columns: oldColumns });
  const out = rewriteReferences(list, new Map([[db.id, m]]), { own: false });
  const self = out.get(db.id);
  out.delete(db.id);
  return { pages: [...out.values()], autoCallouts: self ? self.autoCallouts : null };
}
/** The page list with migrateColumnNames applied (unchanged pages kept as they are), for readers that do not save. */
export function withColumnNames(pages) {
  const { changed } = migrateColumnNames(pages);
  if (!changed.length) return pages;
  const next = new Map(changed.map((p) => [p.id, p]));
  return pages.map((p) => next.get(p?.id) ?? p);
}
