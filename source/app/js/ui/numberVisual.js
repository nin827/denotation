// Rendering of Number cells: formatted text plus the optional icon row, ring and bar (config in numberFormat.js).
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { describeNumber, cleanVisual, cleanFormat, rangeOf, formatNumber } from "../numberFormat.js";

const stats = new Map(); // column id -> { min, max } of its current values (for ends set to column min / max)
/** Remember each number column's current min and max; call before painting rows. */
export function noteNumberStats(columns, rows) {
  for (const c of columns) {
    if (c.type !== "number" || !cleanVisual(c.config?.visual)) continue;
    let lo = Infinity, hi = -Infinity;
    for (const r of rows) {
      const v = r.values?.[c.id];
      if (typeof v === "number" && Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    }
    stats.set(c.id, lo <= hi ? { min: lo, max: hi } : { min: 0, max: 0 });
  }
}
const statsFor = (col, v) => {
  const s = stats.get(col.id) ?? { min: v, max: v };
  return typeof v === "number" ? { min: Math.min(s.min, v), max: Math.max(s.max, v) } : s;
};
/** True when the column changes how numbers look (format, visual) or checks a range. */
export const hasNumberLook = (col) => col?.type === "number" && !!(cleanFormat(col.config?.format) || cleanVisual(col.config?.visual) || Object.keys(rangeOf(col.config)).some((k) => rangeOf(col.config)[k] !== null));

const NS = "http://www.w3.org/2000/svg";
function ringSvg(t) {
  const r = 7, c = 2 * Math.PI * r;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("class", "nv-ring");
  svg.setAttribute("aria-hidden", "true");
  const mk = (cls, extra) => {
    const e = document.createElementNS(NS, "circle");
    e.setAttribute("cx", "9"); e.setAttribute("cy", "9"); e.setAttribute("r", String(r)); e.setAttribute("class", cls);
    for (const [k, v] of Object.entries(extra ?? {})) e.setAttribute(k, v);
    return e;
  };
  svg.append(mk("nv-ring-bg"), mk("nv-ring-fg", { "stroke-dasharray": `${(c * t).toFixed(2)} ${c.toFixed(2)}`, transform: "rotate(-90 9 9)" }));
  return svg;
}
/** The face of a number: text with its visuals. `value` null gives an empty span. The number text is always there. */
export function numberFace(col, value, { stats: given = null } = {}) {
  const d = describeNumber(value, col.config, given ?? statsFor(col, value));
  if (!d) return h("span", { class: "nv" });
  const vis = d.visual;
  const root = h("span", { class: `nv${vis?.color ? " nv-tint" : ""}${d.problem ? " nv-bad" : ""}`, role: "img", "aria-label": `${d.label}${d.problem ? `. ${d.problem}` : ""}` });
  if (d.hue !== null) root.style.setProperty("--nv-h", d.hue.toFixed(1));
  if (d.problem) root.title = d.problem;
  const kids = [];
  if (d.problem) kids.push(h("span", { class: "nv-flag", "aria-hidden": "true" }, ico("triangle-exclamation-point")));
  if (vis?.ring) kids.push(ringSvg(d.t));
  kids.push(h("span", { class: "nv-text", "aria-hidden": "true" }, d.text));
  if (vis?.icon && d.total > 0) {
    const row = h("span", { class: "nv-icons", "aria-hidden": "true" });
    for (let i = 0; i < d.total; i++) {
      const on = i < d.lit;
      const el = ico(vis.icon.name);
      el.classList.add(on ? "on" : "off");
      row.append(el);
    }
    kids.push(row);
  }
  if (vis?.bar) kids.push(h("span", { class: "nv-bar", "aria-hidden": "true" }, h("span", { class: "nv-bar-fg", style: `width:${(d.t * 100).toFixed(1)}%` })));
  root.append(...kids);
  return root;
}
/** Text only, as other places print it (cards, marquee, copy of what is shown). */
export const numberText = (col, v) => (typeof v === "number" ? formatNumber(v, col.config?.format) : "");
