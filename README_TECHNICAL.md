# Denotation: technical manual

How Denotation is built, how to run and test it, and where things live. For using the app, see [README_INSTRUCTION.md](README_INSTRUCTION.md).

## 1. Principles

- Plain HTML, CSS and native ES modules (`<script type="module">`). No framework, no bundler, no build step.
- No third-party code except Lucide icons (a trimmed set, inlined in `source/app/js/icons/lucide-data.js`). Markdown, CSV, formulas, charts and the UI are all written in house.
- Everything runs in the browser. There is no backend.
- The app must be served over HTTP(S), because ES modules don't load from `file://`.

## 2. Running and testing

```bash
npm start                  # python3 -m http.server 8080 -d source/app  ->  http://localhost:8080
npm test                   # node --test work/test/*.test.js  (unit tests, built-in runner, no packages)
node work/test/e2e/smoke.cjs    # browser smoke test on port 8099 (needs Playwright + Chromium, dev-only)
node work/test/e2e/bigdata.cjs  # large-data check (5000-row windowed table/sheet, chunked boards), PORT env, default 8099
```

`npm` is only used as a script runner. There are no dependencies to install.

### Math

Inline `{{math:<latex>}}` (≤ 400 characters; the token is capped at `MATH_TOKEN_MAX` 1400 in `inline.js` because
escaping doubles backslashes) and block `{type:"math", text}` (≤ 4000). `js/math/latex.js` is pure (token escape,
`$…$` → chip, `$$` blocks). `js/math/katex.js` lazy-loads `vendor/katex/` (KaTeX 0.19.1, MIT, ESM build renamed
`katex.esm.js` so the precache picks it up; woff2 fonts only) and links its CSS on first use. Options: `trust:false`,
`strict:"ignore"`, `maxSize:20`, `maxExpand:200`; output is built by KaTeX DOM calls, never `innerHTML`. UI in
`ui/mathUi.js`, registered by `ui/plugins/math.js`. Tests: `work/test/math.test.js`, `work/test/e2e/math.cjs`.

### Content-Security-Policy and token lock

