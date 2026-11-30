// "Modify properties…" for a folder or a group: set a value, remove, rename, change the type or set the icon of one property
// on many pages at once (logic: ../massProps.js; data: ws.massSetProps / ws.massModifyProps).
import { h, debounce } from "./dom.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { PROP_TYPES, hasOptions, defaultFor, NAME_MAX } from "../pageProps.js";
import { propChoices, derivePropName, propNameProblem } from "../massProps.js";
import { pickEmoji } from "./emoji.js";
import { LABEL_MAX } from "../columnNames.js";

const NEW = "\u0000new";
const typeLabel = (t) => PROP_TYPES.find((x) => x.id === t)?.label ?? t;
const scopeLabel = (s) => (s === "repo" ? "Global" : s === "linked" ? "Linked" : "");
const MODES = [["set", "Set a value"], ["remove", "Remove the property"], ["rename", "Rename"], ["retype", "Change the type"], ["icon", "Set the icon"]];
const MISSING = "This version cannot run that action yet (the workspace method is missing).";
const iconName = (v) => (v ? String(v).replace(/^icon:(custom\/)?/, "") : "No icon");

/**
 * Restores saved copies (an Undo): a record is written back only when it is still as the action left it (same updatedAt).
 * `before` = the original records, `stamps` = id -> updatedAt right after the action. Returns how many were restored / skipped.
 */
export async function restoreRecords(env, before, stamps) {
  let restored = 0;
  let skipped = 0;
  await env.persistence?.flush?.();
  for (const rec of before) {
    const cur = await env.ws.getPage(rec.id);
    if (cur && cur.updatedAt === stamps.get(rec.id)) {
      await env.ws.savePage(structuredClone(rec));
      restored++;
    } else skipped++;
  }
  await env.refresh();
  env.rerender?.();
  return { restored, skipped };
}
/** A sticky toast with Undo for a finished action; `before` = the original records the action saved (ws result). */
export async function undoToast(env, message, before) {
  if (!before?.length) return toast(message);
  const stamps = new Map();
  for (const rec of before) stamps.set(rec.id, (await env.ws.getPage(rec.id))?.updatedAt);
  toast(message, "info", { sticky: true, action: { label: "Undo", run: async () => {
    const r = await restoreRecords(env, before, stamps);
    toast(r.skipped ? `Undone on ${r.restored}; ${r.skipped} changed since and were left alone.` : `Undone on ${r.restored} record${r.restored === 1 ? "" : "s"}.`);
  } } });
}

/** The summary text for a plan result ({ total, changes, skipped }). */
export function planText(r) {
  const s = r.skipped;
  const skip = [
    s.locked ? `${s.locked} locked` : "",
    s.has ? `${s.has} already ${s.has === 1 ? "has" : "have"} a value` : "",
    s.type ? `${s.type} with another type` : "",
    s.notShared ? `${s.notShared} not sharing it` : "",
    s.full ? `${s.full} full` : "",
    s.clash ? `${s.clash} would get a duplicate name` : "",
    s.missing ? `${s.missing} without it` : ""
  ].filter(Boolean);
  const shared = r.repoChanged ? " The Global or Linked definition changes once, for the whole repository." : "";
  return `${r.total} page${r.total === 1 ? "" : "s"}, ${r.changes} will change${skip.length ? ` (skipped: ${skip.join(", ")})` : ""}.${shared}`;
}

/**
 * Opens the dialog. `pages` = the target pages (plain pages and databases), `title` = the dialog title,
 * `repo` = their repository page (for repo-wide properties and page links).
 */
