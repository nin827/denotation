import { colLabel, columnNameProblem, NAME_RULE, NAME_MAX, LABEL_MAX, toColumnName, uniqueName, lowerAscii } from "../columnNames.js";
import { numberSettings } from "./numberSettings.js";
import { canBeKey } from "../keyCheck.js";
import { previewFormula, formatResult, FUNCTIONS, formulaCycles, formulaDbRefs } from "../formula.js";
import { loadFormulaEnv } from "../formulaRefresh.js";
import { choicePairs, COLUMN_TYPES, COLUMN_TYPE_LABELS, SCALAR_TYPES, ROLLUP_FNS, validateColumn, reconcile, rollupShown } from "../schema.js";
import { isTrashed } from "../workspace.js";
import { newId } from "../ids.js";
import { h } from "./dom.js";
import { pickEmoji } from "./emoji.js";
import { iconColorSelect } from "./iconColor.js";
import { CUSTOM_MODES, CUSTOM_LABEL, diffOptions, optionEdit, remapOptionValue, remapOptionConfig, setColumnEdit } from "../choice.js";
import { cleanStyles } from "../optionStyle.js";
import { HUES } from "../blocks/model.js";
import { structuredConfigUi } from "./structuredEditor.js";
import { cleanConfig, choiceSlots } from "../structured.js";
import { ico, iconNode, colorIcon } from "../icons/index.js";
import { colIcon as colIconNode, DESC_MAX } from "./colDesc.js";
import { openModal } from "./modal.js";
import { confirmDialog } from "./dialogs.js";
import { jsonTypeSection } from "./jsonTypeEditor.js";
import { findRepo } from "../constants.js";
import { findBacklink, newBacklink, applyRollups, rowTitle } from "../relations.js";
import { DISPLAY_MODES, DISPLAY_LABEL, DISPLAY_HINT } from "../columns.js";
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

const FUNCTION_GROUPS = {
  Math: "SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK PRODUCT MEDIAN LARGE SMALL ABS ROUND ROUNDUP ROUNDDOWN INT TRUNC CEILING FLOOR MOD POWER SQRT EXP LN LOG LOG10 SIGN PI FACT",
  Logic: "IF IFS AND OR NOT XOR IFERROR IFNA SWITCH ISBLANK ISNUMBER ISTEXT ISERROR",
  Text: "CONCAT CONCATENATE TEXTJOIN LEFT RIGHT MID LEN UPPER LOWER PROPER TRIM SUBSTITUTE REPLACE FIND SEARCH REPT EXACT VALUE TEXT FORMATNUMBER",
  Date: "TODAY NOW DATE YEAR MONTH DAY WEEKDAY DAYS DATEDIF EDATE EOMONTH",
  Rows: "ALL LOOKUP INDEX SUMIF COUNTIF AVERAGEIF ROW ROWS",
  Arrays: "FILTER UNIQUE RANK MATCH SORT JOIN"
};
const defaultConfig = (type) => structuredClone({
  select: { options: [] },
  multiSelect: { options: [] },
  relation: { target: null, limit: null },
  rollup: { relation: null, target: null, fn: "show" },
  dictionary: { mode: "strict", fields: [{ key: "key", type: "text" }] },
  array: { itemType: "text", size: null },
  structured: { lines: [{ id: "l1", header: "Thing", sep: "|", item: { type: "text" } }], extra: false },
  formula: { expr: "" }
}[type] || {});
/** Rollup functions that suit a target column type (a hint only: any function can be picked). */
const ROLLUP_SUITS = {
  number: "sum, average, min, max, range",
  date: "earliest, latest, min, max",
  checkbox: "count checked, count unchecked, percent checked",
  formula: "sum or average for numbers, earliest or latest for dates"
};
const typeOptions = (types) => types.map((t) => h("option", { value: t }, COLUMN_TYPE_LABELS[t] ?? t));
const JSON_EXAMPLES = [
  ["Fields", "Dictionary{name: String, level: int(1..99), stats: Dictionary{hp: int, sp: int}}"],
  ["Choice", '("low", "mid", "high")'],
  ["Several choices", 'Array[("red", "green", "blue")]'],
  ["List", "Array[String]"],
  ["Text or fields", "String | Dictionary{label: String, weight: float(0..1)}"]
];
/**
 * A question with several answers, in the app's own modal. `choices` = [{ label, value, class? }] (buttons, in order).
 * Resolves with the chosen value, or null when the dialog is closed without an answer.
 */
