import { colLabel } from "../columnNames.js";
// Structured columns, the UI side (the rules are in js/structured.js): the line set-up inside the column editor, and the
// dialog that edits one cell with live checking, header buttons and a Term picker. app.js tells this file where Terms live
// through setStructuredEnv (a repository's terms are found from the database's id).
import { h } from "./dom.js";
import { groupTerms, isGroup, memberTerms, groupsOf, termLabel } from "../terms.js";
import { openMenu } from "./popover.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { chipKindPlugin } from "./inlineChips.js";
import { termChipNode } from "./termsUi.js";
import { cleanConfig, fromText, textOf, validateStructured, ITEM_TYPES, SEPARATORS, HEADER_ENDS, segments, summaryStructured } from "../structured.js";

let env = { terms: () => null, ctx: () => null, term: () => null, termDisplay: () => "full" };
/** `terms(dbId)` -> [{ id, text, category }] of the database's repository (null when unknown); `ctx(dbId)` -> chip context
 *  for the Term picker; `term(dbId, termId)` -> the resolved Term (text, colour, icon) for coloured chips, or null. */
export function setStructuredEnv(e) {
  env = { ...env, ...e };
}
/** The text a term token shows in a table cell: the term's label in the repository's display mode (null when unknown). */
export const termTextFor = (dbId) => {
  const list = env.terms(dbId);
  const mode = env.termDisplay(dbId);
  return list ? (id) => {
    const t = list.find((x) => x.id === id);
    return t ? termLabel(t, mode) : null;
  } : null;
};
/** One-line cell text for a structured value, with Terms by name. */
export const structuredCellText = (col, value, dbId, max = 400) => summaryStructured(value, col.config, max, termTextFor(dbId));
/** The value as DOM for a cell or preview: headers bold (when the column highlights them), items as text, Terms by name. */
export function structuredNodes(col, value, dbId, max = 44) {
  const formatted = col.config?.render !== "plain";
  return segments(value, col.config, { max, termText: termTextFor(dbId) }).map((s) => {
    const res = formatted && s.term ? env.term(dbId, s.term) : null;
    if (res) return termChipNode(res, { tag: "span" }); // a Term shows with its colour and icon
    return s.bold ? h("strong", { class: "st-hl" }, s.text) : s.text;
  });
}

