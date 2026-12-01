// Pure helpers for selecting several pages in the sidebar (no DOM, so Node can test them).

/** Ids between `from` and `to` (both included) in `order`; falls back to just `to` when `from` is not in the list. */
export function rangeIds(order, from, to) {
  const b = order.indexOf(to);
  if (b < 0) return [];
  const a = order.indexOf(from);
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** The selected ids that still exist in `liveIds`, in selection order. */
export function pruneSelection(selected, liveIds) {
  const live = liveIds instanceof Set ? liveIds : new Set(liveIds);
  return [...selected].filter((id) => live.has(id));
}

/** Selected pages without any selected ancestor: acting on a page already acts on what is inside it. */
export function topLevel(pages, ids) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const sel = new Set(ids);
  const out = [];
  for (const id of sel) {
    const p = byId.get(id);
    if (!p) continue;
    let up = p.parentId, hops = 0, covered = false;
    while (up && hops++ < 100) {
      if (sel.has(up)) {
        covered = true;
        break;
      }
      up = byId.get(up)?.parentId;
    }
    if (!covered) out.push(p);
  }
  return out;
}

/** Move targets that work for every page: `targetsOf(page)` lists one page's targets (see moveTargets.js). */
export function commonTargets(selectedPages, targetsOf) {
  if (!selectedPages.length) return [];
  let common = targetsOf(selectedPages[0]);
  for (const p of selectedPages.slice(1)) {
    const ok = new Set(targetsOf(p).map((t) => t.id));
    common = common.filter((t) => ok.has(t.id));
  }
  return common;
}

/** "3 pages" / "1 page". */
export const pagesLabel = (n) => `${n} page${n === 1 ? "" : "s"}`;
