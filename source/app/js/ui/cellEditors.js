import { colLabel } from "../columnNames.js";
import { choiceLabels } from "../choice.js";
import { styleOf, hueAttr } from "../optionStyle.js";
import { openStructuredEditor, structuredCellText, structuredNodes } from "./structuredEditor.js";
import { validateStructured } from "../structured.js";
import { isErrorValue, formulaShown } from "../formula.js";
import { defaultValue, validate, summarize, isComposite, isComputed, rollupShown, rollupErrorTitle, rollupTitle } from "../schema.js";
import { relationTitles, relationItems, titleEntry, backlinkInfo } from "../relationIndex.js";
import { toText } from "../dbviews.js";
import { issueText } from "../typespec.js";
import { jsonView } from "../typeLibrary.js";
import { OBFUSCATED } from "../columns.js";
import { h } from "./dom.js";
import { numberFace, numberText, hasNumberLook } from "./numberVisual.js";
import { rangeText } from "../numberFormat.js";
import { ico, iconNode, colorIcon } from "../icons/index.js";
import { scalarInput, customSelect } from "./inputs.js";
import { openValueEditor } from "./valueEditors.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { isPicker, chipNodes } from "./relationEditors.js";

function formulaCell(col, value, rowId) {
  return h("span", { class: `formula-val${isErrorValue(value) ? " f-err" : ""}${typeof value === "number" ? " num" : ""}`, "data-frow": rowId, "data-fcol": col.id, title: `= ${col.config?.expr || ""}` }, formulaShown(col.config?.expr, value));
}
/** A rollup cell: read-only like a formula; dbView's settle() refreshes its text through data-frow / data-fcol. */
export function rollupCell(col, value, rowId) {
  const err = isErrorValue(value);
  return h("span", {
    class: `formula-val rollup-val${err ? " f-err" : ""}${typeof value === "number" ? " num" : ""}`,
    "data-frow": rowId,
    "data-fcol": col.id,
    title: err ? rollupErrorTitle(col, value) : rollupTitle(col)
  }, rollupShown(col, value));
}
/**
 * A backlink cell (the two-way side of a relation): the rows of the source database that relate to this row, as links.
 * Read-only: clicking the cell (not a link) says where to edit. A removed source (database or relation column gone) shows
 * a muted "Source removed".
 */
export function backlinkCell(col, value, { wrap = false, rowId = "" } = {}) {
  const info = backlinkInfo(col);
  if (info.state === "removed") return h("span", { class: "cell-ro back-removed", title: "The relation this column mirrors was removed (its database or relation column is gone). You can delete this column." }, "Source removed");
  const where = info.title ? `${info.title}${info.relLabel ? ` (${info.relLabel})` : ""}` : "the source database";
  const why = `Back-reference, computed from ${where}. It cannot be edited here: change the relation there.`;
  const list = Array.isArray(value) ? value : [];
  const chips = chipNodes(col, list);
  const el = h("div", { class: `cell-btn chip-cell back-cell${wrap ? " wrap" : ""}`, title: why, ...(rowId ? { "data-brow": rowId, "data-bcol": col.id } : {}) }, chips.length ? h("span", { class: "chip-row" }, chips) : h("span", { class: "cell-btn-text chip-empty" }, "(empty)"));
  el.addEventListener("click", (e) => {
    if (!e.target.closest("a")) toast(why);
  });
  return el;
}
/** The read-only cell of a computed column (formula, rollup or backlink). */
export const computedCell = (col, value, rowId) => col.type === "backlink" ? backlinkCell(col, value, { rowId }) : col.type === "rollup" ? rollupCell(col, value, rowId) : formulaCell(col, value, rowId);
/** Plain text of a cell as the table shows it (for marquee, obfuscate and card properties). */
export function cellText(col, v) {
  if (v == null) return "";
  if (col.type === "formula") return Array.isArray(v) ? v.map((x) => formulaShown(col.config?.expr, x)).join(", ") : formulaShown(col.config?.expr, v);
  if (col.type === "checkbox") return v ? "Yes" : "";
  if (col.type === "multiSelect") return Array.isArray(v) ? choiceLabels(col.config, v).join(", ") : "";
  if (col.type === "relation" || col.type === "backlink") return relationTitles(col, v).join(", ");
  if (col.type === "rollup") return rollupShown(col, v);
  if (isComposite(col) || col.type === "structured") return summarize(col, v);
  if (col.type === "number" && typeof v === "number" && hasNumberLook(col)) return numberText(col, v);
  return Array.isArray(v) ? v.map((x) => (x == null ? "" : String(x))).join(", ") : toText(col, v); // a list in a single-value column (e.g. after a type change) reads "a, b"
}
/** Issues of a Custom (JSON) value against its column type ([] for other columns or empty values). */
export const jsonIssues = (col, v) => col.type === "json" ? jsonView(col).issues(v) : [];

