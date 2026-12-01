// Storage locations as live storage: one optional main location plus any number of backups.
// Wraps a cache adapter (normally `local`): reads always come from the cache so the app stays fast and
// keeps working if access lapses. Locations are reached through providers (see locations.js); the
// folder (File System Access, Chromium only) is the first provider.
//
// Layout on every location (the Denotation JSON vault format). Layout 2 (manifest `layout: 2`, ticket 029; see ../layout.js):
//   denotation.json, keys.json, permissions.json at the root, then one folder per repository named by its title:
//   <Repository>/repo.json, pages/<id>.json, rows/<id>.json, tombstones/<id>.json, files/<fileId>.<ext> (+ .json sidecar);
//   pages outside any repository live in _workspace/. Layout 1 (versions before 0.3) had pages/, rows/ and tombstones/
//   at the root: the first sync with this version moves a flat location to layout 2 (layoutIo.js migrateFlat: write,
//   check, stamp `layout: 2`, only then remove the old files). A location whose manifest says a newer layout than this
//   app knows is never written (code "newer-layout"). Anything the app doesn't own is left alone.
// `rows/.deleted.json` (written by older versions of the MCP server) is read as extra tombstones, never written.
//
// Main location: two-way sync planned by ../sync.js.
//   Change detection: every writer (this app, other devices, the MCP server) stamps denotation.json with
//     { ..., updatedAt, rev, writer } after it changes records (see bumpManifest in sync.js). This device
//     remembers the stamp it last synced with (`seen` in the location config).
//   auto (default):
//     - pull: a full merge (per-record last write wins, tombstones honoured) on connect (add as main, make
//       main, permission grant, boot, switching to auto), and whenever a check finds a different stamp.
//       A check reads only denotation.json; it runs on focus / visibility and every 30 s while visible, at most
//       once per cooldown window (a focus inside the window queues one trailing check). Nothing else scans
//       the folder.
//     - push: local edits are queued (`dirty`) and written every `pushMinutes` (5 / 10 / 15 / 30 / 60, default 5,
//       per device). Each push checks the stamp first: unchanged -> write just the queued records and bump the
//       stamp; changed -> a full merge instead (never a blind overwrite). Pending edits are also pushed at once
//       (flush) on pagehide / beforeunload / hidden, on disconnect / remove / make main / switching to manual,
//       and before Pull / Push; that does not move the interval.
//   One shared cooldown (SYNC_COOLDOWN_MS) starts at the end of every pull / merge, Pull and Push (connect, make
//     main and permission grants run immediately and start it too). Checks wait for it as well; Pull / Push are
//     refused (error code "cooldown") until it ends.
//   manual: nothing is applied automatically. pull() / push() overwrite in one direction and return
//     the conflicts first unless { force: true }. A read-only check on connect / focus counts what the
//     folder has that this browser doesn't (`incoming`) and what isn't pushed yet (`unpushed`).
// Backups: copy-only. After each push / sync of the main (or, with no main, on the same push interval) and
//   when the page is hidden, the app writes changed records, tombstones and permissions.json to each backup.
//   A backup is never read back automatically and never loses a record file the app didn't delete.
//
// Encryption (optional, see ../crypto.js): an encrypted location holds keys.json (the DEK wrapped by a PIN and by
//   the recovery key) and its record files (pages/, rows/, tombstones/) are envelopes { "denotation-enc": 1, kid,
//   iv, ct } (AES-256-GCM, AAD "<dir>/<id>"). denotation.json stays plain and says { encrypted: true, keyId } plus,
//   while a job runs, encryption: { state: "encrypting" | "decrypting", startedAt }. permissions.json stays plain.
//   Readers accept plain and encrypted files (mixed state during a job). Without the key a location is "locked":
//   it is never read as data and nothing is written to it. Turning encryption on / off is a resumable job per
//   location (transform below): marker first, then every file read -> transformed -> written (the provider's write
//   replaces the file atomically: File System Access writes a swap file and swaps it in on close) -> read back and
//   verified; the marker is cleared only when every file is done, and on decrypt keys.json is deleted last.
//   The main decides: a main another device encrypted (or decrypted) is followed; a main connected for the first
//   time from this device follows this device's setting. Backups follow the setting.
//
// Deletions: the cache keeps tombstones ({ id: "<col>:<id>", col, rid, deletedAt, synced }). Unsynced
// ones are this device's deletes the main hasn't seen; synced ones mirror the main's tombstones so
// backups get them too. Tombstones older than 90 days are pruned.
import { validPage, validRow, MANIFEST } from "../vault.js";
import { PERMISSIONS_FILE } from "../permissions.js";
import { syncPermissions, loadLocalPermissions } from "./folderPermissions.js";
import { planSync, applyPlan, summarize, conflictCount, keyOf, stamp, isNoop, TOMBSTONE_TTL_MS, manifestStamp, sameStamp, bumpManifest } from "../sync.js";
import { createLocationRegistry, asProvider, sameCloudFolder, loadSyncSettings, saveSyncSettings, clampPushMinutes, loadWriterId } from "./locations.js";
import { KEYS_FILE, isEnvelope, encryptText, decryptText, sanitizeKeyFile, encFields, manifestEncrypted, sealBytes, openBytes, isSealedBytes } from "../crypto.js";
import { LAYOUT_VERSION, WORKSPACE_DIR, LEGACY_DIRS, manifestLayout, recordPath, placer, repoIdOf, ownerOf, filePath, assignFolders } from "../layout.js";
import { readLocation, planFolders, settleRecord, settleTombstone, settleFile, relocateFile, readFileBytes, pruneEmpty, migrateFlat, removeCopy, dropOldRepoFiles, moveTombstones, samePath, isKept, nextFolderRecord, recordedFolders, unionFolderRecords, ensureMarker, FOLDERS_KEY, MARKER_FILE } from "./layoutIo.js";
import { registerFlushHook } from "./indexeddb.js";
import { MAX_CLOUD_ORIGINAL_BYTES, cloudWarning } from "./oauth.js";
import { collectFileRefs, sha256Hex, bytesName, parseFileName } from "../fileMeta.js";
import { defaultFiles, linkEmbeddedImages } from "../fileStore.js";

export { encFields, manifestEncrypted };

export { loadSyncMode, saveSyncMode, loadSyncSettings, saveSyncSettings, PUSH_MINUTES, clampPushMinutes } from "./locations.js";
/** Shared by pulls / merges, manual Pull / Push and the auto checks: at most one per this window. */
export const SYNC_COOLDOWN_MS = 30_000;
export const folderSupported = () => typeof globalThis.showDirectoryPicker === "function";

const COLS = ["pages", "rows"];
const FILE_RE = /^([A-Za-z0-9-]{1,100})\.json$/;
const TOMBS = "tombstones"; // cache collection and folder directory
const LEGACY_TOMBS = "rows/.deleted.json";
const FOCUS_MERGE_MS = 5000;
const MINUTE = 60_000;
const valid = (col, r) => (col === "pages" ? validPage(r) : validRow(r));
const isPermission = (e) => e?.name === "NotAllowedError" || e?.name === "SecurityError";
const recPath = (col, id) => `${col}/${id}.json`;
const tombPath = (id) => `${TOMBS}/${id}.json`;
const tombKey = (col, id) => `${col}:${id}`;
const fromCacheTomb = (t) => ({ collection: t.col, id: t.rid, deletedAt: Number(t.deletedAt) || 0 });
const manifestText = (layout = 1) => JSON.stringify({ app: "denotation", format: "json", version: 1, ...(layout >= 2 ? { layout } : {}), exportedAt: new Date().toISOString() }, null, 2);
const ENC_DIRS = [...COLS, TOMBS];
const stripBom = (t) => (typeof t === "string" && t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
const lockedError = (msg) => Object.assign(new Error(msg), { code: "locked" });
/** Parse a record file: plain JSON, or an envelope decrypted with `dek`. null = unreadable / can't decrypt. A repo.json envelope carries its id (`id` hint) since its name doesn't. */
async function decodeText(text, dir, id, dek) {
  let v;
  try {
    v = JSON.parse(stripBom(text)); // a BOM (a file saved by a Windows editor) is fine
  } catch {
    return null;
  }
  if (!isEnvelope(v)) return v;
  if (!dek) return null;
  try {
    return JSON.parse(await decryptText(dek, dir, id ?? v.id ?? "", v));
  } catch {
    return null;
  }
}

// ---------- reading a location ----------
async function readRecords(p, col, dek = null) {
  const out = new Map();
  for (const ent of await p.list(col)) {
    const m = FILE_RE.exec(ent.name);
    if (!m || ent.kind !== "file") continue;
    try {
      const text = await p.readText(recPath(col, m[1]));
      const rec = text == null ? null : await decodeText(text, col, m[1], dek);
      if (rec && valid(col, rec) && rec.id === m[1]) out.set(rec.id, rec);
    } catch {
      // unreadable or not JSON: leave the file alone
    }
  }
  return out;
}
/** tombstones/<id>.json plus the legacy rows/.deleted.json ({ deleted: { <id>: deletedAt } }). */
async function readTombs(p, now = Date.now(), dek = null, { flat = true } = {}) {
  const out = [];
  const legacyOnly = new Set();
  const cutoff = now - TOMBSTONE_TTL_MS;
  for (const ent of flat ? await p.list(TOMBS) : []) {
    const m = FILE_RE.exec(ent.name);
    if (!m || ent.kind !== "file") continue;
    try {
      const text = await p.readText(tombPath(m[1]));
      const t = text == null ? null : await decodeText(text, TOMBS, m[1], dek);
      if (t?.id === m[1] && COLS.includes(t.collection) && Number(t.deletedAt) > 0) out.push({ collection: t.collection, id: t.id, deletedAt: Number(t.deletedAt) });
    } catch {
      // ignore
    }
  }
  try {
    const data = JSON.parse((await p.readText(LEGACY_TOMBS)) ?? "null");
    for (const [id, at] of Object.entries(data?.deleted ?? {})) {
      if (!FILE_RE.test(`${id}.json`) || !(Number(at) > cutoff)) continue;
      if (!out.some((t) => t.collection === "rows" && t.id === id)) legacyOnly.add(keyOf("rows", id));
      out.push({ collection: "rows", id, deletedAt: Number(at) });
    }
  } catch {
    // missing or unreadable
  }
  return { tombs: out, legacyOnly };
}
/**
 * denotation.json parsed: null when missing or empty; permission errors are thrown. A damaged one (not JSON, or not an
 * object) throws code "unreadable": it holds the layout, the encryption fields and the folder record, so syncing on as if
 * it were empty could write plain records into an encrypted location, or forget which folders are the app's.
 */
async function readManifestFile(p) {
  const text = stripBom(await p.readText(MANIFEST));
  if (text == null || !text.trim()) return text == null ? null : {};
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    m = undefined;
  }
  if (m && typeof m === "object" && !Array.isArray(m)) return m;
  throw Object.assign(new Error(`${MANIFEST} can't be read (the file is damaged${m === undefined ? " or cut off" : ""}). Nothing was changed; fix or remove that file and sync again.`), { code: "unreadable" });
}

