// Page property names and labels (ticket 035). Pure (no DOM, no store); Node imports it through the MCP server.
//
// A page property (a page's own "local" property, or a Linked / Global definition in repo.pageProps) has a NAME, an
// identifier like a column name: lowercase letters, digits and "_", not starting with a digit, at most 64 characters,
// unique ignoring case among the page's local properties (locals) or among the repository's definitions (a local may
// share its name with a definition: adoptLocals matches them by name and type). Its optional LABEL (free text, at most
// 80 characters) is what the page shows (pageProps.propLabel).
//
// Older data allowed any text as a name ("Due date"). migratePropNames() converts such names (toPropName), keeps the
// old text as the label (unless a label was already set), and rewrites what names properties by text: automatic-callout
// rules on pages and groups, and graph style rules. It is deterministic, idempotent and never changes `updatedAt`, so
// every device and the MCP server (withPropNames) produce the same names. Until every rule is rewritten, lookups by name
// also accept the label (propMatches / findProp; autoCallouts.propMap; graph node props).
import { uniqueName } from "./columnNames.js";

export const PROP_NAME_MAX = 64;
export const PROP_LABEL_MAX = 80;
export const PROP_NAME_RE = /^[a-z_][a-z0-9_]*$/;
/** The naming rule, as the property dialog and errors show it. */
export const PROP_NAME_RULE = "Lowercase letters (a–z), digits and _ only, not starting with a digit, at most 64 characters";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const lower = (s) => String(s ?? "").trim().toLowerCase();
const hasLabel = (p) => typeof p?.label === "string" && !!p.label.trim();
/** Is `name` a well-formed property name (shape only; uniqueness is checked against the list it lives in)? */
export const isPropName = (name) => typeof name === "string" && name.length <= PROP_NAME_MAX && PROP_NAME_RE.test(name);

/** A short stable code for a text (FNV-1a, base 36), so the same old name converts the same way everywhere. */
const code = (s) => {
  let h = 0x811c9dc5;
  for (const ch of s) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
};
/**
 * Text to a property name: accents stripped (é -> e), other non-ASCII characters dropped, lower case, every run of
 * other characters one "_", no "_" at either end, "p_" before a leading digit, at most 64 characters. Text with no
 * letter or digit left: prop_<code of the text, ignoring case> (other scripts, emoji; the same text gives the same
 * name on every page, so shared and local properties still pair up), or prop_<index+1> when it is empty.
 * toPropName(toPropName(x)) === toPropName(x).
 */
export function toPropName(text, index = 0) {
  const raw = String(text ?? "").trim();
  let s = raw.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (/^[0-9]/.test(s)) s = `p_${s}`;
  s = s.slice(0, PROP_NAME_MAX).replace(/_+$/, "");
  if (s) return s;
  return raw ? `prop_${code(raw.toLowerCase())}` : `prop_${(Number.isInteger(index) && index >= 0 ? index : 0) + 1}`;
}

/**
 * Why `name` cannot name a property among `list` (the page's locals, or the repository's definitions), excluding the
 * one with id `selfId`; null when it can.
 */
export function propNameProblem(name, list = [], selfId = null) {
  if (typeof name !== "string" || !name.trim()) return "Property name is required";
  if (name.length > PROP_NAME_MAX) return `Property name is too long (${PROP_NAME_MAX} characters at most)`;
  if (/^[0-9]/.test(name)) return "Property name cannot start with a digit";
  if (/[A-Z]/.test(name) && PROP_NAME_RE.test(name.toLowerCase())) return "Property names are lowercase";
  if (!PROP_NAME_RE.test(name)) return `Property name "${name}" is not valid: ${PROP_NAME_RULE} (no spaces). Put display text in the label`;
  const clash = (Array.isArray(list) ? list : []).find((p) => isObj(p) && p.id !== selfId && lower(p.name) === name.toLowerCase());
  if (clash) return `Another property is already named "${clash.name}" (names are unique, ignoring case)`;
  return null;
}

/**
 * Does `text` name the property `p`? Name or label ignoring case and outer spaces, or (text written before names were
 * converted, e.g. "Due date") its converted form equals the name.
 */
