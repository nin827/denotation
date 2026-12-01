// Reading, writing and migrating a storage location in layout v2 (one folder per repository, see ../layout.js).
// Everything here works through a `ctx` the folder adapter builds per location, so it runs the same on a real folder,
// Google Drive, OneDrive and the in-memory fakes of the tests:
//   ctx.list(path) -> [{ name, kind }]            "" is the location root
//   ctx.readText(path) -> string | null
//   ctx.decode(text, col, id) -> object | null     plain JSON or decrypted; null = unreadable (never deleted)
//   ctx.encode(col, id, obj) -> text               plain JSON or an envelope
//   ctx.writeText(path, text), ctx.remove(path)
//   ctx.readBytes?(path) -> Uint8Array | null, ctx.writeBytes?(path, bytes, type), ctx.size?(path), ctx.removeDir?(path)
//   ctx.sealBytes?(id, bytes) / ctx.openBytes?(id, bytes)   encrypted locations
//   ctx.opaque                                     name folders by repository id (encrypted locations)
// Principles (data safety):
//   - a record is found by its id wherever it is; its expected place is derived (layout.js) and a copy in the wrong place
//     is moved: written at the right place, read back, and only then the other copies are removed;
//   - a file that can't be read or parsed is never removed or overwritten (it is reported in `skipped`);
//   - a repository folder is "claimed" by its repo.json, which is always written before anything else goes into the folder;
//   - the app records the folder names it manages in the manifest (`folders: { <repoId>: name | [names] }`, written before
//     a repo.json goes into a new folder). A folder whose repo.json claims a recorded repository under a name that isn't
//     recorded (the user's copy of "Notes" as "Notes backup") is the user's: only its tombstones and files are read, and
//     nothing in it is ever written, moved or removed (see liveClaims);
//   - each repository folder the app (or the MCP server) creates or moves into also holds a marker, MARKER_FILE, naming
//     the folder itself; written before its repo.json. A copy made by hand carries the original's marker, which names
//     another folder that claims the same repository: it is the user's whatever the record or the timestamps say. No
//     marker (an earlier build), or one naming a folder that is gone (renamed by hand): the record decides.
import { validPage, recordProblem, parseProblem } from "../vault.js";
import { stableJson, stamp, keyOf } from "../sync.js";
import { WORKSPACE_DIR, TEMP_DIR, REPO_FILE, FILES_DIR, SUBDIRS, LEGACY_DIRS, recordPath, tombstonePath, filePath, assignFolders, placer } from "../layout.js";
import { parseFileName, cleanSidecar, sidecarName, bytesName } from "../fileMeta.js";