// ---------- marquee (same idea as the sidebar's long titles: hold, scroll to the end, hold, repeat) ----------
const HOLD_MS = 2e3;
const SPEED = 30;
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
let mqObserver = null;
function roll(box) {
  const text = box.querySelector(".mq-text");
  if (!text) return;
  text.getAnimations?.().forEach((a) => a.cancel());
  box.classList.remove("roll");
  if (!box.isConnected || calm() || !text.animate) return;
  const over = box.scrollWidth - box.clientWidth;
  if (over <= 1) return;
  const d = over + 12;
  box.classList.add("roll");
  const travel = d / SPEED * 1e3;
  const total = HOLD_MS * 2 + travel;
  text.animate([
    { transform: "translateX(0)", offset: 0 },
    { transform: "translateX(0)", offset: HOLD_MS / total },
    { transform: `translateX(${-d}px)`, offset: (HOLD_MS + travel) / total },
    { transform: `translateX(${-d}px)`, offset: 1 }
  ], { duration: total, iterations: Infinity, easing: "linear" });
}
/** Starts (and keeps sized) the marquee of a box holding a `.mq-text` span. Still under prefers-reduced-motion. */
export function watchMarquee(box) {
  box.classList.add("mq");
  if (typeof ResizeObserver === "undefined") return box;
  mqObserver ?? (mqObserver = new ResizeObserver((entries) => {
    for (const e of entries) {
      if (!e.target.isConnected) {
        mqObserver.unobserve(e.target);
        continue;
      }
      roll(e.target);
    }
  }));
  mqObserver.observe(box);
  return box;
}
const mqText = (box, text) => {
  box.replaceChildren(h("span", { class: "mq-text" }, text));
  return watchMarquee(box);
};

/** Opens one cell's full editor in a dialog (used by "hide contents" columns, too narrow to edit in place). */
export function openCellDialog(col, value, commit, { rowId = "" } = {}) {
  if (isPicker(col)) return openValueEditor(col, value, commit);
  let cur = value;
  const computed = isComputed(col);
  const body = computed ? computedCell(col, value, "") : editorCell(col, value, (v) => {
    cur = v;
  }, { rowId });
  openModal({
    title: colLabel(col),
    content: h("div", { class: "cell-dialog" }, body),
    actions: computed ? [{ label: "Close" }] : [{ label: "Cancel" }, { label: "Save", class: "primary", run: () => {
      if (body.classList?.contains("invalid")) throw new Error(body.title || "That value does not fit the column.");
      commit(cur);
    } }]
  });
  requestAnimationFrame(() => body.focus?.());
}

/**
 * The editable cell of a table (and a row page). `display` is the column's display in this view:
 * "clip" | "wrap" | "marquee" | "obfuscate" | "hide"; marquee, obfuscate and hide show a face that turns into the
 * editor (or a dialog for hide) when opened. Row pages pass nothing, so they always show the real value.
 */
