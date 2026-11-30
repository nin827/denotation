// Dialogs for sharing page properties: choosing pages to copy a property to, and how a duplicate gets its properties.
// Data rules live in ../repoProps.js.
import { h } from "./dom.js";
import { pageIcon } from "../icons/index.js";
import { openModal } from "./modal.js";
import { descendantIds } from "../workspace.js";
import { findRepo } from "../constants.js";
import { effectiveProps } from "../repoProps.js";

const MODES = [
  ["break", "Break", "Independent copies: each page keeps its own property, edits do not follow."],
  ["unique", "Unique (linked)", "Linked: renaming or changing the property on one page changes it on all linked pages. Values stay per page."]
];
function modeRadios(name, initial = "break") {
  const radios = MODES.map(([value, label, hint]) => h("label", { class: "share-mode" },
    h("input", { type: "radio", name, value, checked: value === initial }), h("span", {}, h("strong", {}, ` ${label}`), h("span", { class: "hint" }, ` ${hint}`))));
  return { el: h("fieldset", { class: "share-modes" }, h("legend", {}, "How to copy"), radios), value: () => radios.map((l) => l.firstChild).find((i) => i.checked)?.value ?? "break" };
}

/** Pick pages (checkbox list with search) and a copy mode. Resolves { ids, mode } or null (cancelled). */
export function pickPages({ propName, pages }) {
  return new Promise((resolve) => {
    const chosen = new Set();
    let done = false;
    const q = h("input", { type: "search", placeholder: "Search pages", "aria-label": "Search pages", style: "font-size:16px" });
    const list = h("div", { class: "share-list", role: "group", "aria-label": "Pages" });
    const count = h("p", { class: "hint", "aria-live": "polite" });
    const draw = () => {
      const t = q.value.trim().toLowerCase();
      const shown = pages.filter((p) => !t || (p.title || "Untitled").toLowerCase().includes(t)).slice(0, 200);
      list.replaceChildren(...(shown.length ? shown.map((p) => h("label", { class: "multi-opt" },
        h("input", { type: "checkbox", checked: chosen.has(p.id), onChange: (e) => {
          if (e.target.checked) chosen.add(p.id);
          else chosen.delete(p.id);
          count.textContent = `${chosen.size} selected`;
        } }),
        pageIcon(p), h("span", {}, ` ${p.title || "Untitled"}`))) : [h("p", { class: "hint" }, "No pages.")]));
      count.textContent = `${chosen.size} selected`;
    };
    q.addEventListener("input", draw);
    draw();
    const modes = modeRadios("share-mode");
    openModal({
      title: `Copy "${propName}" to pages`,
      content: h("div", { class: "share-dialog" }, q, list, count, modes.el),
      actions: [{ label: "Cancel" }, { label: "Copy", class: "primary", run: () => {
        done = true;
        resolve({ ids: [...chosen], mode: modes.value() });
      } }],
      onClose: () => {
        if (!done) resolve(null);
      }
    });
  });
}

/** How should a duplicate get its properties? Resolves "break" | "unique" | null (cancelled). */
export function askDuplicateProps() {
  return new Promise((resolve) => {
    let done = false;
    const modes = modeRadios("dup-mode");
    openModal({
      title: "Duplicate properties",
      content: h("div", { class: "share-dialog" }, h("p", {}, "This page has properties. How should the copy get them? Repo-wide properties stay repo-wide either way, and values are copied."), modes.el),
      actions: [{ label: "Cancel" }, { label: "Duplicate", class: "primary", run: () => {
        done = true;
        resolve(modes.value());
      } }],
      onClose: () => {
        if (!done) resolve(null);
      }
    });
  });
}

/**
 * Duplicates a page (and its sub-pages). When any copied page has properties, asks how the copies get them first (one answer for
 * all copied pages; default Break). Resolves the new root page, or null when the dialog was cancelled.
 */
export async function duplicateWithProps(ws, pages, id) {
  const ids = descendantIds(pages, id);
  const root = pages.find((p) => p.id === id);
  let propMode = "break";
  if (root && root.type !== "repo") {
    const repo = findRepo(pages, id);
    if (pages.some((p) => ids.has(p.id) && effectiveProps(p, repo).length)) {
      propMode = await askDuplicateProps();
      if (!propMode) return null;
    }
  }
  return ws.duplicatePage(id, { propMode });
}