export function createFolderAdapter(cache, {
  cooldownMs = SYNC_COOLDOWN_MS,
  pollMs = cooldownMs,
  clock = () => Date.now(),
  win = globalThis,
  mergeOnFocus = true,
  onConnected = syncPermissions,
  mode: initialMode,
  pushMinutes: initialPushMinutes,
  storage = globalThis.localStorage,
  writer = loadWriterId(storage ?? undefined),
  registry = createLocationRegistry({ storage: storage ?? undefined }),
  keyring = null,
  files = globalThis.indexedDB ? defaultFiles() : null,
  legacyLayout = false
} = {}) {
  // files: this browser's copy of the originals (fileStore.js); null = no file sync (no IndexedDB, tests).
  // legacyLayout: never migrate and always use the flat layout 1 (a test seam; also what a location stays in if migration is impossible).
  const settings = loadSyncSettings(storage);
  let mode = initialMode === "manual" || initialMode === "auto" ? initialMode : settings.mode;
  let pushMinutes = clampPushMinutes(initialPushMinutes ?? settings.pushMinutes);
  const locs = []; // runtime locations
  const statusFns = new Set();
  const remoteFns = new Set();
  const dirty = new Map(); // "col/id" -> [col, id]: auto-mode edits not pushed to the main yet
  const dirtyFiles = new Set(); // file ids added or edited here since the last full merge (they travel with a full merge)
  let backupDirty = false; // local edits the backups haven't been given yet (no main, or auto mode)
  let trailTimer = null; // one trailing automatic check queued by a focus inside the window
  const pending = new Set(); // manual mode: keys edited here since the last sync
  let planUnpushed = new Set(); // manual mode: keys the last check found not pushed
  let incoming = 0; // manual mode: changes the last check found in the main
  let pollTimer = null;
  let pushTimer = null;
  let nextPushAt = 0;
  let lock = Promise.resolve();
  let running = 0;
  let lastSyncEnd = 0; // end of the last pull / merge / Pull / Push (starts the shared cooldown)
  let lastCheckEnd = 0; // end of the last check (manifest read in auto, read-only plan in manual)
  let coolTimer = null;

  files?.onChange?.((ids) => {
    if (applyingFiles) return;
    for (const id of ids ?? []) dirtyFiles.add(id);
    backupDirty = true;
  });
  const main = () => locs.find((l) => l.role === "main") ?? null;
  const backups = () => locs.filter((l) => l.role === "backup");
  const ready = (l) => !!l && l.state !== "needs-permission" && l.state !== "locked";
  const paused = () => !!keyring?.paused?.();
  const dek = () => keyring?.key ?? null;
  let job = null; // { id, name, target, done, total } while an encryption job runs
  const hidden = () => win?.document?.visibilityState === "hidden";
  const pushMs = () => pushMinutes * MINUTE;
  const publicLoc = (l) => ({ id: l.id, type: l.type, name: l.name, role: l.role, state: l.state, error: l.error, addedAt: l.addedAt, lastSyncAt: l.lastSyncAt, encrypted: !!l.mode && l.mode !== "plain", encMode: l.mode ?? null, fileProblems: l.fileProblems ?? [], readProblems: l.readProblems ?? [] });
  const unpushedCount = () => (mode === "auto" ? dirty.size : new Set([...pending, ...planUnpushed]).size);
  const status = () => {
    const m = main();
    return {
      state: m ? m.state : "off",
      folderName: m?.name ?? "",
      error: m?.error ?? "",
      mode,
      pushMinutes,
      unpushed: m ? unpushedCount() : 0,
      incoming: m ? incoming : 0,
      nextPushAt: m && mode === "auto" ? nextPushAt : 0,
      cooldownUntil: m ? cooldownUntil() : 0,
      lastSyncAt: m?.lastSyncAt ?? 0,
      job: job ? { ...job } : null,
      locations: locs.map(publicLoc)
    };
  };
  const notify = () => {
    for (const f of [...statusFns]) {
      try {
        f(status());
      } catch {
        // listener errors must not break storage
      }
    }
  };
  const setLoc = (l, state, error = "") => {
    if (l.state === state && l.error === error) return;
    l.state = state;
    l.error = error;
    notify();
  };
  const failLoc = (l, e) => {
    if (e?.code === "locked") setLoc(l, "locked", e.message);
    else if (isPermission(e)) setLoc(l, "needs-permission");
    else setLoc(l, "error", e?.message ?? String(e));
  };
  const persist = () => registry.save(locs.map(({ id, type, name, role, addedAt, lastSyncAt, seen }) => ({ id, type, name, role, addedAt, lastSyncAt, seen })));
  const exclusive = (job) => {
    running++;
    const next = lock.then(job, job);
    lock = next.catch(() => {});
    return next.finally(() => running--);
  };
  const makeLoc = (cfg, provider, state) => ({ ...cfg, seen: manifestStamp(cfg.seen), name: cfg.name || provider.name, provider, state, error: "", chains: new Map(), known: null, v2: null, layout: undefined, manifestOk: false, permsAt: 0, mode: null, keyFile: null });

  // ---------- file IO on a location (serialised per file) ----------
  const serial = (l, path, job) => {
    const next = (l.chains.get(path) ?? Promise.resolve()).then(job, job);
    const tail = next.catch(() => {});
    l.chains.set(path, tail);
    tail.then(() => {
      if (l.chains.get(path) === tail) l.chains.delete(path);
    });
    return next;
  };
  const writeFile = (l, path, text) => serial(l, path, () => l.provider.writeText(path, text));
  const removeFile = (l, path) => serial(l, path, () => l.provider.remove(path));
  const wantsEnc = (l) => l.mode === "encrypted" || l.mode === "encrypting";
  /** File text for a record / tombstone on `l`: plain JSON, or an envelope when the location is encrypted. */
  const encode = async (l, dir, id, obj) => {
    if (!wantsEnc(l)) return JSON.stringify(obj, null, 2);
    if (!dek()) throw lockedError("Encrypted storage is locked. Unlock the app to sync.");
    return JSON.stringify(await encryptText(dek(), keyring.kid, dir, id, JSON.stringify(obj)));
  };
  const writeRec = async (l, col, rec) => writeFile(l, recPath(col, rec.id), await encode(l, col, rec.id, rec));
  const writeTomb = async (l, t) => writeFile(l, tombPath(t.id), await encode(l, TOMBS, t.id, { id: t.id, collection: t.collection, deletedAt: t.deletedAt }));
  /** Backups: write a plain manifest once if the location has none. */
  const ensureManifest = async (l) => {
    if (l.manifestOk) return;
    if ((await l.provider.readText(MANIFEST)) == null) await writeFile(l, MANIFEST, manifestText());
    l.manifestOk = true;
  };
  /**
   * Main: after changing the folder, bump the manifest stamp. `before` is the manifest read when this sync
   * started; if another writer changed it meanwhile, `seen` stays at `before` so the next check pulls.
   */
  /** The folder record this device last wrote to `l`, put back into any manifest it writes (another writer may have dropped a name meanwhile). */
  const withOwnFolders = (l, m) => {
    const folders = l.ownFolders ? unionFolderRecords(m[FOLDERS_KEY], l.ownFolders) : undefined;
    return folders ? { ...m, [FOLDERS_KEY]: folders } : m;
  };
  const stampManifest = async (l, before) => {
    const cur = await readManifestFile(l.provider);
    const next = withOwnFolders(l, { ...bumpManifest(cur, writer, Date.now()), ...encFields(cur) });
    await writeFile(l, MANIFEST, JSON.stringify(next, null, 2));
    l.seen = sameStamp(manifestStamp(cur), manifestStamp(before)) ? manifestStamp(next) : manifestStamp(before);
    l.manifestOk = true;
  };

  // ---------- encryption ----------
  /** Bump the manifest and set (value) / delete (undefined) encryption fields. Main: `seen` follows if no one else wrote. */
  const markManifest = async (l, patch) => {
    const cur = await readManifestFile(l.provider);
    const base = cur && Object.keys(cur).length ? cur : JSON.parse(manifestText());
    const next = withOwnFolders(l, { ...bumpManifest(base, writer, Date.now()), ...encFields(cur) });
    if (typeof base.exportedAt === "string") next.exportedAt = base.exportedAt.slice(0, 40);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    await writeFile(l, MANIFEST, JSON.stringify(next, null, 2));
    if (l.role === "main" && sameStamp(manifestStamp(cur), l.seen)) l.seen = manifestStamp(next);
    l.manifestOk = true;
    return next;
  };
  const readKeyFile = async (l) => {
    try {
      return sanitizeKeyFile(JSON.parse((await l.provider.readText(KEYS_FILE)) ?? "null"));
    } catch (e) {
      if (isPermission(e)) throw e;
      return null;
    }
  };
  /**
   * Read the location's encryption state from its manifest (and keys.json when encrypted). Sets l.mode
   * ("plain" | "encrypted" | "encrypting" | "decrypting"). Throws code "locked" when it is encrypted and this
   * browser doesn't hold its key; nothing may be read or written then.
   */
  async function inspect(l, manifest) {
    const f = encFields(manifest);
    if (!manifestEncrypted(manifest)) {
      l.mode = "plain";
      l.keyFile = null;
      return;
    }
    l.mode = f.encryption?.state ?? "encrypted";
    l.keyFile = await readKeyFile(l);
    const mineNow = keyring?.file?.() ?? null;
    // An encrypt job of ours stopped between its marker and keys.json: it resumes and writes the key file.
    if (!l.keyFile && l.mode === "encrypting" && mineNow && f.keyId === mineNow.kid && dek()) return;
    if (!l.keyFile) throw lockedError("This location is encrypted but its key file (keys.json) is missing or damaged.");
    const mine = keyring?.file?.() ?? null;
    if (mine && mine.kid !== l.keyFile.kid) throw lockedError("Encrypted with a different key than this browser uses. Turn encryption off on one of them first.");
    if (!mine || !dek()) throw lockedError("Encrypted \u2014 unlock to sync.");
    await reconcileKeyFile(l);
  }
  /** Same key on both sides: the newer key file wins (a PIN change or a new recovery key on some device). */
  async function reconcileKeyFile(l) {
    const mine = keyring?.file?.();
    const there = l.keyFile;
    if (!mine || !there || mine.kid !== there.kid || mine.updatedAt === there.updatedAt) return;
    if (mine.updatedAt > there.updatedAt) {
      await writeFile(l, KEYS_FILE, JSON.stringify(mine, null, 2));
      l.keyFile = mine;
    } else {
      // Another device changed the recovery key: take it; this browser keeps its own PIN wrap.
      const next = { ...mine, recoveryWrap: there.recoveryWrap, updatedAt: there.updatedAt };
      delete next.savedRecovery;
      if (there.savedRecovery) next.savedRecovery = there.savedRecovery;
      keyring.saveFile(next);
    }
  }
  /** Layout 2: every record file, repo.json, sidecar and original in the repository folders (names only, nothing is read). */
  async function listTransformTargets(l) {
    const out = [];
    for (const ent of await l.provider.list("")) {
      if (ent.kind !== "directory" || ent.name === "_temporary" || LEGACY_DIRS.includes(ent.name)) continue;
      const entries = await l.provider.list(ent.name);
      const has = (n, kind) => entries.some((e) => e.name === n && e.kind === kind);
      const inside = entries.filter((e) => !(e.name === MARKER_FILE && e.kind === "file")); // the folder marker is never encrypted
      const oursOnly = inside.length > 0 && inside.every((e) => e.kind === "directory" && ["pages", "rows", "tombstones", "files"].includes(e.name)); // what a deleted repository leaves
      if (ent.name !== WORKSPACE_DIR && !has("repo.json", "file") && !oursOnly) continue; // not a repository folder: not ours
      if (has("repo.json", "file")) out.push({ path: `${ent.name}/repo.json`, dir: "pages", id: null, kind: "json" });
      for (const dir of ENC_DIRS) {
        if (!has(dir, "directory")) continue;
        for (const e of await l.provider.list(`${ent.name}/${dir}`)) {
          const m = FILE_RE.exec(e.name);
          if (m && e.kind === "file") out.push({ path: `${ent.name}/${dir}/${e.name}`, dir, id: m[1], kind: "json" });
        }
      }
      if (has("files", "directory")) {
        for (const e of await l.provider.list(`${ent.name}/files`)) {
          const p = parseFileName(e.name);
          if (!p || e.kind !== "file") continue;
          if (p.kind === "sidecar") out.push({ path: `${ent.name}/files/${e.name}`, dir: "files", id: p.id, kind: "json" });
          else if (typeof l.provider.readBytes === "function") out.push({ path: `${ent.name}/files/${e.name}`, dir: "files", id: p.id, kind: "bytes" });
        }
      }
    }
    return out;
  }
  /**
   * Encrypt (target "encrypted") or decrypt (target "plain") every record file of `l` in place. Resumable:
   * files already in the target form are verified and skipped. Never deletes a record file.
   * -> { changed, skipped, failed: [path] }
   */
  async function transform(l, target, onProgress) {
    const key = dek();
    if (!keyring || !key) throw lockedError("Unlock the app first.");
    const kid = keyring.kid;
    const mine = keyring.file();
    if (!mine) throw new Error("No encryption key on this device.");
    const startedAt = Date.now();
    job = { id: l.id, name: l.name, target, done: 0, total: 0 };
    notify();
    try {
      if (target === "encrypted") {
        // inspect() ran first: the location is plain (any keys.json is stale) or already uses this key.
        const there = await readKeyFile(l);
        // Marker first (other writers stop writing plain records), then the key file, then the records.
        await markManifest(l, { encrypted: true, keyId: kid, encryption: { state: "encrypting", startedAt } });
        l.mode = "encrypting";
        if (!there || there.kid !== kid || there.updatedAt < mine.updatedAt) await writeFile(l, KEYS_FILE, JSON.stringify(mine, null, 2));
        const back = await readKeyFile(l);
        if (back?.kid !== kid) throw new Error("Couldn't write the key file (keys.json).");
        l.keyFile = back;
      } else {
        await markManifest(l, { encrypted: true, keyId: kid, encryption: { state: "decrypting", startedAt } });
        l.mode = "decrypting";
      }
      // every file this location holds that is ours: flat record files (layout 1 and strays), repository folders (layout 2)
      const targets = [];
      for (const dir of ENC_DIRS) {
        for (const ent of await l.provider.list(dir)) {
          const m = FILE_RE.exec(ent.name);
          if (m && ent.kind === "file") targets.push({ path: `${dir}/${ent.name}`, dir, id: m[1], kind: "json" });
        }
      }
      if (manifestLayout(await readManifestFile(l.provider)) >= LAYOUT_VERSION) targets.push(...(await listTransformTargets(l)));
      job.total = targets.length;
      const result = { changed: 0, skipped: 0, failed: [] };
      for (const tg of targets) {
        job.done++;
        onProgress?.({ ...job });
        if (job.done % 25 === 0) notify();
        const { path, dir } = tg;
        if (tg.kind === "bytes") {
          const bytes = await l.provider.readBytes(path);
          if (bytes == null) continue;
          const sealed = isSealedBytes(bytes);
          let plainBytes;
          try {
            plainBytes = sealed ? await openBytes(key, dir, tg.id, bytes) : bytes;
          } catch {
            result.failed.push(path);
            continue;
          }
          if ((target === "encrypted") === sealed) {
            result.skipped++;
            continue;
          }
          const out = target === "encrypted" ? await sealBytes(key, dir, tg.id, plainBytes) : plainBytes;
          await serial(l, path, () => l.provider.writeBytes(path, out, "application/octet-stream"));
          const back = await l.provider.readBytes(path);
          let ok = false;
          try {
            ok = !!back && isSealedBytes(back) === (target === "encrypted") && (await sha256Hex(isSealedBytes(back) ? await openBytes(key, dir, tg.id, back) : back)) === (await sha256Hex(plainBytes));
          } catch (e) {
            if (isPermission(e)) throw e;
          }
          if (!ok) {
            await serial(l, path, () => l.provider.writeBytes(path, bytes, "application/octet-stream"));
            throw new Error(`Couldn't verify ${path} after writing it; the original was put back. Try Sync again.`);
          }
          result.changed++;
          continue;
        }
        const text = await l.provider.readText(path);
        if (text == null) continue;
        let v;
        try {
          v = JSON.parse(text);
        } catch {
          result.skipped++; // not JSON: not ours, left alone
          continue;
        }
        const enc = isEnvelope(v);
        const id = tg.id ?? (enc ? v.id : v?.id) ?? "";
        let plain;
        try {
          plain = enc ? await decryptText(key, dir, id, v) : text;
        } catch {
          result.failed.push(path); // can't be decrypted with this key: left as it is
          continue;
        }
        if ((target === "encrypted") === enc || !v || typeof v !== "object") {
          result.skipped++;
          continue;
        }
        let next = plain;
        if (target === "encrypted") {
          const env = await encryptText(key, kid, dir, id, plain);
          next = JSON.stringify(dir === "pages" && tg.id === null ? { ...env, id } : env); // repo.json: the id hint
        }
        await writeFile(l, path, next);
        let ok = false;
        try {
          const back = await l.provider.readText(path);
          const pv = JSON.parse(back);
          ok = isEnvelope(pv) === (target === "encrypted") && (isEnvelope(pv) ? await decryptText(key, dir, id, pv) : back) === plain;
        } catch (e) {
          if (isPermission(e)) throw e;
          ok = false;
        }
        if (!ok) {
          await writeFile(l, path, text);
          throw new Error(`Couldn't verify ${path} after writing it; the original was put back. Try Sync again.`);
        }
        result.changed++;
      }
      if (target === "encrypted") {
        await markManifest(l, { encryption: undefined });
        l.mode = "encrypted";
      } else {
        await markManifest(l, { encrypted: undefined, keyId: undefined, encryption: undefined });
        l.mode = "plain";
        if (!result.failed.length) await removeFile(l, KEYS_FILE); // last: without it nothing encrypted could be read
        l.keyFile = null;
      }
      return result;
    } finally {
      job = null;
      notify();
    }
  }
  /** The mode this device wants for its locations. */
  const wantedMode = () => (keyring?.settings().files ? "encrypted" : "plain");
  /**
   * Main, at the start of a sync: inspect, resume an unfinished job, follow another device's change, or bring a
   * newly connected main to this device's setting. Returns the manifest to use as `before`.
   */
  async function settleMain(l, before) {
    await inspect(l, before);
    if (!keyring) return before;
    let target = null;
    if (l.mode === "encrypting") target = "encrypted";
    else if (l.mode === "decrypting") target = "plain";
    else if (l.mode !== wantedMode()) {
      const fresh = before == null || !l.lastSyncAt;
      // This device's own turn on / off that hasn't finished yet, or a main connected for the first time.
      if (keyring.settings().filesJob || (fresh && wantedMode() === "encrypted")) target = wantedMode();
      else keyring.saveSettings({ files: l.mode === "encrypted" }); // the main was changed by another device: follow it
    }
    if (!target) return before;
    if (!dek()) throw lockedError("Unlock the app first.");
    await transform(l, target);
    keyring.saveSettings({ files: target === "encrypted", filesJob: false });
    return readManifestFile(l.provider);
  }


  // ---------- layout v2: one folder per repository (ticket 029) ----------
  const newerLayout = (n) => Object.assign(new Error(`This location was written by a newer version of Denotation (layout ${n}). Update the app before syncing with it; nothing was changed.`), { code: "newer-layout" });
  const bytesCapable = (l) => typeof l.provider.writeBytes === "function" && typeof l.provider.readBytes === "function";
  /** What layoutIo.js needs to read and write location `l`. */
  const ctxFor = (l) => {
    const p = l.provider;
    const ctx = {
      list: (path) => p.list(path),
      readText: (path) => p.readText(path),
      decode: (text, col, id) => decodeText(text, col, id, dek()),
      encode: async (col, id, obj) => {
        const text = await encode(l, col, id, obj);
        if (col === "pages" && obj?.type === "repo" && wantsEnc(l)) return JSON.stringify({ ...JSON.parse(text), id }); // so a repo.json can be opened without knowing its folder's id
        return text;
      },
      writeText: (path, text) => writeFile(l, path, text),
      remove: (path) => removeFile(l, path),
      opaque: wantsEnc(l)
    };
    if (typeof p.removeDir === "function") ctx.removeDir = (path) => serial(l, path, () => p.removeDir(path));
    if (bytesCapable(l)) {
      ctx.readBytes = (path) => p.readBytes(path);
      ctx.writeBytes = (path, bytes, type) => serial(l, path, () => p.writeBytes(path, bytes, type));
      if (typeof p.size === "function") ctx.size = (path) => p.size(path);
      ctx.openBytes = async (id, bytes) => (isSealedBytes(bytes) ? openBytes(dek(), "files", id, bytes) : wantsEnc(l) ? Promise.reject(new Error("A file in this encrypted location isn't encrypted.")) : bytes);
      if (wantsEnc(l)) ctx.sealBytes = async (id, bytes) => {
        if (!dek()) throw lockedError("Encrypted storage is locked. Unlock the app to sync.");
        return sealBytes(dek(), "files", id, bytes);
      };
    }
    return ctx;
  };
  /**
   * Which layout `l` is in now (1 or 2), moving a flat location to layout 2 first. Throws code "newer-layout" for a
   * location this app is too old for. `manifest` = denotation.json as read (null = none).
   */
  async function ensureLayout(l, manifest) {
    const n = manifestLayout(manifest);
    if (n > LAYOUT_VERSION) throw newerLayout(n);
    if (legacyLayout) return { layout: 1, manifest };
    if (n >= LAYOUT_VERSION) return { layout: 2, manifest };
    const root = await l.provider.list("");
    const flat = root.some((e) => e.kind === "directory" && LEGACY_DIRS.includes(e.name));
    const ctx = ctxFor(l);
    if (!flat && manifest == null) {
      await markManifest(l, { layout: LAYOUT_VERSION }); // a new location starts in layout 2
      return { layout: 2, manifest: await readManifestFile(l.provider) };
    }
    // a flat location (or an empty one with an older manifest): move it
    await migrateFlat(ctx, { verified: () => markManifest(l, { layout: LAYOUT_VERSION }) });
    l.v2 = null;
    return { layout: 2, manifest: await readManifestFile(l.provider) };
  }
  const fileFolderRepo = (loc, id) => loc.folderRepo.get(loc.files.get(id)?.folder) ?? null;
  /** The final pages of `local` after `plan` (merge / pull: remote winners in, deleted out; push: just local). */
  function finalPagesOf(localPages, plan, direction) {
    if (direction === "push") return localPages;
    const byId = new Map(localPages.map((p) => [p.id, p]));
    for (const c of plan.toLocal) if (c.collection === "pages") byId.set(c.id, c.record);
    for (const c of plan.deleteLocal) if (c.collection === "pages") byId.delete(c.id);
    return [...byId.values()];
  }
  /**
   * Record in the manifest the folders this location's repositories use (`folders`, see layoutIo nextFolderRecord): before
   * a repo.json goes into a new folder, and again once the old folders are gone. Not a change of records, so the stamp
   * stays as it is. A manifest that is missing or can't be read is never rewritten (nothing is recorded: every folder
   * that claims a repository stays live).
   */
  async function recordFolders(l, loc, folders, { reread = false } = {}) {
    // nothing to change: no read (reread: always read and re-assert, since a concurrent writer may have dropped a name)
    if (!reread && loc.recorded && !nextFolderRecord({ [FOLDERS_KEY]: Object.fromEntries(loc.recorded) }, loc, folders)) return;
    const cur = await readManifestFile(l.provider);
    if (!cur || typeof cur !== "object" || !Object.keys(cur).length) return;
    const next = nextFolderRecord(cur, loc, folders);
    if (!next) {
      loc.recorded = recordedFolders(cur);
      return;
    }
    await writeFile(l, MANIFEST, JSON.stringify({ ...cur, [FOLDERS_KEY]: next }, null, 2));
    loc.recorded = recordedFolders({ [FOLDERS_KEY]: next });
    l.ownFolders = next;
  }
  const noteRepo = (loc, id, path, folder) => {
    const prev = loc.repoCopies.get(id) ?? [];
    loc.repoCopies.set(id, [{ path, folder }, ...prev.filter((c) => !samePath(c.path, path))]);
  };
  /** Remote writers over `loc` (kept up to date as it writes), shared by the main and the backups. */
  function remoteIo(l, ctx, loc, place, claimed) {
    const entryOf = (c, id) => loc.recs[c].get(id);
    const gone = new Map(); // key -> the folder a removed record was in (its tombstone goes next to where it was)
    const tombFolder = (c, id) => gone.get(keyOf(c, id)) ?? entryOf(c, id)?.folder ?? WORKSPACE_DIR;
    return {
      async putRemote(c, id, r) {
        const folder = place.folderOf(c, r);
        const e = entryOf(c, id);
        const path = await settleRecord(ctx, c, r, folder, e?.copies ?? [], claimed, []);
        if (path == null) return; // a damaged file is in the way: left as it is (listed in readProblems), tried again next sync
        loc.recs[c].set(id, { rec: r, path, folder, copies: [{ path, folder, rec: r }] });
        if (c === "pages" && r.type === "repo") noteRepo(loc, r.id, path, folder);
      },
      async removeRemote(c, id) {
        const e = entryOf(c, id);
        if (e?.folder) gone.set(keyOf(c, id), e.folder);
        let left = false;
        for (const cp of e?.copies ?? []) if (!(await removeCopy(ctx, cp, c, e.rec))) left = true; // changed since it was read (or not ours to remove): kept
        if (left) return;
        loc.recs[c].delete(id);
        if (c === "pages") {
          loc.repos.delete(id);
          loc.repoCopies.delete(id);
        }
      },
      async putTombstone(t) {
        const k = keyOf(t.collection, t.id);
        const folder = tombFolder(t.collection, t.id) ?? WORKSPACE_DIR;
        const path = await settleTombstone(ctx, t, folder, loc.tombs.get(k)?.paths ?? []);
        if (path == null) return; // a damaged file is in the way
        loc.tombs.set(k, { collection: t.collection, id: t.id, deletedAt: t.deletedAt, paths: [path] });
      },
      async removeTombstone(t, legacyOnly) {
        const k = keyOf(t.collection, t.id);
        for (const p of loc.tombs.get(k)?.paths ?? []) if (!isKept(ctx, p)) await ctx.remove(p); // the user's copies keep theirs
        loc.tombs.delete(k);
        void legacyOnly;
      }
    };
  }
  /** Repositories that were not part of the plan but sit in a folder that no longer matches their title: move them first. */
  async function settleRepos(ctx, loc, pagesFinal, folders, claimed, skip) {
    for (const repo of pagesFinal) {
      if (repo.type !== "repo" || skip.has(keyOf("pages", repo.id))) continue;
      const e = loc.recs.pages.get(repo.id);
      const want = folders.get(repo.id);
      if (!e || !want) continue;
      if (samePath(e.path, recordPath(want, "pages", e.rec)) && e.copies.length === 1) {
        claimed.add(want);
        await ensureMarker(ctx, want); // a folder from an earlier build gets its marker
        continue;
      }
      const path = await settleRecord(ctx, "pages", e.rec, want, e.copies, claimed, []);
      if (path == null) continue;
      loc.recs.pages.set(repo.id, { rec: e.rec, path, folder: want, copies: [{ path, folder: want, rec: e.rec }] });
      loc.repos.set(repo.id, want);
      noteRepo(loc, repo.id, path, want);
    }
  }
  /** Records the plan left alone but that sit in the wrong place (a repository was renamed, a page moved, a stray copy): move them. */
  async function relocateRecords(ctx, loc, place, claimed, skip, only = null) {
    let moved = 0;
    const touched = new Set();
    for (const col of COLS) {
      for (const [id, e] of [...loc.recs[col]]) {
        if (col === "pages" && e.rec.type === "repo") continue;
        if (skip.has(keyOf(col, id)) || (only && !only(col, id))) continue;
        const folder = place.folderOf(col, e.rec);
        if (samePath(e.path, recordPath(folder, col, e.rec)) && e.copies.length === 1) continue;
        for (const cp of e.copies) if (cp.folder && cp.folder !== folder) touched.add(cp.folder);
        const path = await settleRecord(ctx, col, e.rec, folder, e.copies, claimed);
        if (path == null) continue; // a damaged file is in the way: the record stays where it is
        loc.recs[col].set(id, { rec: e.rec, path, folder, copies: [{ path, folder, rec: e.rec }] });
        moved++;
      }
    }
    return { moved, touched };
  }
  let applyingFiles = false; // our own writes to the file store are not "new files"
  const warnedBig = new Set();
  /**
   * Files: sidecars sync like records (newest `updatedAt` wins, per file id) and the bytes follow by checksum: a file whose
   * sidecar says the same sha256 as the copy already in the location is never sent again. Nothing is ever deleted here.
   *   main: both ways; backup: copy-only (to the location). -> { pushed, pulled, moved, skipped }
   */
  async function syncFiles(l, ctx, loc, { pagesFinal, rowsFinal, place, folders, direction, copyOnly = false, relocateOnly = false, plan: _plan }) {
    const out = { pushed: 0, pulled: 0, moved: 0, skipped: 0, failed: 0, errors: [] };
    if (!files || !ctx.writeBytes || paused()) return out;
    // one bad file (damaged original, a refused upload) must not stop the others, nor the records' bookkeeping
    const guarded = async (meta, fn) => {
      try {
        return await fn();
      } catch (e) {
        if (isPermission(e) || e?.code === "locked" || e?.code === "needs-permission") throw e;
        out.failed++;
        if (out.errors.length < 5) out.errors.push(`${meta.name}: ${e?.message ?? e}`);
        return false;
      }
    };
    const refs = new Map();
    const addRefs = (col, rec) => {
      const ids = collectFileRefs(rec);
      if (!ids.size) return;
      const rid = repoIdOf(col, rec, place.byId);
      for (const id of ids) (refs.get(id) ?? refs.set(id, new Set()).get(id)).add(rid);
    };
    for (const p of pagesFinal) addRefs("pages", p);
    for (const r of rowsFinal) addRefs("rows", r);
    const ownerFolder = (id) => {
      const rid = ownerOf(refs, id, fileFolderRepo(loc, id));
      return (rid && folders.get(rid)) || WORKSPACE_DIR;
    };
    const claimedFolder = (folder) => folder === WORKSPACE_DIR || loc.claimed.has(folder);
    const local = await files.list();
    dirtyFiles.clear(); // this pass covers every file known now
    const localById = new Map(local.map((m) => [m.id, m]));
    const remote = [...loc.files.values()].map((e) => e.meta);
    const fp = planSync({ local: { files: local }, remote: { files: remote }, direction: "merge" });
    const limit = l.provider.cloud ? MAX_CLOUD_ORIGINAL_BYTES : Infinity;
    const push = async (meta, bytesLocal) => {
      const entry = loc.files.get(meta.id) ?? null;
      const folder = ownerFolder(meta.id);
      if (!claimedFolder(folder)) return false;
      if (meta.size > limit) {
        const key = `${l.id}/${meta.id}`;
        if (!warnedBig.has(key)) {
          warnedBig.add(key);
          cloudWarning({ type: "too-large", provider: l.provider.type, location: l.name, path: `files/${meta.name}`, size: meta.size });
        }
        out.skipped++;
        return false;
      }
      const bPath = filePath(folder, bytesName(meta.id, meta.ext));
      const have = !!entry && entry.meta.sha256 === meta.sha256 && entry.bytes.some((b) => b.path === bPath);
      let bytes = null;
      if (!have) {
        bytes = bytesLocal;
        if (!bytes && entry && entry.meta.sha256 === meta.sha256 && entry.bytes.length) bytes = await readFileBytes(ctx, entry.bytes[0].path, entry.meta);
        if (!bytes) return false; // not in this browser and not in the location: nothing to send
        if ((await sha256Hex(bytes)) !== meta.sha256) throw new Error(`The file ${meta.name} doesn't match its checksum; it was not copied.`);
      }
      const r = await settleFile(ctx, meta, bytes, folder, entry);
      const b1 = { name: bytesName(meta.id, meta.ext), path: r.bytesPath, folder };
      loc.files.set(meta.id, { meta, path: r.sidecarPath, folder, copies: [{ meta, path: r.sidecarPath, folder, bytes: [b1] }], bytes: [b1] });
      out.pushed++;
      return true;
    };
    const writes = direction !== "pull" || relocateOnly;
    applyingFiles = true;
    try {
      if (!copyOnly && direction !== "push") {
        for (const c of fp.toLocal) {
          await files.putMeta(c.record);
          out.pulled++;
        }
      }
    } finally {
      applyingFiles = false;
    }
    if ((writes || relocateOnly) && bytesCapable(l)) {
      const sent = new Set();
      for (const c of relocateOnly ? [] : fp.toRemote) {
        const m = localById.get(c.id) ?? c.record;
        if (await guarded(m, async () => push(m, await files.getBytes(m.id)))) sent.add(m.id);
      }
      // present on both sides with the same checksum: only the place may be wrong (repository renamed / page moved)
      for (const [id, e] of [...loc.files]) {
        if (sent.has(id)) continue;
        const folder = ownerFolder(id);
        if (!claimedFolder(folder)) continue;
        // copies in the user's own folders don't count: they are never moved or removed
        const mine = e.copies.filter((c) => !isKept(ctx, c.path));
        const bPaths = e.bytes.map((b) => b.path).filter((p) => !isKept(ctx, p));
        if (e.folder === folder && mine.length === 1 && bPaths.length <= 1 && bPaths.every((p) => p.startsWith(`${folder}/`))) continue;
        if (copyOnly && !localById.has(id)) continue;
        if (e.meta.size > limit) continue;
        if (!e.bytes.length) continue; // a sidecar without bytes: nothing to move
        await guarded(e.meta, async () => {
          const r = await relocateFile(ctx, e, folder, sha256Hex);
          const b1 = { name: bytesName(e.meta.id, e.meta.ext), path: r.bytesPath, folder };
          loc.files.set(id, { meta: e.meta, path: r.sidecarPath, folder, copies: [{ meta: e.meta, path: r.sidecarPath, folder, bytes: [b1] }], bytes: [b1] });
          out.moved++;
        });
      }
    }
    return out;
  }
  /** Read-only snapshot of a layout-2 main (the same shape snapshot() gives for layout 1, plus `loc`). */
  async function snapshot2(l) {
    const ctx = ctxFor(l);
    const loc = await readLocation(ctx, { withFiles: !!files && bytesCapable(l) });
    const local = { pages: await cache.list("pages"), rows: await cache.list("rows") };
    // the plan gets its own copies: linking changes records in place, and loc keeps what is on disk (removals compare with it)
    const remote = { pages: [...loc.recs.pages.values()].map((e) => structuredClone(e.rec)), rows: [...loc.recs.rows.values()].map((e) => structuredClone(e.rec)) };
    if (files) {
      await linkEmbeddedImages(cache, files, local);
      await linkEmbeddedImages(null, files, remote);
    }
    const now = Date.now();
    const { tombs: legacyTombs, legacyOnly } = await readTombs(l.provider, now, dek(), { flat: false });
    const byKey = new Map([...loc.tombs.values()].map((t) => [keyOf(t.collection, t.id), { collection: t.collection, id: t.id, deletedAt: t.deletedAt }]));
    for (const t of legacyTombs) {
      const k = keyOf(t.collection, t.id);
      if (!byKey.has(k) || byKey.get(k).deletedAt < t.deletedAt) byKey.set(k, t);
      else legacyOnly.delete(k);
    }
    const lt = await localTombs();
    return { local, remote, localTombstones: lt.filter((t) => !t.synced).map(fromCacheTomb), remoteTombstones: [...byKey.values()], legacyOnly, loc, ctx };
  }
  /** Apply `plan` to a layout-2 location, then settle everything the plan left in the wrong place. -> counts like applyPlan, plus `files`. */
  async function applyV2(l, snap, plan, direction, { copyOnly = false, getLocal, filesPush = true } = {}) {
    const { loc, ctx } = snap;
    const pagesFinal = finalPagesOf(snap.local.pages, plan, direction);
    const folders = planFolders(pagesFinal, loc, { opaque: wantsEnc(l) });
    // A backup also holds records this device doesn't have: they keep their place (their repository's folder stays as it is)
    let placePages = pagesFinal;
    if (copyOnly) {
      const mine = new Set(pagesFinal.map((p) => p.id));
      const foreign = [...loc.recs.pages.values()].map((e) => e.rec).filter((p) => !mine.has(p.id));
      placePages = [...pagesFinal, ...foreign];
      for (const p of foreign) if (p.type === "repo" && loc.repos.has(p.id)) folders.set(p.id, loc.repos.get(p.id));
    }
    const place = placer(placePages, folders);
    ctx.own = new Set([...folders.values(), WORKSPACE_DIR]); // places the app manages: anywhere else only an identical copy is removed
    ctx.keep = loc.userCopies; // the user's copies of a repository folder: never written, moved or removed
    ctx.markers = loc.markers;
    l.ownFolders = null; // set again by this sync's record
    const claimed = loc.claimed;
    const io = remoteIo(l, ctx, loc, place, claimed);
    const writes = direction !== "pull";
    // the folders first: a repo.json in a new folder (a new or renamed repository) is only live once the manifest names it
    if (writes) await recordFolders(l, loc, folders);
    const skip = new Set([...plan.toRemote, ...plan.deleteRemote].map((c) => keyOf(c.collection, c.id)));
    let moved = { moved: 0, touched: new Set() };
    if (writes) await settleRepos(ctx, loc, pagesFinal, folders, claimed, skip);
    const isRepo = (c) => c.collection === "pages" && c.record?.type === "repo";
    plan.toRemote.sort((a, b) => (isRepo(a) ? 0 : 1) - (isRepo(b) ? 0 : 1));
    const done = await applyPlan(plan, {
      getLocal: getLocal ?? ((c, id) => cache.get(c, id)),
      putLocal: (c, id, r) => cache.set(c, id, r),
      removeLocal: (c, id) => cache.remove(c, id),
      putRemote: (c, id, r) => io.putRemote(c, id, r),
      removeRemote: (c, id) => io.removeRemote(c, id),
      putTombstone: (t) => io.putTombstone(t),
      removeTombstone: (t) => (snap.legacyOnly?.has(keyOf(t.collection, t.id)) ? null : io.removeTombstone(t)),
      forgetLocalTombstone: async (t) => {
        const cur = await cache.get(TOMBS, tombKey(t.collection, t.id));
        if (cur && !cur.synced && Number(cur.deletedAt) === t.deletedAt) await cache.remove(TOMBS, cur.id);
      }
    });
    if (writes) {
      moved = await relocateRecords(ctx, loc, place, claimed, skip);
    }
    if (writes) await moveTombstones(ctx, loc, folders);
    let fileCounts = { pushed: 0, pulled: 0, moved: 0, skipped: 0, failed: 0 };
    if (files) {
      let rowsFinal = snap.local.rows;
      if (direction !== "push") {
        const dropped = new Set(plan.deleteLocal.filter((d) => d.collection === "rows").map((d) => d.id));
        const incoming = new Map(plan.toLocal.filter((c) => c.collection === "rows").map((c) => [c.id, c.record]));
        rowsFinal = [...snap.local.rows.filter((r) => !dropped.has(r.id) && !incoming.has(r.id)), ...incoming.values()];
      }
      fileCounts = await syncFiles(l, ctx, loc, { pagesFinal, rowsFinal, place, folders, direction: filesPush ? direction : "pull", copyOnly, plan, relocateOnly: !filesPush });
    }
    if (writes) {
      // last: an old repo.json (and its folder) goes only once its records, tombstones and files have all moved
      await pruneEmpty(ctx, [...moved.touched, ...snapOldFolders(loc, folders), ...loc.shells]);
      await dropOldRepoFiles(ctx, loc, folders);
      await recordFolders(l, loc, folders, { reread: true }); // the old names whose repo.json is gone leave the record
    }
    l.v2 = { loc, folders };
    l.readProblems = loc.problems ?? []; // files skipped because they couldn't be read: [{ path, reason }] (left as they are)
    l.fileProblems = fileCounts.errors ?? [];
    return { ...done, files: fileCounts, relocated: moved.moved };
  }
  /**
   * Move what is in the wrong place (folder names after encryption was turned on or off, a renamed repository) without
   * syncing any record content: the same moves a sync makes, copy-only (nothing is removed that isn't a stale copy).
   */
  async function tidyLayout(l) {
    if (legacyLayout || !ready(l)) return;
    const manifest = await readManifestFile(l.provider);
    if (manifestLayout(manifest) < LAYOUT_VERSION) return;
    const ctx = ctxFor(l);
    const loc = await readLocation(ctx, { withFiles: !!files && bytesCapable(l) });
    const snap = { local: { pages: await cache.list("pages"), rows: await cache.list("rows") }, loc, ctx, legacyOnly: new Set() };
    const plan = { toLocal: [], toRemote: [], deleteLocal: [], deleteRemote: [], writeTombstones: [], removeTombstones: [], forgetLocalTombstones: [] };
    await applyV2(l, snap, plan, "push", { copyOnly: true, filesPush: false });
    if (l.role === "main") await stampManifest(l, manifest);
  }
  /** Repository folders left behind by a rename: holding nothing now that the repository has a different folder. */
  function snapOldFolders(loc, folders) {
    const want = new Set(folders.values());
    const out = new Set();
    for (const f of loc.claimed) if (!want.has(f) && f !== WORKSPACE_DIR) out.add(f);
    return out;
  }

  // ---------- local tombstones ----------
  const localTombs = () => cache.list(TOMBS);
  /** After a main sync: mirror its tombstones locally (synced) and prune old ones. */
  async function recordKnownTombs(remoteTombs, plan, now = Date.now()) {
    const final = new Map(remoteTombs.map((t) => [keyOf(t.collection, t.id), t]));
    for (const t of plan.removeTombstones) final.delete(keyOf(t.collection, t.id));
    for (const t of plan.writeTombstones) final.set(keyOf(t.collection, t.id), t);
    const cutoff = now - TOMBSTONE_TTL_MS;
    const have = new Map((await localTombs()).map((t) => [keyOf(t.col, t.rid), t]));
    for (const [k, t] of final) {
      const cur = have.get(k);
      if (t.deletedAt < cutoff || (cur && (cur.deletedAt >= t.deletedAt || !cur.synced))) continue;
      await cache.set(TOMBS, tombKey(t.collection, t.id), { id: tombKey(t.collection, t.id), col: t.collection, rid: t.id, deletedAt: t.deletedAt, synced: true });
    }
    for (const [k, cur] of have) {
      if (cur.deletedAt < cutoff || (cur.synced && !final.has(k))) await cache.remove(TOMBS, cur.id);
    }
  }

  // ---------- main: snapshot, plan, apply ----------
  async function snapshot(l) {
    const local = {};
    const remote = {};
    for (const col of COLS) {
      local[col] = await cache.list(col);
      remote[col] = [...(await readRecords(l.provider, col, dek())).values()];
    }
    const lt = await localTombs();
    const { tombs, legacyOnly } = await readTombs(l.provider, Date.now(), dek());
    return { local, remote, localTombstones: lt.filter((t) => !t.synced).map(fromCacheTomb), remoteTombstones: tombs, legacyOnly };
  }
  const mainIo = (l, snap) => ({
    getLocal: (c, id) => cache.get(c, id),
    putLocal: (c, id, r) => cache.set(c, id, r),
    removeLocal: (c, id) => cache.remove(c, id),
    putRemote: (c, id, r) => writeRec(l, c, r),
    removeRemote: (c, id) => removeFile(l, recPath(c, id)),
    putTombstone: (t) => writeTomb(l, t),
    removeTombstone: (t) => (snap.legacyOnly.has(keyOf(t.collection, t.id)) ? null : removeFile(l, tombPath(t.id))),
    forgetLocalTombstone: async (t) => {
      const cur = await cache.get(TOMBS, tombKey(t.collection, t.id));
      if (cur && !cur.synced && Number(cur.deletedAt) === t.deletedAt) await cache.remove(TOMBS, cur.id);
    }
  });
  const cooldownUntil = () => (lastSyncEnd + cooldownMs > clock() ? lastSyncEnd + cooldownMs : 0);
  /** Start the shared cooldown now; tell listeners when it ends so buttons can re-enable. */
  const startCooldown = () => {
    lastSyncEnd = clock();
    clearTimeout(coolTimer);
    if (!cooldownMs) return;
    coolTimer = setTimeout(notify, cooldownMs + 5);
    coolTimer.unref?.();
  };
  const guardCooldown = () => {
    const left = cooldownUntil() - clock();
    if (left > 0) throw Object.assign(new Error(`Please wait ${Math.ceil(left / 1000)} s before the next Pull or Push.`), { code: "cooldown", waitMs: left });
  };
  /** Take (and forget) the queued auto-mode edits. */
  const takeDirty = () => {
    const keys = [...dirty.values()];
    dirty.clear();
    return keys;
  };
  const requeue = (keys) => {
    for (const [c, id] of keys) if (!dirty.has(`${c}/${id}`)) dirty.set(`${c}/${id}`, [c, id]);
  };
  const clearTimers = () => {
    takeDirty();
    clearTimeout(trailTimer);
    trailTimer = null;
  };

  /** Run a merge / push / pull against the main (a full scan). Returns { applied, plan, conflicts, counts }. */
  function runSync(direction, { force = false, quiet = false } = {}) {
    return exclusive(async () => {
      const l = main();
      if (!l) throw new Error("No main storage location is set. Connect a folder first.");
      if (!ready(l)) throw Object.assign(new Error(`No access to "${l.name}" yet. Reconnect it first.`), { code: "needs-permission" });
      if (!quiet) setLoc(l, "syncing");
      const taken = takeDirty(); // the snapshot already holds every pending local edit
      let applied = false;
      try {
        if (paused()) throw lockedError("Encrypted storage is locked. Unlock the app to sync.");
        let before = await settleMain(l, await readManifestFile(l.provider));
        const lay = direction === "pull" && manifestLayout(before) < LAYOUT_VERSION && !legacyLayout ? { layout: 1, manifest: before } : await ensureLayout(l, before);
        if (lay.manifest !== before) before = lay.manifest;
        l.layout = lay.layout;
        const snap = lay.layout === 2 ? await snapshot2(l) : await snapshot(l);
        const plan = planSync({ ...snap, direction, now: Date.now() });
        if (direction !== "merge" && conflictCount(plan) && !force) {
          setLoc(l, "synced");
          return { applied: false, plan, conflicts: plan.conflicts, counts: summarize(plan) };
        }
        const done = lay.layout === 2 ? await applyV2(l, snap, plan, direction) : await applyPlan(plan, mainIo(l, snap));
        const changedRemote = done.pushed || done.deletedRemote || plan.writeTombstones.length || plan.removeTombstones.length || done.relocated || done.files?.pushed || done.files?.moved;
        if (direction !== "pull" && (changedRemote || before == null)) await stampManifest(l, before);
        else l.seen = manifestStamp(before);
        await recordKnownTombs(snap.remoteTombstones, plan);
        l.lastSyncAt = Date.now();
        persist();
        pending.clear();
        planUnpushed = new Set();
        incoming = 0;
        setLoc(l, "synced");
        applied = true;
        clearTimeout(trailTimer); // this sync satisfies a queued focus check
        trailTimer = null;
        if (!quiet || !isNoop(plan) || taken.length) notify();
        if (done.pulled || done.deletedLocal) for (const f of [...remoteFns]) f(done);
        await runBackups();
        return { applied: true, plan, conflicts: plan.conflicts, counts: done };
      } catch (e) {
        failLoc(l, e);
        throw e;
      } finally {
        if (applied || direction === "merge") startCooldown();
        if (!applied && mode === "auto") requeue(taken); // nothing was written: keep them queued
      }
    });
  }
  /** Read-only: how many changes each side has that the other doesn't (manual mode footer). */
  function check() {
    return exclusive(async () => {
      const l = main();
      if (!ready(l)) return { unpushed: 0, incoming: 0 };
      try {
        const manifest = await readManifestFile(l.provider);
        await inspect(l, manifest);
        if (manifestLayout(manifest) > LAYOUT_VERSION) throw newerLayout(manifestLayout(manifest));
        const snap = manifestLayout(manifest) >= LAYOUT_VERSION && !legacyLayout ? await snapshot2(l) : await snapshot(l); // read-only: a flat location is read as it is, never moved here
        const plan = planSync({ ...snap, direction: "merge" });
        planUnpushed = new Set([...plan.toRemote, ...plan.deleteRemote].map((c) => keyOf(c.collection, c.id)));
        incoming = plan.toLocal.length + plan.deleteLocal.length;
        setLoc(l, "synced");
        notify();
        return { unpushed: status().unpushed, incoming };
      } catch (e) {
        failLoc(l, e);
        throw e;
      } finally {
        lastCheckEnd = clock();
      }
    });
  }

  // ---------- auto mode: cheap checks and interval pushes ----------
  /** Does the main's manifest stamp differ from the one this device last synced with? Reads only denotation.json. */
  async function folderChanged(l) {
    return !sameStamp(manifestStamp(await readManifestFile(l.provider)), l.seen);
  }
  /** Auto check: read the stamp; pull (full merge) only if another writer changed the folder. */
  async function autoCheck() {
    const l = main();
    if (!ready(l) || mode !== "auto" || paused()) return { pulled: false };
    const changed = await exclusive(async () => {
      try {
        return await folderChanged(l);
      } catch (e) {
        failLoc(l, e);
        throw e;
      } finally {
        lastCheckEnd = clock();
      }
    });
    if (!changed || main() !== l || mode !== "auto") return { pulled: false };
    const r = await runSync("merge", { quiet: true });
    return { pulled: true, counts: r.counts };
  }
  /** The repository a cached record belongs to, walking parentId in the cache (the final state is what the cache holds). */
  async function repoOfCached(col, rec) {
    let page = col === "pages" ? rec : await cache.get("pages", rec.dbId);
    for (let n = 0; page && n < 1000; n++) {
      if (page.type === "repo") return page.id;
      page = page.parentId ? await cache.get("pages", page.parentId) : null;
    }
    return null;
  }
  /** Queued key for a layout-2 main: write the record where it belongs (not renaming folders: a full merge does that) or delete it. */
  async function pushKey2(l, col, id) {
    const { loc } = l.v2;
    const ctx = ctxFor(l);
    ctx.own = new Set([...loc.repos.values(), WORKSPACE_DIR]);
    ctx.keep = loc.userCopies;
    ctx.markers = loc.markers;
    ctx.unreadable = loc.unreadable; // damaged files the last read found: never overwritten
    // a repo.json goes into a folder only once the manifest records that folder for it
    const recordFolder = async (rid, folder) => {
      if (loc.recorded?.get(rid)?.some((n) => samePath(n, folder))) return;
      await recordFolders(l, loc, new Map([...loc.repos, [rid, folder]]));
    };
    const key = keyOf(col, id);
    void key;
    const rec = await cache.get(col, id);
    if (rec) {
      const rid = await repoOfCached(col, rec);
      let folder = rid ? loc.repos.get(rid) : WORKSPACE_DIR;
      // a repo.json is only ever written into a folder that is free or already this repository's: another repository may
      // have taken the name since the last full merge (read before write; the tagged name otherwise)
      const safeFolder = async (repoRec, name) => {
        const there = name ? await ctx.readText(`${name}/repo.json`) : null;
        const who = there == null ? null : await ctx.decode(there, "pages", null);
        if (there != null && !who) throw new Error(`${name}/repo.json can't be read; nothing was written there.`);
        if (!who || who.id === repoRec.id) return name;
        return assignFolders([repoRec], { opaque: wantsEnc(l), reserved: [...loc.repos.values(), ...loc.foreign, ...loc.claimed, name] }).get(repoRec.id);
      };
      if (rid && !folder) {
        // a repository created since the last full merge: its folder first (repo.json before anything else goes in)
        const repoRec = col === "pages" && rec.id === rid ? rec : await cache.get("pages", rid);
        if (!repoRec) folder = WORKSPACE_DIR;
        else {
          folder = await safeFolder(repoRec, assignFolders([repoRec], { opaque: wantsEnc(l), reserved: [...loc.repos.values(), ...loc.foreign, ...loc.claimed] }).get(rid));
          await recordFolder(rid, folder);
          if (col !== "pages" || rec.id !== rid) {
            const e0 = loc.recs.pages.get(rid);
            const path0 = await settleRecord(ctx, "pages", repoRec, folder, e0?.copies ?? [], loc.claimed, []);
            if (path0 == null) return; // a damaged file is in the way
            loc.recs.pages.set(rid, { rec: repoRec, path: path0, folder, copies: [{ path: path0, folder, rec: repoRec }] });
            loc.repos.set(rid, folder);
            noteRepo(loc, rid, path0, folder);
          }
        }
      } else if (rid && col === "pages" && rec.id === rid) {
        folder = await safeFolder(rec, folder);
        await recordFolder(rid, folder);
      }
      const e = loc.recs[col].get(id);
      if (e && e.folder !== folder && col === "pages") l.v2.needMerge = true; // a page moved to another repository: its subtree follows in a full merge
      if (e && col === "pages" && rec.type !== "repo" && e.rec.type === "repo") l.v2.needMerge = true;
      const path = await settleRecord(ctx, col, rec, folder, e?.copies ?? [], loc.claimed, []);
      if (path == null) return; // a damaged file is in the way: left as it is (readProblems), tried again next sync
      loc.recs[col].set(id, { rec, path, folder, copies: [{ path, folder, rec }] });
      if (col === "pages" && rec.type === "repo") {
        loc.repos.set(rec.id, folder);
        noteRepo(loc, rec.id, path, folder);
      }
      return;
    }
    const t = await cache.get(TOMBS, tombKey(col, id));
    if (!t || t.synced) return;
    const e = loc.recs[col].get(id);
    // Don't delete a copy edited in the main after this delete; the next merge pulls it back.
    if (e && stamp(e.rec) > t.deletedAt) return;
    for (const cp of e?.copies ?? []) if (!(await removeCopy(ctx, cp, col, e.rec))) return; // changed since: the next merge decides
    if (col === "pages" && e?.rec.type === "repo") l.v2.needMerge = true; // a deleted repository: files other repositories use move out of its folder
    loc.recs[col].delete(id);
    if (col === "pages") {
      loc.repos.delete(id);
      loc.repoCopies.delete(id);
    }
    const old = loc.tombs.get(key);
    const path = await settleTombstone(ctx, fromCacheTomb(t), e?.folder ?? WORKSPACE_DIR, old?.paths ?? []);
    if (path == null) return; // a damaged file is in the way
    loc.tombs.set(key, { collection: col, id, deletedAt: t.deletedAt, paths: [path] });
    await cache.set(TOMBS, t.id, { ...t, synced: true });
  }
  /** Write one queued key to the main: the cached record, or its delete (tombstone). */
  async function pushKey(l, col, id) {
    if (l.layout === 2 && l.v2) return pushKey2(l, col, id);
    const rec = await cache.get(col, id);
    if (rec) return void (await writeRec(l, col, rec));
    const t = await cache.get(TOMBS, tombKey(col, id));
    if (!t || t.synced) return;
    // Don't delete a copy edited in the main after this delete; the next merge pulls it back.
    let there = null;
    try {
      const text = await l.provider.readText(recPath(col, id));
      there = text == null ? null : await decodeText(text, col, id, dek());
    } catch (e) {
      if (isPermission(e)) throw e;
      there = null;
    }
    if (there && stamp(there) > t.deletedAt) return;
    await removeFile(l, recPath(col, id));
    await writeTomb(l, fromCacheTomb(t));
    await cache.set(TOMBS, t.id, { ...t, synced: true });
  }
  /**
   * Push the queued edits now. Checks the stamp first: unchanged -> write just those records and bump the
   * stamp; changed -> a full merge (pull + push, newest wins). Then copies to the backups.
   */
  async function autoPush() {
    const l = main();
    if (!ready(l) || mode !== "auto" || !dirty.size || paused()) return null;
    const r = await exclusive(async () => {
      if (main() !== l || !dirty.size) return { done: true };
      let before;
      try {
        before = await readManifestFile(l.provider);
      } catch (e) {
        failLoc(l, e);
        throw e;
      }
      // Never synced with this folder yet (just added, or its folder was changed): a full merge, not a partial push.
      if (!l.lastSyncAt || !sameStamp(manifestStamp(before), l.seen)) return { merge: true };
      // layout 2 needs what the last full merge learned (where every record is); new files go with a full merge too
      if (l.layout === undefined || (l.layout === 2 && (!l.v2 || dirtyFiles.size))) return { merge: true };
      const keys = takeDirty();
      try {
        for (const [col, id] of keys) await pushKey(l, col, id);
        await stampManifest(l, before);
        l.lastSyncAt = Date.now();
        persist();
        if (l.state !== "synced") setLoc(l, "synced");
        notify();
        const again = !!l.v2?.needMerge;
        if (l.v2) l.v2.needMerge = false;
        return { done: true, pushed: keys.length, merge: again };
      } catch (e) {
        requeue(keys);
        failLoc(l, e);
        throw e;
      }
    });
    if (r.merge) return runSync("merge", { quiet: true });
    if (r.pushed) await runBackups();
    return r;
  }
  const schedule = (col, id) => {
    const l = main();
    if (l) {
      const before = unpushedCount();
      if (mode === "manual") pending.add(keyOf(col, id));
      else dirty.set(`${col}/${id}`, [col, id]);
      if (unpushedCount() !== before) notify();
    }
    if (!l || mode === "auto") backupDirty = true;
  };
  /** The push interval: a fixed clock (connect / settings start it), not moved by the final pushes on hide. */
  const onPushTick = () => {
    nextPushAt = clock() + pushMs();
    pushTimer = setTimeout(onPushTick, pushMs());
    pushTimer.unref?.();
    const l = main();
    if (paused()) {
      // locked with encryption in use: wait for the unlock
    } else if (l) {
      if (mode === "auto" && dirty.size && ready(l)) autoPush().catch(() => {});
    } else if (backupDirty) runBackups().catch(() => {});
    notify();
  };
  const startPushTimer = (restart = false) => {
    if (pushTimer && !restart) return;
    clearTimeout(pushTimer);
    nextPushAt = clock() + pushMs();
    pushTimer = setTimeout(onPushTick, pushMs());
    pushTimer.unref?.();
  };

  // ---------- backups ----------
  async function runBackups() {
    backupDirty = false;
    for (const l of backups()) if (ready(l)) await runBackup(l).catch(() => {});
  }
  /**
   * Queue a copy to backup `l` (one at a time per backup). explicit (Back Up Now): re-read the backup in full and show
   * "Copying…" from the start (as does a first copy); an auto copy shows it only once it has something to write. A failed copy forgets the
   * cached listing, so the next one re-reads the backup (it may have been changed outside the app).
   * -> resolves "paused" when nothing was copied because encrypted storage is locked.
   */
  function runBackup(l, opts) {
    l.busy = (l.busy ?? Promise.resolve()).then(() => backupOnce(l, opts)).catch((e) => {
      l.known = null;
      l.v2 = null;
      if (l.role === "backup" && locs.includes(l)) failLoc(l, e);
    });
    return l.busy;
  }
  const planWrites = (plan) => plan.toRemote.length + plan.deleteRemote.length + plan.writeTombstones.length + plan.removeTombstones.length > 0;
  async function backupOnce(l, { explicit = false } = {}) {
    if (l.role !== "backup" || !ready(l)) return;
    if (paused()) return "paused";
    if (explicit) {
      l.known = null;
      l.v2 = null;
    }
    // "Copying…": from the start for Back Up Now, else only once there is something to write (no flicker)
    const prev = { state: l.state, error: l.error };
    let shown = false;
    const ui = {
      show() {
        if (shown || l.role !== "backup" || (l.state !== "synced" && l.state !== "error")) return;
        shown = true;
        setLoc(l, "syncing");
      },
      // the location stopped being a backup (Make Main, Remove) during an await: stop, and undo "Copying…"
      gone() {
        if (l.role === "backup" && locs.includes(l)) return false;
        if (shown && l.role !== "main" && l.state === "syncing") setLoc(l, prev.state, prev.error);
        return true;
      }
    };
    if (explicit || !l.lastSyncAt) ui.show(); // Back Up Now and a first copy: from the start
    // Backups follow this device's setting (which follows the main); resume or start a job first.
    await inspect(l, await readManifestFile(l.provider));
    if (ui.gone()) return;
    if (keyring && l.mode !== wantedMode()) {
      await transform(l, wantedMode());
      l.known = null;
      l.v2 = null;
      if (ui.gone()) return;
    }
    // layout: a flat location is moved to layout 2 first (a new one starts there)
    const lay = await ensureLayout(l, await readManifestFile(l.provider));
    if (ui.gone()) return;
    l.layout = lay.layout;
    if (lay.layout === 2) return backupOnce2(l, ui);
    const now = Date.now();
    if (!l.known) {
      const records = new Map();
      for (const col of COLS) for (const r of (await readRecords(l.provider, col, dek())).values()) records.set(keyOf(col, r.id), { collection: col, id: r.id, at: stamp(r), rec: r });
      const tombs = new Map((await readTombs(l.provider, now, dek())).tombs.map((t) => [keyOf(t.collection, t.id), t]));
      if (ui.gone()) return;
      l.known = { records, tombs };
    }
    if (!main()) for (const t of await localTombs()) if (t.deletedAt < now - TOMBSTONE_TTL_MS) await cache.remove(TOMBS, t.id);
    const remote = { pages: [], rows: [] };
    for (const r of l.known.records.values()) remote[r.collection].push(r.rec ?? { id: r.id, updatedAt: r.at });
    const local = {};
    for (const col of COLS) local[col] = await cache.list(col);
    const plan = planSync({ local, remote, localTombstones: (await localTombs()).map(fromCacheTomb), remoteTombstones: [...l.known.tombs.values()], direction: "push", now });
    // Copy-only: never delete a record file this device has no delete for.
    const foreign = new Set(plan.conflicts.newerRemote.filter((c) => c.reason === "only-remote").map((c) => keyOf(c.collection, c.id)));
    plan.deleteRemote = plan.deleteRemote.filter((c) => !foreign.has(keyOf(c.collection, c.id)));
    plan.writeTombstones = plan.writeTombstones.filter((t) => !foreign.has(keyOf(t.collection, t.id)));
    plan.forgetLocalTombstones = [];
    if (ui.gone()) return;
    if (planWrites(plan)) ui.show();
    await applyPlan(plan, {
      getLocal: (c, id) => cache.get(c, id),
      putRemote: async (c, id, r) => {
        await writeRec(l, c, r);
        l.known.records.set(keyOf(c, id), { collection: c, id, at: stamp(r), rec: r });
      },
      removeRemote: async (c, id) => {
        await removeFile(l, recPath(c, id));
        l.known.records.delete(keyOf(c, id));
      },
      putTombstone: async (t) => {
        await writeTomb(l, t);
        l.known.tombs.set(keyOf(t.collection, t.id), t);
      },
      removeTombstone: async (t) => {
        await removeFile(l, tombPath(t.id));
        l.known.tombs.delete(keyOf(t.collection, t.id));
      }
    });
    await ensureManifest(l);
    const perms = loadLocalPermissions();
    if (perms.updatedAt > 0 && l.permsAt !== perms.updatedAt) {
      await writeFile(l, PERMISSIONS_FILE, JSON.stringify(perms, null, 2));
      l.permsAt = perms.updatedAt;
    }
    const first = !l.lastSyncAt;
    l.lastSyncAt = now;
    persist();
    if (l.state !== "synced") setLoc(l, "synced");
    else if (first || !isNoop(plan)) notify();
  }

  /** A backup in layout 2: the same moves as the main, copy-only (nothing the app didn't delete itself is removed). */
  async function backupOnce2(l, ui) {
    const ctx = ctxFor(l);
    const now = Date.now();
    if (!l.v2) {
      const read = await readLocation(ctx, { withFiles: !!files && bytesCapable(l) });
      if (ui.gone()) return;
      l.v2 = { loc: read };
      l.readProblems = read.problems ?? [];
    }
    const loc = l.v2.loc;
    if (!main()) for (const t of await localTombs()) if (t.deletedAt < now - TOMBSTONE_TTL_MS) await cache.remove(TOMBS, t.id);
    const local = { pages: await cache.list("pages"), rows: await cache.list("rows") };
    if (files) await linkEmbeddedImages(cache, files, local);
    const remote = { pages: [], rows: [] };
    // the records themselves (not just stamps): "push" rewrites a same-stamp copy only when its content differs
    for (const col of COLS) for (const e of loc.recs[col].values()) remote[col].push(e.rec);
    const remoteTombstones = [...loc.tombs.values()].map((t) => ({ collection: t.collection, id: t.id, deletedAt: t.deletedAt }));
    const plan = planSync({ local, remote, localTombstones: (await localTombs()).map(fromCacheTomb), remoteTombstones, direction: "push", now });
    // Copy-only: never delete a record file this device has no delete for.
    const foreign = new Set(plan.conflicts.newerRemote.filter((c) => c.reason === "only-remote").map((c) => keyOf(c.collection, c.id)));
    plan.deleteRemote = plan.deleteRemote.filter((c) => !foreign.has(keyOf(c.collection, c.id)));
    plan.writeTombstones = plan.writeTombstones.filter((t) => !foreign.has(keyOf(t.collection, t.id)));
    plan.forgetLocalTombstones = [];
    if (ui.gone()) return;
    if (planWrites(plan)) ui.show();
    applyingFiles = true;
    try {
      await applyV2(l, { local, loc, ctx, legacyOnly: new Set() }, plan, "push", { copyOnly: true });
    } finally {
      applyingFiles = false;
    }
    l.v2 = { loc };
    const perms = loadLocalPermissions();
    if (perms.updatedAt > 0 && l.permsAt !== perms.updatedAt) {
      await writeFile(l, PERMISSIONS_FILE, JSON.stringify(perms, null, 2));
      l.permsAt = perms.updatedAt;
    }
    const first = !l.lastSyncAt;
    l.lastSyncAt = now;
    persist();
    if (l.state !== "synced") setLoc(l, "synced");
    else if (first || !isNoop(plan)) notify();
  }

  // ---------- locations ----------
  const sameHandle = async (a, b) => {
    if (!a || !b) return false;
    if (a === b || sameCloudFolder(a, b)) return true;
    try {
      return typeof a.isSameEntry === "function" ? await a.isSameEntry(b) : false;
    } catch {
      return false;
    }
  };
  /** Insert a location synchronously (its handle is stored in the background). */
  function insertLoc(h, role, state) {
    const provider = asProvider(h);
    const l = makeLoc({ id: registry.newId(), type: provider.type, name: provider.name, role: "backup", addedAt: Date.now(), lastSyncAt: 0, seen: null }, provider, state);
    const saved = Promise.resolve(registry.putHandle(l.id, provider.handle ?? h)).catch(() => {});
    locs.push(l);
    if (role === "main") {
      const old = main();
      if (old) dropLoc(old);
      l.role = "main";
    }
    persist();
    notify();
    return { l, saved };
  }
  async function addLoc(h, role, state) {
    const provider = asProvider(h);
    for (const l of locs) if (await sameHandle(l.provider.handle ?? l.provider, provider.handle ?? provider)) throw new Error(`"${l.name}" is already connected.`);
    const { l, saved } = insertLoc(h, role, state);
    await saved;
    return l;
  }
  async function dropLoc(l) {
    const i = locs.indexOf(l);
    if (i < 0) return;
    if (l.role === "main") {
      clearTimers();
      pending.clear();
      planUnpushed = new Set();
      incoming = 0;
    }
    locs.splice(i, 1);
    await Promise.all([...l.chains.values()]);
    await registry.deleteHandle(l.id).catch(() => {});
    persist();
    notify();
  }
  /** Auto checks every pollMs (30 s) while visible, each at most once per cooldown window. A location in "error" is retried with a full sync. */
  const ensurePoll = () => {
    if (pollTimer || !pollMs) return;
    pollTimer = setInterval(() => {
      const l = main();
      if (!l || l.state !== "synced" && l.state !== "error" || mode !== "auto" || running || hidden() || paused()) return;
      if (clock() - Math.max(lastSyncEnd, lastCheckEnd) < Math.max(cooldownMs, pollMs * 0.9)) return;
      (l.state === "error" ? runSync("merge", { quiet: true }) : autoCheck()).catch(() => {});
    }, Math.max(10, Math.floor(Math.min(pollMs, Math.max(cooldownMs, 1)) / 3)));
    pollTimer.unref?.();
  };
  const plain = (r) => ({ pulled: r.counts.pulled, pushed: r.counts.pushed, deleted: r.counts.deleted });

  const adapter = {
    name: "folder",
    get label() {
      const m = main();
      return m ? `folder "${m.name}"` : cache.label;
    },
    auth: cache.auth ?? null,
    note: cache.note,
    cache,
    list: (col, filter) => cache.list(col, filter),
    get: (col, id) => cache.get(col, id),
    async set(col, id, data) {
      await cache.set(col, id, data);
      if (COLS.includes(col)) schedule(col, id);
    },
    /** Batched set(): one cache write call, then every record is queued for the push like set() does. */
    async setMany(col, records) {
      try {
        if (typeof cache.setMany === "function") await cache.setMany(col, records);
        else for (const r of records) await cache.set(col, r.id, r);
      } catch (e) {
        // Part of the batch may be saved (e.g. quota): queue exactly the records the cache now holds, as set() would have.
        if (COLS.includes(col)) for (const r of records) if (JSON.stringify(await cache.get(col, r.id).catch(() => null)) === JSON.stringify(r)) schedule(col, r.id);
        throw e;
      }
      if (COLS.includes(col)) for (const r of records) schedule(col, r.id);
    },
    async remove(col, id) {
      await cache.remove(col, id);
      if (!COLS.includes(col) || !locs.length) return;
      await cache.set(TOMBS, tombKey(col, id), { id: tombKey(col, id), col, rid: id, deletedAt: Date.now(), synced: false });
      schedule(col, id);
    },
    status,
    get connected() {
      return !!main();
    },
    get mode() {
      return mode;
    },
    get pushMinutes() {
      return pushMinutes;
    },
    onStatus(fn) {
      statusFns.add(fn);
      return () => statusFns.delete(fn);
    },
    /** Called after a sync changed records in the cache (pulled or deleted). */
    onRemoteChange(fn) {
      remoteFns.add(fn);
      return () => remoteFns.delete(fn);
    },

    /** Boot: load the configured locations (migrating the old single folder), connect what has access. */
    async init() {
      const list = await registry.migrate();
      for (const cfg of list) {
        const h = await registry.getHandle(cfg.id).catch(() => null);
        if (!h) continue;
        const provider = asProvider(h);
        let perm = "prompt";
        try {
          perm = await provider.permission(false);
        } catch {
          // treat as prompt
        }
        locs.push(makeLoc(cfg, provider, perm === "granted" ? (cfg.role === "main" ? "syncing" : "synced") : "needs-permission"));
      }
      persist();
      notify();
      if (locs.length) startPushTimer();
      const m = main();
      if (ready(m)) await adapter.connect().catch(() => {});
      else await runBackups();
      return { needsPermission: locs.filter((l) => !ready(l)).map(publicLoc) };
    },
    /** Remember `handle` as the main without touching it (permission not granted yet). */
    attach(handle) {
      insertLoc(handle, "main", "needs-permission");
    },
    /** Use `handle` (permission granted) as the main, or reconnect the current main, then sync (a first connect: full merge). */
    async connect(handle) {
      let m = main();
      if (handle !== undefined && !(m && (await sameHandle(m.provider.handle ?? m.provider, handle.handle ?? handle)))) {
        await adapter.flush(); // the old main (replaced below) gets its pending edits first
        m = await addLoc(handle, "main", "syncing");
      }
      if (!m) throw new Error("No folder was chosen. Pick a folder to continue.");
      if (m.state === "needs-permission" || m.state === "locked") setLoc(m, "syncing");
      ensurePoll();
      startPushTimer();
      let counts = { pulled: 0, pushed: 0, deleted: 0 };
      if (mode === "auto") counts = plain(await runSync("merge"));
      else {
        await check();
        counts.manual = true;
      }
      if (onConnected) await Promise.resolve(onConnected(adapter)).catch(() => {});
      return counts;
    },
    /** Internal two-way merge (newest wins), no cooldown check; the UI has no "Sync now" button. */
    syncNow: () => runSync("merge"),
    /** Auto mode: read the manifest stamp and pull only if the folder changed. Resolves { pulled }. */
    checkNow: () => autoCheck(),
    /** Auto mode: push the queued edits now (check first, merge if the folder changed). */
    pushNow: () => autoPush(),
    /** Overwrite the main with this browser (refused during the cooldown). Without force, returns { applied: false, conflicts } if that would lose newer folder state. */
    async push(opts) {
      guardCooldown();
      await adapter.flush();
      return runSync("push", opts);
    },
    /** Overwrite this browser with the main (refused during the cooldown). Without force, returns { applied: false, conflicts } if that would lose newer local work. */
    async pull(opts) {
      guardCooldown();
      await adapter.flush();
      return runSync("pull", opts);
    },
    check,
    async setMode(m) {
      const next = m === "manual" ? "manual" : "auto";
      if (next === mode) return;
      if (next === "manual") {
        await adapter.flush(); // push what auto mode still had queued
        for (const [c, id] of takeDirty()) pending.add(keyOf(c, id)); // a failed push stays visible as unpushed
      } else {
        for (const k of pending) {
          const i = k.indexOf("/");
          dirty.set(k, [k.slice(0, i), k.slice(i + 1)]); // the merge below pushes them; kept queued if it fails
        }
        pending.clear();
        planUnpushed = new Set();
      }
      mode = next;
      saveSyncSettings({ mode, pushMinutes }, storage);
      notify();
      if (ready(main())) await (mode === "auto" ? runSync("merge") : check()).catch(() => {});
    },
    /** Auto push interval in minutes (5 / 10 / 15 / 30 / 60; anything else snaps, minimum 5). Restarts the interval. */
    setPushMinutes(n) {
      pushMinutes = clampPushMinutes(n);
      saveSyncSettings({ mode, pushMinutes }, storage);
      if (pushTimer) startPushTimer(true);
      notify();
      return pushMinutes;
    },
    /** Stop using the main location (pages stay in this browser and in the folder). */
    async disconnect() {
      const m = main();
      if (m) {
        await adapter.flush();
        await dropLoc(m);
      }
    },
    /** Add a location. role "main" replaces the current main (which is removed) and syncs; "backup" copies to it. */
    async addLocation(handle, { role = "backup" } = {}) {
      let state = "synced";
      try {
        const p = await asProvider(handle).permission(false);
        if (p !== "granted") state = "needs-permission";
      } catch {
        state = "needs-permission";
      }
      startPushTimer();
      if (role === "main") {
        await adapter.flush();
        const old = main();
        const l = await addLoc(handle, "backup", state);
        if (old) {
          old.role = "backup";
          old.known = null;
          old.v2 = null;
        }
        l.role = "main";
        persist();
        notify();
        if (ready(l)) return { id: l.id, counts: await adapter.connect() };
        return { id: l.id };
      }
      const l = await addLoc(handle, "backup", state);
      await runBackup(l);
      return { id: l.id };
    },
    /** Make a backup the main (the old main becomes a backup) and run a first sync in the current mode. */
    async makeMain(id) {
      const l = locs.find((x) => x.id === id);
      if (!l) throw new Error("That storage location no longer exists. Reload the page and try again.");
      if (l.role === "main") return { id };
      await adapter.flush();
      // Check it is reachable first (a manifest read): when it isn't, nothing changes (roles, timers, queues).
      if (ready(l)) {
        try {
          await readManifestFile(l.provider);
        } catch (e) {
          if (e?.code === "locked" || isPermission(e)) {
            failLoc(l, e);
            throw e;
          }
          const plainNet = e?.code === "network" || e?.code === "timeout";
          throw Object.assign(new Error(`Could not reach "${l.name}", so nothing was changed.${plainNet ? "" : ` ${String(e?.message ?? e).replace(/\.?$/, ".")}`} Check your connection and try again.`), { code: "unreachable", cause: e });
        }
      }
      // A copy to it still running finishes first, and so does any copy queued meanwhile: wait until the queue stops
      // growing, then switch roles with no await in between (a copy queued later sees the new role and does nothing).
      for (let p; p !== l.busy; ) {
        p = l.busy;
        await p?.catch(() => {});
      }
      if (l.role === "main") return { id };
      if (!locs.includes(l)) throw new Error("That storage location no longer exists. Reload the page and try again.");
      const old = main();
      if (old) {
        clearTimers();
        old.role = "backup";
        old.known = null;
        old.v2 = null;
      }
      l.role = "main";
      l.known = null;
      l.v2 = null;
      // Its last copy as a backup is not a sync as the main: "last synced" stays "never" until the first sync works.
      l.lastSyncAt = 0;
      l.seen = null;
      pending.clear();
      planUnpushed = new Set();
      incoming = 0;
      persist();
      notify();
      if (!ready(l)) return { id, needsPermission: true };
      return { id, counts: await adapter.connect() };
    },
    async removeLocation(id) {
      const l = locs.find((x) => x.id === id);
      if (l) {
        if (l.role === "main") await adapter.flush();
        await dropLoc(l);
      }
    },
    /** A cloud location's stored descriptor (a copy, for "Change folder"), or null. */
    locationHandle(id) {
      const hd = locs.find((x) => x.id === id)?.provider;
      if (!hd?.cloud || !hd.handle || typeof hd.handle !== "object") return null;
      return { ...hd.handle, account: hd.handle.account ? { ...hd.handle.account } : null };
    },
    /**
     * Before "Change folder": -> { unchanged: true } when `handle` is the folder location `id` already uses (same
     * space and sign-in too), else { unchanged: false }. Throws when another location already uses that folder.
     */
    async checkLocationChange(id, handle) {
      const l = locs.find((x) => x.id === id);
      if (!l) throw new Error("That storage location no longer exists. Reload the page and try again.");
      const p = asProvider(handle);
      const next = p.handle ?? p;
      for (const o of locs) if (o !== l && (await sameHandle(o.provider.handle ?? o.provider, next))) throw new Error(`"${o.name}" already uses that folder.`);
      const cur = l.provider.handle ?? l.provider;
      // A drive.file / app folder location moving to full access is a real change even on the same-named folder.
      const sameAccess = !cur?.cloud || (cur.space === next?.space && cur.tokenKey === next?.tokenKey && (cur.folderId ?? null) === (next?.folderId ?? null));
      return { unchanged: sameAccess && (await sameHandle(cur, next)) };
    },
    /**
     * "Change folder": point location `id` at another folder, keeping its id, role, sync mode and push interval.
     * Waits for work in flight on the old folder, never writes, moves or deletes anything there, then forgets every
     * piece of per-folder sync state (manifest stamp, last sync, backup listing, encryption state, cached provider)
     * and runs the same first sync as adding a location: a main merges both ways (auto) or checks (manual); a backup
     * receives a full copy. A cloud location's old sign-in token is deleted when the new handle uses another one.
     * -> { id, unchanged?, counts?, needsPermission? }
     */
    async changeLocation(id, handle) {
      if (job) throw new Error("Wait until encryption finishes.");
      const { unchanged } = await adapter.checkLocationChange(id, handle);
      const l = locs.find((x) => x.id === id);
      if (unchanged) return { id, unchanged: true };
      const provider = asProvider(handle);
      let state = "synced";
      try {
        if ((await provider.permission(false)) !== "granted") state = "needs-permission";
      } catch {
        state = "needs-permission";
      }
      const swap = async () => {
        if (!locs.includes(l)) throw new Error("That storage location no longer exists. Reload the page and try again.");
        await Promise.all([...l.chains.values()]);
        await (registry.replaceHandle ? registry.replaceHandle(l.id, provider.handle ?? handle) : registry.putHandle(l.id, provider.handle ?? handle));
        Object.assign(l, { provider, type: provider.type, name: provider.name, seen: null, lastSyncAt: 0, known: null, v2: null, layout: undefined, manifestOk: false, permsAt: 0, mode: null, keyFile: null, chains: new Map(), error: "", state: state === "synced" && l.role === "main" ? "syncing" : state });
        if (l.role === "main") {
          clearTimeout(trailTimer);
          trailTimer = null;
          pending.clear(); // the queued auto-mode edits (dirty) stay: the first merge below writes them to the new folder
          planUnpushed = new Set();
          incoming = 0;
        }
        persist();
        notify();
      };
      if (l.role === "main") await exclusive(swap);
      else {
        const p = (l.busy ?? Promise.resolve()).then(swap);
        l.busy = p.catch(() => {});
        await p;
      }
      if (!ready(l)) return { id, needsPermission: true };
      if (l.role === "main") {
        // Errors show on the location (state "error"); the handle is already switched, so don't reject.
        const counts = await adapter.connect().catch(() => null);
        return counts ? { id, counts } : { id };
      }
      await runBackup(l);
      return { id };
    },
    /** Ask for access to every location that needs it (call from a user gesture). Returns the names still without access. */
    async requestPermissions() {
      const failed = [];
      for (const l of locs.filter((x) => x.state === "needs-permission")) {
        let p = "denied";
        try {
          p = await l.provider.permission(true);
        } catch {
          // stays without access
        }
        if (p !== "granted") {
          failed.push(l.name);
          continue;
        }
        if (l.role === "main") {
          setLoc(l, "syncing");
          await adapter.connect().catch(() => {});
        } else {
          setLoc(l, "synced");
          await runBackup(l);
        }
      }
      return failed;
    },
    /** Write every backup now. */
    /** Copy this browser to every backup now, or (with an id) to that one backup. Rejects if that backup fails. */
    async backupNow(id) {
      if (id == null) return runBackups();
      const l = locs.find((x) => x.id === id);
      if (!l || l.role !== "backup") throw new Error("That location is not a backup.");
      if (!ready(l)) throw new Error(`"${l.name}" needs access first.`);
      await adapter.flush();
      const r = await runBackup(l, { explicit: true });
      if (l.state === "error" || l.state === "needs-permission" || l.state === "locked") throw new Error(l.error || `Couldn't copy to "${l.name}".`);
      return { paused: r === "paused" };
    },
    /**
     * Read a backup as vault JSON files for importFiles(). Records are restamped to now so they win
     * over newer copies on the next sync. Also returns the newest record date in the backup.
     */
    async readBackup(id, { restamp = true } = {}) {
      const l = locs.find((x) => x.id === id);
      if (!l) throw new Error("That storage location no longer exists. Reload the page and try again.");
      await inspect(l, await readManifestFile(l.provider)).catch((e) => {
        failLoc(l, e);
        throw e;
      });
      const now = Date.now();
      const out = [{ path: MANIFEST, data: manifestText() }];
      let newest = 0;
      let count = 0;
      const records = [];
      if (manifestLayout(await readManifestFile(l.provider)) >= LAYOUT_VERSION) {
        const loc = await readLocation(ctxFor(l), { withFiles: false });
        for (const col of COLS) records.push([col, [...loc.recs[col].values()].map((e) => e.rec)]);
      } else {
        for (const col of COLS) records.push([col, [...(await readRecords(l.provider, col, dek())).values()]]);
      }
      for (const [col, list] of records) {
        for (const r of list) {
          newest = Math.max(newest, stamp(r));
          count++;
          out.push({ path: recPath(col, r.id), data: JSON.stringify(restamp ? { ...r, updatedAt: now } : r) });
        }
      }
      const files = out;
      return { files, newest, count, name: l.name };
    },
    /** Newest updatedAt (fallback createdAt) among this browser's records. */
    async localNewest() {
      let n = 0;
      for (const col of COLS) for (const r of await cache.list(col)) n = Math.max(n, stamp(r));
      return n;
    },
    /**
     * The bytes of a file this browser doesn't hold, from the main location (else a backup), checked against the sidecar's
     * sha256. null when no location has it (or none can store files). The file store calls this for `files.load(id)`.
     */
    async fetchFile(id) {
      let bad = null;
      for (const l of [main(), ...backups()]) {
        if (!l || !ready(l) || !bytesCapable(l)) continue;
        const e = l.v2?.loc?.files.get(id);
        if (!e?.bytes.length) continue;
        for (const b of e.bytes) {
          const bytes = await readFileBytes(ctxFor(l), b.path, e.meta).catch(() => null);
          if (!bytes) continue;
          if ((await sha256Hex(bytes)) === e.meta.sha256) return bytes;
          bad = new Error(`The file ${e.meta.name} in "${l.name}" doesn't match its checksum, so it was not used.`);
        }
      }
      if (bad) throw bad;
      return null;
    },
    /**
     * Read permissions.json from the main: parsed JSON, or null if missing, empty or not connected. A damaged one throws
     * (syncPermissions then keeps this browser's copy and doesn't write over the file the user may be fixing).
     */
    async readPermissionsFile() {
      const m = main();
      if (!ready(m)) return null;
      const text = stripBom(await m.provider.readText(PERMISSIONS_FILE));
      if (text == null || !text.trim()) return null;
      try {
        return JSON.parse(text);
      } catch {
        throw Object.assign(new Error(`${PERMISSIONS_FILE} can't be read (the file is damaged).`), { code: "unreadable" });
      }
    },
    /** Write permissions.json to the main (and to backups that have access). Throws if no main. */
    async writePermissionsFile(data) {
      const m = main();
      if (!ready(m)) throw new Error("Connect a folder first.");
      const text = JSON.stringify(data, null, 2);
      try {
        await writeFile(m, PERMISSIONS_FILE, text);
      } catch (e) {
        failLoc(m, e);
        throw e;
      }
      for (const b of backups().filter(ready)) {
        await writeFile(b, PERMISSIONS_FILE, text).then(() => {
          b.permsAt = Number(data?.updatedAt) || 0;
        }).catch((e) => failLoc(b, e));
      }
    },
    /**
     * Turn file encryption on (true) or off (false) for every location: the main first, then the backups, each
     * as a resumable job (see transform). Needs the key in memory and every location reachable. Auto sync waits
     * while a job runs. -> [{ id, name, changed, skipped, failed, error? }]
     */
    async setEncryption(on, { onProgress } = {}) {
      if (!keyring) throw new Error("Encryption isn't available here.");
      if (!dek()) throw lockedError("Unlock the app first.");
      const blocked = locs.filter((l) => l.state === "needs-permission" || l.state === "locked");
      if (blocked.length) throw new Error(`Reconnect or unlock ${blocked.map((l) => `"${l.name}"`).join(", ")} first.`);
      await adapter.flush();
      const target = on ? "encrypted" : "plain";
      keyring.saveSettings({ files: !!on, filesJob: true });
      const results = [];
      for (const l of [main(), ...backups()].filter(Boolean)) {
        const run = async () => {
          await inspect(l, await readManifestFile(l.provider));
          if (l.mode === target) return { changed: 0, skipped: 0, failed: [] };
          const r = await transform(l, target, onProgress);
          l.known = null;
          l.v2 = null;
          return r;
        };
        try {
          const r = l.role === "main" ? await exclusive(run) : await (l.busy = (l.busy ?? Promise.resolve()).catch(() => {}).then(run));
          results.push({ id: l.id, name: l.name, ...r });
          if (l.state !== "synced") setLoc(l, "synced");
        } catch (e) {
          failLoc(l, e);
          results.push({ id: l.id, name: l.name, changed: 0, skipped: 0, failed: [], error: e?.message ?? String(e) });
        }
      }
      if (!results.some((r) => r.error)) keyring.saveSettings({ filesJob: false });
      // folder names follow the mode (repository titles are never shown in an encrypted location): tidy up now, not at the next change
      if (!results.some((r) => r.error) && !legacyLayout) {
        const m = main();
        if (ready(m)) await exclusive(() => tidyLayout(m)).catch((e) => failLoc(m, e)); // both modes: the folders are renamed now, not at the next push
        for (const b of backups().filter(ready)) await runBackup(b);
      }
      notify();
      return results;
    },
    /** keys.json of a location (to unlock it with its PIN or recovery key), or null. */
    async locationKeyFile(id) {
      const l = locs.find((x) => x.id === id);
      return l ? readKeyFile(l) : null;
    },
    /** After the key became available (unlock, adopt): try the locked locations again. */
    async retryLocked() {
      for (const l of locs.filter((x) => x.state === "locked")) {
        if (l.role === "main") {
          setLoc(l, "syncing");
          await adapter.connect().catch(() => {});
        } else {
          setLoc(l, "synced");
          await runBackup(l);
        }
      }
    },
    /** Write this browser's key file to every reachable encrypted location if it is newer (PIN change, new recovery key). */
    async syncKeyFiles() {
      for (const l of locs.filter((x) => ready(x) && x.mode && x.mode !== "plain")) {
        const run = async () => {
          l.keyFile = await readKeyFile(l);
          await reconcileKeyFile(l);
        };
        try {
          if (l.role === "main") await exclusive(run);
          else await (l.busy = (l.busy ?? Promise.resolve()).catch(() => {}).then(run));
        } catch (e) {
          failLoc(l, e);
        }
      }
    },
    /** Locations that are encrypted (or mid-job), for Settings. */
    encryptedLocations: () => locs.filter((l) => l.mode && l.mode !== "plain").map(publicLoc),
    /**
     * Final push: write everything still waiting now (auto-mode edits to the main, then the backups),
     * ignoring the interval and the cooldown, and wait for all file writes. Called on hide / close and
     * before disconnect, remove, make main, switching to manual, Pull and Push.
     */
    async flush() {
      if (mode === "auto" && dirty.size && ready(main())) await autoPush().catch(() => {});
      if (backupDirty) await runBackups();
      await Promise.all(locs.flatMap((l) => [...l.chains.values(), l.busy].filter(Boolean)));
    }
  };

  // Pick up changes made elsewhere (other devices, the AI assistant's MCP server) when the window regains
  // focus. Auto: a stamp check (pull only if the folder changed). Manual: the read-only check for the footer.
  // Both at most once per cooldown window (measured from the end of the last pull / push / check); a focus
  // inside the window queues one trailing run.
  let lastFocus = 0;
  const focusAction = () => (mode === "auto" ? autoCheck() : check()).catch(() => {});
  const onFocus = () => {
    const l = main();
    if (!l || l.state !== "synced" || running || hidden() || paused()) return;
    const t = clock();
    if (t - lastFocus < FOCUS_MERGE_MS) return;
    lastFocus = t;
    const wait = Math.max(lastSyncEnd, lastCheckEnd) + cooldownMs - t;
    if (wait <= 0) focusAction();
    else if (!trailTimer) {
      trailTimer = setTimeout(() => {
        trailTimer = null;
        const m = main();
        if (m && m.state === "synced" && !running && !hidden()) focusAction();
      }, wait);
      trailTimer.unref?.();
    }
  };
  // Never lose edits when the tab goes away: push everything pending right now.
  const onHide = () => void adapter.flush().catch(() => {});
  const onVisibility = () => (hidden() ? onHide() : onFocus());
  if (mergeOnFocus && typeof win?.addEventListener === "function" && win.document) {
    win.addEventListener("focus", onFocus);
    win.document.addEventListener?.("visibilitychange", onVisibility);
  }
  if (typeof win?.addEventListener === "function") {
    win.addEventListener("pagehide", onHide);
    win.addEventListener("beforeunload", onHide);
    if (!mergeOnFocus) win.document?.addEventListener?.("visibilitychange", () => hidden() && onHide());
  }
  files?.setLoader?.((meta) => adapter.fetchFile(meta.id));
  registerFlushHook(() => adapter.flush()); // another tab upgrades the browser database: pending edits go out first
  return adapter;
}
