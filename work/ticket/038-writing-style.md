# 038: In-app text to the writing style

Status: open
Raised: 2026-11-30

Proposed changes to user-visible text in `source/app/js/**`, checked against `work/design/writing.md`. Nothing applied
yet: another agent owns the JS and is reorganising menus. Apply after that work lands. Strings are quoted exactly so
they can be grepped (line numbers drift). Rows marked "keep" or "OK" were checked and need no change.

## Questions for the owner

1. **Dialog titles: Title Case or sentence case?** The guide says sentence case ("Encrypt storage"), but security.js
   and vaultUi.js title dialogs like the buttons that open them ("Encrypt Storage", "Make Main"). Recommended: sentence
   case for titles, Title Case stays on buttons.
2. **Duplicate-mode labels:** the dialog says **Unique (linked)** / **Break**, CHANGELOG says "Duplicate Property Unique /
   Break". Recommended: **Unique (linked)** / **Break (independent)** everywhere (dialog, guide, changelog).
3. **Raw error text:** about 15 toasts show only `e.message`. Recommended: a plain lead-in ("Could not sync: …") plus a
   next step, keeping the raw message after it.

## Progress

Applied on 2026-11-30 (about 135 rows across Parts A, B and C, including the menu-label groups). Two were reverted to
avoid churn: **Add a property** and **Local graph** keep their names. Not applied:

- **The three owner questions above:** dialog title case, the duplicate-mode pair, and raw `e.message` toasts.
- **Pending: 035 files.** These files belong to the ticket 035 follow-ups. Apply their rows below once that work lands:
  - `ui/propsPanel.js`: the "Make page-only" `confirmLabel`, the delete confirm labels, the "Linked with N pages" plural.
  - `ui/propsShare.js`: hints, the copy dialog text, `No pages.`.
  - `ui/groupsUi.js`: toast full stops.
  - `ui/pageRefs.js`: the copy-failure toast.
  - `ui/emoji.js`: the custom-icons hint.
  - `ui/columnEditor.js`: 3 rows.
  - `graph/*`: "cannot start from a row of" error.
  - `workspace.js`: "Not a Denotation export file".
- **Skipped as stale or unclear:** the `vaultUi.js` export-menu rename, `(Extend)` in `structuredEditor.js`, and a few
  rows whose string had already changed.

## Top 10 (most important first)

1. `ui/propsPanel.js`: "Make page-only" confirm has no `confirmLabel`, so its button says **Delete**.
2. `ui/dbPageMenu.js`: "Turn off row pages" confirm button says **Delete** but moves bodies to the trash.
3. `ui/workspaceViews.js`: "Permanently delete everything in the trash?" / "Permanently delete "X"?" don't say it
   can't be undone.
4. Errors with no next step: adapters (`Unknown storage location.`, `Bad token key.`, `Invalid key file.`,
   `Invalid PIN.`), "That is the most … a repository can hold." (×3), "Could not save.", copy failures in pageRefs / mathUi.
5. Toasts without a full stop: about 40 across the app ("Page duplicated", "Copied", "Link copied", "PIN removed",
   "Restored"…).
6. US spelling in visible labels: "Color", "Text color", "Background color", "Block color", "Accent color".
7. Key names: "Ctrl+C" / "Ctrl+\" vs "Ctrl/Cmd+C"; use Ctrl/Cmd+ everywhere.
8. Long hints: jsonTypeEditor (100+ words), structuredEditor ×2, typesPanel ×2, vaultUi encryption copy.
9. Outdated hint: imageBlock "In Claude artifacts only uploaded images display" (check, then shorten or drop).
10. Small inconsistencies: "AI Access" vs "AI access" titles, "Clear sort" vs "Clear sorting", "Move to..." (three dots),
    "Row height" / "Column width" with and without "…", search placeholders with and without "…".

Shared property scopes are being renamed to **Global** / **Linked** by the JS agent; strings below that still say
"Repo-wide" / "Linked pages" are covered by that work.

## Part A: js/*.js, adapters/, ui/ a–d


Overall the code is already close to the house style: all `confirmDialog` calls pass a `confirmLabel` or are real deletions, no exclamation marks in prose, no `...` in labels except one, UK spelling mostly kept. The findings below are the real breaks.

### ui/dbPageMenu.js (Turn off row pages dialog)

| Current text | Proposed text | Rule |
|---|---|---|
| `{ label: "Delete", class: "danger rp-trash"` | `Move to Trash` (the action moves bodies to the Trash; "Delete" implies permanent) | Button names the action; undoable or not |
| `"Row pages could not be turned off."` | `Could not turn off row pages. Try again.` | Errors: what happened + what to do |
| `Row pages are off: rows are data only.` | `Row pages are off. Rows now hold data only.` | Toast: one sentence, full stop, plain words |
| `Move to Archive keeps them read-only in the Archive; Delete moves them to the Trash. The rows and their values stay in the database.` | `Archive keeps them read-only; Move to Trash puts them in the Trash. Your rows and their values stay in the database.` | Hint: shorter; matches button |
| `"The database of this row template is gone."` | `This row template's database no longer exists.` | Plain words, consistent with "no longer exists" elsewhere |

### app.js