- A CSP `<meta>` in `source/app/index.html` (Pages can't send headers): `default-src 'self'; script-src 'self';
  style-src 'self' 'unsafe-inline'; style-src-elem 'self'; img-src 'self' data: blob: https:; font-src 'self';
  connect-src 'self'` + the Google / Microsoft API, token and OneDrive download hosts; `frame-src 'self'
  https://accounts.google.com` (silent Google renewal); `worker-src`, `manifest-src 'self'`; `object-src 'none';
  base-uri 'none'; form-action 'self'`. Scripts are same-origin files only (no inline script, no eval); `<style>`
  elements are blocked while style attributes are allowed (`h()` and SVG use them). `frame-ancestors` can't be set in a
  meta. Add new cloud hosts to `connect-src` (`work/test/csp.test.js` checks the adapters). The root `index.html` has a
  strict CSP allowing its `<style>` by hash (the test prints the expected hash). E2E:
  `node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/<test>.cjs` fails on any violation; smoke.cjs has it built in.
- Sign-in tokens (`tok:*` in IndexedDB `handles`) are encrypted while the PIN lock is on with a random AES-GCM key TK,
  wrapped by PBKDF2(PIN) in record `tokvault` (`adapters/tokenLock.js`; AAD binds each envelope to its name). The PIN
  opens TK at unlock and locking drops it; while locked, providers throw code `locked`, folder.js shows "Locked", and
  `retryLocked()` resumes after unlock. A redirect sign-in that returns while locked finishes after unlock
  (`finishDeferredRedirect`). PIN set encrypts, change re-wraps TK, remove decrypts. PIN records and `tokvault`
  accept 1,000–10,000,000 PBKDF2 iterations only.
- Startup token sweep: `vaultUi.init()` calls `sweepOrphanTokens()` (`adapters/locations.js`) after `store.init()`. It
  deletes `tok:google:*` / `tok:microsoft:*` tokens that no `loc:*` record, fresh (< 10 min) `oauth:*` sign-in record,
  `keep` entry or open tab references, plus `oauth:*` records older than 10 minutes. Key names and plain location
  records only (never decrypts), so it works while locked; any failed read, or no Web Locks, deletes nothing. Token
  claims: a tab takes a shared Web Lock `denotation-tok:<key>` before writing a token and releases it on remove (the
  browser drops it when the tab closes); claimed tokens are never swept. Tests: `token-sweep.test.js`.

- `js/lockSync.js` broadcasts `lock`, `pin-set`, `pin-changed`, `pin-removed`, `reset` and a throttled `active` ping over
  BroadcastChannel `denotation-lock` (fallback: `storage` event on `denotion:lock-signal`); `reaction()` is pure; boot
  and remote locks are never re-broadcast. `reset`: `resetBrowser()` (`ui/security.js`) sends it before wiping;
  receivers run `followReset()`: `persistence.dispose({ drop: true })` discards pending saves, unload flushes are
  blocked, `RESET_FLAG` makes the next start wipe again, then reload after 400 ms (locked tabs too).
  Tests: `lock-sync.test.js`, `e2e/lock-tabs.cjs`.
- Hidden pages: optional `page.hidden: true` (absent = shown; repositories refuse it, `workspace.setHidden`). Pure `js/sidebarTree.js` (`isMarkedHidden`, `hiddenIds`, `treePages`, `favouritePages`; cycle-safe). Markdown front matter carries `hidden: true`. Prefs `showHidden`, `printMode`, `favOpen`. Print Mode: `ui/printMode.js` sets `html[data-print]`; `css/print.css` holds the same rules under `@media print`. Popover items support `checked` (menuitemcheckbox), `keepOpen` and `hover`. Tests: `hidden-pages.test.js`, `e2e/hidden-pages.cjs`.
- `prefs.remoteImages` (`auto` | `click`): `imageUtil.deferImage` decides, `ui/remoteImage.js` draws the placeholder;
  used by the image block, inline image chips and embed images. Tests: `remote-images.test.js`, `e2e/remote-images.cjs`.

### Follow-ups (ticket 016, 020)

- Cloud folder identity: provider, folder name (case-insensitive), Drive space and account (`sameCloudFolder` in
  `adapters/locations.js`); `addLoc` and the redirect sign-in refuse a duplicate. In auto mode the 30 s poll retries a
  main in the "error" state with a quiet merge.
- Table blocks get `colIds` (stable column ids for data-source chips) and `colSeq` (never reused) on the first column
  insert, delete or shrink; before that ids are positional `c0…`. `tableColIds(block)` returns them.
- `formulaRefresh.js`: after a repository's constants change, `refreshFormulaCaches` recomputes its databases' formula
  caches at idle time in chunks of 200 rows, so the MCP server sees fresh values. A newer change cancels the run.
- `view.freeze` counts real columns; `freezeCount` maps it onto shown columns including collapsed-group stubs. Sheet
  header rows stack sticky (`stackHeadRows`).
- `content-visibility: auto` on `.blk-wrap` was measured (`work/test/e2e/blockperf.cjs`) and rejected: slower first
  paint, clipped block handle, wrong TOC jump distance.

### Editors for math, graphs and charts

They open as a popover anchored to the chip or block on desktop (`ui/anchoredEditor.js`, `css/anchored.css`) and as a
bottom sheet on phones (≤600px, or touch with a viewport ≤820px). Esc or a click outside saves, Cancel restores; the
editor closes when its anchor scrolls out of view or the page changes (`CLOSE_EVENT`).

### Inline charts

Chip `{{chart:<json>}}` (≤ 4000 characters, `CHART_TOKEN_MAX`) and block `chart` share one spec: `k` kind (spark, bar,
pie, progress), data source (`s` numbers / database column with view, read-as and aggregate / formula), `h` hue, `t`
caption, `m` progress maximum, `z` block size. `js/chart/chart.js` is pure (cleaning, numbers, downsampling to 200
points, pie "Other" past 12 slices, SVG geometry, text alternative, Markdown fenced `chart` block). `ui/chartUi.js` draws
and loads data; `watchChart` listens to `ws.onDataChange` (debounced 300 ms) and stops once the element leaves the page.
Formula sources use `runFormula` from `ui/inlineChips.js`. Registered by `ui/plugins/chart.js`.

### Function graphs

Formula precedence (high to low): primary and postfix `%`; `^` (right-assoc, exponent is a unary expression); unary
`-`/`+`; `* /`; `+ -`; `&`; comparisons (`parse()` in `formula.js`: `unary -> pow -> postfix`).


Block `{type:"plot", fns:[{expr, hue?}], xmin, xmax, ymin?, ymax?, points, grid}` and chip `{{plot:<json>}}` (short keys,
argument ≤ 1000 characters, `PLOT_TOKEN_MAX` in `inline.js`). `js/plot/plot.js` is pure: `cleanPlot`, `compileExpr`
(formula engine, `x` via the constant hook, then pi/e/tau and repository constants), `sampleFn` / `refineSamples`
(401 samples, 120 ms / 1800-evaluation budget, breaks at poles and jumps), `plotModel`, `niceTicks`,
`serializePlot` / `parsePlot` (Markdown fenced `plot` block), `plotToArg` / `plotFromArg`. UI in `ui/plotUi.js`,
registered by `ui/plugins/plot.js`. Chip kinds may supply `action(el, ctx, apply)` for clicks (`chipAction`).
Formula engine: SIN, COS, TAN, ASIN, ACOS, ATAN, ATAN2, SINH, COSH, TANH, CBRT, RADIANS, DEGREES (radians).

### Flowchart block

Stored as `{ type: "flow", layout, dir, rotate, turn, spacing, nodes: [{id, text, shape, hue?, bg?}], edges: [{from, to,
label?, style?, arrow?}] }`. `js/flow/layout.js` is pure (Node-tested): `cleanFlow` (repairs and limits data, idempotent),
`parseFlow` / `serializeFlow` (quick syntax), `layoutFlow` (layered with back-edge removal, dummy nodes and barycentre
ordering; ring; tree; row; grid), `shapeGeometry`, `measureNode`. `ui/flowBlock.js` renders inline SVG with
`createElementNS` and `textContent` only; settings go through `setBlockMenu`. Registered by `ui/plugins/flowchart.js`.
Markdown: a fenced `flow` block, first line `# layout: …, dir: …, rotate: …, turn: …, spacing: …`, then the quick syntax.
`hue` colours outline and text only; `bg` is the fill. After routing, `nudgeLabels` moves labels off boxes; in grid layout an edge that would cross a box is rerouted orthogonally along the cell gaps (`gridRoute`). Box anchors: `#page-<pageId>~<nodeId>` (`parseHash` returns `box`; `focusFlowBox` highlights it); stored as a Markdown link, counted as a page link by `PAGE_HREF` in `links.js`.
Tests: `work/test/flow-layout.test.js`, `work/test/e2e/flowchart.cjs`.

### Hardening (from the fuzz tests)

- `pageProps.safeUrl` cleans like a browser (tab / CR / LF and edge control characters removed) before the scheme
  check; only http(s), mailto and parseable same-origin relative links are kept.
- `terms.termsOf` / `categoriesOf` return cleaned lists cached per stored array: save new arrays, never edit
  `repo.terms` in place. `hueStyle` only writes a finite number.
- Ancestor walks (`isTrashed`, `isArchived`, `inTemplate`, `ancestors`, the permissions chain) have no depth cap and are
  guarded against parent loops; permissions fail closed.
- The local adapter skips and logs corrupt records. ZIP inflation stops at each entry's declared size. Key files must
  use 1,000–10,000,000 PBKDF2 iterations. CSV export prefixes `'` to text cells starting with `= + - @`, tab or CR.
- Inline parsing is linear: `{{img:…}}` scans fail early once a part can't be valid, and `findClose` skips `{{…}}`
  tokens and code spans and remembers that a delimiter has no closer. Embeds nest at most 5 deep and expand at most
  2000 times per export or outermost chip (`EMBED_MAX_DEPTH`, `EMBED_MAX_EXPANSIONS` in `links.js`).
- Formula `*`/`?` criteria use a non-backtracking matcher, `REPT` results are capped at 1e6 characters, and key access
  reads own keys only. `parseType` returns a parse error for very deeply nested type text. Graph rules and positions
  treat names like `__proto__` and `constructor` as data. Markdown export escapes plain lines that would import as
  another block type; the importer removes the escape.
- Block nesting is capped at `MAX_DEPTH` (100, `blocks/model.js`) by `normalizeBlocks` on load: deeper blocks move up
  to the deepest allowed level as siblings, keeping text and order. `blocksToMarkdown` also writes past the cap flat.
- Sync: equal `updatedAt` with different content (compared with `stableJson`, key-sorted) → merge keeps the copy whose
  stable JSON sorts last, so devices converge; Push / Pull overwrite such copies. Identical records are never rewritten.
- CSV import keeps `\r` inside quoted cells; outside quotes CRLF, CR or LF ends a row.

### Fuzz tests

`work/test/fuzz-*.test.js` are seeded, reproducible fuzz tests (part of `npm test`, a few seconds each). Shared helpers
are in `work/test/fixtures/fuzz.js` (in-house PRNG, payload lists, growth/timing helpers).

- Security: XSS payloads through inline tokens, links, props, markdown, CSV and vault paths; prototype pollution through
  prefs, permissions, sync manifests, typespec, JSON import, terms and graph rules; MCP path / symlink / permission
  checks; ZIP slip, bombs and corrupt entries; crypto envelope tampering; OAuth state / nonce / replay.
- Stability: round trips (markdown, CSV, inline tokens, wiki syntax, typespec, sizes), random workspace operation
  sequences (tree, Trash/Archive, link index vs a full rescan), sync convergence and tombstones, formula engine.
- Performance: growth checks (time ratio vs input ratio) with printed timings; superlinear cases fail.

A failure prints `[fuzz <name> seed=… case=… (FUZZ_SEED=…)]`; replay with `FUZZ_SEED=<n> node --test <file>`. Env:
`FUZZ_SEED` (base seed), `FUZZ_RUNS` (case multiplier), `FUZZ_HEAVY=1` (big perf sizes). Known bugs are pinned as
`{ todo: "BUG: …" }` tests so the suite stays green; remove the todo when fixed.

`node work/test/e2e/fuzz-xss.cjs` (PORT 8096–8099, default 8097) seeds a payload-filled workspace and renders every
page, row, Trash, Archive, the graph, quick find and term cards. It fails if a payload runs or the DOM gets `on*`
attributes, script/iframe elements, `javascript:`/`data:text` URLs or injected inline CSS. Known issues print as
`KNOWN` (`FUZZ_STRICT=1` fails on them).

### Deploy and PWA

- **Deploy:** `.github/workflows/pages.yml` publishes `source/app/` to GitHub Pages on every push to `main` (and on manual
  dispatch), after `node work/tools/gen-sw-files.mjs`. `source/app/.nojekyll` is present. One-time setup: Settings → Pages →
  Source: **GitHub Actions**.
- **Files:** `manifest.webmanifest` (relative `start_url` / `scope` / `id`), `icons/` (generated by
  `node work/tools/make-icons.mjs`), `sw.js`, `sw-files.js` (generated), `js/pwa.js` (registration, update signal, install
  prompt, `storage.persist()`).
- **Service worker:** classic script importing `sw-files.js` (`APP_FILES`, `APP_VERSION`). Cache `denotation-<version>`;
  install precaches the shell; waits for `SKIP_WAITING` from the page (the "Update available · Reload" toast, after
  flushing saves); activate deletes older `denotation-*` caches. Same-origin GETs are stale-while-revalidate,
  navigations map to `index.html`, cross-origin and non-GET requests are never cached.
- **Versioning:** `APP_VERSION` hashes the listed files. **Run `node work/tools/gen-sw-files.mjs` whenever a file under
  `source/app/` is added, removed or renamed** (`work/test/pwa.test.js` fails otherwise). CI regenerates it on deploy.
  Dev opt-out: `localStorage["denotion:sw"] = "off"`.
- **Name:** the app shows "Denotation"; storage keys keep the old `denotion:` prefix, and import accepts both names.

## 3. Layout

```
source/app/
  index.html            shell: #login, #app (#sidebar + #main), loads js/app.js
  css/style.css         all styles; colour tokens on :root, dark theme via prefers-color-scheme / [data-theme]
  js/
    app.js              entry: boot, hash routing (#page-<id>), global shortcuts
    config.js           storage adapter choice
    store.js            picks and loads a storage adapter
    adapters/           indexeddb (default browser copy), local (localStorage fallback), memory, folder (File System Access, wraps local), artifact-db, firebase (stub)
    zip.js              in-house ZIP read/write (deflate via CompressionStream)
    vault.js            workspace <-> file map: Denotation JSON and vanilla Markdown          (pure)
    workspace.js        all data operations (pages, rows, trash, duplicate, tickets, CSV, export/import)
    schema.js           column types and validation          (pure)
    typespec.js         type text for Custom (JSON) columns: parse/format/validate/clamp/summary/paths (pure)
    typeTree.js         Custom (JSON) type trees with stable ids; values <-> names <-> ids (pure)
    typeLibrary.js      per-repository type library (repo.types), linked columns, conversion, usage (pure)
    dbNames.js          database name / label, primary keys, findDbByRef (pure; Node imports it)
    (perf) adapters/indexeddb.js reads a database's rows with one range read when it owns ≥ 1/4 of all rows (SCAN_SHARE); dbView settle(onlyRows) recomputes only edited rows when relations.rowLocalColumns says every computed column reads its own row; formulaRefresh.refreshRelated takes `known` databases to skip re-listing. Benchmark: work/tools/bench-large-db.mjs.
    keyCheck.js         key columns (col.key, text/number): blank / duplicate detection (pure; marked by ui/dbCols.js keyState)
    sidebarSort.js      sidebar multi-sort (prefs.sidebarSort) and File Name / File ID row labels (pure)
    renameFollow.js     rename follow-ups: formulas, callout rules, graph rules, view-block filters (pure)
    layout.js           storage layout 2: folder names, record paths, owner of a record or file (pure)
    fileMeta.js         file references, sidecars, names, size limits (pure)
    fileStore.js        this browser's copy of the original files (IndexedDB denotation-files)
    columns.js          column groups, column display, columns-as-JSON (pure)
    dbviews.js          filters, sorts, groups, chart/layout helpers (pure)
    formula.js          Excel-like formula engine             (pure)
    pivot.js            pivot tables                           (pure)
    permissions.js      AI access rules: yes/no/ignore per action, nearest ancestor wins (pure; also imported by Node)
    preview.js          record preview: key matching, preset/config resolution (pure)
    csv.js              CSV parse/serialise                    (pure)
    prefs.js            appearance preferences and tokens      (pure)
    ids.js              id generation
    pageProps.js        page properties: clean, convert, text, row <-> props, front matter (pure)
    repoProps.js        shared page-property definitions (repo.pageProps), effectiveProps, duplicate / copy (pure)
    groups.js           page groups (repo.groups, page.groups): members, folders (pure); massProps.js mass set (pure)
    customIcons.js      repository icons: SVG sanitiser, caps (pure); iconRegistry.js name lookup; iconColor.js colours (pure)
    tabsModel.js        in-app tab list for the installed app (pure); UI in ui/tabs.js + css/tabs.css. Shown when display-mode is
                        standalone / window-controls-overlay / minimal-ui; `?tabs=1` / `?tabs=0` or localStorage `denotion:tabs` force it. prefs.tabs
    autoCallouts.js     automatic-callout rules: clean, match, nearest set (pure)
    blocks/             block model, markdown, inline formatting, block catalogue, callout presets (pure)
    icons/              ico(name) helper + Lucide data
    ui/                 rendering: sidebar, pages, block editor, database views, dialogs, settings
source/mcp/            in-house MCP server for AI assistants (Node built-ins only, not served by the app)
work/                  development only; the app and the MCP server work without it
  test/                unit tests (node:test), e2e/ browser tests, fixtures/
  tools/               gen-sw-files.mjs, make-icons.mjs
  ticket/              open questions and plans
  design/              design spec and live style guide
```

"Pure" modules have no DOM access and are the first place to add unit tests.

## 4. Routing

Hash based: `#page-<id>` opens a page. No server rewrites are needed, so it works on any static host, including a GitHub Pages sub-path. Every asset path is relative.

## 5. Storage

All storage goes through `js/store.js`. Each adapter has the same small interface:

```js
{ name, label, auth,
  list(collection, filter?) -> Promise<object[]>,
  get(collection, id)       -> Promise<object|null>,
  set(collection, id, data) -> Promise<void>,
  remove(collection, id)    -> Promise<void>,
  setMany?(collection, records) -> Promise<void> }  // optional; each record by `id`; same result as awaiting `set` for each
```

- `config.adapter: "auto"` uses `artifact-db` inside a Claude artifact, else `local`, else `memory` (with a note in the sidebar footer).
- `local` keys look like `denotion:<collection>:<id>`.
- `local` caches records in memory by storage key (`{ raw, text, dbId }`); every read compares the stored string, so
  changes from any source are seen. Readers always get a fresh `JSON.parse` copy. Decrypted plaintext is cached only while
  unlocked and dropped on any keyring key change (lock / unlock / adopt) or `dropCache()`. Per-collection key lists and a
  `dbId → keys` row index follow the adapter's own writes and are rebuilt on `storage` events or key-count drift. Writes
  to one key land in call order, even with encryption. `store.js` `setManyIn` falls back to a loop of `set`;
  `workspace.js` uses it via `createRows` / `saveRows` (one change notification per batch; `createdAt` strictly increasing).
- Collections: `pages` and `rows`. Every record carries `updatedAt` or `createdAt`.
- Keep each record under ~250 KB. Images are embedded as data URLs and shrunk to about 150 KB.
- **Browser copy.** `store.js` 'auto' uses `adapters/indexeddb.js` (database `denotation-data`, store `records`, key `<collection>:<id>`, value = the same string local.js stores: plain JSON or an encrypted envelope; store `meta` holds the migration marker). It falls back to `adapters/local.js` (localStorage, ~5 MB) when IndexedDB is missing or fails before migration; after migration (`localStorage["denotion:idb-migrated"]`) an IndexedDB failure runs on memory with a note, never on the empty localStorage. Both adapters expose `browserCache: true` (the folder/cloud adapter wraps them) and `records` (`list/get/set(key, next, prev)`, used by `migrateBrowserCopy` for browser-copy encryption). One-time migration (`migrateFromLocalStorage`, under `navigator.locks`): one transaction checks the marker, clears, copies, reads back and compares, then writes the marker; only then are localStorage record keys removed, each only if unchanged. Later leftovers: missing ones copied in, identical ones removed, different ones kept in both (IndexedDB wins). Writes are announced on BroadcastChannel `denotation-records`; reads compare stored strings. `setMany` is one transaction; quota errors carry `code: "quota"`. Reset deletes the IndexedDB databases `denotation` (handles, tokens) and `denotation-data`. Known cost: `list("rows", {dbId})` reads every row (no dbId index yet).
- Preferences live in `localStorage["denotion:prefs"]`. Besides appearance they hold `favOpen`, `tplOpen` (the sidebar's Favourites and Templates folds, one setting for every repository), `settingsTab` (one of `SETTINGS_TABS`: appearance, privacy, storage, ai, about) and `toolbarLabels` (database toolbar names).
- **Browser copy index.** `adapters/indexeddb.js` is version 2 of `denotation-data`: the `dbidx` store maps a database id to its row keys, written in the same transaction as every row, so listing a database's rows reads only its own records (about 22 times faster than scanning every row key, measured by `e2e/idb-bench.cjs`). `ensureDbIdIndex` fills it once for an upgraded database (marker `dbidx-v1` in `meta`) and again when the marker is missing; any failure leaves no marker and reads fall back to the full scan, so the index heals itself.
- **Files** (`fileMeta.js`, `fileStore.js`): a file is its original bytes plus a sidecar `{ id, name, type, size, sha256, ext, createdAt, updatedAt, width?, height?, alt?, caption? }` (unknown fields kept). Records refer to it as `"file:<id>"` (`block.file`, `iconFile.file`); the record keeps a small data-URL preview (`src`) so pages render before the original loads. This browser keeps files in their own IndexedDB `denotation-files` (stores `meta` and `blobs`; an in-memory twin for tests); a sidecar without bytes is "remote only" and `load` fetches it from the main location. Browser-copy encryption seals the bytes and encrypts the sidecars. Reset clears the database. The Markdown export writes originals to `attachments/<name>` (`export-attachments.test.js`).
- **Storage layout 2** (`layout.js`, `adapters/layoutIo.js`; manifest `layout: 2`, read by `manifestLayout`, a higher number is refused):

```
<location>/denotation.json  keys.json  permissions.json
<location>/<Repository title>/repo.json  pages/<id>.json  rows/<id>.json  tombstones/<id>.json  files/<id>.<ext>  files/<id>.<ext>.json
<location>/_workspace/pages|rows|tombstones|files     pages outside any repository
<location>/_temporary/                                local only, never read or written
```

  Where a record lives is derived, never trusted: a record is found by its id wherever it is; its place follows its parent chain (a row follows its database; a file follows its references, `ownerOf`), and a copy in the wrong place is moved at the next sync (written, read back, then the other copies removed). A repository folder is claimed by its `repo.json`, written first. Folder names come from `sanitizeFolderName(title)` (safe on Windows, macOS, Linux and the cloud; reserved names get a suffix), made unique case-insensitively, and a rename of only the case moves nothing twice; encrypted locations (`ctx.opaque`) name folders by repository id. A file that cannot be read or parsed is never removed or overwritten (reported in `skipped`). A copy is removed only if its raw text still matches what was read at scan time. A folder without `repo.json` is left alone: its pages and rows are not read, a copy there is removed only if identical to the winner, and its tombstones and `files/` are read. The app records the folders it manages in the manifest: `folders: { <repoId>: name | [names] | [] }` (`layoutIo` `recordedFolders` / `liveClaims` / `nextFolderRecord`). It is written before a `repo.json` goes into a new folder, an unfinished move keeps the old name listed until its `repo.json` is gone, `[]` means deleted, and writing it does not bump the stamp. A folder whose `repo.json` claims a recorded repository under an unrecorded name (the user's copy, e.g. "Notes backup") is the user's (`userCopies`): only its tombstones and `files/` are read, and nothing in it is written, moved or removed (except by the encrypt / decrypt job). A location without `folders` (written by the first 0.3 build) records every claim on its first write, duplicates included; a recorded folder that no longer exists (renamed by hand) means its claims are adopted; a claim newer than every recorded one (an older writer's rename) is live. The MCP server applies the same rule and records folders it creates. Each repository folder holds a marker, `.denotation-folder` (`{ app, folder }`, the folder's own name; plain JSON, opaque name on encrypted locations), written before its `repo.json` and removed after it. A folder whose marker names itself is live; one whose marker names another folder that claims the same repository is the user's copy, whatever the record or timestamps say. With no marker (an earlier build) or a marker naming a folder that is gone (renamed by hand), the `folders` record decides, and only unmarked folders are adopted by a newer `repo.json`. Every manifest write by the app or the MCP server merges back the folder names it recorded, so a concurrent write can't drop them. OneDrive merges `folders` from both sides on a manifest conflict, and its `removeDir` deletes only an empty folder: list, read metadata (eTag / cTag / lastModifiedDateTime / childCount), list again, read again (must be unchanged), DELETE with `If-Match`; on any change or a 412 the folder stays. Whether the folder eTag follows its children is undocumented (ticket 020). On `versionchange` (another tab upgrades IndexedDB) `registerFlushHook` hooks save pending edits before the tab reloads. **Migration:** a flat (layout 1) location, with `pages/`, `rows/` and `tombstones/` at the root, is converted on the first sync: every record is written in its new place and verified before the flat copy is deleted. `layoutIo` runs on a `ctx` (list, readText, writeText, remove, readBytes, writeBytes, decode / encode), so the folder adapter, Google Drive, OneDrive and the test fakes (`fixtures/fake-fs.js`) share it. Tests: `layout.test.js`, `layout2.test.js`, `layout2-drive.test.js`, `e2e/files.cjs`.
- **Cloud files:** Google Drive stores files up to `MAX_SYNC_FILE_BYTES` (25 MB) with a resumable upload; bigger files stay in this browser with a warning (`onCloudWarning`). OneDrive does not sync files yet. The 4 MB limit below applies to records.
- **Lock:** `js/lock.js` (pure; PBKDF2-SHA256, 600k iterations, 16-byte salt, constant-time compare) stores
  `denotion:pin` `{ v, length, salt, iterations, hash }`, `denotion:lock-idle` (minutes) in localStorage. `app.js main()` first finishes a pending reset
  (`sessionStorage["denotation:reset-pending"]`), then, with a PIN, awaits the lock screen (`ui/lock.js`) before
  `createStore`. Locking flushes persistence and the store, empties `#sidebar` / `#main`, sets `body.is-locked` and
  `#app[inert]`; `route()` / `drawSidebar()` do nothing while locked. `onUnlock(fn)` hands listeners the verified PIN
  (for the encryption key); it is never stored. Reset (`ui/security.js`) removes `denotion*` / `denotation*` localStorage
  keys, sessionStorage and IndexedDB `denotation`, then reloads. After a wrong PIN every prompt blocks for a fixed 3 s (`WRONG_WAIT_MS`, in memory);
  `denotion:pin-attempts` is legacy and only removed.
- **Encryption:** `js/crypto.js`: a random AES-256-GCM data key, wrapped by a PIN key (PBKDF2-SHA256 600k, 16-byte salt)
  and by a recovery key (160 bits, base32, HKDF); optional kept recovery key encrypted with the data key. Key file
  `keys.json` in each encrypted location; this device's copy in `denotion:keys`, settings in `denotion:encryption`.
  Records become `{ "denotation-enc":1, kid, iv, ct }` (fresh IV, AAD `<collection>/<id>`). `denotation.json` gains
  `encrypted`, `keyId` and, during a job, `encryption: { state, startedAt }`; `permissions.json` stays plain. On/off is a
  resumable, read-back-verified job per location (`adapters/folder.js`); locations without the key are `locked`.
  `adapters/local.js` optionally encrypts the browser copy (`migrateBrowserCopy`). The data key lives in memory only while
  unlocked. `js/zipcrypto.js`: WinZip AES-256 (AE-2) for password ZIPs. The MCP server refuses encrypted folders.
- Export/Import (sidebar ⋯ menu) goes through `vault.js`: a JSON file, a ZIP or a folder, in **Denotation JSON**
  (`denotation.json` manifest + `pages/<id>.json` + `rows/<id>.json`, full fidelity) or **Markdown** (sibling-folder
  layout, `.csv` databases, `attachments/`, relative links; lossy). Import detects the format by the manifest.
- **Storage locations** (`adapters/locations.js`, `adapters/folder.js`, Chromium only): the `local` adapter stays the
  working cache; a location is a provider with `permission / readText / writeText / remove / list` (the folder
  provider uses File System Access; Google Drive / OneDrive will plug in as providers). Per-device config:
  `localStorage["denotion:storage-locations"]` = `[{ id, type, name, role: "main"|"backup", addedAt, lastSyncAt }]`;
  handles in IndexedDB (db `denotation`, store `handles`, key `loc:<id>`); the old single folder handle migrates to a main.
  - **Main** (zero or one): two-way. Change detection: every writer stamps `denotation.json` with `{ …, updatedAt, rev, writer }` after changing records (`bumpManifest` in `sync.js` keeps unknown fields such as `encrypted` / `keyId` and normalises the known ones; `rev` +1, `writer` a per-device id in `localStorage["denotion:device-id"]`, or `mcp-<hex>` for the MCP server); the device keeps the stamp it last synced with as `seen` on the location. **Auto** (`denotion:folder-sync` = `{ mode, pushMinutes }`, migrated from the old mode string): a full merge on connect (add / make main / permission grant / boot / switch to Auto); a check that reads only the manifest on focus / visibility and every 30 s while visible, which pulls (full merge) only when the stamp differs. One shared 30 s cooldown (`SYNC_COOLDOWN_MS`) spaces checks and covers pulls and manual Pull / Push: a focus inside the window queues one trailing check; manual calls are refused with `code: "cooldown"` and the UI shows the seconds left. Local edits are queued and pushed every `pushMinutes` (5 / 10 / 15 / 30 / 60, default and minimum 5): stamp unchanged → write just those records and bump the stamp; changed → full merge. Pending edits are pushed at once (`flush()`) on `pagehide` / `beforeunload` / hidden, on disconnect / remove / make main / switch to Manual, and before Pull / Push, without moving the interval. **Manual**: no automatic
    writes; Pull / Push mirror one side onto the other after a conflict warning; a read-only check (once per window)
    powers the footer counts. Connect, make main and permission grants run at once and start the cooldown.
  - **Backups**: copy-only. The app writes changed records, tombstones, `denotation.json` and `permissions.json` after each push / sync of the main (or on the push interval with no main), and when the page is hidden; never reads them during sync. Restore = JSON restore with fresh
    `updatedAt`.
  - **Cloud providers:** `adapters/oauth.js` handles OAuth with no third-party script. Microsoft: code + PKCE with
    rotating refresh tokens (24 h cap). Google: token response (a Web client needs a secret to redeem codes), renewed by a
    hidden `prompt=none` iframe or a one-click popup. Random `state` + pending `oauth:<state>` record (10 min), nonce/aud/iss
    checks on the Microsoft id_token, popup hand-off over a same-origin BroadcastChannel or a full-page redirect;
    `handleRedirect()` runs first in `main()`. `authedFetch` retries network errors, 408/429/5xx and Drive rate limits
    (Retry-After, ≤ 4) and renews once on 401 (else `NotAllowedError` → "needs permission"). `adapters/gdrive.js`: Drive v3,
    name→id resolution, duplicates (newest wins, older deleted), search-lag merging, deletes to Drive trash. Spaces: `drive` (scope `drive.file`), `appdata` (`drive.appdata`, hidden app folder, hard delete) and `full` (`drive`, My Drive, also sees files the app didn't create; a restricted scope, fine for listed test users, leaving Testing needs Google verification). Confinement (every space): by-id calls (download, upload, trash, delete, metadata) only use ids found inside the workspace tree (the root, found by name at the top of My Drive / appDataFolder; results of `'<known id>' in parents` searches whose `parents` include a queried id; files the provider created); any other id throws before a request. Drive-native files (Docs, shortcuts) are skipped. `full` and `drive` on the same folder and account count as the same location (`sameCloudFolder`). **Picked folders (full access):** a `full` handle may carry `folderId` (`/^[A-Za-z0-9_-]{10,200}$/`) and a display `path` (≤ 300 chars, `/` inside a name shown as `∕`, so no `/` means top level); `folder` is then only a display name. With `folderId`, `root()` makes one metadata GET on that id (the only by-id call before it is in `known`), requires a non-trashed folder, and never searches by name or creates the workspace folder. `gdriveFolderBrowser(tokenKey, deps)` (`list`, `meta`, `create`) backs the picker: folder metadata and folder creation only, no quiet token renewal, never file contents. Sign-in for a pick: `signInGdrivePick` (popup) or the `pick-gdrive` redirect purpose, which leaves `takePendingGdrivePick()` for `vaultUi.init()` to open the browser after `store.init()`. `sameCloudFolder`: two picked handles match only on the same `folderId` and account; a picked handle matches a name-based one only when its path is top level and the names match (case-insensitive); appdata never matches My Drive. **Change folder:** `adapter.changeLocation(id, handle)` (after `checkLocationChange`: duplicate throws, same folder is `{ unchanged: true }`) waits for in-flight work, stores the new descriptor via `registry.replaceHandle` (old token deleted if the tokenKey changed), replaces the provider and resets the location's sync state (`seen`, `lastSyncAt`, `known`, `manifestOk`, `permsAt`, `mode`, `keyFile`, `chains`, `error`; for the main also `pending`, `planUnpushed`, `incoming`), keeping id, role, mode and interval. Queued edits are not flushed to the old folder. The first sync is the normal add path (`connect()` for a main, `runBackup` for a backup); `autoPush` merges while `lastSyncAt` is 0. drive.file/appdata convert to `full` via `signInGdrivePick({ locId })` (`pick-gdrive` redirect carries `locId`). **Updates:** `pwa.js` `checkForUpdate()` returns `updated | latest | offline | failed | unavailable` and reuses the toast's apply path; the worker is registered with `updateViaCache: 'none'`.
    `adapters/onedrive.js`: Graph `approot:/<folder>/<path>:`, If-Match on `denotation.json` / `keys.json` (a manifest
    conflict rewrites ours with `rev` past both). A location's handle is a descriptor `{ cloud, v, tokenKey, folder,
    space?, account }` at `loc:<id>`; its token is at `tok:<provider>:<hex>` in the same `handles` store and is deleted
    with the location. Files over 4 MB are refused with a warning (`onCloudWarning`). Config:
    `config.oauth.{google,microsoft}.clientId`, optional `redirectUri`. Tests: fakes in `work/test/fixtures/cloud-fakes.js`,
    browser test `work/test/e2e/cloud.cjs`.
- **`sync.js`** (pure): `planSync({ local, remote, localTombstones, remoteTombstones, direction: "merge"|"push"|"pull" })`
  returns `{ toLocal, toRemote, deleteLocal, deleteRemote, writeTombstones, removeTombstones, conflicts: { newerRemote,
  olderRemote } }`; `applyPlan(plan, io)` applies it. Merge is per-record last-write-wins on `updatedAt` (fallback
  `createdAt`); a tombstone wins when `deletedAt >= stamp`, a later edit resurrects. Tombstones live in
  `tombstones/<id>.json` (`{ id, collection, deletedAt }`) and are pruned after 90 days; legacy `rows/.deleted.json`
  is read only. `saveRow` stamps `updatedAt`.
  Sync, backups and the MCP server only open `denotation.json`, `keys.json`, `permissions.json`, the repository folders (those with a `repo.json`), `_workspace/` and, in layout 1, the flat `pages/`, `rows/` and `tombstones/` folders; every other entry is ignored. `_temporary/` is reserved as the local-only folder (backups, scratch): never read, written or deleted (`folder.test.js` "_temporary" test).

## 6. AI access (MCP)

`source/mcp/denotation-mcp.mjs` speaks MCP (JSON-RPC 2.0 over stdio) and works directly on a connected folder (or an
extracted Denotation JSON export with `--read-only`). Tools: `list_pages`, `read_page`, `search`, `create_page`,
`update_page`, `delete_page`, `add_row`, `update_row`, `delete_row`. Read tools also include `get_reference` (repository constants, statuses, Terms, categories; gated on read of the repository), `get_links` (links, backlinks, headings, aliases), `evaluate_formula` (sandboxed engine, readable rows only) and `export` (workspace / subtree / ids → markdown / json / csv via `vault.js`; inline with a fingerprinted cursor, or to an `outDir` outside the workspace that is new, empty or carries `.denotation-export`; `--export-root` confines it). `read_page` options `raw`, `details`, `valuesAs`. Modules `tools.mjs`, `render.mjs`, `export.mjs`, `util.mjs`. Exports redact relation ids, computed cells and preview snapshots that come from unreadable records. A constants provider is installed per call. Tests: `mcp-read-export.test.js`. Every call re-reads `permissions.json` (written by
the app from **AI access** settings; the server never writes it) and checks it with `source/app/js/permissions.js`. The
server writes only `pages/`, `rows/` and delete markers, via temp file + rename, never follows symlinks, and hides
unreadable titles. The app keeps a browser copy of the permissions in `localStorage["denotion:ai-permissions"]`.
`list_pages` and `search` take `includeArchived` (default false); results carry `archived: true` / `template: true`,
and search also matches page property values. Details: `source/mcp/README.md`.

Layout 2 in the server (`folder-store.mjs`): `scan()` reads layout 2 (repository folders with a real `repo.json`, `_workspace/`) and flat layout 1 (`layout()` reads the manifest; a newer layout throws). A write goes into the record's repository folder (parent chain; a new repository gets a sanitised, unique folder and its `repo.json` first); a flat folder is written flat until the app migrates it. `list_files` (read) lists files from their sidecars (id, name, type, size, checksum, size in pixels, alt, caption, repository); bytes are never returned. `file:<id>` references survive a Markdown round trip. The server never follows links and writes only `<pages|rows|tombstones>/<id>.json` inside a repository or `_workspace` folder, `repo.json` for a new repository (recorded first in the manifest's `folders`, then its `.denotation-folder` marker) and the manifest stamp. Repository folders not recorded for their id (the user's copies) are not read. Reads add backlinks (computed with `backlinkMap`, never stored; withheld when a source row is unreadable), render `cref` / `pref` chips, show Custom (JSON) values by names (`jsonView`) and accept names in `add_row` / `update_row` (stored as ids), give databases a name for `#column.<db>.<col>` and `#row.<db>.<row>` in `evaluate_formula` (a formula that reads an unreadable database or one with unreadable rows is withheld), and `applyFormulas` gets `{ db, databases }` for the rows it writes.

## 7. Data model

- **Page types:** `repo` (top-level group), `doc` (blocks), `database` (columns + rows + views; `sourceId` makes it a linked view of another database), `sync` (synced block source).
- **Rows** belong to a database, hold `values[colId]`, and have their own `blocks`, so each row is also a page. Formula columns cache their result in `values[colId]`; `applyFormulas` recomputes them.
- **PDF / image writer** `js/pdf/`: `layout.js` (pure; blocks, tables and titles → page ops measured with standard-font AFM widths), `writer.js` (pure PDF 1.4: standard 14 fonts in WinAnsi, xref, link annotations for http/https/mailto only, DCT JPEG and predictor-PNG images, optional FlateDecode via CompressionStream), `raster.js` (the same ops on a canvas, text scaled to the AFM widths), `export.js` (`pdfForPage`, `pdfForDatabase`, `imagesForPage`, `imagesForDatabase`; inline chips resolve like the Markdown export). Characters outside WinAnsi become "?" (embedding Noto needs WOFF2 decoding). Tests: `pdf.test.js`.
- **Print setup:** `repo.printSetup = { paper, orientation, paperColor, margin }` on the repository page (cleaned by `exportOpts.cleanPrintSetup`; absent = defaults; syncs with the page). `repoForItems` picks the first item's repository (else the sidebar's). The Export window saves it on close when linked and changed; preset `unlink` flag (`presetUnlinks`, `applyPreset`). `printMode.setPrintSetup` adds the `@page` / paper colour sheet via adoptedStyleSheets. Tests: `print-setup.test.js`, `e2e/print-setup.cjs`.
- **Export window:** pure `js/exportSets.js` (`cleanItems`, `cleanOutput`, `uniqueFileNames`, `viewOf`, `selectView` via `dbviews.visibleRows` / `columns.orderColumns`), `ui/exportMulti.js` (items editor, `buildFiles`, `deliver`, `assertNotStorage`). Presets in `localStorage["denotion:export"]` gain optional `items: [{ pageId, viewId|null, name?, format? }]`, `output: { kind }`, `custom: { pages, dbs[] }` and `png: { scale, jpeg, quality }` (format ids `pdf`, `md`, `csv`, `png`; pure `planFiles`, `itemFileName`, `formatsFor`, `isMixed`); the folder handle lives in IndexedDB `handles` under `export:<presetId>`. Tests: `export-sets.test.js`, `e2e/export-multi.cjs`.
- **Column name and label:** column `{ id, name, label?, type, config, … }`: `name` matches `/^[A-Za-z_][A-Za-z0-9_]*$/` (≤ 64, unique per database ignoring case; `validateColumn`, `columnNames.columnNameProblem`), `label` ≤ 80; display through `colLabel(col)`. Pure `js/columnNames.js` (Node imports it). Migration: `workspace.listPages()` runs `columnNamesPending`; when it finds invalid or clashing names, `migrateColumnNames` converts them (valid names kept, so it is idempotent on every read) together with formula / rollup / `PROP` refs, LOOKUP strings in other databases, row-template properties and rule properties, and saves the changed pages through the normal save path (referring pages first, renamed databases last). Deterministic across devices. The MCP server reads through `withColumnNames` and writes existing pages from the stored record. Text that may hold an old name (LOOKUP strings, inline `value()`, rules, template properties) also finds the converted name. `updateColumns` runs `followColumnRenames` on a name change. Tests: `column-names.test.js`, `e2e/colnames.cjs`.
- **Number columns:** `col.config = { min?, max?, rangeMode?: "block", format?: { decimals, prefix, suffix, thousands }, visual?: { color?, icon?, ring?, bar?, scale?, base?, vmin?, vmax? } }`; `vmin` / `vmax` = `{ kind: "fixed", value } | { kind: "colMin" } | { kind: "colMax" } | { kind: "range" }`. Pure logic in `js/numberFormat.js` (`cleanNumberConfig` idempotent; log rule `t = log_base(1 + (base−1)·x)` on the clamped linear position, so zero / negative ends work), rendering `ui/numberVisual.js`, settings `ui/numberSettings.js`. `normalize` enforces the range only in block mode; `reconcile` never drops out-of-range numbers. Exports stay raw. Tests: `number-format.test.js`, `e2e/number.cjs`.
- **Option edits:** options are stored as text. `choice.diffOptions` (same-position change = rename; other changes become "Was X renamed to Y?" questions), `remapOptionValue`, `remapOptionConfig` (styles, pairs), `dbviews.remapFilterValues`, `pageProps.remapPropOptions`, `structured.remapStructuredChoices`. The column editor attaches the confirmed edit with `setColumnEdit(col, edit)`; `workspace.updateColumns` applies it (`columnEditFor`) before `reconcile`, and `followOptionEdits` updates linked-view filters and row templates. Without an attached edit (Edit columns as JSON) only same-position renames apply. Tests: `option-rename.test.js`.
- **Rollup formulas:** rollup `config.fn` and `config.expr` are each optional (at least one). `applyRollups` computes fn (the "show" list when only expr is set), then `formula.evalRollupExpr` with `#self` = that value; the `#self` token parses only with `check(src, { allowSelf: true })`. Errors are formula error codes cached in `row.values`. MCP passes `allRows` and withholds a formula rollup when a relation of the row hides an unreadable row. `check(src, { allowSelf, allowRow })`: formula columns parse with `allowRow` (`selfcol` node, `ctx.selfRow(name)`: a column by `findColumn`, then `id`, then `title` from `opts.title` = `relations.rowTitle`); rollups with `allowSelf` (`#self.X` refused). `FORMATNUMBER` validates (`numberFormatArgs`) and returns its number; display goes through `displayFormatOf` / `formulaShown` (outermost call, constant arguments) and `schema.rollupShown`; `rollupKind` is `number` for a FORMATNUMBER-topped expr. Cached values and exports stay raw. Tests: `rollup-formula.test.js`.
- **Choice / relation / rollup columns:** Choice = type id `multiSelect` (page properties: `multi`): `config.options: string[]`, value `string[]` in option order. `relation`: `config.target` (a source database id, self allowed), `config.limit: 1 | null`, value `string[]` of row ids (≤ `RELATION_MAX` 1000), dangling ids ignored everywhere; one-way (ticket 023). `rollup`: `config.relation` (relation column), `config.target` (column of the related database), `config.fn` (one of `ROLLUP_FNS`); computed and cached in `values` like formulas (`isComputed`), `#REF!` when the relation/target column is gone. Titles: `relations.rowTitle` (primary key, else first text column, else Untitled), cached in `relationIndex.js` (filled by `loadRelated`, kept current by workspace writes; read synchronously by dbviews, `summarize`, csv and formulas, where `[Relation]` is a list of titles). Recompute: pure `applyRollups(columns, rows, related)` runs before `applyFormulas`; `dbView` loads related databases on open, `refreshRelated` recomputes dependent databases in the background after row changes, `refreshFormulaCaches` includes rollups. Freshness is one level (a rollup of a rollup reads the cached value). MCP reads relations as `[{id, title}]` (readable rows only) and withholds rollups/formulas whose relations reach unreadable rows; writes accept ids or titles.
- **Record preview block** (`type: "preview"`): `{ dbId, keys, presetId, config, snapshot }`. Database pages may carry
  `primaryKey: <colId>` (default first column) and `previewPresets: [{ id, name, layout, columns }]`. Resolution:
  preset → snapshot (preset deleted) → own config → default.
- **Inline tokens** live in a block's `text`: `{{value:<dbId>|<key>|<colId>}}` and `{{date:YYYY-MM-DD}}` (args escape
  `\`, `|`, `}` with a backslash; invalid tokens stay literal). `blocks/inline.js` parses them to
  `{t:"inline", kind, args}`; `preview.js` `resolveValue(db, rows, key, colId)` does the primary-key lookup;
  `ui/inlineChips.js` renders chips and the picker. Markdown export takes `ctx.inline(node)` (fallback: ISO date / key).
  Catalogue entries with `inline` insert tokens instead of blocks.
- **More token kinds:** `{{const:id}}`, `{{page:id}}`, `{{status:id}}`, `{{check:0|1}}` and `{{= expr}}` (one argument up to
  `}}`; escape `\` and `}`). `replaceNthToken` rewrites one token (checkbox/status clicks). `stripInline(s, resolve?)`.
- **Links and embeds (core, `js/links.js`, pure):** stored by id as tokens `{{link:<pageId>}}`,
  `{{xlink:<pageId>}}` (hidden in the graph), `{{embed:<pageId>|h|<headingId>}}`, `{{embed:<pageId>|b|<id>,…}}` (≤ 12
  blocks). Typed `[[Title]]`, `x[[Title]]`, `![[Title]]` (= link), `![[Title][Heading]]`, `![[Title](blocks)]` convert via
  `parseWikiSyntax`; `toWikiSyntax` shows them back. `extractLinks(page)` feeds the graph (also counts `#page-` links and
  page chips); `resolveEmbed`, `detectCycle` / `embedChain` / `embedCycleFrom` handle embeds and loops; `exportCtx` for
  Markdown export.
