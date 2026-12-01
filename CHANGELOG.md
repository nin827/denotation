# Changelog

## 0.4.1 (2026-12-01)

0.4 was never released on its own, so everything since 0.3.1 is in this version.

**Storage and sync**

- **Sidebar footer** always says whether your changes are saved: saved (with when), changes waiting (and when the next push is), pushing, pulling, paused, locked or stopped, plus a backups line. Tap it to open Storage. With no main location it says pages are saved in this browser only.
- **Repository folders are named by the repository's name** (for example `my_notes/`), not its title. Changing the label never moves the folder. Folders written by earlier versions move once, automatically, on the first sync; your own copies are left alone. Update every device together.
- **Make Main** checks the location first and changes nothing if it can't be reached, waits for a running copy, and the new main shows "last synced never" until it really syncs.
- **Back Up Now** shows "Copying to "X"…" until done and then "Copied to "X"."; backups no longer rewrite every record on each copy, and a backup changed outside the app is repaired by Back Up Now. **Restore Backup** says it is reading the backup first.
- **Try Again** on a location in error; retries are visible in the row and the footer.
- **Cloud requests** (Google Drive, OneDrive) give up after about a minute with a clear message instead of waiting forever.
- **Pull** and **Push** stay clickable during the 30-second cooldown and say how long is left. Connecting a main says how many items were loaded and saved.
- **⋯ → Storage…** opens the Storage dialog directly.

**Pages**

- **Select several pages:** Ctrl/Cmd+click toggles, Shift+click picks a range, and on touch use **Select** in the page menu. A bar offers **Move to…**, **Archive**, **Move to Trash** and **Clear**.
- **Move to trash** is the same everywhere and always offers **Undo**. Several pages ask once and count sub-pages.
- The page menu item is **Rename…**.

**Blocks**

- **Select several blocks:** Shift+click or Ctrl/Cmd+click a handle (or **Select** in the block menu). A bar offers **Delete**, **Duplicate**, **Copy**, **Cut** and **Clear**; dragging one handle moves them all.
- **Undo for deleted and cut blocks:** a toast with **Undo**, or Ctrl/Cmd+Z.
- **Columns:** one **Columns** entry in the slash menu (`/columns 3` for three), **Column count:** and **Remove columns…** in the block menu (the blocks stay), a dashed outline while editing, and a block dropped into a column's empty space goes to its end.

**Settings and databases**

- **Heading space** now defaults to 8 px (a saved 4 moves to 8 once).
- **Reset Appearance** (Appearance tab) replaces **Reset All** and offers Undo.
- **Export** stays disabled until you add something. Importing a file that isn't a Denotation backup says so.
- An empty Board offers **Choose a Group…**; deleting a row or column says it can't be undone.
- The empty page icon **—** shows on hover or focus (always on touch); the sidebar open button has a background.

**Starter workspace**

- A new workspace starts with a **Getting started** repository: **Welcome**, **Try this**, four guide pages (Writing basics, Links and references, Maths, graphs and charts, Using databases), People, Projects and Tasks databases (30 rows each, with relations, rollups, formulas and many views), a Column type demo, sample terms and statuses, page templates (Meeting notes, Weekly review, Project brief) and a Tasks row template, and the groups Start here and Reference.
- **⋯ → Repository: → Add example pages** adds another copy as a new repository (`getting_started_2` and so on) and opens its Welcome page. It never changes existing pages.

**Editor**

