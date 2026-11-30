import { ICONS } from "./lucide-data.js";
import { cleanIconFile, iconFileLabel } from "../iconFile.js";
import { customNameOf } from "../customIcons.js";
import { customIconUrl } from "../iconRegistry.js";
import { iconColorCss } from "../iconColor.js";

const PREFIX = "icon:";
export const iconCount = () => Object.keys(ICONS).length;
const isIcon = (v) => typeof v === "string" && v.startsWith(PREFIX) && Object.hasOwn(ICONS, v.slice(PREFIX.length));
export const iconValue = (name) => `${PREFIX}${name}`;
const protos = new Map(); // one parsed <span><svg>…</svg></span> per icon name, cloned on each use
/** A custom (repository) icon: a box whose shape is a CSS mask, so it takes the text / icon colour exactly like a Lucide icon. */
export function customNode(name) {
  const e = document.createElement("span");
  e.className = "icon-svg icon-custom";
  e.setAttribute("aria-hidden", "true");
  const url = customIconUrl(name);
  if (url) {
    const v = `url("${url}")`;
    e.style.setProperty("-webkit-mask-image", v);
    e.style.setProperty("mask-image", v);
  } else {
    // renamed or deleted: a magenta/black checkerboard (css/icons.css), announced instead of hidden
    e.classList.add("icon-missing");
    e.title = `Missing icon: ${name}`;
    e.setAttribute("role", "img");
    e.setAttribute("aria-label", `Missing icon: ${name}`);
    e.removeAttribute("aria-hidden");
  }
  return e;
}
export function svgFor(name) {
  if (typeof name === "string" && name.startsWith("custom/")) return customNode(name.slice(7));
  if (!Object.hasOwn(ICONS, name)) {
    const e = document.createElement("span");
    e.className = "icon-svg";
    return e;
  }
  let proto = protos.get(name);
  if (!proto) {
    proto = document.createElement("span");
    proto.className = "icon-svg";
    proto.setAttribute("aria-hidden", "true");
    proto.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name][0]}</svg>`;
    protos.set(name, proto);
  }
  return proto.cloneNode(true);
}
export const ico = svgFor;
// Emoji are shown as emoji (ticket 035: the picker has an Emoji tab), no longer swapped for similar Lucide icons.
const nameOf = (v) => isIcon(v) ? v.slice(PREFIX.length) : customNameOf(v) ? `custom/${customNameOf(v)}` : null;
export function iconNode(value, fallback = "") {
  const name = nameOf(value) ?? (value && typeof value === "string" && !isIcon(value) && !customNameOf(value) ? null : nameOf(fallback)); // an emoji value shows itself, not the fallback
  if (name) return svgFor(name);
  return document.createTextNode(value || "");
}
/** An icon with a colour (a hue, "grey" or none): the colour is set on the icon element itself, so it beats the place's own icon colour. Emoji keep theirs. */
export function colorIcon(value, color, fallback = "") {
  const n = iconNode(value, fallback);
  const css = iconColorCss(color);
  if (css && n.classList?.contains("icon-svg")) n.style.color = css;
  return n;
}
/** An uploaded picture as an icon: an <img> in an .icon-svg box, so it is sized like the vector icons around it. */
export function fileIconNode(f) {
  const c = cleanIconFile(f);
  if (!c) return null;
  const box = document.createElement("span");
  box.className = "icon-svg icon-img";
  const img = document.createElement("img");
  img.src = c.src;
  img.alt = "";
  img.decoding = "async";
  img.draggable = false;
  img.title = iconFileLabel(c);
  box.append(img);
  return box;
}
/** The icon of a page or row (record, or { icon, iconFile }): the uploaded picture when there is one, else icon / emoji / fallback. */
export const recIcon = (p, fallback = "") => fileIconNode(p?.iconFile) ?? colorIcon(p?.icon, p?.iconColor, fallback);
export const pageIcon = (p) => fileIconNode(p?.iconFile) ?? colorIcon(p?.icon, p?.iconColor, p?.type === "database" ? p.sourceId ? "icon:link-2" : "icon:database" : p?.type === "repo" ? "icon:library" : "icon:file-text");
let index = null;
export function searchIcons(query) {
  index ?? (index = Object.entries(ICONS).map(([name, [, tags]]) => ({ name, hay: `${name.replace(/-/g, " ")} ${tags}` })));
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return index.map((i) => i.name);
  const out = [];
  for (const { name, hay } of index) {
    if (!words.every((w) => hay.includes(w))) continue;
    out.push([name.startsWith(words[0]) ? 0 : name.includes(words[0]) ? 1 : 2, name]);
  }
  return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
