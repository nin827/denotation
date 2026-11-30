// Mass property change for a set of pages (a folder or a group). Pure: nothing is mutated, changed copies are returned.
//
// spec = { name, type, mode: "set" | "remove", overwrite?: boolean, value?, options? }
//   set    : writes `value` into the property called `name` (case-insensitive) on every page; a page without it gets a
//            page-only property (a Global property already has a value slot on every page; a Linked one is written
//            only on the pages that hold it). overwrite false = only where the current value is empty.
//   remove : takes the page's own entry away (a Global property is cleared on the page, its definition stays).
// Locked pages are never changed. A page whose property of that name has another type is left alone.
import { effectiveProps, repoDefs, setValue, appliesTo, cleanOwn, editDef, setDefs } from "./repoProps.js";
import { cleanProp, cleanValue, convertProp, hasOptions, defaultFor, PROPS_MAX } from "./pageProps.js";
import { LABEL_MAX } from "./columnNames.js";
import { toPropName, propNameProblem as nameProblem, propMatches } from "./propNames.js";

const lower = (s) => String(s ?? "").trim().toLowerCase();
const isEmptyValue = (v) => v == null || v === "" || v === false || (Array.isArray(v) && v.length === 0);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Property names (with type) found on `pages`, for the picker: [{ name, type }] without duplicates (first type wins). */
export function propChoices(pages, repo) {
  const seen = new Map();
  for (const p of pages ?? []) {
    for (const e of effectiveProps(p, repo)) {
      const k = lower(e.name);
      if (k && !seen.has(k)) seen.set(k, { name: e.name, type: e.type, options: e.options ?? [], scope: e.repoWide ? e.scope : null, label: e.label ?? "", icon: e.icon ?? null, iconColor: e.iconColor ?? null });
    }
  }
  return [...seen.values()];
}

/**
 * Plans (and computes) the change for one page. Returns { page, status, next? } with status
 * "change" (next = the changed copy), "same" (nothing to do), "has" (only-where-empty and it has a value), "locked",
 * "type" (same name, other type), "full" (too many properties) or "not-shared" (a linked property the page does not hold).
 */
function one(page, repo, spec, defs) {
  const eff = effectiveProps(page, repo);
  const cur = eff.find((e) => lower(e.name) === lower(spec.name)) ?? eff.find((e) => propMatches(e, spec.name));
  const next = structuredClone(page);
  let changed = false;
  if (spec.mode === "remove") {
    if (!cur) return { page, status: "same" };
    if (cur.repoWide) {
      const before = next.props?.length ?? 0;
      if (Array.isArray(next.props)) next.props = next.props.filter((e) => !(e && e.id === cur.id));
      changed = (next.props?.length ?? 0) !== before;
      if (next.props && !next.props.length) delete next.props;
    } else {
      const i = (page.props ?? []).indexOf(cur);
      if (i >= 0) {
        next.props.splice(i, 1);
        if (!next.props.length) delete next.props;
        changed = true;
      }
    }
  } else {
    if (cur && cur.type !== spec.type) return { page, status: "type" };
    if (cur && !spec.overwrite && !isEmptyValue(cur.value)) return { page, status: "has" };
    const options = hasOptions(spec.type) ? [...new Set([...(cur?.options ?? []), ...(spec.options ?? [])])] : [];
    const value = cleanValue(spec.type, spec.value, options.concat(hasOptions(spec.type) ? [].concat(spec.value ?? []).filter((v) => v != null).map(String) : []));
    if (cur?.repoWide) {
      if (same(cur.value, value)) return { page, status: "same" };
      const def = defs.find((d) => d.id === cur.id);
      if (!def) return { page, status: "same" };
      setValue(next, def, value, def.options);
      changed = true;
    } else if (cur) {
      if (same(cur.value, value)) return { page, status: "same" };
      const i = (page.props ?? []).indexOf(cur);
      if (i < 0) return { page, status: "same" };
      next.props[i] = cleanProp({ ...cur, options: hasOptions(spec.type) ? options : cur.options, value });
      changed = true;
    } else {
      if (defs.some((d) => lower(d.name) === lower(spec.name))) return { page, status: "not-shared" }; // a linked property this page does not hold
      if ((page.props ?? []).length >= PROPS_MAX) return { page, status: "full" };
      if (same(value, defaultFor(spec.type))) return { page, status: "same" }; // nothing to write
      const name = nameProblem(spec.name, []) ? toPropName(spec.name) : spec.name; // a typed free-text name becomes an identifier, the text its label
      (next.props ??= []).push(cleanProp({ name, ...(name !== spec.name ? { label: spec.name } : {}), type: spec.type, options, value }));
      changed = true;
    }
  }
  if (!changed) return { page, status: "same" };
  if (page.locked) return { page, status: "locked" };
  cleanOwn(next, repo);
  return { page, status: "change", next };
}

