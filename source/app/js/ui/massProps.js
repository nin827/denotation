// "Set property…" for a folder or a group: set or remove one property on many pages at once (logic: ../massProps.js).
import { h, debounce } from "./dom.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { PROP_TYPES, hasOptions, defaultFor, NAME_MAX } from "../pageProps.js";
import { propChoices } from "../massProps.js";

const NEW = "\u0000new";
const typeLabel = (t) => PROP_TYPES.find((x) => x.id === t)?.label ?? t;

/** The summary text for a plan result ({ total, changes, skipped }). */
export function planText(r) {
  const s = r.skipped;
  const skip = [
    s.locked ? `${s.locked} locked` : "",
    s.has ? `${s.has} already ${s.has === 1 ? "has" : "have"} a value` : "",
    s.type ? `${s.type} with another type` : "",
    s.notShared ? `${s.notShared} not sharing it` : "",
    s.full ? `${s.full} full` : ""
  ].filter(Boolean);
  return `${r.total} page${r.total === 1 ? "" : "s"}, ${r.changes} will change${skip.length ? ` (skipped: ${skip.join(", ")})` : ""}.`;
}

/**
 * Opens the dialog. `pages` = the target pages (plain pages and databases), `title` = the dialog title,
 * `repo` = their repository page (for repo-wide properties and page links).
 */
export function openMassProps(env, { pages, title = "Set property", repo = null }) {
  const { ws } = env;
  const targets = pages.filter((p) => p.type === "doc" || p.type === "database");
  const known = propChoices(targets, repo);
  const st = { mode: "set", overwrite: false, pick: known[0]?.name ?? NEW, name: "", type: "text", value: "", options: [] };
  const current = () => {
    if (st.pick !== NEW) {
      const k = known.find((x) => x.name === st.pick);
      return { name: k?.name ?? st.pick, type: k?.type ?? "text", options: k?.options ?? [] };
    }
    return { name: st.name.trim(), type: st.type, options: [] };
  };
  const spec = () => {
    const c = current();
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
    const r = await ws.massSetProps(targets.map((p) => p.id), spec(), { dryRun: true });
    if (mine === token) summary.textContent = planText(r);
  }, 120);
  const body = h("div", { class: "mp-body" });
  const draw = () => {
    const c = current();
    const modeBox = h("div", { class: "mp-choice", role: "radiogroup", "aria-label": "Action" },
      ...[["set", "Set a value"], ["remove", "Remove the property"]].map(([v, text]) => h("label", { class: "mp-radio" },
        h("input", { type: "radio", name: "mp-mode", checked: st.mode === v, onChange: () => {
          st.mode = v;
          draw();
        } }), h("span", {}, text))));
    const pick = h("select", { "aria-label": "Property", onChange: (e) => {
      st.pick = e.target.value;
      st.value = "";
      draw();
    } }, ...known.map((k) => h("option", { value: k.name }, `${k.name} (${typeLabel(k.type)})`)), st.mode === "set" ? h("option", { value: NEW }, "New property…") : null);
    pick.value = st.mode === "remove" && st.pick === NEW ? (known[0]?.name ?? NEW) : st.pick;
    if (st.mode === "remove" && st.pick === NEW && known[0]) st.pick = known[0].name;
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
      st.mode === "set" ? h("div", { class: "mp-choice", role: "radiogroup", "aria-label": "Existing values" },
        ...[[false, "Only where empty"], [true, "Overwrite existing values"]].map(([v, text]) => h("label", { class: "mp-radio" },
          h("input", { type: "radio", name: "mp-over", checked: st.overwrite === v, onChange: () => {
            st.overwrite = v;
            preview();
          } }), h("span", {}, text)))) : h("p", { class: "hint" }, "A repository-wide property is only cleared on these pages; its definition stays."),
      summary].filter(Boolean));
    preview();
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
      const r = await ws.massSetProps(targets.map((p) => p.id), spec());
      await env.refresh();
      env.rerender();
      toast(r.changes ? `${st.mode === "remove" ? "Removed" : "Set"} "${c.name}" on ${r.changes} page${r.changes === 1 ? "" : "s"}. ${planSkipped(r)}`.trim() : `Nothing changed. ${planSkipped(r)}`.trim());
    } }]
  });
}
function planSkipped(r) {
  const s = r.skipped;
  const parts = [s.locked ? `${s.locked} locked skipped` : "", s.has ? `${s.has} kept their value` : "", s.type ? `${s.type} with another type left alone` : ""].filter(Boolean);
  return parts.length ? `(${parts.join(", ")})` : "";
}