export function renderCell(col, value, commit, opts = {}) {
  const display = opts.display ?? (opts.wrap ? "wrap" : "clip");
  if (value === void 0) value = defaultValue(col);
  if (col.stub) return h("span", { class: "stub-cell" });
  if (opts.readOnly) return readOnlyCell(col, value, display);
  // composite and picker cells paint their own obfuscate / marquee face (they open a dialog either way)
  if (display === "hide" || (display === "obfuscate" || display === "marquee") && !isComposite(col) && !isPicker(col) && col.type !== "structured") return shellCell(col, value, commit, display, opts);
  return editorCell(col, value, commit, { ...opts, display });
}
/** A static, non-editable cell (read-only data sources): the text, obfuscated or blank per the display mode. */
function readOnlyCell(col, value, display) {
  const text = cellText(col, value);
  if (display === "hide") return h("span", { class: "cell-ro d-hide", title: "Hidden" });
  if (display === "obfuscate") return h("span", { class: "cell-ro d-obfuscate", title: "Hidden" }, text ? OBFUSCATED : "");
  if (col.type === "rollup" && (display === "clip" || display === "wrap")) return rollupCell(col, value, "");
  if (col.type === "backlink" && (display === "clip" || display === "wrap")) return backlinkCell(col, value, { wrap: display === "wrap" });
  if (isPicker(col) && (display === "clip" || display === "wrap")) return h("span", { class: `cell-ro chip-row${display === "wrap" ? " wrap" : ""}`, title: text }, chipNodes(col, value));
  return h("span", { class: `cell-ro d-${display}`, title: text }, text);
}
function shellCell(col, value, commit, display, { rowId = "" }) {
  let cur = value;
  const host = h("div", { class: "cell-shell" });
  const face = () => {
    const text = cellText(col, cur);
    const hidden = display === "obfuscate" || display === "hide";
    const el = h("div", {
      class: `cell-show d-${display}`,
      tabindex: 0,
      role: "button",
      title: hidden ? text ? `${display === "hide" ? "Hidden" : "Obfuscated"}: open to see or edit` : "Empty" : text,
      "aria-label": `${colLabel(col)}: ${hidden ? text ? "hidden value, open to see" : "empty" : text || "empty"}`
    });
    if (display === "obfuscate") el.textContent = text ? OBFUSCATED : "";
    else if (display === "marquee") mqText(el, text);
    const open = (e) => {
      e?.preventDefault?.();
      if (display === "hide" || isComposite(col) || isPicker(col)) {
        if (isComposite(col) || isPicker(col)) return openValueEditor(col, cur, (v) => {
          cur = v;
          commit(v);
          host.replaceChildren(face());
        });
        return openCellDialog(col, cur, (v) => {
          cur = v;
          commit(v);
          host.replaceChildren(face());
        }, { rowId });
      }
      if (isComputed(col)) {
        // read-only: open shows the real result until focus leaves
        el.replaceChildren(computedCell(col, cur, ""));
        el.addEventListener("blur", () => host.replaceChildren(face()), { once: true });
        return;
      }
      const ed = editorCell(col, cur, (v) => {
        cur = v;
        commit(v);
      }, { rowId, display: "clip" });
      host.replaceChildren(ed);
      host.addEventListener("focusout", function back(ev) {
        if (host.contains(ev.relatedTarget)) return;
        host.removeEventListener("focusout", back);
        // let a pending change event commit first
        setTimeout(() => host.isConnected && host.replaceChildren(face()), 0);
      });
      ed.focus();
      ed.select?.();
    };
    el.addEventListener("click", open);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " " || e.key === "F2") open(e);
    });
    return el;
  };
  host.append(face());
  return host;
}
export function editorCell(col, value, commit, { wrap = false, rowId = "", display = "clip", dbId = null } = {}) {
  if (value === void 0) value = defaultValue(col);
  if (display === "wrap") wrap = true;
  const apply = (raw, el) => {
    const r = validate(col, raw);
    if (!r.ok) {
      el.classList.add("invalid");
      el.title = r.error;
      return;
    }
    el.classList.remove("invalid");
    el.title = "";
    commit(r.value);
  };
  switch (col.type) {
    case "formula":
      return formulaCell(col, value, rowId);
    case "rollup":
      return rollupCell(col, value, rowId);
    case "backlink":
      return backlinkCell(col, value, { wrap, rowId });
    case "multiSelect":
    case "relation":
      return pickerCell(col, value, commit, { wrap, display });
    case "checkbox": {
      const el = scalarInput("checkbox", value, (v) => apply(v, el));
      el.setAttribute("aria-label", colLabel(col));
      return el;
    }
    case "select": {
      // formatted: the chosen option shows with its colour and icon (the dropdown still lists them all, tinted)
      const wrapEl = h("span", { class: "opt-sel" });
      const icon = h("span", { class: "opt-icon", "aria-hidden": "true" });
      const paint = (v) => {
        const st = styleOf(col.config, v);
        wrapEl.className = `opt-sel${st?.color === undefined ? "" : st.color === "grey" ? " opt-grey" : " opt-tint"}`;
        if (hueAttr(st)) wrapEl.setAttribute("style", hueAttr(st));
        else wrapEl.removeAttribute("style");
        icon.replaceChildren(...(st?.icon ? [colorIcon(st.icon, st.iconColor)] : []));
        icon.hidden = !st?.icon;
      };
      const el = customSelect({ value, options: col.config?.options || [], ariaLabel: colLabel(col), onChange: (v) => {
        apply(v, el);
        paint(v);
      } });
      for (const o of el.options) {
        const st = styleOf(col.config, o.value);
        if (st?.color !== undefined) o.setAttribute("style", st.color === "grey" ? "background: var(--blk-grey)" : `background: oklch(var(--blk-tint) ${st.color}); color: oklch(var(--blk-fg) ${st.color})`);
      }
      paint(value);
      wrapEl.append(icon, el);
      return wrapEl;
    }
    case "structured": {
      const btn = h("button", { class: "cell-btn st-cell", onClick: () => openStructuredEditor(col, value, (v) => {
        value = v;
        paint();
        commit(v);
      }, { dbId }) });
      const paint = () => {
        const text = structuredCellText(col, value, dbId, wrap ? 400 : 44);
        const label = display === "hide" ? "" : display === "obfuscate" ? text ? OBFUSCATED : "" : text || "(empty)";
        const face = h("span", { class: "cell-btn-text" }, ...(display === "hide" || display === "obfuscate" || !text ? [label] : structuredNodes(col, value, dbId, wrap ? 400 : 44)));
        btn.replaceChildren(face);
        btn.title = display === "hide" || display === "obfuscate" ? "" : structuredCellText(col, value, dbId, 400);
        btn.setAttribute("aria-label", `${colLabel(col)}: ${display === "hide" || display === "obfuscate" ? "hidden" : text || "empty"}. Edit`);
        btn.classList.toggle("empty", !text);
        btn.classList.toggle("je-flag-cell", !!value && !validateStructured(value, col.config).ok);
      };
      paint();
      return btn;
    }
    case "json":
    case "dictionary":
    case "array": {
      const btn = h("button", {
        class: `cell-btn${col.type === "json" ? " je-cell" : ""}`,
        onClick: () => openValueEditor(col, value, (v) => {
          value = v;
          paint();
          commit(v);
        })
      });
      const paint = () => {
        // wrapped cells have room for more of the value
        const text = wrap && col.type === "json" ? jsonView(col).summary(value, 400) : summarize(col, value);
        const issues = jsonIssues(col, value);
        const label = display === "hide" ? "" : display === "obfuscate" ? text ? OBFUSCATED : "" : text || "(empty)";
        const face = h("span", { class: "cell-btn-text" }, label);
        btn.replaceChildren(...[issues.length ? h("span", { class: "je-bad" }, ico("triangle-exclamation-point"), h("span", { class: "sr-only" }, "Does not match the type: ")) : null, face].filter(Boolean));
        if (display === "marquee") mqText(face, label);
        btn.classList.toggle("invalid", issues.length > 0);
        const hidden = display === "hide" || display === "obfuscate";
        btn.title = issues.length ? `Does not match the type: ${issues.slice(0, 3).map(issueText).join("; ")}${issues.length > 3 ? "; …" : ""}` : hidden ? "Open to see the value" : text;
        btn.setAttribute("aria-label", `${colLabel(col)}: ${hidden ? text ? "hidden value" : "empty" : text || "empty"}${issues.length ? ", does not match the type" : ""}`);
      };
      paint();
      if (wrap) btn.classList.add("wrap");
      return btn;
    }
    default: {
      if (wrap && col.type === "text") {
        const el2 = h("textarea", { class: "cell-wrap", rows: 1, value: value ?? "", "aria-label": colLabel(col), onChange: (e) => apply(e.target.value, el2) });
        const fit = () => {
          el2.style.height = "auto";
          el2.style.height = `${el2.scrollHeight}px`;
        };
        el2.addEventListener("input", fit);
        el2.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            el2.blur();
          }
        });
        queueMicrotask(fit);
        requestAnimationFrame(fit);
        return el2;
      }
      const el = scalarInput(col.type, value, (raw) => apply(raw, el), "change");
      el.setAttribute("aria-label", colLabel(col));
      if (col.type === "number") return numberCell(col, el, value, commit, apply);
      return el;
    }
  }
}

