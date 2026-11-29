// Multi-select and relation cells: their chips and their pickers (a searchable checklist in a dialog).
import { validate, choiceBlock } from "../schema.js";
import { titleEntry, relationItems } from "../relationIndex.js";
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";

/** Columns edited with a picker (a checklist dialog) rather than an inline input. */
export const isPicker = (col) => col?.type === "multiSelect" || col?.type === "relation";
/** Most matches a picker lists at once (big related databases: search to narrow). */
export const PICK_MAX = 200;

/** Case-insensitive substring filter of picker items ({ id, label }), at most `max` (returns { shown, total }). */
export function filterItems(items, query, max = PICK_MAX) {
  const q = String(query ?? "").trim().toLowerCase();
  const shown = [];
  let total = 0;
  for (const it of items) {
    if (q && !String(it.label).toLowerCase().includes(q)) continue;
    total++;
    if (shown.length < max) shown.push(it);
  }
  return { shown, total };
}

/**
 * The chips of a multi-select or relation value. Relation chips are links to the related rows (`#row-<id>`); a click on
 * one navigates without opening the cell's editor. A relation whose target is not loaded yet shows a count.
 */
export function chipNodes(col, value) {
  const list = Array.isArray(value) ? value : [];
  if (col.type === "multiSelect") return list.map((o) => h("span", { class: "chip pick-chip", title: String(o) }, String(o)));
  if (col.type !== "relation") return [];
  if (list.length && !titleEntry(col.config?.target)) {
    return [h("span", { class: "chip pick-chip pick-unloaded", title: "The related database is not loaded yet" }, `${list.length} related`)];
  }
  return relationItems(col, list).map((it) => h("a", {
    class: "chip pick-chip rel-chip",
    href: `#row-${it.id}`,
    title: `Open ${it.title}`,
    onClick: (e) => e.stopPropagation(),
    onKeydown: (e) => e.stopPropagation()
  }, it.title));
}

/** Opens the picker of a multi-select or relation cell; onSave(value) gets the validated new value. */
export function openPicker(col, value, onSave) {
  return col.type === "relation" ? openRelationPicker(col, value, onSave) : openMultiSelectEditor(col, value, onSave);
}

export function openMultiSelectEditor(col, value, onSave) {
  const options = Array.isArray(col.config?.options) ? col.config.options : [];
  const items = options.map((o) => ({ id: o, label: o }));
  // values that are no longer options are dropped on save
  const draft = (Array.isArray(value) ? value : []).filter((v) => options.includes(v));
  pickerDialog(col, { items, draft, single: false, blocked: (list, id) => choiceBlock(col.config, list, id), empty: options.length ? "No matching options." : "This column has no options yet. Add them in the column settings.", onSave });
}

export function openRelationPicker(col, value, onSave) {
  const entry = titleEntry(col.config?.target);
  const ids = (Array.isArray(value) ? value : []).filter((v) => typeof v === "string");
  // dangling ids (deleted rows) are dropped silently; without a loaded target every id is kept as it is
  const draft = entry ? ids.filter((id) => entry.titles.has(id)) : [...new Set(ids)];
  const items = entry ? [...entry.titles].map(([id, title]) => ({ id, label: title })) : [];
  const labelOf = (id) => entry?.titles.get(id) ?? `Row ${id.slice(0, 8)} (not loaded)`;
  pickerDialog(col, {
    items,
    draft,
    single: col.config?.limit === 1,
    labelOf,
    note: entry ? null : h("p", { class: "hint pick-note" }, ico("info"), " Open the related database once to load its rows. You can still remove rows here."),
    empty: entry ? (items.length ? "No matching rows." : "The related database has no rows.") : "",
    onSave
  });
}

function pickerDialog(col, { items, draft, single, blocked = null, labelOf = (id) => id, note = null, empty, onSave }) {
  const uid = `pk-${Math.random().toString(36).slice(2, 8)}`;
  const chosen = h("div", { class: "pick-chosen", "aria-live": "polite" });
  const search = h("input", { type: "search", class: "pick-search", placeholder: items.length ? "Search" : "Nothing to search", "aria-label": `Search ${col.name}`, "aria-controls": `${uid}-list`, disabled: !items.length, autocomplete: "off" });
  const list = h("div", { class: "pick-list", id: `${uid}-list`, role: "group", "aria-label": single ? `${col.name}: choose one` : `${col.name}: choose any` });
  const more = h("p", { class: "hint pick-more", role: "status" });
  const has = (id) => draft.includes(id);
  const syncChecks = () => {
    for (const box of list.querySelectorAll("input[type=checkbox]")) {
      box.checked = has(box.dataset.id);
      const why = !box.checked && blocked ? blocked(draft, box.dataset.id) : null;
      box.disabled = !!why;
      box.title = why ?? "";
      box.closest("label")?.classList.toggle("blocked", !!why);
    }
  };
  const drawChosen = () => {
    chosen.replaceChildren(...(draft.length ? draft.map((id) => h(
      "span",
      { class: "chip pick-chip pick-sel" },
      h("span", { class: "pick-sel-text" }, labelOf(id)),
      h("button", { type: "button", class: "icon pick-x", title: `Remove ${labelOf(id)}`, "aria-label": `Remove ${labelOf(id)}`, onClick: () => {
        toggle(id, false);
        search.focus();
      } }, ico("x"))
    )) : [h("span", { class: "hint pick-none" }, "Nothing chosen")]));
  };
  function toggle(id, on) {
    const i = draft.indexOf(id);
    if (on && i < 0) {
      if (single) draft.length = 0;
      draft.push(id);
    } else if (!on && i >= 0) draft.splice(i, 1);
    drawChosen();
    syncChecks();
  }
  const drawList = () => {
    const { shown, total } = filterItems(items, search.value);
    list.replaceChildren(...shown.map((it) => h(
      "label",
      { class: "pick-opt" },
      h("input", { type: "checkbox", "data-id": it.id, checked: has(it.id), onChange: (e) => toggle(it.id, e.target.checked) }),
      h("span", { class: "pick-label" }, it.label)
    )));
    syncChecks();
    if (!total && empty) list.append(h("p", { class: "hint pick-empty" }, empty));
    more.textContent = total > shown.length ? `Showing ${shown.length} of ${total} matches. Type to narrow the list.` : "";
  };
  const boxes = () => [...list.querySelectorAll("input[type=checkbox]")];
  search.addEventListener("input", drawList);
  search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      boxes()[0]?.focus();
    } else if (e.key === "Enter") {
      // Enter toggles the first match
      e.preventDefault();
      const first = boxes()[0];
      if (first && !first.disabled) toggle(first.dataset.id, !first.checked);
    }
  });
  list.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = boxes();
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === "ArrowUp" && i === 0) search.focus();
    else all[Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
  });
  drawChosen();
  drawList();
  openModal({
    title: col.name,
    content: h(
      "div",
      { class: "pick" },
      note,
      single ? h("p", { class: "hint" }, "One row: choosing another replaces it.") : null,
      chosen,
      search,
      list,
      more
    ),
    actions: [{ label: "Cancel" }, { label: "Save", class: "primary", run: () => {
      const r = validate(col, [...draft]);
      if (!r.ok) throw new Error(r.error);
      onSave(r.value);
    } }]
  });
  requestAnimationFrame(() => (items.length ? search : chosen.querySelector("button"))?.focus());
}
