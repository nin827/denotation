// The Number column settings section: range, display format, visuals, with a live preview.
import { h } from "./dom.js";
import { HUES } from "../blocks/model.js";
import { ico, iconNode } from "../icons/index.js";
import { pickEmoji } from "./emoji.js";
import { numberFace } from "./numberVisual.js";
import { cleanEnd, THOUSANDS, THOUSANDS_LABEL, AFFIX_MAX, DECIMALS_MAX, ICON_COUNT_MAX, BASES, cleanNumberConfig, cleanVisual, DEFAULT_COLOR, rangeOf } from "../numberFormat.js";

const num = (s) => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
const hueSelect = (label, value, onChange) => h("label", {}, label, h("select", { "aria-label": label, onChange: (e) => onChange(Number(e.target.value)) },
  HUES.map(([hue, name]) => h("option", { value: String(hue), selected: value === hue }, name))));

/**
 * `draft` is the column draft ({ type: "number", config }); edits go to draft.config (cleaned on every change).
 * `onChange()` is called after each edit. Returns the section element.
 */
export function numberSettings(draft, { onChange = () => {} } = {}) {
  draft.config = cleanNumberConfig(draft.config);
  const cfg = () => draft.config;
  const box = h("div", { class: "ns" });
  const sample = h("div", { class: "ns-preview", "aria-live": "polite" });
  const update = (patch, path) => {
    const next = { ...cfg() };
    if (path) {
      const cur = { ...(next[path] ?? {}) };
      for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined || v === "") delete cur[k]; else cur[k] = v; }
      if (Object.keys(cur).length) next[path] = cur; else delete next[path];
    } else for (const [k, v] of Object.entries(patch)) { if (v === null) delete next[k]; else next[k] = v; }
    draft.config = cleanNumberConfig(next);
    onChange();
    preview();
  };
  const vis = () => cfg().visual ?? {};
  const setVisual = (patch, redraw = false) => {
    const next = { ...vis() };
    for (const [k, v] of Object.entries(patch)) { if (v === null) delete next[k]; else next[k] = v; }
    // cleanVisual drops everything while no look is chosen; keep the in-progress parts in the draft until one is
    const cleaned = cleanVisual(next);
    const c = { ...cfg() };
    if (cleaned) c.visual = cleaned; else delete c.visual;
    draft.config = cleanNumberConfig(c);
    onChange();
    if (redraw) draw(); else preview();
  };
  const preview = () => {
    const { min, max } = rangeOf(cfg());
    const vm = cfg().visual ?? {};
    const fx = (e) => (cleanEnd(e)?.kind === "fixed" ? cleanEnd(e).value : null);
    const lo = fx(vm.vmin) ?? min ?? 0;
    const hi = fx(vm.vmax) ?? max ?? (lo + 100);
    const span = hi > lo ? hi - lo : 100;
    const vals = [lo - span * 0.1, lo, lo + span * 0.25, lo + span * 0.6, hi, hi + span * 0.1].map((v) => Math.round(v * 100) / 100);
    const col = { ...draft, config: cfg() };
    // the sample row stands in for the column: its own smallest and largest values are the column min and max
    const stats = { min: Math.min(...vals), max: Math.max(...vals) };
    sample.replaceChildren(h("span", { class: "hint" }, "Preview"), ...vals.map((v) => h("div", { class: "ns-sample" }, numberFace(col, v, { stats }))));
  };
  /** One end of the visual range: what it follows, plus a number when fixed. */
  const endField = (label, which, spec) => {
    const e = cleanEnd(spec) ?? { kind: "range" };
    const key = which === "min" ? "vmin" : "vmax";
    const kinds = [["range", `Range ${which === "min" ? "minimum" : "maximum"}`], ["colMin", "Column minimum"], ["colMax", "Column maximum"], ["fixed", "Fixed number"]];
    return h("div", { class: "ns-end" },
      h("label", {}, label, h("select", { "aria-label": label, onChange: (ev) => {
        const k = ev.target.value;
        setVisual({ [key]: k === "fixed" ? { kind: "fixed", value: which === "min" ? 0 : 100 } : { kind: k } }, true);
      } }, kinds.map(([k, l]) => h("option", { value: k, selected: e.kind === k }, l)))),
      e.kind === "fixed" ? h("label", {}, `${label} value`, h("input", { type: "number", step: "any", inputmode: "decimal", "aria-label": `${label} value`, value: String(e.value), onChange: (ev) => {
        const n = num(ev.target.value);
        if (n !== null) setVisual({ [key]: { kind: "fixed", value: n } });
      } })) : null);
  };
  function draw() {
    const f = cfg().format ?? {};
    const v = vis();
    const c = v.color;
    const field = (label, value, on, attrs = {}) => h("label", {}, label, h("input", { type: "number", step: "any", inputmode: "decimal", "aria-label": label, value: value ?? "", onChange: (e) => on(num(e.target.value)), ...attrs }));
    const check = (label, on, set) => h("label", { class: "ns-check" }, h("input", { type: "checkbox", checked: on, onChange: (e) => set(e.target.checked) }), label);
    const iconBtn = h("button", { type: "button", class: "os-icon", title: "Choose an icon", "aria-label": "Choose the icon", onClick: () => pickEmoji(iconBtn, (val) => {
      if (typeof val === "string" && val.startsWith("icon:")) setVisual({ icon: { ...(v.icon ?? {}), name: val.slice(5) } }, true);
      else if (!val) setVisual({ icon: null }, true);
    }) }, v.icon ? iconNode(`icon:${v.icon.name}`) : ico("shapes"));
    box.replaceChildren(
      h("h5", { class: "st-h" }, "Range"),
      h("div", { class: "ns-row" },
        field("Minimum", cfg().min, (n) => update({ min: n })),
        field("Maximum", cfg().max, (n) => update({ max: n }))),
      h("label", { class: "ns-mode" }, "Out-of-range values", h("select", { "aria-label": "Out-of-range values", onChange: (e) => update({ rangeMode: e.target.value === "block" ? "block" : null }) },
        [["flag", "Save and flag them"], ["block", "Refuse them"]].map(([k, l]) => h("option", { value: k, selected: (cfg().rangeMode ?? "flag") === k }, l)))),
      h("p", { class: "hint" }, "Existing values are never changed when the range changes; any that no longer fit are flagged."),
      h("h5", { class: "st-h" }, "Display format"),
      h("div", { class: "ns-row" },
        h("label", {}, "Decimals", h("select", { "aria-label": "Decimals", onChange: (e) => update({ decimals: e.target.value === "auto" ? null : Number(e.target.value) }, "format") },
          h("option", { value: "auto", selected: f.decimals === undefined }, "Auto"),
          Array.from({ length: DECIMALS_MAX + 1 }, (_, i) => h("option", { value: String(i), selected: f.decimals === i }, String(i))))),
        h("label", {}, "Thousands", h("select", { "aria-label": "Thousands separator", onChange: (e) => update({ thousands: e.target.value === "none" ? null : e.target.value }, "format") },
          THOUSANDS.map((t) => h("option", { value: t, selected: (f.thousands ?? "none") === t }, THOUSANDS_LABEL[t])))),
        h("label", {}, "Prefix", h("input", { type: "text", maxlength: AFFIX_MAX, "aria-label": "Prefix", placeholder: "$", value: f.prefix ?? "", onInput: (e) => update({ prefix: e.target.value }, "format") })),
        h("label", {}, "Suffix", h("input", { type: "text", maxlength: AFFIX_MAX, "aria-label": "Suffix", placeholder: "%", value: f.suffix ?? "", onInput: (e) => update({ suffix: e.target.value }, "format") }))),
      h("p", { class: "hint" }, "Only how it looks. The stored value stays a plain number, and editing shows it."),
      h("h5", { class: "st-h" }, "Visuals"),
      h("div", { class: "ns-row" },
        check("Ring", !!v.ring, (on) => setVisual({ ring: on ? true : null })),
        check("Bar", !!v.bar, (on) => setVisual({ bar: on ? true : null })),
        check("Icons", !!v.icon, (on) => setVisual({ icon: on ? { name: "star", mode: "repeat", count: 5 } : null }, true)),
        check("Colour", !!c, (on) => setVisual({ color: on ? { ...DEFAULT_COLOR } : null }, true))),
      v.icon ? h("div", { class: "ns-row" },
        h("label", {}, "Icon", iconBtn),
        h("label", {}, "Mode", h("select", { "aria-label": "Icon mode", onChange: (e) => setVisual({ icon: { ...v.icon, mode: e.target.value } }) },
          [["repeat", "Repeat (as many as the value)"], ["fill", "Fill (always all, rest faded)"]].map(([k, l]) => h("option", { value: k, selected: v.icon.mode === k }, l)))),
        field("Count", v.icon.count, (n) => setVisual({ icon: { ...v.icon, count: n ?? 5 } }), { min: 1, max: ICON_COUNT_MAX, step: 1 })) : null,
      c ? h("div", { class: "ns-row" },
        h("label", {}, "Steps", h("select", { "aria-label": "Colour steps", onChange: (e) => setVisual({ color: { ...c, steps: Number(e.target.value), mid: c.mid ?? 60 } }, true) },
          [2, 3].map((n) => h("option", { value: String(n), selected: c.steps === n }, `${n} steps`)))),
        hueSelect("Low", c.low, (x) => setVisual({ color: { ...c, low: x } })),
        c.steps === 3 ? hueSelect("Middle", c.mid, (x) => setVisual({ color: { ...c, mid: x } })) : null,
        hueSelect("High", c.high, (x) => setVisual({ color: { ...c, high: x } }))) : null,
      cleanVisual(v) ? h("div", { class: "ns-row" },
        h("label", {}, "Scale", h("select", { "aria-label": "Scale", onChange: (e) => setVisual({ scale: e.target.value === "log" ? "log" : null, base: null }, true) },
          [["linear", "Linear"], ["log", "Logarithmic"]].map(([k, l]) => h("option", { value: k, selected: (v.scale ?? "linear") === k }, l)))),
        v.scale === "log" ? h("label", {}, "Base", h("select", { "aria-label": "Log base", onChange: (e) => setVisual({ base: e.target.value === "custom" ? 5 : Number(e.target.value) }, true) },
          BASES.map(([l, b]) => h("option", { value: String(b), selected: v.base === b || (b === 10 && v.base === undefined) }, l)),
          h("option", { value: "custom", selected: v.base !== undefined && !BASES.some(([, b]) => b === v.base) }, "Custom"))) : null,
        v.scale === "log" && v.base !== undefined && !BASES.some(([, b]) => b === v.base) ? field("Custom base", v.base, (n) => setVisual({ base: n }), { min: 1.01, step: "any" }) : null,
        endField("Empty at", "min", v.vmin ?? (cfg().min !== undefined ? { kind: "range" } : { kind: "colMin" })),
        endField("Full at", "max", v.vmax ?? (cfg().max !== undefined ? { kind: "range" } : { kind: "colMax" }))) : null,
      cleanVisual(v) ? h("p", { class: "hint" }, "Log scale bends the position so small values stand out; a bigger base bends more, and negative or zero ends work. Below the empty end is 0%, above the full end is 100%.") : null,
      sample);
    preview();
  }
  draw();
  return h("section", { class: "ns-section", "aria-label": "Number settings" }, box);
}
