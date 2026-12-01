// Google Drive as a storage location provider (main or backup), over Drive REST v3 with fetch.
// Same interface as the folder provider (locations.js):
//   { type, name, handle, permission(request), readText(path), writeText(path, text), remove(path), list(dir) }
//
// Layout: one folder per workspace, holding the usual vault files and sub-folders:
//   space "drive"   (scope drive.file):    My Drive/<folder>/denotation.json, pages/<id>.json, ...
//                    The app only sees files it created; other devices signed in to the same app see them too.
//   space "appdata" (scope drive.appdata): the hidden per-app folder, appDataFolder/<folder>/...
//   space "full"    (scope drive):         My Drive/<folder>/..., same layout as "drive", but files that were already in
//                    the folder (made by hand, Drive for desktop or other apps) are visible too. The token could reach the
//                    whole Drive, so the provider confines itself (see "confinement" below). A full-access location can
//                    also use a folder picked anywhere in My Drive, by id (handle.folderId; see gdriveFolderBrowser).
// Confinement (every space): the only ids ever used in a by-id request (download, upload, trash, delete, metadata) are
// ids this provider found inside the workspace folder tree (the workspace folder, folders listed under it with
// "'<id>' in parents", files listed under those, and files and folders it created there). Search results are checked
// against the folder ids they were asked for. Any other id throws before a request is made. The only search without a
// known parent folder is the workspace-folder lookup itself, which is pinned to the top of My Drive (or the app folder).
// A picked folder (handle.folderId) is never searched for or created: one metadata GET on that id checks that it is a
// folder outside the trash, and only then does the id count as known.
// Drive is id-based and allows several files with the same name in one folder (e.g. two devices creating
// pages/x.json at the same moment). Paths are resolved by name with a small cache:
//   - reading picks the most recently modified file of that name;
//   - writing updates that file and deletes the older duplicates;
//   - removing deletes every file of that name;
//   - duplicate sub-folders are all listed and searched; new files go to the oldest one.
// Drive v3 has no conditional (If-Match) writes; the sync code already re-reads denotation.json right before it
// stamps it, which keeps the race window short (see README_TECHNICAL.md).
// Drive search can lag just after a file is created, so files this device created in the last few minutes are
// remembered and merged into listings.
// The handle (stored in IndexedDB as the location's handle) is plain data:
//   { cloud: "gdrive", v: 1, tokenKey, folder, space, account: { id, hint } }
//   Full access with a picked folder adds { folderId, path }: folder is then only the folder's display name, and path a
//   display path such as "Work/Notes/folder_a" ("/" inside a name is replaced, so no "/" means a top-level folder).
import { authorize, tokenStore, authedFetch, permissionError, clientId, cloudWarning, MAX_CLOUD_FILE_BYTES, MAX_CLOUD_ORIGINAL_BYTES, PROVIDERS, onRedirectPurpose, registerLocationFromRedirect, newTokenKey, validTokenKey } from "./oauth.js";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const FRESH_MS = 60_000; // a cached path from a listing this recent is used without another lookup
const MINE_MS = 5 * 60_000; // files created here this recently are merged into listings (search lag)
const FILE_FIELDS = "id,name,mimeType,modifiedTime,createdTime,trashed";
const SEARCH_FIELDS = `${FILE_FIELDS},parents`;
const ROOT_FILES = new Set(["denotation.json", "keys.json", "permissions.json"]); // always looked up fresh
const NAME_RE = /^[^\\/:*?"<>|#%\u0000-\u001f]{1,60}$/;

// ---------- request timeout (shared with OneDrive) ----------
/** A request (headers and body) that takes longer than this fails; uploads get more time by size. */
export const REQUEST_TIMEOUT_MS = 60_000;
const UPLOAD_MS_PER_MB = 10_000; // allows for ~100 KB/s
const NULL_BODY = new Set([101, 103, 204, 205, 304]);
const bodyBytes = (b) => (typeof b === "string" ? b.length : b?.byteLength ?? b?.size ?? 0);
/**
 * fetch with a deadline per attempt (authedFetch keeps its retries and backoff for 429 / 5xx). The body is read
 * within the deadline too, so a download that stalls half way also fails. On timeout the request is aborted and the
 * promise rejects with an AbortError marked `timedOut` (authedFetch passes AbortErrors straight through, so a stalled
 * request isn't retried); callers turn it into a plain error with timeoutError(). ms: deps.timeoutMs (tests).
 */
export function timedFetch(fetchFn, ms = REQUEST_TIMEOUT_MS) {
  return async (url, init = {}) => {
    const limit = ms + Math.ceil((bodyBytes(init.body) / 1e6) * UPLOAD_MS_PER_MB);
    const ctrl = new AbortController();
    const outer = init.signal;
    const onAbort = () => ctrl.abort(outer.reason);
    if (outer?.aborted) onAbort();
    else outer?.addEventListener?.("abort", onAbort, { once: true });
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(Object.assign(new Error("The request timed out."), { name: "AbortError", timedOut: true }));
        ctrl.abort();
      }, limit);
    });
    const go = async () => {
      const res = await fetchFn(url, { ...init, signal: ctrl.signal });
      if (NULL_BODY.has(res?.status) || typeof res?.arrayBuffer !== "function" || typeof Response !== "function") return res;
      const buf = await res.arrayBuffer();
      return new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers });
    };
    try {
      return await Promise.race([go(), late]);
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener?.("abort", onAbort);
    }
  };
}
/** The error a timed-out request ends with (shown on the location and in a toast). */
export const timeoutError = (label) => Object.assign(new Error(`${label} didn't answer in time. Check your connection and try again.`), { code: "timeout" });
/** authedFetch with a per-request timeout. */
export const timedAuthedFetch = (fetchFn, ms, label) => {
  const timed = timedFetch(fetchFn, ms);
  return (url, init, opts) => authedFetch(url, init, { ...opts, label, fetch: timed }).catch((e) => {
    throw e?.timedOut ? timeoutError(label) : e;
  });
};
/** "drive" | "appdata" | "full"; anything else is "drive". */
export const gdriveSpace = (v) => (v === "appdata" || v === "full" ? v : "drive");
export const cleanFolderName = (v) => {
  const s = String(v ?? "").trim();
  return NAME_RE.test(s) && s !== "." && s !== ".." ? s : "";
};
export const FOLDER_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const LOC_ID_RE = /^loc-[A-Za-z0-9-]{1,40}$/; // a storage location id (locations.js)
const MAX_PATH = 300;
// Display text for a picked folder (Drive allows any name there: "#", ":", long names...): no control characters.
const displayText = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
/** One folder name as a display-path segment: a "/" inside the name would read as a level, so it becomes "∕". */
export const pathSegment = (name) => displayText(name, 200).replace(/\//g, "∕") || "Folder";
/** A display path ("Work/Notes/folder_a"); longer than 300 characters, the start is cut to "…/". */
export function cleanGdrivePath(v) {
  const parts = String(v ?? "").split("/").map((x) => displayText(x, 200)).filter(Boolean);
  let s = parts.join("/");
  while (s.length > MAX_PATH && parts.length > 1) {
    parts.shift();
    s = `…/${parts.join("/")}`;
  }
  return s.slice(-MAX_PATH);
}
export function sanitizeGdriveHandle(h) {
  if (!h || typeof h !== "object" || h.cloud !== "gdrive" || !validTokenKey(h.tokenKey) || !h.tokenKey.startsWith("tok:google:")) return null;
  const space = gdriveSpace(h.space);
  const picked = space === "full" && typeof h.folderId === "string" && FOLDER_ID_RE.test(h.folderId);
  const folder = picked ? displayText(h.folder, 200) || "Folder" : cleanFolderName(h.folder);
  if (!folder) return null;
  const account = h.account && typeof h.account === "object" ? { id: String(h.account.id ?? "").slice(0, 200), hint: String(h.account.hint ?? "").slice(0, 200) } : null;
  const out = { cloud: "gdrive", v: 1, tokenKey: h.tokenKey, folder, space, account };
  if (picked) {
    out.folderId = h.folderId;
    out.path = cleanGdrivePath(h.path) || pathSegment(folder);
  }
  return out;
}
export const gdriveName = (h) => `Google Drive${h.space === "appdata" ? " (app data)" : h.space === "full" ? " (full access)" : ""}: ${(h.space === "full" && h.path) || h.folder}`;
/** The OAuth scope a space signs in with. */
export const gdriveScope = (space) => PROVIDERS.google.scopes[gdriveSpace(space)];
const scopeFor = gdriveScope;
const q = (s) => `'${String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const time = (s) => Date.parse(s ?? "") || 0;
const split = (path) => {
  const i = path.lastIndexOf("/");
  return i < 0 ? ["", path] : [path.slice(0, i), path.slice(i + 1)];
};
const isRateLimit = async (res) => {
  const b = await res.json();
  return (b?.error?.errors ?? []).some((e) => /rateLimitExceeded|userRateLimitExceeded/.test(e?.reason ?? ""));
};

/**
 * Sign in for a new Google Drive location from a click (opens the popup synchronously).
 * -> { handle, record } after the user allowed access; the token is stored under handle.tokenKey.
 */
export function connectGdrive({ folder = "Denotation", space = "drive", mode = "popup", role = "backup", signal, handles, fetch: fetchFn, win } = {}) {
  const name = cleanFolderName(folder);
  const scope = scopeFor(space);
  const tokenKey = newTokenKey("google");
  const purpose = { kind: "add-gdrive", role, folder: name, space, tokenKey };
  const started = authorize({ provider: "google", mode, scope, wantScope: scope, signal, handles, fetch: fetchFn, win, purpose, prompt: "select_account" });
  return (async () => {
    if (!name) throw new Error("Use a folder name of 1–60 characters without / \\ : * ? \" < > | # %.");
    const rec = await started;
    const handle = await finishGdrive(rec, { folder: name, space, tokenKey, handles, fetch: fetchFn });
    return { handle, record: rec };
  })();
}
async function finishGdrive(rec, { folder, space, tokenKey, handles, fetch: fetchFn = globalThis.fetch }) {
  rec.account = await aboutAccount(rec.accessToken, fetchFn);
  await tokenStore(handles).put(tokenKey, rec);
  return { cloud: "gdrive", v: 1, tokenKey, folder, space: gdriveSpace(space), account: rec.account };
}
/** The signed-in account ({ id: permissionId, hint: email }); used to check a later sign-in is the same person. */
async function aboutAccount(token, fetchFn) {
  try {
    const res = await authedFetch(`${API}/about?fields=user(permissionId,emailAddress)`, {}, { getToken: async () => token, label: "Google Drive", fetch: fetchFn, retries: 2 });
    const b = res.ok ? await res.json() : null;
    return { id: String(b?.user?.permissionId ?? "").slice(0, 200), hint: String(b?.user?.emailAddress ?? "").slice(0, 200) };
  } catch (e) {
    if (e?.name === "NotAllowedError") throw e;
    return { id: "", hint: "" };
  }
}
/**
 * Full access with a folder picked after sign-in: sign in from a click (the popup opens synchronously) and store the
 * token. -> { tokenKey, account, record }. The caller then opens the folder browser (gdriveFolderBrowser) and either
 * adds the location (gdrivePickedHandle) or deletes the token. mode "redirect": the page leaves; at the next boot the
 * token is stored and takePendingGdrivePick() hands the pick to the UI.
 * locId: "Change folder" on an existing location (the pick then replaces that location's folder; it survives a redirect).
 */
export function signInGdrivePick({ role = "backup", mode = "popup", locId, loginHint, signal, handles, fetch: fetchFn, win } = {}) {
  const scope = scopeFor("full");
  const tokenKey = newTokenKey("google");
  const purpose = { kind: "pick-gdrive", role, tokenKey, ...(LOC_ID_RE.test(locId ?? "") ? { locId } : {}) };
  const started = authorize({ provider: "google", mode, scope, wantScope: scope, signal, handles, fetch: fetchFn, win, purpose, prompt: "select_account", loginHint: loginHint || undefined });
  return (async () => {
    const rec = await started;
    rec.account = await aboutAccount(rec.accessToken, fetchFn ?? globalThis.fetch);
    await tokenStore(handles).put(tokenKey, rec);
    return { tokenKey, account: rec.account, record: rec };
  })();
}
/** The handle for a picked folder: { tokenKey, account, folderId, name, path } -> a full-access handle, or null. */
export const gdrivePickedHandle = ({ tokenKey, account, folderId, name, path }) => sanitizeGdriveHandle({ cloud: "gdrive", v: 1, tokenKey, folder: name, folderId, path, space: "full", account });
let pendingPick = null;
/** After a redirect sign-in for a picked folder: { tokenKey, role, account, locId? } once, else null. */
export function takePendingGdrivePick() {
  const p = pendingPick;
  pendingPick = null;
  return p;
}
onRedirectPurpose("pick-gdrive", async (rec, purpose, { handles, fetch: fetchFn }) => {
  if (!validTokenKey(purpose.tokenKey) || !purpose.tokenKey.startsWith("tok:google:")) throw new Error("The sign-in request was damaged. Try signing in again.");
  rec.account = await aboutAccount(rec.accessToken, fetchFn);
  await tokenStore(handles).put(purpose.tokenKey, rec);
  const locId = LOC_ID_RE.test(purpose.locId ?? "") ? purpose.locId : null;
  pendingPick = { tokenKey: purpose.tokenKey, role: purpose.role === "main" ? "main" : "backup", account: rec.account, ...(locId ? { locId } : {}) };
  return locId ? "Signed in to Google Drive. Choose the new workspace folder." : "Signed in to Google Drive. Choose the workspace folder.";
});

// A full-page sign-in (popup blocked) finishes at the next boot, before the storage code starts.
onRedirectPurpose("add-gdrive", async (rec, purpose, { handles, fetch: fetchFn }) => {
  const folder = cleanFolderName(purpose.folder);
  if (!folder || !validTokenKey(purpose.tokenKey) || !purpose.tokenKey.startsWith("tok:google:")) throw new Error("The sign-in request was damaged. Try signing in again.");
  rec.account = await aboutAccount(rec.accessToken, fetchFn);
  const handle = { cloud: "gdrive", v: 1, tokenKey: purpose.tokenKey, folder, space: gdriveSpace(purpose.space), account: rec.account };
  await registerLocationFromRedirect({ handles, descriptor: handle, rec, tokenKey: purpose.tokenKey, role: purpose.role, name: gdriveName(handle), type: "gdrive" });
  return `Added "${gdriveName(handle)}".`;
});

onRedirectPurpose("reauth-gdrive", async (rec, purpose, { handles, fetch: fetchFn }) => {
  if (!validTokenKey(purpose.tokenKey) || !purpose.tokenKey.startsWith("tok:google:")) throw new Error("The sign-in request was damaged. Try signing in again.");
  const store = tokenStore(handles);
  const old = await store.get(purpose.tokenKey);
  const acct = await aboutAccount(rec.accessToken, fetchFn);
  if (old?.account?.id && acct.id && acct.id !== old.account.id) throw new Error("That's a different Google account than this location uses.");
  rec.account = old?.account?.id ? old.account : acct;
  await store.put(purpose.tokenKey, rec);
  return "Signed in to Google Drive again.";
});

/**
 * The provider. deps (tests): { fetch, handles, sleep, now, win, timeoutMs, silent: false to skip the quiet iframe renewal }
 */
export function gdriveProvider(handle, deps = {}) {
  const h = sanitizeGdriveHandle(handle);
  if (!h) throw new Error("This Google Drive location's settings are damaged. Remove it and add it again.");
  const fetchFn = deps.fetch ?? ((...a) => globalThis.fetch(...a));
  const now = deps.now ?? (() => Date.now());
  const tokens = tokenStore(deps.handles ?? null);
  const win = deps.win ?? globalThis.window;
  const space = h.space === "appdata" ? "appDataFolder" : "drive";
  const parentRoot = h.space === "appdata" ? "appDataFolder" : "root";
  let renewing = null; // the token is read from the (maybe encrypted) store each time, never kept here
  let rootP = null;
  const dirs = new Map(); // dir -> Promise<string[]> (folder ids, oldest first)
  const files = new Map(); // path -> { id, dups: [id], at, mine }
  const listedAt = new Map(); // dir -> when it was last listed in full
  // Confinement: ids found inside the workspace folder tree (or created there). Only these are used by id.
  const known = new Set();
  const own = (id) => {
    if (typeof id !== "string" || !known.has(id)) throw Object.assign(new Error("Denotation won't touch a Google Drive file outside its workspace folder."), { code: "outside-folder" });
    return encodeURIComponent(id);
  };

  // ---------- tokens ----------
  async function getToken(force) {
    if (!force) {
      const token = await tokens.get(h.tokenKey);
      if (token && token.expiresAt - 60_000 > now()) return token.accessToken;
    }
    renewing ??= (async () => {
      if (deps.silent === false || !win?.document?.body || !clientId("google")) throw permissionError("Sign in to Google Drive again.");
      const rec = await authorize({ provider: "google", mode: "silent", scope: scopeFor(h.space), wantScope: scopeFor(h.space), loginHint: h.account?.hint || undefined, handles: deps.handles, win });
      await adopt(rec);
      return rec.accessToken;
    })().finally(() => {
      renewing = null;
    });
    return renewing;
  }
  async function adopt(rec) {
    const acct = await aboutAccount(rec.accessToken, fetchFn);
    if (h.account?.id && acct.id && acct.id !== h.account.id) throw permissionError("That's a different Google account than this location uses.");
    rec.account = h.account?.id ? h.account : acct;
    await tokens.put(h.tokenKey, rec);
  }
  const authed = timedAuthedFetch(fetchFn, deps.timeoutMs, "Google Drive");
  const http = (url, init = {}, accept = []) => authed(url, init, { getToken, sleep: deps.sleep, isRateLimit, accept });
  const json = async (url, init) => {
    const res = await http(url, init);
    if (!res.ok) throw Object.assign(new Error(`Google Drive request failed (HTTP ${res.status}).`), { status: res.status });
    return res.json();
  };
  /**
   * files.list over every page. Google Docs, shortcuts and other Drive-native files are skipped (they can't be
   * downloaded as text and aren't Denotation's). within: the known folder ids the query asked for; each result must
   * list one of them as a parent (when Drive reports parents) and then counts as inside the workspace tree.
   */
  async function search(query, within = null) {
    const out = [];
    let pageToken = "";
    for (let i = 0; i < 200; i++) {
      const p = new URLSearchParams({ q: query, spaces: space, fields: `nextPageToken,files(${SEARCH_FIELDS})`, pageSize: "1000" });
      if (pageToken) p.set("pageToken", pageToken);
      const b = await json(`${API}/files?${p}`);
      for (const f of b.files ?? []) {
        if (!f || typeof f.id !== "string" || !f.id || f.trashed) continue;
        if (typeof f.mimeType === "string" && f.mimeType.startsWith("application/vnd.google-apps.") && f.mimeType !== FOLDER_MIME) continue;
        if (within) {
          if (Array.isArray(f.parents) && !f.parents.some((x) => within.includes(x))) continue; // not under the folder asked about
          known.add(f.id);
        }
        out.push(f);
      }
      pageToken = typeof b.nextPageToken === "string" ? b.nextPageToken : "";
      if (!pageToken) break;
    }
    return out;
  }
  const inParents = (ids) => `(${ids.map((id) => `${q(id)} in parents`).join(" or ")})`;
  async function createFolder(name, parent) {
    // Only inside the tree; the one exception is the workspace folder itself, at the top of My Drive / the app folder.
    if (!(!h.folderId && parent === parentRoot && name === h.folder)) own(parent);
    const made = await json(`${API}/files?fields=${FILE_FIELDS}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent] }) });
    if (typeof made?.id === "string" && made.id) known.add(made.id);
    return made;
  }
  const oldestFirst = (list) => list.sort((a, b) => time(a.createdTime) - time(b.createdTime) || (a.id < b.id ? -1 : 1));
  /** The workspace folder (created on first use). Several of the same name: the oldest. */
  function root() {
    rootP ??= (async () => {
      if (h.folderId) {
        // A picked folder: the one by-id request allowed before the id is known, and it only reads metadata.
        const res = await http(`${API}/files/${encodeURIComponent(h.folderId)}?fields=id,name,mimeType,trashed`);
        const gone = () => Object.assign(new Error("The Google Drive folder for this location was deleted or moved to the trash. Remove the location and add it again."), { code: "folder-gone" });
        if (res.status === 404) throw gone();
        if (!res.ok) throw Object.assign(new Error(`Google Drive request failed (HTTP ${res.status}).`), { status: res.status });
        const b = await res.json();
        if (!b || b.id !== h.folderId || b.trashed) throw gone();
        if (b.mimeType !== FOLDER_MIME) throw Object.assign(new Error("The Google Drive item for this location isn't a folder. Remove the location and add it again."), { code: "not-folder" });
        known.add(h.folderId);
        return h.folderId;
      }
      const find = async () => oldestFirst(await search(`name = ${q(h.folder)} and mimeType = ${q(FOLDER_MIME)} and ${q(parentRoot)} in parents and trashed = false`));
      const found = await find();
      if (found.length) {
        known.add(found[0].id);
        return found[0].id;
      }
      const made = await createFolder(h.folder, parentRoot);
      // Another device may have created it at the same moment: everyone settles on the oldest.
      const again = (await find()).filter((f) => f.id !== made.id);
      if (again.length && time(again[0].createdTime) <= time(made.createdTime)) {
        known.add(again[0].id);
        await deleteId(made.id).catch(() => {});
        known.delete(made.id);
        return again[0].id;
      }
      return made.id;
    })().catch((e) => {
      rootP = null;
      throw e;
    });
    return rootP;
  }
  /**
   * Folder ids for a folder path ("" = the workspace folder, "<repo>/pages" = nested; each level is looked up under the ids
   * of the level above). create: make missing levels. Duplicates of one level are all returned, oldest first.
   */
  async function dirIds(dir, create) {
    const r = await root();
    if (!dir) return [r];
    const i = dir.lastIndexOf("/");
    const parents = i < 0 ? [r] : await dirIds(dir.slice(0, i), create);
    if (!parents.length) return [];
    const name = dir.slice(i + 1);
    let p = dirs.get(dir);
    if (!p) {
      p = search(`name = ${q(name)} and mimeType = ${q(FOLDER_MIME)} and ${inParents(parents)} and trashed = false`, parents).then((l) => oldestFirst(l).map((f) => f.id));
      dirs.set(dir, p);
      p.then((ids) => ids.length || dirs.get(dir) !== p || dirs.delete(dir), () => dirs.delete(dir)); // not found: ask again next time
    }
    let ids = await p;
    if (!ids.length && create) {
      p = createFolder(name, parents[0]).then((f) => [f.id]);
      dirs.set(dir, p);
      p.catch(() => dirs.delete(dir));
      ids = await p;
    }
    return ids;
  }
  const pick = (list) => {
    const sorted = [...list].sort((a, b) => time(b.modifiedTime) - time(a.modifiedTime) || (a.id < b.id ? -1 : 1));
    return { id: sorted[0].id, dups: sorted.slice(1).map((f) => f.id) };
  };
  /** Resolve a path to { id, dups } or null. fresh: always ask Drive (root files, and stale cache entries). */
  async function resolve(path, { fresh = false } = {}) {
    const [dir, name] = split(path);
    const cached = files.get(path);
    if (cached && !fresh && !ROOT_FILES.has(path) && now() - cached.at < FRESH_MS) return cached;
    if (!cached && !fresh && dir && now() - (listedAt.get(dir) ?? -Infinity) < FRESH_MS) return null; // the listing just now didn't have it
    const ids = await dirIds(dir, false);
    const found = ids.length ? (await search(`name = ${q(name)} and ${inParents(ids)} and trashed = false`, ids)).filter((f) => f.mimeType !== FOLDER_MIME) : [];
    if (found.length) {
      const e = { ...pick(found), at: now(), mine: cached?.mine ?? 0 };
      if (cached?.mine && cached.id !== e.id && !e.dups.includes(cached.id)) e.dups.push(cached.id);
      files.set(path, e);
      return e;
    }
    if (cached?.mine && now() - cached.mine < MINE_MS) {
      // Just created here; search may not show it yet.
      const res = await http(`${API}/files/${own(cached.id)}?fields=id,trashed`);
      if (res.ok && !(await res.json()).trashed) return cached;
    }
    files.delete(path);
    return null;
  }
  const isGone = (res) => res.status === 404;
  async function deleteId(id) {
    // My Drive: to the trash (recoverable for 30 days); the hidden app folder has no trash.
    const res = h.space === "appdata"
      ? await http(`${API}/files/${own(id)}`, { method: "DELETE" })
      : await http(`${API}/files/${own(id)}?fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
    if (!res.ok && !isGone(res)) throw Object.assign(new Error(`Google Drive couldn't delete a file (HTTP ${res.status}).`), { status: res.status });
  }

  return {
    type: "gdrive",
    cloud: true,
    get name() {
      return gdriveName(h);
    },
    handle: h,
    /** "granted" when a token is stored (it is renewed or re-asked for when used); request: sign in now (from a click). */
    async permission(request = false) {
      if (request) {
        const started = authorize({ provider: "google", mode: "popup", scope: scopeFor(h.space), wantScope: scopeFor(h.space), loginHint: h.account?.hint || undefined, handles: deps.handles, win, fetch: fetchFn });
        try {
          await adopt(await started);
          return "granted";
        } catch (e) {
          if (e?.code === "popup-blocked" && win?.location) {
            await authorize({ provider: "google", mode: "redirect", scope: scopeFor(h.space), wantScope: scopeFor(h.space), loginHint: h.account?.hint || undefined, handles: deps.handles, win, purpose: { kind: "reauth-gdrive", tokenKey: h.tokenKey } });
          }
          if (e?.name === "NotAllowedError") throw e;
          return "denied";
        }
      }
      // Locked (PIN lock on, app locked): the sign-in is kept, so it counts; using it throws code "locked".
      const stored = await tokens.get(h.tokenKey).catch((e) => (e?.code === "locked" ? "locked" : null));
      return stored ? "granted" : "prompt";
    },
    /**
     * Make sure the stored sign-in stays valid for at least `minMs` (e.g. before the folder browser, which never
     * renews): renews quietly when it is close to expiry. Throws a permission error when only a sign-in can help.
     */
    async ensureSignedIn(minMs = 0) {
      const token = await tokens.get(h.tokenKey);
      if (token && token.expiresAt - Math.max(60_000, minMs) > now()) return;
      await getToken(true);
    },
    async readText(path) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const e = await resolve(path, { fresh: attempt > 0 });
        if (!e) return null;
        const res = await http(`${API}/files/${own(e.id)}?alt=media`);
        if (res.ok) return res.text();
        files.delete(path); // gone since we looked: look again once
      }
      return null;
    },
    async writeText(path, text) {
      const size = new TextEncoder().encode(text).length;
      if (size > MAX_CLOUD_FILE_BYTES) {
        cloudWarning({ type: "too-large", provider: "gdrive", location: gdriveName(h), path, size });
        return; // refused, not written: the copy in this browser stays, and the warning says so
      }
      const e = await resolve(path);
      if (e) {
        const res = await http(`${UPLOAD}/files/${own(e.id)}?uploadType=media&fields=id,modifiedTime`, { method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: text });
        if (res.ok) {
          files.set(path, { id: e.id, dups: [], at: now(), mine: e.mine });
          for (const d of e.dups) await deleteId(d).catch(() => {});
          return;
        }
        if (!isGone(res)) throw Object.assign(new Error(`Google Drive couldn't save ${path} (HTTP ${res.status}).`), { status: res.status });
        files.delete(path);
      }
      const [dir, name] = split(path);
      const parent = (await dirIds(dir, true))[0];
      own(parent);
      const boundary = `denotation-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: "application/json" })}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
      const made = await json(`${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
      if (typeof made?.id === "string" && made.id) known.add(made.id);
      files.set(path, { id: made.id, dups: [], at: now(), mine: now() });
    },
    async remove(path) {
      const e = await resolve(path, { fresh: true });
      if (!e) return;
      for (const id of [e.id, ...e.dups]) await deleteId(id);
      files.delete(path);
    },
    /** A file's bytes (Uint8Array), or null when it is missing. */
    async readBytes(path) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const e = await resolve(path, { fresh: attempt > 0 });
        if (!e) return null;
        const res = await http(`${API}/files/${own(e.id)}?alt=media`);
        if (res.ok) return new Uint8Array(await res.arrayBuffer());
        files.delete(path);
      }
      return null;
    },
    /**
     * Upload an original file with a resumable session (8 MiB pieces; a broken piece asks the session how much it has and
     * carries on from there). Files over 25 MB are refused before any request (the caller keeps them in the browser).
     */
    async writeBytes(path, bytes, type = "application/octet-stream") {
      if (bytes.length > MAX_CLOUD_ORIGINAL_BYTES) {
        cloudWarning({ type: "too-large", provider: "gdrive", location: gdriveName(h), path, size: bytes.length });
        throw Object.assign(new Error(`${path} is larger than ${MAX_CLOUD_ORIGINAL_BYTES / 1048576} MB and is not copied to Google Drive.`), { code: "too-large" });
      }
      const e = await resolve(path);
      const [dir, name] = split(path);
      let start;
      if (e) {
        start = await http(`${UPLOAD}/files/${own(e.id)}?uploadType=resumable&fields=id,modifiedTime`, { method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type, "X-Upload-Content-Length": String(bytes.length) }, body: "{}" });
      } else {
        const parent = (await dirIds(dir, true))[0];
        own(parent);
        start = await http(`${UPLOAD}/files?uploadType=resumable&fields=id,modifiedTime`, { method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type, "X-Upload-Content-Length": String(bytes.length) }, body: JSON.stringify({ name, parents: [parent], mimeType: type }) });
      }
      if (!start.ok) throw Object.assign(new Error(`Google Drive couldn't start saving ${path} (HTTP ${start.status}).`), { status: start.status });
      const session = start.headers.get("Location");
      if (!session || !session.startsWith(`${UPLOAD}/`)) throw new Error("Google Drive didn't open an upload session.");
      const total = bytes.length;
      const PIECE = 8 * 1048576;
      let offset = 0;
      let made = null;
      let failures = 0; // broken pieces in a row; a piece that goes through resets it
      const received = (res) => Number(/bytes=0-(\d+)/.exec(res.headers.get("Range") ?? "")?.[1] ?? -1) + 1; // 308 without Range: nothing yet
      while (!made) {
        const end = Math.min(total, offset + PIECE);
        let res;
        try {
          res = await http(session, { method: "PUT", headers: { "Content-Range": total ? `bytes ${offset}-${end - 1}/${total}` : "bytes */0" }, body: bytes.subarray(offset, end) }, [308]);
          failures = 0;
        } catch (err) {
          if (err?.name === "NotAllowedError" || ++failures > 3) throw err;
          // ask the session what it has, then carry on from there
          const st = await http(session, { method: "PUT", headers: { "Content-Range": `bytes */${total}` } }, [308]);
          if (st.ok) made = await st.json();
          else if (st.status === 308) offset = received(st);
          else throw err;
          continue;
        }
        if (res.status === 308) offset = received(res);
        else if (res.ok) made = await res.json();
        else throw Object.assign(new Error(`Google Drive couldn't save ${path} (HTTP ${res.status}).`), { status: res.status });
      }
      if (typeof made?.id !== "string" || !made.id) throw new Error(`Google Drive didn't confirm ${path}.`);
      known.add(made.id);
      files.set(path, { id: made.id, dups: [], at: now(), mine: e?.mine ?? now() });
      if (e) for (const d of e.dups) await deleteId(d).catch(() => {});
    },
    /** A file's size in bytes, or null when it is missing. */
    async size(path) {
      const e = await resolve(path, { fresh: true });
      if (!e) return null;
      const res = await http(`${API}/files/${own(e.id)}?fields=id,size`);
      if (!res.ok) return null;
      const n = Number((await res.json()).size);
      return Number.isFinite(n) ? n : null;
    },
    /** Trash an EMPTY folder (one with anything in it is left alone). */
    async removeDir(path) {
      const ids = await dirIds(path, false);
      for (const id of ids) {
        const kids = await search(`${inParents([id])} and trashed = false`, [id]);
        if (kids.length) continue;
        await deleteId(id);
        known.delete(id);
      }
      dirs.delete(path);
      for (const k of [...files.keys()]) if (k.startsWith(`${path}/`)) files.delete(k);
    },
    async list(dir) {
      const ids = await dirIds(dir, false);
      const seen = new Map();
      const started = now();
      if (ids.length) {
        const all = await search(`${inParents(ids)} and trashed = false`, ids);
        const byName = new Map();
        for (const f of all) {
          if (typeof f.name !== "string") continue;
          if (f.mimeType === FOLDER_MIME) {
            seen.set(f.name, "directory");
            continue;
          }
          (byName.get(f.name) ?? byName.set(f.name, []).get(f.name)).push(f);
        }
        for (const [name, list] of byName) {
          const path = dir ? `${dir}/${name}` : name;
          const old = files.get(path);
          files.set(path, { ...pick(list), at: now(), mine: old?.mine ?? 0 });
          seen.set(name, "file");
        }
      }
      listedAt.set(dir, started);
      const prefix = dir ? `${dir}/` : "";
      for (const [path, e] of files) {
        const rest = path.slice(prefix.length);
        if (path.startsWith(prefix) && !rest.includes("/") && !seen.has(rest) && e.mine && now() - e.mine < MINE_MS) seen.set(rest, "file");
      }
      return [...seen].map(([name, kind]) => ({ name, kind }));
    }
  };
}