/**
 * Runs the spec over `pages` (only plain pages and databases are looked at). Returns
 * { items: [{ page, status, next? }], total, changes, skipped: { locked, has, type, full, notShared } }.
 */
export function massProp(pages, repo, spec) {
  const defs = repoDefs(repo);
  const items = [];
  const skipped = { locked: 0, has: 0, type: 0, full: 0, notShared: 0 };
  for (const p of pages ?? []) {
    if (!appliesTo(p)) continue;
    const r = one(p, repo, spec, defs);
    items.push(r);
    if (r.status === "locked") skipped.locked++;
    else if (r.status === "has") skipped.has++;
    else if (r.status === "type") skipped.type++;
    else if (r.status === "full") skipped.full++;
    else if (r.status === "not-shared") skipped.notShared++;
  }
  return { items, total: items.length, changes: items.filter((i) => i.status === "change").length, skipped };
}

// ---------- Modify properties: rename, change type, icon (set / remove are massProp above) ----------

/** A property name derived from typed text: snake_case, lower case (see columnNames.toColumnName). */
export const derivePropName = (text) => toPropName(text);
/** Why `name` cannot be a property name (shape only: lower-case letters, digits and _, not starting with a digit, 64 at most), or null. */
export function propNameProblem(name) {
  return nameProblem(name, []);
}
const uniqueOptions = (list) => [...new Set(list.filter((x) => typeof x === "string" && x))];

/**
 * Modify one property (found by `spec.name`, ignoring case) on `pages` of `repo`. Nothing is mutated.
 *   spec.action "rename" : { newName?, label? }   newName = the new identifier (lower case, see propNameProblem); label undefined = keep,
 *                          "" = clear. A page whose other property already has that name is skipped (skipped.clash).
 *   spec.action "retype" : { to }                 converts values with pageProps.convertProp.
 *   spec.action "icon"   : { icon, iconColor }    icon null = remove the icon.
 *   spec.action "set" / "remove" : as massProp (spec.type, value, overwrite, options).
 * A Global / Linked property is changed once, on its definition (`repoNext`, a changed copy of the repository page); the pages
 * keep only their values. Page-only properties change on each page ({ items[].next }). Locked pages are skipped.
 * Returns { items, total, changes, skipped, shared, repoNext?, renames, problem? }; renames = [{ scope: "page", pageId, from, to } |
 * { scope: "repo", repoId, from, to }] for the callers that rewrite rules referring to the old name. A problem string means the spec is invalid.
 */
