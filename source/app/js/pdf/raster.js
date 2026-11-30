// Canvas backend for the PDF layout (layout.js): draws the same page ops onto a canvas, one PNG or JPEG per page.
// Browser only (OffscreenCanvas, or a <canvas> element); without either, renderPages rejects with a clear message.
//
// Positions come from the layout, which measures with the standard PDF font widths (writer.js). Text is drawn in a
// Helvetica/Arial-like sans and a Courier-like mono at those positions, each run squeezed or stretched (within
// 80-125 %) to its measured width, so lines wrap and align exactly as in the PDF; glyph shapes differ slightly.
//
// opts: { scale: 1 | 2 | 3 (1 = 96 dpi, CSS pixels; 2 = 192 dpi; 3 = 288 dpi), jpeg: boolean, quality: 0.5..1 (JPEG only) }.
import { textWidth } from "./writer.js";

const SANS = "Helvetica, Arial, \"Liberation Sans\", \"Nimbus Sans\", sans-serif";
const MONO = "\"Courier New\", Courier, \"Liberation Mono\", \"Nimbus Mono PS\", monospace";
const CSS_FONT = {
  regular: ["normal", "400", SANS],
  bold: ["normal", "700", SANS],
  italic: ["italic", "400", SANS],
  boldItalic: ["italic", "700", SANS],
  mono: ["normal", "400", MONO],
  monoBold: ["normal", "700", MONO]
};
const MAX_SIDE = 16384;

/** True when this environment can draw pages (OffscreenCanvas or a DOM canvas). */
export const rasterAvailable = () => typeof OffscreenCanvas === "function" || (typeof document !== "undefined" && typeof document.createElement === "function");
const css = (c) => `rgb(${(Array.isArray(c) ? c : [0, 0, 0]).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(",")})`;
const makeCanvas = (w, h) => {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};
const toBlob = (canvas, type, quality) => {
  if (typeof canvas.convertToBlob === "function") return canvas.convertToBlob({ type, quality });
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("The page image could not be made."))), type, quality));
};
const scaleOf = (s) => ([1, 2, 3].includes(Number(s)) ? Number(s) : 1);

/** Draw one page's ops on a 2D context, `k` pixels per point. `bitmaps`: image id -> drawable. */
export function drawPage(g, page, k, bitmaps = new Map()) {
  const H = page.height;
  const Y = (y) => (H - y) * k;
  for (const op of page.ops ?? []) {
    if (!op) continue;
    if (op.t === "rect") {
      if (op.fill) {
        g.fillStyle = css(op.fill);
        g.fillRect(op.x * k, Y(op.y + op.h), op.w * k, op.h * k);
      }
      if (op.stroke) {
        g.strokeStyle = css(op.stroke);
        g.lineWidth = (op.lw ?? 0.5) * k;
        g.strokeRect(op.x * k, Y(op.y + op.h), op.w * k, op.h * k);
      }
    } else if (op.t === "line") {
      g.strokeStyle = css(op.color);
      g.lineWidth = (op.lw ?? 0.5) * k;
      g.beginPath();
      g.moveTo(op.x1 * k, Y(op.y1));
      g.lineTo(op.x2 * k, Y(op.y2));
      g.stroke();
    } else if (op.t === "poly") {
      const pts = (op.pts ?? []).filter((p) => Array.isArray(p) && p.length === 2);
      if (pts.length < 2) continue;
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x * k, Y(y)) : g.moveTo(x * k, Y(y))));
      if (op.close || op.fill) g.closePath();
      if (op.fill) {
        g.fillStyle = css(op.fill);
        g.fill();
      }
      if (op.stroke) {
        g.strokeStyle = css(op.stroke);
        g.lineWidth = (op.lw ?? 0.5) * k;
        g.lineCap = "round";
        g.lineJoin = "round";
        g.stroke();
      }
    } else if (op.t === "text") {
      if (!op.text) continue;
      const [style, weight, family] = CSS_FONT[op.font] ?? CSS_FONT.regular;
      g.font = `${style} ${weight} ${(op.size ?? 10) * k}px ${family}`;
      g.fillStyle = css(op.color);
      g.textBaseline = "alphabetic";
      const want = textWidth(op.text, op.font, op.size ?? 10) * k;
      const got = g.measureText(op.text).width;
      const sx = got > 0 ? Math.min(1.25, Math.max(0.8, want / got)) : 1;
      g.save();
      g.translate(op.x * k, Y(op.y));
      g.scale(sx, 1);
      g.fillText(op.text, 0, 0);
      g.restore();
    } else if (op.t === "image") {
      const bm = bitmaps.get(op.id);
      if (bm) g.drawImage(bm, op.x * k, Y(op.y + op.h), op.w * k, op.h * k);
    }
  }
}

/** One image Blob per page of a layout document. Rejects where no canvas exists. */
export async function renderPages(doc, opts = {}) {
  if (!rasterAvailable()) throw new Error("Image export is not available here (no canvas).");
  const k = (96 / 72) * scaleOf(opts.scale);
  const jpeg = opts.jpeg === true;
  const type = jpeg ? "image/jpeg" : "image/png";
  const quality = jpeg ? Math.min(1, Math.max(0.5, Number(opts.quality) || 0.92)) : undefined;
  const bitmaps = new Map();
  for (const im of doc?.images ?? []) {
    try {
      if (typeof createImageBitmap === "function" && im?.source) bitmaps.set(im.id, await createImageBitmap(new Blob([im.source], { type: im.mime || "image/png" })));
    } catch {
      // drawn without that image
    }
  }
  const out = [];
  for (const page of doc?.pages ?? []) {
    const w = Math.min(MAX_SIDE, Math.max(1, Math.round(page.width * k)));
    const h = Math.min(MAX_SIDE, Math.max(1, Math.round(page.height * k)));
    const canvas = makeCanvas(w, h);
    const g = canvas.getContext("2d");
    if (!g) throw new Error("Image export is not available here (no 2D canvas).");
    g.fillStyle = "#ffffff"; // under a transparent paper colour too (JPEG has no transparency)
    g.fillRect(0, 0, w, h);
    drawPage(g, page, k, bitmaps);
    out.push(await toBlob(canvas, type, quality));
  }
  for (const bm of bitmaps.values()) bm?.close?.();
  return out;
}
