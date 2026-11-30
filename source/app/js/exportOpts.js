// Export options and presets for one page or database (PDF, Markdown, CSV). Pure: no DOM (the localStorage use is guarded
// and injectable), so Node tests import it. The last-used options and the named presets are kept on this device in
// localStorage["denotion:export"]: { last, presets: [{ id, name, options }] }.
import { cleanItems, cleanOutput, uniqueFileNames, formatsFor, isMixed } from "./exportSets.js";
import { findRepo } from "./constants.js";
export const FORMATS = ["pdf", "md", "csv", "png"];
export const FORMAT_LABEL = { pdf: "PDF", md: "MD", csv: "CSV", png: "PNG" };
/** Paper sizes in millimetres, portrait (width, height). */
export const PAPER = { A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [216, 279], Legal: [216, 356] };
const MARGIN_MAX = 60;
export const NAME_MAX = 120;
const PRESET_MAX = 30;
const STORE_KEY = "denotion:export";
export const DEFAULTS = Object.freeze({
  format: "pdf",
  name: "{title}",
  paper: "A4",
  orientation: "portrait",
  paperColor: "#ffffff",
  margin: Object.freeze({ top: 20, right: 20, bottom: 20, left: 20, unit: "mm" }),
  md: Object.freeze({ frontMatter: false }),
  custom: Object.freeze({ pages: "md", dbs: Object.freeze(["csv"]) }),
  png: Object.freeze({ scale: 2, jpeg: false, quality: 85 }),
  csv: Object.freeze({ delimiter: ",", bom: true, structured: "string", ids: false })
});
const DELIMS = [",", ";", "\t"];
const HEX = /^#[0-9a-fA-F]{6}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Margin units: millimetres (default), CSS pixels (96 per inch) and inches. */
export const MARGIN_UNITS = Object.freeze(["mm", "px", "in"]);
const MM_PER = { mm: 1, in: 25.4, px: 25.4 / 96 };
const DECIMALS = { mm: 1, in: 2, px: 0 };
const roundTo = (n, unit) => {
  const k = 10 ** DECIMALS[unit];
  return Math.round(n * k) / k;
};
/** `value` in `unit` converted to millimetres (not rounded). */
export const toMm = (value, unit) => value * MM_PER[unit];
/** Millimetres converted to `unit`, rounded sensibly (mm 1 decimal, in 2, px whole). */
export const fromMm = (value, unit) => roundTo(value / MM_PER[unit], unit);
/** A margin value typed by the person: "12", "0.5in", "12px", "7 mm"; read in `unit` when it has no suffix. Returns a number in `unit`, or null. */
export function parseMargin(text, unit = "mm") {
  const m = /^\s*(-?\d+(?:[.,]\d+)?|-?[.,]\d+)\s*(mm|px|in|")?\s*$/i.exec(String(text));
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const u = m[2] ? (m[2] === '"' ? "in" : m[2].toLowerCase()) : unit;
  return u === unit ? n : fromMm(toMm(n, u), unit);
}
/** The margins in millimetres (what the PDF and image writers take): { top, right, bottom, left }. */
export function marginMm(margin) {
  const o = sanitizeMargin(margin);
  return { top: toMm(o.top, o.unit), right: toMm(o.right, o.unit), bottom: toMm(o.bottom, o.unit), left: toMm(o.left, o.unit) };
}
/** The same margins shown in another unit (converted and rounded). */
export function convertMargin(margin, unit) {
  const o = sanitizeMargin(margin);
  const to = MARGIN_UNITS.includes(unit) ? unit : "mm";
  const c = (k) => fromMm(toMm(o[k], o.unit), to);
  return { top: c("top"), right: c("right"), bottom: c("bottom"), left: c("left"), unit: to };
}
/** A clean { top, right, bottom, left, unit }: numbers clamped to 0 to 60 mm, no unit means millimetres, junk the default 20 mm. */
export function sanitizeMargin(m) {
  const r = isObj(m) ? m : {};
  const unit = MARGIN_UNITS.includes(r.unit) ? r.unit : "mm";
  const max = roundTo(MARGIN_MAX / MM_PER[unit], unit);
  const def = roundTo(20 / MM_PER[unit], unit);
  const one = (v) => {
    const n = typeof v === "string" ? parseMargin(v, unit) : Number(v);
    return Number.isFinite(n) && v !== null && v !== "" && typeof v !== "boolean" ? Math.min(max, Math.max(0, roundTo(n, unit))) : def;
  };
  return { top: one(r.top), right: one(r.right), bottom: one(r.bottom), left: one(r.left), unit };
}
/** Clean any value into a complete, valid options object (unknown keys dropped, bad values replaced by the defaults). */
export function sanitizeOptions(o) {
  const r = isObj(o) ? o : {};
  const md = isObj(r.md) ? r.md : {};
  const csv = isObj(r.csv) ? r.csv : {};
  const cu = isObj(r.custom) ? r.custom : {};
  const png = isObj(r.png) ? r.png : {};
  const q = Number(png.quality);
  const dbs = FORMATS.filter((f) => Array.isArray(cu.dbs) && cu.dbs.includes(f));
  return {
    format: FORMATS.includes(r.format) ? r.format : DEFAULTS.format,
    name: typeof r.name === "string" && r.name.trim() ? r.name.slice(0, NAME_MAX) : DEFAULTS.name,
    paper: Object.hasOwn(PAPER, r.paper) ? r.paper : DEFAULTS.paper,
    orientation: r.orientation === "landscape" ? "landscape" : "portrait",
    paperColor: typeof r.paperColor === "string" && HEX.test(r.paperColor) ? r.paperColor.toLowerCase() : DEFAULTS.paperColor,
    margin: sanitizeMargin(r.margin),
    md: { frontMatter: md.frontMatter === true },
    png: { scale: [1, 2, 3].includes(Number(png.scale)) ? Number(png.scale) : 2, jpeg: png.jpeg === true, quality: Number.isFinite(q) ? Math.min(100, Math.max(50, Math.round(q))) : 85 },
    custom: { pages: cu.pages === "pdf" || cu.pages === "png" ? cu.pages : "md", dbs: dbs.length ? dbs : ["csv"] },
    csv: { delimiter: DELIMS.includes(csv.delimiter) ? csv.delimiter : ",", bom: csv.bom !== false, structured: csv.structured === "raw" ? "raw" : "string", ids: csv.ids === true }
  };
}
const pad = (n) => String(n).padStart(2, "0");
/** The file name for `title`: the saved name template ({title}, {view}, {date}, {time}) cleaned for any file system, plus the extension. */
export function fileName(opts, title, now = new Date(), ext = opts.format, view = "") {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}`;
  let s = String(opts.name || "{title}").replace(/\{title\}/gi, title || "Untitled").replace(/\{date\}/gi, date).replace(/\{time\}/gi, time).replace(/\{view\}/gi, view || "All");
  s = s.normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "");
  s = [...s].slice(0, 100).join("").replace(/^[.\s]+|[.\s]+$/g, "");
  if (!s || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(s.split(".")[0])) s = `_${s || "Untitled"}`;
  return `${s}.${ext}`;
}
/** The file name of one item: its own name (same tokens, cleaned, extension added) or else the export-wide pattern. */
export function itemFileName(item, opts, title, now, ext, view = "") {
  const own = typeof item?.name === "string" && item.name.trim();
  return fileName(own ? { name: item.name } : opts, title, now, ext, view);
}
/**
 * The files an export makes: entries = [{ item, kind: "database"|"page"|"self"|"missing", title, viewName }] ->
 * [{ index, format, name }] (one per item and format, names made unique). Pure.
 */
export function planFiles(entries, opts, now = new Date()) {
  const mixed = isMixed(entries.filter((e) => e.kind !== "missing").map((e) => e.kind));
  const out = [];
  entries.forEach((e, index) => {
    if (e.kind === "missing") return;
    for (const format of formatsFor(e.kind, e.item, opts, mixed)) out.push({ index, format, name: itemFileName(e.item, opts, e.title, now, format === "png" && opts.png?.jpeg ? "jpg" : format, e.viewName) });
  });
  const names = uniqueFileNames(out.map((f) => f.name));
  return out.map((f, i) => ({ ...f, name: names[i] }));
}
/** Readable text colour for a paper colour (dark ink on light paper, light ink on dark). */
export function inkFor(hex) {
  const m = HEX.test(hex) ? hex.slice(1) : "ffffff";
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#1f2530" : "#e6e9ee";
}
/** The CSS that sets the printed page: size, margins, paper colour and the ink colours the page's own variables should use. */
export function printCss(opts) {
  const o = sanitizeOptions(opts);
  const ink = inkFor(o.paperColor);
  const { top, right, bottom, left, unit } = o.margin;
  return `@page { size: ${o.paper} ${o.orientation}; margin: ${top}${unit} ${right}${unit} ${bottom}${unit} ${left}${unit}; }
@media print {
  :root { --bg: ${o.paperColor}; --bg-soft: color-mix(in srgb, ${o.paperColor} 94%, ${ink}); --bg-hover: color-mix(in srgb, ${o.paperColor} 88%, ${ink}); --text: ${ink}; --muted: color-mix(in srgb, ${ink} 65%, ${o.paperColor}); --border: color-mix(in srgb, ${ink} 22%, ${o.paperColor}); color-scheme: ${ink === "#1f2530" ? "light" : "dark"}; }
  html, body, #app, #main { background: ${o.paperColor} !important; color: ${ink}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;
}

// ---------- print setup (shared by a whole repository: repo.printSetup) ----------
/** The option fields that make up the print setup. */
export const PRINT_KEYS = ["paper", "orientation", "paperColor", "margin"];
const marginOf = (m) => (typeof m === "number" || typeof m === "string" && m.trim() !== "" ? { top: m, right: m, bottom: m, left: m } : m);
/** A complete, valid print setup { paper, orientation, paperColor, margin } from anything (junk and absent = the defaults). Pure. */
export function cleanPrintSetup(v) {
  const r = isObj(v) ? v : {};
  const o = sanitizeOptions({ paper: r.paper, orientation: r.orientation, paperColor: r.paperColor, margin: marginOf(r.margin ?? r.margins) });
  return { paper: o.paper, orientation: o.orientation, paperColor: o.paperColor, margin: o.margin };
}
/** The print setup stored on a repository page (the defaults when it has none). */
export const printSetupOf = (repo) => cleanPrintSetup(repo?.printSetup);
export const samePrintSetup = (a, b) => JSON.stringify(cleanPrintSetup(a)) === JSON.stringify(cleanPrintSetup(b));
/** The print-setup fields of an options object. */
export const printFieldsOf = (opts) => cleanPrintSetup(opts);
/**
 * The repository whose print setup an export uses: the repository of the first item (parent chain), else `fallbackId`
 * (the repository shown in the sidebar), else the first live one. `items` = [{ pageId }]; `selfId` stands for "@self".
 * Returns { repo, mixed } where mixed = the items span several repositories. Pure.
 */
export function repoForItems(pages, items, { selfId = null, fallbackId = null } = {}) {
  const list = Array.isArray(pages) ? pages : [];
  const ids = (Array.isArray(items) ? items : []).map((i) => (i?.pageId === "@self" ? selfId : i?.pageId)).filter(Boolean);
  const repos = ids.map((id) => findRepo(list, id));
  const first = repos[0] ?? list.find((p) => p.id === fallbackId && p.type === "repo" && !p.trashedAt) ?? findRepo(list, null);
  return { repo: first ?? null, mixed: repos.some((r) => r && first && r.id !== first.id) };
}
const hasPaperFields = (o) => isObj(o) && PRINT_KEYS.some((k) => o[k] !== undefined);
/** A saved preset applies its own paper fields (and unlinks the window) when saved unlinked, or when it is an older preset that has them. */
export const presetUnlinks = (p) => (typeof p?.unlink === "boolean" ? p.unlink : hasPaperFields(p?.options));
/** Options after choosing preset `p` over `current`: { options, unlink } (a linked preset leaves the paper fields and the link as they are: unlink = null). */
export function applyPreset(current, p) {
  const o = sanitizeOptions(p?.options);
  if (presetUnlinks(p)) return { options: o, unlink: true };
  return { options: { ...o, ...printFieldsOf(current) }, unlink: null };
}

// ---------- presets ----------
const newPresetId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** A store from whatever was saved: { last, presets } with every part cleaned. */
export function sanitizeStore(v) {
  const r = isObj(v) ? v : {};
  const seen = new Set();
  const presets = [];
  for (const p of Array.isArray(r.presets) ? r.presets : []) {
    if (!isObj(p) || typeof p.name !== "string" || !p.name.trim()) continue;
    const id = typeof p.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(p.id) && !seen.has(p.id) ? p.id : newPresetId();
    seen.add(id);
    const items = cleanItems(p.items);
    presets.push({ id, name: p.name.trim().slice(0, 40), options: sanitizeOptions(p.options), unlink: presetUnlinks(p), ...items.length ? { items, output: cleanOutput(p.output) } : {} });
    if (presets.length >= PRESET_MAX) break;
  }
  return { last: sanitizeOptions(r.last), presets };
}
/** Save `options` as a preset called `name` (replaces a preset with the same name, ignoring case). Returns a new store. */
export function withPreset(store, name, options, extra = {}) {
  const n = String(name ?? "").trim().slice(0, 40);
  if (!n) return store;
  const same = (p) => p.name.toLowerCase() === n.toLowerCase();
  // the repository owns the print setup: a preset keeps the paper fields only when it was saved with the setup unlinked
  const unlink = extra.unlink === true;
  const clean = sanitizeOptions(options);
  if (!unlink) for (const k of PRINT_KEYS) clean[k] = structuredClone(DEFAULTS[k]);
  const entry = { id: store.presets.find(same)?.id ?? newPresetId(), name: n, options: clean, unlink };
  const items = cleanItems(extra.items);
  if (items.length) Object.assign(entry, { items, output: cleanOutput(extra.output) });
  const rest = store.presets.filter((p) => !same(p));
  return { ...store, presets: [...rest, entry].slice(-PRESET_MAX) };
}
export const withoutPreset = (store, id) => ({ ...store, presets: store.presets.filter((p) => p.id !== id) });
export function loadStore(storage = globalThis.localStorage) {
  try {
    return sanitizeStore(JSON.parse(storage.getItem(STORE_KEY) ?? "null"));
  } catch {
    return sanitizeStore(null);
  }
}
export function saveStore(store, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORE_KEY, JSON.stringify(sanitizeStore(store)));
    return true;
  } catch {
    return false;
  }
}
