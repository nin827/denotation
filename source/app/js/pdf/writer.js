// Minimal PDF 1.4 writer. Pure (no DOM): Node tests import it.
//
// Text uses the standard 14 fonts (Helvetica family and Courier) with WinAnsiEncoding, so nothing is embedded. Characters
// outside WinAnsi are mapped to a close ASCII / WinAnsi stand-in where there is one (accented Latin loses its accent,
// arrows become "->", ...) and to "?" otherwise. Width tables are the Adobe AFM widths of the standard fonts.
//
// A document is { pages: [{ width, height, ops, links }], images, title }. Coordinates are PDF points with the origin at
// the bottom-left. Ops (drawn in order):
//   { t: "rect", x, y, w, h, fill?: [r,g,b], stroke?: [r,g,b], lw? }      colours 0..1
//   { t: "line", x1, y1, x2, y2, color, lw? }
//   { t: "poly", pts: [[x,y]...], fill?, stroke?, lw?, close? }
//   { t: "text", x, y, font, size, color, text }                           font: a key of FONTS; y is the baseline
//   { t: "image", id, x, y, w, h }                                         id: an entry of `images`
// links: [{ x, y, w, h, uri }] (only http, https and mailto URIs are written).
// images: [{ id, kind: "jpeg", data, width, height, components } | { id, kind: "png", data (IDAT bytes), width, height, colors, palette? }]

export const PT_PER_MM = 72 / 25.4;
export const FONTS = {
  regular: "Helvetica",
  bold: "Helvetica-Bold",
  italic: "Helvetica-Oblique",
  boldItalic: "Helvetica-BoldOblique",
  mono: "Courier",
  monoBold: "Courier-Bold"
};
// AFM widths for WinAnsi codes 32..255 (units of 1/1000 em). Oblique faces share the upright widths; Courier is 600.
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const HELV_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
const widthTable = (font) => (font === "bold" || font === "boldItalic" ? HELV_BOLD : font === "mono" || font === "monoBold" ? null : HELV);

// ---------- WinAnsi ----------
// Unicode -> WinAnsi byte for 0x80..0x9F (the rest of 0x20..0xFF is Latin-1 itself).
const CP1252 = new Map([[0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f]]);
const BYTE_TO_UNI = new Map([...CP1252].map(([u, b]) => [b, u]));
// Stand-ins for common characters WinAnsi lacks.
const SUBST = {
  "\u2010": "-", "\u2011": "-", "\u2012": "\u2013", "\u2015": "\u2014", "\u2212": "-", "\u2043": "-",
  "\u2032": "'", "\u2033": "\"", "\u201b": "\u2018", "\u201f": "\u201c", "\u2035": "`",
  "\u2190": "<-", "\u2192": "->", "\u2194": "<->", "\u21d0": "<=", "\u21d2": "=>", "\u21d4": "<=>", "\u2191": "^", "\u2193": "v",
  "\u2264": "<=", "\u2265": ">=", "\u2260": "!=", "\u2248": "~", "\u2261": "=", "\u221e": "inf", "\u2211": "Sum", "\u221a": "sqrt",
  "\u2023": "\u2022", "\u25e6": "\u2022", "\u25aa": "\u2022", "\u25ab": "\u2022", "\u25cf": "\u2022", "\u25cb": "o", "\u2219": "\u00b7", "\u22c5": "\u00b7", "\u2027": "\u00b7",
  "\u25a0": "\u2022", "\u25a1": "[ ]", "\u2610": "[ ]", "\u2611": "[x]", "\u2612": "[x]", "\u2713": "v", "\u2714": "v", "\u2717": "x", "\u2718": "x",
  "\u2002": " ", "\u2003": " ", "\u2004": " ", "\u2005": " ", "\u2006": " ", "\u2007": " ", "\u2008": " ", "\u2009": " ", "\u200a": " ", "\u202f": " ", "\u205f": " ", "\u3000": " ",
  "\u2028": " ", "\u2029": " ", "\u0131": "i", "\u0141": "L", "\u0142": "l", "\u0110": "D", "\u0111": "d", "\u0126": "H", "\u0127": "h", "\u0138": "k",
  "\u0149": "'n", "\u014a": "N", "\u014b": "n", "\u0166": "T", "\u0167": "t", "\u0132": "IJ", "\u0133": "ij", "\u013f": "L", "\u0140": "l", "\u017f": "s",
  "\u0218": "S", "\u0219": "s", "\u021a": "T", "\u021b": "t", "\u2116": "No", "\u2103": "\u00b0C", "\u2109": "\u00b0F", "\u00a0": "\u00a0"
};
const DROP = /[\u0300-\u036f\u200b-\u200f\u2060-\u2064\ufe00-\ufe0f\ufeff\u00ad\u034f\u061c\u202a-\u202e\u2066-\u2069]/;
/** True when `ch` (one code unit or code point string) has a WinAnsi byte. */
const winByte = (cp) => (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) ? cp : CP1252.get(cp) ?? -1;
/**
 * Unicode text -> text made only of characters that have a WinAnsi byte (one character per output byte). Returns
 * { text, replaced } where `replaced` counts characters shown as "?". Line feeds stay, CR is dropped, tabs become 4 spaces,
 * other control characters a space.
 */