// ---------- the line set-up (column editor) ----------
const num = (v) => {
  if (v === "" || v == null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const itemField = (label, ...kids) => h("label", { class: "st-field" }, label, ...kids);
/** Menu items to import Terms as choices: everything, a group by name, a group's terms, or single terms. */
function termImportItems(terms, add) {
  const texts = (list) => list.map((t) => t.text);
  const groupMenu = (label, list) => ({
    label: `${label} (${list.length}):`,
    items: [
      { label: `Add "${label}" as one choice`, onSelect: () => add([label]) },
      { label: `Add its ${list.length} terms`, onSelect: () => add(texts(list)) },
      { separator: true },
      ...list.map((t) => ({ label: t.text, onSelect: () => add([t.text]) }))
    ]
  });
  // Term groups (Terms with members): one entry per top-level group, sub-groups as nested submenus
  const groupItems = (g, path = new Set([g.id])) => {
    const direct = memberTerms(terms, g.id);
    const deep = memberTerms(terms, g.id, { deep: true });
    return [
      { label: `Add "${g.text}" as one choice`, onSelect: () => add([g.text]) },
      { label: `Add its ${direct.length} member${direct.length === 1 ? "" : "s"}`, onSelect: () => add(texts(direct)) },
      { label: `Add all ${deep.length} term${deep.length === 1 ? "" : "s"} inside`, onSelect: () => add(texts(deep)) },
      { separator: true },
      ...direct.map((m) => isGroup(m) && !path.has(m.id) && path.size < 8
        ? { label: `${m.text} (${memberTerms(terms, m.id, { deep: true }).length}):`, items: groupItems(m, new Set([...path, m.id])) }
        : { label: m.text, onSelect: () => add([m.text]) })
    ];
  };
  const out = [{ label: `All terms (${terms.length})`, onSelect: () => add(texts(terms)) }, { separator: true }];
  const roots = terms.filter((t) => isGroup(t) && !groupsOf(terms, t.id).length);
  if (roots.length) {
    for (const g of roots) out.push({ label: `${g.text} (${memberTerms(terms, g.id, { deep: true }).length}):`, items: groupItems(g) });
    out.push({ separator: true });
  }
  for (const g of groupTerms(terms)) {
    const all = g.subs.flatMap((x) => x.items.map((i) => i.term));
    const name = g.category || "Uncategorised";
    const subs = g.subs.filter((x) => x.sub);
    if (!subs.length) {
      out.push(groupMenu(name, all));
      continue;
    }
    out.push({ label: `${name} (${all.length}):`, items: [
      { label: `Add "${name}" as one choice`, onSelect: () => add([name]) },
      { label: `Add all its ${all.length} terms`, onSelect: () => add(texts(all)) },
      { separator: true },
      ...g.subs.map((x) => groupMenu(x.sub || "No subcategory", x.items.map((i) => i.term)))
    ] });
  }
  return out;
}
/** The extra controls an item rule needs (range, choices, Term category), as an array of nodes. `item` is edited in place. */
function itemExtras(item, dbId) {
  if (item.type === "number" || item.type === "int") {
    return [h("div", { class: "st-2" },
      itemField("Smallest", h("input", { type: "number", value: item.min ?? "", onInput: (e) => {
        item.min = num(e.target.value);
      } })),
      itemField("Largest", h("input", { type: "number", value: item.max ?? "", onInput: (e) => {
        item.max = num(e.target.value);
      } })))];
  }
  if (item.type === "choice") {
    const box = h("textarea", { rows: 3, value: (item.options ?? []).join("\n"), onInput: (e) => {
      item.options = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean);
    } });
    const add = (texts) => {
      const have = new Set((item.options ?? []).map((x) => x.toLowerCase()));
      item.options = [...(item.options ?? []), ...texts.filter((t) => t && !have.has(t.toLowerCase()) && have.add(t.toLowerCase()))];
      box.value = item.options.join("\n");
    };
    const terms = env.terms(dbId) ?? [];
    const importBtn = terms.length ? h("button", { type: "button", class: "st-import", title: "Add Terms, or whole Term groups, as choices", onClick: () => openMenu(importBtn, termImportItems(terms, add), { width: 260 }) }, ico("book-a"), " Import Terms\u2026") : null;
    return [h("div", { class: "st-field" }, h("div", { class: "st-field-head" }, h("span", {}, "Choices (one per line)"), importBtn), box)];
  }
  if (item.type === "term") {
    return [itemField("Term category (optional)", h("input", { type: "text", maxlength: 40, value: item.category ?? "", placeholder: "Any category", onInput: (e) => {
      item.category = e.target.value.trim() || undefined;
    } }))];
  }
  return [];
}
/** Controls for `cfg` (the column's config, edited in place) as an array of nodes; `redraw()` rebuilds them after structural changes. */
export function structuredConfigUi(cfg, redraw, dbId = null) {
  if (!Array.isArray(cfg.lines)) cfg.lines = [];
  const check = (label, get, set) => h("label", { class: "set-check" }, h("input", { type: "checkbox", checked: !!get(), onChange: (e) => set(e.target.checked) }), ` ${label}`);
  const lineBox = (l, i) => {
    l.item ??= { type: "text" };
    const item = l.item;
    const extras = itemExtras(item, dbId);
    const move = (d) => {
      const j = i + d;
      if (j < 0 || j >= cfg.lines.length) return;
      [cfg.lines[i], cfg.lines[j]] = [cfg.lines[j], cfg.lines[i]];
      redraw();
    };
    return h("fieldset", { class: "st-line" },
      h("legend", {}, `Line ${i + 1}`),
      h("div", { class: "st-head-row" },
        itemField("Header", h("input", { type: "text", maxlength: 40, value: l.header ?? "", placeholder: "Thing", onInput: (e) => {
          l.header = e.target.value;
        } })),
        itemField("Ends with", h("input", { type: "text", class: "st-hend", list: "st-hends", maxlength: 3, size: 3, value: l.hsep ?? ":", "aria-label": "Character after the header", onInput: (e) => {
          l.hsep = e.target.value;
        } })),
        h("div", { class: "st-line-tools" },
          h("button", { type: "button", class: "icon", title: "Move up", "aria-label": "Move line up", disabled: i === 0, onClick: () => move(-1) }, ico("arrow-up")),
          h("button", { type: "button", class: "icon", title: "Move down", "aria-label": "Move line down", disabled: i === cfg.lines.length - 1, onClick: () => move(1) }, ico("arrow-down")),
          h("button", { type: "button", class: "icon", title: "Remove this line", "aria-label": "Remove line", onClick: () => {
            cfg.lines.splice(i, 1);
            redraw();
          } }, ico("trash")))),
      h("div", { class: "st-2" },
        itemField("Separator", h("select", { onChange: (e) => {
          l.sep = e.target.value;
          redraw();
        } }, SEPARATORS.map((s) => h("option", { value: s.id, selected: (l.sep ?? "|") === s.id }, s.label)))),
        itemField((l.fields ?? []).length ? "(Extend) contents" : "Contents", h("select", { onChange: (e) => {
          l.item = { type: e.target.value };
          redraw();
        } }, ITEM_TYPES.map((t) => h("option", { value: t.id, selected: item.type === t.id }, t.label)))),
        itemField("Fewest items", h("input", { type: "number", min: 0, value: l.minItems ?? "", placeholder: "0", onInput: (e) => {
          l.minItems = num(e.target.value);
        } })),
        itemField("Most items", h("input", { type: "number", min: 0, value: l.maxItems ?? "", placeholder: "No limit", onInput: (e) => {
          l.maxItems = num(e.target.value);
        } }))),
      ...extras,
      cfg.fields.length ? h("fieldset", { class: "st-uses" },
        h("legend", {}, "Fields this line uses"),
        ...cfg.fields.map((f) => check(f.name || "(unnamed field)", () => (l.fields ?? []).includes(f.id), (v) => {
          const set = new Set(l.fields ?? []);
          if (v) set.add(f.id);
          else set.delete(f.id);
          l.fields = [...set];
          redraw();
        })),
        (l.fields ?? []).length ? check("(Extend): allow further open items after the fields", () => l.extend, (v) => {
          l.extend = v;
          redraw();
        }) : null) : null,
      h("div", { class: "st-checks" },
        check("Required", () => l.required, (v) => {
          l.required = v;
        }),
        check("Several lines", () => l.repeat, (v) => {
          l.repeat = v;
        }),
        check("No repeats", () => l.unique, (v) => {
          l.unique = v;
        }),
        (l.sep ?? "|") !== "," && item.type !== "term" ? check("Commas in items", () => l.commaInItem !== false, (v) => {
          l.commaInItem = v;
        }) : null));
  };
  if (!Array.isArray(cfg.fields)) cfg.fields = [];
  const fieldBox = (f, i) => {
    f.item ??= { type: "text" };
    return h("fieldset", { class: "st-line st-fieldbox" },
      h("legend", {}, `Field ${i + 1}`),
      h("div", { class: "st-line-tools" },
        h("button", { type: "button", class: "icon", title: "Move up", "aria-label": "Move field up", disabled: i === 0, onClick: () => {
          [cfg.fields[i - 1], cfg.fields[i]] = [cfg.fields[i], cfg.fields[i - 1]];
          redraw();
        } }, ico("arrow-up")),
        h("button", { type: "button", class: "icon", title: "Move down", "aria-label": "Move field down", disabled: i === cfg.fields.length - 1, onClick: () => {
          [cfg.fields[i + 1], cfg.fields[i]] = [cfg.fields[i], cfg.fields[i + 1]];
          redraw();
        } }, ico("arrow-down")),
        h("button", { type: "button", class: "icon", title: "Remove this field (its values are dropped the next time a value is saved)", "aria-label": "Remove field", onClick: () => {
          for (const l of cfg.lines) if (Array.isArray(l.fields)) l.fields = l.fields.filter((id) => id !== f.id);
          cfg.fields.splice(i, 1);
          redraw();
        } }, ico("trash"))),
      itemField("Name", h("input", { type: "text", maxlength: 40, value: f.name ?? "", placeholder: "Customer", onInput: (e) => {
        f.name = e.target.value;
      } })),
      h("div", { class: "ex-row" },
        itemField("Each value is", h("select", { onChange: (e) => {
          f.item = { type: e.target.value };
          redraw();
        } }, ITEM_TYPES.map((t) => h("option", { value: t.id, selected: f.item.type === t.id }, t.label)))),
        check("Required", () => f.required, (v) => {
          f.required = v;
        })),
      ...itemExtras(f.item));
  };
  const fieldsSection = [
    h("h5", { class: "st-h" }, "Shared fields"),
    h("p", { class: "hint" }, "Fields make a line a block of named values, like “Issue: X | Customer | Y”. A field is defined once here and any line can use it (values stay with the field when it is renamed or moved)."),
    ...cfg.fields.map(fieldBox),
    h("button", { type: "button", onClick: () => {
      cfg.fields.push({ id: `f${Date.now().toString(36)}${cfg.fields.length}`, name: "", item: { type: "text" } });
      redraw();
    } }, ico("plus"), " Add a field"),
    h("h5", { class: "st-h" }, "Lines")
  ];
  return [
    h("datalist", { id: "st-hends" }, HEADER_ENDS.map((x) => h("option", { value: x }))), // one shared list (an id may occur once)
    ...fieldsSection,
    h("p", { class: "hint" }, "The cell holds text made of lines like “Thing: Apple. | Bee. | Cow.”. Set up the lines it may have and what each item must be."),
    ...cfg.lines.map(lineBox),
    h("button", { type: "button", onClick: () => {
      cfg.lines.push({ id: `l${Date.now().toString(36)}${cfg.lines.length}`, header: "", hsep: ":", sep: "|", item: { type: "text" } });
      redraw();
    } }, ico("plus"), " Add a line"),
    check("Highlight headers in bold (written **Header**: …)", () => cfg.bold !== false, (v) => {
      cfg.bold = v;
    }),
    itemField("Show Terms as", h("select", { "aria-label": "Show Terms as", onChange: (e) => {
      cfg.render = e.target.value;
    } }, [["formatted", "Coloured chips (their colour and icon)"], ["plain", "Plain text"]].map(([v, l]) => h("option", { value: v, selected: (cfg.render ?? "formatted") === v }, l)))),
    check("Allow other lines (unchecked, any line must use one of the headers above)", () => cfg.extra, (v) => {
      cfg.extra = v;
    })
  ];
}

// ---------- the cell dialog: a form of clicks, selections and fields ----------
const blank = (v) => v === "" || v == null || (typeof v === "number" && !Number.isFinite(v));
const entryFor = (def) => (def.fields ? { line: def.id, fields: {}, extra: [] } : { line: def.id, items: [] });
/** A control for one item of a given rule: text field, number field, list to pick from, or a Term picker. onChange(value or ""). */
function itemControl(rule, value, onChange, { label, dbId, ctx, placeholder = "" }) {
  const aria = label || "value";
  // text and number slots grow with what is typed, so a line reads like a sentence of blanks
  const grow = (el) => {
    const fit = () => {
      el.size = Math.max(3, Math.min(60, (el.value || el.placeholder || "").length + 1));
    };
    el.addEventListener("input", fit);
    fit();
    return el;
  };
  switch (rule.type) {
    case "number":
    case "int":
      // a short whole-number range is a list to pick from (nothing outside it can be entered)
      if (rule.type === "int" && Number.isFinite(rule.min) && Number.isFinite(rule.max) && rule.max - rule.min <= 20) {
        const sel = h("select", { "aria-label": aria, class: "sf-in", onChange: (e) => onChange(e.target.value === "" ? "" : Number(e.target.value)) },
          h("option", { value: "" }, placeholder || "\u2026"),
          Array.from({ length: rule.max - rule.min + 1 }, (_, i) => h("option", { value: String(rule.min + i) }, String(rule.min + i))));
        sel.value = blank(value) ? "" : String(value);
        if (!blank(value) && sel.value !== String(value)) sel.append(h("option", { value: String(value), selected: true }, `${value} (outside ${rule.min}\u2013${rule.max})`));
        return sel;
      }
      return grow(h("input", {
        type: "text", inputmode: "decimal", value: blank(value) ? "" : String(value), "aria-label": aria, class: "sf-in sl-num", placeholder,
        onInput: (e) => {
          const t = e.target.value.trim();
          onChange(t === "" ? "" : Number.isFinite(Number(t)) ? Number(t) : t);
        }
      }));
    case "choice": {
      const sel = h("select", { "aria-label": aria, class: "sf-in", onChange: (e) => onChange(e.target.value) },
        h("option", { value: "" }, placeholder || "\u2026"),
        (rule.options ?? []).map((o) => h("option", { value: o }, o)));
      sel.value = value ?? "";
      if (value && !(rule.options ?? []).includes(value)) sel.append(h("option", { value, selected: true }, `${value} (not in the list)`));
      return sel;
    }
    case "term": {
      const box = h("span", { class: "sf-term" });
      const paint = (v) => {
        const res = v ? env.term(dbId, v) : null;
        const pick = h("button", { type: "button", class: "sf-pick", title: v ? "Choose another Term" : "Choose a Term", "aria-label": `${aria}: choose a Term`, onClick: () => {
          const plugin = chipKindPlugin("term");
          if (!plugin?.pick || !ctx) return;
          plugin.pick(ctx, { onPick: (token) => {
            const id = /^\{\{term:([A-Za-z0-9_-]+)\}\}$/.exec(token)?.[1];
            if (id) {
              value = id;
              onChange(id);
              paint(id);
            }
          } });
        } }, ...(v ? [ico("pencil")] : [ico("book-a"), ` ${placeholder || "Term"}\u2026`]));
        box.replaceChildren(...[res ? termChipNode(res, { tag: "span" }) : v ? h("span", { class: "chip" }, "(unknown Term)") : null, pick,
          v ? h("button", { type: "button", class: "icon", title: "Clear", "aria-label": `Clear ${aria}`, onClick: () => {
            value = "";
            onChange("");
            paint("");
          } }, ico("x")) : null].filter(Boolean));
      };
      paint(value);
      return box;
    }
    default:
      return grow(h("input", { type: "text", value: blank(value) ? "" : String(value), "aria-label": aria, class: "sf-in", maxlength: 500, placeholder, onInput: (e) => onChange(e.target.value) }));
  }
}
/** The value the form edits, from a stored value (or legacy text), with the required lines present. */
function toEntries(value, cfg, terms) {
  let list = [];
  if (Array.isArray(value)) list = structuredClone(value.filter((e) => e && typeof e === "object"));
  else if (typeof value === "string" && value.trim()) list = fromText(value, cfg, { terms }).value;
  for (const def of cfg.lines) if (def.required && !list.some((e) => e.line === def.id)) list.push(entryFor(def));
  return sortEntries(list, cfg);
}
const sortEntries = (list, cfg) => list.map((e, i) => [e, i]).sort(([a, i], [b, j]) => {
  const x = a.line ? cfg.lines.findIndex((l) => l.id === a.line) : cfg.lines.length;
  const y = b.line ? cfg.lines.findIndex((l) => l.id === b.line) : cfg.lines.length;
  return (x < 0 ? cfg.lines.length : x) - (y < 0 ? cfg.lines.length : y) || i - j;
}).map(([e]) => e);
/** An entry without its blank inputs (null when nothing is left in it): what is checked and saved. */
function cleanEntry(e) {
  if (e.fields && typeof e.fields === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(e.fields)) if (!blank(v)) fields[k] = v;
    const extra = (e.extra ?? []).filter((v) => !blank(v));
    return Object.keys(fields).length || extra.length ? { line: e.line, fields, extra } : null;
  }
  const items = (e.items ?? []).filter((v) => !blank(v)).map((v) => (typeof v === "string" ? v.trim() : v)).filter((v) => !blank(v));
  if (!items.length) return null;
  return e.line === null || e.line === undefined ? { line: null, header: e.header ?? "", items } : { line: e.line, items };
}
/**
 * Edit one structured value as text with blanks: each line reads "Header: blank | blank | ...", where a blank is something to type
 * into, a list to pick from or a Term to choose, with buttons to add lines and items. What the column's rules forbid cannot be entered (a line that
 * may only appear once cannot be added twice; items stop at the most allowed), the rest is checked as you go. "Edit as text" swaps the
 * form for the plain text form and back. `onSave(value)` gets the checked stored value.
 */