export function propMatches(p, text) {
  if (!isObj(p) || typeof text !== "string") return false;
  const t = lower(text);
  if (!t) return false;
  if (lower(p.name) === t || (hasLabel(p) && lower(p.label) === t)) return true;
  return !isPropName(text.trim()) && typeof p.name === "string" && p.name.toLowerCase() === toPropName(text);
}
/** The property of `list` that `text` names: exact name, name ignoring case, label ignoring case, then converted text. */
export function findProp(list, text) {
  const ps = (Array.isArray(list) ? list : []).filter(isObj);
  if (typeof text !== "string" || !text.trim()) return null;
  const t = lower(text);
  return ps.find((p) => p.name === text) ?? ps.find((p) => lower(p.name) === t) ?? ps.find((p) => hasLabel(p) && lower(p.label) === t)
    ?? (isPropName(text.trim()) ? null : ps.find((p) => typeof p.name === "string" && p.name.toLowerCase() === toPropName(text)) ?? null);
}

// ---------- the migration ----------

/**
 * New names for a list of properties: Map(index -> new name) for every object entry whose name is not valid or repeats
 * an earlier one (ignoring case). Valid, unique names are reserved first, so a converted name never takes one of them.
 * `skip(p)` leaves entries out (shared-value entries of a page). `want` = Map(index -> name) reserves names before
 * anything else (a local that a Global definition adopts keeps pairing with it under the definition's new name).
 */
export function planPropNames(list, skip = () => false, want = null) {
  const items = Array.isArray(list) ? list : [];
  const taken = new Set();
  const bad = [];
  const out = new Map();
  const reserved = new Set();
  for (const [i, name] of want ?? []) {
    if (!isObj(items[i]) || skip(items[i]) || !isPropName(name) || taken.has(name)) continue;
    taken.add(name);
    reserved.add(i);
    if (items[i].name !== name) out.set(i, name);
  }
  let k = 0;
  items.forEach((p, i) => {
    if (!isObj(p) || skip(p)) return;
    const pos = k++;
    if (reserved.has(i)) return;
    if (isPropName(p.name) && !taken.has(p.name)) taken.add(p.name);
    else bad.push([i, pos]);
  });
  for (const [i, pos] of bad) {
    const name = uniqueName(toPropName(items[i].name, pos), taken);
    taken.add(name);
    out.set(i, name);
  }
  return out;
}
const isEntry = (p) => isObj(p) && p.repo === true;
/** Do shared properties apply to this page (repoProps.appliesTo, repeated here so this module imports nothing of the app)? */
const appliesTo = (page) => isObj(page) && page.type !== "repo" && page.type !== "sync" && !page.dbId;

/** Indexes the page list once: repoOf(page) as constants.findRepo resolves it (parent chain, else the first live repository). */
function indexPages(list) {
  const byId = new Map(list.map((p) => [p.id, p]));
  // the app's findRepo falls back to the first live repository of listPages() (oldest first): the same here, whatever the list order
  const firstLive = list.filter((p) => p.type === "repo" && !p.trashedAt).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || String(a.id).localeCompare(String(b.id)))[0] ?? null;
  const memo = new Map();
  const repoOf = (page) => {
    if (memo.has(page.id)) return memo.get(page.id);
    let r = firstLive;
    let p = page;
    for (let n = 0; p && n < 100; n++, p = byId.get(p.parentId)) {
      if (p.type === "repo") {
        r = p.trashedAt ? null : p;
        break;
      }
    }
    memo.set(page.id, r);
    return r;
  };
  return { byId, repoOf };
}
const TYPES = new Set(["text", "number", "date", "select", "multi", "checkbox", "url", "page"]);
const typeOf = (p) => (TYPES.has(p?.type) ? p.type : "text");
/**
 * The locals of `page` that Global definitions adopt by name and type (repoProps.ownFor / adoptLocals, read on the
 * names as they are now): Map(local index -> definition id).
 */
