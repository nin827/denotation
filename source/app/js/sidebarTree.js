// Which pages the sidebar tree lists. Pure (no DOM), so it is unit-tested.
// `page.hidden === true` hides a page and everything under it from the sidebar tree; it stays reachable by link,
// [[ links, embeds, backlinks, quick find and the graph. Favourites are explicit shortcuts, so they list hidden pages too.

/** True when this very page is marked hidden (not counting its ancestors). */
export const isMarkedHidden = (page) => page?.hidden === true;

/** Ids of pages that are hidden themselves or sit under a hidden page. */
export function hiddenIds(pages) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const memo = new Map();
  const walk = (p, seen) => {
    if (memo.has(p.id)) return memo.get(p.id);
    let out = false;
    if (isMarkedHidden(p)) out = true;
    else if (p.parentId && byId.has(p.parentId) && !seen.has(p.parentId)) out = walk(byId.get(p.parentId), new Set(seen).add(p.id));
    memo.set(p.id, out);
    return out;
  };
  return new Set(pages.filter((p) => walk(p, new Set([p.id]))).map((p) => p.id));
}

/** Pages for the sidebar tree: hidden ones (and their children) are dropped unless `showHidden`. */
export function treePages(pages, showHidden = false) {
  if (showHidden) return pages;
  const gone = hiddenIds(pages);
  return gone.size ? pages.filter((p) => !gone.has(p.id)) : pages;
}

/** Favourites section: favourite pages (not repositories), hidden ones included. */
export const favouritePages = (pages) => pages.filter((p) => p.favorite && p.type !== "repo");

/** Sort key of a page among its siblings: `order` when set, else createdAt (so pages never reordered keep today's order). */
export const orderKey = (p) => Number.isFinite(p.order) ? p.order : Number.isFinite(p.createdAt) ? p.createdAt : 0;

/** Siblings in sidebar order (by orderKey, ties keep their list order). Returns the list itself when nobody has an `order`. Never mutates. */
export function sortSiblings(list) {
  if (!list.some((p) => Number.isFinite(p.order))) return list;
  return list.map((p, i) => [p, i]).sort((a, b) => (orderKey(a[0]) - orderKey(b[0])) || a[1] - b[1]).map((x) => x[0]);
}

/** New sibling id order after moving `id` by `delta` (-1 up, +1 down) or before/after `targetId`; null when nothing changes. */
export function movedOrder(ids, id, { delta = 0, targetId = null, after = false } = {}) {
  const from = ids.indexOf(id);
  if (from < 0) return null;
  const rest = ids.filter((x) => x !== id);
  let at;
  if (targetId) {
    const t = rest.indexOf(targetId);
    if (t < 0) return null;
    at = t + (after ? 1 : 0);
  } else at = Math.min(rest.length, Math.max(0, from + delta));
  rest.splice(at, 0, id);
  return rest.every((x, i) => x === ids[i]) ? null : rest;
}