export function openMassProps(env, { pages, title = "Modify properties", repo = null }) {
  const { ws } = env;
  const targets = pages.filter((p) => p.type === "doc" || p.type === "database");
  const known = propChoices(targets, repo);
  const st = { mode: "set", overwrite: false, pick: known[0]?.name ?? NEW, name: "", type: "text", value: "", options: [], newName: "", label: "", nameTouched: false, to: "text", icon: null, iconColor: null };
  const current = () => {
    if (st.pick !== NEW) {
      const k = known.find((x) => x.name === st.pick);
      return { name: k?.name ?? st.pick, type: k?.type ?? "text", options: k?.options ?? [], scope: k?.scope ?? null };
    }
    return { name: st.name.trim(), type: st.type, options: [] };
  };
  const isModify = () => st.mode === "rename" || st.mode === "retype" || st.mode === "icon";
  const spec = () => {
    const c = current();
    if (st.mode === "rename") return { action: "rename", name: c.name, newName: st.newName, label: st.label };
    if (st.mode === "retype") return { action: "retype", name: c.name, to: st.to };
    if (st.mode === "icon") return { action: "icon", name: c.name, icon: st.icon, iconColor: st.iconColor };
    const value = c.type === "multi" ? (Array.isArray(st.value) ? st.value : String(st.value || "").split(",").map((x) => x.trim()).filter(Boolean))
      : c.type === "checkbox" ? st.value === true : st.value;
    return { name: c.name, type: c.type, mode: st.mode, overwrite: st.overwrite, value, options: hasOptions(c.type) ? [...c.options, ...[].concat(value ?? []).filter(Boolean).map(String)] : [] };
  };
  const summary = h("p", { class: "mp-summary", role: "status", "aria-live": "polite" }, "…");
  let token = 0;
  const preview = debounce(async () => {
    const mine = ++token;
    const c = current();
    if (!c.name) {
      summary.textContent = "Choose or name a property.";
      return;
    }
    const ids = targets.map((p) => p.id);
    if (isModify() && typeof ws.massModifyProps !== "function") {
      summary.textContent = MISSING;
      return;
    }
    if (st.mode === "rename") {
      const bad = st.newName ? propNameProblem(st.newName) : null;
      if (bad) {
        summary.textContent = `${bad}.`;
        return;
      }
      if (!st.newName && !st.label.trim()) {
        summary.textContent = "Give a new name or a label.";
        return;
      }
    }
    const r = isModify() ? await ws.massModifyProps(ids, spec(), { dryRun: true }) : await ws.massSetProps(ids, spec(), { dryRun: true });
    if (mine !== token) return;
    summary.textContent = r.problem ? `${r.problem}.` : planText(r);
  }, 120);
  const body = h("div", { class: "mp-body" });
  const draw = () => {
    const c = current();
    const modeBox = h("div", { class: "mp-choice", role: "radiogroup", "aria-label": "Action" },
      ...MODES.map(([v, text]) => h("label", { class: "mp-radio" },
        h("input", { type: "radio", name: "mp-mode", checked: st.mode === v, onChange: () => {
          st.mode = v;
          if (v !== "set" && st.pick === NEW) st.pick = known[0]?.name ?? NEW;
          if (v === "rename" || v === "retype" || v === "icon") startModify();
          draw();
        } }), h("span", {}, text))));
    const pick = h("select", { "aria-label": "Property", onChange: (e) => {
      st.pick = e.target.value;
      st.value = "";
      if (isModify()) startModify();
      draw();
    } }, ...known.map((k) => h("option", { value: k.name }, `${k.name} (${typeLabel(k.type)}${k.scope ? `, ${scopeLabel(k.scope)}` : ""})`)), st.mode === "set" ? h("option", { value: NEW }, "New property…") : null);
    pick.value = st.mode !== "set" && st.pick === NEW ? (known[0]?.name ?? NEW) : st.pick;
    if (st.mode !== "set" && st.pick === NEW && known[0]) st.pick = known[0].name;
    const fresh = st.pick === NEW && st.mode === "set";
    const nameIn = fresh ? h("input", { type: "text", maxlength: NAME_MAX, placeholder: "Property name", "aria-label": "New property name", value: st.name, onInput: (e) => {
      st.name = e.target.value;
      preview();
    } }) : null;
    const typeSel = fresh ? h("select", { "aria-label": "Type", onChange: (e) => {
      st.type = e.target.value;
      st.value = st.type === "multi" ? [] : defaultFor(st.type) ?? "";
      draw();
    } }, ...PROP_TYPES.map((t) => h("option", { value: t.id }, t.label))) : null;
    if (typeSel) typeSel.value = st.type;
    body.replaceChildren(...[
      modeBox,
      h("label", {}, "Property", pick),
      nameIn ? h("label", {}, "Name", nameIn) : null,
      typeSel ? h("label", {}, "Type", typeSel) : null,
      st.mode === "set" ? valueField(c, fresh) : null,
      st.mode === "rename" ? renameFields() : null,
      st.mode === "retype" ? h("label", {}, "New type", retypeSel()) : null,
      st.mode === "icon" ? iconField() : null,
      c.scope && isModify() ? h("p", { class: "hint" }, `${scopeLabel(c.scope)} property: the change is made once, on its definition, for every page of the repository.`) : null,
      st.mode === "set" ? h("div", { class: "mp-choice", role: "radiogroup", "aria-label": "Existing values" },
        ...[[false, "Only where empty"], [true, "Overwrite existing values"]].map(([v, text]) => h("label", { class: "mp-radio" },
          h("input", { type: "radio", name: "mp-over", checked: st.overwrite === v, onChange: () => {
            st.overwrite = v;
            preview();
          } }), h("span", {}, text)))) : st.mode === "remove" ? h("p", { class: "hint" }, "A Global property is only cleared on these pages; its definition stays.") : null,
      summary].filter(Boolean));
    preview();
  };
  /** Starts the rename / type / icon fields from the chosen property. */
  const startModify = () => {
    const k = known.find((x) => x.name === st.pick);
    st.newName = derivePropName(k?.name ?? "");
    st.label = k?.label ?? "";
    st.nameTouched = false;
    st.to = k?.type ?? "text";
    st.icon = k?.icon ?? null;
    st.iconColor = k?.iconColor ?? null;
  };
  const renameFields = () => {
    const problem = h("p", { class: "hint mp-problem", role: "status" }, st.newName ? propNameProblem(st.newName) ?? "" : "");
    const showProblem = () => {
      problem.textContent = st.newName ? propNameProblem(st.newName) ?? "" : "";
    };
    const nameIn = h("input", { type: "text", maxlength: NAME_MAX, "aria-label": "New name", spellcheck: false, autocapitalize: "none", value: st.newName, onInput: (e) => {
      st.newName = e.target.value;
      st.nameTouched = true;
      showProblem();
      preview();
    } });
    const labelIn = h("input", { type: "text", maxlength: LABEL_MAX, "aria-label": "Label", value: st.label, onInput: (e) => {
      st.label = e.target.value;
      if (!st.nameTouched && st.label.trim()) {
        st.newName = derivePropName(st.label);
        nameIn.value = st.newName;
      }
      showProblem();
      preview();
    } });
    return h("div", { class: "mp-rename" },
      h("label", {}, "New name (lower-case letters, digits and _)", nameIn), problem,
      h("label", {}, "Label (shown instead of the name; optional)", labelIn),
      h("p", { class: "hint" }, "Automatic callout rules and graph rules that use the old name follow the new one."));
  };
  const retypeSel = () => {
    const sel = h("select", { "aria-label": "New type", onChange: (e) => {
      st.to = e.target.value;
      preview();
    } }, ...PROP_TYPES.map((t) => h("option", { value: t.id }, t.label)));
    sel.value = st.to;
    return sel;
  };
  const iconField = () => {
    const shown = h("span", { class: "mp-icon-value" }, iconName(st.icon));
    const btn = h("button", { type: "button", class: "mp-icon-btn", onClick: () => pickEmoji(btn, (v, color) => {
      st.icon = v || null;
      st.iconColor = v ? color ?? null : null;
      shown.textContent = iconName(st.icon);
      preview();
    }, { removable: true, custom: true, color: st.iconColor, icon: st.icon }) }, "Choose Icon and Colour…");
    return h("div", { class: "mp-icon" }, h("div", {}, "Icon: ", shown), btn, h("p", { class: "hint" }, "Choosing no icon removes it."));
  };
  const valueField = (c, fresh) => {
    const set = (v) => {
      st.value = v;
      preview();
    };
    const label = (child) => h("label", {}, "Value", child);
    switch (c.type) {
      case "checkbox":
        return label(h("select", { onChange: (e) => set(e.target.value === "yes"), value: st.value === true ? "yes" : "no" }, h("option", { value: "yes" }, "Checked"), h("option", { value: "no" }, "Unchecked")));
      case "number":
        return label(h("input", { type: "number", step: "any", value: st.value ?? "", onInput: (e) => set(e.target.value) }));
      case "date":
        return label(h("input", { type: "date", value: st.value ?? "", onInput: (e) => set(e.target.value) }));
      case "url":
        return label(h("input", { type: "url", placeholder: "https://…", value: st.value ?? "", onInput: (e) => set(e.target.value) }));
      case "select":
        if (fresh || !c.options.length) return label(h("input", { type: "text", placeholder: "Option", value: st.value ?? "", onInput: (e) => set(e.target.value) }));
        {
          const sel = h("select", { onChange: (e) => set(e.target.value) }, h("option", { value: "" }, ""), ...c.options.map((o) => h("option", { value: o }, o)));
          sel.value = c.options.includes(st.value) ? st.value : "";
          return label(sel);
        }
      case "multi": {
        if (fresh || !c.options.length) return label(h("input", { type: "text", placeholder: "Options, comma-separated", value: Array.isArray(st.value) ? st.value.join(", ") : st.value ?? "", onInput: (e) => set(e.target.value) }));
        const chosen = new Set(Array.isArray(st.value) ? st.value : []);
        return h("fieldset", { class: "mp-multi" }, h("legend", {}, "Value"), ...c.options.map((o) => h("label", { class: "mp-radio" },
          h("input", { type: "checkbox", checked: chosen.has(o), onChange: (e) => {
            if (e.target.checked) chosen.add(o);
            else chosen.delete(o);
            set(c.options.filter((x) => chosen.has(x)));
          } }), h("span", {}, o))));
      }
      case "page": {
        const list = (env.pages?.() ?? []).filter((p) => (p.type === "doc" || p.type === "database") && !p.trashedAt && !p.archivedAt).slice(0, 300);
        const sel = h("select", { onChange: (e) => set(e.target.value || null) }, h("option", { value: "" }, ""), ...list.map((p) => h("option", { value: p.id }, p.title || "Untitled")));
        sel.value = st.value ?? "";
        return label(sel);
      }
      default:
        return label(h("input", { type: "text", maxlength: 5000, value: st.value ?? "", onInput: (e) => set(e.target.value) }));
    }
  };
  draw();
  openModal({
    title,
    content: h("div", { class: "mass-props" }, h("p", { class: "hint" }, `${targets.length} page${targets.length === 1 ? "" : "s"}. Locked pages are skipped.`), body),
    actions: [{ label: "Cancel" }, { label: "Apply", class: "primary mp-apply", run: async () => {
      const c = current();
      if (!c.name) throw new Error("Choose or name a property.");
      await env.persistence?.flush?.();
      if (isModify()) {
        if (typeof ws.massModifyProps !== "function") throw new Error(MISSING);
        const bad = st.mode === "rename" && st.newName ? propNameProblem(st.newName) : null;
        if (bad) throw new Error(`${bad}.`);
        const m = await ws.massModifyProps(targets.map((p) => p.id), spec());
        if (m.problem) throw new Error(`${m.problem}.`);
        await env.refresh();
        env.rerender();
        const what = st.mode === "rename" ? "Renamed" : st.mode === "retype" ? "Changed the type of" : "Changed the icon of";
        const n = m.changes + (m.repoChanged ? 1 : 0);
        const text = n
          ? `${what} "${c.name}" on ${m.changes} page${m.changes === 1 ? "" : "s"}${m.repoChanged ? " and its definition" : ""}. ${planSkipped(m)}`.trim()
          : `Nothing changed. ${planSkipped(m)}`.trim();
        await undoToast(env, text, m.before);
        return;
      }
      const r = await ws.massSetProps(targets.map((p) => p.id), spec());
      await env.refresh();
      env.rerender();
      toast(r.changes ? `${st.mode === "remove" ? "Removed" : "Set"} "${c.name}" on ${r.changes} page${r.changes === 1 ? "" : "s"}. ${planSkipped(r)}`.trim() : `Nothing changed. ${planSkipped(r)}`.trim());
    } }]
  });
}
function planSkipped(r) {
  const s = r.skipped;
  const parts = [s.locked ? `${s.locked} locked skipped` : "", s.has ? `${s.has} kept their value` : "", s.type ? `${s.type} with another type left alone` : "", s.clash ? `${s.clash} skipped: name already used` : ""].filter(Boolean);
  return parts.length ? `(${parts.join(", ")})` : "";
}
