# 028: Version 0.3 plan

Status: open (plan; confirm or reorder)
Raised: 2026-11-30

Work for 0.3 is split into groups. Each group = one or a few tested commits, pushed together, then a CHANGELOG
"Unreleased" entry. Simplest and most-needed first. The final group bumps the version to 0.3.

## Group A: Safety and test debt (do first)
1. **Reset broadcast:** add a `reset` signal to `js/lockSync.js` so other tabs reload after Settings → Reset all
   (a locked second tab could otherwise write old data back). Unit test in `lock-sync.test.js`.
2. **E2e after IndexedDB move:** `smoke.cjs`, `embeds2.cjs`, `fuzz-xss.cjs` still seed `denotion:pages:*` in
   localStorage; seed through IndexedDB (or the app's import) instead, and get them green.
3. **Drive token sweep:** delete unreferenced `tok:google:*` keys at boot (ticket 020 follow-up).

## Group B: Two-way relations (ticket 023, option 1)
1. New read-only column type `backlink` (config: database A + its relation column), computed like a rollup from
   `relationIndex.js`. Usable in filters, sorts, rollups and `LOOKUP`.
2. Column editor: "Show on the other database" shortcut when creating a relation column.
3. Tests in `relations.test.js`; user guide + technical doc.

## Group C: Relations and database polish (ticket 024 items 2, 3, 6)
1. Rollup / lookup picker shows a live preview of the result.
2. Relation cell picker: "+ New row" creates a row in the target database and links it.
3. Toolbar: keyboard shortcuts for Filter / Sort; remember the expanded state.
4. View sorts and grouping (027 item 10): views keep a sort list and group setting already; check the import gap only.

## Group D: Term and reference gaps (ticket 026 known gaps)
1. Typing `!@@` opens the page picker (like `@@`).
2. Pasted `!@@` / `@#` text is converted to chips.
3. Term level gets a sort (it has a filter).
4. Typed `@Name` in a Term definition is converted on blur.
5. Helper for 027 item 9: list duplicate Term names in the Term panel (merge / rename stays manual).

## Group E: Settings and sidebar UX (ticket 024 items 4, 5)
1. Settings grouped: Appearance, Privacy, Storage & sync, AI, About.
2. Sidebar: collapsible Favorites / Templates sections; drag to reorder pages.

## Group F: Performance for big workspaces
1. IndexedDB `dbId` index so `list("rows", {dbId})` reads only that database's rows (noted in HANDOFF).
2. Measure with `perf.test.js` / `fuzz-perf.test.js` before and after; keep it only if it helps.

## Group G (optional, pick any): ideas list from CLAUDE.md
- CSV import preview with type fixing.
- Timeline view for databases with a date column.
- Flowchart box link picker (ticket 021; needs a token change in `blocks/inline.js`).

## Final: 0.3
- `config.version` and `package.json` → 0.3, service-worker cache version, CHANGELOG "0.3 (date)" from the Unreleased
  entries, README_INSTRUCTION / README_TECHNICAL / HANDOFF updated, full `npm test` + e2e green.

## Out of scope for 0.3 (waiting on the owner)
- 025 linked JSON types (needs answers), 020 OneDrive (needs Azure app ID), 005 APK, 027 items 3, 7, 11, 12.

## Questions
1. Order OK? Default: A → B → C → D → E → F, G only if asked.
2. Group G: which (if any) belong in 0.3?
