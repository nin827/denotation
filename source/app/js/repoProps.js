// Repo-wide page properties. Pure (no DOM, no store).
//
// repo.pageProps = [{ id, name, type, options?, scope }]   the shared DEFINITIONS (name, type, options, order), on the repository page.
//   scope "repo"   : every plain page shows the property (repo-wide).
//   scope "linked" : only pages whose own props hold an entry with that id show it (shared by some pages).
// Page-only ("local") properties stay the default and are not in the repo at all.
// page.props     = [{ id, name, type, value, options?, repo?: true }]
//                  the page's own props. An entry with `repo: true` only holds this page's VALUE for the repo-wide property with
//                  the same id (its name / type / options are copies, ignored while the definition exists). Entries without
//                  the flag are local properties.
//
// effectiveProps(page, repo) = the definitions (repo order, each with this page's value or empty) followed by the local props.
// Editing a definition touches only `repo.pageProps`; every page reflects it on its next read. A page entry whose id has no
// definition any more (property removed or unmarked) is ignored, and dropped on the page's next save (cleanOwn).
import { newId } from "./ids.js";
import { cleanProp, convertProp, remapPropOptions, hasOptions, defaultFor, PROPS_MAX } from "./pageProps.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const lower = (s) => String(s ?? "").trim().toLowerCase();

/** Do repo-wide properties apply to this page? Plain pages and databases only: not rows, the repository page or sync pages. */
export const appliesTo = (page) => isObj(page) && page.type !== "repo" && page.type !== "sync" && !page.dbId;

/** A definition cleaned: { id, name, type, options? } (no value). */
export function cleanDef(p) {
  const c = cleanProp(isObj(p) ? { ...p, value: null, repo: false } : null);
  if (!c) return null;
  delete c.value;
  delete c.repo;
  c.scope = p.scope === "linked" ? "linked" : "repo";
  return c;
}
const memo = new WeakMap();
/** The repository's definitions, cleaned (unique ids, at most PROPS_MAX). Never throws on bad data. */
export function repoDefs(repo) {
  const list = repo?.pageProps;
  if (!Array.isArray(list) || !list.length) return [];
  const hit = memo.get(list);
  if (hit && hit.n === list.length) return hit.defs;
  const defs = [];
  const seen = new Set();
  for (const raw of list) {
    const d = cleanDef(raw);
    if (!d || seen.has(d.id)) continue;
    seen.add(d.id);
    defs.push(d);
    if (defs.length >= PROPS_MAX) break;
  }
  memo.set(list, { n: list.length, defs });
  return defs;
}
/** Stores definitions on the repository (replaces the list; removes the field when empty). Mutates `repo`. */
export function setDefs(repo, defs) {
  const next = (Array.isArray(defs) ? defs : []).map(cleanDef).filter(Boolean).slice(0, PROPS_MAX);
  if (next.length) repo.pageProps = next;
  else delete repo.pageProps;
  return repo;
}

/** A page's own value entry for a definition, found by id, else (not yet adopted) a local prop with the same name and type. */
function ownFor(def, own, used) {
  let e = own.find((p) => isObj(p) && p.id === def.id && !used.has(p));
  if (!e && def.scope === "repo") e = own.find((p) => isObj(p) && !p.repo && !used.has(p) && lower(p.name) === lower(def.name) && p.type === def.type);
  return e;
}
/** The value of a page's entry read as the definition's type (a retyped property converts what still fits). */
function valueFor(def, entry) {
  if (!entry) return { value: defaultFor(def.type), options: def.options };
  const e = entry.type === def.type ? entry : convertProp(entry, def.type);
  return { value: e.value, options: def.options, entry: e };
}
/**
 * The properties a page shows and exports: repo-wide definitions (repo order, each with the page's value or empty, marked
 * `repoWide: true`) then the page's local props (the same objects as `page.props`). A local prop with the same name and
 * type as a definition counts as the page's value of it (see adoptLocals). Without a repository it is just the local props.
 */
export function effectiveProps(page, repo) {
  const own = isObj(page) && Array.isArray(page.props) ? page.props : [];
  const defs = appliesTo(page) ? repoDefs(repo) : [];
  if (!defs.length) return own.some((p) => isObj(p) && p.repo) ? own.filter((p) => !(isObj(p) && p.repo)) : own;
  const used = new Set();
  const out = [];
  for (const def of defs) {
    const entry = ownFor(def, own, used);
    if (entry) used.add(entry);
    else if (def.scope === "linked") continue; // linked: only the pages that hold an entry show it
    const { value } = valueFor(def, entry);
    const c = cleanProp({ id: def.id, name: def.name, type: def.type, options: def.options, label: def.label, icon: def.icon, iconColor: def.iconColor, value });
    c.repoWide = true;
    c.scope = def.scope;
    out.push(c);
  }
  for (const p of own) if (isObj(p) && !p.repo && !used.has(p)) out.push(p);
  return out;
}

