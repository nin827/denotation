// Layout v2 of a storage location (ticket 029). Pure (no DOM, no IO): the folder adapter, the migration and the MCP
// server all derive paths from here, so they agree.
//
//   <location>/
//     denotation.json  keys.json  permissions.json     workspace-wide files, unchanged (the manifest says `layout: 2`)
//     <repository name>/                               one folder per repository (found by the id in repo.json)
//       repo.json                                      the repository page record
//       pages/<id>.json  rows/<id>.json  tombstones/<id>.json
//       files/<fileId>.<ext>  files/<fileId>.<ext>.json
//     _workspace/                                      pages (and their rows) outside any repository: pages/ rows/ tombstones/ files/
//     _temporary/                                      local only, never read or written
//
// Layout 1 (the flat layout of versions before 0.3) had pages/, rows/ and tombstones/ directly in the location.
// Where a record lives is derived data, never trusted: a record is found by its id wherever it is, its expected place
// follows its parent chain (pages) or its database's chain (rows), and a copy in the wrong place is moved at the next sync.
//
// A repository folder is named after the repository's identifier `name` (repoNames.js), not its label (title): locations
// written before 0.4 used the title, and those folders move to the name at the next sync (a case-only difference keeps
// the folder). Renaming the label never moves a folder; changing the name does.
import { isRepoName, withRepoNames } from "./repoNames.js";

export const LAYOUT_VERSION = 2;
export const WORKSPACE_DIR = "_workspace";
export const TEMP_DIR = "_temporary";
export const REPO_FILE = "repo.json";
export const FILES_DIR = "files";
export const SUBDIRS = ["pages", "rows", "tombstones", FILES_DIR];
export const LEGACY_DIRS = ["pages", "rows", "tombstones"];
const ROOT_RESERVED = new Set(["_workspace", "_temporary", "denotation.json", "keys.json", "permissions.json", "pages", "rows", "tombstones", "files", "repo.json"]);
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MAX_NAME = 80;
const MAX_CHAIN = 1000;

