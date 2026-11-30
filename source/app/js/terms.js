// Terms: named, coloured inline chips ({{term:<id>}}) stored on the repository page as repo.terms, plus per-category
// defaults in repo.termCategories. Pure logic only (no DOM): cleaning, branch (parent) rules, inheritance, ordering,
// grouping, filtering and usage counting. The UI lives in ui/plugins/terms.js and ui/repoSettings.js.
import { countTokenUsers } from "./constants.js";
import { isTokenId } from "./blocks/inline.js";
import { normColor } from "./blocks/model.js";
import { newId } from "./ids.js";

export const MAX_TERMS = 500;
export const MAX_CATEGORIES = 60;
export const MAX_TERM_TEXT = 80;
export const MAX_TERM_ABBR = 20;
export const MAX_TERM_DEF = 500;
export const MAX_TERM_CAT = 40;
export const MAX_TERM_DOMAIN = 32;
export const DOMAIN_RE = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_MEMBERS = 200;
export const MAX_LEVEL = 9;
// a {{term:<id>}} token inside a definition (shown as the term's current name; never expanded further)
const DEF_TOKEN_RE = /\{\{term:([A-Za-z0-9_-]{1,64})\}\}/g;

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
// trim again after the cut so a cut that lands on a space gives the same text on the next clean (idempotent)
const oneLine = (v, max) => (typeof v === "string" ? v.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "");
// a cut that lands inside a {{term:…}} token drops the broken tail, so no half token is stored
const cutPartialToken = (s) => {
  const i = s.lastIndexOf("{{");
  if (i < 0) return s;
  const tail = s.slice(i);
  return !tail.includes("}}") && ("{{term:".startsWith(tail) || tail.startsWith("{{term:")) ? s.slice(0, i) : s;
};
const multiLine = (v, max) => (typeof v === "string" ? cutPartialToken(v.replace(/\r\n?/g, "\n").trim().slice(0, max)).trim() : "");
const norm = (s) => String(s ?? "").trim().toLowerCase();
const ICON_RE = /^icon:(?:[a-z0-9-]{1,60}|custom\/[a-z0-9-]{1,40})$/; // a Lucide icon, or a repository's custom icon (customIcons.js)

