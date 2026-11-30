// Repository custom icons (ticket 035): repo.icons = [{ id, name, kind: "svg" | "png", data }]. Pure (no DOM, no DOMParser), so Node tests
// import it. The SVG sanitiser is a tiny in-house tokenizer plus an allow-list: only shapes and geometric / presentation attributes
// survive, every attribute value is checked against a strict pattern, and the result is re-serialised from scratch. The output is only
// ever used as a data: URL in a CSS mask (never inserted as markup), so even a mistake here cannot run script.
//   kind "svg": data = the sanitised SVG text (<= MAX_SVG characters)
//   kind "png": data = a "data:image/png;base64,..." URL (<= MAX_PNG characters; the UI scales it to at most 64 x 64)
export const MAX_ICONS = 64;
export const MAX_SVG = 8192;
export const MAX_PNG = 12288;
export const MAX_TOTAL = 150000; // all icon data of one repository together (the record stays well under ~250 KB)
export const MAX_RAW = 200000; // raw SVG text read from a file (anything bigger is refused before parsing)
export const MAX_NAME = 40;
export const PNG_SIDE = 64;
export const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PNG_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

const SHAPES = new Set(["path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);
const TAGS = new Set(["svg", "g", ...SHAPES]);
const MAX_ELEMENTS = 200;
const MAX_DEPTH = 12;

const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
const LEN_RE = new RegExp(`^${NUM}(?:px|%)?$`);
const LIST_RE = new RegExp(`^(?:${NUM}[\\s,]*)+$`);
const PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]{0,6000}$/;
const COLOR_RE = /^(?:none|currentcolor|#[0-9a-f]{3,8}|[a-z]{3,20})$/i; // no functions, so no url(...)
const TRANSFORM_RE = new RegExp(`^(?:(?:translate|scale|rotate|skewX|skewY|matrix)\\(\\s*(?:${NUM}[\\s,]*)+\\)\\s*){1,6}$`);
const enumOf = (...v) => (s) => v.includes(s);
const re = (r) => (s) => r.test(s);
const VALID = {
  d: re(PATH_RE),
  points: (s) => s.length <= 3000 && LIST_RE.test(s),
  viewBox: re(LIST_RE),
  cx: re(LEN_RE), cy: re(LEN_RE), r: re(LEN_RE), rx: re(LEN_RE), ry: re(LEN_RE),
  x: re(LEN_RE), y: re(LEN_RE), width: re(LEN_RE), height: re(LEN_RE),
  x1: re(LEN_RE), y1: re(LEN_RE), x2: re(LEN_RE), y2: re(LEN_RE),
  "stroke-width": re(LEN_RE), opacity: re(LEN_RE), "fill-opacity": re(LEN_RE), "stroke-opacity": re(LEN_RE),
  fill: re(COLOR_RE), stroke: re(COLOR_RE),
  "stroke-linecap": enumOf("butt", "round", "square"),
  "stroke-linejoin": enumOf("miter", "round", "bevel", "arcs", "miter-clip"),
  "fill-rule": enumOf("nonzero", "evenodd"),
  "clip-rule": enumOf("nonzero", "evenodd"),
  transform: re(TRANSFORM_RE)
};
const ROOT_ONLY = new Set(["viewBox"]);
const SHAPE_ONLY = new Set(["d", "points", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2"]);

/** Reads the markup into { tag, attrs, children } (text, comments and the XML declaration are dropped). Throws Error(message). */
function tokenize(src) {
  let s = src.replace(/^﻿/, "").trim();
  if (/<!(?!--)/.test(s)) throw new Error("DOCTYPE, entity and CDATA sections are not allowed.");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  if (s.includes("<!--") || s.includes("-->")) throw new Error("The SVG has an unclosed comment.");
  s = s.replace(/^<\?xml[^>]*\?>/i, "").trim();
  if (s.includes("<?")) throw new Error("Processing instructions are not allowed.");
  const root = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  let n = 0;
  const TAG_RE = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=/>"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/y;
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) break;
    TAG_RE.lastIndex = lt;
    const m = TAG_RE.exec(s);
    if (!m) throw new Error("The SVG markup could not be read.");
    i = TAG_RE.lastIndex;
    const [, closing, tag, rawAttrs, selfClose] = m;
    if (closing) {
      if (selfClose || stack.length < 2 || stack.at(-1).tag !== tag) throw new Error("The SVG has mismatched tags.");
      stack.pop();
      continue;
    }
    if (++n > MAX_ELEMENTS * 5) throw new Error("The SVG has too many elements.");
    const attrs = {};
    for (const a of rawAttrs.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
      if (!Object.hasOwn(attrs, a[1])) attrs[a[1]] = a[2] ?? a[3] ?? "";
    }
    const el = { tag, attrs, children: [] };
    stack.at(-1).children.push(el);
    if (!selfClose) {
      if (stack.length > MAX_DEPTH * 3) throw new Error("The SVG is nested too deeply.");
      stack.push(el);
    }
  }
  if (stack.length !== 1) throw new Error("The SVG has unclosed tags.");
  return root;
}

/** The allow-list over a parsed tree: a clean tree (or null when `el` is not allowed). `count` tracks elements, `depth` nesting. */
export function cleanTree(el, state = { n: 0 }, depth = 0, isRoot = false) {
  if (!el || typeof el.tag !== "string" || !TAGS.has(el.tag) || depth > MAX_DEPTH) return null;
  if (++state.n > MAX_ELEMENTS) throw new Error("The SVG has too many elements.");
  const attrs = {};
  for (const [k, v] of Object.entries(el.attrs ?? {})) {
    if (!Object.hasOwn(VALID, k) || typeof v !== "string") continue; // on*, style, class, id, href, xlink:*, xmlns... all dropped here
    if (ROOT_ONLY.has(k) && !isRoot) continue;
    if ((k === "width" || k === "height") && !isRoot && el.tag !== "rect") continue;
    if (SHAPE_ONLY.has(k) && !SHAPES.has(el.tag)) continue;
    const val = v.trim();
    if (val.length <= 6000 && !/[&<>"'`\\]|url\s*\(|javascript|expression/i.test(val) && VALID[k](val)) attrs[k] = val;
  }
  const children = [];
  for (const c of el.children ?? []) {
    if (SHAPES.has(el.tag)) break; // shapes have no children
    const k = cleanTree(c, state, depth + 1);
    if (k) children.push(k);
  }
  return { tag: el.tag, attrs, children };
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const hasShape = (el) => SHAPES.has(el.tag) || el.children.some(hasShape);
function write(el) {
  const attrs = Object.entries(el.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
  return el.children.length ? `<${el.tag}${attrs}>${el.children.map(write).join("")}</${el.tag}>` : `<${el.tag}${attrs}/>`;
}

/**
 * Sanitises SVG text: { ok: true, svg } with a clean, minimal SVG string (own root with xmlns and a viewBox), or
 * { ok: false, error } in words a person can read. Never throws.
 */
export function sanitizeSvg(text) {
  try {
    if (typeof text !== "string" || !text.trim()) return { ok: false, error: "The file is empty." };
    if (text.length > MAX_RAW) return { ok: false, error: `That SVG is too large (limit ${Math.round(MAX_RAW / 1000)} KB).` };
    const doc = tokenize(text);
    const top = doc.children.filter((c) => c.tag.toLowerCase() === "svg");
    if (doc.children.length !== 1 || top.length !== 1) return { ok: false, error: "The file must be a single <svg> element." };
    const svg = cleanTree({ ...top[0], tag: "svg" }, { n: 0 }, 0, true);
    if (!svg) return { ok: false, error: "That is not an SVG." };
    if (!hasShape(svg)) return { ok: false, error: "The SVG has no shapes (only path, circle, ellipse, rect, line, polyline and polygon are used)." };
    let vb = svg.attrs.viewBox?.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!vb || vb.length !== 4 || vb.some((n) => !Number.isFinite(n)) || vb[2] <= 0 || vb[3] <= 0) {
      const w = parseFloat(svg.attrs.width), h = parseFloat(svg.attrs.height);
      vb = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && !/%/.test(svg.attrs.width + svg.attrs.height) ? [0, 0, w, h] : [0, 0, 24, 24];
    }
    delete svg.attrs.width;
    delete svg.attrs.height;
    svg.attrs = { xmlns: "http://www.w3.org/2000/svg", viewBox: vb.join(" "), ...Object.fromEntries(Object.entries(svg.attrs).filter(([k]) => k !== "viewBox")) };
    const out = write(svg);
    if (out.length > MAX_SVG) return { ok: false, error: `That SVG is too detailed (${out.length} characters after cleaning; the limit is ${MAX_SVG}). Simplify the paths.` };
    return { ok: true, svg: out };
  } catch (e) {
    return { ok: false, error: e.message || "The SVG could not be read." };
  }
}

/** A name for a file or text: lowercase, digits and single hyphens, at most MAX_NAME characters ("My Icon.svg" -> "my-icon"). */
export function slugName(text) {
  const s = String(text ?? "").replace(/\.[A-Za-z0-9]{1,5}$/, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX_NAME).replace(/-+$/g, "");
  return s || "icon";
}
/** Why a name cannot be used (or null). `others` = the other icons' names; comparison ignores case. */
export function nameProblem(name, others = []) {
  if (typeof name !== "string" || !name) return "Give the icon a name.";
  if (name.length > MAX_NAME) return `The name can have at most ${MAX_NAME} characters.`;
  if (!NAME_RE.test(name)) return "Use lowercase letters, digits and single hyphens (like \"my-icon\").";
  if (others.some((n) => String(n).toLowerCase() === name)) return `There is already an icon called "${name}".`;
  return null;
}
/** A free name based on `base` (my-icon, my-icon-2, ...). */
export function uniqueName(base, names) {
  const taken = new Set(names);
  let n = slugName(base);
  if (!taken.has(n)) return n;
  for (let i = 2; i < 1000; i++) {
    const c = `${n.slice(0, MAX_NAME - String(i).length - 1)}-${i}`;
    if (!taken.has(c)) return c;
  }
  return n;
}
/** The reference an icon is stored under in a page, column, option or callout: "icon:custom/<name>". */
export const customRef = (name) => `icon:custom/${name}`;
/** The icon name of a reference ("icon:custom/x" -> "x"), or null. */
export const customNameOf = (v) => {
  const m = typeof v === "string" ? /^icon:custom\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(v) : null;
  return m && m[1].length <= MAX_NAME ? m[1] : null;
};
/** A data: URL for the icon (used as a CSS mask), or "" when its data is not valid. */
export function iconUrl(icon) {
  if (!icon || typeof icon.data !== "string") return "";
  if (icon.kind === "png") return icon.data.length <= MAX_PNG && PNG_RE.test(icon.data) ? icon.data : "";
  if (icon.kind === "svg") {
    const r = sanitizeSvg(icon.data); // sanitise again on use: records come from files, sync and imports
    return r.ok ? `data:image/svg+xml,${encodeURIComponent(r.svg)}` : "";
  }
  return "";
}
/** Total size of the icons' data (characters). */
export const totalSize = (icons) => (Array.isArray(icons) ? icons.reduce((n, i) => n + (typeof i?.data === "string" ? i.data.length : 0), 0) : 0);

/** One icon cleaned: { id, name, kind, data } or null. SVG data is sanitised again; PNG must be a small PNG data URL. */
export function cleanIcon(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (typeof v.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v.id) || nameProblem(v.name)) return null;
  if (v.kind === "svg") {
    const r = sanitizeSvg(v.data);
    return r.ok ? { id: v.id, name: v.name, kind: "svg", data: r.svg } : null;
  }
  if (v.kind === "png" && typeof v.data === "string" && v.data.length <= MAX_PNG && PNG_RE.test(v.data)) return { id: v.id, name: v.name, kind: "png", data: v.data };
  return null;
}
/** The icon list cleaned: invalid entries and repeated names dropped; at most MAX_ICONS, MAX_TOTAL characters. Always an array. */
export function cleanIcons(list) {
  const out = [];
  const names = new Set();
  const ids = new Set();
  let total = 0;
  for (const raw of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_ICONS) break;
    const c = cleanIcon(raw);
    if (!c || names.has(c.name) || ids.has(c.id) || total + c.data.length > MAX_TOTAL) continue;
    names.add(c.name);
    ids.add(c.id);
    total += c.data.length;
    out.push(c);
  }
  return out;
}
/** Adds an icon: { icons } (a new list) or { error }. `icon` = { id, name, kind, data } (SVG data is sanitised here). */
export function addIcon(list, icon) {
  const icons = Array.isArray(list) ? list : [];
  if (icons.length >= MAX_ICONS) return { error: `A repository can hold at most ${MAX_ICONS} icons.` };
  const bad = nameProblem(icon?.name, icons.map((i) => i.name));
  if (bad) return { error: bad };
  if (icon.kind === "svg") {
    const r = sanitizeSvg(icon.data);
    if (!r.ok) return { error: r.error };
    icon = { ...icon, data: r.svg };
  } else if (icon.kind === "png") {
    if (typeof icon.data !== "string" || !PNG_RE.test(icon.data)) return { error: "That is not a PNG image." };
    if (icon.data.length > MAX_PNG) return { error: `That PNG is too large after scaling (limit ${Math.round(MAX_PNG / 1024)} KB). Use a simpler image.` };
  } else return { error: "Choose an SVG or a PNG file." };
  const c = cleanIcon(icon);
  if (!c) return { error: "That icon could not be used." };
  if (totalSize(icons) + c.data.length > MAX_TOTAL) return { error: "This repository's icons are using all of their space. Delete some first." };
  return { icons: [...icons, c], icon: c };
}
/** Renames an icon (by id): { icons } or { error }. References in pages are not rewritten (see the panel's note). */
export function renameIcon(list, id, name) {
  const icons = Array.isArray(list) ? list : [];
  const cur = icons.find((i) => i.id === id);
  if (!cur) return { error: "That icon no longer exists." };
  const bad = nameProblem(name, icons.filter((i) => i.id !== id).map((i) => i.name));
  if (bad) return { error: bad };
  return { icons: icons.map((i) => (i.id === id ? { ...i, name } : i)) };
}
export const removeIcon = (list, id) => (Array.isArray(list) ? list.filter((i) => i.id !== id) : []);
