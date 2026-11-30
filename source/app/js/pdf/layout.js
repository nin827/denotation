// Page layout for PDF / image export. Pure (no DOM): blocks, tables and titles -> pages of backend-agnostic draw ops
// (see writer.js for the op shapes). Measurements use the standard-font AFM widths of writer.js, so the PDF writer
// (writer.js) and the canvas backend (raster.js) draw the same lines at the same positions.
//
//   const L = new Layout(opts);           // opts as in export.js (paper, orientation, margins, paperColor, fileTitle)
//   L.title("Page"); L.blocks(blocks, ctx); const { doc, notes } = L.finish();
//
// ctx (all optional): resolve(node) -> text of an inline token (null = its fallback), syncBlocks(ref), pageTitle(id),
// viewTable(block) -> { title, columns: [label], rows: [[text]], align?: [..], more? } | null, previewText(block),
// breadcrumb() -> text.
import { mapText, textWidth, PT_PER_MM, safeUri, parseJpeg, parsePng } from "./writer.js";
import { parseInline, tokenFallback } from "../blocks/inline.js";
import { iconFallback, iconArgOf } from "../blocks/iconTok.js";
import { numbering, flattenBlocks, MAX_DEPTH, tocEntries } from "../blocks/model.js";
import { PAPER, inkFor } from "../exportOpts.js";

const MARGIN_DEFAULT = 20;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clampMm = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(60, Math.max(0, n)) : d;
};
/** Clean export options: { paper, orientation: "portrait"|"landscape"|"auto", margin: {top,right,bottom,left} (mm), paperColor (hex or null), fileTitle }. */
export function normOptions(o = {}) {
  const r = isObj(o) ? o : {};
  const m = r.margins ?? r.margin;
  const side = (k) => clampMm(isObj(m) ? m[k] : typeof m === "number" || typeof m === "string" ? m : undefined, MARGIN_DEFAULT);
  const margin = { top: side("top"), right: side("right"), bottom: side("bottom"), left: side("left") };
  return {
    paper: Object.hasOwn(PAPER, r.paper) ? r.paper : "A4",
    orientation: ["portrait", "landscape", "auto"].includes(r.orientation) ? r.orientation : "portrait",
    margin,
    paperColor: r.paperColor === null ? null : parseColor(r.paperColor) ? r.paperColor : "#ffffff",
    fileTitle: typeof r.fileTitle === "string" ? r.fileTitle : ""
  };
}
/** Page size in points for paper + orientation ("auto" counts as portrait here). */
export function pageSize(paper, landscape) {
  const [w, h] = (PAPER[paper] ?? PAPER.A4).map((v) => v * PT_PER_MM);
  return landscape ? { width: h, height: w } : { width: w, height: h };
}

// ---------- colours ----------
const NAMED = { white: "#ffffff", black: "#000000", transparent: null };
/** "#rgb" / "#rrggbb" / "rgb(r, g, b)" / a few names -> [r, g, b] in 0..1, or null. */
function parseColor(c) {
  if (typeof c !== "string") return null;
  let s = c.trim().toLowerCase();
  if (Object.hasOwn(NAMED, s)) s = NAMED[s] ?? "";
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return [...m[1]].map((x) => parseInt(x + x, 16) / 255);
  m = /^#([0-9a-f]{6})$/.exec(s);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  m = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/.exec(s);
  if (m) return [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)) / 255);
  return null;
}
const toHex = (c) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// ---------- inline text -> runs ----------
const fontOf = (s) => (s.mono ? (s.b ? "monoBold" : "mono") : s.b && s.i ? "boldItalic" : s.b ? "bold" : s.i ? "italic" : "regular");

const SIZES = { body: 10.5, h1: 20, h2: 16, h3: 13.5, h4: 12, code: 9, small: 8, title: 22 };
const INDENT = 18;
const LH = 1.4;