/** An icon value: a Lucide reference ("icon:name") or a short emoji / symbol string; anything else is dropped (null). */
export function cleanIcon(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  if (ICON_RE.test(s)) return s;
  // emoji: short, and no plain ASCII letters, digits or markup characters
  return s.length <= 16 && !/[A-Za-z0-9<>&"'`\\{}]/.test(s) && !/[\u0000-\u001F]/.test(s) ? s : null;
}
// ---------- names: full name, abbreviation, display mode ----------
/** How a repository shows its terms: the full name (default), the abbreviation, or both as "Full (ABBR)". */
export const TERM_DISPLAYS = ["full", "abbr", "both"];
export const cleanTermDisplay = (v) => TERM_DISPLAYS.includes(v) ? v : "full";
export const termDisplayOf = (repo) => cleanTermDisplay(repo?.termDisplay);
/** The name a term is shown with. A term with no abbreviation (or one equal to its name) always shows its text. */
export function termLabel(term, mode = "full") {
  const text = String(term?.text ?? "");
  const abbr = typeof term?.abbr === "string" ? term.abbr.trim() : "";
  if (!abbr || abbr.toLowerCase() === text.trim().toLowerCase()) return text;
  const m = cleanTermDisplay(mode);
  return m === "abbr" ? abbr : m === "both" ? `${text} (${abbr})` : text;
}
/** Is `name` (case-insensitive, trimmed) the term's full name or its abbreviation? */
export function termHasName(term, name) {
  const w = norm(name);
  return !!w && (norm(term?.text) === w || norm(term?.abbr) === w);
}

/**
 * The id of the term a name means, among `list`: the full name first, then an abbreviation, then the "Full (ABBR)" form
 * (all case-insensitive). `category` (optional) limits the search to that category. Null when nothing matches.
 */
export function findTermByName(list, name, category = "") {
  const w = norm(name);
  if (!w) return null;
  const cat = norm(category);
  const pool = (list ?? []).filter((t) => !cat || norm(t.category) === cat);
  return (pool.find((t) => norm(t.text) === w) ?? pool.find((t) => norm(t.abbr) === w) ?? pool.find((t) => t.abbr && norm(termLabel(t, "both")) === w))?.id ?? null;
}

/**
 * The Term a reference means: `<domain>:<name>` (that domain's Term), else the name as written: a Term without a domain
 * first, then the only Term of that name in any domain (two in different domains: null). Null when nothing matches.
 */
export function findTermByRef(list, ref) {
  const w = String(ref ?? "").trim();
  if (!w) return null;
  const m = /^([A-Za-z0-9_-]{1,32}):(\S.*)$/.exec(w);
  if (m) {
    const id = findTermByName((list ?? []).filter((t) => norm(t.domain) === norm(m[1])), m[2]);
    if (id) return id;
  }
  const plain = findTermByName((list ?? []).filter((t) => !t.domain), w);
  if (plain) return plain;
  const hits = (list ?? []).filter((t) => t.domain && termHasName(t, w));
  return hits.length === 1 ? hits[0].id : null;
}
/** `domain:name` for a Term with a domain, else its name: how a reference writes it. */
export const termRefName = (t) => (t?.domain ? `${t.domain}:${t.text}` : String(t?.text ?? ""));
/** Is the name already used by another Term in the same domain (no domain counts as its own domain)? */
export const termNameTaken = (list, text, domain = "", exceptId = null) =>
  (list ?? []).some((t) => t.id !== exceptId && norm(t.text) === norm(text) && norm(t.domain) === norm(domain));
/** A domain value cleaned (letters, digits, _ and -, at most 32), or "" when empty or invalid. */
export const cleanDomain = (v) => (typeof v === "string" && DOMAIN_RE.test(v.trim()) ? v.trim() : "");

/** A hue from the 12 block colours, or null (none). */
export const cleanHue = (v) => v == null || v === "" ? null : normColor(v);

/** Validate a list of terms: drops invalid entries, duplicate ids and over-limit extras; fixes broken parent links. */
export function cleanTerms(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_TERMS) break;
    if (!isObj(raw) || !isTokenId(raw.id) || seen.has(raw.id)) continue;
    const text = oneLine(raw.text, MAX_TERM_TEXT);
    if (!text) continue;
    seen.add(raw.id);
    const t = { id: raw.id, text };
    const abbr = oneLine(raw.abbr, MAX_TERM_ABBR);
    if (abbr) t.abbr = abbr;
    const definition = multiLine(raw.definition, MAX_TERM_DEF);
    if (definition) t.definition = definition;
    const domain = cleanDomain(raw.domain);
    if (domain) t.domain = domain;
    const category = oneLine(raw.category, MAX_TERM_CAT);
    if (category) t.category = category;
    const subcategory = category ? oneLine(raw.subcategory, MAX_TERM_CAT) : "";
    if (subcategory) t.subcategory = subcategory;
    const hue = cleanHue(raw.hue);
    if (hue !== null) t.hue = hue;
    const icon = cleanIcon(raw.icon);
    if (icon) t.icon = icon;
    if (typeof raw.parentId === "string") t.parentId = raw.parentId;
    if (Array.isArray(raw.members)) t.members = raw.members; // validated below, once every id is known
    const level = Number.isInteger(raw.level) ? raw.level : 0;
    if (level >= 1 && level <= MAX_LEVEL) t.level = level;
    out.push(t);
  }
  // one level only: a parent must exist, not be the term itself and not itself be a branch (checked in list order,
  // so a loop or a longer chain settles to a valid tree)
  const byId = new Map(out.map((t) => [t.id, t]));
  for (const t of out) {
    if (t.parentId === undefined) continue;
    const p = byId.get(t.parentId);
    if (!p || p === t || p.parentId !== undefined) delete t.parentId;
  }
  // group members: known ids only, no self, no duplicates, and no edge that closes a loop (list order decides which)
  const accepted = new Map(); // id -> accepted member ids
  for (const t of out) {
    if (t.members === undefined) continue;
    const mine = [];
    const own = new Set();
    for (const m of t.members) {
      if (mine.length >= MAX_MEMBERS) break;
      if (typeof m !== "string" || m === t.id || own.has(m) || !byId.has(m)) continue;
      if (reaches(accepted, m, t.id)) continue;
      own.add(m);
      mine.push(m);
    }
    t.members = mine;
    accepted.set(t.id, mine);
  }
  return out;
}

