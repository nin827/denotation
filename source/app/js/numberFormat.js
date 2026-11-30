// Number columns: range, display format and visuals. Pure (no DOM), so Node tests can import it.
//
// config (all optional): { min, max, format: { decimals, prefix, suffix, thousands },
//   visual: { color: { steps, low, mid, high }, icon: { name, mode, count }, ring, bar, scale, base, vmin, vmax } }
// Stored values stay plain numbers; format and visual only change how a cell looks.
//
// Position rule (scalePosition): x = (v - lo) / (hi - lo) clamped to 0..1 (a flat range gives 0 below / 1 at or above).
//   linear: t = x
//   log:    t = log_base(1 + (base - 1) * x). It maps 0 -> 0 and 1 -> 1, is defined for zero and negative values and
//           ranges that start at or below 0 (no offset needed), and a larger base bends the curve harder.
// vmin / vmax are each { kind: "fixed", value } | { kind: "colMin" } | { kind: "colMax" } | { kind: "range" }, set independently
//   (a plain number means fixed). Defaults: range when min / max is set, else colMin / colMax. colMin / colMax come from
//   the column's current values, so the visual rescales as data changes. Below vmin is 0%, above vmax is 100% (clamped).
//   Log scale needs no positive ends: it bends the linear position x, so negative and zero ends (and values) just work.
// rangeMode: "flag" (default) saves out-of-range values and shows them flagged; "block" refuses new out-of-range input.
//   In both modes existing values are never changed; they show flagged when they do not fit.

export const THOUSANDS = ["none", ",", ".", " ", "'"];
export const THOUSANDS_LABEL = { none: "None", ",": "1,234", ".": "1.234", " ": "1 234", "'": "1'234" };
export const AFFIX_MAX = 8;
export const DECIMALS_MAX = 10;
export const ICON_COUNT_MAX = 10;
export const BASES = [["2", 2], ["e", Math.E], ["10", 10]];
const BASE_MAX = 1e6;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export const END_KINDS = ["fixed", "colMin", "colMax", "range"];
export const RANGE_MODES = ["flag", "block"];
/** A clean end spec ({ kind, value? }) or null. A plain finite number means fixed. */
export function cleanEnd(e) {
  if (isNum(e)) return { kind: "fixed", value: e };
  if (!isObj(e) || !END_KINDS.includes(e.kind)) return null;
  if (e.kind === "fixed") return isNum(e.value) ? { kind: "fixed", value: e.value } : null;
  return { kind: e.kind };
}
const isHue = (v) => Number.isInteger(v) && v >= 0 && v < 360;
const hueOf = (v) => (typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v);

/** The text of an affix: a string cut to AFFIX_MAX characters, control characters removed. */
const affix = (v) => (typeof v === "string" ? [...v.replace(/[\u0000-\u001f\u007f]/g, "")].slice(0, AFFIX_MAX).join("") : "");

// ---------- format ----------

export const DEFAULT_FORMAT = Object.freeze({ decimals: "auto", prefix: "", suffix: "", thousands: "none" });

/** A clean format object, or null when it changes nothing. */
export function cleanFormat(f) {
  if (!isObj(f)) return null;
  const out = {};
  const d = f.decimals;
  if (Number.isInteger(d) && d >= 0 && d <= DECIMALS_MAX) out.decimals = d;
  const prefix = affix(f.prefix);
  const suffix = affix(f.suffix);
  if (prefix) out.prefix = prefix;
  if (suffix) out.suffix = suffix;
  if (THOUSANDS.includes(f.thousands) && f.thousands !== "none") out.thousands = f.thousands;
  return Object.keys(out).length ? out : null;
}

const trimZeros = (s) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
/** Plain decimal text of a non-negative finite number (no exponent unless it is huge or tiny). */
function plain(abs, decimals) {
  if (decimals !== "auto") return abs < 1e21 ? abs.toFixed(decimals) : String(abs);
  const s = String(Number(abs.toPrecision(15)));
  if (!/e/i.test(s)) return s;
  return abs < 1e21 && abs >= 1e-10 ? trimZeros(abs.toFixed(10)) : s;
}

/** The number as shown: format applied. Non-numbers give "". */
export function formatNumber(v, format) {
  if (!isNum(v)) return "";
  const f = cleanFormat(format) ?? {};
  const decimals = f.decimals ?? "auto";
  let s = plain(Math.abs(v), decimals);
  const neg = v < 0 && Number(s.replace(/[^0-9.e+-]/gi, "")) !== 0;
  if (!/e/i.test(s)) {
    let [int, frac] = s.split(".");
    const sep = f.thousands ?? "none";
    if (sep !== "none") int = int.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    s = frac === undefined ? int : `${int}${sep === "." ? "," : "."}${frac}`;
  }
  return `${neg ? "-" : ""}${f.prefix ?? ""}${s}${f.suffix ?? ""}`;
}

// ---------- range ----------

