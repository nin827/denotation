// File access for the Denotation MCP server: reads and writes the Denotation JSON folder layout with strict path rules.
// Two layouts are read (see app/js/layout.js): layout 2 (manifest `layout: 2`: one folder per repository holding repo.json,
// pages/, rows/, tombstones/ and files/; pages outside any repository in _workspace/) and the older flat layout 1
// (pages/, rows/ and tombstones/ at the root, until the app has moved the folder). Files (files/<id>.<ext> + sidecar) are
// listed from their sidecars, never returned as content. A folder with a newer layout than this server knows is refused.
//   - writes only <pages|rows>/<id>.json (inside the record's repository folder in layout 2, or a new folder for a new
//     repository: repo.json, recorded first in denotation.json `folders`), tombstones/<id>.json (delete markers) and the stamp in
//     denotation.json ({ ..., updatedAt, rev, writer }, bumped after every write / delete so the app's cheap
//     check notices the change and pulls)
//   - never writes permissions.json (or anything else)
//   - never follows symlinks; pages/ and rows/ must be real directories inside the folder
//   - writes go to a temp file in the same directory, then rename
//   - an encrypted folder (denotation.json says encrypted, or an encryption job is running) is refused for every
//     read and write: the server can't decrypt it and must never write plain records into it
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { validPage, validRow } from "../app/js/vault.js";
import { sanitize, PERMISSIONS_FILE } from "../app/js/permissions.js";
import { bumpManifest, stableJson, stamp } from "../app/js/sync.js";
import { manifestEncrypted, isEnvelope } from "../app/js/crypto.js";
import { LAYOUT_VERSION, WORKSPACE_DIR, TEMP_DIR, REPO_FILE, LEGACY_DIRS, manifestLayout, repoFolderBase, repoIdOfPage } from "../app/js/layout.js";
import { cleanSidecar, parseFileName } from "../app/js/fileMeta.js";
import { recordedFolders, liveClaims, unionFolderRecords, markOf, markerText, FOLDERS_KEY, MARKER_FILE } from "../app/js/adapters/layoutIo.js";

export const ENCRYPTED_MESSAGE = "Denotation: this folder is encrypted; the AI server can't read it. " +
  "To use AI access, turn encryption off in the app (Settings \u2192 Security).";

export const ID_RE = /^[A-Za-z0-9-]{1,100}$/;
const FILE_RE = /^([A-Za-z0-9-]{1,100})\.json$/;
const COLS = ["pages", "rows"];
const DIRS = [...COLS, "tombstones"]; // tombstones/ is written, never read as records
const READ_MAX = 5 * 1024 * 1024; // skip absurdly large files
export const RECORD_MAX = 250 * 1024; // same limit the app keeps per record
export const TOMBS_DIR = "tombstones";
export const MANIFEST_FILE = "denotation.json";
const NEWER_MESSAGE = (n) => `Denotation: this folder uses layout ${n}, which is newer than this server understands. Update the Denotation MCP server.`;
const better = (a, b) => {
  const sa = stamp(a.rec);
  const sb = stamp(b.rec);
  if (sa !== sb) return sa > sb;
  const ja = stableJson(a.rec);
  const jb = stableJson(b.rec);
  return ja !== jb ? ja > jb : a.path < b.path;
};

export class FolderStore {
  constructor(folder, { readOnly = false, permissionsPath = null, exportRoot = null } = {}) {
    this.folder = path.resolve(String(folder));
    this.readOnly = !!readOnly;
    this.permissionsPath = permissionsPath ? path.resolve(String(permissionsPath)) : null;
    this.exportRoot = exportRoot ? path.resolve(String(exportRoot)) : null; // export outDir must be inside it when set
    this.root = null;
    this.writer = `mcp-${crypto.randomBytes(5).toString("hex")}`; // this server process's writer id for the stamp
    this.recorded = null; // folders recorded during the current write (bumpStamp puts them back if they were dropped)
  }

