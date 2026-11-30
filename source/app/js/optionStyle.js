// Colour and icon for the options of a Select column, and the "formatted or plain" switch (config.render) that Select and
// Structured (Terms) columns share. config.styles = { "<option text>": { color, icon } } where color is one of the 12 block hues
// (0, 30 ... 330) or "grey", and icon is an "icon:<name>" or an emoji. Pure: no DOM.
import { normBg } from "./blocks/model.js";
import { cleanIcon } from "./terms.js";

const RENDER_MODES = ["formatted", "plain"];
/** Is the column shown formatted (coloured, with icons)? Default yes; "plain" turns it off. */
export const isFormatted = (cfg) => cfg?.render !== "plain";
/** A clean { color, icon } for one option (null when neither is set). */
function cleanOptionStyle(s) {
  if (!s || typeof s !== "object") return null;
  const color = normBg(s.color);
  const icon = cleanIcon(s.icon);
  const iconColor = normBg(s.iconColor);
  const out = {};
  if (color !== null) out.color = color;
  if (icon) {
    out.icon = icon;
    if (iconColor !== null) out.iconColor = iconColor;
  }
  return Object.keys(out).length ? out : null;
}
/** The styles object reduced to the given options, every entry cleaned. */
export function cleanStyles(styles, options) {
  const out = {};
  const known = new Set(Array.isArray(options) ? options : []);
  if (styles && typeof styles === "object" && !Array.isArray(styles)) {
    for (const [k, v] of Object.entries(styles)) {
      if (!known.has(k) || !Object.hasOwn(styles, k)) continue;
      const s = cleanOptionStyle(v);
      if (s) out[k] = s;
    }
  }
  return out;
}
/** The style of one option value when the column shows formatted, else null (custom values have none). */
export function styleOf(cfg, value) {
  if (!isFormatted(cfg) || typeof value !== "string" || !cfg?.styles || !Object.hasOwn(cfg.styles, value)) return null;
  return cleanOptionStyle(cfg.styles[value]);
}
/** A problem with the Select-specific config (styles, render), or null. */
export function optionStyleProblem(cfg) {
  if (cfg?.render != null && !RENDER_MODES.includes(cfg.render)) return "Render must be formatted or plain";
  if (cfg?.styles != null) {
    if (typeof cfg.styles !== "object" || Array.isArray(cfg.styles)) return "Option styles must be an object";
    for (const [k, v] of Object.entries(cfg.styles)) {
      if (v == null) continue;
      if (typeof v !== "object" || Array.isArray(v)) return `The style of "${k}" is not valid`;
      if (v.color != null && normBg(v.color) === null) return `The colour of "${k}" is not one of the block colours`;
      if (v.icon != null && cleanIcon(v.icon) !== v.icon) return `The icon of "${k}" is not valid`;
      if (v.iconColor != null && normBg(v.iconColor) === null) return `The icon colour of "${k}" is not one of the block colours`;
    }
  }
  return null;
}
/** CSS custom property setting for a style's colour (use as a style attribute), or "" for none. */
export const hueAttr = (s) => (s?.color === "grey" ? "--grey:1" : s && typeof s.color === "number" ? `--h:${s.color}` : "");
