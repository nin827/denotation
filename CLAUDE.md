# Denotation

Self-use Notion/Obsidian-style workspace. Plain HTML/CSS/JS, runs entirely in the browser, stores everything locally.
It started as a Claude Artifact ("Denotion"); this repo starts fresh from that code. Goal: host on GitHub Pages as an
installable PWA with optional Google Drive / OneDrive sync. Sibling project and practice reference: `nin827/studyblock`.

> AI-coded with human supervision.

## Hard rules

- **Folders:** `source/` is everything the product needs (`source/app/` = the served app, `source/mcp/` = the AI
  connector). `work/` is development only (`work/test`, `work/tools`, `work/ticket`, `work/design`). Deleting `work/`
  must leave the app and connector fully working: nothing in `source/` may import or read from `work/`.
- **No packages, no build step.** Native ES modules only. Build everything in house (markdown, CSV, formulas, charts,
  sync, UI). The only third-party code allowed is **Lucide icons** (a trimmed set in `source/app/js/icons/lucide-data.js`) and
  **KaTeX** (math rendering, MIT; vendored with its fonts and licence when the math feature lands, ticket 022).
  Nothing loads from a CDN, so the app works offline. `npm` is just a script runner (`npm start`, `npm test`), with no dependencies.
  Dev-only exception: Playwright (outside the repo, see Testing) for the browser smoke test.
- **Served over HTTP:** `npm start` (`python3 -m http.server 8080 -d source/app`, binds 127.0.0.1). Port 8080 is the
  owner's real data; agents test on **8090–8099**, never 8080.
- After adding, removing or renaming any file under `source/app/`, run `node work/tools/gen-sw-files.mjs` (service-worker
  precache list; `work/test/pwa.test.js` checks it).
- Every path is relative (GitHub Pages serves under `/<repo>/`). No leading `/` in fetches, imports or links.
- No native `alert` / `confirm` / `prompt` (use `ui/dialogs.js`, `ui/modal.js`).
- Never put personal details (names, emails) in project files.
- Fonts are system stacks or vendored open-source (SIL OFL) files in `source/app/fonts/`. Never load fonts from a CDN.

## Safety

- **Code:** no `eval` / `new Function` (outside the existing sandboxed formula engine) and no `innerHTML` with unescaped
  text. Escape all user, markdown, CSV and imported content. Links allow only `http:`, `https:`, `mailto:` and relative
  URLs. Imported files are validated as data and never executed.
- **Sync / sign-in:** never load third-party scripts (any script on the page can read tokens). OAuth client IDs are public
  config in `js/config.js`; tokens live only in IndexedDB.
- **CSP:** the `<meta>` in `source/app/index.html` allows only same-origin scripts (no inline script, no eval). Add new
  remote hosts to `connect-src`; never add `'unsafe-eval'` or script `'unsafe-inline'`.
- **Commands:** no `rm -rf` outside scratch/build output, no `git reset --hard`, no force-push, no installers or downloads
  without the owner's OK.

## Workflow

- **Top-mid-low agents.** Use these names in briefs, docs and reports.
  - **Top agent:** the chat session with the owner. It plans, writes narrow briefs (goal, files owned, spec, how to
    verify), reviews diffs, runs tests, verifies in the browser and owns the docs.
  - **Mid agents:** manage low agents for a larger piece of work (split it, brief, review, integrate), then report to the top agent.
  - **Low agents:** do the main work (coding, research, checks).
  - Tiers depend on the top agent's model: on **Opus** (or **Fable**, which counts as Opus), top-mid-low (mid agents when a piece needs its own orchestration,
    otherwise top-low); on **Sonnet**, top-low only (no mid agents); on **Haiku**, the top agent cannot employ agents and
    does the work itself.
  - Parallel agents must never own the same files, and never run git commands that change the shared tree (`stash`,
    `checkout`, `restore`, `reset`, `commit`): read-only `git diff` / `git show` / `git log` only. Commits are the top agent's.
  - **Enforced from the first message of every session, not only when reminded.** On Opus / Fable / Sonnet the top
    agent does not write product code or tests itself (a one-line fix or a temporary debug line is the limit). Reading,
    reproducing, planning, reviewing, testing and docs are the top agent's job; coding goes to low (or mid) agents.
    Before the first edit in a session, check: "should a low agent be doing this?"
- **Agent models, by task:**
  - **Sonnet:** most coding work and basic research (the default).
  - **Opus** (or **Fable**): critical or sensitive code (storage, sync, auth, data migration), mid agents, deeper research.
  - **Haiku:** data retrieval, lookups and simple queries only.