- Typing `{{= 1+2}}` or `{{date:2026-12-01}}` just works. Typing `{{` and pausing for about half a second opens the **Insert database value** picker.
- ```` ```js ```` then Space or Enter makes a code block in that language. Exact slash names come first in the menu.
- Esc on a new inline chip (including a function graph, whose button now reads **Insert**) discards it. Cancelling a picker opened from the slash menu removes the typed `/query`.
- A blocked link (`javascript:`, `data:`) shows as plain text. A synced block copies as its content's text.
- Right-click or long-press on a table of contents, breadcrumb or image caption opens the block menu. **Random order** is a checked item. A block whose settings fail to load says so.
- Columns show a dashed outline, dividers have a taller clickable row, chart blocks scroll in their own box on phones, and table-of-contents entries and captions wrap.

**Files and safety**

- A damaged file in a storage location is never written over. It is skipped and named in Storage with its reason ("1 file couldn't be read and was left as it is: … Fix or remove it; it syncs again after that."); files that couldn't be copied are listed too.
- A damaged `denotation.json` stops sync with "denotation.json can't be read … Nothing was changed; fix or remove that file and sync again." (app and AI connector). A damaged `permissions.json` is never rewritten. Files may start with a byte order mark.
- Import results list skipped files with reasons ("Skipped: path (reason); …"). Records nested deeper than 512 levels are refused. CSV import allows 1,000 columns at most. ZIP errors name the damaged entry. Markdown, front-matter and CSV import no longer freeze on hostile input.
- **Markdown export and import:** toggles export as `<details><summary>` and import back as toggles; callouts export as `> [!NOTE]` (GitHub alert types import as callouts); a heading with blocks inside is a folded `<details>`; a table of contents is a nested list; code fences are longer than any backtick run inside; captions are escaped; a picture without an attachment is `[image: caption]`; an unsafe bookmark link is plain text. Pivot tables, breadcrumbs and graphs are not exported, and blocks inside plain paragraphs or list items come back as ordinary blocks.
- Page-property inputs are named by their label for screen readers.

**Fixes**

- Settings → About now shows the right version.

### Earlier in 0.4

- **Sidebar page menu** (right-click) is shorter: Add sub-page, then Rename / Duplicate / favourite, a **Move:** submenu (up, down, **Move to:**), rarely used items under **Other:** (ID, Hide from sidebar, Archive, AI access…, repository settings, Data source) and Move to trash last. **Open in new tab** in the installed app.
- **Tabs in the installed app:** an installed window gets its own tab strip (Ctrl/Cmd+click or middle-click opens a new tab, Ctrl+Page Down / Up switches, tabs are remembered). Nothing changes in a browser tab.
- **Page ID and alias:** right-click a page (or page ⋯) → **ID** to copy its ID or set a short **alias** (copy-only ID and reference, the alias always editable). Type `@@alias` (or the ID, or the title with `_` for spaces) and a space to link the page; `x@@alias` makes a hidden link.
- **Shared page properties:** a property can be **Only this page** (default), **Linked** (some pages share it) or **Global** (every page in the repository). Renaming, retyping or editing options on one page changes it everywhere; each page keeps its own value.
- **Duplicate** asks how to copy properties: **Linked** (stays linked to the original) or **Unlinked** (independent, the default); values are copied either way. A property's menu has **Copy to pages…** with the same choice.
- **Custom icons:** a repository keeps its own SVG or PNG icons (**Icons…** in the repository menu, with a short guide); they show in every icon picker and take any colour.
- **Icon colours** everywhere an icon is picked: pages, rows, columns, select options, callouts and page properties.
- **Inline and block icons:** `/icon` puts a coloured icon in text, or a large one on its own line with size and alignment.
- **Groups:** put pages in groups (sidebar **Groups**), then **Modify properties…**, **Find and replace…** or **Automatic callouts…** for the whole group; **Folder:** does the same for a page and its sub-pages; graph rules can match a group.
- **Page properties** get an optional **Label** and an **Icon**; duplicate names get a warning sign. A page without an icon shows a faint **—** you can click to add one.
- **Names are lowercase identifiers** for columns, databases, repositories, page properties and aliases; capitals become lowercase as you type, and older names were converted once (formulas, templates and rules follow). Page properties now have a **Name** and an optional **Label**, like columns.
- **Modify properties…** (set, remove, rename, retype, icon) and **Find and replace…** (titles, page text, property values, with preview and Undo) for a group or a folder.
- **Key column = primary key:** ticking Key column sets the database's primary key; composite keys are checked as a combination; key checks ignore capitals unless the column is **Case-sensitive**.
- **Emoji tab** in every icon picker; picked emoji show as themselves. Uploaded PNG icons are traced into sharp vector shapes. A missing custom icon shows a magenta and black checkerboard.
- **Tidier menus and dialogs:** regrouped menus, sentence-case menus and dialog titles, Title Case buttons, clearer error messages (what failed and what to do), 40 px touch targets, and a calmer column editor (type settings grouped, Two-way aligned, no stray "null").

## 0.3.1 (2026-11-30)

- **Key columns:** mark a text or number column as a key; blank and duplicate values are marked red with an icon.
- **Sidebar:** stackable **Sort:** (Name, Date created, Date modified, Type) and **Show: File Name / File ID**. **Show:** opens on click like the other submenus. The footer drops the backup count and shows the sync state on its own line.
- **Graph rules** are compact (two rows per rule, colour menu) and set a node size; the top-most matching rule wins. **Node Size Scaling:** Fixed / Link Count / Letter Count; a rule or page size replaces the scaling. Node **shapes** (circle, square, diamond, triangle, ring) by rule or per page. The Graph opens on the current repository (`#graph-all` = whole workspace).
- **Settings** keeps one size on every tab and scrolls inside; buttons name their action in Title Case (**Set PIN Lock**, **Encrypt Storage**, **Reset Local Cache**, **Encrypt Browser Copy**).
- **Graph: database rows and relations:** rows join their database, relation columns draw dashed edges with a legend and a **Relations** toggle, a database's local graph shows its rows, large databases are capped (1,500 rows, Show more). A database's lines to its rows don't count toward Link Count size.
- **Page ⋯ menu** is shorter: **Database:**, **Graph:** and **Display:** submenus; **Database:** is also in the database toolbar ⋯.
- **Large databases:** opening a 20,000-row database is about twice as fast and editing a cell no longer recomputes every row (only row-local formulas and rollups of the edited rows).
- **Check for Updates** no longer hangs: it shows each step (checking, downloading, saving, restarting), gives up on a stalled check after 15 s, waits at most 10 s for the sync push before restarting, and reloads even if the browser never signals the switch.
- **Linked from** titles follow the Long titles setting (marquee or wrap); hints say to type `@` to link a page.

