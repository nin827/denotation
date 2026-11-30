import { h } from "./dom.js";
import { searchIcons, iconValue, svgFor, iconCount } from "../icons/index.js";
import { openModal } from "./modal.js";
import { makeIconFile, ICON_ACCEPT } from "./iconUpload.js";
import { iconFileLabel } from "../iconFile.js";
import { customIconsFor } from "../iconRegistry.js";
import { customRef } from "../customIcons.js";
import { iconColorCss } from "../iconColor.js";
import { iconColorSelect } from "./iconColor.js";

const PAGE = 120;
/**
 * `onPick(value, color)`: value is "icon:<name>", "icon:custom/<name>", an emoji or null (remove); color is a hue, "grey" or null
 * (undefined when the picker has no colour row).
 * `onFile(iconFile)` (optional) adds an "Upload image" button; `current` is the iconFile in use (shown as a reference line).
 * `custom: true` adds a "This repository" section with the repository's custom icons. `color` (null or a colour; leave it out for no
 * colour choice) adds the colour row, and `icon` (the icon now in use) then enables "Apply colour" to recolour it without choosing another.
 */
export function pickEmoji(anchor, onPick, { removable = true, onFile = null, current = null, custom = false, color, icon = null } = {}) {
  let shown = PAGE;
  let query = "";
  let col = color ?? null;
  const tint = (el) => {
    const css = iconColorCss(col);
    if (css) el.style.color = css;
    return el;
  };
  const search = h("input", {
    type: "search",
    placeholder: "Search icons (e.g. rocket, calendar, chart)…",
    "aria-label": "Search icons",
    onInput: (e) => {
      query = e.target.value;
      shown = PAGE;
      drawGrid();
    }
  });
  const count = h("div", { class: "hint" });
  const grid = h("div", { class: "icon-grid" });
  const more = h("button", { class: "pick-more", onClick: () => {
    shown += PAGE;
    drawGrid();
  } }, "Show more");
  const choose = (v) => {
    dialog.close();
    onPick(v, color === undefined ? undefined : col);
  };
  const colorRow = color === undefined ? null : h("label", { class: "icon-pick-color" }, h("span", {}, "Colour"), iconColorSelect({ value: col, label: "Icon colour", onChange: (c) => {
    col = c;
    drawGrid();
  } }));
  const customBox = custom ? h("div", { class: "icon-pick-custom" }) : null;
  function drawGrid() {
    const list = searchIcons(query);
    if (customBox) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const all = customIconsFor();
      const mine = all.filter((i) => words.every((w) => i.name.includes(w)));
      customBox.replaceChildren(
        h("h5", { class: "st-h" }, "This repository"),
        mine.length
          ? h("div", { class: "icon-grid" }, mine.map((i) => h("button", { class: "icon", type: "button", title: i.name, "aria-label": `${i.name} (custom)`, onClick: () => choose(customRef(i.name)) }, tint(svgFor(`custom/${i.name}`)))))
          : h("p", { class: "hint" }, all.length ? "No custom icons match." : "No custom icons yet. Add them from the repository menu: Icons…")
      );
    }
    grid.replaceChildren(...list.length ? list.slice(0, shown).map((n) => h("button", { class: "icon", type: "button", title: n, "aria-label": n, onClick: () => choose(iconValue(n)) }, tint(svgFor(n)))) : [h("p", { class: "hint" }, "No icons match.")]);
    more.hidden = list.length <= shown;
    count.textContent = `${list.length} of ${iconCount()} icons`;
  }
  const upErr = h("div", { class: "hint", role: "alert" });
  const fileInput = h("input", { type: "file", accept: ICON_ACCEPT, "aria-label": "Upload an image as the icon", onChange: async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    upErr.textContent = "Reading the image…";
    try {
      const out = await makeIconFile(f);
      dialog.close();
      onFile(out);
    } catch (err) {
      upErr.textContent = err.message;
    }
  } });
  const upload = onFile ? h("div", { class: "icon-pick-file" },
    h("button", { type: "button", class: "icon", onClick: () => fileInput.click() }, svgFor("image-plus"), " Upload image…"),
    fileInput,
    current ? h("span", { class: "hint" }, iconFileLabel(current)) : null,
    upErr) : null;
  const dialog = openModal({
    title: "Choose an icon",
    content: h("div", { class: "pick-body" }, upload, search, colorRow, customBox, customBox ? h("h5", { class: "st-h" }, "Icons") : null, count, grid, more),
    actions: [
      ...icon && /^icon:/.test(icon) && color !== undefined ? [{ label: "Apply colour", run: () => onPick(icon, col) }] : [],
      ...removable ? [{ label: "Remove icon", run: () => onPick(null, null) }] : [],
      { label: "Cancel" }
    ]
  });
  drawGrid();
}
