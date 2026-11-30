// Page groups (ticket 035). Pure (no DOM, no store).
//
// repo.groups = [{ id, name, color?, autoCallouts? }]   the groups of a repository (name unique, ignoring case).
//   color = a block colour name (see GROUP_COLORS); autoCallouts = rules like page.autoCallouts, applying to the members.
// page.groups = [groupId, ...]                          the groups a plain page or database belongs to.
// Rows, repository pages and sync pages are never grouped. A group id that no longer exists is ignored everywhere
// (and dropped when the page is next saved by deleteGroup / cleanMembership). A "folder" is a page plus all its sub-pages.
import { newId } from "./ids.js";
import { HUES } from "./blocks/model.js";

export const GROUPS_MAX = 40;
export const GROUP_NAME_MAX = 60;
/** Group colour names (the 12 block hues) -> hue number. */
export const GROUP_COLORS = Object.freeze(Object.fromEntries(HUES.map(([hue, name]) => [name.toLowerCase(), hue])));
export const colorNames = () => Object.keys(GROUP_COLORS);
export const colorLabel = (c) => HUES.find(([, n]) => n.toLowerCase() === c)?.[1] ?? "None";
export const colorHue = (c) => (Object.hasOwn(GROUP_COLORS, c) ? GROUP_COLORS[c] : null);

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9-]{1,100}$/;
const lower = (s) => String(s ?? "").trim().toLowerCase();
const cleanName = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, GROUP_NAME_MAX);

/** May this page be put in a group? Plain pages and databases (data sources too): not rows, the repository or sync pages. */
export const canGroup = (page) => isObj(page) && (page.type === "doc" || page.type === "database") && !page.dbId;

/** The repository's groups, cleaned (unique ids and names, at most GROUPS_MAX). Never throws on bad data. */
export function repoGroups(repo) {
  const out = [];
  const ids = new Set();
  const names = new Set();
  for (const g of Array.isArray(repo?.groups) ? repo.groups : []) {
    if (!isObj(g) || typeof g.id !== "string" || !ID_RE.test(g.id) || ids.has(g.id)) continue;
    const name = cleanName(g.name);
    if (!name || names.has(name.toLowerCase())) continue;
    ids.add(g.id);
    names.add(name.toLowerCase());
    const c = { id: g.id, name };
    if (typeof g.color === "string" && Object.hasOwn(GROUP_COLORS, g.color)) c.color = g.color;
    if (Array.isArray(g.autoCallouts) && g.autoCallouts.length) c.autoCallouts = g.autoCallouts;
    out.push(c);
    if (out.length >= GROUPS_MAX) break;
  }
  return out;
}
const store = (repo, list) => {
  if (list.length) repo.groups = list;
  else delete repo.groups;
  return repo;
};
const nameProblem = (list, name, exceptId = null) => {
  if (!name) return "Give the group a name";
  if (list.some((g) => g.id !== exceptId && lower(g.name) === lower(name))) return `A group named "${name}" already exists`;
  return "";
};

/** Adds a group to `repo` (mutates it). Throws a readable Error for an empty or taken name or too many groups. Returns the group. */
export function createGroup(repo, name, color = null) {
  const list = repoGroups(repo);
  const n = cleanName(name);
  const bad = nameProblem(list, n);
  if (bad) throw new Error(`${bad}.`);
  if (list.length >= GROUPS_MAX) throw new Error(`At most ${GROUPS_MAX} groups per repository.`);
  const g = { id: newId(), name: n };
  if (typeof color === "string" && Object.hasOwn(GROUP_COLORS, color)) g.color = color;
  store(repo, [...list, g]);
  return g;
}
/** Renames a group (mutates `repo`). Throws when the name is empty or taken. Returns the group, or null when it does not exist. */
export function renameGroup(repo, id, name) {
  const list = repoGroups(repo);
  const g = list.find((x) => x.id === id);
  if (!g) return null;
  const n = cleanName(name);
  const bad = nameProblem(list, n, id);
  if (bad) throw new Error(`${bad}.`);
  g.name = n;
  store(repo, list);
  return g;
}
/** Sets (or, with null, clears) a group's colour. Returns the group or null. */
export function setGroupColor(repo, id, color) {
  const list = repoGroups(repo);
  const g = list.find((x) => x.id === id);
  if (!g) return null;
  if (typeof color === "string" && Object.hasOwn(GROUP_COLORS, color)) g.color = color;
  else delete g.color;
  store(repo, list);
  return g;
}
/** Stores a group's automatic callout rules (an empty list removes them). Returns the group or null. */
export function setGroupRules(repo, id, rules) {
  const list = repoGroups(repo);
  const g = list.find((x) => x.id === id);
  if (!g) return null;
  if (Array.isArray(rules) && rules.length) g.autoCallouts = rules;
  else delete g.autoCallouts;
  store(repo, list);
  return g;
}
/** Deletes a group from `repo` and its id from the pages in `pages`. Returns the pages that changed (mutated). */
export function deleteGroup(repo, pages, id) {
  store(repo, repoGroups(repo).filter((g) => g.id !== id));
  const changed = [];
  for (const p of pages ?? []) if (removeMember(p, id)) changed.push(p);
  return changed;
}

