// Choice (type id `multiSelect`) columns beyond the listed options: custom text / number values and @ page references.
// Config (on the column): custom "any" (the default) | "text" | "number" | "none", refs (true: @ / @@ pick a page), refShow (the page property
// shown for a reference; empty = the page's Title). A value is an array of items: option strings, custom strings, custom
// numbers, and references written "@<pageId>" (stored by id, so renaming a page never breaks them). Pure: no DOM.
export const CUSTOM_MODES = ["any", "text", "number", "none"];
export const CUSTOM_LABEL = { any: "Options, text or numbers (default)", text: "Options or any text", number: "Options or any number", none: "Only the listed options" };
const CUSTOM_MAX = 80;
const REF_RE = /^@([A-Za-z0-9-]{8,64})$/;

let provider = { label: () => null, find: () => [], exact: () => null };
/**
 * `label(pageId, property)` -> the text to show for a page (null when it is gone); `find(query, limit)` -> [{ id, title }];
 * `exact(title)` -> a page id or null. Set by app.js from the page list.
 */
export function setRefProvider(p) {
  provider = {
    label: typeof p?.label === "function" ? p.label : () => null,
    find: typeof p?.find === "function" ? p.find : () => [],
    exact: typeof p?.exact === "function" ? p.exact : () => null
  };
}
export const findPages = (query, limit = 8) => provider.find(query, limit);
/** Every dropdown accepts a custom value unless the column says "none". */
const customMode = (cfg) => (CUSTOM_MODES.includes(cfg?.custom) ? cfg.custom : "any");
export const allowsText = (cfg) => customMode(cfg) === "text" || customMode(cfg) === "any";
export const allowsNumber = (cfg) => customMode(cfg) === "number" || customMode(cfg) === "any";
export const allowsRefs = (cfg) => cfg?.refs === true;
/** The page id of a reference item ("@<pageId>") when references are on, else null. */
export const refId = (cfg, v) => (allowsRefs(cfg) && typeof v === "string" ? REF_RE.exec(v)?.[1] ?? null : null);
const NUM_RE = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
/** Typed text as a finite number, or null. */
export const numberFromText = (t) => {
  const s = String(t).trim();
  return NUM_RE.test(s) && Number.isFinite(Number(s)) ? Number(s) : null;
};
export const makeRef = (pageId) => `@${pageId}`;
/** Text for one item: options and custom values as they are, a reference as "@" + the page's chosen property (default Title). */
export function choiceLabel(cfg, v) {
  const id = refId(cfg, v);
  if (id === null) return String(v ?? "");
  return `@${provider.label(id, typeof cfg.refShow === "string" ? cfg.refShow : "") ?? "(missing page)"}`;
}
export const choiceLabels = (cfg, list) => (Array.isArray(list) ? list.map((v) => choiceLabel(cfg, v)) : []);
/** Read typed text as one item: an option, a number or text where the column allows them, a Title after @ / @@; null when it fits nothing. */
export function itemFromText(cfg, text) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const options = Array.isArray(cfg?.options) ? cfg.options : [];
  if (options.includes(t)) return t;
  if (allowsRefs(cfg) && t.startsWith("@")) {
    const q = t.replace(/^@@?/, "").trim();
    if (REF_RE.test(`@${q}`) && provider.label(q, "") !== null) return makeRef(q); // a page id
    const id = q ? provider.exact(q) : null;
    return id ? makeRef(id) : null;
  }
  if (allowsNumber(cfg) && numberFromText(t) !== null) return numberFromText(t);
  if (allowsText(cfg) && t.length <= CUSTOM_MAX) return t;
  return null;
}
/** Is `v` an acceptable item as it is (an option, a finite custom number, custom text, or a reference)? */
export function itemOk(cfg, v) {
  const options = Array.isArray(cfg?.options) ? cfg.options : [];
  if (typeof v === "string" && options.includes(v)) return true;
  if (refId(cfg, v) !== null) return true;
  if (typeof v === "number") return Number.isFinite(v) && allowsNumber(cfg);
  return typeof v === "string" && v.trim() !== "" && v.length <= CUSTOM_MAX && allowsText(cfg);
}
/** A config problem for the extra settings, or null. */
export function choiceConfigProblem(cfg) {
  if (cfg?.custom != null && !CUSTOM_MODES.includes(cfg.custom)) return "Custom values must be none, text, number or any";
  if (cfg?.refs != null && typeof cfg.refs !== "boolean") return "References must be on or off";
  if (cfg?.refShow != null && (typeof cfg.refShow !== "string" || cfg.refShow.length > 40)) return "The property to show must be a name of at most 40 characters";
  return null;
}