function adoptedLocals(page, defs) {
  const out = new Map();
  const own = Array.isArray(page.props) ? page.props : [];
  const used = new Set();
  const seen = new Set();
  for (const d of defs) {
    if (!isObj(d) || seen.has(d.id)) continue;
    seen.add(d.id);
    let i = own.findIndex((p, k) => isObj(p) && p.id === d.id && !used.has(k));
    if (i < 0 && d.scope !== "linked") i = own.findIndex((p, k) => isObj(p) && !p.repo && !used.has(k) && lower(p.name) === lower(d.name) && typeOf(p) === typeOf(d));
    if (i < 0) continue;
    used.add(i);
    if (!own[i].repo && own[i].id !== d.id) out.set(i, d.id);
  }
  return out;
}
/** A renamed property: the new name, and the old text kept as the label unless it already has one. Mutates `p`. */
function rename(p, to) {
  const old = typeof p.name === "string" ? p.name.trim() : "";
  p.name = to;
  if (!hasLabel(p) && old) p.label = old.slice(0, PROP_LABEL_MAX).trim();
  if (hasLabel(p) && p.label.trim() === to) delete p.label;
}
/** The definitions of a repository page, by id (the copy wins when there is one). */
const defsById = (repo) => new Map((Array.isArray(repo?.pageProps) ? repo.pageProps : []).filter(isObj).map((d) => [d.id, d]));

/** Does the page need migratePropNames (its locals, its definitions or a shared-value entry has a name to convert)? */
function pagePending(p) {
  if (!isObj(p)) return false;
  if (p.type === "repo" && Array.isArray(p.pageProps) && planPropNames(p.pageProps).size) return true;
  if (!Array.isArray(p.props)) return false;
  return planPropNames(p.props, isEntry).size > 0 || p.props.some((e) => isEntry(e) && !isPropName(e.name));
}
/** Does any page of the list need migratePropNames? (Cheap check for every read.) */
export const propNamesPending = (pages) => Array.isArray(pages) && pages.some(pagePending);

const clone = (v) => JSON.parse(JSON.stringify(v));

/**
 * Converts the property names of every page and repository that needs it, and rewrites what refers to them by text.
 * Pure: the input is not changed; `updatedAt` is never touched. Returns copies of every page that changed, repository
 * pages last (save in this order; a partly saved migration still reads right: shared-value entries' names are copies,
 * and rules also find a property by its label).
 *  - Local props (page.props without `repo: true`): invalid or repeated names (ignoring case) get toPropName, made unique
 *    among the page's own locals only (a local "Due date" and a Global "Due date" both become due_date, so adoptLocals
 *    still pairs them).
 *  - Definitions (repo.pageProps): the same, unique per repository.
 *  - Renamed properties keep the old text as `label`, unless they already had one.
 *  - Shared-value entries (`repo: true`): when their name is not valid or their definition was renamed, they copy the
 *    definition's name and label; an entry without a definition gets toPropName.
 *  - Rules, in every repository where something was renamed (findRepo scope): automatic-callout rules of the pages
 *    (not databases or row templates: their rules name columns) and of repo.groups, and repo.graphRules. A rule's
 *    property text that is not a valid name is rewritten when it resolves to exactly one name in that repository
 *    (properties by label or converted text, columns by name or label); otherwise it is left (it still finds the
 *    property by its label).
 */
