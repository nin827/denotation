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

// ---------- renaming and removing options (Select / Choice columns, Structured choices, page properties) ----------
// Options are stored as their text, so a rename must rewrite every value, style, pair and filter that names the old text.
const optList = (l) => (Array.isArray(l) ? l.filter((o) => typeof o === "string") : []);
/**
 * Compare an options list before and after an edit. With the same number of lines, a line changed in place is a rename
 * (`renames`). Other options that left the list are paired with the nearest new option still free (`ask`: the UI asks
 * "Was <old> renamed to <new>?"); the rest are `removed`. Reordering alone gives nothing.
 */
export function diffOptions(before, after) {
  const a = optList(before);
  const b = optList(after);
  const added = b.filter((o) => !a.includes(o));
  const gone = a.filter((o) => !b.includes(o));
  const renames = [];
  const used = new Set();
  if (a.length === b.length) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i] && gone.includes(a[i]) && added.includes(b[i]) && !used.has(b[i])) {
        renames.push([a[i], b[i]]);
        used.add(b[i]);
      }
    }
  }
  const renamed = new Set(renames.map((r) => r[0]));
  const ask = [];
  const removed = [];
  for (const o of gone) {
    if (renamed.has(o)) continue;
    const free = added.filter((x) => !used.has(x));
    if (!free.length) {
      removed.push(o);
      continue;
    }
    const at = a.indexOf(o);
    const pick = free.reduce((best, x) => (Math.abs(b.indexOf(x) - at) < Math.abs(b.indexOf(best) - at) ? x : best));
    used.add(pick);
    ask.push([o, pick]);
  }
  return { renames, ask, removed };
}
/** An edit `{ map: Map(old -> new), clear: Set(items) }` from plain parts (pairs or a Map; items or a Set). */
export const optionEdit = (renames = [], clear = []) => ({ map: new Map(renames), clear: new Set(clear) });
const hasEdit = (e) => !!e && ((e.map?.size ?? 0) > 0 || (e.clear?.size ?? 0) > 0);
export const isOptionEdit = hasEdit;
/** A Select string or Choice array with renames applied and cleared items removed (arrays stay unique). Other values unchanged. */
export function remapOptionValue(value, edit) {
  if (!hasEdit(edit)) return value;
  const one = (v) => (edit.clear?.has(v) ? undefined : typeof v === "string" && edit.map?.has(v) ? edit.map.get(v) : v);
  if (Array.isArray(value)) {
    const out = [];
    for (const v of value) {
      const n = one(v);
      if (n !== undefined && !out.includes(n)) out.push(n);
    }
    return out;
  }
  if (typeof value === "string" || typeof value === "number") {
    const n = one(value);
    return n === undefined ? null : n;
  }
  return value;
}
/** A Select / Choice config with renames applied to its option styles and pair rules (pairs that no longer name two options are dropped). */
export function remapOptionConfig(cfg, edit) {
  if (!cfg || typeof cfg !== "object") return cfg;
  const out = { ...cfg };
  const map = edit?.map ?? new Map();
  const options = optList(out.options);
  if (out.styles && typeof out.styles === "object" && !Array.isArray(out.styles)) {
    const styles = {};
    for (const [k, v] of Object.entries(out.styles)) {
      if (!Object.hasOwn(out.styles, k)) continue;
      const nk = map.has(k) ? map.get(k) : k;
      // a renamed option takes its old style (over a leftover style already stored under the new text)
      if (!Object.hasOwn(styles, nk) || map.has(k)) styles[nk] = v;
    }
    out.styles = styles;
  }
  if (Array.isArray(out.pairs)) {
    const seen = new Set();
    out.pairs = out.pairs.filter((p) => Array.isArray(p) && p.length === 2).map((p) => p.map((x) => (map.has(x) ? map.get(x) : x))).filter((p) => {
      const key = [...p].sort().join("\u0000");
      if (p[0] === p[1] || !options.includes(p[0]) || !options.includes(p[1]) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  return out;
}
// Hand-over from the column editor to workspace.updateColumns: the confirmed edit of a column object, read once.
const pendingEdits = new WeakMap();
/** Attach a confirmed edit to the column object that will be passed to updateColumns. */
export const setColumnEdit = (col, edit) => {
  if (col && typeof col === "object") pendingEdits.set(col, edit);
};
/** The edit attached to a column object (removed on read), or undefined. */
export const takeColumnEdit = (col) => {
  if (!col || typeof col !== "object" || !pendingEdits.has(col)) return undefined;
  const e = pendingEdits.get(col);
  pendingEdits.delete(col);
  return e;
};