/** The valid range of a config as { min, max } with null for open ends. */
export function rangeOf(cfg) {
  return { min: isNum(cfg?.min) ? cfg.min : null, max: isNum(cfg?.max) ? cfg.max : null };
}
export function rangeText(cfg) {
  const { min, max } = rangeOf(cfg);
  if (min !== null && max !== null) return `Must be between ${min} and ${max}`;
  if (min !== null) return `Must be at least ${min}`;
  if (max !== null) return `Must be at most ${max}`;
  return "";
}
/** Why a value is outside the config's range (or ""). */
export function rangeProblem(v, cfg) {
  if (!isNum(v)) return "";
  const { min, max } = rangeOf(cfg);
  return (min !== null && v < min) || (max !== null && v > max) ? rangeText(cfg) : "";
}
export function clampRange(v, cfg) {
  if (!isNum(v)) return v;
  const { min, max } = rangeOf(cfg);
  if (min !== null && v < min) return min;
  if (max !== null && v > max) return max;
  return v;
}

// ---------- position and colour ----------

export const cleanBase = (b) => (isNum(b) && b > 1 && b <= BASE_MAX ? b : 10);

/** Where v sits between lo and hi, 0..1 (see the rule at the top). Never NaN. */
export function scalePosition(v, { min, max, scale = "linear", base = 10 } = {}) {
  if (!isNum(v)) return 0;
  const lo = isNum(min) ? min : 0;
  const hi = isNum(max) ? max : lo;
  let x;
  if (hi <= lo) x = v >= lo ? 1 : 0;
  else x = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  if (scale !== "log") return x;
  const b = cleanBase(base);
  const t = Math.log(1 + (b - 1) * x) / Math.log(b);
  return Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
}

/** Hue along the shortest arc from a to b (0..1 = a..b), as 0..359.99. */
const lerpHue = (a, b, u) => {
  let d = (((b - a) % 360) + 540) % 360 - 180;
  return (((a + d * u) % 360) + 360) % 360;
};
/** The hue at position t for a clean colour config: 2 steps low->high, 3 steps low->mid->high. Chroma and lightness come from the theme. */
export function stepColor(t, color) {
  if (!isObj(color) || !isHue(color.low) || !isHue(color.high)) return null;
  const u = isNum(t) ? Math.min(1, Math.max(0, t)) : 0;
  if (color.steps === 3 && isHue(color.mid)) {
    return u < 0.5 ? lerpHue(color.low, color.mid, u * 2) : lerpHue(color.mid, color.high, (u - 0.5) * 2);
  }
  return lerpHue(color.low, color.high, u);
}

// ---------- visual ----------

export const DEFAULT_COLOR = Object.freeze({ steps: 2, low: 30, high: 150 });
const ICON_NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;

export function cleanVisual(v) {
  if (!isObj(v)) return null;
  const out = {};
  const c = v.color;
  if (isObj(c)) {
    const low = hueOf(c.low), high = hueOf(c.high), mid = hueOf(c.mid);
    if (isHue(low) && isHue(high)) {
      out.color = c.steps === 3 && isHue(mid) ? { steps: 3, low, mid, high } : { steps: 2, low, high };
    }
  }
  const i = v.icon;
  if (isObj(i) && typeof i.name === "string" && ICON_NAME.test(i.name)) {
    const count = Number.isInteger(i.count) && i.count >= 1 && i.count <= ICON_COUNT_MAX ? i.count : 5;
    out.icon = { name: i.name, mode: i.mode === "fill" ? "fill" : "repeat", count };
  }
  if (v.ring === true) out.ring = true;
  if (v.bar === true) out.bar = true;
  const shown = out.color || out.icon || out.ring || out.bar;
  if (!shown) return null;
  if (v.scale === "log") {
    out.scale = "log";
    if (isNum(v.base) && v.base > 1 && v.base <= BASE_MAX) out.base = v.base;
  }
  const vmin = cleanEnd(v.vmin), vmax = cleanEnd(v.vmax);
  if (vmin) out.vmin = vmin;
  if (vmax) out.vmax = vmax;
  if (vmin?.kind === "fixed" && vmax?.kind === "fixed" && vmin.value >= vmax.value) {
    delete out.vmin;
    delete out.vmax;
  }
  return out;
}

/**
 * A number column's config cleaned: bad parts removed, empty parts removed, other keys kept. Idempotent.
 * Existing values are never touched here, only settings.
 */
export function cleanNumberConfig(cfg) {
  const src = isObj(cfg) ? cfg : {};
  const { min: _a, max: _b, format: _f, visual: _v, rangeMode: _m, ...rest } = src;
  const out = { ...rest };
  let min = isNum(src.min) ? src.min : null;
  let max = isNum(src.max) ? src.max : null;
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  if (min !== null) out.min = min;
  if (max !== null) out.max = max;
  if (src.rangeMode === "block") out.rangeMode = "block";
  const format = cleanFormat(src.format);
  if (format) out.format = format;
  const visual = cleanVisual(src.visual);
  if (visual) out.visual = visual;
  return out;
}

