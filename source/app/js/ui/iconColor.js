// The one icon colour control (a select: default, the 12 block colours, grey) used by the icon picker, the column editor and the
// option list. The stored value is `iconColor` next to the icon: a hue number, "grey" or absent (see ../iconColor.js).
import { h } from "./dom.js";
import { ICON_COLORS, cleanIconColor } from "../iconColor.js";

/** `onChange(color)` gets a hue number, "grey" or null (default colour). */
export function iconColorSelect({ value = null, onChange, label = "Icon colour", cls = "col-icon-color" }) {
  const cur = cleanIconColor(value);
  return h("select", { class: cls, "aria-label": label, title: `${label} (for icons, not emoji)`, onChange: (e) => {
    const v = e.target.value;
    onChange(v === "" ? null : v === "grey" ? "grey" : Number(v));
  } },
  h("option", { value: "" }, "Default colour"),
  ICON_COLORS.map(([hue, name]) => h("option", { value: String(hue), selected: cur === hue }, name)));
}
