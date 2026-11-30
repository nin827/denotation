// Mass property change for a set of pages (a folder or a group). Pure: nothing is mutated, changed copies are returned.
//
// spec = { name, type, mode: "set" | "remove", overwrite?: boolean, value?, options? }
//   set    : writes `value` into the property called `name` (case-insensitive) on every page; a page without it gets a
//            page-only property (a repo-wide property already has a value slot on every page; a linked one is written
//            only on the pages that hold it). overwrite false = only where the current value is empty.
//   remove : takes the page's own entry away (a repo-wide property is cleared on the page, its definition stays).
// Locked pages are never changed. A page whose property of that name has another type is left alone.
import { effectiveProps, repoDefs, setValue, appliesTo, cleanOwn } from "./repoProps.js";
import { cleanProp, cleanValue, hasOptions, defaultFor, PROPS_MAX } from "./pageProps.js";

const lower = (s) => String(s ?? "").trim().toLowerCase();
const isEmptyValue = (v) => v == null || v === "" || v === false || (Array.isArray(v) && v.length === 0);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Property names (with type) found on `pages`, for the picker: [{ name, type }] without duplicates (first type wins). */
export function propChoices(pages, repo) {
  const seen = new Map();
  for (const p of pages ?? []) {
    for (const e of effectiveProps(p, repo)) {
      const k = lower(e.name);
      if (k && !seen.has(k)) seen.set(k, { name: e.name, type: e.type, options: e.options ?? [] });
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
  const cur = eff.find((e) => lower(e.name) === lower(spec.name));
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
      (next.props ??= []).push(cleanProp({ name: spec.name, type: spec.type, options, value }));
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
