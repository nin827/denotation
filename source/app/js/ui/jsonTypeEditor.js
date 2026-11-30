// The type section of the column editor for Custom (JSON) columns (ticket 025): where the type comes from (the column's own text or
// a type of the repository's library), the type text with colours, and what happens to the rows when the type changes.
// columnEditor.js builds `jsonTypeSection(...)` when the column is json and calls `section.commit()` from Save, before it saves the
// column. All rules are in ../typeLibrary.js; rows are written first, the column last (the caller), the repository page only for
// "also save as a library type".
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { codeArea } from "./jsonCode.js";
import { askRemovals } from "./typesPanel.js";
import { parseType, formatType, leafPaths } from "../typespec.js";
import {
  cleanTypes, typeById, typeText, jsonView, relinkColumn, unlinkColumn, setColumnText, purgeRowValues, migrateColumnToTree, typeFromColumn,
  nameProblem, rememberTypes, jsonEqual
} from "../typeLibrary.js";
import { followFieldRenames } from "./repoTypes.js";

/**
 * `draft` is the column editor's clone (changed in place by commit), `column` the stored column (null for a new one),
 * `getRepo()` the repository page (or null while unknown), `examples` [[label, text]] for the example chips.
 * Returns { parts: [elements], commit() }; commit resolves true (go on saving) or false (cancelled), or throws a message.
 */