/**
 * The folder browser behind "Choose folder…" (full access): lists, inspects and creates folders in My Drive with the
 * stored token. It only reads folder metadata and creates folders; it never downloads, uploads, changes or trashes
 * anything. No quiet renewal: an expired sign-in throws a permission error (close the dialog and sign in again).
 * deps (tests): { fetch, handles, sleep, now, timeoutMs }
 */
export function gdriveFolderBrowser(tokenKey, deps = {}) {
  if (!validTokenKey(tokenKey) || !tokenKey.startsWith("tok:google:")) throw new Error("This Google Drive sign-in is damaged.");
  const fetchFn = deps.fetch ?? ((...a) => globalThis.fetch(...a));
  const now = deps.now ?? (() => Date.now());
  const tokens = tokenStore(deps.handles ?? null);
  const getToken = async (force) => {
    const t = force ? null : await tokens.get(tokenKey);
    if (!t || !(t.expiresAt - 30_000 > now())) throw permissionError("The Google Drive sign-in expired. Close this and sign in again.");
    return t.accessToken;
  };
  const authed = timedAuthedFetch(fetchFn, deps.timeoutMs, "Google Drive");
  const http = (url, init = {}) => authed(url, init, { getToken, sleep: deps.sleep, isRateLimit });
  const fail = (res) => Object.assign(new Error(`Google Drive request failed (HTTP ${res.status}).`), { status: res.status });
  const parentOk = (id) => id === "root" || (typeof id === "string" && FOLDER_ID_RE.test(id));
  const folderOf = (f) => (f && typeof f.id === "string" && FOLDER_ID_RE.test(f.id) && f.mimeType === FOLDER_MIME && !f.trashed ? { id: f.id, name: displayText(f.name, 200) || "Untitled folder" } : null);
  return {
    /** One page of the folders directly inside parentId ("root" = My Drive), by name. -> { folders: [{ id, name }], next } */
    async list(parentId = "root", pageToken = "") {
      if (!parentOk(parentId)) throw new Error("Unknown Google Drive folder.");
      const p = new URLSearchParams({ q: `${q(parentId)} in parents and mimeType = ${q(FOLDER_MIME)} and trashed = false`, spaces: "drive", orderBy: "name", fields: "nextPageToken,files(id,name,mimeType,trashed,parents)", pageSize: "200" });
      if (pageToken) p.set("pageToken", String(pageToken).slice(0, 2000));
      const res = await http(`${API}/files?${p}`);
      if (!res.ok) throw fail(res);
      const b = await res.json();
      const folders = [];
      for (const f of b?.files ?? []) {
        // Drive reports My Drive's real id (not "root") in parents, so only folders under a named id are checked.
        if (parentId !== "root" && Array.isArray(f?.parents) && !f.parents.includes(parentId)) continue;
        const x = folderOf(f);
        if (x) folders.push(x);
      }
      return { folders, next: typeof b?.nextPageToken === "string" ? b.nextPageToken : "" };
    },
    /** A folder's { id, name }, or null when it is missing, trashed or not a folder. */
    async meta(id) {
      if (typeof id !== "string" || !FOLDER_ID_RE.test(id)) return null;
      const res = await http(`${API}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,trashed`);
      if (res.status === 404) return null;
      if (!res.ok) throw fail(res);
      return folderOf(await res.json());
    },
    /** Create a folder (cleanFolderName rules) inside parentId ("root" = My Drive). -> { id, name } */
    async create(name, parentId = "root") {
      const clean = cleanFolderName(name);
      if (!clean) throw new Error("Use a folder name of 1–60 characters without / \\ : * ? \" < > | # %.");
      if (!parentOk(parentId)) throw new Error("Unknown Google Drive folder.");
      const res = await http(`${API}/files?fields=id,name,mimeType,trashed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: clean, mimeType: FOLDER_MIME, parents: [parentId] }) });
      if (!res.ok) throw fail(res);
      const made = folderOf(await res.json());
      if (!made) throw new Error("Google Drive didn't create the folder.");
      return made;
    }
  };
}
