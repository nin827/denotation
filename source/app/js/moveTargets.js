import { descendantIds, isHidden, inTemplate } from "./workspace.js";

/** Pages a page can be moved under (the "Move to:" menus): docs and repos that are not the page itself or inside it, not hidden, not in a template, not its current parent. Repos cannot move. At most `max`. */
export function moveTargets(all, target, max = 40) {
  if (!target || target.type === "repo") return [];
  const banned = descendantIds(all, target.id);
  return all.filter((p) => ["doc", "repo"].includes(p.type) && !banned.has(p.id) && !isHidden(all, p) && !inTemplate(all, p) && p.id !== target.parentId).slice(0, max);
}
