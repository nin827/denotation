// Files (ticket 029): references, sidecars, names. Pure (no DOM, no storage), so Node (tests, MCP server) can import it.
//
// A file is stored as its original bytes plus a sidecar:
//   files/<fileId>.<ext>        the original bytes, never re-encoded
//   files/<fileId>.<ext>.json   the sidecar { id, name, type, size, sha256, ext, createdAt, updatedAt, width?, height?,
//                               duration?, alt?, caption?, ...unknown fields (kept as they are) }
// Records refer to a file as the string "file:<fileId>" (image blocks: block.file, icons: iconFile.file); an image keeps a
// small preview (block.src / iconFile.src, a data URL) so pages render before the original is loaded.
// Which repository folder a file lives in follows its references (see layout.js ownerOf), never a field of its own.

export const FILE_ID_RE = /^[A-Za-z0-9-]{1,100}$/;
export const FILE_REF_RE = /^file:([A-Za-z0-9-]{1,100})$/;
/** Files bigger than this are not copied to Google Drive / OneDrive (they stay in this browser, with a warning). */
export const MAX_SYNC_FILE_BYTES = 25 * 1024 * 1024;
const EXT_RE = /^[a-z0-9]{1,10}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
// <id>.<ext> is a file, <id>.<ext>.json its sidecar. Unambiguous: <ext> is never empty and has no dot.
const NAME_RE = /^([A-Za-z0-9-]{1,100})\.([A-Za-z0-9]{1,10})(\.json)?$/;

export const fileRef = (id) => `file:${id}`;
/** "file:<id>" -> id, or null. */
export const parseFileRef = (s) => (typeof s === "string" ? FILE_REF_RE.exec(s)?.[1] ?? null : null);

/** A directory entry name inside files/ -> { id, ext, kind: "bytes" | "sidecar" }, or null (not ours). */
export function parseFileName(name) {
  const m = NAME_RE.exec(String(name ?? ""));
  if (!m) return null;
  return { id: m[1], ext: m[2], kind: m[3] ? "sidecar" : "bytes" };
}
export const bytesName = (id, ext) => `${id}.${ext}`;
export const sidecarName = (id, ext) => `${id}.${ext}.json`;

const MIME_EXT = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/avif": "avif",
  "application/pdf": "pdf", "text/plain": "txt", "text/markdown": "md", "text/csv": "csv", "application/json": "json", "application/zip": "zip",
  "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav", "video/mp4": "mp4", "video/webm": "webm"
};
/** A safe lower-case extension for a file: from its name when that is plain, else from its MIME type, else "bin". */
export function extFor(name, type) {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(String(name ?? ""));
  const fromName = m?.[1].toLowerCase();
  if (fromName && EXT_RE.test(fromName)) return fromName;
  return MIME_EXT[String(type ?? "").toLowerCase()] ?? "bin";
}

const oneLine = (v, max) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const uint = (v, max = 2 ** 40) => (Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const KNOWN = new Set(["id", "name", "type", "size", "sha256", "ext", "width", "height", "duration", "alt", "caption", "createdAt", "updatedAt"]);

/**
 * A clean copy of a sidecar (unknown fields are kept, except dangerous keys), or null when it is not a valid one:
 * id, sha256 (64 hex) and size are required. Optional fields that are present but malformed are dropped.
 */
export function cleanSidecar(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (typeof v.id !== "string" || !FILE_ID_RE.test(v.id)) return null;
  const sha256 = typeof v.sha256 === "string" ? v.sha256.toLowerCase() : "";
  const size = uint(v.size);
  if (!SHA_RE.test(sha256) || size === null) return null;
  const type = oneLine(v.type, 100).toLowerCase();
  const name = oneLine(v.name, 255) || v.id;
  const out = { id: v.id, name, type: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type : "application/octet-stream", size, sha256 };
  const ext = typeof v.ext === "string" ? v.ext.toLowerCase() : "";
  out.ext = EXT_RE.test(ext) ? ext : extFor(name, out.type);
  for (const k of ["width", "height"]) {
    const n = uint(v[k], 1e6);
    if (n !== null) out[k] = n;
  }
  const d = num(v.duration);
  if (d !== null) out.duration = d;
  for (const [k, max] of [["alt", 1000], ["caption", 2000]]) {
    const s = oneLine(v[k], max);
    if (s) out[k] = s;
  }
  const created = num(v.createdAt) ?? num(v.updatedAt) ?? 0;
  out.createdAt = created;
  out.updatedAt = num(v.updatedAt) ?? created;
  for (const [k, x] of Object.entries(v)) {
    if (KNOWN.has(k) || k === "__proto__" || k === "constructor" || k === "prototype" || x === undefined) continue;
    out[k] = x;
  }
  return out;
}

/** Hex SHA-256 of bytes (Uint8Array / ArrayBuffer). */
export async function sha256Hex(bytes) {
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", buf));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}

/** Every file id a record refers to ("file:<id>" strings anywhere inside it). */
export function collectFileRefs(rec, out = new Set()) {
  const walk = (v, depth) => {
    if (typeof v === "string") {
      if (v.charCodeAt(0) === 102 && v.startsWith("file:")) {
        const id = parseFileRef(v);
        if (id) out.add(id);
      }
    } else if (v && typeof v === "object" && depth < 24) {
      if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
      else for (const k in v) walk(v[k], depth + 1);
    }
  };
  walk(rec, 0);
  return out;
}

/**
 * Names for exported attachments: restores the original file name from the sidecar ("attachments/<name>"), made safe for
 * Windows / macOS / Linux and unique (case-insensitively: "photo.png", "photo 2.png", ...). Create one per export and call
 * it once per distinct file id; calling it again for the same id returns the same path.
 *   const name = attachmentNamer("attachments");  name(sidecar) -> "attachments/photo.png"
 */
export function attachmentNamer(dir = "attachments") {
  const byId = new Map();
  const used = new Set();
  return (meta) => {
    const id = meta?.id ?? "";
    if (id && byId.has(id)) return byId.get(id);
    const ext = EXT_RE.test(String(meta?.ext ?? "")) ? meta.ext : extFor(meta?.name, meta?.type);
    let base = String(meta?.name ?? "").replace(/\.[A-Za-z0-9]{1,10}$/, "");
    base = base.normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"/\\|?*#%^[\]]/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "");
    base = [...base].slice(0, 80).join("").replace(/[.\s]+$/g, "");
    if (!base || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(base)) base = base ? `_${base}` : "file";
    let name = `${base}.${ext}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}.${ext}`;
    used.add(name.toLowerCase());
    const path = dir ? `${dir}/${name}` : name;
    if (id) byId.set(id, path);
    return path;
  };
}

/** Bytes of a data:image URL (base64), or null. Used by the one-time move of embedded images into files/. */
export function dataUrlBytes(src) {
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(String(src ?? ""));
  if (!m) return null;
  try {
    const s = atob(m[2]);
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return { type: m[1].toLowerCase(), bytes };
  } catch {
    return null;
  }
}
/** The deterministic id a legacy embedded image gets: every device that moves the same picture arrives at the same id. */
export const legacyFileId = (sha256) => `img-${String(sha256).slice(0, 32)}`;
