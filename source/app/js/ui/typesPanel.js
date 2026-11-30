// The repository's type library for Custom (JSON) columns (ticket 025): list, add, rename, edit as text with the
// syntax-coloured editor, delete. Rules and data live in ../typeLibrary.js and ../typeTree.js; this file only draws and asks.
//
// The panel never touches storage. It calls `save(change)` and, once that resolves, shows the result:
//   change = {
//     types,       the new library (array of { id, name, schema })
//     oldTypes,    the library before this edit (needed to read rows that still hold the old ids)
//     columns,     [{ dbId, before, after }] json columns whose definition changes (unlinked columns: typeRef -> schema)
//     renames, typeId   (text edits) the field renames [{from, to}] to follow in filters and sorts of the columns using the type
//     purge,       { change, typeId, columns: [{ dbId, column }] }: `change` is the edit ({ dropped, converted }) and `columns` the
//                  columns (as they were) whose rows must go through it: for each, rows ->
//                  typeLibrary.purgeRowValues(column, rows, change, oldTypes, types, { typeId }); save the returned rows
//   }
// `getColumns()` returns every json column of the repository: [{ dbId, dbTitle, column }] (a promise is fine). While it has not
// resolved, or after it failed, deleting a type and any edit that drops or converts values are blocked (they could orphan columns).
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { confirmDialog, toast } from "./dialogs.js";
import { codeArea } from "./jsonCode.js";
import { addType, renameType, setTypeText, removeType, typeUsage, typeText, nameProblem, MAX_TYPES, MAX_TYPE_NAME } from "../typeLibrary.js";

let uid = 0;

/**
 * Ask what happened to keys / words that disappeared from a type text: for each pending entry "removed" (its values are
 * deleted) or "renamed to <new name>". Resolves with answers { [id]: newName | null } or null when cancelled.
 * Also used by the column editor for a column's own type.
 */
export function askRemovals(pending, { title = "Keys removed from the type" } = {}) {
  return new Promise((resolve) => {
    const group = (p) => `${p.kind}|${p.path}`;
    const sizes = new Map();
    for (const p of pending) sizes.set(group(p), (sizes.get(group(p)) ?? 0) + 1);
    const rows = pending.map((p) => {
      const where = p.path ? `${p.path}.` : "";
      const label = `${p.kind === "choice" ? "Word" : "Key"} “${where}${p.name}”`;
      const sel = h(
        "select",
        { "aria-label": `${label}: removed or renamed`, "data-key": p.key },
        h("option", { value: "?" }, "Choose…"),
        h("option", { value: "" }, "Removed (its values are deleted)"),
        p.candidates.map((c) => h("option", { value: `=${c}` }, `Renamed to “${c}”`))
      );
      // a rename is only preselected for an obvious 1:1 pairing (one entry gone and one new in the same place)
      sel.value = sizes.get(group(p)) === 1 && p.candidates.length === 1 ? `=${p.candidates[0]}` : "?";
      return { p, sel, el: h("label", { class: "ip-field rs-field" }, h("span", {}, label, " is no longer in the text"), sel) };
    });
    openModal({
      title,
      content: h(
        "div",
        {},
        h("p", {}, "Each of these is missing from the new text. Choose whether it was removed or renamed, so no value is lost by accident."),
        rows.map((r) => r.el),
        h("p", { class: "hint" }, "Removed entries are deleted from every cell that uses this type. Everything else stays as it is.")
      ),
      actions: [
        { label: "Cancel" },
        { label: "Apply", class: "primary", run: () => {
          const answers = {};
          const taken = new Set();
          for (const { p, sel } of rows) {
            if (sel.value === "?") throw new Error(`Choose what happened to “${p.name}”.`);
            if (sel.value === "") answers[p.key] = null;
            else {
              const name = sel.value.slice(1);
              const k = `${group(p)}|${name}`;
              if (taken.has(k)) throw new Error(`Two entries cannot both be renamed to “${name}”.`);
              taken.add(k);
              answers[p.key] = name;
            }
          }
          resolve(answers);
        } }
      ],
      onClose: () => resolve(null)
    });
  });
}

/**
 * Build the panel. `getTypes()` returns the current library, `getColumns()` the repository's json columns
 * (see the file header), `save(change)` persists (see the header).
 */