export function jsonTypeSection({ draft, column, ws, dbId, getRepo, examples = [], rows = [] }) {
  const repoTypes = () => {
    const repo = getRepo?.();
    return repo ? cleanTypes(repo.types) : { types: [], problems: [] };
  };
  const libs = () => repoTypes().types;
  const orig = column && column.type === "json" ? column : null;
  const origTypes = libs();
  const startView = orig ? jsonView(orig, origTypes) : null;
  let source = draft.typeRef ? `t:${draft.typeRef}` : "own";
  // the own text: from the column's tree, or the legacy / typed text
  let ownText = draft.typeRef ? typeText(origTypes, draft.typeRef) : startView?.mode === "tree" ? startView.text : String(draft.typeText ?? "");
  const saveAs = h("input", { type: "text", maxlength: "60", placeholder: "Optional: a name, to reuse this type in other columns", "aria-label": "Save as library type named" });
  const status = h("p", { class: "hint type-status", role: "status" });
  const area = h("textarea", {
    class: "formula-input type-input", rows: 3, spellcheck: false, placeholder: "e.g. Dictionary{name: String, level: int(1..99)}", "aria-label": "Type"
  });
  area.value = ownText;
  const code = codeArea(area, { language: "type" });
  const linkedText = h("pre", { class: "hint", style: "white-space:pre-wrap;margin:0" });
  const select = h("select", { "aria-label": "Type source", class: "col-type-source" });
  const fillSelect = () => {
    const t = libs();
    const missing = draft.typeRef && !t.some((x) => x.id === draft.typeRef);
    select.replaceChildren(
      h("option", { value: "own" }, "Own type (written here)"),
      ...t.map((x) => h("option", { value: `t:${x.id}` }, `Linked: ${x.name}`)),
      missing ? h("option", { value: `t:${draft.typeRef}` }, "Linked: (missing type)") : null
    );
    select.value = source;
  };
  const refresh = () => {
    const own = source === "own";
    code.hidden = !own;
    linkedText.hidden = own;
    saveAsRow.hidden = !own;
    if (!own) {
      const t = typeById(libs(), source.slice(2));
      linkedText.textContent = t ? typeText(libs(), t.id) : "";
      status.classList.toggle("bad", !t);
      status.replaceChildren(t ? ico("circle-check") : ico("triangle-exclamation-point"), " ", t ? `Uses the shared type “${t.name}”. Edit it in ⋯ › Repository › Types…; every linked column follows.` : "That type is missing from the repository; values are shown as plain JSON.");
      return;
    }
    const text = area.value;
    const r = parseType(text);
    status.classList.toggle("bad", !r.ok);
    status.replaceChildren(r.ok ? ico("circle-check") : ico("triangle-exclamation-point"), " ", !text.trim() ? "Empty: any JSON value." : r.ok ? `Reads as ${formatType(r.spec)}${leafPaths(r.spec).length ? `. Fields for filters and sorts: ${leafPaths(r.spec).map((p) => p.path).join(", ")}` : ""}` : r.error);
  };
  area.addEventListener("input", () => {
    ownText = area.value;
    if (!draft.typeRef && !draft.schema) draft.typeText = ownText; // lets Save's own check read parse errors
    refresh();
  });
  select.addEventListener("change", () => {
    if (select.value === "own") {
      // leaving a library type: its text becomes the column's own text (the tree is copied when saving)
      if (source !== "own") {
        ownText = typeText(libs(), source.slice(2));
        area.value = ownText;
      }
      delete draft.typeRef;
      if (!draft.schema) draft.typeText = ownText;
    } else {
      draft.typeRef = select.value.slice(2);
      delete draft.typeText;
    }
    source = select.value;
    refresh();
  });
  const saveAsRow = h("label", {}, "Save as a library type", saveAs);
  fillSelect();
  refresh();
  const parts = [
    libs().length || draft.typeRef ? h("label", {}, "Type source", select) : null,
    h("div", { class: "ip-field" }, code, linkedText),
    status,
    h("div", { class: "formula-cols" }, examples.map(([name, text]) => h("button", { class: "chip-btn", type: "button", title: text, onClick: () => {
      if (source !== "own") return;
      area.value = text;
      area.dispatchEvent(new Event("input", { bubbles: true }));
    } }, name))),
    saveAsRow,
    h(
      "details",
      { class: "formula-help" },
      h("summary", {}, "Type text"),
      h("p", { class: "hint" }, "String, bool, int, float; ranges int(0..10), float(..1.5); choices (\"a\", \"b\"); several choices Array[(\"a\", \"b\")]; lists Array[T]; fixed fields Dictionary{key: T, …} (nest freely); any object Dictionary; a map Dictionary[T]; alternatives A | B; a shared type of this repository @Name. Values are stored by internal ids, so renaming a key (you are asked) or reordering never loses data. Values that do not match are kept and flagged.")
    )
  ];

  const freshRows = async () => (ws?.listRows && dbId ? ws.listRows(dbId) : rows);
  // Row writes are planned, not made: rows still in a form the OLD column reads are written first, the rest after the column is saved
  // (finish()). Each write re-reads its row and only replaces the cell if it still holds what was converted.
  let before = []; // [{ id, from, to }] cell changes to make before the column is saved (readable under both columns)
  let after = []; //  ... and after
  let renames = []; // field renames to follow in filters, sorts and view blocks (finish)
  const planOf = (orig0, changed, colId) => {
    const was = new Map((orig0 ?? []).map((r) => [r.id, r.values?.[colId]]));
    return changed.map((r) => ({ id: r.id, from: was.get(r.id), to: r.values[colId] }));
  };
  const apply = async (plan, colId) => {
    for (const { id, from, to } of plan) {
      const row = await ws.getRow(id);
      if (!row || !jsonEqual(row.values?.[colId], from)) continue; // edited meanwhile: left as it is
      row.values = { ...row.values, [colId]: to };
      await ws.saveRow(row);
    }
  };

  /** Plan the change to the chosen type and update `draft`. Writes nothing but the names-form rows of a relink. Returns false when cancelled. */
  async function commit() {
    before = [];
    after = [];
    renames = [];
    const types = libs();
    const wasLinked = orig?.typeRef ? orig.typeRef : null;
    const base = orig ?? { id: draft.id, type: "json" };
    if (source !== "own") {
      const target = source.slice(2);
      if (!typeById(types, target) && target !== wasLinked) throw new Error("The linked type was not found.");
      if (target === wasLinked) return true;
      if (!ws?.saveRow) throw new Error("Open this database to link a type.");
      const all = await freshRows();
      const r = relinkColumn(base, all, target, types);
      if (r.status !== "ok") throw new Error(r.error);
      // step 1: the values as names (both the old and the new column read them); step 2, after the column: the new type's ids
      const view = jsonView(base, types);
      const named = all.filter((x) => x.values?.[draft.id] != null).map((x) => ({ ...x, values: { ...x.values, [draft.id]: view.toNames(x.values[draft.id]) } }));
      before = planOf(all, named.filter((x) => !jsonEqual(x.values[draft.id], all.find((y) => y.id === x.id).values[draft.id])), draft.id);
      after = r.rows.map((x) => ({ id: x.id, from: named.find((y) => y.id === x.id)?.values[draft.id] ?? all.find((y) => y.id === x.id)?.values?.[draft.id], to: x.values[draft.id] }));
      await apply(before, draft.id);
      delete draft.typeText;
      delete draft.typeBackup;
      delete draft.schema;
      draft.typeRef = target;
      return true;
    }
    // own type
    const text = ownText.trim() === "" ? "" : ownText;
    const parsed = parseType(text);
    if (!parsed.ok) throw new Error(`Type: ${parsed.error}`);
    let cur = base;
    if (wasLinked) {
      const u = unlinkColumn(base, types);
      if (u.status !== "ok") throw new Error(u.error);
      cur = u.column; // a copy of the tree: values keep their ids
    }
    const hasTree = cur.schema && typeof cur.schema === "object";
    if (hasTree) {
      if (text === jsonView(cur, types).text || (!text && cur.schema.kind === "any")) {
        draft.schema = cur.schema;
      } else {
        if (!ws?.saveRow) throw new Error("Open this database to change its type.");
        let answers;
        let res;
        for (let round = 0; round < 8; round++) {
          res = setColumnText(cur, text, types, { answers, repoTypes: types });
          if (res.status === "ask") {
            const got = await askRemovals(res.pending);
            if (!got) return false;
            answers = { ...answers, ...got };
            continue;
          }
          break;
        }
        if (res.status !== "ok") throw new Error(res.error ?? "The type could not be saved.");
        const all = await freshRows();
        after = planOf(all, purgeRowValues(cur, all, res, types, types, { typeId: null }), draft.id);
        renames = res.renames ?? [];
        draft.schema = res.column.schema;
      }
      delete draft.typeRef;
      delete draft.typeText;
      delete draft.typeBackup;
    } else if (text) {
      // no tree yet (a new column, "any", or legacy text): convert the rows' names to ids with the new text
      if (!ws?.saveRow && (rows ?? []).some((r) => r?.values?.[draft.id] != null)) throw new Error("Open this database to set its type.");
      const { schema: _old, ...noTree } = cur;
      const all = ws?.saveRow ? await freshRows() : [];
      const m = migrateColumnToTree({ ...noTree, type: "json", id: draft.id, typeText: text }, all, { lib: types, repoTypes: types });
      if (m.status !== "ok") throw new Error(m.error ?? "The type could not be converted.");
      after = planOf(all, m.rows, draft.id); // the column gets its tree first: rows still holding names read correctly meanwhile
      draft.schema = m.finalColumn.schema;
      delete draft.typeText;
      delete draft.typeBackup;
      delete draft.typeRef;
    } else {
      delete draft.schema;
      delete draft.typeRef;
      delete draft.typeBackup;
      draft.typeText = "";
    }
    // also keep it as a library type
    const name = saveAs.value.trim();
    if (name && draft.schema) {
      const repo = getRepo?.();
      if (!repo || !ws?.getPage) throw new Error("No repository found for this database.");
      const fresh = await ws.getPage(repo.id);
      if (!fresh) throw new Error("The repository was not found.");
      const lib = cleanTypes(fresh.types);
      if (lib.problems.length) throw new Error("The repository's type list has problems; open ⋯ › Repository › Types… first.");
      const nameBad = nameProblem(name, lib.types);
      if (nameBad) throw new Error(nameBad);
      const ft = typeFromColumn({ ...draft, type: "json" }, name, lib.types);
      if (ft.status !== "ok") throw new Error(ft.error);
      await ws.savePage({ ...fresh, types: ft.types }); // a copy: nothing in memory changes unless the save works
      rememberTypes([ft.type]);
      delete draft.schema;
      delete draft.typeText;
      draft.typeRef = ft.type.id;
    }
    return true;
  }
  /** After the column is saved: the planned row writes, then filters, sorts and view blocks follow renamed fields. */
  async function finish() {
    if (after.length) await apply(after, draft.id);
    if (renames.length) await followFieldRenames(ws, dbId, draft.id, renames);
    after = [];
    renames = [];
  }
  return { parts, commit, finish };
}