- **Constants and statuses** live on the repository page: `constants: [{ id, name, type, value, format? }]`,
  `statuses: [{ id, label, hue }]` (pure helpers in `constants.js`; dialog `ui/repoSettings.js`; chips repaint on
  `denotion:chip-constants`). Formulas accept bare constant names and `CONST(name)`; inline formulas also get
  3-argument `VALUE(db,key,col)` and `PRESET(name,key)`. `applyFormulas` resolves constants through
  `setConstantsProvider` (installed by `installFormulaConstants(env)` in `app.js`); `evalExpression` serves inline formulas.
- **Chip presets:** `chipPresets: [{ id, name, colId, key? }]` on the data database page (`cleanChipPresets` in `preview.js`).
  Token `{{preset:<presetId>}}` or `{{preset:<presetId>|<key>}}`; resolved by `findChipPreset` → `resolvePreset` (reuses
  `resolveValue`). Slash entries are built per open by `presetEntries(...)`, not in `CATALOG`. Chips refresh on the
  `denotion:chip-presets` document event. Export: value → key → preset name.
- **Sizes** (`js/sizes.js`, pure): px / em / rem only, bare number = px. `parseSize`, `formatSize`, `clampSize`,
  `resolveSize(value, constants, range)` → `{ css, reason }` (number, size string, `{ const: id }` or constant name),
  `rowHeightInfo` / `rowHeightAttrs`; ranges `SIZE_RANGES` (image 8–4000, column 40–1600, row 20–800 px). Table block:
  `headerRow` (was `header`), `headerCol`, `colWidths`, `rowHeights`; image: `width`, `height`, `align`. UI:
  `ui/tableBlock.js`, `ui/imageBlock.js`, `ui/sizing.js`, `ui/imageUtil.js`. Inline image `{{img:<src>|<w>|<h>|<alt>}}`
  (`ui/plugins/images.js`; tokens up to `IMG_TOKEN_MAX`). Database views: `view.rowHeight` (`compact` | `tall` | size),
  applied as `rh-*` class / `--db-rh` (CSS in `css/sizing.css`).
