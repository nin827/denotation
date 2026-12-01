# Handoff

State of the project for the next session. Read `CLAUDE.md` first (rules, workflow), then this file, then the open
tickets in `work/ticket/`.

## Where things are

- Version **0.4.1** (`config.version`, `package.json`); CHANGELOG has **0.4.1 (2026-12-01)** (0.4 was never released on its own). `main` = the work branch, deployed to GitHub Pages from `main`
  (the root `index.html` forwards to `source/app/`).
- Tests: `npm test` (unit, built-in runner, ~1100 tests incl. seeded fuzz; on Windows 4 fail that also failed before (symlink permissions, root redirect hash, path traversal)), browser e2e in `work/test/e2e/*.cjs`
  (Playwright, `PORT=809x`, never 8080). Run any e2e with the CSP watcher:
  `node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/<test>.cjs`.
- Docs: `README_INSTRUCTION.md` (user guide), `README_TECHNICAL.md` (architecture), `CHANGELOG.md`.

## Built recently (newest first)

- **0.4.1 late additions** (see CHANGELOG): starter workspace (`js/starter.js`: `buildStarter`, `buildTemplates`, `buildGroups`; `app.js` `seed()` and `addExamples()`; ⋯ → Repository: → Add example pages; tests `starter.test.js`, e2e `starter.cjs`), editor QC fixes (`{{= }}` / `{{date:}}` typing with a 450 ms picker delay, code fences, exact slash matches first, Esc on new chips, block menu on TOC / breadcrumb / caption), and file hardening (damaged files never written over: `layoutIo.js` `problems` / `unreadable`, `folder.js` `readProblems`, `vaultUi.js` messages, MCP `folder-store.mjs`; `MAX_JSON_DEPTH`, CSV 1000 columns, ZIP errors; Markdown round trip in `blocks/markdown.js`). New tests: `fuzz-files`, `markdown-roundtrip`, `inline-typing`. Known follow-up: the first copy to Google Drive is sequential (a fresh starter workspace of about 108 records takes about a minute at real latency); copy several files at a time. Final 0.4.1 run (quiet machine): 1381 unit tests pass; all 43 e2e scripts pass with no CSP violations (`mobile-02` export dialog overflow fixed; `terms.cjs` and `lock-tabs.cjs` were test races: lock-tabs now holds the save timer back so it really tests the flush on lock). Possible small app issue to watch: a click landing right after a dialog that saves (e.g. Terms) can be lost because the page redraws (`env.refresh()`); not reproduced by hand.
- **0.4.1 batch** (see CHANGELOG, ticket 040): repository folders named by the identifier `name` (`layout.js` `repoFolderBase`; old title folders move once on the next sync, case-only differences kept, user copies untouched; upgrade all devices together), sidebar footer sync status plus backups line, Make Main / Back Up Now / Restore Backup fixes (`vaultUi.js`, `adapters/locations.js`: no-op copies write nothing, explicit copies re-read, Make Main checks reachability and waits for the copy), 60 s cloud request timeouts (`timedFetch` in `gdrive.js`), multi-select for pages (`pageSelect.js`) and blocks (`blockEditor.js`), one trash path with Undo, Undo for deleted / cut blocks, Columns changes, Reset Appearance, Export disabled when empty, heading space 8px (`prefsV: 1`), Board **Choose a Group…**. Known limits: token renewal calls have no timeout; block selection is one editor at a time, has no Ctrl+A / Shift+Arrow, and dragging to another page moves only the dragged block; Turn into and block moves have no undo. Timing / perf unit tests (formula-refs, perf 1500 pages, `{{img:` openers, IDB shim, `tan(x)`) can fail on a busy machine: re-run alone.
- **Sub-items** (ticket 039, `subItems.js`): database ⋯ → Database: → Sub-items adds a Parent item self-relation; table / sheet / list nest rows with fold arrows, board / gallery cards get an "N sub-items" toggle (`ui/subTree.js`); row menu Add sub-item. Not yet: a loop guard in the relation cell editor (loops just show flat), saved fold state.
- **Columns, headings, Terms panel** (a162f47): columns 2–4 with 1 = back to blocks, Random order, drop on a block's side makes columns; Settings heading space (default 4px); Terms panel full descriptions following Long titles (`ui/marquee.js`, shared with backlinks), foldable categories, type-to-filter Branch of.
- **Table scrolling + Refresh** (0.4): a full-page Table / Sheet view scrolls inside `.db-wrap.fill` (`fitToMain` in `ui/dbView.js` sizes it to the bottom of `#main`; `data-vscroll` so row windowing follows it; sticky `thead th`; a view switch starts at the top). Sideways scrollers now use `overscroll-behavior-x: contain` only, which fixes the wheel being swallowed over tables. Sidebar footer **Refresh** (`refreshNow` in `app.js`: flush, `syncNow` when a main location is connected, redraw). MCP tool `refresh` (bump the stamp; `ids` re-stamp records edited on disk). The running MCP server must be restarted to offer the new tool. `mobile-02.cjs` fails at a structured cell click with or without this change (pre-existing).
- **0.4 in progress** (ticket 035 follow-ups, tickets 036–038): lowercase identifier names everywhere with a load migration (`workspace.migrateNames` steps, `propNames.js` for page properties: name + label), Global / Linked terms and Linked / Unlinked duplicate modes, key column = primary key (`dbNames.syncKey`, `keyCase`), group/folder **Modify properties…** and **Find and replace…** (`massProps.js`, `findReplace.js`), PNG tracing (`iconTrace.js`), Emoji tab (`emojiData.js`), missing-icon checkerboard, menu regroup / wording / Title Case buttons / `errorToast`, column editor tidy-up. e2e scripts now use `work/test/e2e/serve.cjs` instead of Python. E2E status at commit: smoke, coldesc, twoway, colnames, cloud, dbgraph, dbpolish, embeds2, export, export-multi, files, flowchart, formula-refs pass; chart (chip token after reload) and choice (expects capitalised column names) fail; the rest were not run. Scripts that type capitalised names need updating for lowercase names. Open: ticket 035 questions 7–11 (front-matter label on export, local vs Global pairing, retype options, Undo for set/remove, `#row` lookups after the key change).
- **0.3.1** (see CHANGELOG, ticket 034): key columns (`keyCheck.js`, table and sheet only), sidebar Sort: / Show: File Name / File ID (`sidebarSort.js`), compact graph rules, fixed-size Settings dialog, Title Case Settings buttons (`btnLabel()` in appearance.js title-cases link buttons from app.js), backlinks marquee/wrap (local copy of the sidebar marquee in backlinks.js), page ID / alias (`ui/pageRefs.js`, bare `@@alias` links), shared page properties (`repoProps.js`, `ui/propsShare.js`; repo-wide / linked, Duplicate Property Unique / Break, Copy to pages), grouped sidebar page menu (**Other:** submenu), in-app tabs for the installed app (`tabsModel.js`, `ui/tabs.js`; `?tabs=1` forces them; window-controls-overlay padding untested). Later in 0.3.1 (ticket 035): custom repository icons (`customIcons.js`, `iconRegistry.js`, `ui/iconsPanel.js`) and `iconColor` everywhere, inline / block icons (`blocks/iconTok.js`, `ui/plugins/icons.js`), page groups and folder mass actions (`groups.js`, `massProps.js`, `ui/groupsUi.js`), property label / icon / duplicate warning, Page ID dialog with the alias edited in place. Open: `links.js` property tokens, `renameFollow.js`, `columnNames.js` and `ui/dbPageMenu.js` still read raw `page.props`; custom icon renames / deletes do not rewrite references; graph rules cannot use custom icons yet (`graph/style.js`, `graph/render.js`); the picker has no emoji tab.
- **0.3** (see CHANGELOG, tickets 023–033): two-way relations (computed back columns), database graph view
  (`graph/dbModel.js`, `ui/dbGraph.js`), formulas `#column` / `#row` with database names and primary keys
  (`dbNames.js`), linked JSON types with stable ids (`typeTree.js`, `typeLibrary.js`, `ui/typesPanel.js`), term
  domains and references, rename follow-ups (`renameFollow.js`), sidebar drag order (`page.order`), repository home
  page and names, storage layout 2 (repository folders, `files/` with sidecars; `layout.js`, `adapters/layoutIo.js`,
  `fileStore.js`) and the IndexedDB `dbidx` index. Storage and types were reviewed twice by Opus; repro scripts passed.
