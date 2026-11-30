import { h } from "./dom.js";
import { searchIcons, iconValue, svgFor, iconCount } from "../icons/index.js";
import { openModal } from "./modal.js";
import { makeIconFile, ICON_ACCEPT } from "./iconUpload.js";
import { iconFileLabel } from "../iconFile.js";
import { customIconsFor } from "../iconRegistry.js";
import { customRef } from "../customIcons.js";
import { iconColorCss } from "../iconColor.js";
import { iconColorSelect } from "./iconColor.js";
import { searchEmoji } from "../emojiData.js";

const PAGE = 120;
let lastTab = "icons"; // the tab last used in this session
/**
 * `onPick(value, color)`: value is "icon:<name>", "icon:custom/<name>", an emoji or null (remove); color is a hue, "grey" or null
 * (undefined when the picker has no colour row).
 * `onFile(iconFile)` (optional) adds an "Upload image" button; `current` is the iconFile in use (shown as a reference line).
 * `custom: true` adds a "This repository" section with the repository's custom icons. `color` (null or a colour; leave it out for no
 * colour choice) adds the colour row, and `icon` (the icon now in use) then enables "Apply Colour" to recolour it without choosing another.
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
  } }, "Show More");
  const choose = (v, isEmoji = false) => {
    dialog.close();
    onPick(v, color === undefined ? undefined : isEmoji ? null : col);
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
          : h("p", { class: "hint" }, all.length ? "No custom icons match." : "No custom icons yet. Add them from the repository's menu under Other: → Icons…")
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
    h("button", { type: "button", class: "icon", onClick: () => fileInput.click() }, svgFor("image-plus"), " Upload Image…"),
    fileInput,
    current ? h("span", { class: "hint" }, iconFileLabel(current)) : null,
    upErr) : null;
  // Emoji tab (colour does not apply to emoji)
  let equery = "";
  const esearch = h("input", { type: "search", placeholder: "Search emoji (e.g. smile, fire, flag)…", "aria-label": "Search emoji", onInput: (e) => {
    equery = e.target.value;
    drawEmoji();
  } });
  const egrid = h("div", { class: "emoji-groups" });
  function drawEmoji() {
    const groups = searchEmoji(equery);
    egrid.replaceChildren(...groups.length ? groups.flatMap((g) => [
      h("h5", { class: "st-h" }, g.name),
      h("div", { class: "icon-grid emoji-grid" }, g.emoji.map((x) => h("button", { class: "icon emoji-btn", type: "button", title: x.n, "aria-label": x.n, onClick: () => choose(x.e, true) }, x.e)))
    ]) : [h("p", { class: "hint" }, "No emoji match.")]);
  }
  const iconsPanel = h("div", { class: "pick-panel", role: "tabpanel", id: "pick-panel-icons", "aria-labelledby": "pick-tab-icons" }, upload, search, colorRow, customBox, customBox ? h("h5", { class: "st-h" }, "Icons") : null, count, grid, more);
  const emojiPanel = h("div", { class: "pick-panel", role: "tabpanel", id: "pick-panel-emoji", "aria-labelledby": "pick-tab-emoji" }, esearch, egrid);
  const TABS = [["icons", "Icons", iconsPanel], ["emoji", "Emoji", emojiPanel]];
  const tabEls = TABS.map(([id, label]) => h("button", { type: "button", class: "pick-tab", role: "tab", id: `pick-tab-${id}`, "aria-controls": `pick-panel-${id}`, onClick: () => showTab(id) }, label));
  const tablist = h("div", { class: "pick-tabs", role: "tablist", "aria-label": "Icon kind", onKeydown: (e) => {
    const i = TABS.findIndex(([id]) => id === lastTab);
    const j = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    showTab(TABS[j][0]);
    tabEls[j].focus();
  } }, tabEls);
  function showTab(id) {
    lastTab = id;
    TABS.forEach(([k, , panel], i) => {
      const on = k === id;
      panel.hidden = !on;
      tabEls[i].setAttribute("aria-selected", String(on));
      tabEls[i].tabIndex = on ? 0 : -1;
      tabEls[i].classList.toggle("active", on);
    });
    if (id === "emoji" && !egrid.childNodes.length) drawEmoji();
  }
  const dialog = openModal({
    title: "Choose an icon",
    content: h("div", { class: "pick-body" }, tablist, iconsPanel, emojiPanel),
    actions: [
      ...icon && /^icon:/.test(icon) && color !== undefined ? [{ label: "Apply Colour", run: () => onPick(icon, col) }] : [],
      ...removable ? [{ label: "Remove Icon", run: () => onPick(null, null) }] : [],
      { label: "Cancel" }
    ]
  });
  drawGrid();
  showTab(typeof icon === "string" && icon && !icon.startsWith("icon:") ? "emoji" : lastTab);
}
