// Structured columns, the UI side (the rules are in js/structured.js): the line set-up inside the column editor, and the
// dialog that edits one cell with live checking, header buttons and a Term picker. app.js tells this file where Terms live
// through setStructuredEnv (a repository's terms are found from the database's id).
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { chipKindPlugin } from "./inlineChips.js";
import { cleanConfig, fromText, textOf, validateStructured, addLine, skeleton, ITEM_TYPES, SEPARATORS, HEADER_ENDS, segments, summaryStructured } from "../structured.js";

let env = { terms: () => null, ctx: () => null };
/** `terms(dbId)` -> [{ id, text, category }] of the database's repository (null when unknown); `ctx(dbId)` -> chip context for the Term picker. */
export function setStructuredEnv(e) {
  env = { ...env, ...e };
}
/** The text a term token shows in a table cell: the term's text (null when unknown). */
export const termTextFor = (dbId) => {
  const list = env.terms(dbId);
  return list ? (id) => list.find((t) => t.id === id)?.text ?? null : null;
};
/** One-line cell text for a structured value, with Terms by name. */
export const structuredCellText = (col, value, dbId, max = 400) => summaryStructured(value, col.config, max, termTextFor(dbId));
/** The value as DOM for a cell or preview: headers bold (when the column highlights them), items as text, Terms by name. */
export function structuredNodes(col, value, dbId, max = 44) {
  return segments(value, col.config, { max, termText: termTextFor(dbId) }).map((s) => (s.bold ? h("strong", { class: "st-hl" }, s.text) : s.text));
}