- **Term names:** `repo.terms[].abbr?` (≤ 20, one line) and `repo.termDisplay?: "full"|"abbr"|"both"` (invalid → full). `terms.js`: `termLabel(term, mode)` (both = `Full (ABBR)`), `termDisplayOf`, `findTermByName` (full name, then abbr, then the both form); `resolveTerm(...).text` is the label, `.name` the full name; `setStructuredEnv` gets `termDisplay(dbId)`. Search indexes label, name, abbr and definition.
- **Row icons in views:** `ui/rowIcon.js` (`pickIcon`, moved from `pageView.js`; `rowIconNode(a, row, { placeholder })`; `hasRowIcon`) on the `titleColumn(db)` cell in Table / Sheet and the card / list title. Test: `e2e/row-icon.cjs`.
- **Image icons:** optional `iconFile` on pages and rows: `{ src, name, size, width, height, type }`; `src` is a `data:image/(png|jpeg|webp|gif)` display copy (≤ 61,440 chars, longest side ≤ 256 px, never SVG); the rest describe the original file. Wins over `icon` for display. Pure validator `cleanIconFile` in `js/iconFile.js`; rendered by `fileIconNode` / `recIcon` / `pageIcon` (`js/icons/index.js`, re-validated on render); made by `makeIconFile` (`ui/iconUpload.js`); picker in `ui/emoji.js` + `pageView.js` `pickIcon`. Templates copy it. Tests: `work/test/icon-file.test.js`.
- **Terms:** `repo.terms: [{ id, text, definition?, category?, subcategory?, hue?, icon?, parentId?, members?: [termId], level?: 1..9 }]` (a Term with `members` is a group; membership is acyclic, `cleanTerms` drops the edge that closes a loop) and
  `repo.termCategories: [{ name, hue?, icon? }]` on the repository page (limits: 500 terms, text 80, definition 500,
  category 40). Token `{{term:<id>}}`. Pure logic (clean/validate, one-level branches, inheritance own → parent →
  category default, tree order, filtering, usage counting, delete keeping or deleting branches) in `js/terms.js`. UI:
  `ui/plugins/terms.js` (chip kind via `registerChipKind`, `/Term` entry and picker), `ui/termsUi.js` (event
  `denotion:chip-terms`, chip, shared `role="tooltip"` card, `termMentionItems` for `@`), `ui/termsPanel.js` (Terms tab
  in `ui/repoSettings.js`), `css/terms.css`. Export text is `**term**`.