/** Ids of the groups a page lists (valid ids only; unknown ids are not checked here). */
export const groupIdsOf = (page) => (Array.isArray(page?.groups) ? page.groups.filter((x) => typeof x === "string" && ID_RE.test(x)) : []);
export const isMember = (page, id) => groupIdsOf(page).includes(id);
/** Puts a page in a group (mutates `page`). False when it cannot be grouped or already is in it. */
export function addMember(page, id) {
  if (!canGroup(page) || typeof id !== "string" || !ID_RE.test(id) || isMember(page, id)) return false;
  page.groups = [...groupIdsOf(page), id];
  return true;
}
/** Takes a page out of a group (mutates `page`). False when it was not in it. */
export function removeMember(page, id) {
  if (!isMember(page, id)) return false;
  const next = groupIdsOf(page).filter((x) => x !== id);
  if (next.length) page.groups = next;
  else delete page.groups;
  return true;
}
/** Drops group ids that are not groups of `repo` from a page (mutates it). True when changed. */
export function cleanMembership(page, repo) {
  if (!Array.isArray(page?.groups)) return false;
  const ok = new Set(repoGroups(repo).map((g) => g.id));
  const next = groupIdsOf(page).filter((x) => ok.has(x));
  if (next.length === page.groups.length) return false;
  if (next.length) page.groups = next;
  else delete page.groups;
  return true;
}

const live = (p) => isObj(p) && !p.trashedAt && !p.archivedAt;
/** The repository page a page sits under (walks parents), or null. */
export function repoOf(pages, page) {
  const byId = new Map((pages ?? []).map((p) => [p.id, p]));
  for (let q = page, n = 0; q && n < 200; q = byId.get(q.parentId), n++) if (q.type === "repo") return q;
  return null;
}
/** The pages (plain pages and databases) in a group of `repo`, in `pages` order. Unknown group: []. */
export function members(pages, repo, groupId) {
  if (!repoGroups(repo).some((g) => g.id === groupId)) return [];
  const byId = new Map((pages ?? []).map((p) => [p.id, p]));
  const inRepo = (p) => {
    for (let q = p, n = 0; q && n < 200; q = byId.get(q.parentId), n++) if (q.id === repo.id) return true;
    return false;
  };
  return (pages ?? []).filter((p) => canGroup(p) && live(p) && isMember(p, groupId) && inRepo(p));
}
/** A page plus all its sub-pages (plain pages and databases; not rows, not trashed or archived). Unknown page: []. */
export function folderMembers(pages, pageId) {
  const kids = new Map();
  for (const p of pages ?? []) if (p?.parentId) (kids.get(p.parentId) ?? kids.set(p.parentId, []).get(p.parentId)).push(p.id);
  const ids = new Set([pageId]);
  const todo = [pageId];
  while (todo.length) for (const k of kids.get(todo.pop()) ?? []) if (!ids.has(k)) {
    ids.add(k);
    todo.push(k);
  }
  return (pages ?? []).filter((p) => ids.has(p.id) && canGroup(p) && live(p));
}
/** Names of the groups a page is in (repo order; unknown ids ignored). */
export function groupNamesOf(page, repo) {
  const mine = new Set(groupIdsOf(page));
  return repoGroups(repo).filter((g) => mine.has(g.id)).map((g) => g.name);
}

/**
 * Groups whose rules apply along `chain` (nearest first: a page or row, then its parents up to the repository; the
 * repository page is found in the chain). A group applies when any page of the chain is a member, so rules reach
 * sub-pages and the rows of a grouped database. Repo group order; each group once.
 */
export function chainGroups(chain) {
  const list = Array.isArray(chain) ? chain : [];
  const repo = list.find((p) => p?.type === "repo");
  if (!repo) return [];
  const ids = new Set(list.flatMap((p) => (p?.type === "repo" || p?.isRow ? [] : groupIdsOf(p))));
  return repoGroups(repo).filter((g) => ids.has(g.id));
}
/** The holders of group rules for a chain: [{ id, name, autoCallouts }] for the groups that have rules. */
export const groupRuleHolders = (chain) => chainGroups(chain).filter((g) => Array.isArray(g.autoCallouts) && g.autoCallouts.length);
