import { colLabel } from "../columnNames.js";
// Choice and relation cells: their chips and their pickers (a searchable checklist in a dialog).
import { validate, choiceBlock } from "../schema.js";
import { choiceLabel, refId, itemOk, itemFromText, findPages, makeRef, allowsText, allowsNumber, allowsRefs } from "../choice.js";
import { titleEntry, relationItems } from "../relationIndex.js";
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { titleColumn } from "../relations.js";
import { isTrashed, isArchived } from "../workspace.js";

// The workspace, for "+ New row" in the relation picker (set by app.js, and by each database view with `own` = the view's
// own database { dbId, addRow(patch) } so a self relation adds the row to the open view). Without it the button is not offered.
let rowWs = null;
let rowOwn = null;
export const setRowCreator = (ws, own = null) => {
  rowWs = ws && typeof ws.createRow === "function" && typeof ws.getPage === "function" ? ws : null;
  rowOwn = rowWs ? own : null;
};

/** Columns edited with a picker (a checklist dialog) rather than an inline input. */
export const isPicker = (col) => col?.type === "multiSelect" || col?.type === "relation";
/** Most matches a picker lists at once (big related databases: search to narrow). */
const PICK_MAX = 200;

/** Case-insensitive substring filter of picker items ({ id, label }), at most `max` (returns { shown, total }). */
function filterItems(items, query, max = PICK_MAX) {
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
 * The chips of a choice or relation value. Relation chips are links to the related rows (`#row-<id>`); a click on
 * one navigates without opening the cell's editor. A relation whose target is not loaded yet shows a count.
 */
export function chipNodes(col, value) {
  const list = Array.isArray(value) ? value : [];
  if (col.type === "multiSelect") {
    return list.map((o) => {
      const id = refId(col.config, o);
      const label = choiceLabel(col.config, o);
      // an @ page reference is a link to the page; a click on it does not open the cell's editor
      return id === null
        ? h("span", { class: "chip pick-chip", title: label }, label)
        : h("a", { class: "chip pick-chip is-ref", href: `#page-${id}`, title: `Open ${label.slice(1)}`, onClick: (e) => e.stopPropagation(), onKeydown: (e) => e.stopPropagation() }, label);
    });
  }
  if (col.type !== "relation" && col.type !== "backlink") return [];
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

/** Opens the picker of a choice or relation cell; onSave(value) gets the validated new value. */
export function openPicker(col, value, onSave) {
  return col.type === "relation" ? openRelationPicker(col, value, onSave) : openMultiSelectEditor(col, value, onSave);
}

function openMultiSelectEditor(col, value, onSave) {
  const cfg = col.config || {};
  const options = Array.isArray(cfg.options) ? cfg.options : [];
  const items = options.map((o) => ({ id: o, label: o }));
  // listed options, custom values and @ references stay; anything else is dropped on save
  const draft = (Array.isArray(value) ? value : []).filter((v) => itemOk(cfg, v));
  const custom = allowsText(cfg) || allowsNumber(cfg);
  const extra = custom || allowsRefs(cfg)
    ? {
      parse: (text) => itemFromText(cfg, text),
      refs: allowsRefs(cfg) ? (q) => findPages(q, 12).map((p) => ({ id: makeRef(p.id), label: `@${p.title}` })) : null,
      hint: [custom ? `Type ${allowsText(cfg) && allowsNumber(cfg) ? "text or a number" : allowsNumber(cfg) ? "a number" : "text"} and press Enter to add it` : "", allowsRefs(cfg) ? "type @ or @@ to link a page" : ""].filter(Boolean).join("; ")
    }
    : null;
  pickerDialog(col, {
    items, draft, single: false, extra, labelOf: (v) => choiceLabel(cfg, v), blocked: (list, id) => choiceBlock(cfg, list, id),
    empty: options.length ? "No matching options." : extra ? "" : "This column has no options yet. Add them in the column settings.", onSave
  });
}

const isRowIdish = (id) => typeof id === "string" && id.length > 0;

function openRelationPicker(col, value, onSave) {
  const entry = titleEntry(col.config?.target);
  const ids = (Array.isArray(value) ? value : []).filter((v) => typeof v === "string");
  // dangling ids (deleted rows) are dropped silently; without a loaded target every id is kept as it is
  const draft = entry ? ids.filter((id) => entry.titles.has(id)) : [...new Set(ids)];
  const items = entry ? [...entry.titles].map(([id, title]) => ({ id, label: title })) : [];
  const labelOf = (id) => entry?.titles.get(id) ?? `Row ${id.slice(0, 8)} (not loaded)`;
  const dlg = pickerDialog(col, {
    canCreate: !!entry && !!rowWs,
    items,
    draft,
    single: col.config?.limit === 1,
    labelOf,
    note: entry ? null : h("p", { class: "hint pick-note" }, ico("info"), " Open the related database once to load its rows. You can still remove rows here."),
    empty: entry ? (items.length ? "No matching rows." : "The related database has no rows.") : "",
    onSave
  });
  if (entry && rowWs) enableCreate(col, entry, dlg);
}

/** "+ New row": offered only when the target database can take rows (not locked, trashed or archived). */
async function enableCreate(col, entry, dlg) {
  const ws = rowWs;
  const own = rowOwn;
  const target = col.config?.target;
  if (!isRowIdish(target)) return;
  let db = null;
  try {
    db = await ws.getPage(target);
    const pages = ws.listPages ? await ws.listPages() : [db];
    if (!db || db.type !== "database" || db.sourceId || db.locked || db.trashedAt || db.archivedAt) return;
    if (isTrashed(pages, db) || isArchived(pages, db)) return;
  } catch {
    return;
  }
  const tcol = titleColumn(db);
  if (!tcol) return;
  dlg.setCreate(async (text) => {
    const r = validate(tcol, text);
    if (!r.ok) throw new Error(r.error);
    const patch = { [tcol.id]: r.value };
    const row = own && own.dbId === target ? await own.addRow(patch) : await ws.createRow(db, patch);
    entry.titles.set(row.id, text);
    entry.by = null;
    return { id: row.id, label: text, remove: () => (own && own.dbId === target ? own.removeRow(row) : ws.deleteRow(row.id)) };
  });
}

function pickerDialog(col, { items, draft, single, blocked = null, labelOf = (id) => id, note = null, empty, extra = null, canCreate = false, onSave }) {
  let create = null; // set once the target database is known to take rows (see enableCreate)
  const made = []; // rows created in this dialog: kept only when still chosen on Save
  const uid = `pk-${Math.random().toString(36).slice(2, 8)}`;
  const chosen = h("div", { class: "pick-chosen", "aria-live": "polite" });
  const search = h("input", { type: "search", class: "pick-search", placeholder: extra ? "Search or add a value" : canCreate ? "Search or type a new row title" : items.length ? "Search" : "Nothing to search", "aria-label": `Search ${colLabel(col)}`, "aria-controls": `${uid}-list`, disabled: !items.length && !extra && !canCreate, autocomplete: "off" });
  const list = h("div", { class: "pick-list", id: `${uid}-list`, role: "group", "aria-label": single ? `${colLabel(col)}: choose one` : `${colLabel(col)}: choose any` });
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
    const q = search.value.trim();
    const refMode = !!extra?.refs && q.startsWith("@");
    const { shown, total } = refMode ? { shown: extra.refs(q.replace(/^@@?/, "").trim()), total: 0 } : filterItems(items, search.value);
    list.replaceChildren(...shown.map((it) => h(
      "label",
      { class: "pick-opt" },
      h("input", { type: "checkbox", "data-id": it.id, checked: has(it.id), onChange: (e) => toggle(it.id, e.target.checked) }),
      h("span", { class: "pick-label" }, it.label)
    )));
    syncChecks();
    if (refMode) {
      if (!shown.length) list.append(h("p", { class: "hint pick-empty" }, "No page with that title."));
    } else if (extra && q) {
      const v = extra.parse(q);
      const dup = v !== null && (items.some((it) => it.id === v) || has(v));
      list.append(h("button", { type: "button", class: "pick-add", disabled: v === null || dup, onClick: () => addCustom(q) }, ico("plus"), v === null ? ` \u201c${q}\u201d can't be added here` : dup ? ` \u201c${q}\u201d is already chosen` : ` Add \u201c${q}\u201d`));
    } else if (create && q) {
      const dup = items.some((it) => String(it.label).trim().toLowerCase() === q.toLowerCase());
      if (!dup) list.append(h("button", { type: "button", class: "pick-add pick-new", disabled: creating, onClick: () => newRow(q) }, ico("plus"), ` New row \u201c${q}\u201d`));
    } else if (!total && empty) list.append(h("p", { class: "hint pick-empty" }, empty));
    more.textContent = !refMode && total > shown.length ? `Showing ${shown.length} of ${total} matches. Type to narrow the list.` : extra?.hint ? `${extra.hint[0].toUpperCase()}${extra.hint.slice(1)}.` : "";
  };
  let creating = false;
  let kept = new Set();
  async function newRow(q) {
    if (creating || !create) return;
    creating = true;
    try {
      const it = await create(q);
      items.push(it);
      made.push(it);
      toggle(it.id, true);
      search.value = "";
    } catch (err) {
      more.textContent = err?.message || "Could not create the row.";
      creating = false;
      return;
    }
    creating = false;
    drawList();
    search.focus();
  }
  function addCustom(q) {
    const v = extra.parse(q);
    if (v === null) return;
    const why = blocked ? blocked(draft, v) : null;
    if (why) {
      more.textContent = why;
      return;
    }
    toggle(v, true);
    search.value = "";
    drawList();
  }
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
      else if (!first && extra && !search.value.trim().startsWith("@")) addCustom(search.value.trim());
      else if (!first && create && search.value.trim()) newRow(search.value.trim());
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
    title: colLabel(col),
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
      kept = new Set(r.value);
    } }],
    onClose: () => {
      // rows made here but not chosen (Cancel, Escape, or removed again) are deleted
      for (const it of made) if (!kept.has(it.id)) Promise.resolve(it.remove?.()).catch(() => {});
    }
  });
  requestAnimationFrame(() => (items.length || extra || canCreate ? search : chosen.querySelector("button"))?.focus());
  return { setCreate: (fn) => {
    create = fn;
    drawList();
  } };
}
