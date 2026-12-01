# Denotation MCP server

Lets AI assistants (Claude Code, Claude Desktop and other [Model Context Protocol](https://modelcontextprotocol.io)
clients) read and edit your Denotation workspace, within the permissions you set in the app.

Denotation has no server, so the assistant talks to a small local program instead: `denotation-mcp.mjs` reads and
writes the **connected folder** (the JSON layout the app keeps there: `denotation.json` and one folder per repository
with `pages/<id>.json` and `rows/<id>.json`; see *Folder layout* below). It needs only Node.js 18+ and has no dependencies.

## 1. Set it up in the app

1. Connect a folder as the main storage location: sidebar **⋯** menu → **Settings → Storage & sync → Storage… → Add location… → Folder as
   main…** (Chrome or Edge on a computer).
2. Open **⋯ → Settings → AI → AI access…** and choose what assistants may do: Read, Create, Edit, Delete, each
   **Yes**, **No** or **Ignore**. Right-click a repository, page or database → **AI access…** to override it there.
   Everything is **No** until you change it.

The app saves these settings to `permissions.json` in the folder. The server only reads that file.

## 2. Connect Claude Code

```bash
claude mcp add denotation -- node /path/to/Denotation/source/mcp/denotation-mcp.mjs --folder /path/to/your/folder
```

Add `-s user` to use it in every project. Check it with `claude mcp list` (should say *Connected*), then ask Claude
something like "list my Denotation pages".

### Other MCP clients

Any client that starts stdio servers works. For example, in Claude Desktop's `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "denotation": {
      "command": "node",
      "args": ["/path/to/Denotation/source/mcp/denotation-mcp.mjs", "--folder", "/path/to/your/folder"]
    }
  }
}
```

### Options

| Option | |
|---|---|
| `--folder <path>` | The workspace folder (or set `DENOTATION_FOLDER`). Required. |
| `--read-only` | Offer only the read tools (`list_pages`, `read_page`, `search`, `get_reference`, `get_links`, `list_files`, `evaluate_formula`, `export`). Use it for an extracted *Denotation JSON* ZIP export, or for a JSON export the `export` tool wrote. |
| `--permissions <file>` | Read permissions from this file instead of `<folder>/permissions.json` (e.g. for an export, which has none). |
| `--export-root <folder>` | `export` may write only inside this folder (recommended when you use exports to a folder). |

## Tools

| Tool | Needs | What it does |
|---|---|---|
| `list_pages` | read | Tree of readable repositories, pages and databases (id, title, type, parentId, depth, what else is allowed on each; `archived`, `template`, `hidden` flags). Archived pages only with `includeArchived: true`. |
| `read_page` | read | A page as Markdown, a database as columns + rows, or a row's values + body. Options below. |
| `search` | read | Titles, page text, page properties and row values. Archived pages only with `includeArchived: true`. |
| `get_reference` | read on the repository | A repository's constants (value + formatted text), statuses, Terms (abbreviation, label in the repository's display mode, definition, category, subcategory, branch `parentId`, `level`, groups with `members`) and term categories. `id` = the repository or any page / row in it; no `id` = every readable repository. |
| `get_links` | read | Outgoing links and embeds of a page or row, sub-pages, backlinks from readable pages and rows, headings (ids for embeds) and block aliases (for `@@` references). Unreadable targets appear as `{ id, access: false }` without a title; unreadable sources are left out. |
| `list_files` | read | The files stored with the workspace (images and attachments in each repository's `files/` folder): id, name, type, size, checksum, pixel size, alt text, caption and the repository they are in. Never the content. Files of unreadable repositories are left out. Empty for a folder still in layout 1. |
| `evaluate_formula` | read on the database (or page) | Runs a formula and saves nothing. With `databaseId` / `rowId`: like a formula column on that row (default the first readable row): `[Column]`, `#self`, `ALL([Column])`, the repository's constants, and `#column.<col>` / `#column.<db>.<col>` / `#row.<row>` / `#row.<db>.<row>[.<col>]` over other databases (a database by its name or `[label]`; a row by id or primary key). A formula that would read a database the assistant cannot read, or one that has unreadable rows, is withheld (`(no access)`), so it never leaks them. Without: like an inline `{{= …}}` formula (`pageId` picks the repository for constants; `VALUE(db, key, col)` and `PRESET(name, key)` over readable databases). Returns `{ ok, value, shown }` (`shown` applies `FORMATNUMBER`) or `{ ok: false, error, detail }`. |
| `export` | read on each item | Mass export, inline (paged) or to a folder. See *Export* below. |
| `create_page` | create on the parent (workspace for a new repository) | New doc page (Markdown body), database (columns `{ name, label?, type, options? }`; a name that isn't a valid identifier is converted and kept as the label) or repository. A database gets a `name` (identifier) from its title. |
| `update_page` | edit | New title and/or Markdown body (replaces the body). |
| `delete_page` | delete on the page and everything under it | Moves it to the trash, like the app; restore it from the trash. |
| `add_row` | create on the database | New row with values (by column id, name or label, in that order) and an optional Markdown body. |
| `update_row` | edit on the row | Change values and/or the body. |
| `delete_row` | delete on the row | Deletes the row permanently. |
| `refresh` | edit on each id (none without ids) | Tells the open app to pick up folder changes: bumps the manifest stamp (every write tool already does). After editing files directly, pass their page / row `ids`: they are re-stamped (`updatedAt` = now) so the app takes the files instead of its own copy. The app pulls on its next check (~30 s), on focus, or on **Refresh**. |

### `read_page` options

| Option | |
|---|---|
| `raw: true` | Markdown with the stored tokens (`{{link:<id>}}`, `{{const:<id>}}`, `{{term:<id>}}`, `{{= expr}}`, …). Use it before rewriting a body with `update_page` / `update_row`, so chips survive. |
| *(default)* | Chips read as the app shows them: links `[Title](#page-<id>)`, constants their formatted value, statuses their label, Terms `**Label**`, `@#term` references the name or description, `@@` block references `@alias`, value / preset chips the looked-up value, `{{= expr}}` its result, embeds the embedded text, record previews a table, `@#column` and `@#page` references the column's description / name / label or the page property's value. Anything unreadable reads `(no access)`. |
| `details: true` | Databases: `views` (filters, sorts, groups, layout), `columnGroups`, `primaryKey`, `previewPresets`, `chipPresets`, `rowPages`, and each column's full `config` (option styles, number visuals, structured layout), `display` and `icon`. Pages: `autoCallouts` rules. |
| `valuesAs: "text"` | Cells as the app shows them (number formats, `FORMATNUMBER`, choice labels) instead of raw values. Raw values are what formulas and `#self` see. |
| `offset`, `limit` | Database rows page (default 0, 200; max 2000). |

Every page also carries its metadata: `icon`, `createdAt`, `updatedAt`, `archived` (+ `archivedAt`), `hidden` (hidden from the
app's sidebar; still readable and exportable as usual), `favorite`, `template` (+ `templateFor`) and `props`
(`{ name, type, value, text }`; a `page` property pointing at an unreadable page has `value: null`, `text: "(no access)"`).
Columns always show `description`, select options, relation `target`, back-reference (`backlink`) `target` / `relation`, rollup `relation` / `target` / `fn` / `expr`,
formula `expr` and a number column's range and format (`number: { min, max, rangeMode, format }`). A back-reference column (the read-only other side of a two-way relation) holds the titles of the rows that link to the row, computed from the source database's rows (never stored; rows you can't read are left out); it appears in `read_page` columns and rows and in exports. A Custom (JSON) column shows `typeText` and, when linked to a library type, `typeName`; its values read and write with names, never the internal ids.

Databases have a `name` (an identifier made from the title when missing) that formulas use in `#column.<name>.<col>` and `#row.<name>.<row>`. `primaryKey` (with `details: true`) is a column id or a list of ids for a composite key.

### Export

```jsonc
// whole readable workspace as Markdown + CSV, returned inline
{ "name": "export", "arguments": {} }
// one repository as Denotation JSON records, next page of files
{ "name": "export", "arguments": { "scope": "repository", "id": "<repo id>", "format": "json", "cursor": "12:3f9a0c1b2d4e" } }
// some pages and rows as JSON, written to a new folder
{ "name": "export", "arguments": { "scope": "ids", "ids": ["<page id>", "<row id>"], "format": "json", "outDir": "/home/me/exports/notes" } }
```

- **scope**: `workspace` (default), `subtree` (`id`: a repository, page or database and everything under it; `repository`
  and `database` are the same with a type check) or `ids` (exactly those pages and databases; a database brings its
  rows; a row id brings that row and its database as the container).
- **format**: `markdown` (the app's Markdown export: one folder per repository, `<Page>.md` with YAML front matter,
  databases as `<Database>.csv`, row bodies as `<Database>/<Row>.md`, `attachments/` for embedded images; chips are
  written as their text), `json` (the app's JSON export: `denotation.json` + `pages/<id>.json` + `rows/<id>.json`,
  records as stored; the app imports it with **Import**, and this server can serve the folder with `--read-only`), or
  `csv` (only the databases' CSV files).
- Pages in the trash are never exported; archived pages only with `includeArchived: true` (or when the subtree root
  itself is archived). Hidden pages are exported like any other.
- Only readable items are exported. Unreadable ones are skipped and counted (`skipped`, `note: "N item(s) skipped: no
  permission."`); unknown ids are counted as `notFound`. Exported records never quote unreadable ones: relation cells
  drop ids of unreadable rows, rollups / formulas computed from unreadable rows are blank, a record preview's snapshot
  of an unreadable database is dropped, and synced blocks from unreadable sources are left out.
- **Inline** (no `outDir`): `files: [{ path, text }]` (images as `{ path, base64 }`), at most `maxBytes` per answer
  (default 256 KB, 16 KB–2 MB; one file always fits, a single file over 4 MB is listed as `omitted`). When
  `nextCursor` is not null, call again with `cursor: nextCursor` and the same arguments. If the workspace or the
  permissions change in between, the cursor is refused: start again.
- **To a folder** (`outDir`): an absolute path whose real path is outside the workspace folder (and inside
  `--export-root` when set). It must be new (its parent must exist), empty, or a folder an earlier export wrote (it holds
  a `.denotation-export` marker file); other folders are refused, so an export can't scatter files into your
  documents. Symbolic links below `outDir` are never followed, names are the exporter's safe file names, and existing
  files are replaced only with `overwrite: true` (files from an earlier export that are no longer produced stay).
  The answer lists the files written (first 200).

### Repositories
Repositories carry `name` (identifier) and `label` (the title) in `list_pages`, `read_page` and `get_reference`; `read_page` returns a repository's home-page blocks as `markdown`. Where a tool takes a repository (`read_page.id`, `get_reference.id`, `export.id`, `create_page.parentId`), give its id, name or label (in that order). `create_page` with `type: "repo"` takes an optional `name`; otherwise one is made from the title.

### Folder layout

The server reads two layouts of the connected folder:

- **Layout 2** (`denotation.json` says `"layout": 2`): one folder per repository, named by its repository name, with `repo.json`, `pages/`, `rows/`, `tombstones/` and `files/`; pages outside any repository live in `_workspace/`. A folder counts as a repository only when it holds a real `repo.json`. `_temporary/` is ignored.
- **Layout 1** (flat `pages/`, `rows/`, `tombstones/` at the root): read and written as before, until the app moves the folder to layout 2 on its next sync.

Writes go where the app would put them: a new or changed page or row goes into its repository's folder (a row follows its database), and a new repository gets a new folder (named from its repository name, made unique) with `repo.json` written first. A folder with a newer layout than this server knows is refused with a message to update. Files (`files/<id>.<ext>` plus a `.json` sidecar) are listed with `list_files` and never read or written; `file:<id>` references in a page are kept when you rewrite it. Encrypted folders (the app uses opaque folder names there) are refused, see below.

## Permissions

- Each action is **Yes**, **No** or **Ignore** for the whole workspace (*broad*) and optionally per repository, page
  or database (*granular*).
- For a page, the server walks up from the page through its parents to the repository; the first value that is not
  *Ignore* wins. If none is set, the workspace value applies; workspace *Ignore* means **No**.
- Rows follow their database. Creating checks the parent; adding a row checks the database.
- Pages in the trash are never shown. Titles of pages the assistant can't read are never included in results or errors.
- A repository's constants, statuses and Terms are read with the repository: chips on a readable page inside an
  unreadable repository show only a generic word ("Constant", "Term"), and `get_reference` / `evaluate_formula`
  don't see them.
- A blocked action returns an error such as `Denotation: permission denied: edit on "Meeting notes"`.
- `permissions.json` is re-read on every call, so changes in the app apply immediately. A damaged `permissions.json` is never rewritten (the server never writes it anyway).
- A damaged `denotation.json` stops the server with "Denotation: denotation.json can't be read (the file is damaged). Nothing was changed; fix or remove it (the app shows the same problem when it syncs)." Files may start with a byte order mark.

## When changes show up in the app

The server writes the same JSON files the app does (each with a new `updatedAt`), then bumps the stamp in
`denotation.json` (`{ ..., "updatedAt", "rev", "writer" }`: `rev` goes up by one, `writer` is `mcp-<random>` for this
server process). In **Auto** sync mode the app checks that stamp when its window regains focus and every 30 seconds
while it is open (at most one check per 30 seconds; a check reads only `denotation.json`) and pulls when it changed.
In **Manual** mode use **Pull** (the footer says "Folder has newer changes" after the window regains focus). For each
page or row the newer version wins, so an edit you make in the app after the assistant's edit is kept.

Deleted rows leave a tombstone, `tombstones/<id>.json` (`{ "id", "collection", "deletedAt" }`), so the app (and
every other device syncing the folder) removes its copy instead of writing it back. The app prunes tombstones after
90 days. Older versions logged deletes in `rows/.deleted.json`; the app still reads that file.

Point `--folder` at the app's **main** storage location. Backup locations are copy-only: the app writes to them
but never reads them back, so changes the assistant makes in a backup are never seen by the app.

## Security notes and limits

- In the workspace folder the server writes only `pages/<id>.json`, `rows/<id>.json` and `tombstones/<id>.json` (inside a repository or `_workspace/` folder in layout 2), `repo.json` for a new repository and the stamp in
  `denotation.json` (temp file + rename, like every write); outside it, only `export` files under an `outDir`. It never writes `permissions.json`, refuses ids that aren't Denotation ids, and doesn't follow symbolic links.
- **The permissions are only enforced by this server.** An assistant that also has general file access to the folder
  (a shell, a file-system MCP server, Claude Code started inside the folder) can read or change the files directly,
  including `permissions.json`. Expose the folder to assistants only through this server, and don't start them with
  the folder as their working directory.
- The folder may sync through Google Drive or OneDrive; the server only sees what is on disk.
- Embedded images appear in Markdown as `![caption](embedded:<block id>)`; keep that line when rewriting a body and
  the image is kept. The server can't add new embedded images.
- Formula columns are recomputed for the row being written (with the repository's constants, as in the app); the app
  recomputes the rest when the database is opened.
- `export` writes files outside the workspace folder (only to `outDir`, see *Export*); it never writes the workspace,
  so it is also offered with `--read-only`.
- **Encrypted folders are refused.** If the app has encrypted the folder (Settings → Security → Encrypt storage
  locations; `denotation.json` says `"encrypted": true`, or an encryption job is running), every tool returns
  "this folder is encrypted; the AI server can't read it" and nothing is read or written. The server can't decrypt
  the files and never writes plain records into an encrypted folder. Turn encryption off in the app to use AI access.