| Current text | Proposed text | Rule |
|---|---|---|
| `toast("That box or block no longer exists")` | `That box or block no longer exists.` | Toast full stop |
| `toast("Page duplicated")` | `Page duplicated.` | Toast full stop |
| `toast("Update available", "info", { action: { label: "Reload"` | `Update available.` (keep Reload action) | Toast full stop |
| `` `"${p.title \|\| "Untitled"}" moved to trash` `` | `` `"…" moved to trash.` `` | Toast full stop |
| `` `Folder sync: ${e.message}` `` | `` `Folder sync failed. ${e.message}` `` | Errors: say what happened first, then the detail |
| `"Something went wrong. Your last change may not be saved."` | `Something went wrong, so your last change may not be saved. Reload the page and check it.` | Error: what to do |
| `` `"${...}" is shown in the sidebar again` `` / `is now a data source` / `is no longer a data source` | add trailing full stops | Toast full stop |
| `e.message` passed straight to `toast(e.message, "error")` (app.js, blockMenu, dbGraph, dbView, blockEditor, many) | Wrap as `Could not <action>. ${e.message}` at call sites where the action is known | Never show only a raw exception |

### ui/blockEditor.js

| Current text | Proposed text | Rule |
|---|---|---|
| `toast("Copied")`, `toast("Block copied")`, `toast("Link copied")` | `Copied.`, `Block copied.`, `Link copied.` | Toast full stop (writing.md itself shows "Link copied.") |
| `` `Moved to "${target.title \|\| "Untitled"}"` `` | add full stop | Toast full stop |
| `"Press Ctrl/Cmd+C to copy"` (info) | `Press Ctrl/Cmd+C to copy.` | Toast full stop |

### ui/aiAccess.js

| Current text | Proposed text | Rule |
|---|---|---|
| `title: "AI Access"` (dialog title, openModal) | `AI access` | Dialog titles: sentence case (the other title is already "AI access") |
| `toast("Press Ctrl+C to copy.")` | `Press Ctrl/Cmd+C to copy.` | Keys: Ctrl/Cmd+K form (also fix `dbSheet.js` hint) |
| `"Could not write permissions.json to the folder."` | `Could not save permissions.json to the folder. Check the folder is still connected and try again.` | Errors: what to do |
| `"Ignore means not set; for the whole workspace it counts as No."` | `Ignore means "not set". For the whole workspace it counts as No.` | Hint: two sentences, plain |
| `"Only share the folder with assistants through this server: a tool with general file access could read the files directly."` | `Share the folder with assistants only through this server. A tool with general file access could read the files directly.` | Hint: no colon splice, one idea per sentence |

### ui/dbSheet.js

| Current text | Proposed text | Rule |
|---|---|---|
| `"Arrows move, Shift extends, Enter or typing edits, Ctrl+C / V copy and paste from Excel or Sheets."` | `Arrow keys move, Shift extends, Enter or typing edits. Ctrl/Cmd+C and Ctrl/Cmd+V copy and paste, including from Excel or Sheets.` | Keys form; hint sentences |
| `` `${bad} cell${...} cannot be empty.` `` / `skipped (invalid for the column type).` | `` `${bad} value(s) skipped. They didn't fit the column type.` `` (errors say what + what to do: add "Fix them and paste again.") | Errors |

### ui/dbLayouts.js

| Current text | Proposed text | Rule |
|---|---|---|
| `title: "Move to..."` (three dots) | `Move to…` | One "…" character, never three dots (the only `...` in a visible string found) |
| `"Cards cannot be moved into that group."` | `Cards can't be moved into that group.` | Contractions are fine and used elsewhere |
| `"Add a Date column (the + at the end of the table view), then pick it with the Date button above."` | `Add a Date column with the + at the end of the table, then pick it with the Date button above.` | Hint: one sentence, no parenthesis |

### ui/columnEditor.js

| Current text | Proposed text | Rule |
|---|---|---|
| `title: "Rename an option?"` | `Rename option` is not clearer; keep question but check confirmLabel names the action ("Rename"). Verify only. | Confirm button names the action |
| `` ` Could not load the databases.` `` | `Could not load the databases. Close this dialog and open it again.` | Errors: what to do |
| `" Source removed: the relation this column mirrored is gone. You can delete this column."` | `The relation this column mirrored was removed. You can delete this column.` | Plain words |

### ui/blockMenu.js and ui/blockEditor (menu items: see last section)

| Current text | Proposed text | Rule |
|---|---|---|
| `"Text color"`, `"Background color"`, `"Block color"` (visible `cp-title` and aria-labels) | `Text colour`, `Background colour`, `Block colour` | UK spelling |
| `aria-label: "Accent color"` (appearance.js) | `Accent colour` | UK spelling |

### ui/blockTypes.js, ui/blockRefs.js, ui/dbMenus.js

| Current text | Proposed text | Rule |
|---|---|---|
| `"Enter an http(s) URL."` | `Enter a URL starting with http:// or https://.` | Plain words |
| `` `Could not copy automatically. The reference is: ${text}` `` / `The link is: ${text}` | `Could not copy it. Copy it from here: ${text}` | Errors: what to do |

### adapters/ (errors that reach the user)