/** The layout a manifest declares: 1 (flat, also no manifest layout field) or a higher number. */
export function manifestLayout(m) {
  const n = m && typeof m === "object" ? m.layout : undefined;
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/** A folder name for a repository title: safe on Windows, macOS, Linux, Google Drive and OneDrive. Never empty. */
export function sanitizeFolderName(title, max = MAX_NAME) {
  const trimEnds = (x) => x.replace(/^[.\s]+|[.\s]+$/g, "");
  let s = trimEnds(String(title ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"/\\|?*#%^[\]]/g, " ").replace(/\s+/g, " "));
  s = trimEnds([...s].slice(0, max).join(""));
  if (!s) s = "Untitled";
  if (DEVICE_NAME.test(s.split(".")[0])) s = `_${s}`;
  if (ROOT_RESERVED.has(s.toLowerCase())) s = `${s} (repository)`;
  return s;
}
/**
 * The base folder name of a repository: its identifier `name`, or its sanitised title when the name is missing or not
 * valid (an older record). Still passed through sanitizeFolderName (device and reserved names).
 */
export const repoFolderBase = (r) => sanitizeFolderName(isRepoName(r?.name) ? r.name : r?.title);
/** The last 6 letters / digits of an id: a short, stable tag to tell apart repositories with the same title. */
export const shortId = (id) => String(id ?? "").replace(/[^A-Za-z0-9]/g, "").slice(-6) || "x";
const fold = (n) => String(n).normalize("NFC").toLowerCase();
const isRepo = (p) => !!p && typeof p === "object" && p.type === "repo" && typeof p.id === "string";

/**
 * Folder names for repositories, from their identifier `name` (repoFolderBase). A repository without a valid, unique
 * name gets the one the name migration will give it (repoNames.withRepoNames over the same list), so its folder does
 * not move a second time once the name is saved, and every device agrees whichever copy of the record it holds.
 * Two repositories may still want the same folder (a reserved or foreign name, or names that differ only by case, which
 * file systems treat as the same): the one that already owns the name in `current` (repoId -> its folder now) keeps it,
 * else the oldest; the others get "<name> (<short id>)". Deterministic, so every device agrees.
 *   opts.opaque: name folders by repository id instead of name (encrypted locations: names must not show).
 *   opts.reserved: names of other folders already in the location (not repositories): never used.
 * -> Map(repoId -> folder name)
 */
export function assignFolders(repos, { current = new Map(), opaque = false, reserved = [] } = {}) {
  const list = (Array.isArray(repos) ? repos : []).filter(isRepo);
  const out = new Map();
  if (opaque) {
    for (const r of list) out.set(r.id, r.id);
    return out;
  }
  const ordered = list.slice().sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const taken = new Set([...reserved].map((x) => String(x).toLowerCase())); // folders in the location that aren't repositories
  const heldBy = new Map([...current].map(([id, name]) => [String(name).toLowerCase(), id])); // a folder's repo.json says who is in it now
  const named = new Map(withRepoNames(ordered).map((r) => [r.id, r]));
  const base = new Map(ordered.map((r) => [r.id, repoFolderBase(named.get(r.id))]));
  const claim = (r, name) => {
    out.set(r.id, name);
    taken.add(name.toLowerCase());
  };
  // names already held by their own repository first (a rename never moves a folder somebody else sits in)
  for (const r of ordered) {
    const have = current.get(r.id);
    // a name that differs from the folder only by case (or Unicode form) keeps the folder as it is: on a case-insensitive
    // storage "Notes" and "notes" are the same folder, so a rename would be a write onto itself followed by a delete
    // (a location written with titles keeps "Notes/" for the repository named "notes")
    if (have && fold(have) === fold(base.get(r.id)) && !taken.has(have.toLowerCase())) claim(r, have);
  }
  for (const r of ordered) {
    if (out.has(r.id)) continue;
    // not free: another repository's folder (even one about to be renamed: a swap of two names must never write one repo.json over the other)
    const blocked = (n) => taken.has(n.toLowerCase()) || (heldBy.has(n.toLowerCase()) && heldBy.get(n.toLowerCase()) !== r.id);
    let name = base.get(r.id);
    if (blocked(name)) {
      const tag = ` (${shortId(r.id)})`;
      name = `${[...name].slice(0, MAX_NAME - tag.length).join("").replace(/[.\s]+$/, "")}${tag}`;
      for (let n = 2; blocked(name); n++) name = `${name.replace(/ \(\d+\)$/, "")} (${n})`;
    }
    claim(r, name);
  }
  return out;
}

/** The repository a page belongs to (its own id for a repository), or null: walks parentId up, bounded, cycle-safe. */
export function repoIdOfPage(byId, id) {
  const seen = new Set();
  for (let p = byId.get(id), n = 0; p && n < MAX_CHAIN && !seen.has(p.id); p = byId.get(p.parentId), n++) {
    if (p.type === "repo") return p.id;
    seen.add(p.id);
  }
  return null;
}
/** The repository a record belongs to, or null (-> _workspace). `byId`: Map(id -> page) of the final state. */
export function repoIdOf(col, rec, byId) {
  if (col === "pages") return repoIdOfPage(byId, rec.id) ?? (rec.type === "repo" ? rec.id : null);
  return typeof rec.dbId === "string" ? repoIdOfPage(byId, rec.dbId) : null;
}

/** Path of a record inside a folder (repo folder name or _workspace). A repository page is the folder's repo.json. */
export function recordPath(folder, col, rec) {
  if (col === "pages" && rec.type === "repo") return `${folder}/${REPO_FILE}`;
  return `${folder}/${col}/${rec.id}.json`;
}
export const tombstonePath = (folder, id) => `${folder}/tombstones/${id}.json`;
export const filePath = (folder, name) => `${folder}/${FILES_DIR}/${name}`;

/**
 * Where every page, row and file should be, for the final state of a location.
 *   pages, rows: arrays of records; folders: Map(repoId -> folder name) from assignFolders
 * -> { folderOf(col, rec) -> folder name, byId }
 */
export function placer(pages, folders) {
  const byId = new Map();
  for (const p of pages) byId.set(p.id, p);
  const folderOf = (col, rec) => {
    const rid = repoIdOf(col, rec, byId);
    return (rid && folders.get(rid)) || WORKSPACE_DIR;
  };
  return { byId, folderOf };
}

/**
 * The repository a file belongs to: where its references are. refs: Map(fileId -> Set(repoId | null)) built from the
 * final records. Several repositories -> the one the file is already in (`at`, a repoId) if it is among them, else the
 * smallest id; no references -> `at` (it stays where it is), else null (_workspace).
 */
export function ownerOf(refs, id, at = null) {
  const set = refs.get(id);
  if (!set || !set.size) return at ?? null;
  if (at !== null && set.has(at)) return at;
  const ids = [...set].filter((x) => x !== null).sort();
  return ids[0] ?? null;
}