export function createTypesPanel({ getTypes, getColumns = () => [], save }) {
  const root = h("div", { class: "rs-panel ty", role: "tabpanel" });
  let types = [...(getTypes() ?? [])];
  let columns = [];
  let busy = false;
  let columnsOk = false; // the columns loaded: destructive actions wait for it
  const open = new Set(); // expanded type ids

  const refreshColumns = async () => {
    try {
      columns = [...((await getColumns()) ?? [])];
      columnsOk = true;
    } catch {
      columns = [];
      columnsOk = false;
    }
    return columnsOk;
  };
  const NEED_COLUMNS = "The columns that use types could not be read, so this change is blocked. Close the dialog and try again.";
  const cols = () => columns.map((c) => c.column);
  const persist = async (change) => {
    if (busy) return false;
    busy = true;
    try {
      await save(change);
      types = change.types;
      await refreshColumns();
      return true;
    } catch (e) {
      toast(e?.message || "Could not save the types.", "error");
      return false;
    } finally {
      busy = false;
      draw();
    }
  };
  const NO_PURGE = { change: { dropped: [], converted: [] }, typeId: null, columns: [] };
  const purgeOf = (typeId, r) => ({ change: { dropped: r.dropped, converted: r.converted }, typeId, columns: columns.filter((c) => c.column.typeRef === typeId || typeUsage(types, typeId, [c.column]).columns.length).map(({ dbId, column }) => ({ dbId, column })) });

  // ---------- add ----------
  const addName = h("input", { type: "text", maxlength: String(MAX_TYPE_NAME), placeholder: "New type name", "aria-label": "New type name" });
  const addNote = h("p", { class: "je-raw-err", role: "status" });
  const doAdd = async () => {
    if (types.length >= MAX_TYPES) {
      addNote.textContent = "That is the most types a repository can hold.";
      return;
    }
    const r = addType(types, addName.value, "Dictionary{name: String}");
    if (r.status !== "ok") {
      addNote.textContent = r.error;
      return;
    }
    addNote.textContent = "";
    open.add(r.type.id);
    const ok = await persist({ types: r.types, oldTypes: types, columns: [], purge: NO_PURGE });
    if (ok) addName.value = "";
  };
  addName.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      doAdd();
    }
  });
  addName.addEventListener("input", () => {
    addNote.textContent = addName.value.trim() ? nameProblem(addName.value, types) : "";
  });

  // ---------- one type ----------
  function typeCard(t) {
    const usage = typeUsage(types, t.id, cols());
    const used = [usage.columns.length ? `${usage.columns.length} column${usage.columns.length === 1 ? "" : "s"}` : "", usage.types.length ? `${usage.types.length} type${usage.types.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
    const isOpen = open.has(t.id);
    const body = h("div", { class: "ty-body", hidden: !isOpen });
    const head = h(
      "div",
      { class: "ty-head", style: "display:flex;gap:var(--sp-8,8px);align-items:center;flex-wrap:wrap" },
      h("button", { type: "button", class: "icon", "aria-expanded": String(isOpen), "aria-label": `${isOpen ? "Collapse" : "Expand"} ${t.name}`, onClick: () => {
        if (isOpen) open.delete(t.id);
        else open.add(t.id);
        draw();
      } }, ico(isOpen ? "chevron-down" : "chevron-right")),
      h("strong", { class: "ty-name", style: "min-width:0;overflow-wrap:anywhere" }, t.name),
      h("span", { class: "hint", style: "flex:1" }, used ? `Used by ${used}` : "Not used yet")
    );
    if (isOpen) fillBody(body, t, usage);
    return h("section", { class: "ty-card", "data-type": t.name, style: "border:1px solid var(--border);border-radius:var(--radius);padding:var(--sp-8,8px);margin-bottom:var(--sp-8,8px)" }, head, body);
  }
  function fillBody(body, t, usage) {
    const name = h("input", { type: "text", value: t.name, maxlength: String(MAX_TYPE_NAME), "aria-label": "Type name" });
    const nameNote = h("span", { class: "je-raw-err", role: "status" });
    const rename = async () => {
      const r = renameType(types, t.id, name.value);
      if (r.status !== "ok") {
        nameNote.textContent = r.error;
        return;
      }
      if (r.types.find((x) => x.id === t.id).name === t.name) return;
      await persist({ types: r.types, oldTypes: types, columns: [], purge: NO_PURGE });
    };
    name.addEventListener("change", rename);
    const area = h("textarea", { class: "je-raw", rows: 8, spellcheck: false, "aria-label": `${t.name} as type text` });
    area.value = typeText(types, t.id);
    const note = h("p", { class: "je-raw-err", role: "status" });
    const saveBtn = h("button", { type: "button", class: "primary", onClick: async () => {
      note.textContent = "";
      await refreshColumns();
      let answers;
      for (let round = 0; round < 8; round++) {
        const r = setTypeText(types, t.id, area.value, { answers });
        if (r.status === "error") {
          note.replaceChildren(ico("triangle-exclamation-point"), ` ${r.error}`);
          return;
        }
        if (r.status === "ask") {
          const got = await askRemovals(r.pending);
          if (!got) return;
          answers = { ...answers, ...got };
          continue;
        }
        const ids = r.dropped;
        if (!columnsOk) { // the rows of the columns that use this type must be brought along: wait for the columns
          note.replaceChildren(ico("triangle-exclamation-point"), ` ${NEED_COLUMNS}`);
          return;
        }
        const ok = await persist({ types: r.types, oldTypes: types, columns: [], purge: purgeOf(t.id, r), renames: r.renames, typeId: t.id });
        if (ok) toast(ids.length ? `Saved ${t.name}; ${ids.length} removed entr${ids.length === 1 ? "y" : "ies"} dropped from the values.` : `Saved ${t.name}`, "success");
        return;
      }
    } }, ico("check"), " Save type");
    const resetBtn = h("button", { type: "button", onClick: () => {
      area.value = typeText(types, t.id);
      note.textContent = "";
    } }, "Revert");
    const delBtn = h("button", { type: "button", class: "danger", disabled: !columnsOk, title: columnsOk ? "" : "Waiting for the columns to load", onClick: async () => {
      if (!(await refreshColumns())) {
        toast(NEED_COLUMNS, "error");
        draw();
        return;
      }
      const usage = typeUsage(types, t.id, cols());
      const copies = usage.columns.length;
      const ok = await confirmDialog(
        copies || usage.types.length
          ? `“${t.name}” is used by ${[copies ? `${copies} column${copies === 1 ? "" : "s"}` : "", usage.types.length ? `${usage.types.length} other type${usage.types.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")}. They keep working: each gets its own copy of the type and no value changes.`
          : `Delete the type “${t.name}”?`,
        { title: "Delete type", confirmLabel: copies || usage.types.length ? "Copy into them and delete" : "Delete" }
      );
      if (!ok) return;
      const r = removeType(types, t.id, columns.map((c) => c.column));
      if (r.status !== "ok") {
        toast(r.error, "error");
        return;
      }
      const changed = columns.map((c, i) => ({ dbId: c.dbId, before: c.column, after: r.columns[i] })).filter((c) => c.after !== c.before);
      open.delete(t.id);
      await persist({ types: r.types, oldTypes: types, columns: changed, purge: NO_PURGE });
    } }, ico("trash"), " Delete");
    const using = usage.columns.length
      ? h("p", { class: "hint" }, "Columns: ", columns.filter((c) => usage.columns.includes(c.column)).map((c) => `${c.dbTitle ? `${c.dbTitle} · ` : ""}${c.column.label || c.column.name}`).join(", "))
      : null;
    body.append(
      h("label", { class: "ip-field rs-field" }, h("span", {}, "Name"), name, nameNote),
      h("div", { class: "ip-field rs-field" }, h("span", {}, "Type text"), codeArea(area, { language: "type" })),
      h("p", { class: "hint" }, "Words: String, bool, int(0..10), float, (\"a\", \"b\"), Array[…], Dictionary{key: type}, any, join alternatives with |. Another type: @Name. Renaming a key asks before any value is dropped."),
      note,
      using,
      h("div", { class: "ty-actions", style: "display:flex;flex-wrap:wrap;gap:var(--sp-8,8px)" }, saveBtn, resetBtn, delBtn)
    );
  }

  function draw() {
    root.replaceChildren(
      h("p", { class: "hint" }, "Types are shared by every Custom (JSON) column of this repository. Edit one here and all linked columns follow; values keep working through renames because they are stored by internal ids."),
      h("div", { class: "ty-add", style: "display:flex;gap:var(--sp-8,8px);align-items:center;margin-bottom:var(--sp-8,8px)" }, addName, h("button", { type: "button", class: "primary", onClick: doAdd }, ico("plus"), " Add type")),
      addNote,
      ...(types.length ? types.map(typeCard) : [h("div", { class: "ip-empty" }, "No types yet.")])
    );
  }
  refreshColumns().then(draw);
  draw();
  return { el: root, refresh: async () => { types = [...(getTypes() ?? [])]; await refreshColumns(); draw(); }, types: () => types };
}

/** The panel in a dialog (⋯ → Repository → Types…). */
export function openTypesDialog(deps, { title = "Types" } = {}) {
  const panel = createTypesPanel(deps);
  openModal({ title: `${title}`, content: h("div", { class: "ty-dialog je-modal" }, panel.el), actions: [{ label: "Close", class: "primary" }] });
  return panel;
}