export class Layout {
  constructor(opts = {}, { landscape = null } = {}) {
    const o = normOptions(opts);
    this.o = o;
    const land = landscape ?? o.orientation === "landscape";
    const { width, height } = pageSize(o.paper, land);
    this.W = width;
    this.H = height;
    const mm = (k) => o.margin[k] * PT_PER_MM;
    this.left = mm("left");
    this.right = width - mm("right");
    if (this.right - this.left < 72) {
      // margins wider than the page: keep at least one inch of text
      const mid = width / 2;
      this.left = Math.max(0, mid - 36);
      this.right = Math.min(width, mid + 36);
    }
    this.top = Math.max(mm("top"), 24);
    this.bottom = height - Math.max(mm("bottom"), 28); // room for the page number
    if (this.bottom - this.top < 72) {
      this.top = Math.max(0, height / 2 - 60);
      this.bottom = Math.min(height, height / 2 + 60);
    }
    this.marginBottomPt = mm("bottom");
    this.marginTopPt = mm("top");
    const paper = o.paperColor === null ? [1, 1, 1] : parseColor(o.paperColor) ?? [1, 1, 1];
    this.paper = o.paperColor === null ? null : paper;
    const ink = parseColor(inkFor(toHex(paper)));
    this.dark = ink[0] > 0.5;
    this.c = {
      ink,
      muted: mix(ink, paper, 0.38),
      border: mix(ink, paper, 0.75),
      soft: mix(ink, paper, 0.92),
      code: mix(ink, paper, 0.9),
      link: this.dark ? [0.55, 0.72, 1] : [0.1, 0.33, 0.75],
      accent: this.dark ? [0.55, 0.72, 1] : [0.2, 0.4, 0.8]
    };
    this.pages = [];
    this.decos = [];
    this.images = [];
    this.imageIds = new Map();
    this.replaced = 0;
    this.notes = new Set();
    this.resolve = null;
    this.newPage();
  }
  get width() {
    return this.right - this.left;
  }
  // ---------- pages ----------
  newPage() {
    const p = { width: this.W, height: this.H, bg: [], ops: [], links: [] };
    if (this.paper) p.bg.push({ t: "rect", x: 0, y: 0, w: this.W, h: this.H, fill: this.paper });
    this.pages.push(p);
    this.page = p;
    this.y = this.top;
    this.fresh = true;
  }
  /** Start a new page unless `h` points fit below the cursor (or the page is still empty). */
  need(h) {
    if (this.y + h > this.bottom + 0.01 && !this.fresh) this.newPage();
  }
  get bodyHeight() {
    return this.bottom - this.top;
  }
  /** Draw the active decorations (callout fills, quote bars, code backgrounds) beside a vertical span. */
  decorate(y0, y1) {
    for (const d of this.decos) {
      // spans overlap by half a point, so anti-aliased edges leave no seams between lines
      if (d.kind === "fill") this.page.bg.push({ t: "rect", x: d.x0, y: this.H - y1, w: d.x1 - d.x0, h: y1 - y0 + 0.5, fill: d.color });
      else if (d.kind === "bar") this.page.bg.push({ t: "rect", x: d.x0, y: this.H - y1, w: 2, h: y1 - y0 + 0.5, fill: d.color });
    }
  }
  /** Vertical space (dropped at a page break). */
  gap(h) {
    if (h <= 0) return;
    if (this.y + h > this.bottom) {
      this.newPage();
      return;
    }
    this.decorate(this.y, this.y + h);
    this.y += h;
  }
  within(deco, fn, pad = 0) {
    this.decos.push(deco);
    try {
      if (pad) this.gap(pad);
      fn();
      if (pad) this.gap(pad);
    } finally {
      this.decos.pop();
    }
  }
  // ---------- primitives (top-down y) ----------
  text(x, baseline, str, font, size, color) {
    if (!str) return;
    this.page.ops.push({ t: "text", x, y: this.H - baseline, font, size, color, text: str });
    this.fresh = false;
  }
  rect(x, top, w, h, { fill = null, stroke = null, lw = 0.5, bg = false } = {}) {
    (bg ? this.page.bg : this.page.ops).push({ t: "rect", x, y: this.H - top - h, w, h, fill, stroke, lw });
    this.fresh = false;
  }
  hline(x1, x2, y, color, lw = 0.5) {
    this.page.ops.push({ t: "line", x1, y1: this.H - y, x2, y2: this.H - y, color, lw });
    this.fresh = false;
  }
  map(s) {
    const r = mapText(s);
    if (r.replaced) this.replaced += r.replaced;
    return r.text;
  }
  // ---------- rich text ----------
  /** Inline Markdown-ish text (bold, italic, code, strike, links, tokens) -> runs. */
  runs(text, base = {}) {
    const size = base.size ?? SIZES.body;
    const color = base.color ?? this.c.ink;
    const out = [];
    const walk = (nodes, st) => {
      for (const n of nodes) {
        if (!n) continue;
        if (n.t === "text") out.push(this.run(n.v, st));
        else if (n.t === "code") out.push(this.run(n.v, { ...st, mono: true, code: true, size: st.size * 0.92 }));
        else if (n.t === "inline") {
          let v = null;
          try {
            v = this.resolve?.(n) ?? null;
          } catch {
            v = null;
          }
          if (n.kind === "img") v = `[${n.args?.[3] || "Image"}]`;
          out.push(this.run(String(v ?? tokenFallback(n) ?? ""), st));
        } else if (n.t === "b") walk(n.children ?? [], { ...st, b: true });
        else if (n.t === "i") walk(n.children ?? [], { ...st, i: true });
        else if (n.t === "s") walk(n.children ?? [], { ...st, strike: true });
        else if (n.t === "link") {
          const uri = n.ref ? null : safeUri(n.href);
          walk(n.children ?? [], uri ? { ...st, href: uri, color: this.c.link, under: true } : st);
        } else if (Array.isArray(n.children)) walk(n.children, st);
      }
    };
    let nodes;
    try {
      nodes = parseInline(String(text ?? ""));
    } catch {
      nodes = [{ t: "text", v: String(text ?? "") }];
    }
    walk(nodes, { size, color, b: !!base.b, i: !!base.i, mono: !!base.mono, strike: !!base.strike });
    return out;
  }
  /** One run of plain text in a style. */
  run(text, st = {}) {
    const size = st.size ?? SIZES.body;
    return { text: this.map(text), font: fontOf(st), size, color: st.color ?? this.c.ink, strike: !!st.strike, under: !!st.under, href: st.href ?? null, code: !!st.code };
  }
  /**
   * Wrap runs into lines no wider than maxW. "\n" breaks a line; words longer than a line break between characters.
   * `pre` keeps leading spaces (code). Returns [{ frags: [{ text, x, w, run }], size }].
   */
  wrap(runs, maxW, { pre = false } = {}) {
    maxW = Math.max(maxW, 4);
    const lines = [];
    let cur = [];
    let x = 0;
    let size = 0;
    const flush = () => {
      while (cur.length) {
        const f = cur[cur.length - 1];
        const t = f.text.replace(/\s+$/, "");
        if (t === f.text) break;
        if (!t) {
          cur.pop();
          continue;
        }
        f.text = t;
        f.w = textWidth(t, f.run.font, f.run.size);
        break;
      }
      lines.push({ frags: cur, size: size || runs[0]?.size || SIZES.body });
      cur = [];
      x = 0;
      size = 0;
    };
    const add = (text, run, w) => {
      const last = cur[cur.length - 1];
      if (last && last.run === run) {
        last.text += text;
        last.w += w;
      } else cur.push({ text, x, w, run });
      x += w;
      size = Math.max(size, run.size);
    };
    for (const run of runs) {
      const parts = String(run.text).split("\n");
      parts.forEach((part, pi) => {
        if (pi > 0) flush();
        for (const piece of part.match(/\s+|\S+/g) ?? []) {
          const w = textWidth(piece, run.font, run.size);
          if (/^\s/.test(piece)) {
            if (!cur.length && !pre) continue;
            if (pre && x + w > maxW) {
              let rest = piece;
              while (rest) {
                const n = this.fit(rest, run, maxW - x, x === 0);
                if (!n) {
                  flush();
                  continue;
                }
                add(rest.slice(0, n), run, textWidth(rest.slice(0, n), run.font, run.size));
                rest = rest.slice(n);
                if (rest) flush();
              }
              continue;
            }
            add(piece, run, w);
            continue;
          }
          if (x + w <= maxW) {
            add(piece, run, w);
            continue;
          }
          if (w <= maxW) {
            flush();
            add(piece, run, w);
            continue;
          }
          let rest = piece;
          while (rest) {
            const n = this.fit(rest, run, maxW - x, x === 0);
            if (!n) {
              flush();
              continue;
            }
            const part2 = rest.slice(0, n);
            add(part2, run, textWidth(part2, run.font, run.size));
            rest = rest.slice(n);
            if (rest) flush();
          }
        }
      });
    }
    if (cur.length || !lines.length) flush();
    return lines;
  }
  /** How many characters of `s` fit in `room` (at least one when `force`). */
  fit(s, run, room, force) {
    const chars = [...s];
    let w = 0;
    let n = 0;
    for (const ch of chars) {
      const cw = textWidth(ch, run.font, run.size);
      if (w + cw > room) break;
      w += cw;
      n += ch.length;
    }
    return n === 0 && force ? chars[0].length : n;
  }
  /** Draw one wrapped line with its top at `top`; returns nothing. */
  drawLine(line, x0, top, lh) {
    const base = top + (lh - line.size * 1.2) / 2 + line.size * 0.95;
    for (const f of line.frags) {
      if (!f.text) continue;
      const r = f.run;
      const x = x0 + f.x;
      if (r.code) this.rect(x - 1, base - r.size * 0.85, f.w + 2, r.size * 1.12, { fill: this.c.code });
      this.text(x, base, f.text, r.font, r.size, r.color);
      if (r.strike) this.hline(x, x + f.w, base - r.size * 0.3, r.color, Math.max(0.4, r.size / 18));
      if (r.under) this.hline(x, x + f.w, base + r.size * 0.12, r.color, Math.max(0.4, r.size / 20));
      if (r.href) this.page.links.push({ x, y: this.H - (base + r.size * 0.25), w: f.w, h: r.size * 1.1, uri: r.href });
    }
    return base;
  }
  /**
   * A paragraph of runs at indent `x` (absolute) and width `w`. `marker(base, top)` draws a list marker beside the
   * first line once its page is known. `lineHeight` multiplies the font size.
   */
  paragraph(runs, { x = this.left, w = this.width, marker = null, pre = false, lineHeight = LH, keep = 0 } = {}) {
    const lines = this.wrap(runs, w, { pre });
    lines.forEach((line, i) => {
      const lh = line.size * lineHeight;
      this.need(i === 0 ? lh + keep : lh);
      this.decorate(this.y, this.y + lh);
      const base = this.drawLine(line, x, this.y, lh);
      if (i === 0 && marker) marker(base, this.y, line.size);
      this.y += lh;
      this.fresh = false;
    });
    return lines.length;
  }
  // ---------- document parts ----------
  title(text) {
    const runs = [this.run(text || "Untitled", { b: true, size: SIZES.title })];
    this.paragraph(runs, { lineHeight: 1.25 });
    this.gap(8);
  }
  subtitle(text) {
    this.paragraph([this.run(text, { size: SIZES.small + 1, color: this.c.muted })]);
    this.gap(6);
  }
  /** Row properties: a two-column table (label | value). */
  properties(pairs) {
    if (!pairs?.length) return;
    this.table({
      rows: pairs.map(([k, v]) => ({ cells: [[this.run(k, { size: 9, color: this.c.muted })], [this.run(v, { size: 9 })]] })),
      widths: "fit",
      noFill: true
    });
    this.gap(10);
  }
  placeholder(label, x, w) {
    this.within({ kind: "fill", x0: x, x1: x + w, color: this.c.soft }, () => {
      this.paragraph([this.run(label, { i: true, size: 9, color: this.c.muted })], { x: x + 8, w: w - 16 });
    }, 5);
  }
  // ---------- tables ----------
  /**
   * A grid of cells. spec: { rows: [{ cells: [runs], header? }], x?, w?, align?: ["left"|"right"], size? (for line
   * height), widths?: "fit" | [pt] }. Header rows repeat at the top of each new page; rows taller than the room left
   * move to the next page, and rows taller than a whole page are split between pages (nothing is clipped).
   */
  table(spec) {
    const x0 = spec.x ?? this.left;
    const maxW = spec.w ?? this.right - x0;
    const rows = spec.rows.filter((r) => r && Array.isArray(r.cells));
    if (!rows.length) return;
    const n = Math.max(...rows.map((r) => r.cells.length));
    if (!n) return;
    const pad = 4;
    const widths = Array.isArray(spec.widths) ? spec.widths : this.colWidths(rows, n, maxW, pad, spec.widths === "fit");
    const prepared = rows.map((r) => {
      const cells = Array.from({ length: n }, (_, c) => this.wrap(r.cells[c] ?? [], widths[c] - 2 * pad));
      const lh = Math.max(...cells.flat().map((l) => l.size), 6) * 1.3;
      return { header: !!r.header, cells, lh, lines: Math.max(...cells.map((l) => l.length)) };
    });
    const heads = prepared.filter((r) => r.header);
    const headH = heads.reduce((a, r) => a + r.lines * r.lh + 2 * pad, 0);
    const drawSeg = (r, from, to) => {
      const h = (to - from) * r.lh + 2 * pad;
      this.decorate(this.y, this.y + h);
      let x = x0;
      for (let c = 0; c < n; c++) {
        if (r.header && !spec.noFill) this.rect(x, this.y, widths[c], h, { fill: this.c.soft, bg: true });
        this.rect(x, this.y, widths[c], h, { stroke: this.c.border, lw: 0.5 });
        const lines = r.cells[c].slice(from, to);
        lines.forEach((line, i) => {
          const off = spec.align?.[c] === "right" ? widths[c] - 2 * pad - line.frags.reduce((a, f) => Math.max(a, f.x + f.w), 0) : 0;
          this.drawLine(line, x + pad + Math.max(0, off), this.y + pad + i * r.lh, r.lh);
        });
        x += widths[c];
      }
      this.y += h;
      this.fresh = false;
    };
    const drawHeads = () => {
      for (const r of heads) drawSeg(r, 0, r.lines);
    };
    let started = false;
    for (const r of prepared) {
      if (r.header && started) continue;
      if (!r.header) started = true;
      let start = 0;
      let top = this.fresh; // at the top of a page (after any repeated header): draw here whatever happens
      for (;;) {
        const avail = this.bottom - this.y;
        const left = r.lines - start;
        const h = left * r.lh + 2 * pad;
        if (h <= avail + 0.01 || (top && left <= 1)) {
          drawSeg(r, start, r.lines);
          break;
        }
        const fit = Math.floor((avail - 2 * pad) / r.lh);
        // a row that fits on a whole page moves there instead of splitting
        if (!top && (fit < 1 || (start === 0 && h <= this.bodyHeight - (r.header ? 0 : headH)))) {
          this.newPage();
          if (!r.header) drawHeads();
          top = true;
          continue;
        }
        const k = Math.max(1, fit);
        drawSeg(r, start, start + k);
        start += k;
        if (start >= r.lines) break;
        this.newPage();
        if (!r.header) drawHeads();
        top = true;
      }
    }
  }
  /** Column widths: natural text widths when they fit, else minimum (longest word) plus a share of the rest. */
  colWidths(rows, n, maxW, pad, fit = false) {
    const nat = Array(n).fill(0);
    const word = Array(n).fill(0);
    for (const r of rows) {
      for (let c = 0; c < n; c++) {
        let line = 0;
        for (const run of r.cells[c] ?? []) {
          for (const [i, seg] of String(run.text).split("\n").entries()) {
            if (i) line = 0;
            line += textWidth(seg, run.font, run.size);
            nat[c] = Math.max(nat[c], line);
            for (const wd of seg.split(/\s+/)) word[c] = Math.max(word[c], Math.min(textWidth(wd, run.font, run.size), 90));
          }
        }
      }
    }
    const natW = nat.map((v) => Math.min(v, 260) + 2 * pad + 1);
    const minW = word.map((v) => Math.max(v + 2 * pad + 1, 22));
    const sumNat = natW.reduce((a, b) => a + b, 0);
    if (sumNat <= maxW) {
      if (fit) return natW;
      const extra = (maxW - sumNat) / n;
      return natW.map((v) => v + extra);
    }
    const sumMin = minW.reduce((a, b) => a + b, 0);
    if (sumMin <= maxW) {
      const rest = maxW - sumMin;
      const want = natW.map((v, i) => Math.max(0, v - minW[i]));
      const sw = want.reduce((a, b) => a + b, 0) || 1;
      return minW.map((v, i) => v + (rest * want[i]) / sw);
    }
    // too many columns even at their minimum: share the width (cells wrap between characters)
    return minW.map((v) => (v / sumMin) * maxW);
  }
  /** The widest a table's columns want at `size` (natural, minimum): used to choose landscape and font size. */
  static tableWants(columns, rows, size) {
    let nat = 0;
    let min = 0;
    for (let c = 0; c < columns.length; c++) {
      let n = textWidth(mapText(columns[c]).text, "bold", size);
      let m = 0;
      for (const v of [columns[c], ...rows.map((r) => r[c] ?? "")]) {
        const t = mapText(v).text;
        n = Math.max(n, Math.min(260, textWidth(t, "regular", size)));
        for (const wd of t.split(/\s+/)) m = Math.max(m, Math.min(90, textWidth(wd, "regular", size)));
      }
      nat += n + 9;
      min += Math.max(m + 9, 22);
    }
    return { nat, min };
  }
  /** A data table: header labels + text rows. Shrinks the font (down to 6 pt) before cells start to wrap hard. */
  dataTable({ columns, rows, align = [], x = this.left, w = this.right - x, size = 9 }) {
    let s = size;
    while (s > 6 && Layout.tableWants(columns, rows, s).min > w) s -= 0.5;
    if (s < size) this.notes.add(`Small print: a wide table was set at ${s} pt to fit the page.`);
    this.table({
      x,
      w,
      align,
      rows: [
        { header: true, cells: columns.map((c) => [this.run(c, { b: true, size: s })]) },
        ...rows.map((r) => ({ cells: columns.map((_, i) => [this.run(r[i] ?? "", { size: s })]) }))
      ]
    });
  }
  // ---------- images ----------
  imageFor(src) {
    if (this.imageIds.has(src)) return this.imageIds.get(src);
    let hit = null;
    const m = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(src ?? ""));
    if (m) {
      try {
        const bin = atob(m[2].replace(/\s+/g, ""));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const id = `img${this.images.length + 1}`;
        if (m[1].toLowerCase() === "png") {
          const p = parsePng(bytes);
          if (p) hit = { id, kind: "png", ...p, source: bytes, mime: "image/png" };
        } else {
          const j = parseJpeg(bytes);
          if (j) hit = { id, kind: "jpeg", ...j, data: bytes, source: bytes, mime: "image/jpeg" };
        }
        if (hit) this.images.push(hit);
      } catch {
        hit = null;
      }
    }
    this.imageIds.set(src, hit);
    return hit;
  }
  image(b, x, w) {
    const im = this.imageFor(b.src);
    const caption = String(b.caption ?? "").trim();
    if (!im) {
      const kind = /^data:image\/([a-z+]+)/i.exec(String(b.src ?? ""))?.[1]?.toUpperCase() ?? (b.src ? "linked" : "empty");
      this.notes.add("Some images are shown as placeholders (only embedded JPEG and plain PNG images without transparency are drawn).");
      this.placeholder(`Image (${kind === "SVG+XML" ? "SVG" : kind})${caption ? `: ${caption}` : ""}`, x, w);
      return;
    }
    const px = /^(\d+(?:\.\d+)?)px$/.exec(String(b.width ?? ""));
    let iw = px ? Number(px[1]) * 0.75 : im.width * 0.75;
    let ih = (iw * im.height) / im.width;
    if (iw > w) {
      ih *= w / iw;
      iw = w;
    }
    const maxH = this.bodyHeight * 0.92;
    if (ih > maxH) {
      iw *= maxH / ih;
      ih = maxH;
    }
    this.need(ih);
    const ix = b.align === "center" ? x + (w - iw) / 2 : b.align === "right" ? x + w - iw : x;
    this.decorate(this.y, this.y + ih);
    this.page.ops.push({ t: "image", id: im.id, x: ix, y: this.H - this.y - ih, w: iw, h: ih });
    this.fresh = false;
    this.y += ih;
    if (caption) {
      this.gap(3);
      this.paragraph(this.runs(caption, { i: true, size: 9, color: this.c.muted }), { x, w });
    }
  }
  // ---------- blocks ----------
  blocks(list, ctx = {}, depth = 0, indent = 0) {
    if (ctx.resolve) this.resolve = ctx.resolve;
    if (!Array.isArray(list)) return;
    if (depth >= MAX_DEPTH) list = flattenBlocks(list);
    const nums = numbering(list);
    for (const b of list) {
      if (!isObj(b)) continue;
      try {
        this.block(b, ctx, depth, indent, nums, list);
      } catch (e) {
        this.notes.add("A block could not be laid out and was skipped.");
      }
    }
  }
  block(b, ctx, depth, indent, nums, siblings) {
    const ind = Math.min(indent, this.width * 0.5);
    const x = this.left + ind;
    const w = this.right - x;
    const kids = () => {
      if (Array.isArray(b.children) && b.children.length && b.type !== "columns") this.blocks(b.children, ctx, depth + 1, indent + INDENT);
    };
    const s = SIZES.body;
    const markerAt = (txt, font = "regular", color = this.c.ink) => (base, _top, size) => {
      const t = this.map(txt);
      this.text(x + 12 - textWidth(t, font, size) - 2, base, t, font, size, color);
    };
    switch (b.type) {
      case "p":
        if (!String(b.text ?? "").trim() && !b.children?.length) {
          this.gap(s * 0.9);
          break;
        }
        this.paragraph(this.runs(b.text), { x, w });
        this.gap(4);
        kids();
        break;
      case "h1":
      case "h2":
      case "h3":
      case "h4": {
        const size = SIZES[b.type];
        this.gap({ h1: 12, h2: 10, h3: 8, h4: 6 }[b.type]);
        this.paragraph(this.runs(b.text, { b: true, size }), { x, w, lineHeight: 1.3, keep: s * 2.8 });
        this.gap(4);
        kids();
        break;
      }
      case "bullet":
        this.paragraph(this.runs(b.text), { x: x + 14, w: w - 14, marker: (base, top, size) => this.text(x + 3, base, "\u2022", "regular", size, this.c.ink) });
        this.gap(2);
        kids();
        break;
      case "numbered":
        this.paragraph(this.runs(b.text), { x: x + 14, w: w - 14, marker: markerAt(`${nums.get(b.id) ?? 1}.`) });
        this.gap(2);
        kids();
        break;
      case "todo": {
        const checked = !!b.checked;
        this.paragraph(this.runs(b.text, checked ? { color: this.c.muted, strike: true } : {}), {
          x: x + 14, w: w - 14,
          marker: (base, top, size) => {
            const bx = x + 1;
            const by = base - size * 0.72;
            const sz = size * 0.78;
            this.rect(bx, by, sz, sz, { stroke: this.c.ink, lw: 0.7, fill: checked ? this.c.soft : null });
            if (checked) this.page.ops.push({ t: "poly", pts: [[bx + sz * 0.2, this.H - (by + sz * 0.5)], [bx + sz * 0.42, this.H - (by + sz * 0.75)], [bx + sz * 0.82, this.H - (by + sz * 0.22)]], stroke: this.c.ink, lw: 1.1 });
          }
        });
        this.gap(2);
        kids();
        break;
      }
      case "toggle":
        this.paragraph(this.runs(b.text), {
          x: x + 14, w: w - 14,
          marker: (base, top, size) => {
            const t = size * 0.55;
            const cx = x + 2;
            const cy = base - size * 0.32;
            this.page.ops.push({ t: "poly", pts: [[cx, this.H - (cy - t / 2)], [cx + t, this.H - (cy - t / 2)], [cx + t / 2, this.H - (cy + t / 2)]], fill: this.c.muted });
          }
        });
        this.gap(2);
        kids();
        break;
      case "quote":
        this.within({ kind: "bar", x0: x, color: this.c.border }, () => {
          this.paragraph(this.runs(b.text, { i: false }), { x: x + 12, w: w - 12 });
          if (b.children?.length) this.blocks(b.children, ctx, depth + 1, indent + 12);
        });
        this.gap(4);
        break;
      case "callout": {
        const icon = typeof b.icon === "string" && !b.icon.startsWith("icon:") ? mapText(b.icon) : null;
        const iconText = icon && !icon.replaced && icon.text.trim() ? icon.text.trim() : "";
        const iw = iconText ? textWidth(iconText, "regular", s) + 6 : 0;
        this.within({ kind: "fill", x0: x, x1: this.right, color: this.c.soft }, () => {
          this.paragraph(this.runs(b.text), {
            x: x + 10 + iw, w: w - 20 - iw,
            marker: iconText ? (base, top, size) => this.text(x + 10, base, iconText, "regular", size, this.c.ink) : null
          });
          if (b.children?.length) this.blocks(b.children, ctx, depth + 1, indent + 10 + iw);
        }, 6);
        this.gap(4);
        break;
      }
      case "code":
      case "math": {
        const label = b.type === "math" ? "Math (LaTeX)" : b.lang && b.lang !== "plain" ? String(b.lang) : "";
        this.within({ kind: "fill", x0: x, x1: this.right, color: this.c.code }, () => {
          if (label) this.paragraph([this.run(label, { size: 7.5, color: this.c.muted })], { x: x + 8, w: w - 16 });
          this.paragraph([this.run(String(b.text ?? ""), { mono: true, size: SIZES.code })], { x: x + 8, w: w - 16, pre: true, lineHeight: 1.3 });
        }, 5);
        this.gap(5);
        break;
      }
      case "divider":
        this.gap(6);
        this.need(1);
        this.hline(x, this.right, this.y, this.c.border, 0.75);
        this.gap(7);
        break;
      case "table": {
        const cells = Array.isArray(b.cells) ? b.cells : [];
        const header = b.headerRow ?? b.header ?? false;
        this.table({
          x, w,
          rows: cells.filter(Array.isArray).map((r, ri) => ({
            header: header && ri === 0,
            cells: r.map((c, ci) => this.runs(String(c ?? ""), { size: 9.5, b: (header && ri === 0) || (b.headerCol && ci === 0) }))
          }))
        });
        this.gap(8);
        break;
      }
      case "columns":
        for (const col of Array.isArray(b.children) ? b.children : []) this.blocks(col?.children ?? [], ctx, depth + 1, indent);
        break;
      case "column":
        this.blocks(b.children ?? [], ctx, depth + 1, indent);
        break;
      case "image":
        this.image(b, x, w);
        this.gap(6);
        break;
      case "icon": {
        const t = b.icon ? iconFallback(iconArgOf(b.icon) ?? "") : "";
        if (t) {
          this.paragraph([this.run(t, { size: Math.min(40, Math.max(10, Number(b.size) / 4 || 16)), color: this.c.muted })], { x, w });
          this.gap(4);
        }
        break;
      }
      case "bookmark": {
        if (!b.url) break;
        const uri = safeUri(b.url);
        this.within({ kind: "bar", x0: x, color: this.c.border }, () => {
          this.paragraph([this.run(b.title || b.url, { b: true, color: uri ? this.c.link : this.c.ink, href: uri, under: !!uri })], { x: x + 10, w: w - 10 });
          if (b.title) this.paragraph([this.run(b.url, { size: 8, color: this.c.muted })], { x: x + 10, w: w - 10 });
        });
        this.gap(6);
        break;
      }
      case "page":
        this.paragraph([this.run("\u2192 ", { color: this.c.muted }), this.run(ctx.pageTitle?.(b.ref) ?? "Untitled", { under: true })], { x, w });
        this.gap(4);
        break;
      case "synced":
        if (depth < 8) this.blocks((ctx.syncBlocks?.(b.ref) ?? []).filter((x2) => x2?.type !== "synced"), ctx, depth + 1, indent);
        break;
      case "toc": {
        const entries = tocEntries(ctx.allBlocks ?? siblings);
        if (!entries.length) break;
        this.paragraph([this.run("Contents", { b: true, size: 9, color: this.c.muted })], { x, w });
        for (const e of entries) this.paragraph(this.runs(e.text, { size: 9.5 }), { x: x + (e.level - 1) * 12, w: w - (e.level - 1) * 12 });
        this.gap(6);
        break;
      }
      case "breadcrumb": {
        const t = ctx.breadcrumb?.();
        if (t) {
          this.paragraph([this.run(t, { size: 8.5, color: this.c.muted })], { x, w });
          this.gap(4);
        }
        break;
      }
      case "dbview": {
        const t = ctx.viewTable?.(b);
        if (t && t.columns?.length) {
          this.paragraph([this.run(t.title || "Database view", { b: true, size: 10 })], { x, w, keep: 30 });
          this.gap(3);
          this.dataTable({ columns: t.columns, rows: t.rows, align: t.align, x, w, size: 8.5 });
          if (t.more) this.paragraph([this.run(t.more, { size: 8, color: this.c.muted })], { x, w });
          this.gap(8);
        } else {
          this.placeholder(`Database view${t?.title ? `: ${t.title}` : ""}`, x, w);
          this.gap(6);
        }
        break;
      }
      case "preview":
        this.placeholder(ctx.previewText?.(b) ?? "Record preview", x, w);
        this.gap(6);
        break;
      case "chart":
      case "plot":
      case "flow":
      case "graph":
      case "pivot": {
        const name = { chart: "Chart", plot: "Plot", flow: "Flow diagram", graph: "Graph", pivot: "Pivot table" }[b.type];
        const desc = [b.title, b.t, b.caption, b.name].find((v) => typeof v === "string" && v.trim());
        this.notes.add("Charts, plots, flow diagrams, graphs and pivot tables are shown as labelled placeholders.");
        this.placeholder(`${name}${desc ? `: ${desc.trim().slice(0, 200)}` : ""} (not drawn in this export)`, x, w);
        this.gap(6);
        break;
      }
      default:
        kids();
    }
  }
  // ---------- finish ----------
  /** Page numbers ("n / N") and the running title, then the document for writer.buildPdf / raster.js. */
  finish() {
    const N = this.pages.length;
    const head = this.o.fileTitle ? mapText(this.o.fileTitle).text : "";
    this.pages.forEach((p, i) => {
      const label = `${i + 1} / ${N}`;
      const size = 8;
      const fy = Math.max(this.marginBottomPt / 2 - 3, 10);
      p.ops.push({ t: "text", x: (this.W - textWidth(label, "regular", size)) / 2, y: fy, font: "regular", size, color: this.c.muted, text: label });
      if (head && i > 0) {
        let t = head;
        const maxW = this.right - this.left;
        while (t && textWidth(t, "regular", size) > maxW) t = t.slice(0, -2);
        if (t !== head) t = `${t.slice(0, -1)}\u2026`;
        p.ops.push({ t: "text", x: this.left, y: this.H - Math.max(this.marginTopPt / 2 + 3, 14), font: "regular", size, color: this.c.muted, text: t });
      }
    });
    if (this.replaced) this.notes.add(`${this.replaced} character${this.replaced === 1 ? "" : "s"} this PDF can't show ${this.replaced === 1 ? "was" : "were"} replaced with “?”.`);
    return {
      doc: { pages: this.pages.map((p) => ({ width: p.width, height: p.height, ops: [...p.bg, ...p.ops], links: p.links })), images: this.images, title: this.o.fileTitle },
      notes: [...this.notes]
    };
  }
}
