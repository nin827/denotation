// A repository's custom icons (ticket 035): upload SVG / PNG, rename, delete, preview in a few colours, and a short guide.
// Opened from the repository menu (Icons…): openIconsPanel(env, repo). The list is stored on the repository page as `repo.icons`
// (see ../customIcons.js). Every change re-reads the repository first and changes only `icons`, so edits made elsewhere survive.
import { h } from "./dom.js";
import { ico, svgFor } from "../icons/index.js";
import { openModal } from "./modal.js";
import { confirmDialog } from "./dialogs.js";
import { newId } from "../ids.js";
import { addIcon, renameIcon, removeIcon, cleanIcons, uniqueName, nameProblem, customRef, MAX_ICONS, MAX_NAME, MAX_PNG, MAX_SVG, MAX_TOTAL, PNG_SIDE, totalSize } from "../customIcons.js";
import { setCustomIcons } from "../iconRegistry.js";
import { iconColorCss } from "../iconColor.js";

const MAX_FILE = 1048576;
const PREVIEW_COLORS = [null, 30, 150, 240, "grey"];
const PREVIEW_NAMES = ["Default", "Red", "Green", "Blue", "Grey"];

const readText = (file) => new Promise((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(String(fr.result));
  fr.onerror = () => rej(new Error("That file could not be read."));
  fr.readAsText(file);
});
const loadPng = (file) => new Promise((res, rej) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    res(img);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    rej(new Error("That PNG could not be read."));
  };
  img.src = url;
});
/** A PNG File as a PNG data URL at most PNG_SIDE pixels on its longest side (smaller when the data URL would be too long). */
export async function pngDataUrl(file) {
  const img = await loadPng(file);
  const w = img.naturalWidth, hgt = img.naturalHeight;
  if (!w || !hgt) throw new Error("That PNG has no size.");
  for (let side = PNG_SIDE; side >= 16; side = Math.floor(side * 0.75)) {
    const k = Math.min(1, side / Math.max(w, hgt));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(hgt * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/png");
    if (url.length <= MAX_PNG) return url;
  }
  throw new Error("That PNG is too detailed to shrink to an icon. Use a simpler picture.");
}
/** A File as { kind, data } ready for addIcon (SVG text, or a scaled PNG data URL); throws a readable Error. */
export async function readIconFile(file) {
  const name = String(file?.name ?? "");
  const isSvg = file?.type === "image/svg+xml" || /\.svg$/i.test(name);
  const isPng = file?.type === "image/png" || /\.png$/i.test(name);
  if (!isSvg && !isPng) throw new Error("Choose an SVG or a PNG file.");
  if (file.size > MAX_FILE) throw new Error("That file is too large (limit 1 MB).");
  return isSvg ? { kind: "svg", data: await readText(file) } : { kind: "png", data: await pngDataUrl(file) };
}

const GUIDE = [
  "One simple shape on a transparent background. The colour in the file is ignored: the icon takes the colour you choose, like the built-in icons.",
  `SVG: 24 × 24 viewBox recommended, strokes about 2 px (like Lucide), only paths and basic shapes (path, circle, ellipse, rect, line, polyline, polygon). Scripts, styles, text, images, gradients and links are removed. Keep each file under ${Math.round(MAX_SVG / 1024)} KB.`,
  `PNG: square, ${PNG_SIDE} × ${PNG_SIDE} px recommended (larger files are scaled down to that). Draw it in solid black (any single colour works) on a transparent background, with no white or coloured fill behind the shape: the opaque parts become the icon and their colour is replaced by the one you choose. Avoid soft shadows and thin 1 px lines; they blur when scaled.`,
  `Names use lowercase letters, digits and hyphens. A repository can hold ${MAX_ICONS} icons (about ${Math.round(MAX_TOTAL / 1000)} KB in all). Renaming or deleting an icon leaves a placeholder where a page still uses the old name.`
];

/** `env` = { ws, pages(), persistence?, refresh?(), rerender?() }, `repo` = the repository page. */
export function openIconsPanel(env, repo) {
  const repoId = repo.id;
  const { ws } = env;
  let icons = cleanIcons(env.pages?.().find((p) => p.id === repoId)?.icons ?? repo.icons);
  let chain = Promise.resolve();
  const msg = h("div", { class: "ip-msg hint", role: "status" });
  const say = (t, bad = false) => {
    msg.replaceChildren(...t ? [bad ? ico("info") : "", bad ? " " : "", t] : []);
    msg.classList.toggle("bad", bad);
  };
  /** Re-reads the repository, applies `change(list) -> { icons } | { error }`, saves only `icons`, updates the in-memory copies. */
  const mutate = (change) => {
    const run = chain.then(async () => {
      await env.persistence?.flush?.();
      const fresh = (await ws.getPage(repoId)) ?? repo;
      const r = change(cleanIcons(fresh.icons));
      if (r.error) throw new Error(r.error);
      const next = { ...fresh };
      if (r.icons.length) next.icons = r.icons;
      else delete next.icons;
      await ws.savePage(next);
      for (const o of [env.pages?.().find((p) => p.id === repoId), env.shownPage?.(), repo]) {
        if (!o) continue;
        if (r.icons.length) o.icons = r.icons;
        else delete o.icons;
        o.updatedAt = next.updatedAt;
      }
      icons = r.icons;
      setCustomIcons(repoId, icons);
      env.refresh?.();
      return r;
    });
    chain = run.catch(() => {});
    return run;
  };
  const grid = h("div", { class: "ip-icons" });
  const usage = h("div", { class: "hint" });
  const draw = () => {
    usage.textContent = `${icons.length} of ${MAX_ICONS} icons · ${(totalSize(icons) / 1024).toFixed(1)} of ${Math.round(MAX_TOTAL / 1024)} KB`;
    grid.replaceChildren(...icons.length ? icons.map(card) : [h("p", { class: "hint" }, "No custom icons yet. Add an SVG or PNG file above.")]);
  };
  const run = async (fn) => {
    say("");
    try {
      await fn();
    } catch (e) {
      say(e.message, true);
    }
    draw();
  };
  function card(icon) {
    const swatches = PREVIEW_COLORS.map((c, i) => {
      const n = svgFor(`custom/${icon.name}`);
      const css = iconColorCss(c);
      if (css) n.style.color = css;
      return h("span", { class: "ip-sw", title: PREVIEW_NAMES[i] }, n);
    });
    const name = h("code", { class: "ip-name" }, icon.name);
    const editor = h("input", { type: "text", class: "ip-rename", maxlength: MAX_NAME, value: icon.name, "aria-label": `New name for ${icon.name}`, hidden: true, onKeydown: (e) => {
      if (e.key === "Enter") commit();
      else if (e.key === "Escape") stop();
    } });
    const renameBtn = h("button", { type: "button", onClick: () => (editor.hidden ? start() : commit()) }, ico("pencil"), " Rename");
    function start() {
      editor.hidden = false;
      name.hidden = true;
      renameBtn.replaceChildren(ico("check"), " Save");
      editor.focus();
      editor.select();
    }
    function stop() {
      editor.hidden = true;
      name.hidden = false;
      renameBtn.replaceChildren(ico("pencil"), " Rename");
    }
    function commit() {
      const v = editor.value.trim().toLowerCase();
      if (v === icon.name) return stop();
      const bad = nameProblem(v, icons.filter((i) => i.id !== icon.id).map((i) => i.name));
      if (bad) return say(bad, true);
      run(() => mutate((list) => renameIcon(list, icon.id, v)));
    }
    return h("div", { class: "ip-card" },
      h("div", { class: "ip-sws", role: "img", "aria-label": `${icon.name}, shown in five colours` }, swatches),
      h("div", { class: "ip-row" }, name, editor),
      h("div", { class: "ip-actions" },
        renameBtn,
        h("button", { type: "button", class: "danger", "aria-label": `Delete ${icon.name}`, onClick: async () => {
          if (!await confirmDialog(`Delete the icon "${icon.name}"? Places that use it show a placeholder until you pick another icon.`, { title: "Delete icon", confirmLabel: "Delete" })) return;
          run(() => mutate((list) => ({ icons: removeIcon(list, icon.id) })));
        } }, ico("trash"), " Delete")),
      h("div", { class: "hint ip-ref" }, icon.kind.toUpperCase(), " · ", h("code", {}, customRef(icon.name))));
  }
  async function addFiles(files) {
    for (const file of files) {
      await run(async () => {
        const part = await readIconFile(file);
        const r = await mutate((list) => addIcon(list, { id: newId(), name: uniqueName(file.name, list.map((i) => i.name)), ...part }));
        say(`Added "${r.icon.name}".`);
      });
    }
  }
  const input = h("input", { type: "file", accept: ".svg,.png,image/svg+xml,image/png", multiple: true, class: "ip-file", "aria-label": "Add icon files (SVG or PNG)", onChange: (e) => {
    const f = [...e.target.files];
    e.target.value = "";
    if (f.length) addFiles(f);
  } });
  const drop = h("div", { class: "ip-drop", tabindex: "0", role: "button", "aria-label": "Add icons: choose SVG or PNG files, or drop them here", onClick: () => input.click(), onKeydown: (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  } }, ico("image-plus"), " Add icons… ", h("span", { class: "hint" }, "SVG or PNG, or drop files here"), input);
  for (const t of ["dragenter", "dragover"]) drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.add("over");
  });
  for (const t of ["dragleave", "drop"]) drop.addEventListener(t, () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = [...(e.dataTransfer?.files ?? [])];
    if (f.length) addFiles(f);
  });
  draw();
  openModal({
    title: `Icons · ${repo.title || "Repository"}`,
    content: h("div", { class: "icons-panel" },
      h("details", { class: "ip-guide" },
        h("summary", {}, "How to make an icon"),
        h("ul", {}, GUIDE.map((t) => h("li", {}, t)))),
      drop, msg, usage, grid),
    actions: [{ label: "Close", class: "primary" }],
    onClose: () => env.rerender?.()
  });
}
