// Icon colours (pure): one stored shape everywhere, `iconColor` next to the icon: a block hue (0, 30 ... 330), "grey", or absent
// (the default colour of the place the icon is shown). It applies to Lucide and custom icons only; emoji and uploaded pictures keep their own colours.
import { HUES, normBg } from "./blocks/model.js";

/** The stored value cleaned: a hue number, "grey", or null. */
export const cleanIconColor = (c) => normBg(c);
/** CSS `color` for an icon colour (grey = the text colour: black or white with the theme), or null for none. */
export const iconColorCss = (c) => {
  const v = normBg(c);
  return v === "grey" ? "var(--text)" : Number.isInteger(v) ? `oklch(var(--blk-fg) ${v})` : null;
};
export const ICON_COLORS = [...HUES, ["grey", "Grey (black or white)"]];