  async init() {
    const st = await fs.lstat(this.folder).catch(() => null);
    if (!st) throw new Error(`Folder not found: ${this.folder}`);
    this.root = await fs.realpath(this.folder);
    if (!(await fs.stat(this.root)).isDirectory()) throw new Error(`Not a folder: ${this.folder}`);
    const has = async (n) => !!(await fs.lstat(path.join(this.root, n)).catch(() => null));
    if (!(await has("denotation.json")) && !(await has("pages"))) {
      throw new Error(`No Denotation workspace in ${this.folder} (expected denotation.json or pages/). Connect this folder in the app first.`);
    }
    return this;
  }

  /** True when the folder is encrypted (or being encrypted / decrypted). Checked again on every call. */
  async isEncrypted() {
    return manifestEncrypted(await this.readManifest());
  }
  async assertPlain() {
    if (await this.isEncrypted()) throw new Error(ENCRYPTED_MESSAGE);
  }

  /** Resolve <col>/<name> inside the folder, refusing anything that could escape it. */
  async safePath(col, name, { forWrite = false } = {}) {
    if (!DIRS.includes(col)) throw new Error("Denotation: refused path outside pages/, rows/ and tombstones/.");
    if (!FILE_RE.test(name)) throw new Error("Denotation: refused unsafe file name.");
    const dir = path.join(this.root, col);
    let st = await fs.lstat(dir).catch(() => null);
    if (!st && forWrite) {
      await fs.mkdir(dir).catch((e) => {
        if (e.code !== "EEXIST") throw e;
      });
      st = await fs.lstat(dir);
    }
    if (!st) return null;
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`Denotation: ${col}/ is not a plain folder; refusing to use it.`);
    if ((await fs.realpath(dir)) !== path.join(this.root, col)) throw new Error("Denotation: refused path outside the folder.");
    const file = path.join(dir, name);
    if (path.dirname(file) !== dir) throw new Error("Denotation: refused unsafe path.");
    const fst = await fs.lstat(file).catch(() => null);
    if (fst && (fst.isSymbolicLink() || !fst.isFile())) throw new Error("Denotation: refused to use a link or non-file.");
    return file;
  }

  async readJson(file) {
    const st = await fs.lstat(file).catch(() => null);
    if (!st || !st.isFile() || st.size > READ_MAX) return null;
    try {
      return JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "")); // a BOM (Windows editors) is fine
    } catch {
      return null;
    }
  }
  /**
   * denotation.json, or null when there is none. A damaged one (not JSON, not an object, too big) throws: it holds the
   * layout, the encryption fields and the folder record, and guessing could write plain records into an encrypted
   * folder or into the wrong layout.
   */
  async readManifest() {
    const file = path.join(this.root, MANIFEST_FILE);
    const st = await fs.lstat(file).catch(() => null);
    if (!st) return null;
    const m = await this.readJson(file);
    if (m && typeof m === "object" && !Array.isArray(m)) return m;
    throw new Error("Denotation: denotation.json can't be read (the file is damaged). Nothing was changed; fix or remove it (the app shows the same problem when it syncs).");
  }

  /** The layout number in denotation.json (1 = flat). Throws for a layout newer than this server knows. */
  async layout() {
    const n = manifestLayout(await this.readManifest());
    if (n > LAYOUT_VERSION) throw new Error(NEWER_MESSAGE(n));
    return n;
  }

  async #isRealDir(dir) {
    const st = await fs.lstat(dir).catch(() => null);
    return !!st && st.isDirectory() && !st.isSymbolicLink();
  }
  async #readRecDir(dir, col, folder, add) {
    const valid = col === "pages" ? validPage : validRow;
    if (!(await this.#isRealDir(dir))) return;
    for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
      const m = FILE_RE.exec(ent.name);
      if (!m || !ent.isFile()) continue; // skips symlinks and folders
      const rec = await this.readJson(path.join(dir, ent.name));
      if (isEnvelope(rec)) throw new Error(ENCRYPTED_MESSAGE); // never read an envelope as data
      if (rec && valid(rec) && rec.id === m[1]) add(col, rec, path.join(dir, ent.name), folder);
    }
  }
  /** deletedAt of the newest tombstone for pages/<id> in any folder of the root (the app reads them all) or the flat tombstones/, or undefined. */
  async #repoTombstone(id) {
    let at;
    const folders = (await fs.readdir(this.root, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name !== TEMP_DIR && !LEGACY_DIRS.includes(e.name)).map((e) => e.name);
    for (const f of [...folders, null]) {
      const dir = f === null ? path.join(this.root, TOMBS_DIR) : path.join(this.root, f, TOMBS_DIR);
      if (!(await this.#isRealDir(dir))) continue;
      const t = await this.readJson(path.join(dir, `${id}.json`));
      if (t?.id === id && t.collection === "pages" && Number(t.deletedAt) > 0) at = Math.max(at ?? 0, Number(t.deletedAt));
    }
    return at;
  }
  /**
   * Every record copy in the folder, flat or in repository folders (a repository folder is one with a real repo.json; any
   * other folder is not ours and is skipped). The app's rule for copies (layoutIo liveClaims): a folder whose repo.json
   * claims a repository the manifest records under other folder names is the user's copy, and is neither read nor written.
   * -> { recs: { pages: Map(id -> { rec, path, folder, copies }), rows }, repoFolders: Map(repoId -> folder), names: Set(lower-case root names) }
   */
  async scan() {
    const recs = { pages: new Map(), rows: new Map() };
    const repoFolders = new Map();
    const repoWin = new Map();
    const add = (col, rec, file, folder) => {
      const copy = { rec, path: file, folder };
      const cur = recs[col].get(rec.id);
      if (!cur) recs[col].set(rec.id, { ...copy, copies: [copy] });
      else {
        cur.copies.push(copy);
        if (better(copy, cur)) Object.assign(cur, copy);
      }
    };
    const names = new Set();
    const layout2 = (await this.layout()) >= 2;
    const rootEnts = await fs.readdir(this.root, { withFileTypes: true });
    const recorded = layout2 ? recordedFolders(await this.readJson(path.join(this.root, MANIFEST_FILE))) : null; // after the listing, like the app
    const live = [];
    const claims = new Map(); // repoId -> [{ folder, rec, path }]
    for (const ent of rootEnts) {
      names.add(ent.name.toLowerCase());
      if (!layout2 || !ent.isDirectory() || ent.name === TEMP_DIR || LEGACY_DIRS.includes(ent.name)) continue;
      const folder = path.join(this.root, ent.name);
      if (ent.name === WORKSPACE_DIR) {
        live.push(ent.name);
        continue;
      }
      const repoFile = path.join(folder, REPO_FILE);
      const st = await fs.lstat(repoFile).catch(() => null);
      if (!st || !st.isFile() || st.isSymbolicLink()) continue;
      const rec = await this.readJson(repoFile);
      if (isEnvelope(rec)) throw new Error(ENCRYPTED_MESSAGE);
      if (!rec || !validPage(rec) || rec.type !== "repo") continue;
      const mst = await fs.lstat(path.join(folder, MARKER_FILE)).catch(() => null);
      const m = mst && mst.isFile() && !mst.isSymbolicLink() ? await this.readJson(path.join(folder, MARKER_FILE)) : null;
      const marker = typeof m?.folder === "string" && m.folder.length > 0 && m.folder.length <= 255 ? m.folder : null;
      (claims.get(rec.id) ?? claims.set(rec.id, []).get(rec.id)).push({ folder: ent.name, rec, path: repoFile, marker });
    }
    for (const [id, list] of claims) {
      // the app's marker rule (layoutIo readLocation): "other" only when the folder it names claims the same repository
      const same = (a, b) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
      for (const c of list) c.mark = c.marker != null && !same(c.marker, c.folder) && !list.some((d) => same(d.folder, c.marker)) ? "moved" : markOf(c.marker, c.folder);
      const names0 = recorded?.get(id);
      const deletedAt = names0 && !names0.length ? await this.#repoTombstone(id) : undefined;
      for (const c of liveClaims(list, names0, deletedAt)) {
        add("pages", c.rec, c.path, c.folder);
        live.push(c.folder);
        // several live folders claiming one repository: the app's rule, the newest copy (then the smaller path)
        const cur = repoWin.get(id);
        if (!cur || better(c, cur)) {
          repoWin.set(id, c);
          repoFolders.set(id, c.folder);
        }
      }
    }
    for (const f of live) {
      await this.#readRecDir(path.join(this.root, f, "pages"), "pages", f, add);
      await this.#readRecDir(path.join(this.root, f, "rows"), "rows", f, add);
    }
    // flat files: layout 1, or strays an older app version wrote into a layout-2 folder
    for (const col of COLS) await this.#readRecDir(path.join(this.root, col), col, null, add);
    return { recs, repoFolders, names };
  }

  async readCol(col) {
    const { recs } = await this.scan();
    return [...recs[col].values()].map((e) => e.rec);
  }

  /** A fresh snapshot of the workspace (re-read on every call). */
  async load() {
    await this.assertPlain();
    const { recs } = await this.scan();
    const byCreated = (a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0);
    return { pages: [...recs.pages.values()].map((e) => e.rec).sort(byCreated), rows: [...recs.rows.values()].map((e) => e.rec).sort(byCreated) };
  }

  /**
   * The files stored in the folder (layout 2): sidecar data only, never the bytes. Each: { id, name, type, size, sha256,
   * width?, height?, alt?, caption?, ext, createdAt, updatedAt, repoId (the repository folder it is in, or null) }.
   */
  async listFiles() {
    await this.assertPlain();
    if ((await this.layout()) < 2) return [];
    const { repoFolders } = await this.scan();
    const folderRepo = new Map([...repoFolders].map(([id, f]) => [f, id]));
    const out = new Map();
    for (const ent of await fs.readdir(this.root, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === TEMP_DIR || LEGACY_DIRS.includes(ent.name)) continue;
      if (ent.name !== WORKSPACE_DIR && !folderRepo.has(ent.name)) continue;
      const dir = path.join(this.root, ent.name, "files");
      if (!(await this.#isRealDir(dir))) continue;
      for (const f of await fs.readdir(dir, { withFileTypes: true })) {
        const p = parseFileName(f.name);
        if (!p || p.kind !== "sidecar" || !f.isFile()) continue;
        const meta = cleanSidecar(await this.readJson(path.join(dir, f.name)));
        if (!meta || meta.id !== p.id || meta.ext !== p.ext) continue;
        const prev = out.get(meta.id);
        if (!prev || meta.updatedAt > prev.updatedAt) out.set(meta.id, { ...meta, repoId: folderRepo.get(ent.name) ?? null });
      }
    }
    return [...out.values()];
  }

  /** permissions.json, sanitised; missing or invalid means everything no. Never written here. */
  async readPermissions() {
    const file = this.permissionsPath ?? path.join(this.root, PERMISSIONS_FILE);
    const st = await fs.lstat(file).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isFile()) return sanitize(null);
    return sanitize(await this.readJson(file));
  }

  assertWritable() {
    if (this.readOnly) throw new Error("Denotation: this server is read-only (--read-only).");
  }

  async writeAtomic(file, text) {
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(6).toString("hex")}.tmp`);
    try {
      await fs.writeFile(tmp, text, { encoding: "utf8", flag: "wx", mode: 0o644 });
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }

  /** Walk (and, for a write, create) directories below the root one name at a time: every one must be a real folder, never a link. */
  async safeDir(parts, { forWrite = false } = {}) {
    let dir = this.root;
    let real = this.root;
    for (const part of parts) {
      if (!part || part === "." || part === ".." || part !== path.basename(part)) throw new Error("Denotation: refused unsafe path.");
      dir = path.join(dir, part);
      let st = await fs.lstat(dir).catch(() => null);
      if (!st && forWrite) {
        await fs.mkdir(dir).catch((e) => {
          if (e.code !== "EEXIST") throw e;
        });
        st = await fs.lstat(dir);
      }
      if (!st) return null;
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`Denotation: ${part}/ is not a plain folder; refusing to use it.`);
      real = path.join(real, part);
      if ((await fs.realpath(dir)) !== real) throw new Error("Denotation: refused path outside the folder.");
    }
    return dir;
  }
  async #fileIn(parts, name, { forWrite = false } = {}) {
    if (!FILE_RE.test(name) && name !== REPO_FILE && name !== MARKER_FILE) throw new Error("Denotation: refused unsafe file name.");
    const dir = await this.safeDir(parts, { forWrite });
    if (!dir) return null;
    const file = path.join(dir, name);
    const fst = await fs.lstat(file).catch(() => null);
    if (fst && (fst.isSymbolicLink() || !fst.isFile())) throw new Error("Denotation: refused to use a link or non-file.");
    return file;
  }
  /** Remove a copy only if it still holds what was read (never delete an edit made since, by the app or another writer). */
  async #rmIfSame(copy) {
    const now = await this.readJson(copy.path);
    if (now === null || stableJson(now) !== stableJson(copy.rec)) return false; // gone, unreadable or changed: left alone
    await fs.rm(copy.path, { force: true });
    return true;
  }
  /** The folder name a new repository gets: its name (else its sanitised title, layout.repoFolderBase), made unique among everything in the root (case-insensitively). */
  #newFolderName(rec, names) {
    const base = repoFolderBase(rec);
    let name = base;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    return name;
  }

  async writeRecord(col, rec) {
    this.assertWritable();
    const ok = col === "pages" ? validPage(rec) : col === "rows" ? validRow(rec) : false;
    if (!ok || !ID_RE.test(rec.id)) throw new Error("Denotation: refused to write an invalid record.");
    const text = JSON.stringify(rec, null, 2);
    if (Buffer.byteLength(text) > RECORD_MAX) throw new Error(`Denotation: that ${col === "pages" ? "page" : "row"} would be larger than ${RECORD_MAX / 1024} KB.`);
    await this.assertPlain();
    if ((await this.layout()) < 2) {
      const file = await this.safePath(col, `${rec.id}.json`, { forWrite: true });
      await this.writeAtomic(file, text);
      await this.bumpStamp();
      return;
    }
    // layout 2: the record goes in its repository's folder (parent chain; a row follows its database); a new repository gets a folder
    const { recs, repoFolders, names } = await this.scan();
    const byId = new Map([...recs.pages].map(([id, e]) => [id, e.rec]));
    if (col === "pages") byId.set(rec.id, rec);
    const rid = col === "pages" ? repoIdOfPage(byId, rec.id) : repoIdOfPage(byId, rec.dbId);
    let folder = WORKSPACE_DIR;
    if (rid) folder = repoFolders.get(rid) ?? (col === "pages" && rec.type === "repo" && rec.id === rid ? this.#newFolderName(rec, names) : WORKSPACE_DIR);
    const isRepo = col === "pages" && rec.type === "repo";
    if (isRepo && rid && !repoFolders.has(rid)) {
      await this.recordFolder(rid, folder); // the manifest names a new folder before it exists
      const marker = await this.#fileIn([folder], MARKER_FILE, { forWrite: true }); // then the folder names itself, then repo.json
      await this.writeAtomic(marker, markerText(folder));
    }
    const file = await this.#fileIn(isRepo ? [folder] : [folder, col], isRepo ? REPO_FILE : `${rec.id}.json`, { forWrite: true });
    await this.writeAtomic(file, text);
    // other copies (the record used to be in another folder, or flat): removed only after the new one is in place
    const own = new Set([...repoFolders.values(), WORKSPACE_DIR]);
    // only copies in the app's own places go; another folder (the user's copy of a repository) only if it is identical
    for (const c of recs[col].get(rec.id)?.copies ?? []) if (c.path !== file && (c.folder === null || own.has(c.folder) || stableJson(c.rec) === stableJson(rec))) await this.#rmIfSame(c);
    await this.bumpStamp();
  }

  /**
   * Record a repository's folder in the manifest (`folders`, the app's list of the folders it manages; see layoutIo.js),
   * keeping every other field and entry. Not a stamp change (bumpStamp follows the write).
   */
  async recordFolder(repoId, name) {
    this.assertWritable();
    const file = path.join(this.root, MANIFEST_FILE);
    const st = await fs.lstat(file).catch(() => null);
    if (!st) return; // no manifest: nothing is recorded, so every folder stays live
    if (st.isSymbolicLink() || !st.isFile()) throw new Error("Denotation: denotation.json is not a plain file; refusing to use it.");
    const prev = await this.readJson(file);
    if (!prev || typeof prev !== "object" || Array.isArray(prev)) return; // unreadable: never rewritten
    if (manifestEncrypted(prev)) throw new Error(ENCRYPTED_MESSAGE);
    const raw = prev[FOLDERS_KEY] && typeof prev[FOLDERS_KEY] === "object" && !Array.isArray(prev[FOLDERS_KEY]) ? prev[FOLDERS_KEY] : {};
    const had = recordedFolders({ [FOLDERS_KEY]: raw })?.get(repoId) ?? [];
    this.recorded = unionFolderRecords(this.recorded, { [repoId]: name }); // put back by bumpStamp if another writer drops it meanwhile
    if (had.some((n) => n.toLowerCase() === name.toLowerCase())) return;
    const list = [...had, name];
    await this.writeAtomic(file, JSON.stringify({ ...prev, [FOLDERS_KEY]: { ...raw, [repoId]: list.length === 1 ? list[0] : list } }, null, 2));
  }

  /**
   * Bump the manifest stamp (rev + 1, updatedAt, writer) after a change, keeping the format fields.
   * Same rules as record writes: a plain file directly in the folder (no symlink), temp file + rename.
   */
  async bumpStamp() {
    this.assertWritable();
    const file = path.join(this.root, MANIFEST_FILE);
    if (path.dirname(file) !== this.root) throw new Error("Denotation: refused unsafe path.");
    const st = await fs.lstat(file).catch(() => null);
    if (st && (st.isSymbolicLink() || !st.isFile())) throw new Error("Denotation: denotation.json is not a plain file; refusing to use it.");
    const prev = st ? await this.readManifest() : null; // a damaged one throws: never rewritten
    if (manifestEncrypted(prev)) throw new Error(ENCRYPTED_MESSAGE);
    const next = bumpManifest(prev, this.writer, Date.now());
    // the folders this server recorded during the call, in case a concurrent writer dropped them
    const folders = this.recorded ? unionFolderRecords(next[FOLDERS_KEY], this.recorded) : undefined;
    this.recorded = null;
    await this.writeAtomic(file, JSON.stringify(folders ? { ...next, [FOLDERS_KEY]: folders } : next, null, 2));
  }

  /**
   * Delete rows/<id>.json and write tombstones/<id>.json ({ id, collection, deletedAt }) so the app
   * (and other devices) drop their copies instead of writing them back. The app prunes old tombstones.
   */
  async deleteRow(id) {
    this.assertWritable();
    if (!ID_RE.test(id)) throw new Error("Denotation: invalid id.");
    await this.assertPlain();
    if ((await this.layout()) < 2) {
      const tomb = await this.safePath(TOMBS_DIR, `${id}.json`, { forWrite: true });
      await this.writeAtomic(tomb, JSON.stringify({ id, collection: "rows", deletedAt: Date.now() }, null, 2));
      const file = await this.safePath("rows", `${id}.json`, { forWrite: true });
      await fs.rm(file, { force: true });
      await this.bumpStamp();
      return;
    }
    const { recs, repoFolders } = await this.scan();
    const e = recs.rows.get(id);
    const own = new Set([...repoFolders.values(), WORKSPACE_DIR]);
    const tomb = await this.#fileIn([e?.folder ?? WORKSPACE_DIR, TOMBS_DIR], `${id}.json`, { forWrite: true });
    await this.writeAtomic(tomb, JSON.stringify({ id, collection: "rows", deletedAt: Date.now() }, null, 2));
    for (const c of e?.copies ?? []) if (c.folder === null || own.has(c.folder) || stableJson(c.rec) === stableJson(e.rec)) await this.#rmIfSame(c);
    await this.bumpStamp();
  }
}
