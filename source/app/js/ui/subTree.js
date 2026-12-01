// Sub-items in the database views: the indent and fold arrow (table, sheet, list) and the "N sub-items" toggle on
// cards (board, gallery). The tree itself comes from ../subItems.js; `a.sub` (from dbView's api) holds the parent
// column and the fold state.
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { nestRows } from "../subItems.js";
import { bindRowMenu } from "./dbMenus.js";
import { rowIconNode } from "./rowIcon.js";

const plural = (n) => `${n} sub-item${n === 1 ? "" : "s"}`;

/** Rows in tree order with { row, depth, kids }, or plain rows (depth 0) when sub-items are off. Folded rows hide their sub-items. */
export const treeRows = (a, rows) => a.sub ? nestRows(rows, a.sub.col.id, a.sub.folds) : rows.map((row) => ({ row, depth: 0, kids: 0 }));

/** The indent and fold arrow put in front of a row's title, or null when sub-items are off. */
export function treeCtl(a, info) {
  if (!a.sub || !info) return null;
  const pad = h("span", { class: "sub-indent", style: `width:${info.depth * 18}px` });
  if (!info.kids) return [pad, h("span", { class: "sub-twist sub-none", "aria-hidden": "true" })];
  const open = !a.sub.folds.has(info.row.id);
  return [pad, h("button", {
    class: "icon sub-twist",
    "aria-expanded": String(open),
    title: `${open ? "Hide" : "Show"} ${plural(info.kids)}`,
    "aria-label": `${open ? "Hide" : "Show"} sub-items`,
    onClick: (e) => {
      e.stopPropagation();
      a.sub.toggle(info.row.id);
    },
    onMousedown: (e) => e.stopPropagation() // the sheet selects a cell on mousedown
  }, ico(open ? "chevron-down" : "chevron-right"))];
}

/**
 * Cards (board, gallery): each top row gets a card; its sub-items (when shown in the same group) fold into a
 * "N sub-items" toggle on that card instead of cards of their own. Returns [{ row, under: [{ row, depth }] }].
 */
export function cardTree(a, rows) {
  if (!a.sub) return rows.map((row) => ({ row, under: [] }));
  const out = [];
  for (const x of nestRows(rows, a.sub.col.id)) {
    if (x.depth === 0) out.push({ row: x.row, under: [] });
    else out.at(-1).under.push(x);
  }
  return out;
}

/** The toggle and the list of sub-items under a card (null when it has none). Closed until opened; kept for the session. */
export function cardSubItems(a, item) {
  if (!item.under.length) return null;
  const open = a.sub.opened.has(item.row.id);
  const n = item.under.filter((x) => x.depth === 1).length;
  const btn = h("button", {
    class: "card-sub-toggle",
    "aria-expanded": String(open),
    onClick: (e) => {
      e.stopPropagation();
      a.sub.toggleCard(item.row.id);
    },
    onKeydown: (e) => e.stopPropagation()
  }, ico(open ? "chevron-down" : "chevron-right"), h("span", {}, plural(n)));
  const list = open ? h("ul", { class: "card-sub-list" }, item.under.map((x) => bindRowMenu(h("li", {}, h("button", {
    class: "card-sub-item",
    style: `padding-left:${(x.depth - 1) * 14 + 4}px`,
    title: "Open",
    onClick: (e) => {
      e.stopPropagation();
      a.onOpenRow?.(x.row.id);
    },
    onKeydown: (e) => e.stopPropagation()
  }, rowIconNode(a, x.row, { placeholder: false }), h("span", {}, a.title(x.row)))), a, x.row))) : null;
  return h("div", { class: "card-sub" }, btn, list);
}