export function openStructuredEditor(col, value, onSave, { dbId = null } = {}) {
  const cfg = cleanConfig(col.config);
  const terms = () => env.terms(dbId) ?? undefined;
  const ctx = env.ctx(dbId);
  let entries = toEntries(value, cfg, terms());
  let textMode = false;
  const body = h("div", { class: "st-dialog" });
  const area = h("textarea", { class: "st-area", rows: 8, spellcheck: false, "aria-label": `${colLabel(col)} (structured text)`, placeholder: cfg.lines.map((l) => `${l.header}${l.hsep} \u2026`).join("\n") });
  const globalIssues = h("div", { class: "st-status", role: "status" });
  let blockIssues = [];
  /** Cleaned entries, the form index each came from, and the problems of the whole. */
  const assess = () => {
    const cleaned = [];
    const origin = [];
    entries.forEach((e, i) => {
      const c = cleanEntry(e);
      if (c) {
        cleaned.push(c);
        origin.push(i);
      }
    });
    const text = textOf(cleaned, cfg, { tokens: true, bold: false });
    const { issues } = fromText(text, cfg, { terms: terms() });
    return { cleaned, origin, issues };
  };
  const check = () => {
    const { origin, issues, cleaned } = assess();
    const per = new Map();
    const general = [];
    for (const i of issues) {
      const at = i.line ? origin[i.line - 1] : undefined;
      if (at === undefined) general.push(i);
      else per.set(at, [...(per.get(at) ?? []), i]);
    }
    blockIssues.forEach((el, i) => el?.replaceChildren(...(per.get(i) ?? []).map((x) => h("div", { class: "je-flag" }, ico("triangle-exclamation-point"), ` ${x.message}`))));
    globalIssues.replaceChildren(...(general.length
      ? general.map((x) => h("div", { class: "je-flag" }, ico("triangle-exclamation-point"), ` ${x.message[0].toUpperCase()}${x.message.slice(1)}`))
      : !issues.length && cleaned.length ? [h("div", { class: "je-ok" }, ico("circle-check"), " Matches the lines")] : []));
  };
  const addable = (def) => def.repeat || !entries.some((e) => e.line === def.id);
  /** The items of a line as blanks separated by the line's separator, then a small + (stops at the most allowed). Emptying a blank removes it. */
  const itemsInline = (def, list, rule, set, { lead = false } = {}) => {
    const sep = def.sep ?? "|";
    const parts = [];
    list().forEach((v, i) => {
      if (i || lead) parts.push(h("span", { class: "sl-sep" }, sep === "," || sep === ";" ? `${sep} ` : ` ${sep} `));
      parts.push(itemControl(rule, v, (nv) => {
        list()[i] = nv;
        set(list());
        check();
      }, { label: `${def.header} item ${i + 1}`, dbId, ctx, placeholder: def.fields ? "(Extend)" : "item" }));
    });
    const max = def.maxItems ?? 200;
    parts.push(h("button", { type: "button", class: "icon sl-add", disabled: list().length >= max, title: list().length >= max ? `At most ${max}` : def.fields ? "(Extend) add an item" : "Add an item", "aria-label": def.fields ? `${def.header}: (Extend) add an item` : `${def.header}: add an item`, onClick: () => {
      list().push("");
      set(list());
      draw();
      [...body.querySelectorAll(`[data-line="${def.id}"] .sf-in`)].pop()?.focus();
    } }, ico("plus")));
    return parts;
  };
  /** One line of the value, written like text: **Header**: blank | blank | ... with an x to remove the line and its problems below. */
  const blockFor = (e, i) => {
    const def = e.line ? cfg.lines.find((l) => l.id === e.line) : null;
    const header = def ? def.header : e.header || "Other";
    const issuesEl = h("div", { class: "sf-issues" });
    blockIssues[i] = issuesEl;
    const sep = def?.sep ?? "|";
    const sepText = sep === "," || sep === ";" ? `${sep} ` : ` ${sep} `;
    const parts = [];
    if (def?.fields) {
      e.fields ??= {};
      e.extra ??= [];
      def.fields.forEach((fid, k) => {
        const f = cfg.fields.find((x) => x.id === fid);
        if (k) parts.push(h("span", { class: "sl-sep" }, sepText));
        parts.push(h("span", { class: `sl-field${f.required ? " is-req" : ""}`, title: `${f.name}${f.required ? " (required)" : ""}` }, itemControl(f.item, e.fields[fid], (nv) => {
          e.fields[fid] = nv;
          check();
        }, { label: `${header}: ${f.name}`, dbId, ctx, placeholder: f.name })));
      });
      if (def.extend) parts.push(...itemsInline(def, () => e.extra, def.item, (v) => {
        e.extra = v;
      }, { lead: true }));
    } else if (def) {
      e.items ??= [];
      if (!e.items.length) e.items.push("");
      parts.push(...itemsInline(def, () => e.items, def.item, (v) => {
        e.items = v;
      }));
    } else {
      e.items ??= [""];
      parts.push(h("input", { type: "text", class: "sf-in", value: e.items[0] ?? "", placeholder: "text", "aria-label": "Text of this line", size: 30, onInput: (ev) => {
        e.items[0] = ev.target.value;
        check();
      } }));
    }
    const head = def
      ? h("strong", { class: "st-hl sl-head" }, `${header}${def.hsep}`)
      : h("span", { class: "sl-head" }, h("input", { type: "text", class: "sf-in sl-hin", value: e.header ?? "", placeholder: "Header", maxlength: 60, size: 10, "aria-label": "Header of this line", onInput: (ev) => {
        e.header = ev.target.value;
        check();
      } }), ":");
    const removable = !(def?.required && !entries.some((x, j) => j !== i && x.line === def.id));
    return h("div", { class: "sl-line", "data-line": def?.id ?? "" },
      h("div", { class: "sl-text" }, head, " ", ...parts),
      removable ? h("button", { type: "button", class: "icon sl-del", title: `Remove this ${header} line`, "aria-label": `Remove the ${header} line`, onClick: () => {
        entries.splice(i, 1);
        draw();
      } }, ico("x")) : null,
      issuesEl);
  };
  const addButtons = () => h("div", { class: "st-tools" },
    cfg.lines.map((l) => h("button", { type: "button", disabled: !addable(l), title: addable(l) ? `Add a "${l.header}" line` : `"${l.header}" can only appear once`, onClick: () => {
      entries.push(entryFor(l));
      entries = sortEntries(entries, cfg);
      draw();
    } }, ico("plus"), ` ${l.header}`)),
    cfg.extra ? h("button", { type: "button", title: "Add a line with its own header", onClick: () => {
      entries.push({ line: null, header: "", items: [""] });
      draw();
    } }, ico("plus"), " Other line") : null,
    h("button", { type: "button", class: "sf-totext", title: "Edit the same value as plain text", onClick: () => {
      area.value = textOf(assess().cleaned, cfg, { tokens: "auto" });
      textMode = true;
      draw();
    } }, ico("code"), " Edit as text"));
  const draw = () => {
    if (textMode) {
      const checkText = () => {
        const r = fromText(area.value, cfg, { terms: terms() });
        globalIssues.replaceChildren(...(area.value.trim() === "" ? [] : r.issues.length
          ? r.issues.slice(0, 8).map((i) => h("div", { class: "je-flag" }, ico("triangle-exclamation-point"), ` ${i.line ? `Line ${i.line}: ` : ""}${i.message}`))
          : [h("div", { class: "je-ok" }, ico("circle-check"), " Matches the lines")]));
      };
      area.oninput = checkText;
      body.replaceChildren(
        h("div", { class: "st-tools" }, h("button", { type: "button", title: "Back to the form", onClick: () => {
          entries = toEntries(fromText(area.value, cfg, { terms: terms() }).value, cfg, terms());
          textMode = false;
          draw();
        } }, ico("list"), " Edit as a form")),
        area, globalIssues,
        h("p", { class: "hint" }, cfg.lines.map((l) => `${l.header}${l.hsep} ${l.fields ? [...l.fields.map((id) => cfg.fields.find((f) => f.id === id)?.name ?? "?"), ...(l.extend ? ["(Extend)\u2026"] : [])].join(` ${l.sep} `) : `items separated by ${l.sep}`}`).join("  \u00b7  ") + ". Use \\ before a separator to keep it inside an item."));
      checkText();
      return;
    }
    blockIssues = [];
    body.replaceChildren(addButtons(), h("div", { class: "sl-doc" }, ...(entries.length ? entries.map(blockFor) : [h("p", { class: "hint" }, "Nothing here yet. Add a line with the buttons above.")])), globalIssues);
    check();
  };
  draw();
  openModal({
    title: colLabel(col),
    content: body,
    actions: [{ label: "Cancel" }, { label: "Save", class: "primary", run: () => {
      const source = textMode ? fromText(area.value, cfg, { terms: terms() }).value : assess().cleaned;
      const r = validateStructured(textMode ? area.value : source, cfg, { terms: terms() });
      if (!r.ok) throw new Error(r.error);
      onSave(r.value);
    } }]
  });
}
