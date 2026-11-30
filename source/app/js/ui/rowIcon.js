// Row icons: the shared icon picker (page title, row page) and the icon shown before a row's title in database views.
import { h } from "./dom.js";
import { recIcon, ico } from "../icons/index.js";
import { pickEmoji } from "./emoji.js";
import { bindContextMenu } from "./contextMenu.js";
import { toast } from "./dialogs.js";

/** The icon picker for a page or row: an emoji / Lucide icon, an uploaded image (kept with its name, size and resolution), or none. */
export function pickIcon(env, ws, target, isRow, anchor) {
  const save = async () => {
    await (isRow ? ws.saveRow(target) : ws.savePage(target));
    await env.refresh();
    env.rerender();
  };
  pickEmoji(anchor, async (em, color) => {
    delete target.iconFile;
    if (em) target.icon = em;
    else delete target.icon;
    if (em && color != null && em.startsWith("icon:")) target.iconColor = color;
    else delete target.iconColor;
    await save();
  }, {
    current: target.iconFile ?? null,
    custom: true,
    color: target.icon ? target.iconColor ?? null : null,
    icon: target.icon ?? null,
    onFile: async (f) => {
      target.iconFile = f;
      delete target.icon;
      delete target.iconColor;
      await save();
    }
  });
}
const hasRowIcon = (row) => !!(row?.icon || row?.iconFile);
/**
 * The icon in front of a row's title. `a` = the database view api (saveRow, redraw, readOnly).
 * Editable views: always a button (a faint "—" placeholder when there is no icon) that opens the icon picker; right-click /
 * long-press offers "Remove icon". Read-only views and cards (`placeholder: false`): the icon alone, or nothing.
 */
export function rowIconNode(a, row, { placeholder = true } = {}) {
  const has = hasRowIcon(row);
  if (a.readOnly || a.locked) return has ? h("span", { class: "row-icon", "aria-hidden": "true" }, recIcon(row)) : null;
  if (!placeholder) return has ? h("span", { class: "row-icon", "aria-hidden": "true" }, recIcon(row)) : null;
  const stop = (e) => e.stopPropagation();
  const btn = h("button", {
    type: "button",
    class: `row-icon row-icon-btn${has ? "" : " empty"}`,
    "aria-label": has ? "Change icon" : "Add icon",
    "aria-haspopup": "dialog",
    onClick: (e) => {
      e.stopPropagation();
      pickIcon({ refresh: async () => {}, rerender: () => a.redraw() }, { saveRow: (r) => a.saveRow(r) }, row, true, btn);
    },
    onKeydown: (e) => {
      if (e.key === "Enter" || e.key === " ") e.stopPropagation(); // the sheet grid would start editing
    },
    onMousedown: stop,
    onDblclick: stop,
    onPointerdown: stop,
    onTouchstart: stop
  }, has ? recIcon(row) : h("span", { class: "row-icon-ph", "aria-hidden": "true" }, "—"));
  if (has) bindContextMenu(btn, () => [{ label: "Remove icon", icon: ico("x"), onSelect: async () => {
    delete row.icon;
    delete row.iconColor;
    delete row.iconFile;
    try {
      await a.saveRow(row);
    } catch (e) {
      toast(`Could not remove the icon. ${e.message}`, "error");
    }
    a.redraw();
  } }], { width: 180 });
  return btn;
}
