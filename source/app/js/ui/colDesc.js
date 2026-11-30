import { colLabel } from "../columnNames.js";
// Column descriptions: a short note on a column ("what goes in here"), written in basic Markdown (bold, italic, code and
// links). Shown as an info button in column headers (opens the full text) and under the name on row pages.
import { h } from "./dom.js";
import { ico, iconNode } from "../icons/index.js";
import { renderInline } from "./inlineView.js";
import { openModal } from "./modal.js";
import { replaceTokens, tokenFallback, stripInline } from "../blocks/inline.js";

export const DESC_MAX = 500;
/** The description as DOM nodes: inline Markdown only (chips and tokens read as plain words), links as real links. */
export const descNodes = (text) => renderInline(replaceTokens(String(text ?? ""), tokenFallback), {});
/** The description as plain text (for tooltips and screen readers). */
export const descText = (text) => stripInline(replaceTokens(String(text ?? ""), tokenFallback)).replace(/\s+/g, " ").trim();
/** An info button for a column header that has a description (null when it has none). It never starts editing the column. */
export function descButton(col) {
  if (!col?.description) return null;
  const open = (e) => {
    e.stopPropagation();
    openModal({
      title: colLabel(col),
      content: h("div", { class: "col-desc-full" }, descNodes(col.description)),
      actions: [{ label: "Close", class: "primary" }]
    });
  };
  return h("button", {
    type: "button", class: "icon col-desc-btn", title: descText(col.description).slice(0, 200), "aria-label": `About ${colLabel(col)}`,
    onClick: open, onKeydown: (e) => e.stopPropagation()
  }, ico("info"));
}
/** The description under a property name on a row page (null when none). */
export const descBlock = (col) => (col?.description ? h("div", { class: "col-desc" }, descNodes(col.description)) : null);
/** The column's icon as a small inline node (null when it has none). */
export const colIcon = (col) => (col?.icon ? h("span", { class: "col-icon", style: iconColorStyle(col.iconColor), "aria-hidden": "true" }, iconNode(col.icon)) : null);
/** Inline style for an icon colour: a block hue, or "grey" (the text colour, so black or white with the theme). */
export const iconColorStyle = (c) => (c === "grey" ? "color:var(--text)" : Number.isInteger(c) ? `color:oklch(var(--blk-fg) ${c})` : null);