export const COLS = ["pages", "rows"];
const FILE_RE = /^([A-Za-z0-9-]{1,100})\.json$/;
const stripBom = (t) => (typeof t === "string" && t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
/** Why a file read as `text` didn't decode: damaged JSON, or an encrypted file that can't be opened. */
const decodeProblem = (text) => {
  const t = stripBom(String(text ?? "")).trim();
  if (/^\{\s*"denotation-enc"/.test(t)) return "it couldn't be decrypted (another key, or the file is damaged)";
  return parseProblem(t);
};
/**
 * Is `path` a file readLocation couldn't read or parse (ctx.unreadable, a Set of normalised paths)? Such a file is never
 * overwritten: it may hold another device's newer work that was cut off, or a file the user is fixing by hand.
 */
export const isUnreadable = (ctx, path) => !!ctx?.unreadable?.size && ctx.unreadable.has(norm(path));
const isPermission = (e) => e?.name === "NotAllowedError" || e?.name === "SecurityError";
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Is copy a better than copy b? Newest stamp, then the larger stable JSON (the tie rule of sync.js), then the smaller path. */
const better = (a, b) => {
  const sa = stamp(a.rec);
  const sb = stamp(b.rec);
  if (sa !== sb) return sa > sb;
  const ja = stableJson(a.rec);
  const jb = stableJson(b.rec);
  if (ja !== jb) return ja > jb;
  return cmpStr(a.path, b.path) < 0;
};
/** Is sidecar copy a better than b? Newest, then the larger stable JSON; equal ones: a copy in a managed folder before one in `kept`, then the smaller path. */
const sidecarBetter = (a, b, kept = null) => {
  const sa = a.meta.updatedAt;
  const sb = b.meta.updatedAt;
  if (sa !== sb) return sa > sb;
  const ja = stableJson(a.meta);
  const jb = stableJson(b.meta);
  if (ja !== jb) return ja > jb;
  const ka = !!kept?.has(a.folder);
  const kb = !!kept?.has(b.folder);
  if (ka !== kb) return kb;
  return cmpStr(a.path, b.path) < 0;
};

/** Paths compared the way case-insensitive and normalising file systems (macOS, Windows, Drive, OneDrive) compare them. */
const norm = (p) => String(p).normalize("NFC").toLowerCase();
export const samePath = (a, b) => norm(a) === norm(b);
/**
 * Remove a copy only if it is still what was read: another writer (an older app, the MCP server, another device) may have
 * changed it since. A changed copy is left for the next sync, which sees it as the newest. -> true when removed (or gone).
 */
export async function removeIfUnchanged(ctx, copy, col) {
  const text = await ctx.readText(copy.path);
  if (text == null) return true;
  // the raw text read at scan time is compared when there is one (works for encrypted files too: unchanged = same ciphertext);
  // the parsed record may have been normalised in memory since, so it is only the fallback
  if (copy.text !== undefined) {
    if (text !== copy.text) return false;
  } else {
    const rec = await ctx.decode(text, col, copy.rec.id);
    if (!rec || stableJson(rec) !== stableJson(copy.rec)) return false;
  }
  await ctx.remove(copy.path);
  return true;
}
/**
 * Remove a copy of `winner` (the record that stays). Copies in our own places (the repositories' folders, _workspace, the
 * flat strays) go when unchanged; a copy anywhere else (the user's own copy of a repository folder, a duplicate claim) only
 * when it is exactly the same record: older or different copies there are the user's, and are left alone.
 */
export async function removeCopy(ctx, copy, col, winner) {
  if (isKept(ctx, copy.path)) return false;
  const own = ctx.own;
  if (own && copy.folder != null && !own.has(copy.folder) && stableJson(copy.rec) !== stableJson(winner)) return false;
  return removeIfUnchanged(ctx, copy, col);
}
const isOurName = (n) => FILE_RE.test(n) || n === REPO_FILE || !!parseFileName(n);
/** Is `path` inside one of the user's folders (ctx.keep: copies of a repository folder the app doesn't manage)? Never touched. */
export const isKept = (ctx, path) => !!ctx?.keep?.size && ctx.keep.has(String(path).split("/")[0]);

// ---------- the folders the app manages (manifest `folders`, and a marker in each folder) ----------
export const FOLDERS_KEY = "folders";
/** The marker in a repository folder: { app: "denotation", folder: "<that folder's own name>" } (plain JSON, never encrypted). */
export const MARKER_FILE = ".denotation-folder";
export const markerText = (folder) => JSON.stringify({ app: "denotation", folder });
/** The folder name a marker holds, or null when it can't be read as one. */
export function parseMarker(text) {
  try {
    const m = JSON.parse(stripBom(text));
    return m && typeof m === "object" && typeof m.folder === "string" && m.folder.length > 0 && m.folder.length <= 255 ? m.folder : null;
  } catch {
    return null;
  }
}
/** "self" when the marker names `folder`, "other" when it names another folder, undefined when there is none (or it can't be read). readLocation counts "other" only when the folder it names claims the same repository. */
export const markOf = (name, folder) => (name == null ? undefined : samePath(name, folder) ? "self" : "other");
/**
 * Write the marker of `folder` unless it already names the folder (ctx.markers: Map(norm(folder) -> name) from
 * readLocation, kept up to date here). Goes before a repo.json is written there.
 */
export async function ensureMarker(ctx, folder) {
  if (!folder || folder === WORKSPACE_DIR) return;
  const have = ctx.markers?.get(norm(folder));
  if (have != null && samePath(have, folder)) return;
  await ctx.writeText(`${folder}/${MARKER_FILE}`, markerText(folder));
  ctx.markers?.set(norm(folder), folder);
}
const ID_RE = /^[A-Za-z0-9-]{1,100}$/;
const okName = (n) => typeof n === "string" && n.length > 0 && n.length <= 255 && !n.includes("/") && n !== "." && n !== "..";
/**
 * The folder record of a manifest: Map(repoId -> [folder names]) or null when there is none (a location written by an
 * earlier build: every folder that claims a repository is then live and is recorded at the next write). An empty list
 * means the repository was deleted: no folder holds it any more. Damaged entries are ignored (as if not recorded).
 */
export function recordedFolders(manifest) {
  const f = manifest?.[FOLDERS_KEY];
  if (!f || typeof f !== "object" || Array.isArray(f)) return null;
  const out = new Map();
  for (const [id, v] of Object.entries(f)) {
    if (!ID_RE.test(id)) continue;
    if (typeof v === "string") {
      if (okName(v)) out.set(id, [v]);
      continue;
    }
    if (!Array.isArray(v) || v.length > 64) continue;
    const names = v.filter(okName);
    if (names.length === v.length) out.set(id, names);
  }
  return out;
}
/**
 * Which of the folders that claim one repository (their repo.json has its id) hold its live data.
 *   claims: [{ folder, rec, mark }] (rec = that folder's repo.json; mark = markOf its marker); names: the recorded folder
 *   names (undefined = not recorded); deletedAt: the repository's tombstone, if any.
 * A marker decides first: one naming its own folder is live, one naming another folder is the user's copy ("moved": it
 * names a folder that is gone, renamed or moved by hand; the record decides, as below, but never by timestamps). For the
 * claims without a marker: not recorded -> all (an earlier build or another writer made them; they are recorded at the next write, duplicates too,
 * since nobody can tell which is the copy). Recorded -> the claims under a recorded name, plus a claim whose repo.json is
 * newer than all of those (a writer that doesn't record folders moved the repository). None of the recorded names left
 * (the folder was renamed by hand) -> all, adopted. Recorded as deleted (empty list) -> only a claim newer than the delete.
 */
export function liveClaims(claims, names, deletedAt) {
  const self = claims.filter((c) => c.mark === "self");
  const rest = claims.filter((c) => c.mark !== "self" && c.mark !== "other"); // no marker, or "moved" (it names a folder that is gone)
  const pick = (keep) => claims.filter((c) => c.mark === "self" || keep.includes(c)); // in the order given
  if (names === undefined) return pick(rest);
  const listed = [...self, ...rest.filter((c) => names.some((n) => samePath(n, c.folder)))];
  let top;
  if (!names.length) top = Number(deletedAt) > 0 ? Number(deletedAt) : Infinity;
  else if (!listed.length) return pick(rest);
  else top = Math.max(...listed.map((c) => stamp(c.rec)));
  // the newer-repo.json rule is for writers that don't mark folders; a folder with a marker (one naming a folder that is gone) never needs it
  return pick(rest.filter((c) => listed.includes(c) || (c.mark === undefined && stamp(c.rec) > top)));
}
const recordJson = (m) => stableJson(Object.fromEntries([...(m ?? new Map())].sort(([a], [b]) => cmpStr(a, b))));
/**
 * The folder record to store after (or before) moving repositories to `folders` (Map repoId -> folder name), or null
 * when `manifest` already holds it. Each repository lists its folder and every folder that still claims it (an unfinished
 * move keeps the old name listed until its repo.json is gone); a repository that has a tombstone and no folder is
 * recorded as deleted (empty list, so a copy of it never comes back); names another writer recorded since `loc` was read
 * are kept, and so is every entry this device knows nothing about.
 */
export function nextFolderRecord(manifest, loc, folders) {
  const cur = recordedFolders(manifest);
  const was = loc.recorded ?? null;
  const out = new Map(cur ?? []);
  const add = (list, n) => {
    if (okName(n) && !list.some((x) => samePath(x, n))) list.push(n);
  };
  const ids = new Set([...folders.keys(), ...loc.repoCopies.keys(), ...(was?.keys() ?? [])]);
  for (const id of ids) {
    if (!ID_RE.test(id)) continue;
    const list = [];
    if (folders.has(id)) add(list, folders.get(id));
    for (const c of loc.repoCopies.get(id) ?? []) add(list, c.folder);
    const seen = was?.get(id) ?? [];
    for (const n of cur?.get(id) ?? []) if (!seen.some((x) => samePath(x, n))) add(list, n);
    if (!list.length && !loc.tombs.has(keyOf("pages", id))) continue; // nothing known: the stored entry stays as it is
    out.set(id, list);
  }
  if (cur && recordJson(cur) === recordJson(out)) return null;
  return Object.fromEntries([...out].sort(([a], [b]) => cmpStr(a, b)).map(([id, l]) => [id, l.length === 1 ? l[0] : l]));
}
/**
 * Two folder records written at the same time (a manifest conflict): every name either one lists, so no folder is hidden.
 * A repository deleted in one (empty list) and live in the other keeps the live names. -> object | undefined (neither has one)
 */
export function unionFolderRecords(a, b) {
  const ra = recordedFolders({ [FOLDERS_KEY]: a });
  const rb = recordedFolders({ [FOLDERS_KEY]: b });
  if (!ra && !rb) return undefined;
  const out = new Map(ra ?? []);
  for (const [id, names] of rb ?? []) {
    const list = [...(out.get(id) ?? [])];
    for (const n of names) if (!list.some((x) => samePath(x, n))) list.push(n);
    out.set(id, list);
  }
  return Object.fromEntries([...out].sort(([x], [y]) => cmpStr(x, y)).map(([id, l]) => [id, l.length === 1 ? l[0] : l]));
}
const readManifestJson = async (ctx) => {
  try {
    const text = await ctx.readText("denotation.json");
    const m = text == null ? null : JSON.parse(stripBom(text));
    return m && typeof m === "object" && !Array.isArray(m) ? m : null;
  } catch (e) {
    if (isPermission(e) || e?.code === "locked") throw e;
    return null;
  }
};

/**
 * Read a whole location (layout v2, plus flat strays from older app versions). Never writes.
 * -> { recs: { pages: Map(id -> Entry), rows }, tombs: Map("<col>/<id>" -> { collection, id, deletedAt, paths }),
 *      repos: Map(repoId -> folder name of its winning repo.json), folderRepo: Map(folder -> repoId it holds),
 *      claimed: Set(folder), foreign: Set(folder), userCopies: Set(folder), recorded: Map | null,
 *      files: Map(id -> { meta, path, folder, bytes: [{ name, path, folder }] }), skipped: [path], strays: n,
 *      problems: [{ path, reason }] (the skipped files and why), unreadable: Set(normalised path) }
 * Sets ctx.unreadable too: settleRecord / settleTombstone never write over those files.
 *   Entry = { rec, path, folder, copies: [{ path, folder, rec }] }   (rec/path/folder = the winning copy; folder null = flat)
 * userCopies: folders with a repo.json that are not live (liveClaims): their tombstones and files are read, nothing else;
 * they are also in `foreign` (their names are never given to a repository).
 */
export async function readLocation(ctx, { withFiles = true } = {}) {
  const snap = { recs: { pages: new Map(), rows: new Map() }, tombs: new Map(), repos: new Map(), folderRepo: new Map(), claimed: new Set(), unclaimed: new Set(), foreign: new Set(), userCopies: new Set(), shells: new Set(), repoCopies: new Map(), files: new Map(), skipped: [], problems: [], unreadable: new Set(), strays: 0, recorded: null, markers: new Map() };
  // an empty file holds nothing to lose (an interrupted write of our own leaves one: the file is created before its bytes
  // arrive), so it may be written over; anything else that didn't parse is protected
  const skip = (path, reason, text = null) => {
    snap.skipped.push(path);
    snap.problems.push({ path, reason });
    if (text == null || String(text).trim() !== "") snap.unreadable.add(norm(path));
  };
  const addRec = (col, rec, path, folder, text) => {
    const copy = { path, folder, rec, text };
    const cur = snap.recs[col].get(rec.id);
    if (!cur) snap.recs[col].set(rec.id, { rec, path, folder, copies: [copy] });
    else {
      cur.copies.push(copy);
      if (better(copy, cur)) Object.assign(cur, { rec, path, folder });
    }
  };
  const addTomb = (t, path) => {
    const k = keyOf(t.collection, t.id);
    const cur = snap.tombs.get(k);
    if (!cur) snap.tombs.set(k, { collection: t.collection, id: t.id, deletedAt: t.deletedAt, paths: [path] });
    else {
      cur.paths.push(path);
      cur.deletedAt = Math.max(cur.deletedAt, t.deletedAt);
    }
  };
  const readRecDir = async (dir, col, folder) => {
    for (const ent of await ctx.list(dir)) {
      const m = FILE_RE.exec(ent.name);
      if (!m || ent.kind !== "file") continue;
      const path = `${dir}/${ent.name}`;
      try {
        const text = await ctx.readText(path);
        if (text == null) continue; // gone since the listing
        const rec = await ctx.decode(text, col, m[1]);
        const why = rec ? recordProblem(col, rec, m[1]) : decodeProblem(text);
        if (!why) addRec(col, rec, path, folder, text);
        else skip(path, why, text);
      } catch (e) {
        if (isPermission(e) || e?.code === "locked") throw e;
        skip(path, `it couldn't be read (${e?.message ?? e})`);
      }
    }
  };
  const readTombDir = async (dir) => {
    for (const ent of await ctx.list(dir)) {
      const m = FILE_RE.exec(ent.name);
      if (!m || ent.kind !== "file") continue;
      const path = `${dir}/${ent.name}`;
      try {
        const text = await ctx.readText(path);
        if (text == null) continue;
        const t = await ctx.decode(text, "tombstones", m[1]);
        if (t?.id === m[1] && COLS.includes(t.collection) && Number(t.deletedAt) > 0) addTomb({ collection: t.collection, id: t.id, deletedAt: Number(t.deletedAt) }, path);
        else skip(path, t ? "it is not a valid delete mark (tombstone)" : decodeProblem(text), text);
      } catch (e) {
        if (isPermission(e) || e?.code === "locked") throw e;
        skip(path, `it couldn't be read (${e?.message ?? e})`);
      }
    }
  };
  const readFilesDir = async (folder) => {
    const dir = `${folder}/${FILES_DIR}`;
    const ents = (await ctx.list(dir)).filter((e) => e.kind === "file");
    const bytes = new Map();
    for (const e of ents) {
      const p = parseFileName(e.name);
      if (p?.kind === "bytes") (bytes.get(p.id) ?? bytes.set(p.id, []).get(p.id)).push({ name: e.name, path: `${dir}/${e.name}`, folder });
    }
    for (const e of ents) {
      const p = parseFileName(e.name);
      if (p?.kind !== "sidecar") continue;
      const path = `${dir}/${e.name}`;
      try {
        const text = await ctx.readText(path);
        if (text == null) continue;
        const raw = await ctx.decode(text, "files", p.id);
        const meta = cleanSidecar(raw);
        if (!meta || meta.id !== p.id || meta.ext !== p.ext) {
          skip(path, !raw ? decodeProblem(text) : !meta ? "it is not a valid file description (sidecar)" : "its id or extension doesn't match its file name", text);
          continue;
        }
        const copy = { meta, path, folder, bytes: (bytes.get(p.id) ?? []).filter((b) => b.name === bytesName(p.id, p.ext)) };
        const cur = snap.files.get(p.id);
        if (!cur) snap.files.set(p.id, { meta, path, folder, copies: [copy], bytes: [...copy.bytes] });
        else {
          cur.copies.push(copy);
          cur.bytes.push(...copy.bytes);
          if (sidecarBetter(copy, cur, snap.userCopies)) Object.assign(cur, { meta, path, folder });
        }
      } catch (e) {
        if (isPermission(e) || e?.code === "locked") throw e;
        skip(path, `it couldn't be read (${e?.message ?? e})`);
      }
    }
  };

  const root = await ctx.list("");
  // the record is read after the listing: a writer records a folder before creating it, so every folder listed is covered
  snap.recorded = recordedFolders(await readManifestJson(ctx));
  // 1. what each folder is: _workspace, a repository claim (repo.json), what a deleted repository left, or not ours
  const dirs = []; // { folder, has, claim?: { path, folder, rec, text } }
  for (const ent of root) {
    if (ent.kind !== "directory" || ent.name === TEMP_DIR || LEGACY_DIRS.includes(ent.name)) continue;
    const entries = await ctx.list(ent.name);
    const folder = ent.name;
    const has = (n, kind) => entries.some((e) => e.name === n && e.kind === kind);
    if (folder === WORKSPACE_DIR) {
      dirs.push({ folder, has, live: true });
      continue;
    }
    if (!has(REPO_FILE, "file")) {
      // an empty shell (what a stopped rename leaves; its marker doesn't count) is nobody's: it may be tidied away and its name used again
      const inside = entries.filter((e) => !(e.name === MARKER_FILE && e.kind === "file"));
      let shell = inside.every((e) => e.kind === "directory" && SUBDIRS.includes(e.name));
      let ours = shell;
      if (shell) {
        for (const e of inside) {
          const inner = await ctx.list(`${folder}/${e.name}`);
          if (inner.length) shell = false;
          if (inner.some((x) => x.kind !== "file" || !isOurName(x.name))) ours = false;
        }
      }
      if (shell) {
        snap.shells.add(folder);
        continue;
      }
      if (!ours) {
        snap.foreign.add(folder); // not ours (the user's own folder): left alone, and its name is never given to a repository
        continue;
      }
      // what a deleted or half-moved repository leaves: only our own files and no repo.json. Its records, tombstones and
      // files are still data (a deleted repository's tombstones must keep its pages deleted) and are moved to where they belong.
      snap.unclaimed.add(folder);
      dirs.push({ folder, has, live: true });
      continue;
    }
    const path = `${folder}/${REPO_FILE}`;
    let rec = null;
    const text = await ctx.readText(path); // a failure here (permission, network) aborts the read: never guess
    if (text != null) rec = await ctx.decode(text, "pages", null);
    if (!rec || !validPage(rec) || rec.type !== "repo") {
      throw Object.assign(new Error(`${path} can't be read (the file is damaged, or the location didn't return it). Nothing was changed; fix or remove that file and sync again.`), { code: "unreadable" });
    }
    let marker = null;
    if (has(MARKER_FILE, "file")) {
      marker = parseMarker((await ctx.readText(`${folder}/${MARKER_FILE}`)) ?? ""); // unreadable: as if there were none (the record decides)
      if (marker != null) snap.markers.set(norm(folder), marker);
    }
    dirs.push({ folder, has, live: false, claim: { path, folder, rec, text, marker } });
  }
  const rootNames = new Set(root.map((e) => e.name));
  // 2. tombstones, from every folder (the user's copies too: a delete is a delete wherever its mark is) and the flat strays
  for (const d of dirs) if (d.has("tombstones", "directory")) await readTombDir(`${d.folder}/tombstones`);
  if (rootNames.has("tombstones")) await readTombDir("tombstones");
  // 3. which claims are live (the folder record); the others are the user's copies
  const byRepo = new Map(); // repoId -> [claim]
  for (const d of dirs) if (d.claim) (byRepo.get(d.claim.rec.id) ?? byRepo.set(d.claim.rec.id, []).get(d.claim.rec.id)).push(d.claim);
  for (const [id, claims] of byRepo) {
    // a marker naming another folder that claims this repository: a copy of it. Naming a folder that is gone: the folder was
    // moved or renamed by hand, so the record decides (as without a marker)
    for (const c of claims) c.mark = c.marker != null && !samePath(c.marker, c.folder) && !claims.some((d) => samePath(d.folder, c.marker)) ? "moved" : markOf(c.marker, c.folder);
    const live = new Set(liveClaims(claims, snap.recorded?.get(id), snap.tombs.get(keyOf("pages", id))?.deletedAt));
    for (const c of claims) {
      const d = dirs.find((x) => x.claim === c);
      if (!live.has(c)) {
        snap.userCopies.add(c.folder);
        snap.foreign.add(c.folder);
        continue;
      }
      d.live = true;
      snap.claimed.add(c.folder);
      snap.folderRepo.set(c.folder, id);
      addRec("pages", c.rec, c.path, c.folder, c.text);
    }
    const kept = claims.filter((c) => live.has(c));
    if (!kept.length) continue;
    const win = kept.reduce((a, b) => (better(b, a) ? b : a));
    snap.repos.set(id, win.folder);
    snap.repoCopies.set(id, kept.map((c) => ({ path: c.path, folder: c.folder })));
  }
  // 4. records from the live folders; files from every folder
  for (const d of dirs) {
    if (d.live) {
      if (d.has("pages", "directory")) await readRecDir(`${d.folder}/pages`, "pages", d.folder);
      if (d.has("rows", "directory")) await readRecDir(`${d.folder}/rows`, "rows", d.folder);
    }
    if (withFiles && d.has(FILES_DIR, "directory")) await readFilesDir(d.folder);
  }
  // flat strays (layout 1 files an older app version wrote, or a migration that was stopped)
  for (const col of COLS) if (rootNames.has(col)) await readRecDir(col, col, null);
  for (const col of COLS) for (const e of snap.recs[col].values()) snap.strays += e.copies.filter((c) => c.folder === null).length;
  ctx.unreadable = snap.unreadable;
  return snap;
}

/** The folder names of every repository in the final state (see layout.js assignFolders). */
export function planFolders(pages, snap, { opaque = false } = {}) {
  const repos = pages.filter((p) => p.type === "repo");
  const current = new Map(snap?.repos ?? []);
  return assignFolders(repos, { current, opaque, reserved: snap?.foreign ?? [] });
}

/**
 * Write `rec` at its place in `folder`, check it, then remove every other copy. The repository's repo.json must already
 * exist (`claimed`), or this throws before writing: records in an unclaimed folder would be invisible to every reader.
 * -> the path written, or null when a file there couldn't be read (isUnreadable): nothing is written or removed.
 */
export async function settleRecord(ctx, col, rec, folder, copies = [], claimed = null, kept = null) {
  if (claimed && folder !== WORKSPACE_DIR && !claimed.has(folder) && !(col === "pages" && rec.type === "repo")) {
    throw new Error(`The folder "${folder}" has no repo.json yet; not writing into it.`);
  }
  const path = recordPath(folder, col, rec);
  if (isUnreadable(ctx, path)) return null; // a damaged file is there: never overwritten (the caller keeps the record where it is)
  if (col === "pages" && rec.type === "repo") await ensureMarker(ctx, folder); // the folder names itself before it is claimed
  await ctx.writeText(path, await ctx.encode(col, rec.id, rec));
  // never "stale" when the path is the same one spelled differently (a case-only rename on a case-insensitive storage)
  const stale = copies.filter((c) => !samePath(c.path, path));
  if (stale.length) {
    const back = await ctx.readText(path);
    const got = back == null ? null : await ctx.decode(back, col, rec.id);
    if (!got || stableJson(got) !== stableJson(rec)) throw new Error(`Couldn't verify ${path} after writing it; the older copies were kept.`);
    for (const c of stale) {
      // an old repo.json goes last, when its folder holds nothing else (dropOldRepoFiles): until then it keeps its records visible
      if (col === "pages" && rec.type === "repo") kept?.push(c);
      else await removeCopy(ctx, c, col, rec);
    }
  }
  if (col === "pages" && rec.type === "repo") claimed?.add(folder);
  return path;
}
/** After a repository was moved to a new folder: remove the old repo.json files whose folders hold nothing else any more. */
export async function dropOldRepoFiles(ctx, loc, folders) {
  for (const [id, copies] of loc.repoCopies) {
    const want = folders.get(id);
    if (!want) continue;
    for (const c of [...copies]) {
      if (samePath(c.folder, want)) continue;
      await pruneEmpty(ctx, [c.folder]);
      const left = (await ctx.list(c.folder)).filter((e) => e.name !== REPO_FILE && e.name !== MARKER_FILE);
      if (left.length) continue; // still holds something: stays claimed, tried again next sync
      const rec = loc.recs.pages.get(id)?.rec;
      if (!rec) continue;
      // the old file must still be this repository's and not newer than the copy that replaced it
      const text = await ctx.readText(c.path);
      const old = text == null ? null : await ctx.decode(text, "pages", null);
      if (text != null && !(old && old.id === id && stamp(old) <= stamp(rec))) continue;
      if (text != null) await ctx.remove(c.path);
      await ctx.remove(`${c.folder}/${MARKER_FILE}`); // after the repo.json: a marker alone claims nothing
      ctx.markers?.delete(norm(c.folder));
      loc.repoCopies.set(id, copies.filter((x) => x.path !== c.path));
      loc.claimed.delete(c.folder);
      if (ctx.removeDir) await ctx.removeDir(c.folder).catch(() => {});
    }
  }
}
/** Tombstones lying in folders that are not a repository's folder (any more) move to _workspace/tombstones. */
export async function moveTombstones(ctx, loc, folders) {
  const live = new Set([...folders.values()].map(norm));
  for (const t of [...loc.tombs.values()]) {
    const mine = t.paths.filter((p) => !isKept(ctx, p)); // marks in the user's copies stay where they are, as they are
    const homes = mine.map((p) => (p.startsWith("tombstones/") ? null : p.split("/")[0]));
    if (t.paths.some((p) => samePath(p, tombstonePath(WORKSPACE_DIR, t.id)))) continue; // already there (a leftover elsewhere may be the user's)
    const stray = homes.some((h) => h === null || (h !== WORKSPACE_DIR && !live.has(norm(h))));
    if (!stray) continue;
    const path = await settleTombstone(ctx, t, WORKSPACE_DIR, t.paths);
    if (path == null) continue;
    loc.tombs.set(keyOf(t.collection, t.id), { ...t, paths: [path, ...t.paths.filter((p) => isKept(ctx, p))] });
  }
}

/** Write a tombstone at `folder`, drop its other copies. -> the path, or null when a damaged file is there (nothing changed). */
export async function settleTombstone(ctx, t, folder, paths = []) {
  const path = tombstonePath(folder, t.id);
  if (isUnreadable(ctx, path)) return null;
  await ctx.writeText(path, await ctx.encode("tombstones", t.id, { id: t.id, collection: t.collection, deletedAt: t.deletedAt }));
  for (const p of paths) {
    if (samePath(p, path) || isKept(ctx, p)) continue;
    const home = p.startsWith("tombstones/") ? null : p.split("/")[0];
    if (home !== null && ctx.own && !ctx.own.has(home)) {
      // somebody else's folder: only a mark identical to the one just written goes
      const text = await ctx.readText(p);
      const cur = text == null ? null : await ctx.decode(text, "tombstones", t.id);
      if (cur && Number(cur.deletedAt) !== t.deletedAt) continue;
    }
    await ctx.remove(p);
  }
  return path;
}

/** Remove folders (and their now-empty files/pages/rows/tombstones sub-folders) that hold nothing any more. Best effort. */
export async function pruneEmpty(ctx, folders) {
  if (typeof ctx.removeDir !== "function") return;
  for (const folder of folders) {
    if (!folder || folder === WORKSPACE_DIR || folder === TEMP_DIR) continue;
    try {
      for (const sub of (await ctx.list(folder)).filter((e) => e.kind === "directory" && ["pages", "rows", "tombstones", FILES_DIR].includes(e.name))) {
        const p = `${folder}/${sub.name}`;
        if (!(await ctx.list(p)).length) await ctx.removeDir(p);
      }
      const rest = await ctx.list(folder);
      if (rest.length === 1 && rest[0].name === MARKER_FILE && rest[0].kind === "file") {
        await ctx.remove(`${folder}/${MARKER_FILE}`); // a marker alone (no repo.json) claims nothing
        ctx.markers?.delete(norm(folder));
      } else if (rest.length) continue;
      await ctx.removeDir(folder);
    } catch (e) {
      if (isPermission(e) || e?.code === "locked") throw e;
      // a folder we can't tidy stays as it is
    }
  }
}

// ---------- migration from the flat layout ----------
/**
 * Move a flat (layout 1) location into repository folders. Safe to stop at any point and to run again:
 *   1. read every record (flat files and anything already in repository folders), choose each record's best copy;
 *   2. write each one at its place (repo.json first); records already in place are not rewritten;
 *   3. read every written file back and compare it with what was read; any difference throws, nothing was deleted;
 *   4. await `verified()` (the caller stamps the manifest `layout: 2` here);
 *   5. only then remove the old flat copies (only files that were read and parsed, and only when the copy at the new place
 *      is the same record or a newer one).
 * Unreadable files, files that aren't records and the user's own folders are never touched.
 * -> { moved, verified, removed, skipped, folders: Map(repoId -> name) }
 */
export async function migrateFlat(ctx, { verified = async () => {}, now = Date.now() } = {}) {
  const snap = await readLocation(ctx, { withFiles: false });
  const pages = [...snap.recs.pages.values()].map((e) => e.rec);
  const folders = planFolders(pages, snap, { opaque: !!ctx.opaque });
  const place = placer(pages, folders);
  const claimed = new Set(snap.claimed);
  const written = []; // { col, rec, path }
  const blocked = new Set(); // entries and tombstones whose new place holds a damaged file
  const jobs = [];
  for (const col of COLS) for (const e of snap.recs[col].values()) jobs.push({ col, e });
  jobs.sort((a, b) => (a.col === "pages" && a.e.rec.type === "repo" ? 0 : 1) - (b.col === "pages" && b.e.rec.type === "repo" ? 0 : 1));
  for (const { col, e } of jobs) {
    const folder = place.folderOf(col, e.rec);
    const path = recordPath(folder, col, e.rec);
    if (e.copies.some((c) => c.path === path && stableJson(c.rec) === stableJson(e.rec))) {
      if (col === "pages" && e.rec.type === "repo") claimed.add(folder);
      continue; // already in place
    }
    if ((await settleRecord(ctx, col, e.rec, folder, [], claimed)) == null) {
      blocked.add(e); // a damaged file at its new place: the flat copy stays
      continue;
    }
    written.push({ col, rec: e.rec, path });
  }
  // tombstones: flat ones go to _workspace/tombstones (the record is gone, so there is no place to derive)
  const tombWritten = [];
  for (const t of snap.tombs.values()) {
    if (t.paths.every((p) => !p.startsWith("tombstones/"))) continue;
    const path = tombstonePath(WORKSPACE_DIR, t.id);
    // always: the newest deletedAt of every copy is written (a damaged file there: the flat mark stays)
    if ((await settleTombstone(ctx, t, WORKSPACE_DIR, [])) == null) {
      blocked.add(t);
      continue;
    }
    tombWritten.push({ t, path });
  }
  // verify: read everything written back
  let verifiedCount = 0;
  for (const w of written) {
    const text = await ctx.readText(w.path);
    const got = text == null ? null : await ctx.decode(text, w.col, w.rec.id);
    if (!got || stableJson(got) !== stableJson(w.rec)) throw new Error(`Migration check failed for ${w.path}; the old files were kept.`);
    verifiedCount++;
  }
  for (const w of tombWritten) {
    const text = await ctx.readText(w.path);
    const got = text == null ? null : await ctx.decode(text, "tombstones", w.t.id);
    if (!got || got.id !== w.t.id || Number(got.deletedAt) !== w.t.deletedAt) throw new Error(`Migration check failed for ${w.path}; the old files were kept.`);
    verifiedCount++;
  }
  await verified({ written: written.length, verified: verifiedCount });
  // the old flat copies: only those that were read as valid records and whose record now lives in a new place
  let removed = 0;
  for (const col of COLS) {
    for (const e of snap.recs[col].values()) {
      if (blocked.has(e)) continue;
      const target = recordPath(place.folderOf(col, e.rec), col, e.rec);
      for (const c of e.copies) {
        if (c.folder !== null) continue;
        if (stamp(c.rec) > stamp(e.rec)) continue; // never happens (the winner is the newest); a guard, not a rule
        // read it again: an edit made since (an older app, the MCP server, another device) must not be deleted unseen
        if (await removeIfUnchanged(ctx, c, col)) removed++;
        void target;
      }
    }
  }
  for (const t of snap.tombs.values()) {
    if (blocked.has(t)) continue;
    for (const p of t.paths) {
      if (!p.startsWith("tombstones/")) continue;
      const text = await ctx.readText(p);
      const cur = text == null ? null : await ctx.decode(text, "tombstones", t.id);
      if (cur && Number(cur.deletedAt) > t.deletedAt) continue; // deleted again since: keep that newer mark
      await ctx.remove(p);
      removed++;
    }
  }
  void now;
  return { moved: written.length + tombWritten.length, verified: verifiedCount, removed, skipped: snap.skipped, folders };
}

// ---------- files ----------
/** Read a file's bytes (decrypted when the location is encrypted); null when missing. Verifies size when known. */
export async function readFileBytes(ctx, path, meta) {
  if (typeof ctx.readBytes !== "function") return null;
  let bytes = await ctx.readBytes(path);
  if (bytes == null) return null;
  if (ctx.openBytes) bytes = await ctx.openBytes(meta.id, bytes);
  return bytes;
}
/**
 * Write a file's original and sidecar into `folder` (bytes first, sidecar last: a sidecar means the bytes are there), check
 * the stored size, then remove the other copies (an earlier folder). `existing`: { meta, path, folder, bytes: [{ path }] } of
 * what the location holds now, so the bytes are sent only when they are not there already.
 */
export async function settleFile(ctx, meta, bytes, folder, existing = null) {
  const bPath = filePath(folder, bytesName(meta.id, meta.ext));
  const sPath = filePath(folder, sidecarName(meta.id, meta.ext));
  const have = existing?.bytes?.some((b) => b.path === bPath) && existing.meta.sha256 === meta.sha256;
  if (!have) {
    if (!bytes) throw new Error(`The file ${meta.name} isn't in this browser, so it can't be copied.`);
    const stored = ctx.sealBytes ? await ctx.sealBytes(meta.id, bytes) : bytes;
    await ctx.writeBytes(bPath, stored, ctx.sealBytes ? "application/octet-stream" : meta.type);
    if (typeof ctx.size === "function") {
      const n = await ctx.size(bPath);
      if (n != null && n !== stored.length) throw new Error(`Couldn't verify ${bPath} after writing it (${n} of ${stored.length} bytes).`);
    }
  }
  await ctx.writeText(sPath, await ctx.encode("files", meta.id, meta));
  // anything else holding this file (another folder, an older copy of the sidecar): removed only now; never in the user's copies
  for (const c of existing?.copies ?? []) {
    if (!samePath(c.path, sPath) && !isKept(ctx, c.path)) await ctx.remove(c.path);
    for (const b of c.bytes) if (!samePath(b.path, bPath) && !isKept(ctx, b.path)) await ctx.remove(b.path);
  }
  return { bytesPath: bPath, sidecarPath: sPath };
}
/** Move a file's bytes + sidecar to `folder` by reading the old copy (checked against its sha256) and settling it. */
export async function relocateFile(ctx, entry, folder, sha256Of) {
  let bytes = null;
  let bad = null;
  for (const b of entry.bytes) {
    // another copy is tried when one can't be read or doesn't match
    try {
      const got = await readFileBytes(ctx, b.path, entry.meta);
      if (!got) continue;
      if ((await sha256Of(got)) === entry.meta.sha256) {
        bytes = got;
        break;
      }
      bad = new Error(`The file ${entry.meta.name} doesn't match its checksum; it was not moved.`);
    } catch (e) {
      if (e?.name === "NotAllowedError" || e?.code === "locked") throw e;
      bad = e;
    }
  }
  if (!bytes) throw bad ?? new Error(`The file ${entry.meta.name} could not be read from its old place.`);
  return settleFile(ctx, entry.meta, bytes, folder, { ...entry, bytes: [] }); // bytes: [] -> always written at the new place
}