/** Is this effective property shared through the repository (repo-wide or linked)? */
export const isRepoWide = (p) => !!p && p.repoWide === true;
export const isLinked = (p) => isRepoWide(p) && p.scope === "linked";
/** How many of `pages` hold a value entry of the property `id` (the pages a linked property is shared with). */
export const linkedCount = (pages, id) => (Array.isArray(pages) ? pages : []).filter((p) => isObj(p) && Array.isArray(p.props) && p.props.some((e) => isObj(e) && e.repo && e.id === id)).length;

/**
 * Lazy tidy-up when a page is opened or saved: local props that match a definition by name and type take the shared id
 * (and the repo flag), so their value is kept. Reading is already correct without it (effectiveProps); doing it lazily
 * avoids rewriting every page of the repository at the moment a property is marked. Mutates `page`; true when changed.
 */
export function adoptLocals(page, repo) {
  if (!appliesTo(page) || !Array.isArray(page.props)) return false;
  const defs = repoDefs(repo);
  if (!defs.length) return false;
  let changed = false;
  const used = new Set();
  for (const def of defs) {
    const e = ownFor(def, page.props, used);
    if (!e) continue;
    used.add(e);
    if (e.id !== def.id || !e.repo) {
      // keep ids unique: another entry that already has the shared id would clash
      const clash = page.props.find((p) => p !== e && isObj(p) && p.id === def.id);
      if (clash) continue;
      e.id = def.id;
      e.repo = true;
      changed = true;
    }
  }
  return changed;
}
/** Drops value entries whose definition is gone, and refreshes the entries' name / type copies. Mutates `page`; true when changed. */
export function cleanOwn(page, repo) {
  if (!isObj(page) || !Array.isArray(page.props)) return false;
  const ids = new Set(appliesTo(page) ? repoDefs(repo).map((d) => d.id) : []);
  const keep = page.props.filter((p) => !(isObj(p) && p.repo && !ids.has(p.id)));
  if (keep.length === page.props.length) return false;
  if (keep.length) page.props = keep;
  else delete page.props;
  return true;
}

/** Writes this page's value of a repo-wide property (creates the page's entry when needed). Mutates `page`. */
export function setValue(page, def, value, options = null) {
  const list = (page.props ??= []);
  const i = list.findIndex((p) => isObj(p) && p.id === def.id);
  // name and label are copies of the definition's (ignored while it exists; links.js reads them from the raw entry)
  const base = { id: def.id, name: def.name, label: def.label, type: def.type, options: options ?? def.options ?? [], value, repo: true };
  const c = cleanProp(base);
  if (i >= 0) list[i] = c;
  else list.push(c);
  return c;
}