// ---------- the line set-up (column editor) ----------
const num = (v) => {
  if (v === "" || v == null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
/** Controls for `cfg` (the column's config, edited in place) as an array of nodes; `redraw()` rebuilds them after structural changes. */
export function structuredConfigUi(cfg, redraw) {
  if (!Array.isArray(cfg.lines)) cfg.lines = [];
  const field = (label, ...kids) => h("label", { class: "st-field" }, label, ...kids);
  const check = (label, get, set) => h("label", { class: "set-check" }, h("input", { type: "checkbox", checked: !!get(), onChange: (e) => set(e.target.checked) }), ` ${label}`);
  const lineBox = (l, i) => {
    l.item ??= { type: "text" };
    const item = l.item;
    const extras = [];
    if (item.type === "number" || item.type === "int") {
      extras.push(h("div", { class: "ex-row" },
        field("Smallest", h("input", { type: "number", value: item.min ?? "", onInput: (e) => {
          item.min = num(e.target.value);
        } })),
        field("Largest", h("input", { type: "number", value: item.max ?? "", onInput: (e) => {
          item.max = num(e.target.value);
        } }))));
    } else if (item.type === "choice") {
      extras.push(field("Choices (one per line)", h("textarea", { rows: 3, value: (item.options ?? []).join("\n"), onInput: (e) => {
        item.options = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean);
      } })));
    } else if (item.type === "term") {
      extras.push(field("Term category (optional)", h("input", { type: "text", maxlength: 40, value: item.category ?? "", placeholder: "Any category", onInput: (e) => {
        item.category = e.target.value.trim() || undefined;
      } })));
    }
    const move = (d) => {
      const j = i + d;
      if (j < 0 || j >= cfg.lines.length) return;
      [cfg.lines[i], cfg.lines[j]] = [cfg.lines[j], cfg.lines[i]];
      redraw();
    };
    return h("fieldset", { class: "st-line" },
      h("legend", {}, `Line ${i + 1}`),
      h("div", { class: "st-line-tools" },
        h("button", { type: "button", class: "icon", title: "Move up", "aria-label": "Move line up", disabled: i === 0, onClick: () => move(-1) }, ico("arrow-up")),
        h("button", { type: "button", class: "icon", title: "Move down", "aria-label": "Move line down", disabled: i === cfg.lines.length - 1, onClick: () => move(1) }, ico("arrow-down")),
        h("button", { type: "button", class: "icon", title: "Remove this line", "aria-label": "Remove line", onClick: () => {
          cfg.lines.splice(i, 1);
          redraw();
        } }, ico("trash"))),
      field("Header (the line always starts with it, then a colon)", h("input", { type: "text", maxlength: 40, value: l.header ?? "", placeholder: "Thing", onInput: (e) => {
        l.header = e.target.value;
      } })),
      h("div", { class: "ex-row" },
        field("The header ends with", h("input", { type: "text", list: "st-hends", maxlength: 3, size: 4, value: l.hsep ?? ":", "aria-label": "Character after the header", onInput: (e) => {
          l.hsep = e.target.value;
        } }), h("datalist", { id: "st-hends" }, HEADER_ENDS.map((x) => h("option", { value: x }))))),
      h("div", { class: "ex-row" },
        check("Required", () => l.required, (v) => {
          l.required = v;
        }),
        check("May appear on several lines", () => l.repeat, (v) => {
          l.repeat = v;
        })),
      h("div", { class: "ex-row" },
        field("Items are separated by", h("select", { onChange: (e) => {
          l.sep = e.target.value;
          redraw();
        } }, SEPARATORS.map((s) => h("option", { value: s.id, selected: (l.sep ?? "|") === s.id }, s.label)))),
        field("Each item is", h("select", { onChange: (e) => {
          l.item = { type: e.target.value };
          redraw();
        } }, ITEM_TYPES.map((t) => h("option", { value: t.id, selected: item.type === t.id }, t.label))))),
      (l.sep ?? "|") !== "," && item.type !== "term" ? check("Items may contain commas", () => l.commaInItem !== false, (v) => {
        l.commaInItem = v;
      }) : null,
      ...extras,
      h("div", { class: "ex-row" },
        field("Fewest items", h("input", { type: "number", min: 0, value: l.minItems ?? "", onInput: (e) => {
          l.minItems = num(e.target.value);
        } })),
        field("Most items", h("input", { type: "number", min: 0, value: l.maxItems ?? "", onInput: (e) => {
          l.maxItems = num(e.target.value);
        } }))),
      check("No repeated items on a line", () => l.unique, (v) => {
        l.unique = v;
      }));
  };
  return [
    h("p", { class: "hint" }, "The cell holds text made of lines like “Thing: Apple. | Bee. | Cow.”. Set up the lines it may have and what each item must be."),
    ...cfg.lines.map(lineBox),
    h("button", { type: "button", onClick: () => {
      cfg.lines.push({ id: `l${Date.now().toString(36)}${cfg.lines.length}`, header: "", hsep: ":", sep: "|", item: { type: "text" } });
      redraw();
    } }, ico("plus"), " Add a line"),
    check("Highlight headers in bold (written **Header**: …)", () => cfg.bold !== false, (v) => {
      cfg.bold = v;
    }),
    check("Allow other lines (unchecked, any line must use one of the headers above)", () => cfg.extra, (v) => {
      cfg.extra = v;
    })
  ];
}
/** The config as it will be saved (cleaned; ids kept). */
export const finalConfig = (cfg) => cleanConfig(cfg);

// ---------- the cell dialog ----------
/**
 * Edit one structured value. `col` = the column, `dbId` = its database (for Terms), onSave(text) gets the checked, tidied value.
 * Shows what is wrong as you type, one button per header to add a line, and "Term…" for lines whose items are Terms.
 */
export function openStructuredEditor(col, value, onSave, { dbId = null } = {}) {
  const cfg = cleanConfig(col.config);
  const terms = () => env.terms(dbId) ?? undefined;
  const text0 = textOf(value, cfg, { tokens: true });
  const area = h("textarea", { class: "st-area", rows: 8, spellcheck: false, "aria-label": `${col.name} (structured text)`, value: text0 || skeleton(cfg), placeholder: cfg.lines.map((l) => `${l.header}${l.hsep} …`).join("\n") });
  const status = h("div", { class: "st-status", role: "status" });
  const preview = h("div", { class: "st-preview", "aria-label": "How it will look" });
  const check = () => {
    const r = fromText(area.value, cfg, { terms: terms() });
    status.replaceChildren(...(area.value.trim() === "" ? [] : r.issues.length
      ? r.issues.slice(0, 8).map((i) => h("div", { class: "je-flag" }, ico("triangle-exclamation-point"), ` ${i.line ? `Line ${i.line}: ` : ""}${i.message}`))
      : [h("div", { class: "je-ok" }, ico("circle-check"), " Matches the lines")]));
    // the lines as they will show in the table: headers highlighted, Terms by name
    preview.replaceChildren(...r.value.map((e) => h("div", { class: "st-pline" }, ...structuredNodes({ config: cfg }, [e], dbId, 400))));
    return r.issues;
  };
  area.addEventListener("input", check);
  const insert = (t) => {
    const { selectionStart: a, selectionEnd: b } = area;
    area.setRangeText(t, a, b, "end");
    area.focus();
    check();
  };
  const pickTerm = () => {
    const plugin = chipKindPlugin("term");
    const ctx = env.ctx(dbId);
    if (!plugin?.pick || !ctx) {
      status.replaceChildren(h("div", { class: "je-flag" }, ico("triangle-exclamation-point"), " Terms are not available here."));
      return;
    }
    plugin.pick(ctx, { onPick: (token) => insert(token), onCancel: () => area.focus() });
  };
  const hasTermLine = cfg.lines.some((l) => l.item.type === "term");
  const tools = h("div", { class: "st-tools" },
    cfg.lines.map((l) => h("button", { type: "button", title: `Add a "${l.header}" line`, onClick: () => {
      area.value = addLine(area.value, cfg, l.id);
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
      check();
    } }, ico("plus"), ` ${l.header}`)),
    hasTermLine ? h("button", { type: "button", title: "Insert a Term at the cursor", onClick: pickTerm }, ico("book-a"), " Term\u2026") : null);
  const hint = h("p", { class: "hint" }, cfg.lines.map((l) => `${l.header}${l.hsep} items separated by ${l.sep}`).join("  \u00b7  ") + (cfg.extra ? "  \u00b7  other lines allowed" : "") + ". Use \\ before a separator to keep it inside an item. Terms are kept by id, so renaming a Term or a header never changes this value.");
  check();
  openModal({
    title: col.name,
    content: h("div", { class: "st-dialog" }, tools, area, status, preview, hint),
    actions: [{ label: "Cancel" }, { label: "Save", class: "primary", run: () => {
      const r = validateStructured(area.value, cfg, { terms: terms() });
      if (!r.ok) throw new Error(r.error);
      onSave(r.value);
    } }]
  });
  requestAnimationFrame(() => area.focus());
}