export function migratePropNames(pages) {
  const list = Array.isArray(pages) ? pages.filter(isObj) : [];
  if (!propNamesPending(list)) return [];
  const { repoOf } = indexPages(list);
  const out = new Map();
  const copyOf = (p) => {
    if (!out.has(p.id)) out.set(p.id, clone(p));
    return out.get(p.id);
  };
  const cur = (p) => out.get(p.id) ?? p;
  const touched = new Set(); // repo ids (or "" = no repository) where a name changed
  const renamedDefs = new Map(); // repoId -> Set(def id)
  const olds = []; // { key, from, to }: what was renamed in this run (rules may name the old text)
  // 1. definitions
  for (const p of list) {
    if (p.type !== "repo" || !Array.isArray(p.pageProps)) continue;
    const plan = planPropNames(p.pageProps);
    if (!plan.size) continue;
    const c = copyOf(p);
    const ids = new Set();
    for (const [i, to] of plan) {
      olds.push({ key: p.id, from: c.pageProps[i].name, to });
      rename(c.pageProps[i], to);
      ids.add(c.pageProps[i].id);
    }
    renamedDefs.set(p.id, ids);
    touched.add(p.id);
  }
  // 2. page props: locals, then shared-value entries
  for (const p of list) {
    if (!Array.isArray(p.props)) continue;
    const repo = repoOf(p);
    const defs = appliesTo(p) && repo ? defsById(cur(repo)) : new Map();
    // a local that a Global definition adopts (by its old name and type) takes the definition's new name first
    const want = new Map();
    if (defs.size) for (const [i, id] of adoptedLocals(p, repo.pageProps)) if (isPropName(defs.get(id)?.name)) want.set(i, defs.get(id).name);
    const plan = planPropNames(p.props, isEntry, want);
    const renamed = repo ? renamedDefs.get(repo.id) : null;
    const entryFix = [];
    p.props.forEach((e, i) => {
      if (!isEntry(e)) return;
      const def = defs.get(e.id);
      if (def && (!isPropName(e.name) || renamed?.has(e.id))) {
        if (e.name !== def.name || (e.label ?? null) !== (hasLabel(def) ? def.label : null)) entryFix.push([i, def]);
      } else if (!def && !isPropName(e.name)) entryFix.push([i, null]);
    });
    if (!plan.size && !entryFix.length) continue;
    const c = copyOf(p);
    for (const [i, to] of plan) {
      olds.push({ key: repo?.id ?? "", from: c.props[i].name, to });
      rename(c.props[i], to);
    }
    for (const [i, def] of entryFix) {
      const e = c.props[i];
      if (!def) rename(e, toPropName(e.name, i));
      else {
        e.name = def.name;
        if (hasLabel(def)) e.label = def.label;
        else delete e.label;
      }
    }
    if (plan.size || entryFix.some(([, d]) => !d)) touched.add(repo?.id ?? "");
  }
  // 3. rules naming properties by text
  if (touched.size) rewriteRules(list, out, copyOf, repoOf, touched, (key) => nameIndex(list, cur, repoOf, key, olds));
  const isRepo = (p) => p.type === "repo";
  return [...out.values()].sort((a, b) => (isRepo(a) ? 1 : 0) - (isRepo(b) ? 1 : 0));
}

