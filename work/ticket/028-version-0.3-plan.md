# 028: Version 0.3 plan

Status: open (order confirmed 2026-11-30)
Raised: 2026-11-30

Work for 0.3 is split into groups. Each group = one or a few tested commits, pushed together, with a CHANGELOG
"Unreleased" entry. **Do not bump the version to 0.3 until the owner says so.**

## Group A: Safety, bugs and test debt (do first)
1. **Reset broadcast:** a `reset` signal in `js/lockSync.js` so other tabs reload after Reset all.
2. **Stray "null" text:** Settings → Security showed `null` (fixed in `ui/security.js`); scan other
   `replaceChildren` calls for the same leak.
3. **E2e after IndexedDB move:** `smoke.cjs`, `embeds2.cjs`, `fuzz-xss.cjs` seed IndexedDB instead of localStorage.
4. **Drive token sweep:** delete unreferenced `tok:google:*` keys at boot (ticket 020).

## Group B: Two-way relations (ticket 023)
1. Relation columns stay one-way by default; a **Two-way** switch adds a read-only computed column to the target
   database listing the rows that link to it. Works in filters, sorts, rollups and `LOOKUP`.
2. Tests in `relations.test.js`; user guide + technical doc.

## Group B2: Database graph view (ticket 030)
1. **Graph** layout for database views: rows as nodes; extra sources can be added to compare (layout cached per
   source); edges from up to 2 one-way relation columns or 1 two-way relation.
2. **Link mode:** drag from a node to draw an arrow that latches onto another node; releasing links them through the
   active relation property. Nodes don't move; empty-space drop does nothing; tap an edge to remove it.

## Group C: Relations and database polish (ticket 024)
1. Rollup / lookup picker shows a live preview.
2. Relation cell picker: "+ New row" creates and links a row in the target database.
3. Toolbar: keyboard shortcuts for Filter / Sort; remember the expanded state.

## Group D: Terms and references (ticket 026)
1. Typing `!@` opens the page picker like `@`; picking writes `!@@page`, Esc / no pick leaves plain text.
2. Pasted `!@@` / `@#` text becomes chips.
3. Term level drives sort order (panel and pickers).
4. Typed `@Name` in a Term definition is converted.
5. **Term domains:** optional domain per Term; `@#term.<domain>:<name>.description`; a name may repeat across
   domains (fixes 027 item 9).
6. New `@#` kinds: `@#column.<Column>.description|name`, `@#page.<Page>.<property>`.
7. `#self` replaces the leading `.` for "this page": `@@#self.alias`, `@#page.#self.<property>`; old `@@.alias`
   still read.

## Group E: Settings and sidebar UX (ticket 024)
1. Settings grouped: Appearance, Privacy, Storage & sync, AI, About.
2. Sidebar: collapsible Favorites / Templates; drag to reorder pages.

## Group F: Performance
1. IndexedDB `dbId` index for `list("rows", {dbId})`; keep only if measurements show a gain.

## Group G: Linked JSON types and stable ids (ticket 025, data-sensitive)
1. Per-repository type library; columns link by `typeRef`.
2. Schema tree with internal ids; cells store ids; names in filters, formulas and exports; lazy, verified migration.

## Group H: Repository folders and `files/` (ticket 029, data-sensitive)
1. Layout v2: one folder per repository (title), `repo.json`, `pages/`, `rows/`, `tombstones/`, `files/` with sidecars.
2. File store: originals + `.json` sidecar (original name, type, size, sha256, …); `file:<id>` references; IndexedDB
   blob cache; export restores names.
3. Migration from the flat layout and embedded images, verified before old files are removed; manifest `layout: 2`.
4. Folder, Drive (resumable, ≤ 25 MB) and the MCP server read and write the new layout.

## Optional (only if asked)
CSV import preview with type fixing; timeline view; flowchart box link picker (ticket 021).

## Needs the owner's computer
027 item 10: Notion view sorts and grouping (needs the Notion export and workspace folder).

## Later
Bump to 0.3 (owner's call); OneDrive (Azure app ID later); 005 APK.

## Questions
None open.