- **Owner preferences:** try the simple solution first and go more complex only if asked. Keep explanations short.
  Split long output into several messages. If the owner's `budget` skill is active, plan on Opus, implement on Sonnet,
  and pause to let them switch models.
- **Don't block on questions.** Put open questions in `work/ticket/NNN-slug.md` (see `work/ticket/README.md`), carry on with a
  sensible default, and walk through them when the owner says "clear tickets".
- **QA/QC before every push:** `npm test`, the smoke test and every e2e script touching the changed flows (run with the
  CSP watcher), plus a browser check of each changed flow (repro first, then confirm the fix). Report what ran and what
  failed. Don't push untested work.
- **Commits:** group related, tested work into one commit (e.g. a feature with its docs, tests and follow-up fixes)
  instead of many small ones, so history stays readable. Push after each. Never commit files an agent still owns.
- **Delivery** is the repo and GitHub Pages. Don't publish Claude artifacts.

## Docs

- `README.md`: an introduction for newcomers (what it is, what it can do, getting started, links). Short and friendly, not a manual.
- `README_INSTRUCTION.md`: the full user guide. Update it whenever user-facing behaviour changes.
- `README_TECHNICAL.md`: the technical manual (architecture, storage interface, data model, testing).
- `CLAUDE.md`: the developer and agent spec.
- `work/design/writing.md`: the writing style for docs and in-app text (voice, labels, messages, hints). Follow it for both.
- `work/HANDOFF.md`: current state and open items for the next session; update it before stopping.
- The top agent owns all docs; mid and low agents report doc changes instead of editing them, unless a brief assigns a doc.

## Testing

```bash
npm test                     # node --test work/test/*.test.js  (built-in runner only)
node work/test/e2e/smoke.cjs      # Playwright smoke test on port 8099
node work/test/e2e/starter.cjs    # Playwright check of the starter workspace and Add example pages
```
- Playwright lives outside the repo (dev only, pinned 1.65.1, installed with `--ignore-scripts`): on the owner's machine in
  `D:/Programs/playwright` with Chromium in `D:/Programs/playwright/browsers`. Run e2e scripts with
  `NODE_PATH=D:/Programs/playwright/node_modules PLAYWRIGHT_BROWSERS_PATH=D:/Programs/playwright/browsers node work/test/e2e/<file>.cjs`.
  Don't add it to `package.json`. The e2e scripts serve the repo with `work/test/e2e/serve.cjs` (Node built-ins), so they need no Python.
- Add `node:test` unit tests (seeded fuzz where useful) for pure logic modules as they're touched: `schema`, `dbviews`,
  `formula`, `pivot`, `csv`, `prefs`, `blocks/*`, `workspace` (with the `memory` adapter).
- Keep the smoke test green and extend it for new UI flows.

## Architecture

Full details in `README_TECHNICAL.md`. In short:
- `source/app/index.html`, `css/style.css`, `js/app.js` (hash routing `#page-<id>`). `js/starter.js` builds the first-run
  "Getting started" repository (pure; used by `app.js` `seed()` and `addExamples()`).
- Storage behind `js/store.js` with adapters in `js/adapters/` (`local`, `memory`, `artifact-db`, `firebase` stub), all
  with the interface `list/get/set/remove(collection, id, data)`. Collections `pages` and `rows`; every record carries
  `updatedAt` or `createdAt`. Prefs in `localStorage["denotion:prefs"]`.
- Storage locations: `adapters/locations.js` (provider interface, config) + `adapters/folder.js` (IO, main/backups,
  auto/manual) + pure `js/sync.js` (merge/push/pull planner with tombstones). Google Drive / OneDrive must plug in as
  providers and reuse `sync.js`.
- `js/workspace.js` holds all data operations. `js/ui/*` renders. `h(tag, props, ...children)` is the DOM helper;
  `replaceChildren` stringifies `null`, so `.filter(Boolean)`.
- Keep each record under ~250 KB (also matters for sync). Rows cache formula results in `row.values[colId]`; `applyFormulas` recomputes them.
- AI access: `source/mcp/` is a Node-only MCP server (built-ins only, no dependencies). `js/permissions.js` must stay
  pure because Node imports it. The server never writes `permissions.json`.
- 0.3 data model (details in `README_TECHNICAL.md` §7): pages have a fractional `order` (sort key `order ?? createdAt`);
  repositories carry `name` (identifier), `home` and `types` (linked JSON types, ids `f_…` / `c_…`); databases carry
  `name` and `primaryKey`; a `backlink` column is computed from a relation and never stored. Folder locations use
  storage layout 2 (`<Repo>/repo.json, pages/, rows/, tombstones/, files/`, `_workspace/`, manifest `layout: 2`).
  Load-time migrations never change `updatedAt`. Repositories also carry `groups` (pages list theirs in `page.groups`) and
  `icons` (custom icons, `icon:custom/<name>`, SVG sanitised in `customIcons.js`); any icon may have an `iconColor`.