## 0.3 (2026-11-30)

- **Two-way relations:** a relation column's **Two-way** switch adds a read-only back-reference column in the related database, listing the rows that link to it (computed, never stored; works in filters, sorts, rollups, LOOKUP, exports and the AI connector).
- **Graph view** for databases: rows as nodes (colour and size from columns), edges from up to 2 one-way relations or 1 two-way relation, extra **Sources** to compare, and **Link mode** to link rows by dragging an arrow (tap-tap on touch, keyboard through the node list).
- Relations and databases: live **Preview** in the rollup editor, **+ New row** in the relation picker, **Alt+Shift+F / Alt+Shift+S** for Filter / Sort, and **Show toolbar labels**.
- **Formulas:** `#column.<col>` (a whole column as an array), `#row.<db>.<row>` (a row as a dictionary) and `#row.<db>.<row>.<col>`; rows by id or **primary key** (composite `[a|b]`); new FILTER, UNIQUE, RANK, MATCH, SORT, JOIN. Databases get an identifier **name** besides their label (**Rename…**, **Primary key…**). Existing formulas give the same results as before.
- **Linked JSON types:** a per-repository type library (**⋯ → Repository → Types…**), columns link to a type, values keep internal ids so renaming or reordering keys never loses data; names everywhere you read them.
- **Terms and references:** `!@` opens the page picker, pasted references become chips, Term **level** sorts, Term **domains** (`@#term.<domain>:<name>`), `@#column…` and `@#page…` references, and `#self` for this page.
- **Settings** grouped into Appearance, Privacy, Storage & sync, AI and About. Sidebar: Favourites and Templates fold, and pages can be dragged to reorder or nest (Move up / Move down on touch and keyboard).
- Renames now also follow into view-block filters, graph style rules, formula text comparisons, automatic callout rules and inline `value()`.
- **Storage folders:** one folder per repository (named by its title), with image **originals** kept in `files/` (plus a details file each); old folders move over on the first sync, checked before anything old is removed. Google Drive takes files up to 25 MB. Markdown export writes originals to `attachments/`. Listing a database's rows in this browser is about 20× faster. Your own copies of a repository folder (e.g. "Notes backup") are left alone: never read as live data, never changed or removed.
- This browser's copy of the workspace now lives in IndexedDB instead of localStorage, so large workspaces (tens of MB) fit; existing data moves over by itself on the next start.
- Folders on this computer get **Change folder…** in Storage, like Google Drive locations.
- Fixed: **Reset local cache** in one tab could be undone by another open tab (locked or not) writing its old data back; other tabs now stop saving and reload.
- Fixed: a stray word "null" in Settings → Security (no PIN set) and in a page's AI access dialog (folder connected).
- **Number columns**: range (minimum / maximum, out-of-range values flagged or refused; existing ones never changed), display format (decimals, prefix, suffix, thousands separator) and visuals (ring, bar, icons, 2- or 3-step colour; linear or logarithmic scale with a chosen base; each end fixed, column min / max or the range).
- Formulas: **FORMATNUMBER(number, [decimals], [prefix], [suffix], [thousands])** only changes the display: the value stays a number (arithmetic, lookups, rollups, sorting and filtering use it as is); as the outermost call with constant format arguments, the cell shows it formatted like a Number column. Exports and AI access give the raw number.
- **`#self` in formula columns** means this row: `#self.Col` / `#self.[Col name]` read a column like `[Col]`, `#self.id` is the row id, `#self.title` (and bare `#self`) the row title; a real column called id or title wins. Rollup columns accept an optional **formula** using `#self` (the function is optional when a formula is set); renaming a column updates references inside rollup formulas.
- Fixed: renaming a select or choice option no longer loses data. Rows, option colours and icons, pair rules, view filters (linked views too) and row templates follow the rename; unclear changes ask "Was X renamed to Y?"; removed options still in use offer Keep as custom value or Clear; stricter choice settings warn before clearing values. Structured "One of a list" choices and page-property options follow renames too.
- Repository **home page** is editable like any page, with a **Contents** section (Cards / List / Hidden, above or below). Repositories have a **name** (identifier, unique) separate from their **label**; Rename… edits both; the AI connector shows both and accepts either.
- Settings → Font: the recommended fonts show in two columns on wide screens.
- Accent colours are plain hues (0–345° every 15°, 80% saturation and value), the same in every mode; text on accent buttons switches to dark for light hues.
- Export window: compact item rows with scrolling titles, fixed-width view / format / **Rename** controls (Rename opens a small prompt with a placeholder example, Confirm / Cancel; accent when renamed; empty reverts to the pattern; a typed extension isn't doubled), grey placeholders everywhere; Custom *Databases as* picks one format; **Individually** output (separate downloads, for more than one file), fewer hint lines, margins in mm, px or in.
- **Print setup** is shared per repository (paper size, orientation, colour, margins; saved when the Export window closes), with **Temporarily Unlink Print Setup** for one-off exports; Print… and Print Mode follow it.
- Export: **real PDF files** made in house (several pages and databases at once; databases as tables of the chosen view) and **PNG** page images (Image size, Save as JPG, Compression), per-item file name and format, **Custom** formats for mixed pages and databases, one options panel per format, Markdown shown as **MD**, CSV greyed out for pages only; **Print…** keeps the browser print.
- **Export** is one window: an item list (pages and databases, a view per database), several CSV / Markdown files at once into a remembered folder or a ZIP, and presets that save the whole set for one-click repeats. **Manage: → Export…**; new `{view}` file-name token.
- AI connector: new `get_reference`, `get_links`, `evaluate_formula` and `export` tools (mass export as Markdown, JSON or CSV, inline in pages or to a new folder outside the workspace); `read_page` shows chips as readable text (`raw: true` for the stored tokens), page metadata (icon, dates, hidden, favourite, template), database views and full column settings (`details`) and shown values (`valuesAs: "text"`). Fix: formulas the connector recomputes now see repository constants.
- **Hidden pages**: Hide from sidebar / Show in sidebar (page menu); hidden pages still open by link, search and graph. ⋯ → **Show:** with checkboxes **Hidden Files** and **Print Mode** (clean reading view; browser printing matches). **Favourites** is its own section at the very top of the sidebar.
- Menu entries that open a submenu end with ":"; **Import / Export** is now **Manage:**.
- Columns have a separate **name** (the identifier formulas use: letters, digits and `_`) and **label** (display text). Existing free-text names are converted automatically to snake_case and formulas follow; CSV and Markdown use labels; the AI connector shows both and accepts either. Renaming a column now also updates LOOKUPs in other databases, row templates and rules.
- **Row icons in database views**: shown in the title column of Table and Sheet (with a faint — placeholder to add one) and on board, gallery and list cards; set or remove them without opening the row.
- Column type names are consistent (sentence case) in the column dialog: Text, Number, Checkbox, Date, Select, Choice, Relation, Rollup, Dictionary, Array, Custom (JSON), Structured, Formula.
- Page properties: **Multi-select** is renamed **Choice**, matching database columns (stored data unchanged).
- Left-over Google Drive / OneDrive sign-ins from closed tabs or abandoned sign-ins are cleaned up at start.

## 0.2 (2026-11-29)

- The repository's constants / statuses / terms dialog is now titled **Reference**, with tabs **Constant**, **Status** and **Term**.
- Import / Export menu regrouped: *Export · Denotation backup* (JSON file, ZIP file (Denotation), ZIP file with password…, Folder (Denotation)…), *Export · Markdown* (ZIP file (Markdown), Folder (Markdown)…), then *Import* (File…, Folder…).
- Terms: any Term can be a group (nested and mixed members, loops refused) with a level 0–9; definitions can mention other Terms with `@`; Structured "Import Terms…" offers groups (as one choice, members, or all terms inside).
- `!@@page[.alias]` embeds a page or block (`x!@@` without a graph edge); an embed that would show itself appears as raw text. `@#term.<Name>.description|name` shows a Term's current definition or name (`@#` is reserved for technical data).
- Sidebar: the repository is no longer a row; its pages sit at the top level, and its actions (Open, Rename, Constants, Statuses, Terms, graph) are in ⋯ → Repository. New setting **Long titles**: Marquee (default) or Wrap onto 1–4 lines, cut off after.
- Structured column set-up is more compact (header and its end on one row, Separator / Contents and Fewest / Most side by side, ticks in one row). List choices can be imported from Terms: all, a group by name, a group's terms, or single terms.
- Column icons can have a colour (12 block colours, or Grey = black or white with the theme). The column dialog no longer overflows sideways; the Display note is a small grey line under the dropdown.
- Theme value **Variable** is renamed **Adapt** and now follows the device's light/dark setting instead of the time of day.
- Structured cells are edited as text with blanks: each line reads `Header: blank | blank`, with pick lists, a Term picker (coloured chip), + to add items and lines (once-only lines greyed out); "Edit as text" is still there.
- Select options can have a colour and an icon, with a Formatted / Plain switch; Terms in Structured columns show as coloured chips (or plain text, per column). Fix: saving a new Select column right after typing its options could miss the click.
- Every dropdown takes a custom value: **(Custom)** is always the last entry. Choice columns accept custom text and numbers by default (can be set to only the listed options).
- Structured columns: block lines made of shared named fields (defined once per column, reusable by several lines) with an optional **(Extend)** for further open items; values are kept per field id.
- Columns can have an icon, shown in table and sheet headers and on row pages.
- Choice columns can accept custom text and/or numbers, and `@` / `@@` page references (stored by page id, shown as @Title or another page property).
- CSV export of Structured columns: as text (default) or raw JSON, optionally with internal IDs.
- New **Structured** column type: lines with a fixed header and separated items (`**Thing**: Apple. | Bee.`), stored as data (lines and Terms by internal id, so renames never break values) and shown as text with highlighted headers; configurable header end (`:` by default), separators, required / repeating lines, item counts, duplicates and item types (text, number, whole number with range, list of choices, Terms).
- JSON editor with syntax colours (Edit columns as JSON, raw tab of JSON cells): Tab indent, Format button.
- Columns can have a description (basic Markdown, links included): an info button in the header and text under the property on row pages.
- Export… on any page, row or database: PDF (paper size, orientation, paper colour, margins), regular Markdown and CSV, with a saved file name template and export presets. The sidebar redraw skips rebuilding its tree when nothing changed.
- Workspace menu is shorter: Export and Import share one "Import / Export" entry; Storage and AI access moved into Settings (Storage and access).
- Sidebar: it shows one repository, picked from ⋯ → Repository (new repositories are made there too). The lock setting is gone: a hidden sidebar slides in when you point at the left edge, and the pin icon (or the top-left button) keeps it open.
- Blocks can have an alias besides their id (block menu: the ID entry opens a dialog to view or copy the ID and set the alias); `@pageId.blockIdOrAlias` in text links to that block. `@@name` searches pages and writes the page id; `@@page.alias[.child]` and hidden `x@@page.alias` (no spaces; `@@.alias` = this page) work like `[[` / `x[[`: a blue `@` chip, counted as a page link.
- Multi-select is now called **Choice**: optional maximum number of choices, and restricted or allowed option pairs (blocked options are greyed out in the picker). Stored data is unchanged.
- Formulas: `LOOKUP([Relation], "Column")` lists a column's values from the related rows.
- Sidebar: the "Denotation" name is gone; the workspace menu is regrouped (Settings, Graph/Archive/Trash, storage, AI/Feedback/Install/Lock).
- Database toolbar: Filter, Sort, Group and Properties are icon buttons with count badges; Layout, Row height and CSV moved into a "…" menu.

## 0.1 (2026-11-27)

- Locking (Lock now, idle lock, setting or changing the PIN) locks every open tab; removing the PIN opens them again.
- Settings → Privacy → Linked images: Load automatically or Click to load.

- Math, graph and chart editors open next to their chip on desktop (bottom sheet on phones).

- Formulas and graphs: `^` binds tighter than unary minus and is right-associative (`-2^2` = -4, `2^3^2` = 512).
  Formulas that relied on the old reading change value.

- Security: Content-Security-Policy on the app and the redirect page; cloud sign-in tokens are encrypted with the
  PIN (cloud sync pauses while locked); PIN records with an out-of-range iteration count are rejected.

- Search finds constant values, status labels, page-chip titles and term text. Markdown export resolves constants and
  statuses correctly, also from row pages. Changing a constant refreshes its databases' formulas in the background.
- Sheet group label rows stay visible when scrolling; freezing no longer freezes extra columns when a group is collapsed.
- Chips pointing at a table column keep working when other columns are inserted or deleted.
- Sync: a location in the error state is retried automatically; adding the same cloud folder twice is refused.

Added: inline charts (sparkline, mini bar, pie, progress) and a chart block, fed by numbers, a database column or a
formula, updating live, with an editor.

Added: function graphs (block and inline chip) with an editor, drawn from the sandboxed formula engine; formulas gain
trigonometry (SIN, COS, TAN, ATAN2, …).

Added: inline math and math blocks (KaTeX, vendored for offline use) with an editor (live preview, symbol palette)
and Markdown `$` / `$$` export and import.

Added: Flowchart block (`/flowchart`) with automatic layouts (flow, cycle, tree, row, grid), 8 shapes, colours, a
quick text syntax, an edit dialog and Markdown export/import; box Fill colour, labels kept off boxes, grid connections
routed around boxes, and links to a single box.

Fixes from the fuzz tests:
- Security: url properties drop `javascript:` links hidden with tabs or control characters; imported term colours
  can't inject CSS (terms are cleaned when read); CSV export neutralises spreadsheet formulas.
- Pages nested more than 100 levels under a trashed or archived page now count as trashed or archived; AI
  permissions apply at any depth and fail closed.
- One corrupt record no longer stops the workspace loading; corrupt or oversized ZIP entries fail cleanly; key files
  with absurd iteration counts are refused; search tolerates malformed properties.
- No more slow-downs on unmatched `*`, `_`, `**` or unterminated `{{img:`; emphasis inside inline tokens or code spans
  no longer breaks them; paragraphs starting with `#`, `-`, `1.` or `>` survive a Markdown round trip; embeds that
  fan out are capped (5 levels, 2000 expansions); odd imported blocks, graph rules and sizes no longer crash; formula
  hardening (own-key access, wildcard matching, `REPT` cap, large `MIN`/`MAX`).
- Blocks nested more than 100 levels deep move up a level instead of crashing (text and order kept).
- Sync: copies with the same stamp but different content now converge (merge picks the same winner on every
  device; Push / Pull overwrite them). CSV import keeps a carriage return inside a quoted cell.

First marked version. Highlights:
- Pages, sub-pages, repositories, blocks, Markdown shortcuts, page properties, templates, callout presets,
  automatic callouts, Archive and Trash.
- Databases with table, sheet, board, list, gallery, calendar, feed, chart and dashboard views; formulas, custom JSON
  columns, column groups and display modes, view blocks and data sources.
- Inline chips: database values, dates, presets, constants, pages, statuses, checkboxes and inline formulas.
- Storage: browser (local cache), folders (main + backups), Google Drive and OneDrive (awaiting client IDs),
  optional encryption with a PIN and recovery key, password ZIP exports.
- Installable PWA with offline use; AI access through the local MCP connector.
- Links (`[[`, hidden `x[[`), embeds (`![[`), backlinks, global/local graph and graph block.
- Terms with categories and branches; table and image sizing; inline images.
- Install app in the workspace ⋯ menu (browser dialog or how-to); the repository root forwards to the app, so
  GitHub Pages works from a branch or from the Actions workflow.
- Block settings (table, image, code, pivot, record preview, view, graph, bookmark) live in the right-click /
  long-press block menu; the ≡ handle shows only on the selected line and sits out in the margin; equal text margins.
