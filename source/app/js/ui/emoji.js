import { h } from "./dom.js";
import { searchIcons, iconValue, svgFor, iconCount } from "../icons/index.js";
import { openModal } from "./modal.js";
import { makeIconFile, ICON_ACCEPT } from "./iconUpload.js";
import { iconFileLabel } from "../iconFile.js";

const PAGE = 120;
/** `onFile(iconFile)` (optional) adds an "Upload image" button; `current` is the iconFile in use (shown as a reference line). */
export function pickEmoji(anchor, onPick, { removable = true, onFile = null, current = null } = {}) {
  let shown = PAGE;
  let query = "";
  const search = h("input", {
    type: "search",
    placeholder: "Search icons (e.g. rocket, calendar, chart)\u2026",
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
    onPick(v);
  };
  function drawGrid() {
    const list = searchIcons(query);
    grid.replaceChildren(...list.length ? list.slice(0, shown).map((n) => h("button", { class: "icon", type: "button", title: n, "aria-label": n, onClick: () => choose(iconValue(n)) }, svgFor(n))) : [h("p", { class: "hint" }, "No icons match.")]);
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
    content: h("div", { class: "pick-body" }, upload, search, count, grid, more),
    actions: removable ? [{ label: "Remove icon", run: () => onPick(null) }, { label: "Cancel" }] : [{ label: "Cancel" }]
  });
  drawGrid();
}
