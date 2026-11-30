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
