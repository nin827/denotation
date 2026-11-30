# 029: One folder per repository, and a `files/` store for media and attachments

Status: resolved (planned for 0.3, group H)
Raised: 2026-11-30

## Request
1. Each repository is stored in its own folder.
2. Inside each repository folder, media and attachments live in `files/`. Each file has a sidecar `.json` holding the
   original data (original file name, so an export can restore it) and room for other features.

## Today
- A storage location (folder, Google Drive, OneDrive) holds one flat set: `denotation.json`, `keys.json`,
  `permissions.json`, `pages/<id>.json`, `rows/<id>.json`, `tombstones/<id>.json`. Repositories are just pages of type
  `repo`; their pages and rows are mixed with every other repository's.
- Images are embedded in records as data URLs, shrunk to about 150 KB. The original file is not kept. There are no
  general attachments.

## Proposal (defaults)
```
<workspace>/
  denotation.json  keys.json  permissions.json    workspace-wide, unchanged
  <Repo title> (<short id>)/                       one folder per repository
    repo.json                                      the repository page record
    pages/<id>.json  rows/<id>.json  tombstones/<id>.json
    files/<fileId>.<ext>                           the original bytes, never re-encoded
    files/<fileId>.<ext>.json                      sidecar (below)
  _temporary/                                      local only, unchanged
```
- The record's repository is found from its parent chain. Moving a page to another repository moves its file
  (written in the new folder, tombstoned in the old).
- A repository folder is found by the id in `repo.json`, not by its name, so renaming the repository (or the folder by
  hand) never loses data. The app renames the folder to match the title when it next syncs (or leaves it: see Q1).
- Sidecar: `{ id, name (original file name), type (MIME), size, sha256, width?, height?, duration?, alt?, caption?,
  createdAt, updatedAt }`. Unknown fields are kept, so later features can add to it.
- Records refer to a file as `file:<fileId>`; images keep a small preview so pages render before the file is loaded.
- Browser copy: files cached as Blobs in IndexedDB (separate store), loaded on demand.
- Export restores original names from the sidecar (Markdown export: `attachments/<original name>`, deduplicated).
- Sync: `sync.js` stays per record; files sync by `sha256` (unchanged files are never re-sent). Cloud size limit per
  file (default 25 MB; Drive simple upload is 4 MB today, so larger files need resumable upload).
- MCP server: reads the new layout; files listed but not returned as content.
- Migration (data-sensitive, Opus, verified like the IndexedDB migration): the first sync after the update moves
  `pages/` / `rows/` into repository folders, writes the new layout completely, checks it, and only then deletes the
  old flat files. Older app versions must not write into a migrated location (manifest `layout: 2`, refused by old
  versions).

## Questions
1. Repository folder name: `Title (shortid)` (recommended), id only, or title only?
2. File name inside `files/`: `<fileId>.<ext>` + sidecar (recommended: rename-safe), or the original name?
3. Existing embedded images (data URLs): move them into `files/` (only the shrunk copy exists), or keep them as is
   and use `files/` for new uploads only?
4. Should files sync to Google Drive / OneDrive too, and with what size limit?
5. Pages that aren't in any repository (if any): a `_workspace/` folder?

## Resolution (2026-11-30)
1. Repository folder = **title only**. Repository names are unique (they are referred to by name), so no clash.
   Renaming a repository renames its folder; the id in `repo.json` is still how the app recognises it.
2. `files/<fileId>.<ext>` + `files/<fileId>.<ext>.json` sidecar.
3. Existing embedded images **move into `files/`** (one-time migration; only the shrunk copy exists).
4. Files sync to Google Drive (OneDrive later), **up to 25 MB each** (resumable upload); bigger files stay local with a warning.
5. (Not asked; default) pages outside any repository go in `_workspace/`.