/** Can `to` be reached from `from` by following members (edges in a Map id -> ids)? Iterative, cycle-safe. */
function reaches(edges, from, to) {
  const seen = new Set();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop();
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const m of edges.get(id) ?? []) stack.push(m);
  }
  return false;
}
const edgesOf = (terms) => new Map((terms ?? []).filter((t) => Array.isArray(t.members)).map((t) => [t.id, t.members]));

// ---------- groups ----------
/** A group is a Term with a `members` list (possibly empty). */
export const isGroup = (t) => !!t && Array.isArray(t.members);
/** May `memberId` join the group `groupId`? False for unknown ids, itself, a duplicate, or when it would close a loop. */
export function canAddMember(terms, groupId, memberId) {
  const list = terms ?? [];
  const g = list.find((x) => x.id === groupId);
  if (!g || groupId === memberId || !list.some((x) => x.id === memberId)) return false;
  if ((g.members ?? []).includes(memberId)) return false;
  if ((g.members ?? []).length >= MAX_MEMBERS) return false;
  return !reaches(edgesOf(list), memberId, groupId);
}
/**
 * The Terms inside a group. Direct (default): its members in order (Terms and sub-groups). `deep`: every leaf Term
 * (not a group) reachable through any depth of sub-groups, each once, in first-seen order. Cycle-safe.
 */
export function memberTerms(terms, groupId, { deep = false } = {}) {
  const list = terms ?? [];
  const byId = new Map(list.map((t) => [t.id, t]));
  const g = byId.get(groupId);
  if (!g) return [];
  if (!deep) {
    const seen = new Set();
    return (g.members ?? []).filter((m) => byId.has(m) && !seen.has(m) && seen.add(m)).map((m) => byId.get(m));
  }
  const out = [];
  const seen = new Set([groupId]);
  const walk = (id) => {
    for (const m of byId.get(id)?.members ?? []) {
      const t = byId.get(m);
      if (!t || seen.has(m)) continue;
      seen.add(m);
      if (isGroup(t)) walk(m);
      else out.push(t);
    }
  };
  walk(groupId);
  return out;
}
/** The groups that directly contain `id`. */
export const groupsOf = (terms, id) => (terms ?? []).filter((t) => isGroup(t) && t.members.includes(id));

/** Filter by kind: "all", "groups" or "L<n>" (level n). */
export function filterByKind(terms, kind) {
  const list = terms ?? [];
  if (kind === "groups") return list.filter(isGroup);
  const m = /^L(\d)$/.exec(kind ?? "");
  return m ? list.filter((t) => (t.level ?? 0) === Number(m[1])) : list;
}

// ---------- @ mentions inside definitions ----------
/**
 * Split a definition into strings and { id } term references. `byId` (Map id -> term) is only used to tell whether a
 * reference is known: unknown ids stay as { id, missing: true }. Never expands a referenced term's own definition.
 */