/** The names a repository's text can resolve to: Map(lower text -> Set(name)) for labels / column names and labels, and all names. */
function nameIndex(list, cur, repoOf, key, olds = []) {
  const byName = new Map(); // tier 1: what a property or column was called (old names of this run, current names, column names)
  const byLabel = new Map(); // tier 2: labels
  const names = new Set(); // tier 3: converted text equal to a name
  const add = (m, text, name) => {
    const t = lower(text);
    if (!t || !name) return;
    (m.get(t) ?? m.set(t, new Set()).get(t)).add(name);
  };
  for (const o of olds) if (o.key === key) add(byName, o.from, o.to);
  const prop = (p) => {
    if (!isObj(p) || typeof p.name !== "string") return;
    names.add(p.name.toLowerCase());
    add(byName, p.name, p.name.toLowerCase());
    if (hasLabel(p)) add(byLabel, p.label, p.name.toLowerCase());
  };
  for (const raw of list) {
    const p = cur(raw);
    if (p.type === "repo" && (p.id === key)) for (const d of Array.isArray(p.pageProps) ? p.pageProps : []) prop(d);
    if ((repoOf(raw)?.id ?? "") !== key) continue;
    for (const e of Array.isArray(p.props) ? p.props : []) if (!isEntry(e)) prop(e);
    if (p.type === "database" && !p.sourceId && Array.isArray(p.columns)) {
      for (const c of p.columns) {
        if (!isObj(c) || typeof c.name !== "string" || !c.name.trim()) continue;
        const n = isPropName(c.name.toLowerCase()) ? c.name.toLowerCase() : toPropName(c.name);
        names.add(n);
        add(byName, c.name, n);
        if (hasLabel(c)) add(byLabel, c.label, n);
      }
    }
  }
  /**
   * The one name `text` resolves to, or null (valid names, nothing found or more than one answer are left alone). The
   * first tier with an answer decides: names (old and current, ignoring case), then labels, then the converted text.
   */
  return (text) => {
    if (typeof text !== "string" || !text.trim() || isPropName(text.trim())) return null;
    const conv = toPropName(text);
    for (const hits of [byName.get(lower(text)), byLabel.get(lower(text)), names.has(conv) ? new Set([conv]) : null]) {
      if (hits?.size) return hits.size === 1 ? [...hits][0] : null;
    }
    return null;
  };
}
/** Rewrites rule property texts (callout rules: `when.prop`; graph rules: `when[].prop`) with `resolve`. Returns a new list or null. */
function followRules(rules, resolve, graph = false) {
  if (!Array.isArray(rules)) return null;
  let changed = false;
  const one = (c) => {
    if (!isObj(c) || typeof c.prop !== "string") return c;
    const n = resolve(c.prop);
    if (n == null || n === c.prop) return c;
    changed = true;
    return { ...c, prop: n };
  };
  const next = rules.map((r) => {
    if (!isObj(r) || r.when == null) return r;
    if (!graph) {
      const w = one(r.when);
      return w === r.when ? r : { ...r, when: w };
    }
    const before = r.when;
    const when = Array.isArray(before) ? before.map(one) : one(before);
    return when === before || (Array.isArray(when) && when.every((x, i) => x === before[i])) ? r : { ...r, when };
  });
  return changed ? next : null;
}
/** Callout, group and graph rules of the repositories in `keys`, rewritten with each repository's name index. */
function rewriteRules(list, out, copyOf, repoOf, keys, resolverFor = null) {
  const cur = (p) => out.get(p.id) ?? p;
  for (const key of keys) {
    const resolve = resolverFor(key);
    for (const raw of list) {
      if ((repoOf(raw)?.id ?? "") !== key && raw.id !== key) continue;
      if (raw.type === "database" || raw.templateFor || raw.type === "sync") continue; // database and row-template rules name columns
      const next = followRules(cur(raw).autoCallouts, resolve);
      if (next) copyOf(raw).autoCallouts = next;
    }
    const repo = key ? list.find((p) => p.id === key) : null;
    if (!repo) continue;
    const groups = cur(repo).groups;
    if (Array.isArray(groups)) {
      const g2 = groups.map((g) => {
        const next = isObj(g) ? followRules(g.autoCallouts, resolve) : null;
        return next ? { ...g, autoCallouts: next } : g;
      });
      if (g2.some((g, i) => g !== groups[i])) copyOf(repo).groups = g2;
    }
    // graph rules match exactly, and row nodes are keyed by the exact column name and label: leave a text a column uses
    const colExact = new Set();
    for (const raw of list) {
      const p = cur(raw);
      if ((repoOf(raw)?.id ?? "") !== key || p.type !== "database" || !Array.isArray(p.columns)) continue;
      for (const c of p.columns) if (isObj(c)) for (const t of [c.name, c.label]) if (typeof t === "string" && t.trim()) colExact.add(t.trim());
    }
    const graph = followRules(cur(repo).graphRules, (t) => (colExact.has(String(t).trim()) ? null : resolve(t)), true);
    if (graph) copyOf(repo).graphRules = graph;
  }
}

/** The page list with migratePropNames applied (unchanged pages kept as they are), for readers that do not save (MCP). */
export function withPropNames(pages) {
  const changed = migratePropNames(pages);
  if (!changed.length) return pages;
  const next = new Map(changed.map((p) => [p.id, p]));
  return pages.map((p) => next.get(p?.id) ?? p);
}