export function mapText(s) {
  let out = "";
  let replaced = 0;
  for (const ch of String(s ?? "").normalize("NFC")) {
    const cp = ch.codePointAt(0);
    if (DROP.test(ch)) continue;
    if (winByte(cp) >= 0) {
      out += ch;
      continue;
    }
    if (cp === 9) {
      out += "    ";
      continue;
    }
    if (cp === 10) {
      out += "\n"; // kept for the layout's line breaks (never written to a content stream)
      continue;
    }
    if (cp === 13) continue;
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) {
      out += " ";
      continue;
    }
    if (Object.hasOwn(SUBST, ch)) {
      out += SUBST[ch];
      continue;
    }
    // accented Latin (and other letters with combining marks): keep the base letters that WinAnsi has
    const base = ch.normalize("NFKD").replace(/[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g, "");
    if (base && base !== ch && [...base].every((c) => winByte(c.codePointAt(0)) >= 0)) {
      out += base;
      continue;
    }
    out += "?";
    replaced++;
  }
  return { text: out, replaced };
}
/** Mapped text (see mapText) -> WinAnsi bytes. Characters without a byte (should not happen after mapText) become "?". */
export function winAnsiBytes(s) {
  const out = [];
  for (const ch of String(s ?? "")) {
    const b = winByte(ch.codePointAt(0));
    out.push(b >= 0 ? b : 0x3f);
  }
  return out;
}
/** Width in points of mapped text in `font` (a key of FONTS) at `size`. */
export function textWidth(s, font = "regular", size = 10) {
  const tbl = widthTable(font);
  let w = 0;
  for (const ch of String(s ?? "")) {
    const b = winByte(ch.codePointAt(0));
    w += tbl ? (b >= 32 ? tbl[b - 32] : tbl[31]) || 278 : 600;
  }
  return (w * size) / 1000;
}
/** A PDF literal string for bytes (numbers 0..255): ( ) and \ escaped, anything outside printable ASCII as octal. */
export function pdfString(bytes) {
  let s = "(";
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += `\\${String.fromCharCode(b)}`;
    else if (b < 0x20 || b > 0x7e) s += `\\${(b & 0xff).toString(8).padStart(3, "0")}`;
    else s += String.fromCharCode(b);
  }
  return `${s})`;
}
/** A PDF text string (document info) for any Unicode text: UTF-16BE with a byte-order mark, as a hex string. */
export function pdfTextString(s) {
  let hex = "FEFF";
  const str = String(s ?? "");
  for (let i = 0; i < str.length; i++) hex += str.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}
/** Only http, https and mailto links become link annotations; returns the URI as ASCII, or null. */
export function safeUri(href) {
  const s = String(href ?? "").trim();
  if (!/^(https?:\/\/|mailto:)/i.test(s) || /[\u0000-\u001f\u007f]/.test(s) || s.length > 2000) return null;
  return s.replace(/[^\x21-\x7e]/g, (c) => encodeURIComponent(c));
}

// ---------- images ----------
/** Size and colour components of a baseline / progressive JPEG, or null when the bytes are not a readable JPEG. */
export function parseJpeg(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const m = bytes[i + 1];
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      const components = bytes[i + 9];
      if (!width || !height || ![1, 3, 4].includes(components)) return null;
      return { width, height, components };
    }
    if (m === 0xd9 || m === 0xda) return null;
    i += 2 + len;
  }
  return null;
}
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
/**
 * A PNG that PDF can show without decoding: 8-bit, not interlaced, greyscale / RGB / palette, no alpha channel.
 * Returns { width, height, colors, palette?, data (the zlib IDAT stream) } or null (alpha, 16-bit, interlaced, broken).
 */
