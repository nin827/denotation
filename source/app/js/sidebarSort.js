// Sidebar sorting (stackable) and row labels. Pure (no DOM), so it is unit-tested.
// A sort is a list of { key, dir }: the first entry is primary, later ones break ties. An empty list means Manual (page.order).

export const SORT_KEYS = Object.freeze(["name", "created", "modified", "type"]);
export const MAX_SORTS = 4;
export const SORT_LABELS = Object.freeze({ name: "Name", created: "Date created", modified: "Date modified", type: "Type" });
const DIR_LABELS = Object.freeze({
  name: { asc: "A–Z", desc: "Z–A" },
  created: { asc: "Old–New", desc: "New–Old" },
  modified: { asc: "Old–New", desc: "New–Old" },
  type: { asc: "Pages first", desc: "Databases first" }
});
export const sortDirLabel = (key, dir) => DIR_LABELS[key]?.[dir === "desc" ? "desc" : "asc"] ?? "";

/** Known keys only, direction asc/desc (default asc), no duplicate keys, at most MAX_SORTS. */
export function sanitizeSort(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const s of v) {
    if (!s || typeof s !== "object" || !SORT_KEYS.includes(s.key) || out.some((o) => o.key === s.key)) continue;
    out.push({ key: s.key, dir: s.dir === "desc" ? "desc" : "asc" });
    if (out.length >= MAX_SORTS) break;
  }
  return out;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const TYPE_RANK = { repo: 0, doc: 1, database: 2 };
const typeRank = (p) => TYPE_RANK[p.type] ?? 3;
const num = (v) => Number.isFinite(v) ? v : null;

/** Compare two pages by one key; missing dates return null (they sort last whatever the direction). */
function cmpKey(a, b, key, sign) {
  if (key === "name") return sign * collator.compare(a.title || "Untitled", b.title || "Untitled");
  if (key === "type") return sign * (typeRank(a) - typeRank(b));
  const f = key === "created" ? "createdAt" : "updatedAt";
  const x = num(a[f]);
  const y = num(b[f]);
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return sign * (x - y);
}

/** Pages sorted by the stack; ties keep their list order. Returns the list itself when there is no sort. Never mutates. */
export function sortPages(list, sort) {
  const s = sanitizeSort(sort);
  if (!s.length || list.length < 2) return list;
  return list.map((p, i) => [p, i]).sort((a, b) => {
    for (const { key, dir } of s) {
      const c = cmpKey(a[0], b[0], key, dir === "desc" ? -1 : 1);
      if (c) return c;
    }
    return a[1] - b[1];
  }).map((x) => x[0]);
}

/** The identifier of a page: its snake_case `name` (repositories, databases), else its alias (plain pages), else its id. */
export const pageIdent = (p) => (p.type === "repo" || p.type === "database") && p.name ? p.name : p.alias || p.id;

/** Sidebar row text: title, identifier, or "Title (identifier)". At least one flag counts as on (name wins). */
export function rowLabel(p, showName = true, showId = false) {
  const title = p.title || "Untitled";
  if (!showName && !showId) return title;
  if (showName && showId) return `${title} (${pageIdent(p)})`;
  return showId ? pageIdent(p) : title;
}