/**
 * A choice or relation cell: its chips, opening the picker on click / Enter / Space. Relation chips are links,
 * so a relation cell is a box with a visible edit button (links cannot sit inside a button). Obfuscate, hide and
 * marquee show a face instead of chips. The picker validates, so commit gets a clean value.
 */
function pickerCell(col, value, commit, { wrap = false, display = "clip" }) {
  const faceOnly = display === "hide" || display === "obfuscate" || display === "marquee";
  const links = (col.type === "relation" || (col.type === "multiSelect" && col.config?.refs)) && !faceOnly;
  const open = (e) => {
    e?.preventDefault?.();
    openValueEditor(col, value, (v) => {
      value = v;
      paint();
      commit(v);
    });
  };
  const el = links ? h("div", { class: "cell-btn chip-cell rel-cell" }) : h("button", { type: "button", class: "cell-btn chip-cell", onClick: open });
  if (wrap) el.classList.add("wrap");
  const edit = links ? h("button", { type: "button", class: "icon chip-edit", title: `Edit ${colLabel(col)}`, onClick: (e) => {
    e.stopPropagation();
    open(e);
  } }, ico("pencil")) : null;
  if (links) el.addEventListener("click", (e) => {
    if (!e.target.closest("a, button")) open(e);
  });
  const paint = () => {
    const text = cellText(col, value);
    const hidden = display === "hide" || display === "obfuscate";
    const list = Array.isArray(value) ? value : [];
    // a loaded relation counts only its live rows (dangling ids of deleted rows show nothing)
    const n = col.type === "relation" && titleEntry(col.config?.target) ? relationItems(col, list).length : list.length;
    if (faceOnly) {
      const face = h("span", { class: "cell-btn-text" }, display === "obfuscate" && text ? OBFUSCATED : "");
      el.replaceChildren(face);
      if (display === "marquee") mqText(face, text);
    } else {
      el.replaceChildren(...[n ? h("span", { class: "chip-row" }, chipNodes(col, value)) : h("span", { class: "cell-btn-text chip-empty" }, "(empty)"), edit].filter(Boolean));
    }
    el.title = hidden ? text ? "Open to see the value" : "Empty" : text;
    const label = `${colLabel(col)}: ${hidden ? text ? "hidden value" : "empty" : text || (n ? `${n} related` : "empty")}`;
    if (links) edit.setAttribute("aria-label", `Edit ${label}`);
    else el.setAttribute("aria-label", label);
  };
  paint();
  return el;
}

/** A number cell: the raw-number input, with the formatted face over it until it has focus. */
function numberCell(col, el, value, commit, apply) {
  const cfg = col.config || {};
  if (typeof cfg.min === "number") el.min = String(cfg.min);
  if (typeof cfg.max === "number") el.max = String(cfg.max);
  const range = rangeText(cfg);
  if (range) el.setAttribute("aria-description", range);
  if (!hasNumberLook(col)) return el;
  let cur = value;
  const face = h("span", { class: "num-face" });
  const paint = () => face.replaceChildren(numberFace(col, cur));
  const wrapEl = h("span", { class: "num-cell" }, el, face);
  el.addEventListener("change", () => {
    const raw = el.value.trim();
    cur = raw === "" ? null : Number(raw);
    if (!Number.isFinite(cur) && cur !== null) cur = null;
    paint();
  });
  paint();
  wrapEl.focus = (o) => el.focus(o);
  wrapEl.select = () => el.select();
  return wrapEl;
}