export function parsePng(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!bytes || bytes.length < 33 || sig.some((v, i) => bytes[i] !== v)) return null;
  let i = 8;
  let head = null;
  let palette = null;
  const idat = [];
  let total = 0;
  while (i + 8 <= bytes.length) {
    const len = u32(bytes, i);
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const start = i + 8;
    if (start + len > bytes.length) return null;
    if (type === "IHDR") head = { width: u32(bytes, start), height: u32(bytes, start + 4), depth: bytes[start + 8], ctype: bytes[start + 9], interlace: bytes[start + 12] };
    else if (type === "PLTE") palette = bytes.slice(start, start + len);
    else if (type === "tRNS") return null; // transparency: not supported without decoding
    else if (type === "IDAT") {
      idat.push(bytes.subarray(start, start + len));
      total += len;
    } else if (type === "IEND") break;
    i = start + len + 4;
  }
  if (!head || !head.width || !head.height || head.depth !== 8 || head.interlace !== 0 || !idat.length) return null;
  const colors = { 0: 1, 2: 3, 3: 1 }[head.ctype];
  if (!colors || (head.ctype === 3 && !palette)) return null;
  const data = new Uint8Array(total);
  let o = 0;
  for (const c of idat) {
    data.set(c, o);
    o += c.length;
  }
  return { width: head.width, height: head.height, colors, palette: head.ctype === 3 ? palette : null, data };
}

// ---------- serialising ----------
const num = (n) => {
  const v = Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
  return Object.is(v, -0) ? "0" : String(v);
};
const rgb = (c) => (Array.isArray(c) ? c.map((v) => num(Math.min(1, Math.max(0, v)))).join(" ") : "0 0 0");
const ascii = (s) => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};
/** zlib (FlateDecode) bytes via CompressionStream("deflate"), or null where it is not available. */
export async function deflate(bytes) {
  if (typeof CompressionStream !== "function") return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}
function contentStream(page, fontsUsed, imageNames) {
  const out = [];
  for (const op of page.ops ?? []) {
    if (!op) continue;
    switch (op.t) {
      case "rect": {
        if (!op.fill && !op.stroke) break;
        out.push("q");
        if (op.fill) out.push(`${rgb(op.fill)} rg`);
        if (op.stroke) out.push(`${rgb(op.stroke)} RG ${num(op.lw ?? 0.5)} w`);
        out.push(`${num(op.x)} ${num(op.y)} ${num(op.w)} ${num(op.h)} re ${op.fill && op.stroke ? "B" : op.fill ? "f" : "S"}`, "Q");
        break;
      }
      case "line":
        out.push("q", `${rgb(op.color)} RG ${num(op.lw ?? 0.5)} w`, `${num(op.x1)} ${num(op.y1)} m ${num(op.x2)} ${num(op.y2)} l S`, "Q");
        break;
      case "poly": {
        const pts = (op.pts ?? []).filter((p) => Array.isArray(p) && p.length === 2);
        if (pts.length < 2) break;
        out.push("q");
        if (op.fill) out.push(`${rgb(op.fill)} rg`);
        if (op.stroke) out.push(`${rgb(op.stroke)} RG ${num(op.lw ?? 0.5)} w 1 J 1 j`);
        out.push(pts.map((p, i) => `${num(p[0])} ${num(p[1])} ${i ? "l" : "m"}`).join(" ") + (op.close || op.fill ? " h" : ""));
        out.push(op.fill && op.stroke ? "B" : op.fill ? "f" : "S", "Q");
        break;
      }
      case "text": {
        const font = Object.hasOwn(FONTS, op.font) ? op.font : "regular";
        const bytes = winAnsiBytes(op.text);
        if (!bytes.length) break;
        fontsUsed.add(font);
        out.push(`BT /F_${font} ${num(op.size ?? 10)} Tf ${rgb(op.color)} rg ${num(op.x)} ${num(op.y)} Td ${pdfString(bytes)} Tj ET`);
        break;
      }
      case "image": {
        const name = imageNames.get(op.id);
        if (!name) break;
        out.push("q", `${num(op.w)} 0 0 ${num(op.h)} ${num(op.x)} ${num(op.y)} cm`, `/${name} Do`, "Q");
        break;
      }
      default:
    }
  }
  return out.join("\n");
}
const pdfDate = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
};

/**
 * Serialise a document to PDF bytes. `compress` (default true) deflates content streams when CompressionStream exists.
 * Returns a Uint8Array starting with %PDF-1.4 and ending with %%EOF.
 */
