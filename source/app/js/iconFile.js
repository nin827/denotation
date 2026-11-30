// Uploaded image icons for pages and database rows. Pure (no DOM), so Node tests can import it.
// Shape: page.iconFile / row.iconFile = { src, name, size, width, height, type }
//   src            a small data:image display copy (png / jpeg / webp / gif; never SVG)
//   name           the original file name (one line)
//   size           the original file size in bytes
//   width, height  the ORIGINAL resolution in pixels
//   type           the original MIME type
//   file           optional "file:<id>": the original in files/ (src stays the preview)
export const ICON_MAX_SIDE = 256; // the display copy is at most this many pixels on its longest side
export const ICON_MAX_SRC = 61440; // ... and its data URL at most 60 KB
export const ICON_MAX_NAME = 120;
const SRC_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_DIM = 1e6;
const MAX_BYTES = 2 ** 40;

const oneLine = (v, max) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const uint = (v, max) => (Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null);

/** True for a data URL this feature accepts as a display copy. */
export const isIconSrc = (s) => typeof s === "string" && s.length <= ICON_MAX_SRC && SRC_RE.test(s);

/** A clean copy of an iconFile value, or null when it is not valid (SVG, other schemes, too big, bad numbers). */
export function cleanIconFile(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (!isIconSrc(v.src)) return null;
  const width = uint(v.width, MAX_DIM);
  const height = uint(v.height, MAX_DIM);
  const size = uint(v.size, MAX_BYTES);
  if (width === null || height === null || size === null) return null;
  const type = oneLine(v.type, 60).toLowerCase();
  if (type && !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type)) return null;
  const out = { src: v.src, name: oneLine(v.name, ICON_MAX_NAME), size, width, height, type };
  if (typeof v.file === "string" && /^file:[A-Za-z0-9-]{1,100}$/.test(v.file)) out.file = v.file; // the original in files/ (ticket 029)
  return out;
}

/** "34 KB", "1.2 MB", "512 B". */
export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

/** The reference line: "name · 34 KB · 512×512" (parts that are unknown are left out). */
export function iconFileLabel(f) {
  const c = cleanIconFile(f);
  if (!c) return "";
  return [c.name, formatBytes(c.size), c.width && c.height ? `${c.width}×${c.height}` : ""].filter(Boolean).join(" · ");
}

/** A short key that changes when the picture does (used by the sidebar's change detection). */
export const iconFileKey = (f) => (f && typeof f.src === "string" ? `${f.src.length}:${f.src.slice(-24)}` : "");