/**
 * Renames properties and everything that names them by text (a property dialog rename, a mass "rename property").
 * `renames` = [{ scope: "page", pageId, from, to } | { scope: "repo", repoId, from, to }]:
 *  - "page": the local props of page `pageId` named `from` (ignoring case) are renamed to `to`;
 *  - "repo": the definitions of repository `repoId` named `from` are renamed, with their shared-value entries' name copies.
 * Labels are kept. Then, in each affected repository, callout rules of its pages (not databases / row templates), of its
 * groups and its graph rules that name `from` (ignoring case) follow, but only when no property or column of the
 * repository still answers to `from` after the renames. `to` should be a valid name (propNameProblem); `pages` = every
 * page as stored. Pure. Returns changed copies (repository pages last).
 */
export function followPropRenames(pages, renames) {
  const list = Array.isArray(pages) ? pages.filter(isObj) : [];
  const { byId, repoOf } = indexPages(list);
  const out = new Map();
  const copyOf = (p) => {
    if (!out.has(p.id)) out.set(p.id, clone(p));
    return out.get(p.id);
  };
  const cur = (p) => out.get(p.id) ?? p;
  const perRepo = new Map(); // key -> Map(lower from -> to | null when two renames disagree)
  const note = (key, from, to) => {
    const m = perRepo.get(key) ?? perRepo.set(key, new Map()).get(key);
    const k = lower(from);
    m.set(k, m.has(k) && m.get(k) !== to ? null : to);
  };
  for (const r of Array.isArray(renames) ? renames : []) {
    if (!isObj(r) || typeof r.from !== "string" || typeof r.to !== "string" || !r.from.trim() || !r.to.trim() || lower(r.from) === lower(r.to) && r.from === r.to) continue;
    if (r.scope === "page") {
      const p = byId.get(r.pageId);
      if (!p || !Array.isArray(p.props)) continue;
      const hit = cur(p).props.map((e, i) => (isObj(e) && !isEntry(e) && lower(e.name) === lower(r.from) && e.name !== r.to ? i : -1)).filter((i) => i >= 0);
      if (hit.length) {
        const c = copyOf(p);
        for (const i of hit) c.props[i].name = r.to;
      }
      note(repoOf(p)?.id ?? "", r.from, r.to);
    } else if (r.scope === "repo") {
      const repo = byId.get(r.repoId);
      if (!repo || repo.type !== "repo") continue;
      const ids = new Set();
      (cur(repo).pageProps ?? []).forEach((d, i) => {
        if (!isObj(d) || lower(d.name) !== lower(r.from)) return;
        ids.add(d.id);
        if (d.name !== r.to) copyOf(repo).pageProps[i].name = r.to;
      });
      if (ids.size) {
        for (const p of list) {
          if (!appliesTo(p) || repoOf(p)?.id !== repo.id || !Array.isArray(p.props)) continue;
          const hit = cur(p).props.map((e, i) => (isEntry(e) && ids.has(e.id) && e.name !== r.to ? i : -1)).filter((i) => i >= 0);
          if (hit.length) {
            const c = copyOf(p);
            for (const i of hit) c.props[i].name = r.to;
          }
        }
      }
      note(repo.id, r.from, r.to);
    }
  }
  // rules follow where nothing still answers to the old name
  const resolverFor = (key) => {
    const m = perRepo.get(key);
    const still = new Set();
    for (const raw of list) {
      const p = cur(raw);
      if (p.type === "repo" && p.id === key) for (const d of Array.isArray(p.pageProps) ? p.pageProps : []) if (isObj(d)) still.add(lower(d.name));
      if ((repoOf(raw)?.id ?? "") !== key) continue;
      for (const e of Array.isArray(p.props) ? p.props : []) if (isObj(e) && !isEntry(e)) still.add(lower(e.name));
      if (p.type === "database" && Array.isArray(p.columns)) for (const c of p.columns) if (isObj(c)) {
        still.add(lower(c.name));
        if (hasLabel(c)) still.add(lower(c.label));
      }
    }
    return (text) => {
      const k = lower(text);
      const to = m.get(k);
      return to == null || still.has(k) ? null : to;
    };
  };
  rewriteRules(list, out, copyOf, repoOf, [...perRepo.keys()], resolverFor);
  const isRepo = (p) => p.type === "repo";
  return [...out.values()].sort((a, b) => (isRepo(a) ? 1 : 0) - (isRepo(b) ? 1 : 0));
}