export async function buildPdf(doc, { compress = true, now = new Date() } = {}) {
  const pages = Array.isArray(doc?.pages) && doc.pages.length ? doc.pages : [{ width: 595.28, height: 841.89, ops: [] }];
  const images = new Map((doc?.images ?? []).filter((im) => im && im.id != null && im.data).map((im) => [im.id, im]));
  const objs = []; // index = object number - 1; each is an array of Uint8Array / string parts
  const reserve = () => objs.push(null);
  const set = (n, ...parts) => {
    objs[n - 1] = parts;
  };
  const stream = async (dict, data, alreadyFiltered = false) => {
    let bytes = typeof data === "string" ? ascii(data) : data;
    let filter = alreadyFiltered ? "" : "";
    if (!alreadyFiltered && compress && bytes.length > 64) {
      const z = await deflate(bytes);
      if (z) {
        bytes = z;
        filter = " /Filter /FlateDecode";
      }
    }
    return [`<< ${dict}${filter} /Length ${bytes.length} >>\nstream\n`, bytes, "\nendstream"];
  };
  const catalog = (reserve(), objs.length);
  const pagesObj = (reserve(), objs.length);
  const info = (reserve(), objs.length);
  // images
  const imageNames = new Map();
  const imageObj = new Map();
  for (const im of images.values()) {
    const n = (reserve(), objs.length);
    const name = `Im${imageObj.size + 1}`;
    imageNames.set(im.id, name);
    imageObj.set(name, n);
    if (im.kind === "jpeg") {
      const cs = im.components === 1 ? "/DeviceGray" : im.components === 4 ? "/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]" : "/DeviceRGB";
      set(n, ...(await stream(`/Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode`, im.data, true)));
    } else {
      let cs = im.colors === 3 ? "/DeviceRGB" : "/DeviceGray";
      if (im.palette) {
        const hex = [...im.palette].map((b) => b.toString(16).padStart(2, "0")).join("");
        cs = `[/Indexed /DeviceRGB ${Math.floor(im.palette.length / 3) - 1} <${hex}>]`;
      }
      set(n, ...(await stream(`/Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${im.colors} /BitsPerComponent 8 /Columns ${im.width} >>`, im.data, true)));
    }
  }
  // pages (fonts are added after, once their use is known)
  const fontsUsed = new Set();
  const pageNums = [];
  const pending = [];
  for (const page of pages) {
    const content = contentStream(page, fontsUsed, imageNames);
    const cNum = (reserve(), objs.length);
    set(cNum, ...(await stream("", content)));
    const annots = [];
    for (const l of page.links ?? []) {
      const uri = safeUri(l?.uri);
      if (!uri) continue;
      const aNum = (reserve(), objs.length);
      set(aNum, `<< /Type /Annot /Subtype /Link /Rect [${num(l.x)} ${num(l.y)} ${num(l.x + l.w)} ${num(l.y + l.h)}] /Border [0 0 0] /A << /S /URI /URI ${pdfString([...uri].map((c) => c.charCodeAt(0)))} >> >>`);
      annots.push(aNum);
    }
    const pNum = (reserve(), objs.length);
    pageNums.push(pNum);
    pending.push({ pNum, cNum, annots, page });
  }
  const fontObj = new Map();
  for (const f of Object.keys(FONTS)) {
    if (!fontsUsed.has(f)) continue;
    const n = (reserve(), objs.length);
    fontObj.set(f, n);
    const tbl = widthTable(f);
    const widths = tbl ? tbl.join(" ") : Array(224).fill(600).join(" ");
    set(n, `<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[f]} /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${widths}] >>`);
  }
  const fontRes = [...fontObj].map(([f, n]) => `/F_${f} ${n} 0 R`).join(" ");
  const xobjRes = [...imageObj].map(([name, n]) => `/${name} ${n} 0 R`).join(" ");
  for (const { pNum, cNum, annots, page } of pending) {
    const w = num(page.width > 0 ? page.width : 595.28);
    const h = num(page.height > 0 ? page.height : 841.89);
    set(pNum, `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /ProcSet [/PDF /Text /ImageB /ImageC /ImageI]${fontRes ? ` /Font << ${fontRes} >>` : ""}${xobjRes ? ` /XObject << ${xobjRes} >>` : ""} >> /Contents ${cNum} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(" ")}]` : ""} >>`);
  }
  set(catalog, `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  set(pagesObj, `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageNums.length} >>`);
  set(info, `<< /Producer (Denotation) /CreationDate (${pdfDate(now)})${doc?.title ? ` /Title ${pdfTextString(String(doc.title).slice(0, 500))}` : ""} >>`);

  // assemble with byte offsets
  const chunks = [];
  let offset = 0;
  const push = (part) => {
    const b = typeof part === "string" ? ascii(part) : part;
    chunks.push(b);
    offset += b.length;
  };
  push("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const offsets = [];
  objs.forEach((parts, i) => {
    offsets.push(offset);
    push(`${i + 1} 0 obj\n`);
    for (const p of parts ?? ["null"]) push(p);
    push("\nendobj\n");
  });
  const xref = offset;
  push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(offset);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