| Current text | Proposed text | Rule |
|---|---|---|
| `"No main storage location."` | `No main storage location is set. Connect a folder first.` | Errors: what + what to do |
| `"Unknown storage location."` (x4 in folder.js) | `That storage location no longer exists. Reload the page and try again.` | Errors |
| `"No folder chosen."` | `No folder was chosen. Pick a folder to continue.` | Errors |
| `"Bad token key."` (oauth.js) | `Sign-in data was damaged. Sign in again.` | Never expose internal wording |
| `"The sign-in request was damaged."` (x4) | `The sign-in request was damaged. Try signing in again.` | Errors: what to do |
| `"Invalid key file."` / `"Invalid PIN."` (crypto.js) | `That isn't a valid key file. Choose the key file you saved.` / `That PIN is not right. Check it and try again.` | Errors; "Invalid" is a code word |
| `"this page is not running inside a Claude artifact"`, `"private storage needs a signed-in identity"`, `"browser storage is blocked here"` | start with a capital and end with a full stop; `Browser storage is blocked here. Allow site data for this page and reload.` | Sentence case + what to do |
| `"Not an encrypted record."` / `"Not an encrypted file."` | `This file isn't encrypted, so it can't be unlocked.` | Plain words |
| `"Couldn't verify ${path} after writing it; the original was put back."` | OK in tone; add what to do: `…the original was put back. Try Sync again.` | Errors |

### ui/dbGraph.js, ui/dbGroups.js (hints)

| Current text | Proposed text | Rule |
|---|---|---|
| `"Tip: add a Relation column to draw links between rows. Without one, the graph shows the rows only."` | `Add a Relation column to draw links between rows. Without one, the graph shows rows only.` | Hint: drop "Tip:" |
| `"The graph could not be drawn: ${e.message}"` | `Could not draw the graph. ${e.message}` | Errors: what then detail |
| `"Each column: id (keep it so values survive), name (letters, digits and _, not starting with a digit, unique: formulas use it), label ..."` | Split into a short list or two sentences; currently one very long hint | Hints: one sentence, two at most |
| `"These nodes cannot be linked."` | `These nodes can't be linked.` | Contractions |

### Menu labels: apply after reorg

| Current text | Proposed text | Rule |
|---|---|---|
| `label: "Color"` (blockMenu, with hint "Text, background") | `Colour…` (opens a picker) | UK spelling; opens a picker so end in "…" |
| `label: "Unsync (make independent copy)"` | `Make independent copy` or `Unsync block` | Short, verb first, two or three words |
| `label: "Move to Archive"` (dialog button) | keep; pair with `Move to Trash` | Consistent |
| `label: "Row height"` and `"Row height…"`; `"Column width"` and `"Column width…"` (dbView / dbCols both forms exist) | Use one form per kind: submenu `Row height:` vs dialog item `Row height…` | Submenus end in ":"; dialog items end in "…" |
| `label: "Clear sort"` (dbView) vs `"Clear sorting"` (dbOptions) | `Clear sorting` in both | Consistency |
| `label: "Layout settings"` vs `"Layout…"` | `Layout…` | Consistency |
| `label: "Export this view as CSV"` | `Export view as CSV…` | Shorter; opens a save dialog |
| `label: "Reset widths"` | `Reset column widths` | Clearer |
| `label: "Reset all"` (Settings button, appearance.js) | `Reset Appearance` (Appearance tab only, done in 0.4.1) | Settings buttons are Title Case |
| `title: "Move to..."` | `Move to…` | Single "…" |

### Patterns (for "Known breaks")