- Sidebar rows have no buttons: right-click, long-press or Shift+F10 opens the page menu. Long titles roll as a marquee.

## Theme (reference: studyblock `js/lib/theme.js`, `css/style.css`)

- **Accent:** one of 24 HSV hues (0–345° in 15° steps, saturation 80%, value 80%) or grey. `js/prefs.js` sets
  `--accent` (the same hex in every mode), `--accent-h` and `--on-accent` (white or near-black, whichever has the better
  WCAG contrast) on `<html>`. CSS derives `--accent-soft` / `--accent-ink` with `color-mix(in srgb, …)` against the
  mode's background and text.
  - **Grey**: **dark grey in light mode, light grey in dark mode**.
- **Default is Random:** a random hue from the 24 on each load, never grey. Stored as `prefs.accent` =
  `"random" | "grey" | <hue>`; invalid or legacy hex values become `"random"`.
- **One theme, four value modes** (`prefs.mode`, applied as `<html data-mode>`): **neutral** (default, soft grey, counts
  as light for the accent), **light**, **dark**, **adapt** (follows the device light/dark setting). No colour
  presets and no custom background/text colours.
- **Fonts:** a short *Recommended* list (system sans (default), serif and mono, plus vendored Noto Sans / Noto Serif /
  Noto Sans Mono) and an *On this device* list from `queryLocalFonts()` where supported (otherwise a font-name field).
  Device fonts are never presented as recommendations.
- **Design:** clean and minimal. The design spec and live style guide are in `work/design/` (`work/design/README.md`,
  `work/design/index.html`); keep them in sync with `css/style.css`.
- Correct, selected and error states show an icon or label, never colour alone. Respect `prefers-reduced-motion`.
- Mobile-first: works from 360px wide, no horizontal page scroll, respects `env(safe-area-inset-*)`, inputs ≥ 16px on
  phones, no hover-only affordances.

## Roadmap: GitHub Pages + PWA + local files + cloud sync (feasible, no backend)

1. **Deploy + PWA (done).** GitHub Actions workflow publishing `source/app/` to Pages, plus `.nojekyll`. `manifest.webmanifest`
   (relative `start_url`/`scope` `./`), icons generated in house, `sw.js` (precache app shell, versioned
   `CACHE_VERSION`, stale-while-revalidate for same-origin GETs, never cache cross-origin, delete old caches on
   activate). "Update available · Reload" toast. Install button in Settings (`beforeinstallprompt`; iOS shows
   "Share → Add to Home Screen"). Call `navigator.storage.persist()`.
2. **Local storage upgrade (done).** `js/adapters/indexeddb.js` (same interface) as the working cache, with a one-time
   migration from localStorage. (Folder locations, main + backups, auto/manual sync and tombstones are done.)
3. **Google Drive sync (built, untested against the real service; see ticket 020).** Hand-written OAuth token flow (no GIS script), scopes `drive.file` (default), `drive.appdata` (hidden folder) or `drive` ("full access", sees existing files, confined in code to the workspace folder), Web OAuth
   client with the Pages origin. Tokens last ~1 h with no refresh token, so re-authorise quietly. Check whether the scope
   needs Google verification. GIS is a Google-hosted script: confirm with the owner, or use a hand-written OAuth redirect flow.
4. **OneDrive sync (built, untested against the real service).** Microsoft identity platform auth-code + PKCE (SPA, redirect = Pages URL), scope
   `Files.ReadWrite.AppFolder`, Graph over CORS. Refresh tokens last ~24 h.
5. **Sync design** (implemented in `js/sync.js` for folders): per-record last-write-wins on `updatedAt`, tombstones,
   main + copy-only backups, auto/manual with Pull/Push warnings, status in the sidebar footer. Still to do: chunk or
   skip oversized rows for cloud providers. Client IDs are public: the owner registers them and each user signs in with their own account.
   Browser limits: localStorage ~5 MB; iOS Safari clears data after ~7 days unless installed; Safari/Firefox have no folder picker.

The owner needs to create the Google OAuth client ID and the Azure app registration; ask for the IDs (they go in `js/config.js`).

## Ideas

CSV import preview with type fixing; optimistic new-row creation; pivot filters; formula bar in sheet cells; timeline
view; status / multi-select / URL properties.