// ----- editing the definitions (each returns the new list; nothing is mutated) -----
/** Marks a property repo-wide: its definition is appended; the page keeps its value (entry flagged). Returns { defs, prop }. */
export function markRepoWide(page, defs, prop, scope = "repo") {
  const d = cleanDef({ ...prop, scope });
  const next = defs.filter((x) => x.id !== d.id);
  next.push(d);
  const list = (page.props ??= []);
  const i = list.findIndex((p) => isObj(p) && p.id === d.id);
  const entry = cleanProp({ ...d, value: prop.value, repo: true });
  if (i >= 0) list[i] = entry;
  else list.push(entry);
  return next.slice(0, PROPS_MAX);
}
/** Back to a page-only property: the definition leaves the list; this page's entry becomes a local prop. Other pages lose it. */
export function unmarkRepoWide(page, defs, id) {
  const def = defs.find((d) => d.id === id);
  if (def && Array.isArray(page.props)) {
    const i = page.props.findIndex((p) => isObj(p) && p.id === id);
    const prev = i >= 0 ? page.props[i] : null;
    const { value } = valueFor(def, prev);
    const local = cleanProp({ id, name: def.name, type: def.type, options: def.options, label: def.label, icon: def.icon, iconColor: def.iconColor, value });
    if (i >= 0) page.props[i] = local;
    else page.props.push(local);
  } else if (def) (page.props ??= []).push(cleanProp({ ...def, value: defaultFor(def.type) }));
  return defs.filter((d) => d.id !== id);
}
/** A definition edited (rename, retype, options, scope): `next` is the cleaned property from the dialog. Order is kept. */
export function editDef(defs, id, next, scope = null) {
  const d = cleanDef({ ...next, id, scope: scope ?? defs.find((x) => x.id === id)?.scope });
  return defs.map((x) => (x.id === id ? d : x));
}
/** Removes a definition. Pages' values for it are ignored from now on. */
export const removeDef = (defs, id) => defs.filter((d) => d.id !== id);
/** Moves a definition by `d` places. */
export function moveDef(defs, id, d) {
  const i = defs.findIndex((x) => x.id === id);
  const j = i + d;
  if (i < 0 || j < 0 || j >= defs.length) return defs;
  const out = [...defs];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
/**
 * An option edit (see choice.js: renamed / cleared options) applied to this page's value of a definition. Other pages are
 * not rewritten: a value that is no longer an option stays visible as a page-local option (cleanProp), so nothing is lost.
 */
export function remapOwnValue(page, def, edit) {
  const i = Array.isArray(page.props) ? page.props.findIndex((p) => isObj(p) && p.id === def.id) : -1;
  if (i < 0 || !hasOptions(def.type)) return;
  const e = page.props[i];
  const read = e.type === def.type ? e : convertProp(e, def.type);
  page.props[i] = cleanProp({ ...remapPropOptions(read, edit), repo: true });
}

const copyOf = (p, id) => cleanProp({ id, name: p.name, type: p.type, options: p.options, label: p.label, icon: p.icon, iconColor: p.iconColor, value: p.value });
const newEntryId = () => newId();
/** Is there already a definition or prop with this name (case-insensitive) among `names`? */
const clashes = (names, name) => names.some((n) => lower(n) === lower(name));

/**
 * Properties for a duplicate of `src`. Sets `copy.props` and returns the new definitions (`src` may change too: in "unique"
 * mode its local props become linked definitions shared by both pages). Values are copied either way.
 *  - "unique": local props are promoted to linked definitions (same ids on both pages); linked and repo-wide stay shared.
 *  - "break" : the copy gets its own page-only props with new ids; repo-wide ones stay repo-wide by nature.
 * A prop that cannot be promoted (name clash with a definition, too many definitions) is copied as an independent one.
 */
export function duplicateProps(src, copy, repo, defs, mode = "break") {
  const list = effectiveProps(src, repo);
  const out = [];
  let next = defs;
  const names = () => [...next.map((d) => d.name)];
  for (const p of list) {
    const def = p.repoWide ? next.find((d) => d.id === p.id) : null;
    if (def && (def.scope === "repo" || mode === "unique")) out.push(cleanProp({ ...p, repo: true }));
    else if (def) out.push(copyOf(p, newEntryId())); // linked + break: an independent copy
    else if (mode === "unique" && next.length < PROPS_MAX && !clashes(names(), p.name)) {
      next = [...next, cleanDef({ ...p, scope: "linked" })];
      p.repo = true; // the source's own entry now holds a value of the shared definition
      out.push(cleanProp({ ...p, repo: true }));
    } else out.push(copyOf(p, newEntryId()));
  }
  if (out.length) copy.props = out.slice(0, PROPS_MAX);
  else delete copy.props;
  return next;
}

/**
 * Copies one property of `src` (an effective prop) onto `target`, value included. mode "unique" shares it (linked: same id on
 * both pages; a local source is promoted), "break" gives the target an independent copy with a new id. Returns
 * { status: "ok" | "exists" | "clash" | "full" | "repo", defs }:
 *  exists = the target already has that linked property (left alone); clash = another property with the same name;
 *  full = the target is at PROPS_MAX; repo = repo-wide, every page has it already. Nothing is mutated unless status is "ok".
 */
export function copyPropTo(src, prop, target, repo, defs, mode = "break") {
  const def = prop.repoWide ? defs.find((d) => d.id === prop.id) : null;
  if (def?.scope === "repo") return { status: "repo", defs };
  const there = effectiveProps(target, repo);
  if (there.some((p) => p.id === prop.id)) return { status: "exists", defs };
  if (there.length >= PROPS_MAX) return { status: "full", defs };
  if (clashes(there.map((p) => p.name), prop.name)) return { status: "clash", defs };
  let next = defs;
  const list = (target.props ??= []);
  if (mode === "unique") {
    if (!def) {
      if (defs.length >= PROPS_MAX || clashes(defs.map((d) => d.name), prop.name)) return { status: "clash", defs };
      next = [...defs, cleanDef({ ...prop, scope: "linked" })];
      prop.repo = true;
    }
    list.push(cleanProp({ ...prop, repo: true }));
  } else list.push(copyOf(prop, newEntryId()));
  return { status: "ok", defs: next };
}
