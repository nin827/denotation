// Where custom icons are looked up by name (ticket 035). A reference "icon:custom/<name>" only carries the name, so renderers ask here.
// Pull-based: app.js hands over `pages()` and `currentRepoId()` once (setCustomIconSource); the table is rebuilt lazily whenever the
// pages array is a new object (the same pattern as the term index). An icon name can exist in several repositories: the repository asked
// for wins, then the current one, then the first by repository id. Pure (no DOM); Node tests import it.
import { iconUrl } from "./customIcons.js";

let source = null; // { pages: () => array, current: () => repoId | null }
let builtFor = null;
let byRepo = new Map(); // repoId -> Map(name -> icon)
const urls = new WeakMap(); // icon object -> data URL (sanitising is not free)
const listeners = new Set();

const index = (icons) => new Map((Array.isArray(icons) ? icons : []).filter((i) => i && typeof i.name === "string").map((i) => [i.name, i]));
const fresh = () => {
  if (!source) return;
  const pages = source.pages();
  if (pages === builtFor) return;
  builtFor = pages;
  byRepo = new Map();
  for (const p of Array.isArray(pages) ? pages : []) if (p?.type === "repo" && !p.trashedAt && Array.isArray(p.icons) && p.icons.length) byRepo.set(p.id, index(p.icons));
};
/** Registers where pages and the current repository come from (app.js, once). */
export function setCustomIconSource(pages, current = () => null) {
  source = { pages, current };
  builtFor = null;
}
/** Sets one repository's icons directly (the icons panel after saving, tests). The next pages-array change rebuilds from the pages. */
export function setCustomIcons(repoId, icons) {
  fresh();
  if (Array.isArray(icons) && icons.length) byRepo.set(repoId, index(icons));
  else byRepo.delete(repoId);
  for (const f of listeners) f(repoId);
}
/** Forgets everything (tests). */
export function resetCustomIcons() {
  source = null;
  builtFor = null;
  byRepo = new Map();
}
/** Called with the repository id after setCustomIcons. Returns an unsubscribe function. */
export function onCustomIconsChanged(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const currentRepo = () => {
  const c = source?.current?.() ?? null;
  if (c) return c;
  return byRepo.size === 1 ? [...byRepo.keys()][0] : null; // only one repository has icons: it is the one
};
/** The icon list of the current repository (or of `repoId`), for the picker. */
export function customIconsFor(repoId = null) {
  fresh();
  const id = repoId ?? currentRepo();
  return id && byRepo.has(id) ? [...byRepo.get(id).values()] : [];
}
/** The custom icon called `name`: { id, name, kind, data, repoId } or null. */
export function lookupCustomIcon(name, repoId = null) {
  fresh();
  for (const id of [repoId, currentRepo()]) {
    const i = id ? byRepo.get(id)?.get(name) : null;
    if (i) return { ...i, repoId: id };
  }
  for (const id of [...byRepo.keys()].sort()) {
    const i = byRepo.get(id).get(name);
    if (i) return { ...i, repoId: id };
  }
  return null;
}
/** The data URL for a custom icon name ("" when unknown or invalid). */
export function customIconUrl(name, repoId = null) {
  const i = lookupCustomIcon(name, repoId);
  if (!i) return "";
  const raw = byRepo.get(i.repoId).get(name);
  let u = urls.get(raw);
  if (u === undefined) {
    u = iconUrl(raw);
    urls.set(raw, u);
  }
  return u;
}