- **Two-way relations** (`relations.js`, `relationIndex.js`): a backlink column is `{ type: "backlink", config: { target: <source database id>, relation: <its relation column id> } }`, made by the relation editor's **Two-way** switch (`newBacklink`; name `<source>_<relation>`, label `<Source> (<relation label>)`; found by `findBacklink`) and edited as one save with its relation (`backPlan` in `ui/columnEditor.js`: the switch adds or removes it, deleting the relation removes it). Its value is a list of source row ids, computed by `backlinkMap` (one pass) and placed on `row.values[colId]` by `applyBacklinks` as a non-enumerable property, so JSON and structured clone never save it; `hydrateRelated(ws, columns, rows)` = `loadRelated` + `applyBacklinks` for read paths (previews, charts, pivots, exports). `isRelLike(col)` covers relation and backlink wherever a relation is read (titles, rollups, LOOKUP, filters, sorts, CSV, Markdown, MCP); `applyRollups` runs `applyBacklinks` first, so a rollup can use a backlink as its relation. A backlink of a backlink is `#REF!`. `backlinkInfo(col)` is `ok`, `unloaded` or `removed` (the editor shows **Source removed**). Tests: `twoway.test.js`, `e2e/twoway.cjs`.
- **Relation and database polish:** `ui/relationEditors.js` `setRowCreator(ws, own?)` (set by `app.js`, and by each database view with `own` = its own `addRow` / `removeRow`) gives the relation picker **+ New row** (`enableCreate`: not for locked, trashed or archived targets or linked views; rows made in the dialog are removed on cancel). The rollup editor's Preview runs the real `applyRollups` on a private copy of the first 3 rows. `ui/dbView.js`: Alt+Shift+F / Alt+Shift+S (by `e.code`) and `prefs.toolbarLabels`. Tests: `e2e/dbpolish.cjs`.
- **Database graph view** (`graph/dbModel.js` pure, `ui/dbGraph.js`, `css/dbgraph.css`; view type `graph`): `view.graph = { edges: [colId, colId?], colorBy, sizeBy, sources: [{ db, edges: [colId…] }] }` (`cleanGraphSettings`: at most `MAX_EDGES` 2 one-way relations or 1 two-way, `MAX_SOURCES` 4, `MAX_NODES` 4000). `edgeColumnsOf(db, colsOf)` lists the columns that can draw edges as specs `{ colId, ownerDb, target, kind: "oneway"|"twoway", editable, label, limit, via? }`; a backlink's `via` is the relation that is written. `buildDbGraph` returns the arrays `graph/layout.js`, `style.js` and `render.js` already use; layout runs per source (`runner.js`) and caches in memory plus `localStorage["denotation-dbgraph-pos"]` (`trimGroupCache`: 40 keys, 20,000 entries, oldest first). Link mode: `render.js` has link-mode options (drag arrow latches onto the target; tap, tap on touch; keyboard through `graph/list.js`); `linkPlan` / `withLink` / `withoutLink` produce the row edit, written through the normal row save with one Undo toast; an empty drop writes nothing; locked, trashed or archived targets are refused. Tests: `dbgraph.test.js`, `e2e/dbgraph.cjs`.
- **Database names and primary keys** (`dbNames.js`): `page.title` is the label, `page.name` the identifier (`NAME_RE`, ≤ 64, unique among databases ignoring case, `dbNameProblem`); `migrateDbNames` / `withDbNames` give every database a name (deterministic, oldest first, so every device and the MCP server agree). `page.primaryKey` is a column id or an array of ids (composite); `primaryKeyColumns(db)` falls back to the first text column. `findDbByRef(pages, text, { bracket })`: a name, or with brackets a label. UI: `ui/dbRename.js` (database ⋯ → **Rename…**, **Primary key…**); renaming updates formulas that name the old one.
- **Formula references** (`formula.js`, ticket 033): `#column.<col>` (this database), `#column.<db>.<col>` (a frozen, spilled array of the column's values), `#row.<row>` (this database), `#row.<db>.<row>` (a dictionary `{ id, title, <column>: value }`), `#row.<db>.<row>.<col>`; segments are names or `[brackets]`; a row is an id or its primary key (composite `[a|b]`, `\|` and `\\` escapes, `splitKey` / `joinKey`). `makeRefs` builds column arrays and a row index (exact, then trimmed lower-case) lazily, once per recompute. `applyFormulas(columns, rows, { db, databases: [{ db, rows, title? }] })`; `formulaRefresh.loadFormulaEnv` loads the databases a formula names (`formulaDbRefs`, `formulaReferencedDbIds`; `formulaReadsRows`). Errors: `#N/A` "Row not found", `#REF!` (unknown or ambiguous database, key matching several rows, a backlink), `#NAME?` (unknown column), `#ERROR!` "Circular reference" from `formulaCycles` (computed in dependency order, `dependencyOrder`), "too much work" (`WORK_LIMIT` 2e7 element operations per recompute, `charge`), and a 1e6 text cap. New functions `FILTER`, `UNIQUE`, `RANK`, `MATCH`, `SORT`, `JOIN` work on spilled arrays; `FILTER(col, col = x)` uses a group index. `VALUE("db", key, "col")` (`ctx.lookup`) now also works in formula columns. The column editor previews with `previewFormula(..., { db, databases })`. Tests: `formula-refs.test.js`, `e2e/formula-refs.cjs`.
- **Rename follow-ups** (`renameFollow.js`, ticket 031): `workspace` calls `followTextRenames` after a confirmed option or column rename (the editor's `setColumnEdit`). It rewrites view-block filters, the repository's `graphRules` (only when no other column or option still uses the old text), equality string literals in formulas (`[Status] = "Done"`, `"Done" <> [Status]`, `EXACT(...)`; matching is case-sensitive for EXACT), automatic-callout rules of the database, its row templates and rows, and inline `value("db", "key", "col")` text. Tests: `rename-followups.test.js`.
- **Linked JSON types** (ticket 025): `typeTree.js` is a type tree whose struct fields and enum choices carry ids (`f_`, `c_`); cell values store ids (struct `{ <fieldId>: v }`, enum choice id) and every consumer (CSV, Markdown, MCP, formulas, filter paths, text) uses names through `valueToNames` / `valueToIds`; unknown keys and words pass through (`extras`) and nothing is dropped except `dropIds` after a confirmed removal. `repo.types = [{ id, name, schema }]` (≤ `MAX_TYPES` 200, name ≤ 60; `typeLibrary.js`: `cleanTypes`, `setTypesProvider`, `jsonView(col)`, `typeUsage`, `purgeRowValues`, `remapViewPaths`). A JSON column is `{ type: "json", typeRef }` (linked), `{ type: "json", schema }` (own tree) or legacy `{ typeText }`, converted once at load by `migrateColumnToTree`. A `ref` node (`@Name` in type text) points to a library type. UI: `ui/typesPanel.js` (the panel and the "removed or renamed to…" questions), `ui/repoTypes.js` (⋯ → Repository → **Types…**, saved through the workspace), `ui/jsonTypeEditor.js` (column editor: **Type source** Own / Linked, **Save as a library type**). Tests: `type-tree.test.js`, `type-integration.test.js`, `typespec.test.js`, `e2e/types.cjs`.
  - Load-time migrations (column names, repository and database names, JSON types) keep `updatedAt`, so a converted copy never wins a last-write-wins merge. The JSON migration re-reads each record before writing, patches it only if unchanged, and marks an interrupted run with `typeBackup`.
  - Types are looked up by id across repositories: duplicating a repository gives its types new ids; moving a database to another repository inlines its linked types.
  - The column editor plans cell writes in `commit()` and writes them in `finish()` after the column is saved; field renames follow into views, linked views and view blocks (`followFieldRenames` in `ui/repoTypes.js`). LOOKUP, rollups and formulas read JSON cells as names.
  - A json column that stays json but gets a replaced tree (Columns as JSON with new ids, or another `typeRef`) has its values moved by name (`typeLibrary.reidentifyValues`, from `updateColumns`): only values mentioning an id the new tree lacks are touched, unknown names stay as extras, each row is re-read and left alone if it changed.
- **Terms and references:** a Term may carry `domain` (`DOMAIN_RE` `[A-Za-z0-9_-]{1,32}`; `cleanDomain`); `termNameTaken` allows the same name in different domains, `findTermByRef(list, "domain:name" | "name")` resolves a reference (a Term without a domain first, then the only Term of that name), `termRefName(t)` writes it. `byLevelName` sorts level, then name, then domain (panel, trees, pickers). `convertDefinitionMentions(text, terms, { atEnd, selfId })` turns typed `@Name` in a definition into `{{term:<id>}}`, longest name first, waiting while a longer name continues (`atEnd` = leaving the field). New token kinds beside `tref`: `{{cref:<dbId>|<colId>|description|name|label}}` (`@#column.<Column>.…`, `@#column.<Database>.<Column>.…`) and `{{pref:<pageId>|<propId>}}` (`@#page.<Page>.<property>`), evaluated by `links.js` `crefValue` / `prefValue` (rendered by `ui/plugins/techRefs.js`, MCP `render.mjs`, Markdown export as text); `#self` (`SELF_REF`) means the current page: `@@#self.alias` (the older `@@.alias` still reads), `@#page.#self.x` (not on row pages, `opts.selfIsRow`). Typed `!@` opens the page picker and embeds (`blockEditor.js`); pasting or dropping refs converts them to tokens. Tests: `refs03.test.js`, `mcp-refs03.test.js`, `e2e/refs03.cjs`.
- **Sidebar order and settings:** `page.order` (finite number; sort key `orderKey` = `order ?? createdAt`, so unmoved pages keep their order). `sidebarTree.sortSiblings`, `movedOrder(ids, id, { delta | targetId, after })`; moving writes a fractional `order` for the moved page only (`workspace` `onReorder`), never the siblings. Drag and drop (`ui/sidebar.js`) works for a fine pointer only: before / after among siblings, or onto the middle band (30–70%) of a doc to nest it (`onMove`); touch uses **Move up / Move down** (`stay` menu items). Settings (`ui/appearance.js`): sections `SECTIONS` (nav on desktop, drill-in with a Back button at 520 px or less), remembered in `prefs.settingsTab`. Tests: `sidebar-order.test.js`, `e2e/settings-sidebar.cjs`.
- **Plug-in points:** feature modules in `ui/plugins/*.js` (imported by `app.js`) register chip kinds with
  `registerChipKind(kind, { render, text?, pick? })` (`ui/inlineChips.js`), block bodies with
  `registerBlockType(type, fn)` (`ui/blockTypes.js`) and slash entries by pushing onto `CATALOG`; each has its own
  stylesheet (`css/graph.css`, `css/sizing.css`, `css/terms.css`).
- **Block colours:** `block.color` = hue (0–330, step 30) or absent; `block.bg` = hue, `"grey"` or absent. `normColor` /
  `normBg` in `blocks/model.js` map legacy names to the nearest hue. CSS: `.has-color` / `.has-bg` / `.bg-grey` with inline
  `--blk-h` / `--blk-bg-h`; lightness and chroma per mode via `--blk-fg` / `--blk-tint` / `--blk-grey`.
- **Custom (JSON) columns:** `{ type: "json", typeText }`; any JSON value, never dropped; `typespec.validate` returns
  `[{ path, message }]`. Filter rules and sorts may carry `path` (`stats.hp`).
- **Column groups:** `columnGroups: [{ id, label, colIds, parentId? }]` on the database (two levels; `applyGroups`
  cleans them and keeps each group's columns adjacent, title column first). UI in `ui/dbGroups.js`.
- **Column display:** `col.display` = `wrap` | `marquee` | `obfuscate` | `hide` (absent = clip); views may have
  `display: { colId: mode }` and `collapsedGroups: [id]`. `resolveDisplay`: view override > legacy `wrap` / `wrapAll` >
  column. In table/sheet, `a.cols` may include collapsed-group stub columns (`col.stub`, id `group:<gid>`); use
  `a.realCols` for real ones.
- **View block** (`ui/viewBlock.js`, type `dbview`): `{ sourceId, viewId?, view? }`, rendered by `renderDatabase(root, ws,
  link, { embed: { viewId?, save?, readOnly? } })`. The body is a height-capped scroller marked `data-vscroll`, used by
  `bigLists.js` for windowing. It re-renders on `ws.onDataChange` except for its own writes.
- **Data sources** (`js/sources.js`, pure): `page.dataSource` on databases; table blocks with `dataSource`,
  `sourceName`, `sourceKey?` become read-only virtual databases with id `tbl-<blockId>` (text columns `c0…`, rows
  `tbl-<blockId>:r<n>`), never written to the store. `sourceList(pages, { tables, linked })` orders every picker
  (data sources, other databases, tables). `ws.createDatabaseFromTable(...)` converts a table.
- **Page properties:** `page.props: [{ id, name, type: text|number|date|select|multi|checkbox|url|page, value, options? }]`
  (max 50; `cleanProps`). Docs and databases only; rows use columns. `page.propsCollapsed` folds the panel
  (`ui/propsPanel.js`). Searched by `ws.search` and the MCP `search`. Markdown front matter: `frontMatter` /
  `propsFromFrontMatter`.
- **Shared properties:** definitions live on the repository page, `repo.pageProps = [{ id, name, type, options?, scope: "repo" | "linked" }]`;
  a page's entry with `repo: true` holds only its value. `repoProps.effectiveProps(page, repo)` (definitions in repo order, then local
  props) is what the panel, search, export front matter, graph nodes, auto-callouts and MCP read. Retypes convert on read; a local prop
  with the same name and type as a repo-wide definition is adopted lazily (`adoptLocals`); orphan entries are dropped on save
  (`cleanOwn`). `ws.duplicatePage(id, { propMode: "unique" | "break" })`, `copyPropTo`. Known gap: `links.js` property tokens
  (`@#page.<Page>.<prop>`) still read raw `page.props`. Tests: `repoProps.test.js`.
- **Property label, icon, duplicates:** a property (local or definition) may carry `label` (display only, ≤ 80, dropped when equal to
  the name; `propLabel(p)`), `icon` (same values as column icons) and `iconColor`. `pageProps.duplicatePropIds(list)` flags page
  properties sharing a name (ignoring case) and shared ones sharing a name; a page property never clashes with a shared one.
  Tests: `prop-duplicates.test.js`.
- **Groups:** `repo.groups = [{ id, name, color?, autoCallouts? }]` (`color` = a block colour name), `page.groups = [groupId]` (pages
  and databases; rows inherit from their database and its parents). Pure helpers `groups.js` (members, folderMembers = a page and its
  sub-pages), `massProps.js` (mass set / remove, `dryRun` preview); `ws.addGroup / renameGroup / recolorGroup / saveGroupRules /
  removeGroup / setPageGroup / massSetProps`; UI `ui/groupsUi.js`, `ui/massProps.js`, `css/groups.css`. Callout order: the page's
  nearest rule set first, then the rules of every group of any page in its parent chain, in group order, each rule id once. Graph
  nodes carry `groups`; rule field `group`. Group ids from another repository are ignored. Tests: `groups.test.js`.
- **Custom icons:** `repo.icons = [{ id, name, kind: "svg" | "png", data }]` (name kebab-case ≤ 40, unique; ≤ 64 icons; SVG ≤ 8192
  chars after cleaning, PNG data URL ≤ 12288 chars at ≤ 64×64; ≤ 150,000 chars in total). Referenced as `icon:custom/<name>` and
  drawn as a CSS mask (`icons/index.js customNode`), so `currentColor` / `iconColor` colour it. `customIcons.js` sanitises SVG with
  an in-house tokenizer and allow-list (shapes only; no scripts, styles, ids, links, `url(`, entities) on save and again on every use.
  `iconRegistry.js` resolves names (given repo, then the open page's repo, then the lowest repo id); `app.js` sets its source. Panel
  `ui/iconsPanel.js`. Renames and deletes do not rewrite references (dashed placeholder). Tests: `custom-icons.test.js`.
- **Icon colour:** `iconColor` next to any icon (pages, rows, columns, option styles, callouts, properties): a hue 0–330 or `"grey"`
  (`iconColor.js`, `ui/iconColor.js iconColorSelect`, `icons/index.js colorIcon`). Emoji and uploaded pictures ignore it.
- **Inline and block icons:** inline token `{{icon:<icon>}}` / `{{icon:<icon>|<color>}}` (`<icon>` = Lucide name, `custom/<name>` or
  one short emoji; anything else stays text; plain text and markdown fall back to the emoji or `[name]`). Block `icon` with `icon`,
  `iconColor`, `size` (16–256 px, default 64) and `align` (`center` / `right`); `blocks/model.js cleanIconBlock`. Helpers
  `blocks/iconTok.js`, plugin `ui/plugins/icons.js`, `css/icon-inline.css`. Tests: `inline-icon.test.js`.
- **Page alias:** `page.alias` (plain pages; `ALIAS_RE`, unique ignoring case, not a repository / database `name`;
  `pageAliasProblem`, `ws.setPageAlias`). `links.js` resolves `@@x` by id, then alias, then title; a bare `@@x` / `x@@x` becomes
  `{{link:id}}` / `{{xlink:id}}`. Dialog in `ui/pageRefs.js`. Tests: `page-alias.test.js`.
- **Templates:** `page.template: true`, `page.templateFor: <dbId>` for row templates. `inTemplate(pages, p)` hides
  templates and their children from the tree. `ws.createFromTemplate(id, parentId)` clones blocks (new ids), props and
  `autoCallouts` (new rule ids, `pinnedRules` remapped). `ws.createRowFromTemplate(db, id)` maps props to columns by name.
- **Callout presets:** `CALLOUT_PRESETS = [{ id, label, icon, color, bg }]` in `blocks/callout-presets.js` (data only).
  Block `preset: <id>` plus overrides `custom: { icon?, color?, bg? }` (`null` = explicitly none). `calloutLook(b)` in
  `blocks/callout.js` resolves the look; no preset = legacy `icon`/`color`/`bg`.
- **Automatic callouts:** `autoCallouts: [{ id, when: { prop, op: is|is not|empty|not empty|contains|before|after, value },
  preset, text }]` on pages, templates, databases and rows (max 30). Chain, nearest first: page → ancestors; row → its
  database → the database's ancestors. `nearestRules` picks the first non-empty set; `matchingCallouts` returns its
  matches. Rendered by `ui/autoCalloutsUi.js`, never stored. `pinnedRules: [ruleId]` hides rules pinned as blocks.
- **Row pages:** `page.rowPages` on databases (`false` for new ones; missing = on). `ws.setRowPages(dbId, on, { bodies:
  "archive"|"trash" })` returns `{ needs }` when written bodies exist and no choice is given. `ws.rowBodyToPage` turns a
  body into a doc with the row's values as props and `archivedFrom: { dbId, rowId, dbTitle }`. When off, `#row-<id>`
  renders a read-only property view.
- **Archive:** `page.archivedAt`; route `#archive`. `isArchived(pages, p)` walks ancestors like `isTrashed`; `isHidden` =
  trashed or archived. Use `isHidden` for every listing (sidebar, `sources.js`, chips, view blocks, vault Markdown, Move
  to). `ws.archivePage` / `unarchivePage` / `listArchive` / `archiveToTrash`; `search(q, limit, { includeArchived })`.
  Archived databases render with `renderDatabase(..., { frozen: true })`. Markdown export skips archived pages; JSON keeps them.
- **Links and graph (UI):** link tokens are stored by id. `ws.links` (`graph/workspaceLinks.js`) keeps one link index per
  workspace: workspace writes re-index the saved record, `listPages` re-checks pages by `updatedAt`, rows are indexed
  lazily (`ensureLinkRows`, `invalidateRows` after a pull). `graphNodes(pages, rows)` builds node records and
  `repoRules(repos)` scopes each repository's `graphRules` (`[{ when: [{ prop | field, op, value }], icon?, color?, size? }]`,
  ≤ 40; `graphSize: "fixed"` optional) to its pages; `page.graph = { icon?, color?, size? }`. UI: `ui/graphView.js`
  (route `#graph[-repoId]`, local panel, `graph` block with `b.graph = { scope, depth, mode }`, appearance and rules
  dialogs), `ui/linkChips.js`, `ui/linkPicker.js`, `ui/backlinks.js`. Positions: memory plus localStorage
  `denotation-graph-pos` (6 graphs, 3000 positions). Tests: `work/test/graph-links.test.js`, `work/test/links.test.js`,
  `work/test/e2e/links.cjs`, `work/test/e2e/graph.cjs`.
- **Graph engine** (`js/graph/`): `model.js` (link index + `buildGraph`: hidden links draw no edge,
  mutual links are two-way, rows only when their database is included or a page links them), `style.js` (explicit
  per-page `graph` settings, then the first matching rule, then size from link count), `layout.js` (Barnes–Hut force
  layout, deterministic per seed, warm start from cached positions) run by `runner.js` in `layout.worker.js` with a
  main-thread fallback, `render.js` (canvas, draws on change only, level of detail, grid hit-testing), `list.js`
  (accessible list), `index.js` (`createGraphView`). Tests: `work/test/graph.test.js`, `work/test/graph-bench.test.js`
  (`GRAPH_BENCH=full` for 5000 nodes), `PORT=8094 node work/test/e2e/graph.cjs` (`GRAPH_SIZES=1000,5000`, `SHOTS=dir`).
- **Popovers** close on route change: `closePopovers()` in `ui/popover.js` (also fires `denotation:close-popovers`).
- **Views:** table, sheet, board, list, gallery, calendar, feed, chart, dashboard, each with its own filters, sorts, groups and layout.

### Repository name, label and home page
`repo.title` is the label; `repo.name` is an identifier (`NAME_RE`, at most 64 characters, unique among repositories ignoring case). Pure `js/repoNames.js`: `toRepoName` (snake_case, `r_` before a digit, empty → `repository`), `repoNameProblem`, `planRepoNames` / `migrateRepoNames` (oldest repository first, deterministic, keeps valid names; run with the column-name migration on `listPages`, saved once), `findRepoByRef` (id, then name, then label). `ws.renameRepo(id, { label, name })`; dialog `ui/repoRename.js`. Home page: `repo.blocks` like a doc, `repo.home = { contents: cards|list|hidden, position: below|above }` (non-default keys only; `cleanRepoHome` / `setRepoHome`), rendered by `renderDocPage` with `renderRepoBody(…, { layout })`. Tests: `repo-names.test.js`, `e2e/repo-home.cjs`.

## 8. UI conventions

- `h(tag, props, ...children)` in `ui/dom.js` builds DOM. `replaceChildren` turns `null` into the text "null", so `.filter(Boolean)` child lists.
- **Big lists** (`ui/bigLists.js`): tables and sheets over 120 rows are windowed (only rows near the viewport are in the
  DOM, spacer `tr.vspacer` rows keep the height, scroller is `#main`); board/list/gallery/feed cards are drawn in chunks.
  Use `tbody tr:not(.vspacer)` in selectors. `dbView` batches edits with `setCell(row, col, raw, { defer })` +
  `commitRows(list)`. The sidebar skips rebuilds when its page signature is unchanged. `isTrashed` / `ancestors` cache an
  id index per pages array.
- Never use native `alert` / `confirm` / `prompt`: use `ui/dialogs.js` and `ui/modal.js`.
- Icons: `ico(name)` from `js/icons/index.js`. Add new icons to `lucide-data.js`; never load them from a CDN.
- Sidebar rows have no inline buttons: right-click, long-press or Shift+F10 opens the page menu.
- Context menus: `ui/contextMenu.js` `bindContextMenu(el, getItems)` (right-click, 520 ms long-press, Shift+F10 / Menu key;
  native menu kept on inputs, links and selected text). Database row menus are in `ui/dbMenus.js`, pure helpers in `dbMenuLogic.js`.
- **Block menu** (`ui/blockMenu.js`, `ui/blockExtras.js`): `openBlockMenu(anchor, b, inst, a, {target})` builds the generic
  items plus whatever the block registered with `setBlockMenu(b, ({target}) => items)` (a `WeakMap` keyed by the block,
  re-registered on each redraw). `target` is the right-clicked element (e.g. a `.tbl-cell` with `data-r` / `data-c`). Items
  flagged `viewOnly` also show on locked pages. Block settings go through `setBlockMenu`, never an in-flow bar.
- **Selection and handle:** `blockEditor.js` keeps `selId` (set on `focusin` / `pointerdown`, cleared by a press outside);
  the row gets `.sel`. `.gutter` shows for `.blk-row.sel` and, under `(hover:hover)`, on hover; geometry comes from
  `--h-left` / `--h-w` per container. `.doc-body` has a 28px lane on both sides so text margins match.
  `wireBlockContextMenu` handles contextmenu, Shift+F10 and a 520 ms long-press; `.tbl-cell`, `.bm-card`, `.page-link` and an
  unfocused code textarea open the block menu even though they are inputs or links.
- Pure table helpers in `blocks/model.js` (`tableInsertRow/DeleteRow/InsertCol/DeleteCol`) keep `colWidths`, `rowHeights`
  and `sourceKey` aligned.
- Escape all user, CSV, markdown and imported content before it reaches the DOM. No `eval` or `new Function` outside the sandboxed formula engine.

## 9. Theme

Colour tokens are CSS custom properties on `:root`, redefined for dark mode. The accent is one of 24 HSV hues (0–345° in 15° steps, saturation 80%, value 80%, the same hex in every mode) or grey, stored as `prefs.accent` (`"random"`, `"grey"` or the hue). `"random"`, the default, picks a new hue on each load and never grey. Grey is dark grey in light mode and light grey in dark mode. See `CLAUDE.md` → Theme for the exact formulas.

## 10. Roadmap

1. GitHub Pages deploy and installable app (manifest, icons, service worker, install button).
2. IndexedDB cache with migration from localStorage.
3. Google Drive and OneDrive as storage-location providers (reusing `sync.js`), browser-only (no backend).

The details are in `CLAUDE.md`.