- Browser copy in **IndexedDB** (`adapters/indexeddb.js`, one-time verified migration from localStorage; roadmap item 2 done). Known cost: `list("rows",{dbId})` reads every row; add a dbId index if big workspaces feel slow. E2e scripts that seed `denotion:pages:*` in localStorage (`smoke.cjs`, `embeds2.cjs`, `fuzz-xss.cjs`) need updating for IndexedDB.
- **Change folder…** for local folder locations too.
- **0.2** (see CHANGELOG): relation / rollup / LOOKUP, Choice column (limits, pair rules, custom values, `@` refs),
  Structured column (`structured.js` data model, `ui/structuredEditor.js` text-like editor), select colours and icons
  (`optionStyle.js`), column icons (with colour) and descriptions (`ui/colDesc.js`), JSON editor (`ui/jsonCode.js`),
  Export dialog with presets (`exportOpts.js`, `ui/exportUi.js`), block aliases and `@@` / `x@@` / `!@@` / `x!@@` /
  `@#term` references (`links.js`, `ui/plugins/techRefs.js`), Term groups and levels (`terms.js`), sidebar without the
  repository row (actions in ⋯ › Repository), long-title wrap setting, theme mode Adapt, Import / Export regrouped,
  Reference dialog (Constant / Status / Term).