1. Toasts without a trailing full stop: about 12 in js/*.js and ui a–d (Copied, Page duplicated, Update available, moved to trash, Row added from template…).
2. Raw `e.message` shown as the whole toast: about 15 sites (`toast(e.message, "error")`), and many adapter errors say what happened but not what to do (about 25 `throw new Error` strings).
3. US spelling in visible text: "color" in about 5 visible labels or aria-labels (Color, Text color, Background color, Block color, Accent color).
4. Key forms inconsistent: "Ctrl+C" vs "Ctrl/Cmd+C" in about 3 places (aiAccess toast, dbSheet hint, blockEditor toast).
5. Case and punctuation drift: "AI Access" vs "AI access" dialog title, "Clear sort" vs "Clear sorting", "Move to..." three dots, "Delete" button that actually moves to Trash; about 6 total.

## Part B: ui/ e–p, ui/plugins/


Exact strings are quoted as in source (grep-able). Most files in scope are already clean (UK spelling, no "!", "…" mostly one character, no three-dot strings in user text).

### propsPanel.js

| Current text | Proposed text | Rule |
|---|---|---|
| `confirmDialog(\`Make "${prop.name}" page-only? …`, { title: "Make page-only" })` (no confirmLabel, so the button reads **Delete**) | add `confirmLabel: "Make page-only"` | confirm button names the action; default Delete only for deletions |
| `confirmDialog(\`Delete the property "${prop.name}" and its value on this page?\`, { title: "Delete property" })` | add `confirmLabel: "Delete property"` (and for "Delete shared property": `confirmLabel: "Delete from all pages"`, matching the menu item) | confirm names the action |
| `Linked pages (shared by some pages)` / `Repo-wide (every page in this repository)` / `"Repo-wide"` mark / `"repo-wide"` in the delete confirm | being renamed to Linked / Global by another agent. Make sure the delete-confirm text `${prop.scope === "linked" ? "linked" : "repo-wide"}` and the mark `Linked with ${members(prop.id)} pages` are included in that rename | consistency (not a new name) |
| `Linked with ${members(prop.id)} pages` | `Linked with ${n} page${n === 1 ? "" : "s"}` | correct plural |
| `placeholder: "Status, Due date, Tags…"` | `"For example Status, Due date or Tags"` (it is a placeholder, not a truncation) | "…" reads as "and more" in an input; say it plainly |

### propsShare.js

| Current text | Proposed text | Rule |
|---|---|---|
| `["break", "Break", "Independent copies: each page keeps its own property, edits do not follow."]` and `["unique", "Unique (linked)", "Linked: renaming or changing the property on one page changes it on all linked pages. Values stay per page."]` | One pair used in the dialog, README_INSTRUCTION and CHANGELOG: **Unique (linked)** / **Break (independent)**. Hints: "Each page keeps its own copy. Edits on one page do not change the others." and "Renaming or changing the property on one page changes it on every linked page. Values stay per page." Changelog line should then say "Unique (linked)" and "Break (independent)" instead of "Duplicate Property Unique / Break". | consistent labels; hints one sentence |
| `This page has properties. How should the copy get them? Repo-wide properties stay repo-wide either way, and values are copied.` | `This page has properties. Choose how the copy gets them. Global properties stay Global either way, and values are copied.` (Global = pending rename) | imperative over question; pending rename |
| `title: \`Copy "${propName}" to pages\`` | `Copy "${propName}" to pages` is fine; **but** the primary button `Copy` should read `Copy Property` | dialog buttons name the action (low priority; "Copy" is generic and allowed, optional) |
| `h("p", { class: "hint" }, "No pages.")` | `No pages match.` | empty state says what is missing |

### pageView.js (non-menu text; menu labels are in the last section)

| Current text | Proposed text | Rule |
|---|---|---|
| `toast("Page duplicated")` | `Page duplicated.` | toasts end with a full stop |
| `toast("Pinned as a callout block")` | `Pinned as a callout block.` | full stop |
| `toast("Restored into its row")` | `Restored into its row.` | full stop |
| `toast(\`"${page.title \|\| "Untitled"}" restored\`)` | `"…" restored.` | full stop |
| `toast(\`"${page.title \|\| "Untitled"}" moved to trash\`)` | `"…" moved to trash.` | full stop |
| `toast(\`"${page.title \|\| "Untitled"}" archived\`, "info", { action: … "Undo"` | `"…" archived.` | full stop |
| `"Shown in the sidebar again"` (the "Hidden from the sidebar. It still opens by link and search." half is fine) | `Shown in the sidebar again.` | full stop |
| `toast(target.template ? "No longer a template" : "Marked as a template: it is listed under Templates in the sidebar.")` | `No longer a template.` / `Marked as a template. It is listed under Templates in the sidebar.` | full stop; one sentence per idea (no colon) |
| `confirmDialog("Delete this row permanently?", { title: "Delete row" })` | `Delete "${title}" permanently? This can't be undone.` with `confirmLabel: "Delete row"` | say what happens and whether undoable; confirm names the action |
| `title: "Repository name (identifier). Rename… changes it"` | `Repository name. Use Rename… to change it` | tooltip: one plain phrase; avoid jargon "identifier" in tooltip (do not add text about property identifiers, this is the repo name) |
| `title: "Click to add a block at the end"` | `Add a block at the end` | tooltip names the control |

### Toasts without a full stop (other files)

| Current text | Proposed text | Rule |
|---|---|---|
| `toast("Link to box copied")` (flowBlock.js) | `Link to box copied.` | full stop |
| `toast(clean ? "Graph appearance saved" : "Graph appearance reset")` (graphView.js) | `Graph appearance saved.` / `Graph appearance reset.` | full stop |
| `` `${clean.length} graph rule${…} saved` `` / `"Graph rules cleared"` (graphView.js) | add trailing `.` to both | full stop |
| `` `Group "${g.name}" created` `` / `` `Group "${group.name}" deleted` `` / `` `${rules.length} automatic callout rule${…} saved for "${group.name}"` `` / `"Automatic callouts removed"` (groupsUi.js) | add trailing `.` to all four | full stop |
| `toast("LaTeX copied")` / `toast("Copy is not available here", "error")` (mathUi.js) | `LaTeX copied.` / `Could not copy. Select the LaTeX and copy it yourself.` | full stop; errors say what to do |
| `` toast(`Exported ${f.name}${note}`) `` (exportUi.js) | `Exported ${f.name}.${note}` | full stop before the note |
| `` toast(`Could not copy automatically. It is: ${text}`, "error") `` (pageRefs.js) | `Could not copy it. Select and copy it yourself: ${text}` | error: what happened + what to do |

### jsonTypeEditor.js

| Current text | Proposed text | Rule |
|---|---|---|
| hint starting `String, bool, int, float; ranges int(0..10), float(..1.5); choices …` (one 100+ word run-on) | Split into 2 short hints: `Types: String, bool, int, float, Array[T], Dictionary{key: T}, Dictionary[T], A \| B or a shared type @Name.` and `Ranges and choices: int(0..10), ("a", "b"). Renaming a key asks first; values that do not match are kept and flagged.` Put the full list in the user guide | hints one or two sentences |
| `placeholder: "Optional: a name, to reuse this type in other columns"` | `Name, to reuse this type in other columns (optional)` | placeholder not a sentence with colon |
| `"aria-label": "Save as library type named"` | `Library type name` | aria-label names the control |

### imageBlock.js / plugins/images.js

| Current text | Proposed text | Rule |
|---|---|---|
| `Uploads are shrunk to fit. In Claude artifacts only uploaded images display; pictures from other websites are blocked.` | `Uploads are shrunk to fit.` (the artifact note is outdated now that the app is hosted on Pages; keep only if the artifact adapter is still supported, then say: `In Claude artifacts, only uploaded images display.`) | outdated; one sentence |
| `Sizes use px, em or rem (a bare number is px) or the name of a repository constant. Leave empty for automatic. Uploads are shrunk to about 150 KB.` | `Sizes use px, em or rem, or a repository constant name. A bare number means px; leave empty for automatic.` (drop the upload note, it is shown elsewhere) | hints at most two sentences |
| `toast("Enter an http(s) image URL.", "error")` | `That is not a valid image URL. Enter an address that starts with http:// or https://.` | what happened + what to do |
| `toast("The original file could not be kept in this browser; the page keeps the shrunk picture.", "info")` | `The original file could not be saved here, so the page keeps the smaller picture.` | plain words |

### exportMulti.js / exportUi.js

| Current text | Proposed text | Rule |
|---|---|---|
| `h("li", { class: "hint" }, "No results")` | `No results.` (or `No pages or databases match.`) | empty state, full stop |
| `placeholder: "Search pages and databases"` | `Search pages and databases…` | other search placeholders end in "…" (graphView, linkPicker, terms): make consistent |
| `placeholder: "Search pages"` (propsShare.js), `"Search pages…"` (linkPicker) | use "…" everywhere or nowhere (recommend with "…") | consistency |
| `title: "Tokens: {title}, {view}, {date} and {time}. The extension is added for you; names that repeat get (2), (3)…"` | `Use {title}, {view}, {date} and {time}. The extension is added for you, and repeated names get (2), (3)…` | plain words |
| `Folder: ${state.dir.name}. Files with the same name are overwritten.` | `Saving to ${state.dir.name}. Files with the same name are replaced.` | plain words, matches "Replace" |

### lock.js, layout.js, misc

| Current text | Proposed text | Rule |
|---|---|---|
| `title: "Open sidebar (Ctrl+\\)"` (layout.js; code accepts Cmd too) | `Open sidebar (Ctrl/Cmd+\\)` | keys form used in sidebar search tooltip |
| `"Forgot PIN? Reset this browser"` (lock.js) | `Forgot PIN? Reset this browser…` if it opens a confirm; otherwise fine | opens a dialog: "…" |
| `"No custom icons yet. Add them from the repository menu: Icons…"` (emoji.js) | `No custom icons yet. Add them from the repository's ⋯ menu → Other: → Icons…` (check path after reorg: Icons… is under the repository "Other" group) | docs menu path form |
| `toast("Folder access was refused, so a ZIP is downloaded instead.")` (exportMulti.js) | `Folder access was refused, so a ZIP file was downloaded instead.` | tense |

### Menu labels: apply after reorg

pageView.js menus are being reorganised; wording only, no structure advice.

| Current text | Proposed text | Rule |
|---|---|---|
| `label: "Add a property"` | `Add property…` if it opens a panel; else `Add property` | verb first, short; "…" if a dialog opens |
| `label: "Local graph"` with hint "close" | `Show local graph` / checked state; hint is a verb while others are states | consistent toggle wording |
| `label: "Template for:"` with `New pages` item (check/minus icon) | `Template for:` → items `Pages` / `Rows` (hint already says "rows" or "pages") | clarity |
| `label: "Remove from this page"`, `"Delete from all pages"` (propsPanel.js) | fine; align the shared-delete confirm title with the item: `Delete from all pages` | consistency |
| `{ header: true, label: "Original source" }` / `"View of an existing source"` (newMenu.js) | `New source` / `View of an existing source` or `New:` / `View of:`. "Original source" is database jargon | plain words |

### Patterns

1. Toasts without a trailing full stop: about 21 across pageView (7), groupsUi (4), graphView (4), mathUi (2), flowBlock, exportUi, feedback.
2. `confirmDialog` without `confirmLabel` for non-deletes: 1 clear case (propsPanel "Make page-only"); 3 more deletes could name the object ("Delete property", "Delete row") instead of default "Delete".
3. Hints longer than two sentences or with semicolon/colon run-ons: jsonTypeEditor (1 big), plugins/images, numberSettings log-scale hint, exportMulti folder hint (4).
4. Errors that say only what happened (not what to do): pageRefs copy fail, mathUi copy fail, imageBlock URL error, exportMulti folder fail (4).
5. Inconsistent "…" on search placeholders ("Search pages" vs "Search pages…") and shortcut keys ("Ctrl+\\" vs "Ctrl/Cmd+K"): about 6.

## Part C: ui/ r–z, blocks/, graph/, flow/, chart/, plot/, math/, pdf/


Scope read against `work/design/writing.md`. Confirm dialogs in these files all pass a `confirmLabel` (no "Are you sure?" or default-Delete misuse found). No US spelling, exclamation marks or three-dot ellipses found in visible strings. Items marked (menu) are repeated in the last section.

### ui/security.js

| Current text | Proposed text | Rule |
|---|---|---|
| `toast(mode === "remove" ? "PIN removed" : ... : "PIN changed")` (strings "PIN removed", "PIN changed") | "PIN removed.", "PIN changed." (the "PIN set. The app now locks on this device." branch already has a stop) | Toasts end with a full stop |
| `title: locked ? "Reset This Browser" : "Reset Local Cache"`, `"Encrypt Storage"`, `"Turn Off Encryption"`, `"Encrypt Browser Copy"`, `"Decrypt Browser Copy"`, `"Recovery Key"` (modal titles) | "Reset this browser", "Reset local cache", "Encrypt storage", "Turn off encryption", "Encrypt browser copy", "Decrypt browser copy", "Recovery key". Keep Title Case on the buttons that open them (Settings buttons). | Dialog titles are sentence case |
| `Set a PIN first (Settings → Security). Encrypted storage needs a PIN on this device.` | "Set a PIN first under Settings → Security: encrypted storage needs one on this device." (one sentence) | Toasts one sentence |
| `This location was encrypted with a different key than this browser uses. Turn encryption off on one of them first.` | "This location uses a different encryption key from this browser. Turn encryption off on one of them, then try again." (two sentences is fine for an error, but "them" is unclear) | Errors: what happened, then what to do |
| `Browser copy encryption stopped: ${e.message}` | "Browser copy encryption stopped. ${e.message} Unlock the app and try again." | Errors say what to do |
| `Set a PIN first: encryption needs it.` | "Set a PIN first. Encryption needs it." | Hints are plain sentences (colon splice) |

### ui/vaultUi.js

| Current text | Proposed text | Rule |
|---|---|---|
| Modal titles `"New Folder"`, `"Change Folder"`, `"Make Main"`, `"Remove Main Location"`, `"Remove Backup"`, `"Restore Backup"`, `"Storage"` ok | "New folder", "Change folder", "Make main", "Remove main location", "Remove backup", "Restore backup" (buttons stay Title Case: "New Folder", "Use Folder", "Sign In") | Dialog titles sentence case |
| `Change folder failed: that Google Drive location was removed meanwhile. Nothing was changed.` | "Could not change the folder: that Google Drive location was removed. Nothing was changed." | Errors; "meanwhile" is vague |
| `Change folder failed: this location's settings couldn't be read.` | "Could not change the folder: this location's settings couldn't be read. Remove the location and add it again." | Errors say what to do |
| `` `${label} failed: ${e?.message ?? e}` `` / `` `${label} failed: ${e.message}` `` | "Could not ${label.toLowerCase()}. ${message}" (keeps raw text after the plain sentence) | Never lead with the raw exception |
| `` `Wait ${coolLeft()} s before the next Pull or Push.` `` | "Wait ${n} s, then Pull or Push again." | Errors: say what to do (minor) |
| `` `${w.path} is too large (...) for "${w.location}" and wasn't copied there. It is kept in this browser.` `` | Fine content; add what to do: "... It stays in this browser. Make the file smaller to sync it." | Errors say what to do |

### ui/workspaceViews.js

| Current text | Proposed text | Rule |
|---|---|---|
| `toast("Restored")` (two places), `"Restored into its row"` | "Page restored.", "Restored into its row." | Toasts: past tense, full stop, name the thing |
| `` `Deleted ${n} page${n === 1 ? "" : "s"}` `` | "Deleted ${n} page(s)." with plural logic and a full stop | Toasts end with a full stop |
| `` `"${p.title || "Untitled"}" moved to trash` `` | "Moved "X" to trash." (or keep subject first) with full stop | Toasts end with a full stop |
| `Permanently delete everything in the trash?` | "Permanently delete ${n} pages in the trash? This can't be undone." | Say what will happen and whether it can be undone |
| `Permanently delete "X"?` | "Permanently delete "X"? This can't be undone." | Same |

### ui/structuredEditor.js

| Current text | Proposed text | Rule |
|---|---|---|
| `Fields make a line a block of named values, like “Issue: X \| Customer \| Y”. A field is defined once here and any line can use it (values stay with the field when it is ...` (long hint) | Cut to two sentences: "Fields give a line named values, like “Issue: X \| Customer \| Y”. Define a field once and any line can use it." | Hints: one sentence, two at most |
| `The cell holds text made of lines like “Thing: Apple. \| Bee. \| Cow.”. Set up the lines it may have and what each item must be.` | "Each line looks like “Thing: Apple. \| Bee. \| Cow.”. Set which lines are allowed and what each item must be." | Hint clarity (stray “.”. punctuation) |
| `title: "Remove this field (its values are dropped the next time a value is saved)"` | "Remove field" (put the warning in the section hint) | Tooltips: short, no parenthetical |
| `title: "Remove this line"` / `"Remove this ${header} line"`; aria `"Remove line"` | "Remove line" | Tooltips name the control, short |
| `"Add Terms, or whole Term groups, as choices"` | "Add terms or term groups as choices" | Case consistency (Terms elsewhere lower case in running text) |
| `(Extend)` placeholder and `"(Extend) add an item"` | Unclear jargon; consider "More items" | Plain words (only if "Extend" is not documented) |

### ui/typesPanel.js

| Current text | Proposed text | Rule |
|---|---|---|
| `Words: String, bool, int(0..10), float, ("a", "b"), Array[…], Dictionary{key: type}, any, join alternatives with \|. Another type: @Name. Renaming a key asks before any va...` | Split into a short hint ("Write a type as text, for example String or Array[int]. Reference another type with @Name.") and move the syntax list to the user guide | Hints one or two sentences |
| `Types are shared by every Custom (JSON) column of this repository. Edit one here and all linked columns follow; values keep working through renames because they are stored by i...` | "Every Custom (JSON) column in this repository can use these types. Editing a type updates all columns that use it." | Hints: say what changes, not how it works |
| `` `Saved ${t.name}` `` and `` `Saved ${t.name}; ${n} removed entr(y/ies) dropped from the values.` `` | "Saved ${t.name}." and "Saved ${t.name}. Removed ${n} ${entry/entries} from the values." | Toasts: full stop, no semicolon |
| `Waiting for the columns to load` (title) | "Loading columns…" or "Columns are still loading" | Tooltip clarity |

### ui/valueEditors.js

| Current text | Proposed text | Rule |
|---|---|---|
| `throw new Error("Keys cannot be empty")` | "Keys cannot be empty. Type a key or remove the row." | Errors say what to do; end with full stop |
| `` `Duplicate key "${e.key}"` `` | "“${key}” is used twice. Give each key a different name." | Errors say what to do |
| `Strict: these keys are fixed and each value is typed.` / `Loose: add any keys; values can be text, number or checkbox.` | "Keys are fixed. Each value has a type." / "Add any keys. Values can be text, numbers or checkboxes." | Hints: sentences, plain words |
| `Empty: the cell will be cleared.` | "Empty. Saving clears the cell." | Hint |
| `Pick a shape` / flag `does not match any shape` | "Choose a shape" / "Does not match any shape" | Consistency ("Choose" is used elsewhere) |

### ui/repoSettings.js and ui/termsPanel.js

| Current text | Proposed text | Rule |
|---|---|---|
| `That is the most constants a repository can hold.` / `...statuses...` / `...terms...` (3 toasts) | "A repository can hold up to ${MAX} constants. Delete one first." (same for statuses, terms) | Errors say what to do; states the limit |
| `e?.message \|\| "Could not save."` | "Could not save. Check the values and try again." | Errors say what to do |
| `Use an emoji or pick a Lucide icon.` | "Use an emoji or choose an icon." | Say what it does, not how built (no library names) |
| `would loop` (hint on a group member) | "Would create a loop" | Hints are sentences, not fragments |
| `Optional, e.g. stat` / `Optional, e.g. STN` | "Optional, for example stat" | Plain words |
| `` `${count} chip${...} on pages use it and its branches and will show “Not found” once deleted.` `` | "${count} chip(s) use it and its branches. They show “Not found” once deleted." | Short sentences, one idea each |

### ui/recordPreview.js, relationEditors.js, rowIcon.js, tableBlock.js, viewBlock.js, sizing.js

| Current text | Proposed text | Rule |
|---|---|---|
| tableBlock toast `` `Removed the last ${isRows ? "rows" : "columns"}.` `` | "Removed ${n} ${rows/columns} from the end." (give the number) | Toasts name what happened |
| viewBlock `Convert custom view to a source view…` (menu) | "Convert to source view…" | Menu items short (menu) |
| viewBlock `Open the page with the table` (menu) | "Open table page" | Menu items short (menu) |
| rowIcon `toast(e.message, "error")` | Prefix a plain message: "Could not change the icon. ${e.message}" | Never show only the raw exception |
| sizing hint `Use px, em or rem. A bare number means px. Leave empty for automatic.` | "Use px, em or rem. A plain number means px. Leave empty for automatic." | Plain words ("bare" is odd) |

### ui/sidebar.js (non-menu)

| Current text | Proposed text | Rule |
|---|---|---|
| `Clear the sort to reorder by hand` (toast, "info") | "Clear the sort to reorder by hand." | Toasts end with a full stop |
| `No pages. Add them from a page's menu (Groups).` (group empty state) | "No pages yet. Open a page's menu and choose Group to add it." (check the final menu name after the reorg) | Empty states say how to add |
| `No repository yet. Use ⋯ › Repository › New repository.` | "No repository yet. Open ⋯ → Repository → New repository…" (use → and the exact label) | Docs path style, exact label |
| `To install: open your browser menu and choose Install app (Chrome, Edge) or Add to Dock (Safari on Mac), or Add to Home screen on Android. Firefox on desktop can't install web apps; the app works fine in a tab.` | Shorten: "Install from your browser menu: Install app (Chrome, Edge), Add to Dock (Safari) or Add to Home screen (Android). Firefox on desktop can't install it, but it works in a tab." | Calm, short |

### blocks/, graph/, flow/, chart/, plot/, math/, pdf/ (user-facing errors and notes)

| Current text | Proposed text | Rule |
|---|---|---|
| flow `Not understood (expected: A -> B: label, or A [shape]: text)` | "Line not understood. Use A -> B: label, or A [shape]: text." | Errors: what happened, what to do |
| flow `Unknown option "…"` | "Unknown option "…". Remove it or check the spelling." | Errors say what to do |
| chart `Database not found` / `View not found` | "Database not found. It may have been deleted or moved." / "View not found. Choose another view." | Errors say what to do |
| chart `This column has no numbers (use Count by value for categories)` | "This column has no numbers. Use Count by value for categories." | Errors: sentence, not parenthesis |
| chart `The formula gives no numbers` | "The formula returns no numbers. Check it and try again." | Errors say what to do |
| chart note `Ignored: …` | "Ignored (not numbers): …" | Clarity |
| graph `Choose two different nodes` | OK. `${label} cannot start from a row of X` -> "${label} cannot start from a row of X. Choose another row." | Errors say what to do |
| pdf notes (`Small print: a wide table was set at 7 pt to fit the page`, `A block could not be laid out and was skipped`, `Some images are shown as placeholders (...)`, `Charts, plots, ... are shown as labelled placeholders`, `N characters outside the PDF standard fonts (WinAnsi) shown as "?"`) | Add full stops; drop "WinAnsi": "N characters this PDF can't show were replaced with “?”." | Plain words, full stops |
| pdf `Page not found.` / `Database not found.` (with full stop) vs chart without | Pick one: no stop for labels, stop for sentences. Use stops when it is a full message. | Consistency |
| pdf/raster `Image export is not available here (no canvas).` | "Image export isn't available in this browser." | Plain words, no internals |

### Menu labels: apply after reorg

| Current text | Proposed text | Rule |
|---|---|---|
| sidebar `Show:` items `File Name`, `File ID`, `Hidden Files`, `Print Mode` | "File name", "File ID", "Hidden files", "Print mode" | Menu items sentence case (4 items) |
| sidebar header `Sorted by (1 first)` | "Sort order" (the numbers show priority) or "Sorted by (first = top)" | Known; headers short |
| sidebar `Remove 1. Name` (label `` `Remove ${i + 1}. ${SORT_LABELS[s.key]}` ``) | "Remove ${name} from sort" | Menu items, verb first |
| sidebar `Clear sort (Manual)` | "Clear sort" with hint "Manual" | Short labels |
| sidebar page menu `Rename` vs repo submenu `Rename…` | Use "Rename…" in both if both open a dialog (page rename is inline: keep "Rename" there, and add "…" only where a dialog opens). Pick per behaviour. | "…" only for dialogs |
| sidebar `Data source (on)` | "Use as data source" (checked state) | Menu items verb first, no state in label |
| vaultUi `Export · Denotation backup` / `Export · Markdown` headers, `JSON file`, `ZIP file (Denotation)`, `ZIP file (Markdown)` | "Export as:" style: "Export as JSON", "Export as ZIP", "Export as Markdown ZIP" | Verb first |
| viewBlock `Convert custom view to a source view…`, `Open the page with the table` | see above | Short labels |
| sidebar group empty state `(Groups)` | Confirm the menu item name after reorg | Outdated risk |

### Patterns

1. Toasts without a full stop (about 8: PIN removed/changed, Restored x2, Deleted n pages, moved to trash, Clear the sort..., Saved X).
2. Dialog titles in Title Case (about 13 in security.js and vaultUi.js) where the rule says sentence case.
3. Errors that state a limit or failure but not what to do (about 14: "That is the most … can hold" x3, "Could not save.", "Keys cannot be empty", "Duplicate key", chart/flow/graph errors).
4. Long or technical hints (structuredEditor x2, typesPanel x2, vaultUi encryption copy), and fragments used as hints ("would loop", "Optional, e.g.").
5. Menu items in Title Case or with state in the label (Show: items x4, "Data source (on)", "Clear sort (Manual)", "Sorted by (1 first)").


### Button / menu case: pending 035 files

Rule: buttons are Title Case, menus and select options are Sentence case. These labels sit in files another agent was editing; change them once those are free. Also update `README_INSTRUCTION.md` (bold labels) and the e2e scripts that match the text (marked "test").

| File | Current | Proposed | Notes |
|---|---|---|---|
| graph/list.js:65 | `Remove link` (button text) | `Remove Link` | |
| ui/autoCalloutsUi.js:37 | ` Pin as block` | ` Pin as Block` | |
| ui/autoCalloutsUi.js:100 | ` Add rule` | ` Add Rule` | test: `e2e/links.cjs:183` |
| ui/columnEditor.js:614 | ` Add key` | ` Add Key` | |
| ui/columnEditor.js:921 | ` Choose an icon` | ` Choose an Icon` | docs line 530; test: `e2e/coldesc.cjs:24` |
| ui/columnEditor.js:670, 675 | `Delete column` (button and `confirmLabel`) | `Delete Column` | |
| ui/columnEditor.js:774 | `confirmLabel: "Remove column"` | `Remove Column` | |
| ui/columnEditor.js:834 | `Clear from rows` / `Clear and save` | `Clear From Rows` / `Clear and Save` | |
| ui/columnEditor.js:835 | `Keep as custom values` | `Keep as Custom Values` | |
| ui/emoji.js:45 | `Show more` | `Show More` | |
| ui/emoji.js:87 | ` Upload image…` | ` Upload Image…` | docs line 168 |
| ui/emoji.js:132 | `Apply colour` | `Apply Colour` | |
| ui/emoji.js:133 | `Remove icon` | `Remove Icon` | |
| ui/findReplace.js:69 | `Replace all` | `Replace All` | |
| ui/groupsUi.js:55 | `confirmLabel: "Delete group"` | `Delete Group` | the menu item at line 128 stays sentence case |
| ui/massProps.js:218 | `Choose icon and colour…` | `Choose Icon and Colour…` | |
| ui/propsPanel.js:108 | ` Choose an icon` | ` Choose an Icon` | |
| ui/propsPanel.js:458 | ` Add a property` | ` Add a Property` | |

## Answers (owner, 2026-11-30)
1. Dialog titles: sentence case (buttons Title Case, menus and dropdowns sentence case).
2. Duplicate modes: **Linked** / **Unlinked**. "Unlinked" is used only in this choice; a regular property is just "Property".
3. Raw errors: a plain lead-in and a next step, with the raw message kept after it.
