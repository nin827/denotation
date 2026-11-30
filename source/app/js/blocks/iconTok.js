// Inline icon token and icon block values (pure: no imports, Node tests load it).
//   {{icon:<icon>}} or {{icon:<icon>|<color>}}
//   <icon>  a Lucide name ("rocket"), a repository custom icon ("custom/<name>") or one short emoji / character.
//   <color> a block hue (0, 30 ... 330) or "grey"; absent = the colour of the text around it.
// The picker value form ("icon:rocket", "icon:custom/logo", an emoji) is what pages and blocks store elsewhere; these helpers
// convert between that and the shorter token argument.
const LUCIDE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CUSTOM_RE = /^custom\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ICON_ARG_MAX = 60;
export const EMOJI_MAX = 16;
const HAS_NON_ASCII = /[^\x00-\x7f]/;
// no controls, no space, and none of the characters the inline grammar or markup gives a meaning to
const EMOJI_BAD = /[\x00-\x20\x7f-\x9f{}|\`*_~\[\]<>"'&:/]/;
export const isEmojiArg = (s) => typeof s === "string" && s.length > 0 && s.length <= EMOJI_MAX && HAS_NON_ASCII.test(s) && !EMOJI_BAD.test(s);
/** The icon argument when valid ("rocket", "custom/logo", an emoji), else null. */
export function cleanIconArg(s) {
  if (typeof s !== "string") return null;
  if (s.length <= ICON_ARG_MAX && (LUCIDE_RE.test(s) || s.length <= 47 && CUSTOM_RE.test(s))) return s;
  return isEmojiArg(s) ? s : null;
}
/** The colour argument: "" (none), "grey" or a hue string "0".."330"; null when invalid. */
export function cleanIconColorArg(c) {
  if (c === undefined || c === null || c === "") return "";
  if (c === "grey") return "grey";
  if (typeof c === "number") c = String(c);
  return /^(?:0|[1-9]\d{0,2})$/.test(c) && Number(c) < 360 && Number(c) % 30 === 0 ? String(Number(c)) : null;
}
/** Picker value ("icon:rocket", "icon:custom/logo", an emoji) -> token argument, or null. */
export const iconArgOf = (value) => cleanIconArg(typeof value === "string" ? value.replace(/^icon:/, "") : value);
/** Token argument -> picker value ("icon:rocket"), or the emoji itself. */
export const iconValueOf = (arg) => isEmojiArg(arg) ? arg : `icon:${arg}`;
/** The icon value of a block or page field cleaned: "icon:<lucide>", "icon:custom/<name>", a short emoji, or null. */
export function cleanIconValue(v) {
  if (typeof v !== "string") return null;
  if (!v.startsWith("icon:")) return isEmojiArg(v) ? v : null;
  const a = cleanIconArg(v.slice(5));
  return a && !isEmojiArg(a) ? v : null;
}
/** Plain text for a token (export, search, copy): the emoji itself, else the icon name in brackets. */
export const iconFallback = (arg) => isEmojiArg(arg) ? arg : `[${arg.replace(/^custom\//, "")}]`;