export function definitionParts(definition, byId = null) {
  const s = String(definition ?? "");
  const out = [];
  let last = 0;
  for (const m of s.matchAll(DEF_TOKEN_RE)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(byId && !byId.has(m[1]) ? { id: m[1], missing: true } : { id: m[1] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
/** A definition as plain text: each {{term:id}} becomes the term's current name (unknown: "(missing term)"). */
export function definitionText(definition, terms, mode = "full") {
  const byId = terms instanceof Map ? terms : new Map((terms ?? []).map((t) => [t.id, t]));
  return String(definition ?? "").replace(DEF_TOKEN_RE, (_, id) => byId.has(id) ? termLabel(byId.get(id), mode) : "(missing term)");
}

/**
 * Turn typed `@Name` (a Term's full name, abbreviation or `domain:name`, case-insensitive; `@` at a start or after a space
 * or `(`) in a definition into `{{term:<id>}}`, longest name first. The name must be followed by a non-word character
 * unless `atEnd` (the text ends there: leaving the field). While typing (not `atEnd`) a name is also left alone when a
 * longer name continues it ("@Credit " while "Credit Limit" exists), so it converts once the longer name is complete, or
 * on punctuation, change or blur. `selfId` is never converted. Returns { text, count }.
 */
export function convertDefinitionMentions(text, terms, { atEnd = false, selfId = null } = {}) {
  const s = String(text ?? "");
  if (!s.includes("@")) return { text: s, count: 0 };
  const names = [];
  for (const t of terms ?? []) {
    if (t.id === selfId) continue;
    for (const n of [termRefName(t), t.text, t.abbr]) if (typeof n === "string" && n.trim()) names.push([n.trim(), n.trim().toLowerCase(), t.id]);
  }
  names.sort((a, b) => b[0].length - a[0].length);
  let out = "";
  let last = 0;
  let count = 0;
  for (let i = s.indexOf("@"); i >= 0; i = s.indexOf("@", i + 1)) {
    if (i < last || (i > 0 && !/[\s(]/.test(s[i - 1]))) continue;
    for (const [n, nl, id] of names) {
      const end = i + 1 + n.length;
      if (end > s.length || s.slice(i + 1, end).toLowerCase() !== nl) continue; // compared in the text's own indexes, so case folding can't shift them
      if (end < s.length ? /[\p{L}\p{N}_]/u.test(s[end]) : !atEnd) continue;
      if (!atEnd && end < s.length) {
        const tail = s.slice(i + 1).toLowerCase(); // everything typed after the @ so far
        if (names.some(([m, ml]) => m.length > n.length && ml.startsWith(tail))) break;
      }
      out += `${s.slice(last, i)}{{term:${id}}}`;
      last = end;
      count++;
      break;
    }
  }
  return { text: out + s.slice(last), count };
}

/** Per-category defaults: [{ name, hue?, icon? }] (names compared case-insensitively). */
export function cleanCategories(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_CATEGORIES) break;
    if (!isObj(raw)) continue;
    const name = oneLine(raw.name, MAX_TERM_CAT);
    if (!name || seen.has(norm(name))) continue;
    const c = { name };
    const hue = cleanHue(raw.hue);
    if (hue !== null) c.hue = hue;
    const icon = cleanIcon(raw.icon);
    if (icon) c.icon = icon;
    if (c.hue === undefined && !c.icon) continue; // a category with no defaults needs no record
    seen.add(norm(name));
    out.push(c);
  }
  return out;
}

// repo.terms / repo.termCategories can arrive uncleaned (JSON import, sync, MCP), so reads go through the cleaners.
// Saves replace the arrays (never mutate them in place), so the cleaned copy is cached per stored array.
const cleanCache = new WeakMap();
const cleanedOnce = (list, clean) => {
  if (!Array.isArray(list)) return [];
  let out = cleanCache.get(list);
  if (!out) cleanCache.set(list, (out = clean(list)));
  return out;
};
export const termsOf = (repo) => cleanedOnce(repo?.terms, cleanTerms);
export const termById = (repo, id) => termsOf(repo).find((t) => t.id === id) ?? null;
export const categoriesOf = (repo) => cleanedOnce(repo?.termCategories, cleanCategories);
export const childrenOf = (terms, id) => (terms ?? []).filter((t) => t.parentId === id);

/** A fresh term (cleaned) or null when the text is empty. A `parentId` is kept as given: the caller checks it with canBranch. */
export function newTerm(text, extra = {}) {
  const { parentId, ...rest } = extra;
  const t = cleanTerms([{ id: newId(), text, ...rest }])[0] ?? null;
  if (t && typeof parentId === "string") t.parentId = parentId;
  return t;
}

/** Can `id` become a branch of `parentId`? (one level: the parent must be a base term and `id` must have no branches) */
export function canBranch(terms, id, parentId) {
  const t = terms.find((x) => x.id === id);
  const p = terms.find((x) => x.id === parentId);
  if (!t || !p || t === p) return false;
  if (p.parentId !== undefined) return false;
  return !terms.some((x) => x.parentId === id);
}

/**
 * Everything a chip or card shows for one term, with inheritance applied.
 * Order for hue and icon: the term's own, then its parent's own, then the category default of the effective category
 * (the term's own, else the parent's). Category and subcategory come from the term, else its parent.
 * Returns null when the id is unknown.
 */
export function resolveTerm(terms, categories, id, mode = "full") {
  const list = Array.isArray(terms) ? terms : [];
  const t = list.find((x) => x.id === id);
  if (!t) return null;
  const parent = t.parentId ? list.find((x) => x.id === t.parentId && x.parentId === undefined) ?? null : null;
  const category = t.category ?? parent?.category ?? "";
  const subcategory = t.category ? t.subcategory ?? "" : parent?.subcategory ?? "";
  const cat = category ? (categories ?? []).find((c) => norm(c.name) === norm(category)) : null;
  const hue = t.hue ?? parent?.hue ?? cat?.hue ?? null;
  const icon = t.icon ?? parent?.icon ?? cat?.icon ?? null;
  const byId = new Map(list.map((x) => [x.id, x]));
  // references inside a definition resolve to name, colour and icon only (never to their own definitions: no recursion)
  const ref = (rid) => {
    const r = byId.get(rid);
    if (!r) return null;
    const rp = r.parentId ? byId.get(r.parentId) : null;
    const rc = r.category ?? rp?.category ?? "";
    const rcat = rc ? (categories ?? []).find((c) => norm(c.name) === norm(rc)) : null;
    return { id: r.id, text: termLabel(r, mode), hue: r.hue ?? rp?.hue ?? rcat?.hue ?? null, icon: r.icon ?? rp?.icon ?? rcat?.icon ?? null, parent: null };
  };
  const parts = (def) => definitionParts(def, byId).map((p) => typeof p === "string" ? p : ref(p.id) ?? p);
  const def = t.definition ?? "";
  return {
    id: t.id, text: termLabel(t, mode), name: t.text, abbr: t.abbr ?? "", definition: def, definitionText: definitionText(def, byId, mode), definitionParts: parts(def),
    domain: t.domain ?? "", category, subcategory, hue, icon, level: t.level ?? 0, isGroup: isGroup(t),
    parent: parent ? { id: parent.id, text: termLabel(parent, mode), definition: parent.definition ?? "", definitionParts: parts(parent.definition) } : null
  };
}
export const resolveIn = (repo, id) => resolveTerm(termsOf(repo), categoriesOf(repo), id, termDisplayOf(repo));

/** Plain text of a term chip for search / export; unknown ids give null. */
export const termText = (repo, id) => {
  const t = termById(repo, id);
  return t ? termLabel(t, termDisplayOf(repo)) : null;
};

const cmp = (a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
/** Sort order of Terms: level ascending (lower first), then name, then domain. */
export const byLevelName = (a, b) => (a.level ?? 0) - (b.level ?? 0) || cmp(a.text, b.text) || cmp(a.domain ?? "", b.domain ?? "");
/**
 * Tree order: bases by level then name, each followed by its branches (level, then name), as [{ term, depth }].
 * A branch whose parent is missing is treated as a base. Pass `only` (a Set of ids) to keep just those.
 */
export function treeOrder(terms, only = null) {
  const list = (terms ?? []).filter((t) => !only || only.has(t.id));
  const ids = new Set(list.map((t) => t.id));
  const bases = list.filter((t) => !t.parentId || !ids.has(t.parentId)).sort(byLevelName);
  const out = [];
  for (const b of bases) {
    out.push({ term: b, depth: 0 });
    for (const c of list.filter((t) => t.parentId === b.id).sort(byLevelName)) out.push({ term: c, depth: 1 });
  }
  return out;
}

/**
 * Group for the management dialog: [{ category, subs: [{ sub, items: [{ term, depth }] }] }].
 * Category "" (uncategorised) goes last, subcategory "" first inside a category. A branch is grouped with its parent.
 */
export function groupTerms(terms, only = null) {
  const list = (terms ?? []).filter((t) => !only || only.has(t.id));
  const byId = new Map(list.map((t) => [t.id, t]));
  const where = (t) => {
    const p = t.parentId ? byId.get(t.parentId) : null;
    const category = t.category ?? p?.category ?? "";
    return [category, t.category ? t.subcategory ?? "" : p?.subcategory ?? ""];
  };
  // groups are keyed by the base term's place so a branch always sits under its parent
  const placeOf = (t) => where(t.parentId && byId.has(t.parentId) ? byId.get(t.parentId) : t);
  const cats = new Map();
  for (const t of list) {
    if (t.parentId && byId.has(t.parentId)) continue; // placed with its base
    const [c, s] = placeOf(t);
    if (!cats.has(c)) cats.set(c, new Map());
    const subs = cats.get(c);
    if (!subs.has(s)) subs.set(s, []);
    subs.get(s).push(t);
  }
  const catNames = [...cats.keys()].sort((a, b) => a === b ? 0 : a === "" ? 1 : b === "" ? -1 : cmp(a, b));
  return catNames.map((category) => {
    const subs = cats.get(category);
    const subNames = [...subs.keys()].sort((a, b) => a === b ? 0 : a === "" ? -1 : b === "" ? 1 : cmp(a, b));
    return {
      category,
      subs: subNames.map((sub) => ({ sub, items: treeOrder([...subs.get(sub), ...list.filter((t) => t.parentId && subs.get(sub).some((b) => b.id === t.parentId))]) }))
    };
  });
}

/** Does the term itself match a search (every word in its text, definition, category or subcategory)? */
export function termMatches(t, query, byId = null, mode = "full") {
  const words = norm(query).split(/\s+/).filter(Boolean);
  const def = byId ? definitionText(t.definition, byId, mode) : t.definition ?? "";
  const hay = norm(`${t.text} ${t.abbr ?? ""} ${t.domain ?? ""} ${def} ${t.category ?? ""} ${t.subcategory ?? ""}`);
  return words.every((w) => hay.includes(w));
}
/**
 * Ids to show for a search. A match on a branch also keeps its parent so the tree stays readable; use termMatches to
 * tell real hits from context.
 */
export function filterTerms(terms, query, mode = "full") {
  const list = terms ?? [];
  if (!norm(query)) return new Set(list.map((t) => t.id));
  const hit = new Set();
  const byId = new Map(list.map((t) => [t.id, t]));
  for (const t of list) {
    if (!termMatches(t, query, byId, mode)) continue;
    hit.add(t.id);
    if (t.parentId) hit.add(t.parentId);
  }
  return hit;
}

/** Existing distinct categories (and the subcategories of one), for suggestions. */
export const categoryNames = (terms) => [...new Set((terms ?? []).map((t) => t.category).filter(Boolean))].sort(cmp);
export const subcategoryNames = (terms, category) => [...new Set((terms ?? []).filter((t) => norm(t.category) === norm(category)).map((t) => t.subcategory).filter(Boolean))].sort(cmp);

/** Number of {{term:<id>}} chips in the given block lists; `withBranches` adds chips of the term's branches. */
export function countTermUsers(blockLists, terms, id, withBranches = false) {
  let n = countTokenUsers(blockLists, "term", id);
  if (withBranches) for (const c of childrenOf(terms, id)) n += countTokenUsers(blockLists, "term", c.id);
  return n;
}

/**
 * Remove a term. A base term with branches needs `branches`: "delete" removes them too, "keep" turns them into plain
 * terms (they keep what they inherited, so they look the same). Returns { terms, removed: [ids] }.
 */
export function deleteTerm(terms, id, branches = "keep", categories = []) {
  const list = Array.isArray(terms) ? terms : [];
  const kids = childrenOf(list, id);
  const removed = new Set([id]);
  if (branches === "delete") for (const c of kids) removed.add(c.id);
  const next = [];
  for (const t of list) {
    if (removed.has(t.id)) continue;
    if (t.parentId === id) {
      const r = resolveTerm(list, categories, t.id);
      const { parentId: _gone, ...rest } = t;
      const plain = { ...rest };
      if (r?.category && plain.category === undefined) plain.category = r.category;
      if (r?.category && plain.subcategory === undefined && r.subcategory) plain.subcategory = r.subcategory;
      if (plain.hue === undefined && r?.hue != null) plain.hue = r.hue;
      if (plain.icon === undefined && r?.icon) plain.icon = r.icon;
      next.push(plain);
    } else next.push(t);
  }
  // a deleted term leaves every group
  for (let i = 0; i < next.length; i++) {
    if (isGroup(next[i]) && next[i].members.some((m) => removed.has(m))) next[i] = { ...next[i], members: next[i].members.filter((m) => !removed.has(m)) };
  }
  return { terms: next, removed: [...removed] };
}

/** Rename a category everywhere (terms and defaults); an empty `to` clears it. */
export function renameCategory(terms, categories, from, to) {
  const f = norm(from);
  const name = oneLine(to, MAX_TERM_CAT);
  const nt = (terms ?? []).map((t) => {
    if (norm(t.category) !== f) return t;
    const { category: _c, subcategory: _s, ...rest } = t;
    return name ? { ...rest, category: name, ...t.subcategory ? { subcategory: t.subcategory } : {} } : rest;
  });
  const nc = (categories ?? []).map((c) => norm(c.name) === f ? { ...c, name } : c).filter((c) => c.name);
  return { terms: cleanTerms(nt), categories: cleanCategories(nc) };
}