/** Why a number column's settings are invalid, or null. Strict, for validateColumn (cleanNumberConfig is the lenient repair). */
export function validateNumberConfig(cfg) {
  if (cfg == null) return null;
  if (!isObj(cfg)) return "Number settings must be an object";
  if (cfg.min != null && !isNum(cfg.min)) return "Minimum must be a number";
  if (cfg.max != null && !isNum(cfg.max)) return "Maximum must be a number";
  if (isNum(cfg.min) && isNum(cfg.max) && cfg.min > cfg.max) return "Minimum cannot be above the maximum";
  if (cfg.rangeMode != null && !RANGE_MODES.includes(cfg.rangeMode)) return "Range mode must be flag or block";
  const f = cfg.format;
  if (f != null) {
    if (!isObj(f)) return "Format must be an object";
    if (f.decimals != null && f.decimals !== "auto" && !(Number.isInteger(f.decimals) && f.decimals >= 0 && f.decimals <= DECIMALS_MAX)) return `Decimals must be auto or 0 to ${DECIMALS_MAX}`;
    for (const k of ["prefix", "suffix"]) {
      if (f[k] != null && !(typeof f[k] === "string" && [...f[k]].length <= AFFIX_MAX)) return `The ${k} can be at most ${AFFIX_MAX} characters`;
    }
    if (f.thousands != null && !THOUSANDS.includes(f.thousands)) return "Thousands separator must be none, comma, dot, space or apostrophe";
  }
  const v = cfg.visual;
  if (v != null) {
    if (!isObj(v)) return "Visual must be an object";
    if (v.color != null) {
      const c = v.color;
      if (!isObj(c) || ![2, 3].includes(c.steps) || !isHue(c.low) || !isHue(c.high) || (c.steps === 3 && !isHue(c.mid))) return "Colour needs 2 or 3 steps with hues from 0 to 359";
    }
    if (v.icon != null) {
      const i = v.icon;
      if (!isObj(i) || typeof i.name !== "string" || !ICON_NAME.test(i.name)) return "Choose an icon";
      if (!["repeat", "fill"].includes(i.mode ?? "repeat")) return "Icon mode must be repeat or fill";
      if (i.count != null && !(Number.isInteger(i.count) && i.count >= 1 && i.count <= ICON_COUNT_MAX)) return `Icon count must be 1 to ${ICON_COUNT_MAX}`;
    }
    if (v.scale != null && !["linear", "log"].includes(v.scale)) return "Scale must be linear or log";
    if (v.base != null && !(isNum(v.base) && v.base > 1 && v.base <= BASE_MAX)) return "The log base must be above 1";
    for (const k of ["vmin", "vmax"]) if (v[k] != null && !cleanEnd(v[k])) return "Scale limits must be a number, the column minimum or maximum, or the range";
    const a = cleanEnd(v.vmin), b = cleanEnd(v.vmax);
    if (a?.kind === "fixed" && b?.kind === "fixed" && a.value >= b.value) return "Scale minimum must be below the maximum";
  }
  return null;
}

const statsOf = (st) => (isNum(st) ? { min: 0, max: st } : { min: isNum(st?.min) ? st.min : 0, max: isNum(st?.max) ? st.max : 0 });
/** One end of the visual range as a number. `stats` = { min, max } of the column's current values (a bare number means max). */
export function resolveEnd(spec, which, cfg, stats) {
  const st = statsOf(stats);
  const r = rangeOf(cfg);
  const col = which === "min" ? st.min : st.max;
  const own = which === "min" ? r.min : r.max;
  const e = cleanEnd(spec) ?? { kind: "range" };
  if (e.kind === "fixed") return e.value;
  if (e.kind === "colMin") return st.min;
  if (e.kind === "colMax") return st.max;
  return own ?? col;
}
/** The [lo, hi] a visual spans (hi is never below lo). */
export function visualRange(cfg, stats = null) {
  const v = cleanVisual(cfg?.visual) ?? {};
  const lo = resolveEnd(v.vmin, "min", cfg, stats);
  let hi = resolveEnd(v.vmax, "max", cfg, stats);
  if (!(hi > lo)) hi = lo;
  return { lo, hi };
}

/** Everything a renderer needs for one value: text, label, position, hue, icon counts. Null when there is no number. */
export function describeNumber(v, cfg, stats = null) {
  if (!isNum(v)) return null;
  const text = formatNumber(v, cfg?.format);
  const vis = cleanVisual(cfg?.visual);
  const problem = rangeProblem(v, cfg);
  const { lo, hi } = visualRange(cfg, stats);
  const out = { text, problem, visual: vis, t: 0, hue: null, label: text };
  if (vis) {
    out.t = scalePosition(v, { min: lo, max: hi, scale: vis.scale, base: vis.base });
    out.hue = vis.color ? stepColor(out.t, vis.color) : null;
    if (vis.icon) {
      out.lit = Math.round(out.t * vis.icon.count);
      out.total = vis.icon.mode === "fill" ? vis.icon.count : out.lit;
    }
    out.label = `${text} of ${formatNumber(hi, cfg?.format)}`;
  }
  return out;
}