- Database columns **multi-select, relation, rollup** (`relations.js`, `relationIndex.js`, `ui/relationEditors.js`); two-way relations in ticket 023.
- Google Drive: Client ID set; **full access** space confined to the workspace folder; **folder browser** (pick any My Drive folder by id); **Change folder…** on Drive cards; Settings **Check for updates**.
- PIN-locked sign-in tokens, Content-Security-Policy meta; cross-tab lock, linked-image setting, anchored editors and
  the `-x^2` maths rule (see "Last batch" below).
- Ticket 016/020 follow-ups: background formula refresh after constant changes, search sees chip text, stable table
  column ids, sticky sheet group rows, error-location retry, duplicate cloud folder refused.
- Ticket 022: math (KaTeX vendored in `source/app/vendor/katex`), function graphs (`plot`), inline charts (`chart`).
- Ticket 021: flowchart block (`flow`) with fill, label nudging, grid routing, box links (`#page-<id>~<node>`).
- Fuzz suite (`work/test/fuzz-*.test.js`) and the fixes it found; no known-bug todos remain.
- Block settings live in the right-click / long-press block menu (`setBlockMenu`); handle only on the selected line.

## Plug-in points (add features without touching shared files)

- `registerBlockType(type, fn)` (`ui/blockTypes.js`), `registerChipKind(kind, {render, text?, pick?, action?})`
  (`ui/inlineChips.js`), slash entries pushed onto `CATALOG` (`blocks/catalog.js`), block settings via
  `setBlockMenu(b, ({target}) => items)` (`ui/blockExtras.js`). Plugins in `ui/plugins/*.js`, imported by `app.js`.
- A new block type must also be added to `BLOCK_TYPES` in `blocks/model.js`; a new token kind to `TOKEN_KINDS` +
  `checkToken` in `blocks/inline.js`; Markdown via a fenced block in `blocks/markdown.js`.
- After adding files under `source/app/`: `node work/tools/gen-sw-files.mjs`.

## Open / waiting on the owner

- **Ticket 040** (repository folder names) is open: the identifier name is the default, to be confirmed with the owner.
- **UX audit 0.4.1 areas not covered:** PIN lock and encryption flows, OneDrive, the update toast and Install, tabs, math / chart / flowchart / function-graph editors, formulas, relations, sub-items, filters, sheet editing, calendar / feed / chart / dashboard views, Pull / Push conflict warnings, keyboard-only use. Rerun these when agents are free.
- **Known limits:** Google Drive `removeDir` has no conditional delete (a file written at that moment goes with the folder; trash in drive/full spaces, permanent in appdata). The encrypt / decrypt job also rewrites files in a user's copy of a repository folder.
- **033 defaults taken:** databases got an identifier name; `#column` ignores view filters. Confirm with the owner.
- **020 cloud:** Google client ID is in; sign-in and sync work against real Drive (drive.file). Still to try with the real service: full access, folder browser, Change folder. Azure app ID still missing. Follow-ups listed in the ticket.
- The Notion import of the owner's game database was dropped at the owner's request (2026-11-30).
- **005 APK:** waiting until the owner tries the installed web app on Android.
- **021 flowchart:** no link-picker option for boxes yet (needs a token change in `blocks/inline.js`).

## Known limits / ideas

- Strict styles (dropping `'unsafe-inline'` from `style-src`) needs `h()` to set styles via CSSOM and flowBlock SVG
  styles moved.
- `content-visibility` on blocks was measured and rejected (see README_TECHNICAL); a windowed block list would be the
  next step for very long pages.
- Ideas list at the end of `CLAUDE.md`.

## Last batch (all merged)

- Cross-tab lock (`js/lockSync.js`), Settings → Privacy → Linked images (click to load).
- Math / graph / chart editors as a popover anchored to the chip (`ui/anchoredEditor.js`); bottom sheet on phones.
- Formula precedence: `^` tighter than unary minus, right-associative (`-2^2` = -4, `2^3^2` = 512).

## Next up (small, open)

- **Reset in one tab isn't broadcast:** a locked second tab then has no PIN record and could write its old data back.
  Add a `reset` signal to `lockSync` that makes other tabs reload. Do this first.
- Decide: should "Load image" last the session instead of one page view? Should Settings → Reset all keep the
  Linked images choice? (Currently: per page view; reset returns it to Load automatically.)
- The idle clock is shared across tabs (activity in any tab keeps all open); confirm with the owner.
- `ui/plugins/math.js` / `chart.js` could pass an explicit `anchor` to the editors (they fall back to the focused or
  last-pressed element, which works today).

## 2026-11-30 (late)
- Ticket 027 cleared except items 3, 7, 9-12 (see ticket). Terms abbr + display mode, image icons, `_temporary/` local-only folder shipped (207ac6c). Open tickets 023-026 not yet walked through.