export function askChoice({ title, message, choices }) {
  return new Promise((resolve) => {
    let answered = false;
    openModal({
      title,
      content: Array.isArray(message) ? h("div", {}, message.filter(Boolean).map((m) => h("p", {}, m))) : h("p", {}, message),
      actions: choices.map((c) => ({ label: c.label, class: c.class || "", run: () => {
        answered = true;
        resolve(c.value ?? null);
      } })),
      onClose: () => {
        if (!answered) resolve(null);
      }
    });
  });
}
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Ask "Was <old> renamed to <new>?" for each uncertain pair; returns the full rename list and the options removed, or null (cancelled). */
export async function confirmRenames(diff, where = "") {
  const renames = [...diff.renames];
  const removed = [...diff.removed];
  for (const [o, n] of diff.ask) {
    const ans = await askChoice({
      title: "Rename an option?",
      message: `${where}Was "${o}" renamed to "${n}"? Renaming updates every row that uses "${o}".`,
      choices: [{ label: "Cancel", value: null }, { label: `No, "${n}" is new`, value: "no" }, { label: "Yes, renamed", value: "yes", class: "primary" }]
    });
    if (!ans) return null;
    if (ans === "yes") renames.push([o, n]);
    else removed.push(o);
  }
  return { renames, removed };
}
export function openColumnEditor({ column, columns = [], rows = [], ws = null, dbId = null, onSave, onDelete }) {
  const draft = column ? structuredClone(column) : { id: newId(), name: "", type: "text", config: {} };
  const configBox = h("div", { class: "col-config" });
  let jsonSection = null; // the Custom (JSON) type section (ui/jsonTypeEditor.js), kept while the column is json
  let refreshStyleRows = null;
  const relCache = new Map(); // related databases loaded for the rollup preview
  let styleTimer = 0;
  // All pages, for relation targets and rollup columns: null while loading (or when there is no workspace).
  let pages = null;
  let pagesFailed = false;
  /** This database's columns as they will be after saving (the draft replaces or joins them). */
  const liveColumns = () => [...columns.filter((c) => c.id !== draft.id), draft];
  /** A database page by id; this database uses its live columns. */
  const getDb = (id) => {
    if (!id || !pages) return null;
    const p = pages.find((x) => x.id === id) || null;
    if (id === dbId) return { ...(p || { id, type: "database" }), columns: liveColumns() };
    return p && !isTrashed(pages, p) ? p : null;
  };
  const databases = () => (pages || []).filter((p) => p.type === "database" && !p.sourceId && !isTrashed(pages, p));
  const dbName = (p) => `${p.title || "Untitled"}${p.id === dbId ? " (this database)" : ""}`;
  // Two-way relation: the switch (UI state; the truth is whether the related database holds the back column).
  let twoWay = false;
  let twoWayWas = false;
  /** The stored columns of a database (this one: the live list passed in, which the caller saves). */
  const storedColumns = (id) => (id === dbId ? columns : (pages || []).find((p) => p.id === id)?.columns ?? []);
  if (ws?.listPages) {
    ws.listPages().then((list) => {
      pages = Array.isArray(list) ? list : [];
    }, () => {
      pages = [];
      pagesFailed = true;
    }).then(() => {
      // two-way: on when the related database already has this relation's back column
      if (column?.type === "relation" && column.config?.target) twoWay = twoWayWas = !!findBacklink(storedColumns(column.config.target), dbId, column.id);
      if (draft.type === "relation" || draft.type === "rollup" || draft.type === "backlink" || draft.type === "json") drawConfig();
    });
  }
  /** A hint shown while the page list is not available; null once it is. */
  const pagesHint = () => {
    if (!ws?.listPages) return h("p", { class: "hint" }, "Open this database to set up its relations.");
    if (pagesFailed) return h("p", { class: "hint formula-status bad", role: "status" }, ico("triangle-exclamation-point"), " Could not load the databases. Close this dialog and open it again.");
    if (!pages) return h("p", { class: "hint", role: "status" }, "Loading…");
    return null;
  };
  // Name: the identifier formulas use ([name], #self.name), checked as it is typed. Label: what headers show (optional).
  // For a new column, typing a label first suggests the name until the name is edited by hand.
  let nameTouched = !!column;
  const otherCols = () => columns.filter((c) => c.id !== draft.id);
  const nameNote = h("span", { class: "field-note col-name-note", role: "status", "aria-live": "polite" });
  const checkName = () => {
    const n = String(draft.name ?? "").trim();
    const bad = n ? columnNameProblem(n, otherCols(), draft.id) : null;
    nameNote.classList.toggle("bad", !!bad);
    nameNote.replaceChildren(...(bad ? [ico("triangle-exclamation-point"), ` ${bad}.`] : n ? [ico("circle-check"), ` Formulas use [${n}].`] : [`${NAME_RULE}. Formulas use the name, e.g. [unit_price].`]));
  };
  const labelInput = h("input", {
    type: "text",
    class: "col-label",
    value: draft.label ?? "",
    maxlength: LABEL_MAX,
    placeholder: "Empty: the name is shown",
    "aria-label": "Label",
    onInput: (e) => {
      draft.label = e.target.value;
      if (!nameTouched) {
        const taken = new Set(otherCols().map((c) => String(c.name ?? "").toLowerCase()));
        draft.name = e.target.value.trim() ? uniqueName(toColumnName(e.target.value, columns.length), taken) : "";
        nameInput.value = draft.name;
        checkName();
      }
    }
  });
  const nameInput = h("input", {
    type: "text",
    class: "col-name",
    value: draft.name,
    maxlength: NAME_MAX,
    spellcheck: false,
    autocapitalize: "off",
    autocomplete: "off",
    placeholder: "unit_price",
    "aria-label": "Name",
    onInput: (e) => {
      nameTouched = true;
      lowerAsTyped(e);
      draft.name = e.target.value;
            checkName();
    }
  });
  checkName();
  const typeSelect = h("select", { class: "col-type",
    value: draft.type,
    onChange: (e) => {
      if (e.target.value !== draft.type) {
        const keepOptions = ["select", "multiSelect"].includes(draft.type) && ["select", "multiSelect"].includes(e.target.value);
        const options = draft.config?.options;
        draft.type = e.target.value;
        if (!canBeKey(draft)) delete draft.key; // only text and number columns can be keys
        if (draft.type !== "text") delete draft.keyCase; // case applies to text keys only
        draft.config = defaultConfig(draft.type);
        if (keepOptions && Array.isArray(options)) draft.config.options = [...options];
        jsonSection = null;
        if (draft.type === "json") draft.typeText ??= "";
        else {
          delete draft.typeText;
          delete draft.typeRef;
          delete draft.schema;
        }
      }
      drawConfig();
    }
  }, typeOptions(draft.type === "backlink" ? COLUMN_TYPES : COLUMN_TYPES.filter((t) => t !== "backlink")));
  // a back-reference is made by the Two-way switch of a relation column, never picked as a type
  if (draft.type === "backlink") typeSelect.disabled = true;
  function drawConfig() {
    const c = draft.config;
    const parts = [];
    if (draft.type === "json") {
      const hint = ws?.listPages ? pagesHint() : null;
      if (hint) parts.push(hint);
      else {
        jsonSection ??= jsonTypeSection({ draft, column, ws, dbId, rows, examples: JSON_EXAMPLES, getRepo: () => (pages && dbId ? findRepo(pages, dbId) : null) });
        parts.push(...jsonSection.parts);
      }
    }
    if (draft.type === "relation") {
      const hint = pagesHint();
      if (hint) parts.push(hint);
      else {
        const dbs = databases();
        const missing = c.target && !dbs.some((p) => p.id === c.target);
        parts.push(
          h(
            "label",
            {},
            "Related database",
            h(
              "select",
              { value: c.target || "", onChange: (e) => {
                c.target = e.target.value || null;
                drawConfig();
              } },
              h("option", { value: "" }, "Choose a database…"),
              missing ? h("option", { value: c.target }, "(missing database)") : null,
              dbs.map((p) => h("option", { value: p.id }, dbName(p)))
            )
          ),
          h(
            "label",
            {},
            "Rows per cell",
            h(
              "select",
              { value: c.limit === 1 ? "one" : "any", onChange: (e) => {
                c.limit = e.target.value === "one" ? 1 : null;
              } },
              h("option", { value: "any" }, "Any number of rows"),
              h("option", { value: "one" }, "One row")
            )
          ),
          c.target ? h(
            "label",
            { class: "set-check two-way" },
            h("input", { type: "checkbox", checked: twoWay, "aria-label": "Two-way", onChange: (e) => {
              twoWay = e.target.checked;
            } }),
            " Two-way",
            h("span", { class: "field-note" }, "The related database gets a read-only column listing the rows that link to it. It is computed, never stored, so it cannot go out of sync. Rows are linked here only.")
          ) : null,
          dbs.length ? null : h("p", { class: "hint" }, "No databases yet. Create one first.")
        );
      }
    }
    if (draft.type === "backlink") {
      const src = getDb(c.target);
      const rel = src?.columns?.find((x) => x.id === c.relation && x.type === "relation");
      parts.push(!pages ? pagesHint() : rel
        ? h("p", { class: "hint" }, `Back-reference of "${colLabel(rel) || "Untitled"}" in "${src.title || "Untitled"}": it lists the rows there that link to this row. It is read-only and computed, so change the links in ${src.title || "Untitled"}. Delete this column (or turn off Two-way on that relation) to remove it.`)
        : h("p", { class: "hint formula-status bad" }, ico("triangle-exclamation-point"), " The relation this column mirrored was removed. You can delete this column."));
    }
    if (draft.type === "rollup") {
      const hint = pagesHint();
      if (hint) parts.push(hint);
      else {
        const rels = liveColumns().filter((x) => (x.type === "relation" || x.type === "backlink") && x.id !== draft.id);
        const rel = rels.find((x) => x.id === c.relation) || null;
        const target = rel ? getDb(rel.config?.target) : null;
        const targetCols = target?.columns || [];
        const tcol = targetCols.find((x) => x.id === c.target) || null;
        parts.push(h(
          "label",
          {},
          "Relation",
          h(
            "select",
            { value: rel ? rel.id : "", onChange: (e) => {
              c.relation = e.target.value || null;
              c.target = null;
              drawConfig();
            } },
            h("option", { value: "" }, "Choose a relation column…"),
            c.relation && !rel ? h("option", { value: c.relation }, "(missing column)") : null,
            rels.map((x) => h("option", { value: x.id }, colLabel(x) || "Untitled"))
          )
        ));
        if (!rels.length) parts.push(h("p", { class: "hint" }, "Add a relation column first, then roll up its rows."));
        if (rel && !target) parts.push(h("p", { class: "hint formula-status bad" }, ico("triangle-exclamation-point"), " The related database was not found."));
        if (rel && target) {
          parts.push(h(
            "label",
            {},
            `Column in ${target.title || "Untitled"}`,
            h(
              "select",
              { value: tcol ? tcol.id : "", onChange: (e) => {
                c.target = e.target.value || null;
                drawConfig();
              } },
              h("option", { value: "" }, "Choose a column…"),
              c.target && !tcol ? h("option", { value: c.target }, "(missing column)") : null,
              targetCols.filter((x) => x.id !== draft.id && x.type !== "backlink").map((x) => h("option", { value: x.id }, `${colLabel(x) || "Untitled"} (${COLUMN_TYPE_LABELS[x.type] ?? x.type})`))
            )
          ));
        }
        parts.push(h(
          "label",
          {},
          "Calculate",
          h(
            "select",
            { value: c.fn || "", onChange: (e) => {
              c.fn = e.target.value || null;
              refreshRollupExpr();
            } },
            h("option", { value: "" }, "(none)"),
            ROLLUP_FNS.map((f) => h("option", { value: f.id, selected: c.fn === f.id }, f.label))
          )
        ));
        const exprStatus = h("p", { class: "hint formula-status" });
        const exprInput = h("textarea", {
          class: "formula-input",
          rows: 2,
          spellcheck: false,
          "aria-label": "Rollup formula",
          placeholder: "e.g. ROUND(#self / 1000, 1)",
          value: c.expr || "",
          onInput: (e) => {
            c.expr = e.target.value;
            refreshRollupExpr();
          }
        });
        // live preview: the rollup of the first few rows, computed with the real rollup code on loaded rows
        const preview = h("div", { class: "rollup-preview", role: "status", "aria-live": "polite" });
        let previewSeq = 0;
        let previewTimer = 0;
        const runPreview = async () => {
          const seq = ++previewSeq;
          const show = (...kids) => {
            if (seq === previewSeq) preview.replaceChildren(...kids.filter(Boolean));
          };
          const head = h("strong", { class: "rollup-preview-head" }, "Preview");
          if (!rel || !target || !tcol) return show(head, h("span", { class: "hint" }, " Choose a relation and a column to see the result."));
          if (!(c.fn || (c.expr || "").trim())) return show(head, h("span", { class: "hint" }, " Choose a function or write a formula."));
          if (!rows.length) return show(head, h("span", { class: "hint" }, " \u2014 (this database has no rows yet)"));
          // a private `related` (never loadRelated: that rewrites the app's shared title index from these rows)
          const selfDb = { ...(pages?.find((p) => p.id === dbId) || {}), id: dbId, columns: liveColumns() };
          const cols = selfDb.columns.filter((x) => x.type !== "backlink" || x.id === rel.id);
          let related = null;
          try {
            const tid = rel.config.target;
            let entry = tid === dbId ? { db: selfDb, rows, byId: new Map(rows.map((r) => [r.id, r])) } : relCache.get(tid);
            if (!entry) {
              const db = getDb(tid);
              const trows = db ? await ws.listRows(tid) : [];
              entry = { db: db || null, rows: trows, byId: new Map(trows.map((r) => [r.id, r])) };
              relCache.set(tid, entry);
            }
            related = new Map([[tid, entry]]);
          } catch {
            related = null;
          }
          if (seq !== previewSeq) return;
          if (!related) return show(head, h("span", { class: "hint" }, " \u2014"));
          const sample = rows.slice(0, 3).map((r) => ({ ...r, values: { ...(r.values || {}) } }));
          const all = rows.map((r, i) => (i < 3 ? sample[i] : r));
          try {
            applyRollups(cols, sample, related, { allRows: all });
          } catch {
            return show(head, h("span", { class: "hint" }, " \u2014"));
          }
          const col = { ...draft, config: c };
          show(head, h("ul", { class: "rollup-preview-list" }, sample.map((r, i) => {
            const v = r.values[draft.id];
            const t = rollupShown(col, v);
            return h("li", {}, h("span", { class: "rollup-preview-row" }, rowTitle(selfDb, rows[i]) || "Untitled"), h("span", { class: "rollup-preview-arrow", "aria-hidden": "true" }, " \u2192 "), h("span", { class: "rollup-preview-val" }, t === "" ? "\u2014" : t));
          })));
        };
        const schedulePreview = () => {
          clearTimeout(previewTimer);
          previewTimer = setTimeout(runPreview, 120);
        };
        const refreshRollupExpr = () => {
          schedulePreview();
          const src = (c.expr || "").trim();
          if (!src) {
            const none = !c.fn;
            exprStatus.classList.toggle("bad", none);
            exprStatus.textContent = none ? "Choose a function or write a formula." : "";
            return;
          }
          const r = previewFormula(c.expr, columns, rows, 0, { self: [] });
          exprStatus.classList.toggle("bad", !r.ok);
          exprStatus.textContent = r.ok ? "Formula OK." : r.error;
        };
        parts.push(h("label", {}, "Formula (optional)", exprInput), h("p", { class: "hint" }, "Use #self for the rollup value (the list of values when no function is set); use [Column] for this row's columns. FORMATNUMBER(...) as the outermost call shows the number formatted."), exprStatus, preview);
        refreshRollupExpr();
        const suits = tcol && ROLLUP_SUITS[tcol.type];
        if (suits) parts.push(h("p", { class: "hint" }, `Suits ${(COLUMN_TYPE_LABELS[tcol.type] ?? tcol.type).toLowerCase()} columns: ${suits}.`));
      }
    }
    if (draft.type === "number") parts.push(numberSettings(draft, { onChange: () => {} }));
    if (canBeKey(draft)) {
      // the key column is the database's primary key (dbNames.syncKey, applied when the columns are saved)
      // other key columns: with this one already a key they are the other parts of a composite key, else the key it replaces
      const others = columns.filter((c) => c.id !== draft.id && c.key === true);
      const partners = column?.key === true ? others : [];
      const current = partners.length ? [] : others;
      const keyNote = partners.length
        ? `Part of the primary key with ${partners.map((c) => colLabel(c)).join(", ")}: together the values must be filled in and different from the other rows. Turning this off takes this column out of the key.`
        : `The primary key: formulas find a row by its value (#row.<database>.<value>). Every value must be filled in and different from the other rows. Blank and duplicate cells are marked in red with a warning icon, in every view.${current.length ? ` Replaces the current key ${current.length > 1 ? "columns" : "column"}, ${current.map((c) => colLabel(c)).join(", ")}.` : ""}`;
      const caseRow = draft.type === "text" ? h(
        "label",
        { class: "set-check col-key-case", hidden: draft.key !== true },
        h("input", { type: "checkbox", checked: draft.keyCase === "sensitive", "aria-label": "Case-sensitive", onChange: (e) => {
          if (e.target.checked) draft.keyCase = "sensitive";
          else delete draft.keyCase;
        } }),
        " Case-sensitive",
        h("span", { class: "field-note" }, "\"Apple\" and \"apple\" count as different values. Off: capital letters are ignored. Spaces at the ends are always ignored.")
      ) : null;
      parts.push(h(
        "label",
        { class: "set-check col-key-toggle" },
        h("input", { type: "checkbox", checked: draft.key === true, "aria-label": "Key column", onChange: (e) => {
          if (e.target.checked) draft.key = true;
          else delete draft.key;
          if (caseRow) caseRow.hidden = !e.target.checked;
        } }),
        " Key column",
        h("span", { class: "field-note" }, keyNote)
      ));
      if (caseRow) parts.push(caseRow);
    }
    if (draft.type === "select" || draft.type === "multiSelect") {
      parts.push(h(
        "label",
        {},
        "Options (one per line)",
        h("textarea", {
          rows: 5,
          value: (c.options || []).join("\n"),
          onInput: (e) => {
            c.options = e.target.value.split("\n").map((s) => s.trim()).filter(Boolean);
            refreshStyleRows?.(); // the colour and icon rows follow the options (only that part is redrawn)
          }
        })
      ));
      refreshStyleRows = null;
      if (draft.type === "select") parts.push(...optionStylesUi(c, drawConfig));
    }
    if (draft.type === "structured") parts.push(...structuredConfigUi(c, drawConfig, dbId));
    if (draft.type === "multiSelect") {
      parts.push(h(
        "label",
        {},
        "Values besides the options",
        h("select", { "aria-label": "Custom values", onChange: (e) => {
          c.custom = e.target.value;
        } }, CUSTOM_MODES.map((m) => h("option", { value: m, selected: (c.custom ?? "any") === m }, CUSTOM_LABEL[m])))
      ), h(
        "label",
        { class: "set-check" },
        h("input", { type: "checkbox", checked: c.refs === true, onChange: (e) => {
          c.refs = e.target.checked;
        } }),
        " Allow @ page references (type @ or @@ in the picker to link a page)"
      ), h(
        "label",
        {},
        "Property shown for a reference (default: Title)",
        h("input", { type: "text", maxlength: 40, value: c.refShow ?? "", placeholder: "Title", onInput: (e) => {
          c.refShow = e.target.value.trim();
        } })
      ));
      const pairsText = () => choicePairs(c).map((p) => p.join(" | ")).join("\n");
      parts.push(h(
        "label",
        {},
        "Maximum choices (blank = no limit)",
        h("input", { type: "number", min: 1, step: 1, value: c.max ? String(c.max) : "", onInput: (e) => {
          const n = Math.floor(Number(e.target.value));
          c.max = e.target.value !== "" && n >= 1 ? n : 0;
        } })
      ), h(
        "label",
        {},
        "Pair rule",
        h(
          "select",
          { value: c.pairMode || "none", onChange: (e) => {
            c.pairMode = e.target.value;
          } },
          h("option", { value: "none" }, "None"),
          h("option", { value: "restrict" }, "Restricted pairs: these can't be chosen together"),
          h("option", { value: "allow" }, "Allowed pairs: can only be chosen together as listed")
        )
      ), h(
        "label",
        {},
        "Pairs (one per line, as Option A | Option B)",
        h("textarea", { rows: 3, value: pairsText(), onInput: (e) => {
          c.pairs = e.target.value.split("\n").map((l) => l.split("|").map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]);
        } })
      ));
    }
    if (draft.type === "formula") {
      const status = h("p", { class: "hint formula-status" });
      const input = h("textarea", {
        class: "formula-input",
        rows: 3,
        spellcheck: false,
        placeholder: 'e.g. [unit_price] * [qty]   or   IF([status]="Done", 1, 0)',
        value: c.expr || "",
        onInput: (e) => {
          c.expr = e.target.value;
          refresh();
        }
      });
      // other databases' rows for #column.<db>.<col> / #row.<db>.<row> (loaded once per set of databases the formula names)
      let fdbs = [];
      let fdbsFor = "";
      const loadDbs = async () => {
        const key = formulaDbRefs(c.expr).map((x) => `${x.br ? "[" : ""}${x.v}`).join("|");
        if (!ws || !pages || key === fdbsFor) return;
        fdbsFor = key;
        try {
          fdbs = await loadFormulaEnv(ws, pages, getDb(dbId) ?? { id: dbId, columns: liveColumns() });
        } catch {
          fdbs = [];
        }
        refresh(false);
      };
      const refresh = (load = true) => {
        if (!(c.expr || "").trim()) {
          status.textContent = "Write a formula. Click a column to insert it.";
          status.classList.remove("bad");
          return;
        }
        if (load) loadDbs();
        const db = getDb(dbId);
        const cyc = formulaCycles(liveColumns(), { db, override: { id: draft.id, expr: c.expr } }).get(draft.id);
        const r = cyc ? { ok: false, error: cyc } : previewFormula(c.expr, columns, rows, 0, { db, databases: fdbs });
        status.classList.toggle("bad", !r.ok);
        status.textContent = r.ok ? `Row 1 result: ${r.note ?? (formatResult(r.value) || "(blank)")}${r.detail ? ` (${r.detail})` : ""}` : r.error;
      };
      const insert = (text) => {
        const a = input.selectionStart ?? input.value.length;
        const b = input.selectionEnd ?? a;
        input.value = input.value.slice(0, a) + text + input.value.slice(b);
        c.expr = input.value;
        input.focus();
        input.selectionStart = input.selectionEnd = a + text.length;
        refresh();
      };
      parts.push(
        h("label", {}, "Formula", input),
        status,
        h("div", { class: "formula-cols" }, columns.filter((x) => x.id !== draft.id).map((x) => h("button", { class: "chip-btn", type: "button", title: `${x.label ? `${colLabel(x)}: ` : ""}insert [${x.name}]`, onClick: () => insert(`[${x.name}]`) }, x.name))),
        h(
          "details",
          { class: "formula-help" },
          h("summary", {}, "Functions"),
          h("p", { class: "hint" }, 'Use [name] (the column name, not its label) for this row, ALL([name]) for every row, LOOKUP([relation], "name") for a related column, & to join text, dates as "YYYY-MM-DD". #self.name is the same as [name], #self.id the row id, #self.title and bare #self the row title. FORMATNUMBER(x, 2, "$") as the outermost call shows the number formatted (the value stays a number). #column.name is every value of a column (#column.database.name for another database); #row.database.row is a row (by id or primary key; [a|b] for a composite key), #row.database.row.name one value. Operators work on #column arrays item by item. Errors look like #DIV/0!.'),
          Object.entries(FUNCTION_GROUPS).map(([g, names]) => h("p", {}, h("strong", {}, `${g}: `), names.split(" ").filter((n) => n in FUNCTIONS || ["IF", "IFS", "AND", "OR", "IFERROR", "IFNA", "SWITCH", "ALL", "LOOKUP", "ROW", "ROWS"].includes(n)).join(", ")))
        )
      );
      refresh();
    }
    if (draft.type === "dictionary") {
      parts.push(h(
        "label",
        {},
        "Mode",
        h(
          "select",
          {
            value: c.mode,
            onChange: (e) => {
              c.mode = e.target.value;
              if (c.mode === "strict" && !(c.fields || []).length) c.fields = [{ key: "key", type: "text" }];
              drawConfig();
            }
          },
          h("option", { value: "strict" }, "Strict: fixed keys with types"),
          h("option", { value: "loose" }, "Loose: any keys")
        )
      ));
      if (c.mode === "strict") {
        parts.push(
          h("div", { class: "ve-list" }, (c.fields || []).map((f, i) => h(
            "div",
            { class: "ve-row" },
            h("input", { type: "text", value: f.key, placeholder: "key", onInput: (e) => {
              f.key = e.target.value;
            } }),
            h("select", { value: f.type, onChange: (e) => {
              f.type = e.target.value;
            } }, typeOptions(SCALAR_TYPES)),
            h("button", { class: "icon", title: "Remove key", onClick: () => {
              c.fields.splice(i, 1);
              drawConfig();
            } }, ico("x"))
          ))),
          h("button", { onClick: () => {
            (c.fields || (c.fields = [])).push({ key: "", type: "text" });
            drawConfig();
          } }, ico("plus"), " Add Key")
        );
      } else {
        parts.push(h("p", { class: "hint" }, "Keys are free-form; values can be text, number or checkbox."));
      }
    }
    if (draft.type === "array") {
      const fixed = c.size != null;
      parts.push(
        h(
          "label",
          {},
          "Item type",
          h("select", { value: c.itemType, onChange: (e) => {
            c.itemType = e.target.value;
          } }, typeOptions(SCALAR_TYPES))
        ),
        h(
          "label",
          {},
          "Size",
          h(
            "select",
            {
              value: fixed ? "fixed" : "free",
              onChange: (e) => {
                c.size = e.target.value === "fixed" ? c.size ?? 3 : null;
                drawConfig();
              }
            },
            h("option", { value: "free" }, "Free: any length"),
            h("option", { value: "fixed" }, "Fixed length")
          )
        ),
        fixed ? h(
          "label",
          {},
          "Length",
          h("input", {
            type: "number",
            min: 1,
            max: 1e3,
            value: c.size,
            onInput: (e) => {
              c.size = e.target.value === "" ? NaN : Number(e.target.value);
            }
          })
        ) : null
      );
    }
    configBox.replaceChildren(...parts.filter(Boolean)); // h() children may be null; replaceChildren would print "null"
  }
  drawConfig();
  const actions = [];
  if (onDelete) {
    actions.push({
      label: "Delete Column",
      class: "danger",
      run: async () => {
        const oldT = column?.type === "relation" ? column.config?.target : null;
        const back = oldT ? findBacklink(storedColumns(oldT), dbId, column.id) : null;
        const ok = await confirmDialog(`Delete column "${colLabel(draft)}" and its data? This can't be undone.${back ? ` Its back-reference column in "${(pages || []).find((p) => p.id === oldT)?.title || "the related database"}" is removed too.` : ""}`, { title: "Delete column", confirmLabel: "Delete Column" });
        if (!ok) return false;
        const at = back && oldT === dbId ? columns.indexOf(back) : -1;
        if (at >= 0) columns.splice(at, 1); // this database's own back column: gone before the caller saves the rest
        try {
          await onDelete();
        } catch (e) {
          if (at >= 0) columns.splice(at, 0, back);
          throw e;
        }
        if (back && oldT !== dbId) await editOther(oldT, (cols) => cols.filter((x) => x.id !== back.id));
      }
    });
  }
  actions.push({ label: "Cancel" }, {
    label: "Save",
    class: "primary",
    run: async () => {
      draft.name = lowerAscii(String(draft.name ?? "").trim()); // names are lowercase
      draft.label = String(draft.label ?? "").trim();
      if (!draft.label) delete draft.label;
      draft.description = (draft.description ?? "").trim();
      if (draft.type === "structured") draft.config = cleanConfig(draft.config);
      if (column && !(await confirmOptionEdits())) return false;
      if (draft.type === "select") {
        draft.config.styles = cleanStyles(draft.config.styles, draft.config.options);
        if (!Object.keys(draft.config.styles).length) delete draft.config.styles;
        if (draft.config.render !== "plain") delete draft.config.render;
      }
      if (draft.type === "multiSelect") {
        if (!draft.config.custom || draft.config.custom === "any") delete draft.config.custom;
        if (!draft.config.refs) {
          delete draft.config.refs;
          delete draft.config.refShow;
        } else if (!draft.config.refShow) delete draft.config.refShow;
      }
      if (draft.type === "rollup") {
        if (!draft.config.fn) delete draft.config.fn;
        if (!(draft.config.expr || "").trim()) delete draft.config.expr;
        else draft.config.expr = draft.config.expr.trim();
      }
      if (!draft.description) delete draft.description;
      if (!draft.key || !canBeKey(draft)) delete draft.key;
      if (!draft.key || draft.type !== "text" || draft.keyCase !== "sensitive") delete draft.keyCase;
      if (draft.type === "dictionary" && draft.config.mode === "strict") {
        for (const f of draft.config.fields || []) f.key = f.key.trim();
      }
      const badName = columnNameProblem(draft.name, otherCols(), draft.id);
      if (badName) throw new Error(badName);
      const err = validateColumn(draft, pages && !pagesFailed ? { columns: liveColumns(), getDb } : null);
      if (err) throw new Error(err);
      if (draft.type === "formula") {
        const cyc = formulaCycles(liveColumns(), { db: getDb(dbId) }).get(draft.id);
        if (cyc) throw new Error(cyc);
      }
      const plan = await backPlan();
      if (!plan) return false;
      // this database's own back column joins or leaves the live list before the caller saves it; another database is edited afterwards
      const undo = [];
      if (plan.remove && plan.removeId === dbId) {
        undo.push(() => columns.splice(Math.min(plan.at, columns.length), 0, plan.remove));
        columns.splice(plan.at, 1);
      }
      if (plan.add && plan.addId === dbId) {
        columns.push(plan.add);
        undo.push(() => columns.splice(columns.indexOf(plan.add), 1));
      }
      try {
        if (draft.type === "json" && jsonSection && !(await jsonSection.commit())) {
          for (const u of undo.reverse()) u();
          return false;
        }
        await onSave(draft);
      } catch (e) {
        for (const u of undo.reverse()) u();
        throw e;
      }
      if (draft.type === "json") await jsonSection?.finish?.(); // planned row writes and view path renames, after the column is saved
      if (plan.remove && plan.removeId !== dbId) await editOther(plan.removeId, (cols) => cols.filter((x) => x.id !== plan.remove.id));
      if (plan.addId && plan.addId !== dbId) await editOther(plan.addId, (cols) => (findBacklink(cols, plan.info.srcId, plan.info.relId) ? cols : [...cols, newBacklink(plan.info, cols)]));
    }
  });
  /** Changes another database's columns through the workspace (the related database's back column). */
  async function editOther(id, fn) {
    const p = await ws.getPage(id);
    if (p && p.type === "database") await ws.updateColumns(p, fn(Array.isArray(p.columns) ? p.columns : []));
  }
  /**
   * What the Two-way switch changes on Save: the back column to remove (turned off, another related database, or the
   * column is no longer a relation; asks first) and the one to add. null when cancelled.
   */
  async function backPlan() {
    const oldT = column?.type === "relation" ? column.config?.target : null;
    const newT = draft.type === "relation" ? draft.config?.target : null;
    const want = !!(twoWay && newT);
    const oldBack = twoWayWas && oldT ? findBacklink(storedColumns(oldT), dbId, column.id) : null;
    const remove = oldBack && (!want || oldT !== newT) ? oldBack : null;
    const add = want && !findBacklink(storedColumns(newT), dbId, draft.id);
    if (remove) {
      const title = (pages || []).find((p) => p.id === oldT)?.title || "the related database";
      const ok = await confirmDialog(`Remove the back-reference column "${colLabel(remove)}" from "${title}"? Nothing is lost: it is computed from this relation, and turning Two-way on again recreates it.`, { title: "Turn off two-way", confirmLabel: "Remove Column" });
      if (!ok) return null;
    }
    const src = (pages || []).find((p) => p.id === dbId);
    return {
      remove, removeId: remove ? oldT : null, at: remove && oldT === dbId ? columns.indexOf(remove) : -1,
      add: add && newT === dbId ? newBacklink({ srcId: dbId, srcTitle: src?.title, relId: draft.id, relName: draft.name, relLabel: colLabel(draft) }, columns) : null,
      addId: add ? newT : null,
      info: { srcId: dbId, srcTitle: src?.title, relId: draft.id, relName: draft.name, relLabel: colLabel(draft) }
    };
  }
  /** The rows to check before saving: fresh from the workspace when it can, else the ones passed in. */
  const currentRows = async () => {
    if (ws?.listRows && dbId) {
      try {
        const list = await ws.listRows(dbId);
        if (Array.isArray(list)) return list;
      } catch {
      }
    }
    return rows;
  };
  /**
   * Options are stored as text, so renamed options must be carried into rows, styles, pairs and filters, and options removed while
   * rows still use them need a decision (never dropped silently). Confirms with the person and attaches the edit to the draft for
   * workspace.updateColumns. False when cancelled.
   */
  async function confirmOptionEdits() {
    const isOpt = (t) => t === "select" || t === "multiSelect";
    if (isOpt(column.type) && isOpt(draft.type)) {
      const r = await confirmRenames(diffOptions(column.config?.options, draft.config.options));
      if (!r) return false;
      const rename = optionEdit(r.renames);
      draft.config = remapOptionConfig(draft.config, rename);
      const inUse = new Map(); // removed option -> rows using it that can keep it as a custom value
      const lost = new Map(); // value text -> rows that would lose it (the column can no longer hold it)
      for (const row of await currentRows()) {
        const v = remapOptionValue(row.values?.[draft.id], rename);
        const items = Array.isArray(v) ? v : v == null || v === "" ? [] : [v];
        if (!items.length) continue;
        const kept = reconcile(draft, v);
        const keptItems = Array.isArray(kept) ? kept : kept == null || kept === "" ? [] : [kept];
        for (const it of new Set(items)) {
          const stays = keptItems.some((k) => k === it || String(k) === String(it));
          const key = typeof it === "string" ? it : JSON.stringify(it);
          if (!stays) lost.set(key, (lost.get(key) ?? 0) + 1);
          else if (r.removed.includes(it)) inUse.set(it, (inUse.get(it) ?? 0) + 1);
        }
      }
      const clear = [];
      if (inUse.size || lost.size) {
        const list = (m) => [...m].map(([o, n]) => `"${o}" (${plural(n, "row")})`).join(", ");
        const ans = await askChoice({
          title: "Options still in use",
          message: [
            inUse.size ? `No longer in the options, but still used: ${list(inUse)}. Keep them in those rows as custom values, or clear them?` : null,
            lost.size ? `This column can no longer hold these values, so saving clears them: ${list(lost)}.` : null
          ],
          choices: [
            { label: "Cancel", value: null },
            { label: inUse.size ? "Clear From Rows" : "Clear and Save", value: "clear", class: "danger" },
            inUse.size ? { label: "Keep as Custom Values", value: "keep", class: "primary" } : null
          ].filter(Boolean)
        });
        if (!ans) return false;
        if (ans === "clear") clear.push(...inUse.keys());
      }
      setColumnEdit(draft, optionEdit(r.renames, clear));
    } else if (column.type === "structured" && draft.type === "structured") {
      const before = new Map(choiceSlots(column.config).map((x) => [x.key, x]));
      const slots = {};
      for (const x of choiceSlots(draft.config)) {
        const b = before.get(x.key);
        if (!b) continue;
        const r = await confirmRenames(diffOptions(b.options, x.options), `${x.key.startsWith("field:") ? "Field" : "Line"} "${x.label}": `);
        if (!r) return false;
        if (r.renames.length) slots[x.key] = optionEdit(r.renames);
      }
      // choices removed from a list stay in the rows as written (flagged in the editor), so they need no question
      setColumnEdit(draft, Object.keys(slots).length ? { slots } : null);
    }
    return true;
  }
  /** Select: show options formatted (colour, icon) or plain, and a colour and icon for each option. `c` is edited in place. */
  function optionStylesUi(c, redraw) {
    c.styles ??= {};
    const set = (opt, patch) => {
      c.styles ??= {};
      const next = { ...(c.styles[opt] ?? {}), ...patch };
      for (const k of Object.keys(next)) if (next[k] == null || next[k] === "") delete next[k];
      if (Object.keys(next).length) c.styles[opt] = next;
      else delete c.styles[opt];
    };
    const makeRows = () => (c.options || []).map((opt) => {
      const st = c.styles?.[opt] ?? {};
      const iconBtn = h("button", { type: "button", class: "os-icon", title: "Choose an icon and its colour", onClick: () => pickEmoji(iconBtn, (v, ic) => {
        set(opt, { icon: v || null, iconColor: v && ic != null ? ic : null });
        redraw();
      }, { custom: true, color: st.icon ? st.iconColor ?? null : null, icon: st.icon ?? null }) }, st.icon ? colorIcon(st.icon, st.iconColor) : ico("shapes"));
      return h("div", { class: "os-row" },
        h("span", { class: `os-name${st.color === undefined ? "" : st.color === "grey" ? " opt-grey" : " opt-tint"}`, style: st.color === "grey" ? "--grey:1" : typeof st.color === "number" ? `--h:${st.color}` : null }, st.icon ? h("span", { class: "opt-icon" }, colorIcon(st.icon, st.iconColor)) : null, opt),
        h("select", { "aria-label": `Colour of ${opt}`, onChange: (e) => {
          const v = e.target.value;
          set(opt, { color: v === "" ? null : v === "grey" ? "grey" : Number(v) });
          redraw();
        } },
        h("option", { value: "" }, "No colour"),
        HUES.map(([hue, name]) => h("option", { value: String(hue), selected: st.color === hue }, name)),
        h("option", { value: "grey", selected: st.color === "grey" }, "Grey")),
        iconBtn,
        st.icon ? h("button", { type: "button", class: "icon", title: "Remove the icon", "aria-label": `Remove the icon of ${opt}`, onClick: () => {
          set(opt, { icon: null });
          redraw();
        } }, ico("x")) : null);
    });
    const listBox = h("div", { class: "os-list" });
    const fill = () => {
      const rows = makeRows();
      listBox.replaceChildren(...(rows.length ? [h("h5", { class: "st-h" }, "Colour and icon per option"), ...rows] : []));
    };
    fill();
    refreshStyleRows = () => {
      clearTimeout(styleTimer);
      styleTimer = setTimeout(fill, 150);
    };
    return [
      h("label", {}, "Show options as", h("select", { "aria-label": "Show options as", onChange: (e) => {
        c.render = e.target.value;
      } }, [["formatted", "Formatted (colour and icon)"], ["plain", "Plain text"]].map(([v, l]) => h("option", { value: v, selected: (c.render ?? "formatted") === v }, l)))),
      listBox
    ];
  }
  /** The icon row: the current icon (or none) with Choose, a colour and Remove; the values are draft.icon and draft.iconColor. */
  function iconRow() {
    const face = h("span", { class: "col-icon-face" });
    const pickBtn = h("button", { type: "button", onClick: () => pickEmoji(pickBtn, (v) => {
      if (v) draft.icon = v;
      else delete draft.icon;
      paint();
    }, { custom: true }) });
    const colorSel = iconColorSelect({ value: draft.iconColor, onChange: (c) => {
      if (c === null) delete draft.iconColor;
      else draft.iconColor = c;
      paint();
    } });
    const paint = () => {
      face.replaceChildren(...(draft.icon ? [colIconNode(draft)] : []));
      pickBtn.replaceChildren(ico("shapes"), draft.icon ? " Change" : " Choose an Icon");
      colorSel.hidden = !draft.icon;
      rmBtn.hidden = !draft.icon;
    };
    const rmBtn = h("button", { type: "button", class: "icon", title: "Remove the icon", "aria-label": "Remove the icon", onClick: () => {
      delete draft.icon;
      delete draft.iconColor;
      paint();
    } }, ico("x"));
    paint();
    return h("div", { class: "col-icon-field" }, h("span", { class: "col-icon-label" }, "Icon"), h("div", { class: "col-icon-row" }, face, pickBtn, colorSel, rmBtn));
  }
  openModal({
    title: column ? "Edit column" : "New column",
    content: h(
      "div",
      {},
      h("label", {}, "Name", nameInput, nameNote),
      h("label", {}, "Label (optional)", labelInput, h("span", { class: "field-note" }, "Shown in headers, cards and row pages. Formulas always use the name.")),
      iconRow(),
      h("label", {}, "Description (optional)", h("textarea", {
        rows: 2, maxlength: DESC_MAX, value: draft.description ?? "", placeholder: "What goes in this column. **Bold**, *italic*, `code` and [links](https://example.com) work.",
        onInput: (e) => {
          draft.description = e.target.value;
        }
      })),
      h("div", { class: "col-type-box" }, h("label", {}, "Type", typeSelect), configBox),
      h(
        "label",
        {},
        "Display",
        h("select", { class: "col-display", value: draft.display ?? "clip", onChange: (e) => {
          if (e.target.value === "clip") delete draft.display;
          else draft.display = e.target.value;
        } }, DISPLAY_MODES.map((m) => h("option", { value: m, title: DISPLAY_HINT[m] }, `${DISPLAY_LABEL[m]}: ${DISPLAY_HINT[m]}`))),
        h("span", { class: "field-note" }, "Applies to every view, unless a view overrides it.")
      )
    ),
    actions
  });
  nameInput.focus();
}