export function massModify(pages, repo, spec) {
  const action = spec?.action;
  if (action === "set" || action === "remove") {
    return { ...massProp(pages, repo, { ...spec, mode: action }), shared: false, renames: [] };
  }
  const skipped = { locked: 0, has: 0, type: 0, full: 0, notShared: 0, clash: 0, missing: 0 };
  const res = { items: [], total: 0, changes: 0, skipped, shared: false, renames: [] };
  const rename = action === "rename";
  const newName = rename && typeof spec.newName === "string" && spec.newName !== "" ? spec.newName : null;
  if (newName) {
    const bad = propNameProblem(newName);
    if (bad) return { ...res, problem: bad };
  }
  const label = rename && typeof spec.label === "string" ? spec.label.trim().slice(0, LABEL_MAX) : undefined;
  if (rename && !newName && label === undefined) return { ...res, problem: "Give a new name or a label" };
  if (action === "retype" && !spec.to) return { ...res, problem: "Choose a type" };
  const key = lower(spec.name);
  const defs = repoDefs(repo);
  const sharedIds = new Map(); // def id -> the pages' effective entries of it
  for (const page of pages ?? []) {
    if (!appliesTo(page)) continue;
    res.total++;
    const eff = effectiveProps(page, repo);
    const cur = eff.find((e) => lower(e.name) === key);
    if (!cur) {
      res.items.push({ page, status: "missing" });
      skipped.missing++;
      continue;
    }
    if (cur.repoWide) {
      if (!sharedIds.has(cur.id)) sharedIds.set(cur.id, []);
      sharedIds.get(cur.id).push(cur);
      res.items.push({ page, status: "shared" });
      continue;
    }
    const nm = newName ?? cur.name;
    if (rename && eff.some((e) => e !== cur && lower(e.name) === lower(nm))) {
      res.items.push({ page, status: "clash" });
      skipped.clash++;
      continue;
    }
    let entry;
    const base = cleanProp(cur);
    if (rename) entry = cleanProp({ ...cur, name: nm, label: label === undefined ? cur.label : label });
    else if (action === "retype") entry = cur.type === spec.to ? base : convertProp(cur, spec.to);
    else entry = cleanProp({ ...cur, icon: spec.icon || null, iconColor: spec.icon ? spec.iconColor ?? null : null });
    if (same(entry, base)) {
      res.items.push({ page, status: "same" });
      continue;
    }
    if (page.locked) {
      res.items.push({ page, status: "locked" });
      skipped.locked++;
      continue;
    }
    const next = structuredClone(page);
    next.props[(page.props ?? []).indexOf(cur)] = entry;
    cleanOwn(next, repo);
    res.items.push({ page, status: "change", next });
    res.changes++;
    if (rename && entry.name !== cur.name) res.renames.push({ scope: "page", pageId: page.id, from: cur.name, to: entry.name });
  }
  if (sharedIds.size && repo) {
    res.shared = true;
    let list = defs;
    for (const [id, entries] of sharedIds) {
      const def = list.find((d) => d.id === id);
      if (!def) continue;
      let next;
      if (rename) {
        const nm = newName ?? def.name;
        if (list.some((d) => d.id !== id && lower(d.name) === lower(nm))) {
          skipped.clash++;
          continue;
        }
        next = { ...def, name: nm, label: label === undefined ? def.label : label };
      } else if (action === "retype") {
        if (def.type === spec.to) continue;
        next = convertProp({ ...def, value: defaultFor(def.type) }, spec.to);
        if (hasOptions(spec.to)) next.options = uniqueOptions([...(next.options ?? []), ...entries.flatMap((e) => convertProp(e, spec.to).options ?? [])]);
      } else {
        next = { ...def };
        if (spec.icon) {
          next.icon = spec.icon;
          next.iconColor = spec.iconColor ?? null;
        } else {
          delete next.icon;
          delete next.iconColor;
        }
      }
      const edited = editDef(list, id, next);
      if (same(edited.find((d) => d.id === id), def)) continue;
      list = edited;
      if (rename && next.name !== def.name) res.renames.push({ scope: "repo", repoId: repo.id, from: def.name, to: next.name });
    }
    if (!same(list, defs)) res.repoNext = setDefs(structuredClone(repo), list);
  }
  return res;
}
