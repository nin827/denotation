// Rename a database (its Label = title, shown everywhere; its Name = identifier used in formulas: #column.<name>.<col>,
// #row.<name>.<row>; unique among databases ignoring case, see dbNames.js) and set its primary key.
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { colLabel, lowerAscii } from "../columnNames.js";
import { NAME_MAX, DB_NAME_RULE, dbNameProblem, primaryKeyProblem, primaryKeyIds, primaryKeyColumns, joinKey } from "../dbNames.js";
/** Names are lowercase: capital letters typed (or pasted) into a name field become lowercase at once, keeping the caret. */
const lowerAsTyped = (e) => {
  const el = e.target;
  if (e.isComposing || !/[A-Z]/.test(el.value)) return;
  const a = el.selectionStart;
  const b = el.selectionEnd;
  el.value = lowerAscii(el.value);
  try {
    el.setSelectionRange(a, b);
  } catch {}
};

export function openDbRename(env, db) {
  const problem = () => dbNameProblem(lowerAscii(nameInput.value.trim()), env.pages(), db.id);
  const nameNote = h("span", { class: "field-note repo-name-note", role: "status", "aria-live": "polite" });
  const checkName = () => {
    const bad = problem();
    nameNote.classList.toggle("bad", !!bad);
    nameNote.replaceChildren(...(bad ? [ico("triangle-exclamation-point"), ` ${bad}.`] : [ico("circle-check"), ` ${DB_NAME_RULE}. Unique among databases.`]));
    const btn = document.querySelector(".modal-actions button.db-rename-ok");
    if (btn) btn.disabled = !!bad;
  };
  const labelInput = h("input", { type: "text", class: "db-label-input", value: db.title || "", maxlength: 200, placeholder: "Untitled", "aria-label": "Label" });
  const nameInput = h("input", {
    type: "text", class: "db-name-input", value: db.name || "", maxlength: NAME_MAX, spellcheck: false, autocapitalize: "off", autocomplete: "off",
    "aria-label": "Name", onInput: (e) => {
      lowerAsTyped(e);
      checkName();
    }
  });
  const submit = () => document.querySelector(".modal-actions button.db-rename-ok")?.click();
  for (const el of [labelInput, nameInput]) el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  });
  openModal({
    title: "Rename database",
    content: h(
      "div",
      { class: "repo-rename" },
      h("label", {}, "Label", labelInput, h("span", { class: "field-note" }, "Shown in the sidebar, pickers and cards.")),
      h("label", {}, "Name", nameInput, nameNote),
      h("span", { class: "field-note" }, "Formulas use the name: #column.<name>.<column>, #row.<name>.<row>. Formulas that use the old name follow the change.")
    ),
    actions: [{ label: "Cancel" }, { label: "Rename", class: "primary db-rename-ok", run: async () => {
      const bad = problem();
      if (bad) throw new Error(`${bad}.`);
      await env.persistence.flush();
      await env.ws.renameDatabase(db.id, { label: labelInput.value, name: lowerAscii(nameInput.value.trim()) });
      await env.refresh();
      env.rerender();
    } }]
  });
  checkName();
  labelInput.focus();
  labelInput.select();
}

/** The "Primary key…" dialog: which columns identify a row for #row.<db>.<row> (default: the first text column). Saving marks them as key columns (ws.setPrimaryKey). */
export function openPrimaryKey(env, db) {
  const cols = (db.columns ?? []).filter((c) => c.type !== "relation" && c.type !== "backlink");
  const chosen = new Set(primaryKeyIds(db));
  const note = h("span", { class: "field-note", role: "status", "aria-live": "polite" });
  const picked = () => cols.filter((c) => chosen.has(c.id)).map((c) => c.id);
  const refresh = () => {
    const ids = picked();
    const bad = primaryKeyProblem(db, ids);
    const eff = primaryKeyColumns({ ...db, primaryKey: ids.length ? ids : undefined });
    note.classList.toggle("bad", !!bad);
    note.replaceChildren(bad
      ? [ico("triangle-exclamation-point"), ` ${bad}.`]
      : `${ids.length ? "" : "Default: "}rows are found by ${eff.length ? eff.map((c) => colLabel(c)).join(" + ") : "id only"}. Written #row.${db.name || "<name>"}.${eff.length > 1 ? `[${joinKey(eff.map((c) => c.name))}]` : eff[0]?.name ?? "<id>"}`);
    const btn = document.querySelector(".modal-actions button.db-key-ok");
    if (btn) btn.disabled = !!bad;
  };
  openModal({
    title: "Primary key",
    content: h(
      "div",
      { class: "repo-rename" },
      h("span", { class: "field-note" }, "The column(s) whose value names a row in formulas: #row.<database>.<value>. Pick several for a composite key, written [a|b] in the columns' order. Row ids always work. The key's text and number columns become key columns: blank and duplicate values are marked in every view."),
      ...cols.map((c) => h("label", { class: "checkbox-row" },
        h("input", { type: "checkbox", checked: chosen.has(c.id), "aria-label": colLabel(c), onChange: (e) => {
          if (e.target.checked) chosen.add(c.id);
          else chosen.delete(c.id);
          refresh();
        } }), ` ${colLabel(c)}`)),
      note
    ),
    actions: [{ label: "Cancel" }, { label: "Save", class: "primary db-key-ok", run: async () => {
      await env.persistence.flush();
      await env.ws.setPrimaryKey(db.id, picked());
      await env.refresh();
      env.rerender();
    } }]
  });
  refresh();
}
