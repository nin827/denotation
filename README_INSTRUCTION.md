# Denotation — User Guide

This guide covers everything from opening Denotation for the first time to building your own databases. For a short introduction, see the [README](README.md).

Denotation is a personal workspace that runs entirely in your browser: pages made of blocks, databases with many kinds of views, formulas, and a few tools to keep it all tidy. There is no account and no server.

**Contents**

1. [Running Denotation](#1-running-denotation)
2. [Finding your way around](#2-finding-your-way-around)
3. [Writing pages](#3-writing-pages)
4. [Databases](#4-databases)
5. [Formulas](#5-formulas)
6. [Feedback](#6-feedback)
7. [Your data](#7-your-data)
8. [Appearance](#8-appearance)
9. [Keyboard shortcuts](#9-keyboard-shortcuts)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. Running Denotation

### A. Run it on your computer

You need Node.js (for `npm`) and Python 3 (it acts as a tiny web server).

1. Open a terminal in the project folder.
2. Run:

   ```
   npm start
   ```

3. Open **http://localhost:8080** in your browser.

To stop it, press Ctrl+C in the terminal. Your pages stay in the browser and will be there next time.

> **Open it over `http://`, not as a file.** Double-clicking `source/app/index.html` will not work, because browsers refuse to run the app's code straight from a folder. Always use the address above.

> **Keep the same address.** Your workspace belongs to one exact address, port included. If you open `http://localhost:8080` one day and `http://127.0.0.1:8080` the next, each one looks like a brand new, empty workspace. Pick one and stick with it.

### B. Install it as an app

Denotation is published on GitHub Pages (`https://<user>.github.io/<repo>/`; the repository root forwards to the app in `source/app/`), so you can use it straight from the web address, with nothing to install and no account.

- **Try it first.** Just open the address and use it in a tab; installing is optional and keeps the same data.
- **Install.** Open **⋯ → Install app**. Where the browser allows it (Chrome, Edge, Android) its install dialog opens; otherwise it tells you where to find install in your browser menu. **⋯ → Settings → About** shows the same, plus the version. On iPhone and iPad, tap **Share → Add to Home Screen**. An installed app has its own window and icon.
- **Tabs in the installed app.** An installed window has no browser tabs, so Denotation shows its own tab strip at the top. Clicking a link or page replaces the current tab; **Ctrl/Cmd+click** or **middle-click** opens it in a new tab. **+** opens a new tab on the repository, **×** or middle-click closes one (the last tab stays), and **Ctrl+Page Down / Page Up** switches. Open tabs are remembered. In a normal browser tab there is no strip (use the browser's tabs).
- **Offline.** After the first visit the whole app is saved on your device, so it opens and works with no connection. Your data stays on your device (or in the folder you chose) either way.
- **Updates.** When a new version is published, an **Update available · Reload** message appears. Pending edits are saved first, then the app reloads on the new version. Nothing changes until you tap Reload. To check straight away, open **Settings → About → Check for updates**: if there's a newer version it saves your work, updates and reloads; otherwise it says you're on the latest version (this needs a connection).
- **Keeping your data.** The app asks the browser to keep its data. Safari may still clear it after about 7 days without use unless the app is added to the Home Screen.

### C. Inside a Claude artifact

If the app is opened as a Claude artifact, it saves your workspace to Claude's own storage instead of your browser. The sidebar footer always says where your data is going (see [section 7](#7-your-data)).

---

## 2. Finding your way around

### The sidebar

The sidebar is on the left. From top to bottom:

| Part | What it does |
|---|---|
| **New** button | Opens a menu to create a page, database, sheet, or a database from a CSV file |
| Search icon | Opens quick find |
| Pin icon | Keep the sidebar open (on a wide screen). When it is already pinned the icon hides the sidebar instead. On a phone it just closes the sidebar |
| **⋯** (workspace menu) | Everything that applies to the whole workspace: **Settings** (sections: [Appearance](#8-appearance), Privacy, Storage & sync, AI, About), **[Feedback](#6-feedback)**, **Trash**, **Archive**, **Repository ▸** (pick which repository the sidebar shows, or create one; it also holds the current repository's **Open**, **Rename…**, **Constants…**, **Statuses…**, **Terms…**, **Types…**, **Repository graph** and **AI access…**. The repository itself is not a row in the sidebar: its pages and databases sit at the top level), **Install app**, **Import / Export ▸** and, when a main storage location is connected, **Pull** / **Push**. **Storage…** and **AI access…** are in **Settings → Storage & sync** and **Settings → AI** |
| **Favourites** | Pages you starred (only shown when you have some). Folds; the fold is remembered |
| The repository | The repository you picked (**⋯ → Repository**), with its pages nested underneath. Opening a page in another repository switches to it |
| Footer | Where your data is stored (this browser, or the connected folder) |

On a wide screen the sidebar is pinned open by default. Click the **pin icon** at its top to hide it; it then slides in over the page whenever you move the pointer to the left edge of the window and slides away when you leave. Clicking the small button at the top left while it is hidden (or the pin icon while it is showing) pins it open again. On a phone or tablet the small button at the top left slides the sidebar in as an overlay; tap outside it or pick a page to close it. **Ctrl/Cmd + \\** also shows and hides the sidebar.

### Export (PDF, Markdown, CSV)

There is one **Export** window. **⋯ Page options → Export…** opens it with the open page, row or database; **⋯ → Manage: → Export…** opens it empty.

- **Items** (top): **+ Add** pages and databases (several allowed, the same database twice too); for each database pick a view (its filters, sort and visible columns) or *(All rows and columns)*; × removes an item. Items whose page was deleted are skipped with a note.
- Items are compact rows; long titles scroll, and the view, format and Rename controls keep a fixed width. **Rename** opens a small prompt for that item's file name (the grey placeholder shows an example such as `Intro_{date}`; tokens `{title}`, `{view}`, `{date}`, `{time}` work; the extension is added for you): **Confirm** (Enter) or **Cancel** (Esc). Confirming an empty name goes back to the File name pattern. A renamed item shows an accent **Renamed** button with a check; hover it to see the name. Each item also has its own **format** (*Default* = the export-wide choice, or PDF / MD / CSV / PNG; CSV only for databases).
- Formats: **PDF** (a real .pdf made by the app), **MD** (one Markdown file per page or database), **CSV** (one file per database, column labels as headers; greyed out when only pages are chosen) and **PNG** (one image per paper page, numbered when there are several). **Print…** (shown when the open page is the only item) uses the browser's print dialog instead, for the closest match to the screen.
- **Custom**: when the items include both pages and databases, it replaces the format buttons: *Pages as* PDF, MD or PNG; *Databases as* PDF, MD, CSV or PNG (one each).
- Format settings show below in one panel, only for the formats that will be produced: **Paper** (size, orientation, margins in mm, px or in (type `0.5in` or `12px` in a field to convert), paper colour; used by PDF and PNG), **Image** (Image size 1× / 2× / 3×, **Save as JPG** (JPEG files instead of PNG), **Compression** for JPEG quality, greyed out until Save as JPG is ticked), **MD** and **CSV**.
- **Print setup** (paper size, orientation, paper colour, margins) belongs to the repository: every export in it shares it, and changes in the Paper group are saved when the Export window closes. Tick **Temporarily Unlink Print Setup** to change the paper for this export only. Presets keep paper settings only when saved while unlinked (applying one ticks Unlink). **Print…** and Print Mode use the repository's page size and paper colour.
- PDF and PNG use the standard PDF fonts: Western European text is fine, other scripts (CJK, emoji, Greek, Cyrillic) show as "?". Charts, graphs, flowcharts, pivot tables, previews and images other than JPEG / simple PNG show as labelled boxes; math shows its source.
- File name tokens: `{title}`, `{view}`, `{date}`, `{time}`; names that repeat get (2), (3)….
- **Output** (several items): a **Folder** you choose (Chrome / Edge; remembered per preset; files of the same name are replaced; your storage folder is refused), a **ZIP download**, or **Individually** (each file as its own download, handy for giving several files to an AI tool at once; needs more than one file; your browser may ask to allow multiple downloads). Presets keep the choice.
- **Presets** also save the items, views and output, so a saved preset is a one-click repeatable export. Presets are kept in this browser.

The options per format:

**⋯ Page options → Export…** opens a dialog for the open page, row or database:

- **PDF**: choose **paper size** (A3, A4, A5, Letter, Legal), **orientation**, **paper colour** and the four **margins** (mm). It opens your browser's print dialog; pick **Save as PDF**. The paper colour and the text colour that goes with it replace the current theme in the print, and the sidebar and toolbars are left out. If your browser leaves the colour out, turn on "Background graphics" in its print dialog.
- **Markdown**: regular Markdown, with no `[[wiki links]]` or app-specific chips: links to other pages become their titles, embeds and values become their text, block references become `@alias`. Optionally keep the page properties as front matter. A database exports as a table.
- **CSV**: for databases (every column and row) and for pages that contain a table; choose comma, semicolon or tab, and whether to add the byte order mark Excel likes. When the database has Structured columns you also choose how they are written: **As text** (default, like the table shows them) or **As raw JSON**, with a toggle **Include internal IDs** (with it the file holds the stored form, line and Term ids included, for backups and re-import; without it lines and Terms are named).
- **File name**: a template such as `{date} {title}` (`{title}`, `{date}`, `{time}`); the extension is added. For PDF the name is what your browser proposes.
- **Presets**: type a name and **Save as preset** to keep the current paper, margins, colour, file name and format; pick one from **Preset** to apply it, or delete it with the bin button. The last options you used are remembered too. Presets and options are stored in this browser only.

### On a phone or tablet

Denotation works on phones and tablets too:
- The sidebar slides in over the page: the button at the top left opens it, and tapping outside closes it. (Locking it open only applies on wide screens.)
- **Long-press** a page in the sidebar for its menu (the same as right-click).
- Tap a block (or long-press it) and use its **≡ handle** for its options, including **Move up** and **Move down**.
- On a board, each card has a **Move to…** button. In a sheet, tap a selected cell again to edit it.
- Dialogs open as sheets from the bottom of the screen, above the keyboard.
- On iPhone and iPad, **Share → Add to Home Screen** gives the best experience.

Folders and storage locations need Chrome or Edge on a computer. On a phone, use ZIP export and import to move your workspace.

### Repositories, pages and databases

- A **repository** is a top-level container, like a notebook or a project folder. A new workspace starts with one called "My repository", holding a welcome page and a small example database.
- A **page** holds blocks of content. Pages can contain **sub-pages**, as deep as you like. Click the small arrow beside a name to fold or unfold what is inside.
- A **database** holds rows of structured data. See [section 4](#4-databases).
- Click a repository's name to open its **home page**. It is a normal page: write blocks at the top. Below them, **Contents** lists its pages and databases with **New page**, **New database** and a **More** menu. Change how it shows from the page's ⋯ menu → **Contents:** (Cards, List or Hidden; Above or Below the page text). Icon, cover, Full width, Small text and Lock page work as on any page.
- A repository has a **label** (its title, shown everywhere) and a **name** (an identifier: letters, digits and `_`, unique among repositories), shown small under the title. Change both with **Rename…** (page ⋯ menu, sidebar menu, or workspace menu → Repository). Changing the label never changes the name. Existing repositories got a name made from their label once.

Create something new with the **New** button in the sidebar. It adds to the repository you are currently in. The menu offers:

- **Page**
- **Database** and **Sheet** (listed under *Original source*)
- **Database from CSV…**
- **From template…** (makes a new page from one of your [templates](#templates))
- **Database view of…** and **Sheet view of…** (listed under *View of an existing source*, see [linked views](#linked-views))

Create a new repository from **⋯ → Repository → New repository…**.

### The page menu (right-click, long-press or Shift+F10)

Every item in the sidebar has its own menu:

- **Desktop:** right-click it.
- **Phone or tablet:** press and hold it for about half a second.
- **Keyboard:** Tab to the item and press **Shift+F10** (or the Menu key). This uses your browser's standard context-menu key, so it can depend on your system.

The menu is grouped: **Add sub-page:** (or **Add page or database:** and **Graph** on a repository), plus **Open in new tab** in the installed app; **Rename**, **Duplicate** and **Add to favorites** / **Remove from favorites**; **Move:** (**Move up**, **Move down**, and **Move to:** another page); **Other:** for less common items (**ID**, **Hide from sidebar**, **Archive**, **Data source** on a database, **Constants… / Statuses… / Terms… / Types…** on a repository, **AI access…**); then **Move to trash** on its own. Click a page (or press Enter on it) to open it.

**Reorder and nest.** Pages in the tree are ordered by creation until you move one. With a mouse or pen, drag a page up or down among its siblings; drop it on the middle of another page to nest it inside. **Move up** and **Move down** in the menu do the same from the keyboard or on touch (touch has no dragging, so a long-press never starts a drag). Only the page you moved changes; the others keep their place. Repositories, favourites and templates are not reordered.

When you are on a page, the **⋯ Page options** button at the top has more: change icon, **Graph:** (Local graph, Graph appearance), **Display:** (Full width, Small text, Lock page), **Duplicate**, **Move to** another page or repository, **Export as Markdown**, **Add a property**, **Automatic callouts…**, **Template** (and **Template for ▸** on a template), **Archive** and **Move to trash**. On a database, the database settings are grouped under **Database:** (Automatic callouts, Data source, Row pages, New row template, New row from template, Rename, Primary key); the same **Database:** list is in the database toolbar's **⋯**. Beside it is a star to add the page to your favorites. You can also add an icon and a cover (a choice of eight gradients) from the top of the page.

**Image icons.** In **Add icon** / **Change icon**, choose **Upload image…** and pick a PNG, JPEG, GIF, WebP or SVG file (pages and database rows). Denotation keeps a small copy (at most 256 px, about 60 KB) and remembers the file's name, size and original resolution; hover the icon or open the picker to see them (for example `logo.png · 34 KB · 512×512`). SVGs become a picture. Choosing an emoji or built-in icon replaces the image; **Remove icon** clears it.

The breadcrumb at the top shows where you are; click any part to go back up.

### Quick find

Press **Ctrl/Cmd + K** (or click **Search**) and start typing. It searches page titles, page text, page properties and database rows. Tick **Include archived** to search the [Archive](#archive) too. Press **Enter** to open the first result, or click any result.

### Favourites

Star a page with the star at the top of the page, or choose **Add to favourites** from its menu. It then appears under **Favourites**, its own section at the very top of the sidebar, above the page tree (hidden when empty). Click its heading to fold it; the fold is remembered. Repositories cannot be favourited. A hidden page you starred still shows here.

### Hidden pages

**Hide from sidebar** (page ⋯ menu, or right-click, long-press or Shift+F10 on a sidebar row) takes a page and its sub-pages out of the sidebar tree. They still open by link, `[[` links, embeds, backlinks, Ctrl+K and the graph. A hidden page shows a **Hidden** badge under its title with an **Unhide** button; **Show in sidebar** in the menu does the same. Repositories can't be hidden.

### Show: and Sort:

⋯ → **Show:** has four checkboxes, all remembered. **File Name** and **File ID** choose what a sidebar row shows: the title, the identifier (a repository's or database's name, otherwise the page id), or both as `Title (id)`. One of the two always stays on. **Hidden Files** lists hidden pages in the sidebar, dimmed with an eye-off icon. **Print Mode** is a clean reading view: no sidebar, toolbars or editing controls, dark text on white paper at a comfortable width. Leave it with **Exit print mode** or Esc. Printing from the browser gives the same clean output.

⋯ → **Sort:** sorts the sidebar by **Name**, **Date created**, **Date modified** or **Type**. Sorts stack (up to 4): the first decides, the next breaks ties. Pick a sort again to flip its direction, **Remove** one, or **Clear sort (Manual)** to go back to your own drag order. While a sort is on, drag a page onto another to nest it; reordering by hand needs the sort cleared. Favourites follow the sort; Templates keep their order.

Menu entries that open a further list end with ":" (for example **Show:**, **Manage:** (import and export), **Move to:**, **Turn into:**).

### Trash

**Move to trash** hides a page everywhere else, but nothing is gone yet. Open **Trash** in the sidebar to:

- **Restore** a page, or
- **Delete forever** (it asks first), or
- **Empty trash** to clear everything.

Trashing a page also hides the pages inside it. Deleting a database row from its page asks for confirmation and removes it permanently, with no trash step.

### Archive

**Archive** (page menu) puts a page away without deleting it. It leaves the page tree, search and pickers, and becomes read-only. Open **Archive** from the workspace **⋯** menu to **Restore** a page (it goes back where it was, or to the top of its repository if that place is gone) or **Move to trash**. A row body archived from a database shows a link back to its row.

### Properties

Any page or database can have properties under its title: text, number, date, select, choice, checkbox, URL or a link to another page. Add one with **Add a property** (page **⋯** menu, or the link under the list). Click a property's name (or right-click it, or press Shift+F10) to edit, move or delete it. Click **Properties** to fold the list. Database rows use their columns as properties.

**Shared properties.** In **Add a property** or **Edit property**, **Shared with** sets the scope: **Only this page** (the default), **Linked pages** or **Repo-wide**. A repo-wide property shows on every page of the repository (library icon); a linked one only on the pages that share it (link icon, "Linked with N pages"). Renaming it, changing its type or editing its options on any page changes it on all of them; each page keeps its own value. A shared property's menu has **Delete from all pages**; a linked one also has **Remove from this page** and **Copy to pages…** (pick pages, then **Duplicate Property Unique** to keep them linked or **Duplicate Property Break** for independent copies; pages that already have a property with that name are skipped and listed). Turning a shared property back into **Only this page** asks first, because the other pages lose it.

**Duplicating a page with properties** asks the same question: **Duplicate Property Unique** links the copy's properties to the original's, **Duplicate Property Break** (the default) makes them independent. Values are copied either way, and repo-wide properties stay repo-wide.

**Label and icon.** **Edit property** also has an optional **Label** (shown on the page instead of the name; references, automatic callouts and templates keep using the name) and an **Icon** with a colour (Lucide or the repository's own icons; with no icon the type's icon shows). Two page properties with the same name (ignoring case), or two shared ones, get a red warning sign; a page property named like a shared one is fine.

**Page icon.** A page with no icon shows a faint **—** in front of its title (like database rows); click it to choose one.
### Groups

Put pages (and databases) into **groups** to change many at once. Right-click a page → **Groups:** ticks the groups it belongs to, or **New group…**; the workspace menu's **Repository:** submenu also has **New group…**. A page can be in several groups. Groups are listed in the sidebar under **Groups** (it folds, and the fold is remembered); right-click a group for **Rename…**, **Colour:**, **Set property…**, **Automatic callouts…** and **Delete group** (the pages stay, only the group goes).

- **Set property…** sets or removes one property on every member: **only where empty** or **overwrite**. A preview says how many pages change and which are skipped (locked pages, or a property of the same name but another type).
- **Automatic callouts…** on a group apply to every member and its sub-pages, after the page's own rules.
- **Folder:** (right-click a page → **Other:**) does the same for a page and all its sub-pages.
- In the graph, a style rule can match **Group (name)**.

### Custom icons

A repository can keep its own icons next to the Lucide set: right-click the repository → **Other:** → **Icons…** (or the workspace menu → **Repository:** → **Icons…**). Upload an **SVG** or a **PNG**, name it (lowercase letters, digits and `-`), rename or delete it. They appear under **This repository** in every icon picker and take the chosen colour like any other icon.

How to make one that works well:
- **Shape only.** The icon is used as a mask: only where it is opaque counts, and the colour comes from the picker. Draw it in one solid colour on a transparent background.
- **SVG:** a square `viewBox` (for example `0 0 24 24`) with plain shapes (`path`, `circle`, `rect`, `line`, `polyline`, `polygon`, `ellipse`, `g`). Scripts, styles, links, images and outside references are removed. Stroke icons (like Lucide) work: keep `fill="none"` and a `stroke`.
- **PNG:** square, **64×64 px** recommended (bigger ones are scaled down). Draw the shape in **solid black** (any single colour) on a **transparent** background, with no white box behind it; the colour in the file is replaced by the one you pick. Avoid soft shadows and 1 px lines, which blur when scaled.
- **Limits:** 64 icons per repository, an SVG up to 8 KB after cleaning, and about 150 KB of icon data in total.
- Renaming or deleting an icon does not update pages that use it: they show a dashed placeholder until you pick again.

**Icon colours.** Wherever you pick an icon (pages, rows, columns, select options, callouts, properties) the picker has a **Colour**: Default, the 12 block colours or Grey (black or white with the theme). Emoji and uploaded pictures keep their own colours.

### Templates

Mark a page as a template with **Template** in its **⋯** menu. It moves out of the page tree into the repository's **Templates** group in the sidebar (folded at first; the fold is remembered). **New → From template…** makes a new page with a copy of the template's blocks, properties and automatic callouts; the template itself is unchanged.

For a database, **⋯ → New row template** makes a template whose properties match the columns. **New row from template** (**⋯** menu, or **From template** next to New row) adds a row with those values and the template's body. **Template for ▸** switches a template between new pages and rows of a database. Only pages (not databases) can be templates.

---

## 3. Writing pages

### Blocks

A page is a stack of **blocks**: paragraphs, headings, lists and so on. Click anywhere in a block to write in it. Each block has a **handle** (three lines) out in the left margin. It shows on the line you are editing or last tapped, and with a mouse also on the hovered block. Text keeps an equal margin on the left and right.

- **Click the handle** for the block menu, or right-click any block (long-press on a touch screen, Shift+F10 / the Menu key while it's focused), including tables, images, code, pivot tables and database views. Every block's settings live in this menu instead of a bar on the page. While you're editing text, on links or on selected text, right-click still shows your browser's own menu. On a locked page the menu offers only view options, such as Copy code and the graph's Graph/List switch.
- **Drag the handle** to move the block, even into a column or another position in a list.

The block menu has:

- **Turn into**: change the type of the block.
- **Color**: a text colour (Default or one of 12 hues) and a background (Default, 12 hues or Grey). Grey is background only. The current choice shows a check mark, and colours adapt to light, neutral and dark mode. Older pages keep their look as closely as possible: old colour names map to the nearest hue, and old grey text becomes default.
- **Make foldable** on headings (turns it into a toggle heading).
- **Column count** on a columns block.
- **Duplicate**, **Copy**, **Cut**, **Paste below**, **Move up**, **Move down**.
- **Move to page** (sends the block to another page).
- **Copy link**, **ID: …** (shows the block's alias or ID; click it to view the ID, copy it or set an alias), **Turn into synced block**, **Delete**.
- **Block references.** Every block has an id and can also have a short **alias** (a letter, then letters, digits, `-` or `_`, up to 32; unique on its page). Type `@<pageId>.<blockId or alias>` in any text (or paste what **Copy reference** gives you) and it becomes a link that opens the page, scrolls to the block and highlights it. Or type `@@page.alias` (or `x@@page.alias` for a hidden link, like `x[[`) with no spaces, then a space (typing `@@` and a page name first opens a page search; picking a page writes `@@<pageId>` and you add `.alias`): the page is an id or its title with `_` for spaces (`@@My_Notes.intro`), and a bare `@@.alias` means the page you are on. More dots step into a block inside the previous one (`@@page.section.item`). It it turns into a chip that reads `@` plus the alias (or the start of the block's text), highlighted blue, and counts as a link to that page in backlinks and the graph. Plain `@pageId.alias` text is highlighted blue too. The alias is stored with the block in the page JSON; duplicating a block does not copy its alias.
- **Embeds with `!@@`.** `@@` is a link, `x@@` a link hidden from the graph, `!@@` shows the contents instead, and `x!@@` shows them without a graph edge. `!@@Page_Title` embeds a whole page (read-only, first 40 blocks), `!@@Page_Title.alias` one block with its children, `!@@.alias` a block on the same page (write spaces in titles as `_`). An embed that would show itself, directly or through another embed, is not drawn and appears as its typed text (`!@@Page.alias`).
- **Page aliases.** Right-click a page in the sidebar (or page **⋯**) → **ID** opens the **Page ID** dialog: the ID and the reference are copy-only (select them, or press **Copy ID**), and the **Alias** field is always there to set, change or clear (leave it empty to remove it), then **Save**. An alias follows the block-alias rule (a letter, then letters, digits, `-` or `_`, up to 32) and is unique among pages; repositories and databases use their identifier name instead, edited in the same field (or with Rename…). Type `@@alias` (or `@@<id>`, or the title with `_` for spaces) followed by a space, or leave the block, and it becomes a page link; `x@@alias` a hidden link. An unknown name stays text. A duplicated page starts without an alias.

At the very end of a page there is an empty strip: click it to add one more block at the end.

### The insert menu: type `/`

In an empty line, or after a space, type **/** and a menu of blocks appears. Keep typing to narrow it down ("/head", "/todo"). Use the arrow keys and **Enter**, or click an item.

Some blocks take a size: type `/table 4x5` for a four-row, five-column table, or `/columns 3` for three columns.

| Group | Blocks |
|---|---|
| **Basic** | Text, Heading 1 to 4, Bulleted list, Numbered list, To-do list, Toggle list, Toggle headings 1 to 4, Quote, Callout, Code, Divider |
| **Layout** | Table, 2 to 5 columns |
| **Media** | Image, Web bookmark, Block icon |
| **Advanced** | Table of contents, Breadcrumb, Pivot table, Synced block |
| **Pages** | Page, Database (a new sub-page or sub-database, linked right here) |

**Icons in text.** `/icon` → **Inline icon** puts an icon at the cursor, sized like the text, in the colour you pick (or the text colour); click it later to change or remove it. **Block icon** adds one large icon on its own line: click it to change it, and use its block menu for **Colour**, **Size** (16 to 256 px) and **Align**. Exports show the emoji or `[name]`.

### Mention a page: type `@`

Type **@** and a few letters of a page's title. Pick it from the list and a link to that page is inserted into your text. Click the link to jump there.

Type **!@** instead to open the same list and **embed** the page (its content shows inline, read-only); Esc leaves the text as typed. Pasted references (`@@page.alias`, `!@@page`, `@#…`) turn into chips right away, like typed ones.

### Markdown shortcuts

At the start of an empty paragraph, type one of these and the block changes as soon as you press the space (or the final character):

| Type | You get |
|---|---|
| `# `, `## `, `### `, `#### ` | Heading 1, 2, 3, 4 |
| `- `, `* ` or `+ ` | Bulleted list |
| `1. ` | Numbered list |
| `[] ` or `[x] ` | To-do (the second one starts checked) |
| `> ` | Toggle list |
| `" ` | Quote |
| `---`, `***` or `___` | Divider |
| ` ```js ` (three backticks, optionally a language) | Code block |

Inside text, markdown works too: `**bold**`, `*italic*` or `_italic_`, `~~strikethrough~~`, `` `code` `` and `[label](https://address)` links. While you are editing, you see the raw characters; click away and they turn into formatting. To type a special character literally, put a backslash in front of it.

You can also **paste markdown** with several lines and it becomes proper blocks. **Pasting an image** from the clipboard inserts an image block.

### Block types

**Headings, lists and to-dos.** Heading 1 to 4. To-dos have a checkbox; **Ctrl/Cmd + Enter** ticks it. Numbered lists renumber themselves.

**Toggles and nesting.** A toggle list folds away what is inside it. Press **Tab** to nest a block under the one above it, **Shift+Tab** to bring it back out. Any heading can also be made foldable from its handle menu, or by choosing a *Toggle heading* from `/`. **Ctrl/Cmd + Enter** folds or unfolds the block you are in.

**Callout.** A highlighted note with an icon. Click the icon to choose a preset (Info, Tip, Note, Success, Warning, Danger, Question, Quote), or **Custom icon…**. A custom icon or colour (handle menu → **Color**) changes only that callout; **Reset to preset** undoes it. Callouts made before presets keep their look. (There is no markdown shortcut; use `/callout`.)

**Automatic callouts.** Page **⋯ → Automatic callouts…** (on a database: **⋯ → Database: → Automatic callouts…**) sets rules such as "When Status is Draft, show Warning: Draft, not reviewed yet". Conditions: is, is not, is empty, is not empty, contains, is before, is after (dates, numbers, or "today"). Rules on a page also apply to its sub-pages; rules on a database apply to its row pages; rules on a template are copied into pages made from it. The nearest page with rules wins. Matching callouts appear at the top, marked "automatic", and change as properties change. **Pin as block** turns one into a normal callout.

**Quote.** A quoted passage. Colours work here too.

**Code.** Monospaced text, with **Language** (plain, js, ts, python, json, html, css, bash, sql, java, c, go, rust, markdown) and **Copy code** in the block menu. The language shows quietly in the top-right corner. Enter adds a new line inside it; **Ctrl/Cmd + Enter** leaves the block and starts a new paragraph below. Tab inserts two spaces.

**Table.** A grid you type straight into. Controls under the table set the number of **Rows** (up to 100) and **Columns** (up to 12), and whether the first row and first column are headers. This is a simple text table; for data you want to sort, filter or calculate, use a [database](#4-databases).

**Tables.** Right-click or long-press a cell (or press Shift+F10 in it, or use the handle) for the table menu: **Header row**, **Header column**, **Row N** (add above, add below, delete, height…, reset height), **Column N** (add left, add right, delete, width…, reset width), **Rows…** and **Columns…** for an exact size, **Reset sizes** and **Use as data source**. Row and column actions apply to the cell you opened the menu on. Headers are bold with a heavier line. Drag the right edge of a top-row cell to change a column's width, or the bottom edge of a first-column cell to change a row's height (double-click to reset). Sizes use px, em or rem; a bare number means px. A table used as a data source always reads its first row as column names.

**Columns.** Two to six side-by-side columns. Each is a mini-page of its own: drag blocks into and between them with the handle. Change the count from the block's handle menu.

**Image.** Choose **Upload image** (pictures are shrunk to fit), or paste a link with **Embed link**. Add a caption underneath. You can also paste an image straight in. If an image from another website won't load, upload the file instead.

**Image size.** The block menu has **Image size…**, **Replace image…** and **Align** (left, centre, right). Width and height take px, em or rem (a bare number is px) or the name of a repository constant, so changing that constant resizes every image that uses it. A constant must hold a number (px) or text like `20em`; otherwise the image shows at its natural size and a note says why. Width alone keeps the proportions; setting both stretches it. On the selected image, drag the right edge, bottom edge or corner (corner keeps proportions) to resize by hand.

**Inline images.** Type `/Inline image` to place a small picture inside a line of text, with a link or an upload (shrunk to about 150 KB), alt text and an optional width/height. Markdown export writes images as `![alt](src)` without size.

**Math.** Type `/Inline math` for a formula inside a line, or `/Math block` for a display equation. Click a formula (or press Enter on it) to edit: type LaTeX, watch the live preview, and use the **Symbols** palette for fractions, roots, sums, integrals, Greek letters, arrows and matrices. Esc or a click outside saves; **Cancel** restores. Mistakes show as "Math error" with the reason. Markdown export writes `$…$` and `$$ … $$`, and importing Markdown turns them back into formulas (prices like `$5` are left alone). Rendered offline with KaTeX.

**Charts.** `/Inline chart` puts a small chart in a line of text: a sparkline, mini bar, pie or progress meter. Click it (or press Enter) to edit. Feed it numbers you type, a database column (optionally through a saved view, so its filters apply; read as each row, count by value, or sum / average / min / max) or a formula. Database and formula charts update a moment after the data changes. `/Chart block` adds a larger version; its type, colour and size are in the block menu. Esc or clicking outside saves; **Cancel** discards. Progress adds up its numbers against a maximum (100 by default; for a checkbox column, ticked rows out of all rows).

**Function graph.** `/Function graph` adds a graph block; `/Inline function graph` puts a small graph in a line of text. Click it (or press Enter) to edit: write functions of `x` (for example `sin(x)`, `x^2 - 3`, `2x + 1`) using `pi`, `e`, your repository constants and formula functions such as SIN, COS, TAN, SQRT, ABS, LN, EXP and IF; set the x range and optionally the y range (empty means automatic); add labelled points. Each function has a colour and is listed as `y = …` under the graph (every second line is dashed). Gaps such as `1/x` at 0 or `tan` at its asymptotes are left open. The block menu has **Edit graph**, **Hide grid** and **Automatic y range**. `-x^2` is a downward parabola (`^` binds tighter than a leading minus).

**Flowchart** (`/flowchart`). Draws boxes and arrows. Placement is automatic; steer it from the block menu (≡ handle, right-click or long-press the chart): **Layout** (Flow, Cycle, Tree, Row, Grid), **Direction** (down, up, right, left), **Rotation** and **Turn** (cycle only) and **Spacing**. **Edit flowchart…** edits it as text or with lists of boxes and connections. Click a box for its own menu: rename, shape, colour, connect, move earlier/later, delete. Box order sets the order of siblings and around a cycle. Shapes: rect, rounded, pill, diamond, circle, parallelogram, cylinder, document; colours: the 12 hues or grey. Each box has two colours in its menu: **Outline and text colour** and **Fill** (12 hues, grey or none; quick syntax `A [blue bg=yellow]: text`). Connection labels move out of the way of boxes, and in a Grid layout connections bend around boxes. To link to a box, right-click it and choose **Copy link to box**, or type `[[Page title#box-id]]` (the id is the short name before the colon in quick syntax); opening the link scrolls to the chart and highlights the box. Limits: 200 boxes, 400 connections.

Quick text form, one line each: `A -> B: yes` (arrow with a label), `A -- B` (no arrowhead), `A <-> B` (both ends), `A -.-> B` (dashed), `A: some text` (box text), `A [diamond blue]: Ready?` (shape and colour). Lines starting with `#` or `//` are comments. Markdown export writes the chart as a fenced `flow` block, which imports back as a flowchart.

**Web bookmark.** A card showing a link: enter an address and an optional title, then **Save**. Clicking the card opens the link in a new tab; **Edit link…** is in the block menu.

**Table of contents.** A list of all the headings on the page. Click one to jump to it. It updates itself as you add headings.

**Breadcrumb.** Shows the path to this page, as a clickable trail.

**Page.** Creates a sub-page right where you are and drops a link to it. Existing pages can be linked with `@`. Links to a trashed or deleted page say so instead of vanishing.

**Database.** The same, but a new sub-database.

**Synced block.** Turn any block into a synced block from its handle menu. Edits made to it show up everywhere the same synced block is used, which makes it good for something you repeat on many pages, such as a footer or a contact box. Use **Unsync (make independent copy)** to break the connection. A synced block cannot contain itself.

**Pivot table.** A summary of a database inside your page. See below.

### Pivot tables

Insert one with `/pivot`. Then, from the block menu (right-click or long-press the block):

1. **Database:** choose which database to summarise.
2. **Rows:** choose a field to group by. (Select, checkbox, text, date, number, array and dictionary fields work.)
3. **Columns:** optional second field to split by.
4. **Value:** *Count of rows*, or pick a number column.
5. **Calculate:** when a number column is chosen, pick Sum, Average, Min or Max.

Totals for every row and column are shown, and the table updates when the database changes.

### Record preview

Show a few rows from a database right inside a page, looked up by their key.

1. Type `/Record preview` (under Advanced) and pick a database.
2. Type one or more **keys**, the values in the database's key column (the first column unless you change it). Press Enter or a comma after each. Matching ignores capitals and extra spaces.
3. Use **Preview settings…** in the block menu to choose which columns show, their order, width, wrapping, alignment and labels, and whether rows show as a **table** or as **cards** (cards are the default for a single key).

Missing keys say "No row with key …", and keys used by more than one row are marked. Click a row to open it.

**Presets** keep record previews consistent. In Preview settings, **Save as preset…** stores the current display on the database itself. Other blocks can pick it under **Use preset**, and **Edit preset** changes every block that uses it, on every page. **Detach** gives one block its own copy. Deleting a preset leaves each block with a copy of it. Changing the **primary key column** changes it for the database everywhere.

### Inline chips: database values and dates

In any text block, type `/` and choose **Database value** or **Date**, or type `{{`. For a value, pick a database, then the row's key (its primary key, the same one Record preview uses), then a column. The chip shows that cell's current value and updates when you edit the row; click it to open the row. If the database, row or column is gone, the chip says **Not found**. In edit mode you see the raw token, `{{value:<db>|<key>|<column>}}`; Backspace right after a token deletes it whole. Markdown export writes the current value as plain text; Denotation JSON keeps the token.

**Preset chips.** A preset saves a database and column (and optionally a fixed key) so you can drop in the same kind of chip quickly. To make one, type `{{`, pick a database, row and column, then choose **Save as preset…**, name it and optionally tick **Always use this key**. To use one, type `/` and pick **Preset: <name>** (then choose the key), or pick it from the Presets list after `{{`. Editing a preset (name, column, fixed key) updates every chip using it; press the pencil next to it in the `{{` picker. Deleting a preset shows how many chips use it, and those chips then show **Not found**.

### Constants

Open **⋯ → Repository → Constants…** to name values you reuse, such as `foundedyear = 2029`. Each constant has a name (letters, digits, `_` and `-`, unique in the repository), a type (text, number or date), a value and an optional format (decimals and thousands separator for numbers, short or long dates).

- In any text block, type `@` and a few letters of the name, then press Enter (or click) to insert it as a chip. Press Escape or keep typing to keep plain text.
- Change the value in the dialog and every chip updates. Renaming keeps existing chips (but formulas that use the old name show `#NAME?`). Deleting asks first and tells you how many chips use it.
- In database formulas use `foundedyear` or `const("foundedyear")`. Databases recalculate when opened.

### More inline chips

Type `/` for:

- **Page chip:** icon and live title; click to open. Also `@` then "… as chip".
- **Checkbox:** click to tick; saved in the text.
- **Status tag:** click to switch status. Edit the list with **⋯ → Repository → Statuses…** (default Todo, Doing, Done).
- **Constant.**
- **Inline formula**, for example `{{= 2030 - foundedyear}}`. It can use constants, `value("Database","Key","Column")` and `preset("Preset name","Key")`. Mistakes show a red dashed chip; hover it for the message.

Markdown export writes the resulting text (a checkbox becomes `[x]` or `[ ]`).

### Links, embeds and the graph

Type `[[` to link a page and pick it from the list. The link always shows the page's current title. Start with `x[[` for a **hidden link**, which works the same but draws no line in the graph. `![[` **embeds**: pick a page, then a heading (its section shows inline, read-only) or **Choose blocks…** (up to 12). An embed that would include itself shows a warning instead. Typing `[[Exact title]]` also works. The bottom of every page lists **Linked from**.

Open the **Graph** from the workspace **⋯** menu (it opens on the repository you are in; pick **Whole workspace** in the list for everything), or **⋯ → Repository → Repository graph**: drag to move, scroll or pinch to zoom, click to open; filter by repository or title, hide unlinked pages, or show every row of chosen databases. The **List** view is a keyboard-friendly alternative. Page **⋯ → Graph: → Local graph** shows the pages around the current one (1–3 steps); on a database it shows the database with its rows. Database rows in a graph are joined to their database by a faint line, and **relation** columns draw dashed orange lines between rows (separate from `@` links; the legend names each line, and **Relations** turns them off). Very large databases draw the first 1,500 rows; **Show more** raises the limit. `/graph` adds a graph block. Page **⋯ → Graph: → Graph appearance** sets a node's icon, colour, size and shape. **Graph → Rules…** (for one repository) styles nodes by property, for example "Status is Done → green": each rule sets an icon, a colour, a size and a shape (Circle, Square, Diamond, Triangle, Ring), and the top-most matching rule wins. **Node Size Scaling** sets the default size: **Fixed**, **Link Count** (more links, bigger) or **Letter Count** (longer title, bigger). A rule's size replaces that scaling for the nodes it matches, and a page's own size (Graph appearance) wins over everything. Markdown export writes `[[Title]]`, `x[[Title]]` and `![[Title#Heading]]`.

### Terms

A term is a named word or phrase you define once and reuse as a bold chip. Open **⋯ → Repository → Terms…** and press **Add term**. Give it text and, if you like, a short definition, a category and subcategory, a colour and an icon (a Lucide icon or an emoji, shown to the right of the text). In any text, type `@` and start the term's name, or type `/Term`, to insert it. Edit the term once and every chip updates. Hover, focus or tap a chip to read its definition (Esc closes it).

**Full name and abbreviation.** A term's Text is its full name; add an optional **Abbreviation** (up to 20 characters), for example Stun (STN). **Show terms as** in the Terms panel picks how chips, lists, structured cells and exports show terms: **Full name** (default), **Abbreviation**, or **Both** (`Stun (STN)`). Typing `@name`, `/Term` or a term name in a structured column matches either; an exact full name wins over another term's abbreviation.

**Groups and levels.** Any Term can become a group: open it in Terms, choose **Make this a group** and add members with **Add member…**. Members can be Terms or other groups, so groups can nest (@All holds @Group1 and @Group2) and mix (@Group3 holds @Group2 and @Term1A); a Term can sit in several groups, but a group can never contain itself, directly or through another group (such a choice is greyed out as "would loop"). The list shows a **Group · L2** badge and a folded list of each group's contents, and the **Show** menu filters by groups or by level. Every Term has a **Level** from 0 (default) to 9. Lower levels come first in the Terms panel and in every Term picker (`@`, `/Term`, structured cells), then by name. In a Structured column's **Import Terms…** menu a group offers *Add it as one choice*, *Add its members* and *Add all terms inside*.

**Mentions in definitions.** In a definition, type `@` and a few letters to pick another Term; it shows as a chip wherever the definition is shown. You can also just type `@Name` (a full name, abbreviation or `domain:name`): it turns into a chip when the name is complete. While you type, a name that a longer Term name continues waits (`@Credit` stays text while `Credit Limit` exists) and converts once the longer name is done, on punctuation, or when you leave the field. A mentioned Term's own definition is never expanded.

**Domains.** A Term can have a **Domain** (letters, digits, `_` and `-`, up to 32), so two Terms can share a name in different domains. Write `domain:name` to pick one. A name with no domain matches a Term without a domain first, then the only Term of that name in any domain; two such Terms need the domain.

**Technical references (`@#`).** `@#` is reserved for technical data. Each reference is stored by id, shows the current value and follows renames. Names are not case-sensitive. Unknown names and other `@#` kinds stay as typed.

| Type | Shows |
|---|---|
| `@#term.<Term>.description` or `.name` | A Term's definition or name. With a domain: `@#term.<domain>:<Term>.description`. The Term must be in the page's repository |
| `@#column.<Column>.description`, `.name` or `.label` | A column of this page's database. `name` is the identifier, `label` the display label |
| `@#column.<Database>.<Column>.…` | The same for a column of another database (by its name or label) |
| `@#page.<Page>.<property>` | A page property's value |

Use `#self` for the current page: `@@#self.alias` is a block reference to this page, `@#page.#self.Status` a property of it, and `@#column.#self.<Column>.…` the database you are in. `#self` does not work for page properties on a row page (a row has no page properties). The older `@@.alias` still works. A reference whose column or page is gone shows **Not found**.

**Categories** group terms in the dialog (category, then subcategory). Under *Category colour and icon* you can give a category a default colour and icon; its terms use them unless they set their own.

**Branches.** A term can be a branch of another: Long Branch and Short Branch under Branch. Use a term's **⋯** menu → **Add branch**, or pick "Branch of" in its editor. Branches take their parent's colour, icon and category unless they set their own, and appear indented under it. Their card says "Branch of Branch" and shows the parent's definition too. A branch can't have its own branches. When you delete a term that has branches, you choose to delete them too or keep them as ordinary terms. The delete prompt shows how many chips use the term. Markdown export writes a term chip as its bold text and drops the definition.

### Locking a page

**Lock page** in the page options makes the whole page read-only: no handles, no typing. Unlock it the same way. Pages in the trash are read-only too.

---

## 4. Databases

A database is a table of **rows**, where every row has the same **columns**. With **Row pages** on (database **⋯** menu), each row also opens as a full page with its own blocks: click the open icon on a row. New databases start with Row pages off: rows are data only, and opening a row shows its values. Databases from before this change keep Row pages on. Turning Row pages off when rows have written content asks whether to **Move to Archive** or **Delete** (to the Trash) those bodies; each becomes a page titled after its row, with the row's values as properties. The rows and their values stay.

Create one from **New → Database**, or **New → Sheet** for a spreadsheet-style start (see views below). The first column is the row's title.

### Columns

**Key column** (text and number columns, in the column's settings): every blank or duplicate value in it is marked red with a warning icon, counting all rows even when a filter hides some. Text is compared trimmed and case-sensitive. This is separate from the database's **Primary key…** used by formulas.

Each column has a **name** and an optional **label**. The name is what formulas use (`[unit_price]`, `#self.unit_price`, `LOOKUP([items], "unit_price")`): letters, digits and `_`, not starting with a digit, at most 64 characters, unique in the database. The label is free text (up to 80 characters) shown in headers, cards, row pages, menus and charts; with no label the name is shown. Renaming a name updates the formulas, LOOKUPs in other databases, row templates and rules that use it; changing a label changes only the display. In a new column, typing a label first suggests a name. CSV and Markdown exports use labels as headers; CSV import matches a header to a column's name or label.

*Upgrading:* databases made before this had free-text column names. They are converted once, automatically: names that aren't valid become snake_case (`Unit price` → `unit_price`, `Scores (3)` → `scores_3`; accents dropped, other non-Latin characters removed, `col_<n>` when nothing is left, `_2` / `_3` for clashes), and formulas follow. Names that are already valid are kept as they are. Labels are left empty, so headers show the new names until you add labels.

Click a column's header to edit it, or click the **+** at the end of the header row to add one. Give it a name and pick a type:

| Type | What it holds |
|---|---|
| **text** | Free text |
| **number** | A number. Optional **range** (minimum and maximum): out-of-range values are either saved and flagged (default) or refused; values that no longer fit after the range changes are kept and shown flagged (warning icon, wavy underline). **Display format**: decimals, prefix, suffix, thousands separator (the stored value stays a plain number and editing shows it). **Visuals**: a ring, a bar, repeated or filling icons and a 2- or 3-step colour, combined as you like, scaled linearly or logarithmically (choosable base) between an *Empty at* and a *Full at* end; below is 0 %, above is full. Each end is a fixed number, the column's lowest or highest value, or the range limit |
| **checkbox** | Yes or no |
| **date** | A date (`YYYY-MM-DD`) |
| **select** | One choice from a list. You type the options, one per line. Every dropdown also takes your own value: **(Custom)** is always the last entry, and a custom value then shows in the list. Each option can have a **colour** (the 12 block colours or grey) and an **icon** (column editor: *Colour and icon per option*); *Show options as* switches between **Formatted** (the chosen option shows tinted with its icon) and **Plain text**. (Choice columns accept custom text and numbers unless set to *Only the listed options*) |
| **array** | A list of values of one type (text, number, checkbox or date). Optionally a fixed size, from 1 to 1000 items |
| **dictionary** | Named values. **Strict:** you define the keys and their types. **Loose:** any keys, with text, number or checkbox values |
| **formula** | A calculated value, see [section 5](#5-formulas) |
| **Choice** | Several choices from a list (options one per line). Click the cell to tick options; they always show in the column's option order. Optional **maximum choices**, and a **pair rule**: *restricted* pairs (`A \| B`) can't be chosen together, or with *allowed* pairs two options can only be chosen together when listed. Blocked options are greyed out with the reason. **Values besides the options** lets people also add their own **text**, **numbers** or both (type in the picker and press Enter). **Allow @ page references**: type `@` or `@@` and a page title in the picker to link a page; it is stored by the page's id and shown as **@Title** (a blue link to the page). Pick another **property** to show instead of the Title (a page property with that name; the Title when the page has none). Maximum and pair rules count custom values and references, and pairs only concern the listed options |
| **Structured** | Text made of lines with fixed headers, like `**Thing**: Apple. \| Bee. \| Cow.`. It is **stored as data** (each line by its own internal id, each Term by its term id) and **shown as text**, so renaming a header, a Term or a choice never breaks a stored value; removing a line from the set-up flags the values instead of dropping them. In the column editor you set up each **line**: its header, the character that ends it (`:` by default; `=`, `-`, `>` or your own, up to 3 characters), the **Separator** between items (bar, comma, semicolon or slash), the **Contents** of each item (text, a number, a whole number with smallest and largest, one of a list, or a **Term**), the **fewest / most items**, and the ticks **Required**, **Several lines** (may appear more than once), **No repeats** and **Commas in items**. For *One of a list*, **Import Terms…** adds the repository's Terms as choices: all of them, a whole group (category or subcategory) as one choice by its name, a group's terms, or single terms. **Highlight headers in bold** shows them as **Header**: (you can type them with or without the stars). **Show Terms as** *Coloured chips* (the Term's own colour and icon, default) or *Plain text*. You can also allow other lines. Clicking a cell opens an editor that **reads like the text** but enforces it: each line is written `**Header**: blank | blank | …`, where a blank is something to type into (it grows as you type; an empty one shows the field's name), a **list to pick from** (choices and short whole-number ranges), or a **Term** shown as its coloured chip. **+** adds an item (stopping at the most allowed; emptying a blank removes it), **+ Header** adds a line (greyed out when a once-only line is already there; required lines start filled in), **x** removes a line, and problems show under the line they belong to. **Edit as text** switches to the plain text form (use `\\` before a separator to keep it inside an item) and back. Filters, sorts, CSV and formulas see the plain text (Terms by name; CSV import turns names back into Terms). **Block lines:** define **Shared fields** once (name, what the value is, required) and tick which fields each line uses, so a line reads like a block: `**Issue**: Login fails \| Ann \| 3`. Values are matched to the fields by position, later fields can be left out, and **(Extend)** lets a line take further open items after its fields. The same field can be used by several lines, and values are kept per field, so renaming or reordering fields never moves data. The editor's preview shows each block with its field names and the (Extend) items. The fields live in the column's `config.fields`, visible in **Edit columns as JSON** |
| **Relation** | Links to rows of another database (or this one). Pick the database and *One row* or *Any number of rows*. Linked rows show as chips with their title (the primary key column, else the first text column); click a chip to open the row, click the pencil to change links. Links to deleted rows are hidden. **Two-way** (switch under the database choice) adds a **Back-reference** column to the related database (see below). In the picker, **+ New row** (or Enter when nothing matches) creates a row with the text you typed as its title and links it; it is refused when that database is locked, trashed or archived, and **Cancel** removes any rows you made in that picker |
| **Back-reference** | Made by a relation's **Two-way** switch, never picked from the type list. In the related database it lists the rows that link to each row. It is read-only, computed and never stored, so it cannot go out of sync. Change the links in the database that owns the relation (a rollup, formula, filter, sort, CSV, Markdown and AI export all read it like a relation). Turning **Two-way** off or deleting the relation removes it (deleting asks first). If its relation is gone it says **Source removed** and can be deleted |
| **Rollup** | Calculated from related rows: pick a relation column, a column of the related rows and what to calculate (show values, count rows / values / unique values / empty / not empty, sum, average, min, max, range, earliest, latest, checked, unchecked, percent checked). Updates when you open the database and shortly after related rows change. `#REF!` means the relation or rolled-up column was deleted. Optional **Formula**: `#self` is the rollup's value (the function's result, or the list of related values when *Calculate* is *(none)*), and the formula can use this row's other columns, e.g. `ROUND(#self / 1000, 1)`, `MAX(#self) - MIN(#self)`, `FORMATNUMBER(SUM(#self), 2, "$")`. A rollup needs a function, a formula or both; with a formula it sorts and filters as text. `#self` works only in rollup formulas. A **Preview** under the settings shows the result for the first 3 rows as you change them. A rollup can use a Back-reference as its relation |

The type is shown in small print on each header. Changing the type or deleting the column is done from the same editor (deleting asks first, and removes that column's data).

Every column can have an **Icon** (in the column editor: **Choose an icon**), shown before its name in the table and sheet headers and on row pages, with an optional **colour** (the 12 block colours, or Grey, which is black or white to match the theme; emoji keep their own colours); in **Edit columns as JSON** these are the `icon` and `iconColor` fields. Every column can have a **Description** (in the column editor, up to 500 characters) that explains what goes in it. It supports basic Markdown: `**bold**`, `*italic*`, `` `code` `` and `[links](https://…)`. A column with a description shows an info button in its header (click it to read the full text, links included), and the text appears under the property name on row pages. In **Edit columns as JSON** it is the `description` field.

JSON text is edited in a code-style editor: keys, strings, numbers and `true`/`false`/`null` are coloured, **Tab** indents (Shift+Tab un-indents; press Escape then Tab to leave the field) and **Format** pretty-prints. The same editor is used for the raw tab of a Custom (JSON) cell.

**Renaming options** (select, choice and page-property options) renames them everywhere: every row, the option's colour and icon, pair rules, view filters (linked views too) and row templates. If the change is unclear (say you renamed one option and added another at once), Denotation asks "Was X renamed to Y?". Removing an option that rows still use asks whether to keep it in those rows as a custom value or clear it, and making a choice column stricter lists the values that would be cleared first. Nothing is dropped without asking.

**Renames follow.** After a rename you confirmed (an option, or a column's name or label), things that name it by text follow: filters in database view blocks, graph style rules of the repository (only when nothing else still uses the old name), formulas that compare the column with a text such as `[Status] = "Done"` (the comparison is exact and case-sensitive, like `EXACT`), automatic-callout rules (the database, its row templates and rows), and inline `value("db", "key", "col")` columns.

Typed values are checked: a number column will not accept "abc", and a select column takes its listed options or a custom value. Formulas can use rollups, `[Relation]` gives the related titles as a list, and `LOOKUP([Relation], "Column")` gives that column's values from the related rows (e.g. `SUM(LOOKUP([Items], "Price"))`; `#REF!` if the column does not exist). In CSV export, relations and back-references become titles and importing matches titles; rollups and back-references are never imported. `FORMATNUMBER(number, [decimals], [prefix], [suffix], [thousands])` only changes how a number looks: the value stays a number, so other formulas, rollups, sorting and filtering use it as is. It formats the cell when it is the formula's outermost call and the format arguments are fixed values (decimals 0–10 or blank for auto; prefix / suffix up to 8 characters; thousands `""`, `","`, `"."`, `" "` or `"'"`); otherwise the plain number shows. Anything but a number gives `#VALUE!`. Example: `FORMATNUMBER(SUM([Price]), 2, "$", "", ",")`. In formula columns **`#self`** is this row: `#self.Price` = `[Price]`, `#self.[Unit price]` for names with spaces, `#self.id` the row id, `#self.title` (or bare `#self`) the row title; a real column called id or title wins. Inline `{{= }}` formulas have no row, so `#self` isn't available there. Renaming a column also updates `[Name]` inside rollup formulas.

### Views

One database can be shown in many ways at once. The tabs above the data are **views**; click **+** to add another, and use the arrow on the selected tab to **Rename**, **Duplicate**, **Show as…** (switch its type) or **Delete view**. Deleting a view never deletes rows.

**Row icons.** Each row's icon shows before its title in Table and Sheet views and on board, gallery and list cards. In editable Table and Sheet views a faint **—** marks rows without an icon: click or tap it (or focus it and press Enter / Space) to pick one, with the same picker as on the row page. Right-click or long-press an icon to remove it. Read-only and locked views show icons but don't change them.

| View | Good for |
|---|---|
| **Table** | The classic grid. Click a cell to edit; open icon on each row opens it as a page |
| **Sheet** | Spreadsheet feel. Arrow keys move, Shift extends a selection, Enter, F2 or just typing edits a cell, Delete clears it, **Ctrl/Cmd + C / V** copy and paste (including to and from Excel or Google Sheets). A footer row can total each column (Count, Sum, Average, Min, Max…) |
| **Board** | Cards in columns by a field (a select or checkbox by default). Drag cards between columns to change the value |
| **List** | A compact list, one row per line |
| **Gallery** | Cards in a grid |
| **Calendar** | Rows on a month grid, based on a date column. Choose which date column with the **Date** button; use the arrows to change month. Rows with no date wait underneath |
| **Feed** | A stream of posts: each row's title, date and the start of its text |
| **Chart** | Bar, line or pie. Pick the **X axis (group by)**, and the value: row count, or Sum, Average, Min or Max of a number column |
| **Dashboard** | A ready-made overview: counts and totals for your number and checkbox columns, plus charts |
| **Graph** | Rows as nodes and relation columns as edges, see [Graph view](#graph-view) |

Boards, lists, galleries, the calendar and feeds all have an add button so you can create a row right there.

**Row height.** In a table or sheet view, **Row height** (toolbar or view menu) sets Compact, Normal or Tall, or a custom size, for that view only.

### Graph view

Add a view with **+** and choose **Graph**, or switch a view with **Show as…**. Every row is a node, laid out by force; drag to move, scroll or pinch to zoom, click a node to open its row. Filters and sorts of the view decide which rows appear. The **Fit** button resets the zoom. **Nodes as a list** under the graph lists the same nodes for keyboard and screen readers.

**Graph** in the toolbar (the settings) has:
- **Edges from**: which Relation columns draw lines. Up to two one-way relations, or one two-way relation. Without one, you see the rows only.
- **Colour by**: a Select or Choice column; each option gets a hue.
- **Size by**: a Number column; nodes grow with the value. The default is the number of links.
- **Sources**: up to 4 other databases drawn in the same graph, each with its own node shape, its own edge columns and its own legend entry. Rows they link to that are not in the graph appear as rings.

**Link mode** (toolbar switch) links rows by hand. With the pointer, drag an arrow from one node and release it on another: it latches onto the target and writes the link into the relation column (a Back-reference writes into the relation it mirrors). Releasing on empty space does nothing. On a touch screen, tap one node, then another. From the keyboard, use the node list: pick a node, then another. When several relations are drawn, choose which one Link mode writes with the buttons next to the switch. For a "One row" relation the new link replaces the old one. To remove a link, tap or click its line and choose **Remove link** (or use the remove button in the list). Each link or removal is an ordinary row edit with one **Undo** toast. Link mode is off in read-only and locked views, and it refuses a database that is locked, trashed or archived.

### Filter, sort, group

The toolbar above the data has:

- **Filter:** add one or more rules, such as "Status is Done" or "Amount greater than 100". Choose whether **all** or **any** rules must match. The available conditions depend on the column type (contains, is, before, after, is empty, checked, and so on). **Clear filters** removes them.
- **Sort:** sort by one or more columns, each ascending or descending. Empty values always come last. **Clear sorting** removes them.
- **Group:** group rows by any column (not offered for Calendar, Sheet, Chart and Dashboard).
- **Properties:** choose which columns this view shows. The first column (the title) always stays.
- **Layout** (Table and Sheet): **Wrap all cells** or wrap particular columns, **Freeze columns** (the first 1, 2 or 3 stay in place when you scroll sideways), **Column width** (Narrow, Medium, Wide, Extra wide) and **Reset widths**.

Press **Alt+Shift+F** to open Filter and **Alt+Shift+S** to open Sort while focus is in the database (**Option** on a Mac). **⋯ (More) → Show toolbar labels** writes the tool names next to their icons (remembered, and shared by every database view).

Filters, sorts and layout are saved per view, so a "Done" view and a "To do" view of the same data can sit side by side.

### Linked views

Want the same data in two places? **New → Database view of…** or **Sheet view of…** and pick the source database. You get a new item in the sidebar, with its own filters, sorts and layout, that **always shows the same rows** as the original. Edit a row in either place and both update. Adding a row works from either one. If the source database goes to the trash, the linked view says so; restore the source to bring it back.

### Database views in a page, and data sources

**Show a database inside a page.** Type `/view` (Database view) and pick a source: databases marked as data sources come first, then your other databases, then tables marked as data sources. Then choose a tab: one of the source's own views (always showing its current filters and layout), or **Custom**, a view that belongs only to this block (its own layout, filters, sorts, groups and column display). Rows you edit or add in the block are the source's rows. The block's ⋯ menu (or right-click / long-press its header) can change the source, open it, copy a source view into a custom one, or turn a custom view into a view of the source. If the source is in the trash, the block says so. Tall tables scroll inside the block.

**Data sources.** Right-click a database in the sidebar (or use its ⋯ page menu) and choose **Data source**. It stays in the tree with a small badge and is listed first in every source list: view blocks, **New → Database view of…**, value chips and record previews. It's still an ordinary, editable database.

**Tables as data sources.** In a `/table` block's handle menu choose **Use as data source**, give it a name and pick a key column. The first row becomes the column names. The table then appears as "Table: <name> on <page>" and can be shown in a view block, used in value chips and previewed, read-only (edit the table block itself). **Convert to database** turns it into a real database next to the page and replaces the table with a view of it.

### Import and export CSV

- **Create a new database from a CSV file:** **New → Database from CSV…** and choose a `.csv`, `.tsv` or `.txt` file. The first line becomes the column names. Denotation guesses each column's type (number, checkbox for true/false/yes/no, date for `YYYY-MM-DD`, otherwise text) and works out the separator (comma, semicolon, tab or `|`). Up to 5,000 rows.
- **Add rows to an existing database:** the **CSV** button in the toolbar, then **Import rows from CSV…**. Columns are matched by name; if no names match, the columns are matched by position instead.
- **Export:** **CSV → Export this view as CSV** saves what the current view shows (so filters and sorts apply). Text cells that start with `=`, `+`, `-` or `@` get a leading `'` so a spreadsheet opens them as text, not formulas.

---

### Custom (JSON) columns

Choose the column type **Custom (JSON)** and write a type, for example `Dictionary{name: String, level: int(1..99), stats: Dictionary{hp: int, sp: int}}`. Building blocks:

- `String`, `bool`, `int`, `float`; ranges `int(0..10)`, `float(..1.5)`
- one of several words `("low", "mid", "high")`; any of several `Array[("a", "b")]`
- lists `Array[T]`; fixed fields `Dictionary{key: T, …}` (nest freely); any object `Dictionary`
- alternatives `String | Dictionary{…}`

Click a cell to edit it in a form (number fields with sliders, pickers for choices, add/remove/reorder for lists, a shape switch for alternatives) or in the **Raw JSON** tab. Numbers outside their range are clamped when you leave the field. Values that don't match the type are kept as written and marked with a warning icon and the reason. The row page shows the full form. Filters and sorts can read a field: type a path such as `stats.hp` next to the property. CSV export writes the JSON text.

**Type library.** Types you reuse can live in the repository: **⋯ → Repository → Types…** lists them, and you add, rename, edit, delete or see where each is used. In the column editor, **Type source** is **Own** (a type written in this column) or **Linked** (a library type; edit it once and every linked column follows). **Save as a library type** keeps a column's own type in the library. In type text, `@Name` uses a library type inside another. Values are stored with internal ids and shown with names everywhere (cells, CSV, Markdown, AI access, formulas, filter paths), so renaming a field or option never breaks a value. If a type text edit removes a key or option that values still use, Denotation asks for each one whether it was **removed or renamed to…** something, so nothing is lost by accident. Columns made before this are converted once, when the repository loads.

**Edit columns as JSON** (column header menu, or **Properties → Edit columns as JSON…**) edits the whole column setup as `{ columns, columnGroups }`. It's checked before saving, with a message for each problem. Keep each column's `id` so its values survive; removing a column asks first. For a Custom (JSON) column, a pasted new type keeps existing values: fields and choices are matched by name, and unmatched ones are kept as extra keys.

### Column groups

In a column header's menu choose **Group with…**, pick the columns and name the group. Grouped columns sit next to each other under a label row in tables and sheets. Click or right-click a label to rename it, add or remove columns, collapse or expand it (each view remembers its own), add a subgroup (two levels at most) or ungroup. Row pages and record previews list properties under their group headings.

### Column display

Each column can show values as **Clip** (default), **Wrap**, **Marquee** (long text scrolls sideways; it stays still with reduced motion), **Obfuscate** (`———` until you open the cell) or **Hide contents** (a narrow blank column). Set it in the column editor for all views, or per view in the column header menu (**Display in this view**), **Properties**, or **Layout → Column display**. Search, filters, sorts, formulas and exports always use the real value. Obfuscate is for tidiness and screen privacy, not security. **Column width…** in the column menu sets a width from the keyboard or on touch.

On a phone, tap a calendar day to see its rows and add one.

### Right-click menus in databases

- Right-click a row, card or post in any layout (long-press on a phone, or Shift+F10 / the Menu key on a focused item) to open, duplicate, copy a link to, or delete it. Delete asks first and can't be undone.
- Right-click a column header in a table or sheet to edit the column, sort by it, hide it in this view, or add a column.
- Right-click a view tab to rename, duplicate, change layout or delete the view (the active table or sheet view also has **Layout settings**).
- Your browser's normal menu still appears on text fields, links and selected text, so copy and paste keep working. In locked linked views, Duplicate and Delete are greyed out.

## 5. Formulas

Add a column, set its type to **formula**, and type an expression. It is calculated for every row, shows live, and you cannot type over the result. The editor checks it as you type and shows an error message if something is wrong, and it lists your other columns as buttons: click one to insert it.

### The basics

- Refer to another column of the same row by its name in square brackets: `[Price] * [Qty]`.
- Join text with `&`: `[First] & " " & [Last]`.
- Text goes in double quotes. Dates are text in the form `"2025-12-31"`.
- Operators, tightest first: `%` (postfix), `^` (right-associative, so `2^3^2` = 512), unary `-`/`+`, `* /`, `+ -`, `&`, then comparisons `= <> < > <= >=`. Because `^` binds tighter than unary minus, `-2^2` = -4 and `(-2)^2` = 4. A sign is allowed in the exponent: `2^-2` = 0.25.
- For every row at once, use `ALL([Column])` inside a function: `[Amount] / SUM(ALL([Amount]))` gives each row's share of the total.
- If a calculation can't work, the cell shows a code such as `#DIV/0!`, `#VALUE!`, `#NAME?`, `#NUM!` or `#N/A` rather than breaking anything.
- To read whole columns or other rows, see *Columns and rows of databases* below.

Examples:

```
[Price] * [Qty]
IF([Status] = "Done", 1, 0)
[Amount] / SUM(ALL([Amount]))
ROUND([Score] * 100, 1) & "%"
DATEDIF([Start], TODAY(), "D")
```

### Columns and rows of databases

A database has a **name** (an identifier, like a column's) and a **label** (its title). Open the database's **⋯ → Database: → Rename…** to change both, and **⋯ → Database: → Primary key…** to choose the column (or several) whose value names a row; the default is the first text column. Older databases got a name made from their title once. Renaming a database updates formulas that use the old name.

| Write | You get |
|---|---|
| `#column.<col>` | All values of a column of this database, as a list |
| `#column.<db>.<col>` | The same for another database |
| `#row.<row>` | A row of this database as a dictionary (`id`, `title` and each column by name) |
| `#row.<db>.<row>` | A row of another database |
| `#row.<db>.<row>.<col>` | One cell of that row |

- Name a database by its name (`tasks`) or, in square brackets, by its label (`[My tasks]`). The same brackets work for columns and rows whose names contain spaces.
- A row is its **id** or its **primary key** value. Several key columns are written `[a|b]` in the key's order (`\|` is a literal bar).
- Lists work with the whole-list functions and spread over operators: `SUM(#column.orders.total)`, `#column.price * 2`.
- Errors: `#N/A` "Row not found", `#REF!` when a database is unknown or ambiguous or a key matches several rows (use the id), `#NAME?` for an unknown column. A formula that reads a column which reads it back says "Circular reference" and shows `#ERROR!`; the editor refuses to save one. Formulas that read whole columns for every row stop with "too much work" when they would be far too slow, and text results are capped at about a million characters.
- `VALUE("db", key, "col")` also works in formula columns (it already worked in inline formulas), for one cell found by id or key.
- Examples: `#row.countries.Sweden.population`, `SUM(#column.items.price)`, `[Price] / MAX(#column.price)`.

### Functions

| Group | Functions |
|---|---|
| **Logic** | `IF`, `IFS`, `IFERROR`, `IFNA`, `SWITCH`, `AND`, `OR`, `NOT`, `XOR` |
| **Checks** | `ISBLANK`, `ISNUMBER`, `ISTEXT`, `ISERROR` |
| **Totals and counts** | `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `COUNTBLANK`, `PRODUCT`, `MEDIAN`, `LARGE`, `SMALL`, `UNIQUE_COUNT` |
| **Conditional totals** | `SUMIF`, `COUNTIF`, `AVERAGEIF` |
| **Maths** | `ABS`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `INT`, `TRUNC`, `CEILING`, `FLOOR`, `MOD`, `POWER`, `SQRT`, `EXP`, `LN`, `LOG`, `LOG10`, `SIGN`, `PI`, `FACT` |
| **Text** | `CONCAT`, `CONCATENATE`, `TEXTJOIN`, `LEFT`, `RIGHT`, `MID`, `LEN`, `UPPER`, `LOWER`, `PROPER`, `TRIM`, `SUBSTITUTE`, `REPLACE`, `FIND`, `SEARCH`, `REPT`, `EXACT`, `VALUE`, `TEXT` |
| **Dates** | `TODAY`, `NOW`, `DATE`, `YEAR`, `MONTH`, `DAY`, `WEEKDAY`, `DAYS`, `EDATE`, `EOMONTH`, `DATEDIF` |
| **Lists and rows** | `INDEX`, `ALL`, `ROW`, `ROWS`, `PROP`, `LOOKUP`, `VALUE` |
| **Arrays** | `FILTER`, `UNIQUE`, `RANK`, `MATCH`, `SORT`, `JOIN` |

The array functions: `FILTER(list, include, [if_empty])` keeps items whose flag is true (for example `FILTER(#column.name, #column.done = TRUE)`), `UNIQUE(list)` drops repeats, `RANK(value, list, [order])` is the 1-based rank (0 largest first, 1 smallest first), `MATCH(value, list, [type])` is the 1-based position (0 exact, 1 or -1 for sorted lists), `SORT(list, [order], [by])` sorts (1 or -1; `by` is a list of keys the same size) and `JOIN(list, [separator])` makes text (default `, `).

`TEXT` formats a value, for example `TEXT([Rate], "0.0%")`, `TEXT([Total], "#,##0.00")` or `TEXT([Date], "dd/mm/yyyy")`. `DATEDIF` takes `"D"` (days), `"M"` (months) or `"Y"` (years).

Pivot tables and the sheet footer are the quickest way to total a column without writing a formula.

---

## 6. Feedback

**Feedback** is a built-in way to jot down an idea, a problem or a feature request, for yourself or for whoever looks after your workspace. It isn't an outside service: feedback stays in your own workspace.

1. Open **⋯ → Feedback**.
2. Choose **Feedback** or **Feature request**.
3. Write a short **title**, then press **Enter** to start writing.
4. Write it just like a page: type `/` for blocks, use markdown shortcuts, and paste or drop pictures.
5. Press **File feedback** (or **Cancel**, which leaves no trace).

The first one creates a database called **Feedback** in your repository, with the columns *Title*, *Type*, *Status* (Open, In progress or Done) and *Details*, and two views: **All feedback** (a table) and **By status** (a board). Each item is a row and a full page. Move items across the board as they progress. A database from an older version called **Tickets** is renamed to Feedback automatically.

---

## 7. Your data

### Where it lives

Denotation has no server. In a normal browser, everything is stored in that browser's own database (**IndexedDB**), for the exact address you opened. The sidebar footer says **Storage: this browser**. After updating from an older version, your data moves there from the old localStorage by itself on the next start (close other Denotation tabs first); if the move can't finish, the app keeps using the old storage and shows a note.

- It stays after you close the tab or restart your computer.
- It is **not** shared between browsers, devices, profiles, or between `localhost` and `127.0.0.1`.
- If you clear the browser's site data, your workspace goes with it.
- Inside a Claude artifact, the footer instead says the data is stored in Claude.
- If the browser blocks storage (some private windows do), Denotation says so and changes last **only until you close the page**.

Pictures you add keep their original file too, in a separate browser database (`denotation-files`); the page keeps a small preview. The image block menu has **Download original**.

Changes are saved automatically a moment after you stop typing. When you move to another page the pending change is saved first.

### Storage limits

IndexedDB can hold far more than the old 5 MB localStorage limit (usually hundreds of MB or more, depending on free disk space), and the app asks the browser to keep it. Images still take the most room, because they are stored inside your pages. If saving ever fails you will see an error message; export a backup, then delete big images or old pages and empty the trash.

### Export and import (backups)

Open the **⋯** menu at the top of the sidebar and choose **Import / Export**. It is grouped by what you get.

**Export · Denotation backup**, which restores exactly:
- **JSON file:** one file with everything, named like `denotion-2025-01-31.json`.
- **ZIP file (Denotation):** everything, one file per page and row. Use this for backups.
- **ZIP file with password…:** the same with options, including AES-256 password protection.
- **Folder (Denotation)…** (Chrome or Edge on a computer): written straight into a folder you pick.

**Export · Markdown**, for other apps:
- **ZIP file (Markdown):** plain `.md` files and `.csv` tables that any editor (Obsidian, VS Code, Notion's importer…) can read. Views, column types and colours aren't kept. Page properties go in front matter at the top of each file, and Markdown import reads simple ones back. Archived pages are left out, like the trash.
- **Folder (Markdown)…** (Chrome or Edge on a computer): the same, written straight into a folder you pick. Files with the same names are overwritten (also for Folder (Denotation)).

The Markdown layout looks like this:

```
My repository/
  Welcome.md            a page (title in a small header at the top)
  Welcome/              its sub-pages, next to it with the same name
    A sub-page.md
  Tasks.csv             a database: one row per line
  Tasks/                row pages that have content
    Buy milk.md
attachments/            pictures from your pages (the original files, under their own names)
```

Names are tidied so they work on every computer, and links between pages become ordinary relative links. Images that were uploaded as files are written as their originals into `attachments/<name>`; older pictures are written from their stored copy.

**Import** offers:
- **File…:** pick one or more `.zip`, `.json`, `.md` or `.csv` files.
- **Folder…** (Chrome or Edge on a computer): read a whole folder, for example an Obsidian vault.

What happens depends on the format:
- **Denotation JSON** (a ZIP or JSON export) **restores**: pages and rows with the same identity are overwritten, new ones are added, nothing is deleted.
- **Markdown** never overwrites anything. A ZIP or folder becomes a **new repository** named after it, so importing twice gives two copies. Folders become sub-pages, `.csv` files become databases, front-matter `title:` or the first `# Heading` becomes the page title, pictures next to the notes are embedded (up to 200 KB each), and `[[wiki links]]` become page links. Hidden folders like `.obsidian` are skipped.

Exporting and re-importing is also how you move your workspace to another browser or computer.

Smaller exports are available too: a page, row or database's **Export…** (page options menu: **PDF**, regular **Markdown** or **CSV**; see below), and a database view's **CSV → Export this view as CSV**.

> **Make a backup now and then.** Browser storage is convenient but not permanent. Exporting once a week, or before clearing your browser, takes ten seconds.

### Storage: main and backups

In Chrome or Edge on a computer, **⋯ → Settings → Storage & sync → Storage…** lets you choose where your workspace is kept besides this browser.

**Add a location.** **Add location… → Folder as main…** or **Folder as backup…**, then pick a folder. (Google Drive and OneDrive are listed as *coming soon*. Until then, pick a folder inside the Google Drive, OneDrive or Dropbox folder on your computer and it syncs through them.) Denotation only writes its own files there: `denotation.json`, `pages/`, `rows/`, `tombstones/` and `permissions.json`. Anything else in the folder is left alone. See *Folder layout* below for what goes where. A folder named `_temporary` is yours for local-only things (backups, scratch notes, exports): Denotation never reads, writes, syncs or deletes anything inside it, on a computer folder or in the cloud.

**Folder layout.** Each repository gets its own folder, named by its title (renaming it, even only in capitals, is safe: the folder follows at the next sync):

```
<your folder>/
  denotation.json          the manifest (it says layout 2)
  permissions.json         AI access settings
  <Repository title>/
    repo.json              the repository page
    pages/  rows/  tombstones/
    files/                 <id>.<ext> original files, each with <id>.<ext>.json (name, type, size, checksum)
  _workspace/              pages outside any repository (pages/ rows/ tombstones/ files/)
  _temporary/              yours; never touched
```

- **Older folders.** A folder written by an earlier version has `pages/`, `rows/` and `tombstones/` directly in it. Denotation moves it to the new layout on the first sync: every record is written in its new place and read back before the old copy is removed, and anything it can't read is left alone. A folder with a newer layout than your Denotation understands is refused, so update the app first.
- **Encrypted locations** name the repository folders by opaque ids instead of titles, so titles are not exposed.
- **Files.** Images are stored once as their original bytes. Google Drive takes files up to 25 MB (resumable upload); bigger ones stay in this browser and a warning says so. OneDrive does not store files yet.
- The assistant connector reads both layouts and writes into the repository folders (see [source/mcp/README.md](source/mcp/README.md)).

**Main** (at most one): your workspace syncs with it both ways.
- **Auto** (default): Denotation pulls the main's changes when you connect, and whenever the folder has a newer version (checked when you come back to the window and every 30 seconds). Your edits are pushed every 5 minutes (choose 5, 10, 15, 30 or 60 under **Auto push every** in Storage), and right away when you close or leave the tab. The footer shows how many changes are waiting and when the next push is. When both sides changed the same page, the newest version wins.
- **Manual:** nothing happens on its own. Use **Pull** (main → this browser) and **Push** (this browser → main) from the ⋯ menu, the Storage dialog or the footer. Pulls and pushes (including automatic pulls) share a **30-second cooldown**: after one runs, the buttons wait and show the seconds left. The footer tells you about *changes not pushed* and when *the folder has newer changes*.
- **Warnings:** **Push** warns you when the folder has newer copies than yours ("The folder has newer changes"), and **Pull** warns you when the folder's copies are older than yours ("This browser has newer changes"). The warning lists the pages with both dates. Choose **Cancel**, **Merge (keep newest)**, or **Push anyway** / **Pull anyway** to overwrite.
- Deleting a page on one computer also deletes it on the others (unless someone edits it again afterwards).

**Backups** (any number) are **copy-only**: Denotation copies your workspace into them after each sync, but never reads them on its own. Each backup has:
- **Back up now**, which copies this browser to that backup right away instead of waiting for the next sync.
- **Restore from this backup…**, which brings the backup's pages and rows back (after a warning). Pages created since the backup are kept.
- **Make main**, which turns it into the main; the old main becomes a backup.

**Remove** stops using a location; its files stay where they are. After a restart, your browser may need your permission again: the footer says so, and your first click anywhere asks for all locations at once (Chrome can offer **Allow on every visit**).

Other browsers (Firefox, Safari, phones) can't use folders. Use Google Drive, OneDrive or the ZIP export instead.

**Adding Google Drive or OneDrive.** Open **⋯ → Settings → Storage & sync → Storage… → Add location…**, then choose Google Drive or OneDrive as main or as backup. Enter a workspace folder name (default "Denotation"; use the same name on every device). For Google Drive, pick where the workspace lives:
- **Folder in My Drive:** visible in Drive. Denotation only sees the files it creates.
- **Full access (existing files):** the same folder in My Drive, but Denotation also sees files that were already there (added by hand, by Drive for desktop or by another device). Google asks for access to your whole Drive, but Denotation only ever reads, writes or trashes files inside that workspace folder, and skips Google Docs and shortcuts. The site's Google project must list the `drive` scope; while it is in testing, your account must be one of its test users.
- **Hidden app folder:** not visible in Drive. Denotation only sees the files it creates.

Press **Sign in…** and allow access in the window that opens. With **Full access (existing files)** you don't type a folder name: after you sign in, a folder browser opens on My Drive. Click a folder to open it, use the path at the top to go back up, and press **Use this folder**; Denotation's files (denotation.json, pages/, rows/ …) go inside it. Nested folders work (for example Work › Notes › folder_a); My Drive itself can't be the workspace folder. **New folder…** creates one inside the folder you're viewing, and **Cancel** adds nothing and forgets the sign-in. Pick the same folder on every device. Denotation remembers the folder itself, not its name, so renaming or moving it keeps sync working. If the folder is deleted or trashed, the location shows an error: remove it and add it again. Only My Drive can be browsed, not *Shared with me* or shared drives. **Change folder…** on a Google Drive location points it at another folder and keeps it as the main or backup with the same sync settings, so you don't need to remove and re-add it. A *Folder in My Drive* or *Hidden app folder* location first switches to full access (Google asks for access to your whole Drive; Denotation still only touches the folder you choose). A main merges with the new folder the way a newly added main does (nothing in this browser is deleted because the new folder lacks it); a backup gets a full copy. Nothing in the old folder is moved or deleted. Folders on this computer have **Change folder…** too (Chrome or Edge): pick another folder and the location keeps its role and sync settings, merging the same way. If pop-ups are blocked, you can sign in in the same tab; the page reloads and adds the location.

Google sign-ins last about an hour and OneDrive sign-ins about a day. When one runs out, the location shows **Signed out**: press **Sign in…** to resume; your edits stay in this browser meanwhile. Encryption, Pull / Push, auto sync and restoring from a backup work as they do for folders. Records over 4 MB stay in this browser only (a warning says so); files follow the limits above. If the menu says **Not configured**, the site owner hasn't added a client ID yet.

### Let an AI assistant use your workspace

Assistants such as Claude Code can read and change your workspace through a small local connector (an MCP server that comes with Denotation). You decide exactly what they may do.

**1. Set permissions.** Open **⋯ → Settings → AI → AI access…**. For each action (**Read**, **Create**, **Edit**, **Delete**) choose:
- ✗ **No:** not allowed.
- ✓ **Yes:** allowed.
- – **Ignore:** not set here, so the level above decides.

That's the **workspace** setting. To set one page or database differently, right-click it in the sidebar (or long-press, or Shift+F10) and choose **AI access…**; for the repository, use **⋯ → Repository → AI access…**. The closest setting wins: a page's own choice, then its parent's, and so on up to its repository, then the workspace. Rows follow their database. If nothing says Yes, the answer is **No**, so by default assistants can do nothing. The page dialog shows the effective result and where it comes from.

**2. Connect.** The connector works on a [connected folder](#storage-main-and-backups), so connect one first (Chrome or Edge). Then add the connector to your assistant. For Claude Code:

```bash
claude mcp add denotation -- node <path to Denotation>/source/mcp/denotation-mcp.mjs --folder <path to your folder>
```

It needs [Node.js](https://nodejs.org) on your computer. Other assistants and options are in [source/mcp/README.md](source/mcp/README.md).

**3. Use it.** Ask the assistant to list, read, search, create, edit or delete pages and rows. Anything not allowed is refused, and pages it can't read stay invisible, titles included. Archived pages are hidden from its page list and search unless it asks to include them. Its changes show up in Denotation when you switch back to the window, or within 30 seconds: the assistant marks the folder as changed and Denotation then pulls (in manual mode use **Pull**).

> **Keep the folder private to the connector.** Permissions are checked by the connector. An assistant that can also open files directly (for example one started inside that folder) could get around them.

---

## Security and PIN lock

Open **⋯ → Settings → Privacy → Security** to set a 4- or 6-digit PIN for this browser.

- With a PIN, Denotation opens on a lock screen, and locks itself after the idle time you choose (Never, 1, 5, 15 minutes or 1 hour; default 5). **⋯ → Lock now** locks at once.
- On its own, the PIN hides the app on this device; it doesn't encrypt your pages. For that, turn on encryption (below).
- With a PIN set, your Google Drive / OneDrive sign-ins are stored encrypted. While the app is locked, cloud sync pauses ("Locked") and picks up again when you unlock. Removing the PIN keeps you signed in.
- After a wrong PIN, input is blocked for 3 seconds, then you can try again.
- **There is no PIN reset.** If you forget it, choose **Forgot PIN? Reset this browser** on the lock screen.
- **Reset Local Cache** (Settings → Privacy → Security) deletes all Denotation data in this browser: pages and rows, original files (`denotation-files`), preferences, the PIN, the AI access copy and storage-location links. Folders on disk are not touched. To confirm, type the 8-digit number shown (a new one each time). Export first if you have no main storage location or have unpushed changes. Other open Denotation tabs in this browser stop saving, show "Reset in another tab. Reloading…" (or just reload if locked) and start fresh.
- Locking reaches every open tab: Lock now, the idle lock, setting a PIN or changing it locks all open Denotation tabs in this browser (each asks for the PIN to unlock). The idle timer counts activity in any tab. Removing the PIN opens the other tabs again.
- **Settings → Privacy → Linked images**: *Load automatically* (default) or *Click to load*. Pictures linked from other websites tell that site when you open the page; with Click to load each shows a placeholder (alt text and site) with a **Load image** button that loads just that picture until you leave the page. Uploaded pictures always show.

### Encryption

**Settings → Privacy → Security → Encryption** (needs a PIN):

- **Encrypt storage locations…** encrypts every page and row file in your main location and backups with a key unlocked by your PIN. Folder and file names stay visible. Every location must be connected; you can export a backup first. Progress is shown, and an interrupted job continues on the next unlock.
- When you turn it on, a **recovery key** (8 groups of 4 characters) is shown once. Save it: it's the only way back if you forget your PIN. Turn on **Keep recovery key in the app** to view it later under **Show recovery key** whenever the app is unlocked (changing this later makes a new recovery key).
- **Encrypt Browser Copy** encrypts the pages kept in this browser too (off by default).
- **Another device:** when you connect an encrypted folder, enter that folder's PIN or its recovery key; if it differs from this device's PIN, you're asked for this device's PIN too. Until then the folder shows **Encrypted — unlock to sync** and nothing is written to it.
- **Changing the PIN** re-protects the key everywhere. **Removing the PIN** needs encryption turned off first. Turning encryption off decrypts every file safely, resuming if interrupted.
- A 4–6 digit PIN can be guessed by someone who has a copy of the files, so keep the files private. If you forget the PIN and lose the recovery key, encrypted data can't be recovered. The AI access (MCP) server can't read encrypted folders.

**Password-protected exports:** **Import / Export → ZIP file with password… → Protect with a password** makes a standard AES-256 ZIP (made for 7-Zip, WinRAR, Keka and macOS Archive Utility, though not yet tried in those apps; Windows Explorer may not open it). JSON exports are always plain. Importing a protected ZIP asks for the password.

## 8. Appearance

Open **⋯ → Settings**. It has five sections: **Appearance**, **Privacy** (linked images, PIN lock and encryption), **Storage & sync**, **AI** and **About** (install and updates). On a computer the sections are listed on the left. On a phone you see the list first, tap a section to open it and use **Settings** (back) to return. The section you were in is remembered. This part covers **Appearance**; changes apply immediately and are remembered in your browser.

- **Theme:** Denotation has one clean theme in four shades:
  - **Neutral** (the default): a soft, low-glare grey.
  - **Light:** white pages.
  - **Dark:** dark pages for night use.
  - **Adapt:** follows your device's light or dark setting, and switches when it does.
- **Font:**
  - **Recommended:** System sans (the default), System serif, System monospace, Noto Sans, Noto Serif and Noto Sans Mono. The Noto fonts come with the app, so they work offline and look the same everywhere.
  - **On this device:** in Chrome or Edge, **Show fonts installed on this device** lists the fonts on your computer (your browser asks for permission first). In other browsers, type a font name instead. These fonts only work on the device that has them, so they aren't recommended.
- **Font size:** a slider from 12 to 24 px.
- **Heading sizes:** two numbers.
  - **Font size steps** is the size added for each heading level. `0` keeps the default heading sizes.
  - **Font size intercept** is added to every heading.
  - A preview line shows the resulting H4 to H1 sizes.
- **Accent colour:** pick one of 24 hues (every 15° round the colour wheel, at 80% saturation and brightness) or grey. Text on accent buttons turns dark on light hues such as yellow. Grey shows as dark grey in Neutral and Light, and light grey in Dark. By default the accent is **Random**: a different hue each time you open the app, never grey. Choose Random again to go back to it.
- **Sidebar → Long titles:** **Marquee** (the default: a title too long for one line scrolls sideways, still with reduced motion) or **Wrap** onto up to 1–4 lines (pick the number); text beyond the last line is cut off with `…`.
- **Reset all** puts every setting back to the defaults (except the sidebar lock, the Favourites and Templates folds, and the section you were in).

---

## 9. Keyboard shortcuts

On Mac, use **Cmd** where this guide says **Ctrl**.

**Anywhere**

| Keys | What it does |
|---|---|
| Ctrl/Cmd + K | Quick find |
| Ctrl/Cmd + \\ | Open or close the sidebar (when it is unlocked) |
| Shift+F10 | Open the menu of the focused sidebar item (browser context-menu key) |
| Enter | Open the focused sidebar item |

**While writing**

| Keys | What it does |
|---|---|
| `/` | Insert menu |
| `@` | Mention a page |
| Enter | New block below |
| Tab / Shift+Tab | Nest the block under the one above / bring it back out |
| Ctrl/Cmd + B | Bold the selection |
| Ctrl/Cmd + I | Italic |
| Ctrl/Cmd + E | Inline code |
| Ctrl/Cmd + K | Turn the selection into a link (type the address where `url` is) |
| Ctrl/Cmd + D | Duplicate the block |
| Ctrl/Cmd + Shift + Up / Down | Move the block up or down |
| Ctrl/Cmd + Enter | Tick a to-do, fold/unfold a toggle, or leave a code block |
| Backspace at the start of a block | Merge with the previous block |
| Up / Down at the edge of a block | Move into the neighbouring block |

Quick find takes over Ctrl/Cmd + K everywhere except inside a block's text box, where it makes a link instead. Click outside the text first if you want quick find.

**In a database**

| Keys | What it does |
|---|---|
| Alt+Shift+F | Open Filter (Option+Shift+F on a Mac) |
| Alt+Shift+S | Open Sort |

**In a Sheet view**

| Keys | What it does |
|---|---|
| Arrow keys | Move between cells |
| Shift + Arrow keys | Extend the selection |
| Tab / Shift+Tab | Next / previous cell |
| Enter, F2, or just start typing | Edit the cell |
| Delete / Backspace | Clear the selected cells |
| Space | Toggle a checkbox cell |
| Ctrl/Cmd + A | Select everything |
| Ctrl/Cmd + C / V | Copy and paste, including with Excel and Google Sheets |
| Esc | Collapse the selection |

---

## 10. Troubleshooting

**The page is blank, or a message about modules appears.**
You probably opened `index.html` as a file. Use `npm start` and go to http://localhost:8080 ([section 1](#1-running-denotation)).

**`npm start` fails, or says the port is busy.**
Make sure Python 3 is installed (`python3 --version`). If port 8080 is in use, stop the other program using it. Remember that a different port is a different address, so your workspace will look empty there ([section 1](#1-running-denotation)).

**My pages are gone / the workspace looks empty.**
- Check the address bar. `localhost` and `127.0.0.1`, and different ports, each hold separate workspaces.
- Check you are in the same browser and profile as before.
- If you cleared your browser's site data, the workspace was cleared with it. Restore from an export with **Import**.
- Check the sidebar footer. If it says changes last only until you close the page, your browser is blocking storage.

**A message says it could not save, or things stop saving.**
Browser storage is probably full (very rare with IndexedDB; with the older localStorage fallback it is around 5 MB). Export a backup, then delete large images, old pages and trashed items.

**An image won't show.**
Pictures linked from other websites are sometimes blocked, especially inside Claude artifacts. Use **Upload image** to embed the file itself.

**I can't type in a page.**
The page may be locked. Open **Page options → Lock page** to switch it off. Pages in the trash are read-only; restore them first.

**A page vanished from the sidebar.**
Look in **Trash** and press **Restore**. Pages inside a trashed page are hidden with it.

**A formula shows an error code.**
`#DIV/0!` is a division by zero, `#VALUE!` means a value of the wrong kind (such as text in a sum), `#NAME?` is a misspelled function, `#NUM!` is an impossible number. Check the column names in `[brackets]` match exactly, and that text is in double quotes.

**A CSV import said there is no data, or too many rows.**
The file needs at least one line, and the limit is 5,000 rows. For rows added to an existing database, at least one column name must match, otherwise columns are matched by position.

**Import failed: "Not a Denotion export file".**
Import only reads the `.json` files made by the sidebar's **Export**. A CSV or Markdown export is imported through a database instead.

**Export gave me nothing to download.**
Some embedded views block downloads. Denotation then copies the data to your clipboard. Paste it into a text file and save it as `.json`.

**Ctrl/Cmd + K typed a link instead of opening quick find.**
Inside a block, that key makes a link. Click outside the text first, or use the **Search** button in the sidebar.

**Something else is wrong.**
Reload the page, since your changes are saved as you go. If it keeps happening, file **Feedback** (section 6) describing what you did, then export a backup.
