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

Denotation is published on GitHub Pages (`https://<user>.github.io/<repo>/`), so you can use it straight from the web address, with nothing to install and no account.

- **Try it first.** Open the address and use it in a tab. Installing is optional and keeps the same data.
- **Install.** Open **⋯ → Install app** (it disappears once the app is installed). Where the browser allows it (Chrome, Edge, Android) its install dialog opens. Otherwise a note tells you where to find install in your browser menu. **⋯ → Settings → About** shows the same, with an **Install App** button. On iPhone and iPad, tap **Share → Add to Home Screen**. An installed app has its own window and icon, and its own tabs (see [Tabs in the installed app](#tabs-in-the-installed-app)).
- **Offline.** After the first visit the whole app is saved on your device, so it opens and works with no connection. Your data stays on your device (or in the folder you chose) either way.
- **Updates.** When a new version is published, **Update available** appears, with a **Reload** button. Pending edits are saved first, then the app reloads. Nothing changes until you press it.
- **Check now.** **⋯ → Settings → About → Check for Updates** looks for a new version straight away and shows each step: checking, downloading, saving your changes, restarting. It gives up on a stalled check after 15 s, and waits at most 10 s for your changes to sync before restarting. If you're up to date it says so. This needs a connection.
- **Keeping your data.** The app asks the browser to keep its data. Safari may still clear it after about 7 days without use, unless the app is on the Home Screen.

### C. Inside a Claude artifact

Opened as a Claude artifact, the app saves your workspace to Claude's own storage instead of your browser. The sidebar footer says where your data goes.

---

## 2. Finding your way around

### The sidebar

The sidebar is on the left. From top to bottom:

| Part | What it does |
|---|---|
| **New** button | Opens a menu to create a page, database, sheet, or a database from a CSV file |
| Search icon | Opens quick find |
| Pin icon | Keeps the sidebar open on a wide screen. When it is already pinned, the icon hides the sidebar instead. On a phone it closes the sidebar |
| **⋯** (workspace menu) | Everything for the whole workspace: **Repository:** (pick a repository, or **New repository…**; for the current one: **Open**, **Rename…**, **Constants…**, **Statuses…**, **Terms…**, **Types…**, **Icons…**, **New group…**, **Repository graph**, **AI access…**), **Show:**, **Sort:**, **Settings**, **Graph**, **Archive**, **Trash**, **Manage:** (export and import), **Storage…** (opens the Storage dialog), **Pull** / **Push** (with a main storage location), **Feedback**, **Install app** and **Lock now** (with a PIN set). The repository itself is not a row: its pages and databases sit at the top level |
| **Favourites** | Pages you starred (only shown when you have some). Folds; the fold is remembered |
| The repository | The repository you picked (**⋯ → Repository:**), with its pages nested underneath. Opening a page in another repository switches to it |
| Footer | Whether your changes are saved, and where (see [The footer](#the-footer)). Tap it to open Storage |

On a wide screen the sidebar is pinned open. Click the pin icon to hide it. It then slides in when you point at the left edge of the window, and away when you leave. Click the small button at the top left (or the pin icon while the sidebar shows) to pin it again. On a phone or tablet that button slides the sidebar in over the page. Tap outside it or pick a page to close it. **Ctrl/Cmd + \\** also shows and hides it.

**Select several pages.** Ctrl/Cmd+click a page to start selecting and toggle more, or Shift+click to pick a range. On a touch screen use **Select** in the page menu, then tap pages. Selected rows show a check, and a bar above the list says "N selected" with **Move to…**, **Archive**, **Move to Trash** and **Clear**. Esc clears. While pages are selected, clicking a page toggles it instead of opening it, and the page menu on a selected row acts on all of them. Repositories can be selected but are skipped (the confirmation says so). If you select a page and one of its sub-pages, only the page is acted on, and the confirmation counts the sub-pages.

### The footer

The footer at the bottom of the sidebar always says whether your changes are saved, with an icon and words, and opens Storage when you click it:

- **All changes saved to <name>** with when (just now, N min ago, N h ago or a date).
- **3 changes waiting** and when the next push is (auto), or **3 changes not pushed** (manual).
- **Folder has newer changes**, **Syncing…**, **Pushing…** or **Pulling…**.
- **Paused: reconnect to sync with <name>**, **Locked: unlock to sync with <name>** or **Sync with <name> stopped** (open Storage to try again).
- **Pages are saved in this browser only** when there is no main location.
- A second line covers backups: **Backups: N up to date**, **Copying to "X"…**, **Backup to "X" failed**, paused or locked, or **Not copied to "X" yet**.

### Export (PDF, Markdown, CSV)

There is one **Export** window. **Export** stays disabled until you add a page or database with **Add**. **Page options (⋯) → Export…** opens it with the open page, row or database. **⋯ → Manage: → Export…** opens it empty.

- **Items** (top): **+ Add** pages and databases (several allowed, the same database twice too); for each database pick a view (its filters, sort and visible columns) or *(All rows and columns)*; × removes an item. Items whose page was deleted are skipped with a note.
- Items are compact rows; long titles scroll, and the view, format and Rename controls keep a fixed width. **Rename** opens a small prompt for that item's file name (the grey placeholder shows an example such as `Intro_{date}`; tokens `{title}`, `{view}`, `{date}`, `{time}` work; the extension is added for you): **Confirm** (Enter) or **Cancel** (Esc). Confirming an empty name goes back to the File name pattern. A renamed item shows an accent **Renamed** button with a check; hover it to see the name. Each item also has its own **format** (*Default* = the export-wide choice, or PDF / MD / CSV / PNG; CSV only for databases).
- Formats: **PDF** (a real .pdf made by the app), **MD** (one Markdown file per page or database), **CSV** (one file per database, column labels as headers; greyed out when only pages are chosen) and **PNG** (one image per paper page, numbered when there are several). **Print…** (shown when the open page is the only item) uses the browser's print dialog instead, for the closest match to the screen.
- **Custom**: when the items include both pages and databases, it replaces the format buttons: *Pages as* PDF, MD or PNG; *Databases as* PDF, MD, CSV or PNG (one each).
- Format settings show below in one panel, only for the formats that will be produced: **Paper** (size, orientation, margins in mm, px or in (type `0.5in` or `12px` in a field to convert), paper colour; used by PDF and PNG), **Image** (Image size 1× / 2× / 3×, **Save as JPG** (JPEG files instead of PNG), **Compression** for JPEG quality, greyed out until Save as JPG is ticked), **MD** and **CSV**.
- **Print setup** (paper size, orientation, paper colour, margins) belongs to the repository: every export in it shares it, and changes in the Paper group are saved when the Export window closes. Tick **Temporarily Unlink Print Setup** to change the paper for this export only. Presets keep paper settings only when saved while unlinked (applying one ticks Unlink). **Print…** and Print mode use the repository's page size and paper colour.
- PDF and PNG use the standard PDF fonts: Western European text is fine, other scripts (CJK, emoji, Greek, Cyrillic) show as "?". Charts, graphs, flowcharts, pivot tables, previews and images other than JPEG / simple PNG show as labelled boxes; math shows its source.
- File name tokens: `{title}`, `{view}`, `{date}`, `{time}`; names that repeat get (2), (3)….
- **Output** (several items): a **Folder** you choose (Chrome / Edge; remembered per preset; files of the same name are replaced; your storage folder is refused), a **ZIP Download**, or **Individually** (each file as its own download, handy for giving several files to an AI tool at once; needs more than one file; your browser may ask to allow multiple downloads). Presets keep the choice.
- **Presets** also save the items, views and output, so a saved preset is a one-click repeatable export. Presets are kept in this browser.

Two formats have extra options:

- **Markdown** is regular Markdown, with no `[[wiki links]]` or app-specific chips. Links to other pages become their titles, embeds and values become their text, and block references become `@alias`. You can keep the page properties as front matter. A database becomes a table.
- **CSV** works for databases (every column and row) and for pages that contain a table. Choose comma, semicolon or tab, and whether to add the byte order mark Excel likes. Structured columns are written **As text** (default) or **As raw JSON**. With **Include internal IDs** the file holds the stored form (line and Term ids included), for backups and re-import.

### On a phone or tablet

Denotation works on phones and tablets too:
- The sidebar slides in over the page: the button at the top left opens it, and tapping outside closes it. (Locking it open only applies on wide screens.)
- **Long-press** a page in the sidebar for its menu (the same as right-click).
- Tap a block (or long-press it) and use its **≡ handle** for its options, including **Move up** and **Move down**.
- On a board, each card has a **Move to…** button. In a sheet, tap a selected cell again to edit it.
- Dialogs open as sheets from the bottom of the screen, above the keyboard.
- On iPhone and iPad, **Share → Add to Home Screen** gives the best experience.

Folders and storage locations need Chrome or Edge on a computer. On a phone, use ZIP export and import to move your workspace.

### Tabs in the installed app

An installed window has no browser tabs, so Denotation shows its own tab strip at the top. In a normal browser tab there is no strip: use the browser's tabs.

- Clicking a link or a page replaces the current tab. **Ctrl/Cmd+click** or **middle-click** opens it in a new tab instead. The sidebar page menu has **Open in new tab** too.
- **+** opens a new tab on your repository. **×**, or a middle-click on the tab, closes it. The last tab stays.
- **Ctrl+Page Down** and **Ctrl+Page Up** switch tabs (**Cmd** on a Mac). Up to 20 tabs stay open, and they are remembered.

### Repositories, pages and databases

- A **repository** is a top-level container, like a notebook or a project folder. A new workspace starts with one called "Getting started": a **Welcome** page, a **Try this** checklist, four guide pages (Writing basics, Links and references, Maths, graphs and charts, Using databases) and three linked example databases (People, Projects and Tasks) to explore. Delete it whenever you like. **⋯ → Repository: → Add example pages** adds another copy as a new repository (`getting_started_2` and so on) and opens its Welcome page. It never changes pages you already have.
- A **page** holds blocks of content. Pages can contain **sub-pages**, as deep as you like. Click the small arrow beside a name to fold or unfold what is inside.
- A **database** holds rows of structured data. See [section 4](#4-databases).
- Click a repository's name to open its **home page**. It is a normal page: write blocks at the top. Below them, **Contents** lists its pages and databases, with **New Page**, **New Database** and a **More** menu. Change how it shows with **Page options (⋯) → Contents:** (Cards, List or Hidden; Above or Below the page text).
- A repository has a **label** (its title, shown everywhere) and a **name** (an identifier: letters, digits and `_`, unique among repositories), shown small under the title. **Rename…** changes both (**⋯ → Repository: → Rename…**). Changing the label never changes the name.

The **New** button in the sidebar adds to the repository you are in. Its menu offers:

- **Page**
- **From template:** a new page from one of your [templates](#templates)
- **Database** and **Sheet** (under *New source*)
- **Database from CSV…**
- **Database view of:** and **Sheet view of:** (under *View of an existing source*, see [linked views](#linked-views))

Create a repository with **⋯ → Repository: → New repository…**.

### The page menu

Every item in the sidebar has a menu. Click an item (or press Enter on it) to open the page.

- **Desktop:** right-click it.
- **Phone or tablet:** press and hold it for about half a second.
- **Keyboard:** Tab to the item and press **Shift+F10** (or the Menu key). This is your browser's context-menu key, so it can depend on your system.

From top to bottom:

- **Add sub-page:** (**Add page or database:** on a repository), **Graph** (repository only) and **Open in new tab** (installed app only).
- **Rename**, **Duplicate**, **Add to favourites** / **Remove from favourites** and **Groups:**.
- **Move:** with **Move up**, **Move down** and **Move to:** another page.
- **Other:** for less common items: **Folder:**, **ID**, **Hide from sidebar**, **Archive**, **Set as data source** / **Unset data source** (databases), **Constants…**, **Statuses…**, **Terms…**, **Types…** and **Icons…** (repositories) and **AI access…**.
- **Move to trash**, always last.

**Reorder and nest.** Pages are ordered by creation until you move one. With a mouse or pen, drag a page up or down among its siblings, or drop it on the middle of another page to nest it inside. **Move up** and **Move down** do the same from the keyboard or on touch (a long-press never starts a drag). Only the page you moved changes. Repositories, favourites and templates can't be reordered.

On a page, the **Page options** button (⋯) at the top has more:

- **Add icon** / **Change icon** and **Add a property**. On a repository, **Rename…** too.
- **Display:** (**Full width**, **Small text**, **Lock page**) and **Graph:** (**Local graph**, **Graph appearance…**). A repository also has **Contents:**.
- **Database:** on a database: **Rename…**, **Primary key…**, **Row pages**, **Sub-items**, **Data source**, **New row template**, **New row from template:** and **Automatic callouts…**. The database toolbar's **⋯ → Database:** has the same list.
- **Duplicate** and **Move to:**.
- **Export…**.
- **Other:** with **ID**, **Automatic callouts…**, **Template** (a template also has **Template for:**), **Hide from sidebar**, **Archive** and **AI access…**. A repository's **Other:** also holds **Constants…**, **Statuses…**, **Terms…**, **Types…** and **Icons…**.
- **Move to trash**.

On a database row's own page, **Page options (⋯)** has **Change icon**, **Export…** and **Delete row**.

A star beside it adds the page to your favourites. You can also add an icon and a cover (a choice of eight gradients) from the top of the page.

**Image icons.** In **Add icon** / **Change icon**, choose **Upload image…** and pick a PNG, JPEG, GIF, WebP or SVG file (pages and database rows). Denotation keeps a small copy (at most 256 px, about 60 KB) and remembers the file's name, size and original resolution. Hover the icon or open the picker to see them, for example `logo.png · 34 KB · 512×512`. Choosing an emoji or built-in icon replaces the image. **Remove icon** clears it.

The breadcrumb at the top shows where you are. Click any part to go back up.

### Page ID and alias

Every page has an ID. You can also give it a short **alias**, which is easier to type in links.

1. Right-click the page → **Other:** → **ID**. On a page, use **Page options (⋯) → Other: → ID**. The **Page ID** dialog opens.
2. The ID and the reference are copy-only. Select them, or press **Copy ID**.
3. Type, change or clear the **Alias** (empty removes it), then press **Save**.

An alias is lowercase: a letter first, then letters, digits, `-` or `_`, up to 32 characters, unique among pages. Capitals you type become lowercase. Repositories and databases use their identifier name instead, in the same field. A duplicated page starts with no alias.

To link a page, type `@@alias` (or `@@<id>`, or the title with `_` for spaces) and a space. `x@@alias` makes a hidden link that draws no line in the graph. An unknown name stays as text. `@@page.alias` links to a block (see [block references](#blocks)).

### Quick find

Press **Ctrl/Cmd + K** (or click **Search**) and start typing. It searches page titles, page text, page properties and database rows. Tick **Include archived** to search the [Archive](#archive) too. Press **Enter** to open the first result, or click any result.

### Favourites

Star a page with the star at the top of the page, or choose **Add to favourites** from its menu. It then appears under **Favourites**, a section at the top of the sidebar (hidden when empty). Click its heading to fold it; the fold is remembered. Repositories can't be favourites. A hidden page you starred still shows here.

### Hidden pages

**Hide from sidebar** (in **Other:** in the page menu or in **Page options (⋯)**) takes a page and its sub-pages out of the sidebar tree. They still open by link, `[[` links, embeds, backlinks, Ctrl/Cmd + K and the graph. A hidden page shows a **Hidden** badge under its title with an **Unhide** button. **Show in sidebar** in the menu does the same. Repositories can't be hidden.

### Show: and Sort:

**⋯ → Show:** has four checkboxes, all remembered.

- **File name** and **File ID** choose what a sidebar row shows: the title, the identifier (a repository's or database's name, otherwise the page ID), or both as `Title (id)`. One of the two always stays on.
- **Hidden files** lists hidden pages in the sidebar, dimmed with an eye-off icon.
- **Print mode** is a clean reading view: no sidebar, toolbars or editing controls, and dark text on white paper at a comfortable width. Leave it with **Exit print mode** or Esc. Printing from the browser gives the same output.

**⋯ → Sort:** sorts the sidebar by **Name**, **Date created**, **Date modified** or **Type**. Sorts stack (up to 4): the first decides and the next breaks ties. Pick a sort again to flip its direction, or **Remove** one. **Clear sort (Manual)** goes back to your own order. While a sort is on, you can still drag a page onto another to nest it, but reordering by hand needs the sort cleared. Favourites follow the sort. Templates keep their order.

A menu entry that opens a further list ends with ":" (for example **Show:**, **Manage:** and **Move to:**).

### Trash

**Move to trash** hides a page everywhere else, but nothing is gone yet. Wherever you do it (the sidebar menu, the page ⋯ menu or an archived page's banner) a toast says the page was moved to trash and offers **Undo**. Several pages ask once, then say "N pages moved to trash." with **Undo**. Open **⋯ → Trash** to:

- **Restore** a page, or
- **Delete Forever** (it asks first), or
- **Empty Trash** to clear everything.

Trashing a page also hides the pages inside it. Deleting a database row from its page asks for confirmation ("This can't be undone.", button **Delete Row**) and removes it permanently, with no trash step. Deleting a column asks the same.

### Archive

**Archive** (page menu) puts a page away without deleting it. It leaves the page tree, search and pickers, and becomes read-only. Open **⋯ → Archive** to **Restore** a page (it goes back where it was, or to the top of its repository if that place is gone) or **Move to trash**. A row body archived from a database shows a link back to its row.

### Properties

Any page can have properties under its title: text, number, date, select, choice, checkbox, URL or a link to another page. Add one with **Add a property** (**Page options (⋯)**, or the link under the list). Click a property's name (or right-click it, or press Shift+F10) to edit, move or delete it. Click **Properties** to fold the list. Database rows use their columns as properties.

**Shared properties.** In **Add a property** or **Edit property**, **Shared with** sets the scope:

- **Only this page** (the default).
- **Linked:** some pages share it (link icon, "Linked with N pages").
- **Global:** every page of the repository has it (library icon).

Renaming a shared property, changing its type or editing its options on any page changes it on all of them. Each page keeps its own value. A shared property's menu has **Delete from all pages**. A linked one also has **Remove from this page** and **Copy to pages…**: pick pages and a mode, **Linked** to keep the copies linked or **Unlinked** for independent copies. Pages that already have a property of that name are skipped and listed. Setting a shared property back to **Only this page** asks first, because the other pages lose it.

**Duplicating a page with properties** asks the same question (**Linked** or **Unlinked**, the default). Values are copied either way, and Global properties stay Global.

**Name, label and icon.** A property's **Name** is an identifier, like a column's: lowercase letters, digits and `_`, not starting with a digit (capitals become lowercase as you type). The optional **Label** is free text shown instead of the name; references, automatic callouts and templates use the name. When you type a label first, the name follows it until you edit the name. Older properties were converted once: `Due date` became the name `due_date` with the label "Due date", and rules followed. **Edit property** also has an **Icon** with a colour. With no icon, the type's icon shows. Two page properties with the same name (ignoring case), or two shared ones, get a red warning sign. A page property named like a shared one is fine.

**Page icon.** A page with no icon shows a faint **—** in front of its title when you point at it or focus it (always on a touch screen). Click it to choose one.

### Groups

Put pages and databases into **groups** to change many at once. A page can be in several groups.

- Right-click a page → **Groups:** to tick its groups or make a **New group…**. **⋯ → Repository: → New group…** works too.
- Groups are listed in the sidebar under **Groups** (it folds, and the fold is remembered). Right-click a group for **Rename…**, **Colour:**, **Modify properties…**, **Find and replace…**, **Automatic callouts…** and **Delete group** (the pages stay).
- **Modify properties…** works on every member: set a value (**Only where empty** or **Overwrite existing values**), remove a property, rename it (name and label; rules follow), change its type or set its icon. Shared properties change once, for all their pages. A preview says how many pages change and which are skipped (locked pages, or a property of the same name but another type). Renames, type and icon changes can be undone from the message that follows.
- **Find and replace…** searches the members' **Titles**, **Page text** and **Property values** (tick any), with **Match case** and **Whole word**. The preview lists each page with the matches in context; **Replace All** changes them, and **Undo** in the message puts them back. Code, math, embeds, link targets and `{{…}}` chips are never changed, and locked pages are skipped.
- **Automatic callouts…** on a group apply to every member and its sub-pages, after the page's own rules.
- **Folder:** (right-click a page → **Other:** → **Folder:**) does the same for a page and all its sub-pages.
- In the graph, a style rule can match **Group (name)**.

### Custom icons

A repository can keep its own icons next to the Lucide set. Open **Icons…** (right-click the repository → **Other:** → **Icons…**, or **⋯ → Repository: → Icons…**), upload an **SVG** or a **PNG**, and give it a name (lowercase letters, digits and `-`). You can rename or delete it. Custom icons appear under **This repository** in every icon picker and take the colour you choose, like any other icon.

To make one that works well:

- **Shape only.** The icon is a mask: only the opaque parts count, and the colour comes from the picker. Draw one solid colour on a transparent background.
- **SVG:** a square `viewBox` (for example `0 0 24 24`) with plain shapes (`path`, `circle`, `rect`, `line`, `polyline`, `polygon`, `ellipse`, `g`). Scripts, styles, links, images and outside references are removed. Stroke icons like Lucide work: keep `fill="none"` and a `stroke`.
- **PNG:** traced into a vector shape when you upload it, so it stays sharp at any size. Square, **64 × 64 px** recommended. Draw it in solid black on a transparent background, with no white box. Avoid soft shadows and 1 px lines. A picture with too much detail is refused; simplify it or use an SVG.
- **Limits:** 64 icons per repository, an SVG up to 8 KB after cleaning, and about 150 KB of icon data in total.
- Renaming or deleting an icon does not update pages that use it. They show a magenta and black checkerboard ("Missing icon") until you pick another icon.

**Icon colours.** Wherever you pick an icon (pages, rows, columns, select options, callouts, properties), the picker has a **Colour**: Default, the 12 block colours or Grey (black or white to match the theme). Emoji and uploaded pictures keep their own colours.

**Icons and Emoji tabs.** Every icon picker (pages, rows, columns, options, callouts, properties, inline and block icons) has an **Icons** tab and an **Emoji** tab with its own search. A picked emoji shows as itself.

### Templates

A template is a page you copy to start new ones. Mark a page with **Page options (⋯) → Other: → Template**. It moves out of the page tree into the repository's **Templates** group in the sidebar (folded at first; the fold is remembered). **New → From template:** makes a new page with a copy of the template's blocks, properties and automatic callouts. The template itself stays unchanged.

For a database, **Page options (⋯) → Database: → New row template** makes a template whose properties match the columns. **New row from template:** (in the same menu, or the button next to **New row**) adds a row with those values and the template's body. **Template for:** switches a template between new pages and rows of a database. Only pages (not databases) can be templates.

---

## 3. Writing pages

### Blocks

A page is a stack of **blocks**: paragraphs, headings, lists and so on. Click anywhere in a block to write in it. Each block has a **handle** (three lines) out in the left margin. It shows on the line you are editing or last tapped, and with a mouse also on the hovered block. Text keeps an equal margin on the left and right.

- **Click the handle** for the block menu, or right-click any block (long-press on a touch screen, Shift+F10 / the Menu key while it's focused), including tables, images and their captions, code, pivot tables, tables of contents, breadcrumbs and database views. Every block's settings live in this menu instead of a bar on the page. While you're editing text, on links or on selected text, right-click still shows your browser's own menu. On a locked page the menu offers only view options, such as Copy code and the graph's Graph/List switch.
- **Drag the handle** to move the block, even into a column or another position in a list.
- **Select several blocks.** Shift+click a block's handle or row for a range, or Ctrl/Cmd+click to toggle one. On a touch screen choose **Select** in the block menu, then tap blocks. Selected blocks show a tick in the left margin, and a bar at the bottom says "N selected" with **Delete**, **Duplicate**, **Copy**, **Cut** and **Clear**. The keys Delete / Backspace, Ctrl/Cmd+C, X and D do the same, and Esc clears. The block menu on a selected block offers Turn into, Colour…, Duplicate, Copy, Cut, **Clear selection** and Delete for all of them, and dragging one selected handle moves them all in order. Limits: selection works in one editor at a time, dragging to another page moves only the dragged block, there is no Ctrl+A, and a Shift range skips the children of folded blocks.
- **Deleted or cut blocks can be brought back:** **Delete** and **Cut** show "Block deleted." / "N blocks deleted." / "Block cut." with **Undo**, and Ctrl/Cmd+Z restores them until you type (then it undoes text again). **Turn into** and moving blocks have no undo.

The block menu has:

- **Turn into:** changes the type of the block.
- **Colour…**: a text colour (Default or one of 12 hues) and a background (Default, 12 hues or Grey). Grey is background only. The current choice has a check mark, and colours adapt to Light, Neutral and Dark.
- **Make foldable (toggle heading)** on headings, **Column count:** (2, 3 or 4) and **Remove columns…** on a columns block (it asks first: the blocks stay, in reading order, as regular blocks, and nothing is deleted), **Callout style:** on a callout.
- **Duplicate**, **Move up**, **Move down**, **Move to page:** (sends the block to another page).
- **Clipboard:** with **Copy**, **Cut** and **Paste below**.
- **Other:** with **Copy link**, **ID: …** (shows the block's alias or ID; click it to see the ID, copy it with **Copy ID** or set an alias) and **Turn into synced block**.
- **Delete**.

On a columns block the menu also has **Random order** (a check mark shows when it is on). If a block's settings can't be loaded, the menu says "Block settings unavailable" and shows a message; the rest of the menu still works.

**Block references.** Every block has an ID and can also have a short **alias**: a letter, then letters, digits, `-` or `_`, up to 32, unique on its page. Type `@<pageId>.<blockId or alias>` in any text and it becomes a link that opens the page, scrolls to the block and highlights it.

You can also type `@@page.alias` (or `x@@page.alias` for a hidden link, like `x[[`) with no spaces, then a space. The page is an ID or its title with `_` for spaces (`@@My_Notes.intro`). A bare `@@.alias` means the page you are on. More dots step into a block inside the previous one (`@@page.section.item`). Typing `@@` and a page name first opens a page search. Picking a page writes `@@<pageId>`, and you add `.alias`.

The link turns into a chip that reads `@` plus the alias (or the start of the block's text), and it counts as a link to that page in backlinks and the graph. The alias is stored with the block. Duplicating a block does not copy its alias.

**Embeds with `!@@`.** `@@` is a link and `x@@` a link hidden from the graph. `!@@` shows the contents instead, and `x!@@` shows them without a graph edge. `!@@Page_Title` embeds a whole page (read-only, first 40 blocks), `!@@Page_Title.alias` one block with its children, and `!@@.alias` a block on the same page. An embed that would show itself, directly or through another embed, is not drawn and appears as its typed text.

**Page aliases.** Pages have aliases too: see [Page ID and alias](#page-id-and-alias).

At the very end of a page there is an empty strip: click it to add one more block at the end.

### The insert menu: type `/`

In an empty line, or after a space, type **/** and a menu of blocks appears. Keep typing to narrow it down ("/head", "/todo"). Use the arrow keys and **Enter**, or click an item.

Some blocks take a size: type `/table 4x5` for a four-row, five-column table, or `/columns 3` for three columns (the slash menu has one **Columns** entry, which makes two).

| Group | Blocks |
|---|---|
| **Basic** | Text, Heading 1 to 4, Bulleted list, Numbered list, To-do list, Toggle list, Toggle headings 1 to 4, Quote, Callout, Code, Divider |
| **Layout** | Table (up to 100 rows and 12 columns), Columns (2 to 4) |
| **Media** | Image, Web bookmark, Block icon |
| **Advanced** | Table of contents, Breadcrumb, Pivot table, Record preview, Database view, Synced block, Graph, Flowchart, Math block, Function graph, Chart block |
| **Inline** | Database value, Date, Page chip, Checkbox, Status tag, Constant, Inline formula, Term, Link to page, Embed page, Inline icon, Inline image, Inline math, Inline function graph, Inline chart, and one **Preset:** entry for each saved preset |
| **Pages** | Page, Database (a new sub-page or sub-database, linked right here) |

An exact name comes first: `/table` lists **Table** before anything that only mentions tables. If you cancel a picker you opened from the slash menu (a database value, say), the `/query` you typed is removed again.

**Icons in text.** `/icon` → **Inline icon** puts an icon at the cursor, sized like the text, in the colour you pick (or the text colour); click it later to change or remove it. **Block icon** adds one large icon on its own line: click it to change it, and use its block menu for **Colour:**, **Size:** (16 to 256 px) and **Align:**. Exports show the emoji or `[name]`.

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
| ` ```js ` then Space or Enter (three backticks, optionally a language) | Code block in that language (plain text if you give none) |

Inside text, markdown works too: `**bold**`, `*italic*` or `_italic_`, `~~strikethrough~~`, `` `code` `` and `[label](https://address)` links. While you are editing, you see the raw characters; click away and they turn into formatting. To type a special character literally, put a backslash in front of it.

A link whose address is blocked (`javascript:`, `data:`) is never made clickable: it stays as the plain text you typed.

You can also **paste markdown** with several lines and it becomes proper blocks. **Pasting an image** from the clipboard inserts an image block.

### Block types

**Headings, lists and to-dos.** Heading 1 to 4. To-dos have a checkbox; **Ctrl/Cmd + Enter** ticks it. Numbered lists renumber themselves.

**Toggles and nesting.** A toggle list folds away what is inside it. Press **Tab** to nest a block under the one above it, **Shift+Tab** to bring it back out. Any heading can also be made foldable from its handle menu, or by choosing a *Toggle heading* from `/`. **Ctrl/Cmd + Enter** folds or unfolds the block you are in.

**Callout.** A highlighted note with an icon. Click the icon to choose a preset (Info, Tip, Note, Success, Warning, Danger, Question, Quote), or **Custom icon and colour…**. A custom icon or colour (handle menu → **Colour…**) changes only that callout; **Reset to preset** undoes it. Callouts made before presets keep their look. (There is no markdown shortcut; use `/callout`.)

**Automatic callouts.** **Page options (⋯) → Other: → Automatic callouts…** (on a database: **Page options (⋯) → Database: → Automatic callouts…**) sets rules such as "When Status is Draft, show Warning: Draft, not reviewed yet". Conditions: is, is not, is empty, is not empty, contains, is before, is after (dates, numbers, or "today"). Rules on a page also apply to its sub-pages; rules on a database apply to its row pages; rules on a template are copied into pages made from it. The nearest page with rules wins. Matching callouts appear at the top, marked "automatic", and change as properties change. **Pin as block** turns one into a normal callout.

**Quote.** A quoted passage. Colours work here too.

**Code.** Monospaced text, with **Language** (plain, js, ts, python, json, html, css, bash, sql, java, c, go, rust, markdown) and **Copy code** in the block menu. The language shows quietly in the top-right corner. Enter adds a new line inside it; **Ctrl/Cmd + Enter** leaves the block and starts a new paragraph below. Tab inserts two spaces.

**Table.** A grid you type straight into. Controls under the table set the number of **Rows** (up to 100) and **Columns** (up to 12), and whether the first row and first column are headers. This is a simple text table; for data you want to sort, filter or calculate, use a [database](#4-databases).

**Tables.** Right-click or long-press a cell (or press Shift+F10 in it, or use the handle) for the table menu: **Header row**, **Header column**, **Row N** (add above, add below, delete, height…, reset height), **Column N** (add left, add right, delete, width…, reset width), **Table size:** (**Rows…** and **Columns…** for an exact size, **Reset column widths and row heights**) and **Data source:** (**Set as data source** / **Unset data source**). Row and column actions apply to the cell you opened the menu on. Headers are bold with a heavier line. Drag the right edge of a top-row cell to change a column's width, or the bottom edge of a first-column cell to change a row's height (double-click to reset). Sizes use px, em or rem; a bare number means px. A table used as a data source always reads its first row as column names.

**Columns.** Two to four side-by-side columns. Each is a mini-page of its own: drag blocks into and between them with the handle. To make columns from blocks you already have, drag a block by its handle onto the left or right edge of another block (a vertical bar shows where); dropping on the edge of a block inside columns adds a column there, up to four. In the block's handle menu, **Column count:** (2, 3 or 4) changes the count; **Remove columns…** turns the columns back into regular blocks after asking ("The blocks in the columns stay, in reading order, as regular blocks. Nothing is deleted."). While you edit, columns show a dashed outline, and an empty column says "Drop blocks here". Dropping a block in a column's empty space puts it at the end of that column. **Random order** shows the columns in a random order each time you open the app; the saved order stays as it is.

**Image.** Choose **Upload Image** (pictures are shrunk to fit), or paste a link with **Embed Link**. Add a caption underneath. You can also paste an image straight in. If an image from another website won't load, upload the file instead.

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

**Synced block.** Turn any block into a synced block from its handle menu. Edits made to it show up everywhere the same synced block is used, which makes it good for something you repeat on many pages, such as a footer or a contact box. Use **Make independent copy** to break the connection. A synced block cannot contain itself.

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

**Presets** keep record previews consistent. In Preview settings, **Save as Preset…** stores the current display on the database itself. Other blocks can pick it under **Use preset**, and **Edit Preset** changes every block that uses it, on every page. **Detach** gives one block its own copy. Deleting a preset leaves each block with a copy of it. Changing the **primary key column** changes it for the database everywhere.

### Inline chips: database values and dates

In any text block, type `/` and choose **Database value** or **Date**, or type `{{` and pause for about half a second: the **Insert database value** picker opens. If you keep typing instead, you write a token by hand, so `{{= 1+2}}` (a formula) and `{{date:2026-12-01}}` (a date) work as typed. Esc on a chip you have just started discards it. For a value, pick a database, then the row's key (its primary key, the same one Record preview uses), then a column. The chip shows that cell's current value and updates when you edit the row; click it to open the row. If the database, row or column is gone, the chip says **Not found**. In edit mode you see the raw token, `{{value:<db>|<key>|<column>}}`; Backspace right after a token deletes it whole. Markdown export writes the current value as plain text; Denotation JSON keeps the token.

**Preset chips.** A preset saves a database and column (and optionally a fixed key) so you can drop in the same kind of chip quickly. To make one, type `{{`, pick a database, row and column, then choose **Save as Preset…**, name it and optionally tick **Always use this key**. To use one, type `/` and pick **Preset: <name>** (then choose the key), or pick it from the Presets list after `{{`. Editing a preset (name, column, fixed key) updates every chip using it; press the pencil next to it in the `{{` picker. Deleting a preset shows how many chips use it, and those chips then show **Not found**.

### Constants

Open **⋯ → Repository: → Constants…** to name values you reuse, such as `foundedyear = 2029`. Each constant has a name (letters, digits, `_` and `-`, unique in the repository), a type (text, number or date), a value and an optional format (decimals and thousands separator for numbers, short or long dates).

- In any text block, type `@` and a few letters of the name, then press Enter (or click) to insert it as a chip. Press Escape or keep typing to keep plain text.
- Change the value in the dialog and every chip updates. Renaming keeps existing chips (but formulas that use the old name show `#NAME?`). Deleting asks first and tells you how many chips use it.
- In database formulas use `foundedyear` or `const("foundedyear")`. Databases recalculate when opened.

### More inline chips

Type `/` for:

- **Page chip:** icon and live title; click to open. Also `@` then "… as chip".
- **Checkbox:** click to tick; saved in the text.
- **Status tag:** click to switch status. Edit the list with **⋯ → Repository: → Statuses…** (default Todo, Doing, Done).
- **Constant.**
- **Inline formula**, for example `{{= 2030 - foundedyear}}` (you can also type it straight in). It can use constants, `value("Database","Key","Column")` and `preset("Preset name","Key")`. Mistakes show a red dashed chip; hover it for the message.

Markdown export writes the resulting text (a checkbox becomes `[x]` or `[ ]`).

### Links, embeds and the graph

Type `[[` to link a page and pick it from the list. The link always shows the page's current title. Start with `x[[` for a **hidden link**, which works the same but draws no line in the graph. `![[` **embeds**: pick a page, then a heading (its section shows inline, read-only) or **Choose blocks…** (up to 12). An embed that would include itself shows a warning instead. Typing `[[Exact title]]` also works. The bottom of every page lists **Linked from**.

Markdown export writes `[[Title]]`, `x[[Title]]` and `![[Title#Heading]]`.

### The graph

The graph shows how your pages link. Open it with **⋯ → Graph**. It opens on the repository you are in, and **Whole workspace** in its list shows everything. **⋯ → Repository: → Repository graph** opens the current repository directly.

Drag to move, scroll or pinch to zoom, and click a node to open it. You can filter by repository or title, hide unlinked pages, or show every row of chosen databases. **List** is a keyboard-friendly alternative. `/graph` adds a graph block.

- **Local graph:** **Page options (⋯) → Graph: → Local graph** shows the pages around the current one (1 to 3 steps). On a database it shows the database with its rows.
- **Rows and relations:** database rows join their database by a faint line. **Relation** columns draw dashed orange lines between rows (separate from `@` links). The legend names each line, and **Relations** turns them off. A very large database draws its first 1,500 rows, and **Show more** raises the limit.
- **Graph appearance…** (**Page options (⋯) → Graph: → Graph appearance…**) sets one page's node icon, colour, size and shape.
- **Rules…** styles nodes by property for a whole repository, for example "Status is Done → green". Each rule sets an icon, a colour, a size and a shape (Circle, Square, Diamond, Triangle or Ring). The top-most matching rule wins. Rules can't use custom icons yet.
- **Node Size Scaling** sets the default size: **Fixed**, **Link Count** (more links, bigger) or **Letter Count** (longer title, bigger). A rule's size replaces it for the nodes the rule matches, and a page's own size from **Graph appearance…** wins over everything.

### Terms

In the Terms panel each category heading folds its terms away; click it again to open it. A search shows every match.

A term is a named word or phrase you define once and reuse as a bold chip. Open **⋯ → Repository: → Terms…** and press **Add Term**. Give it text and, if you like, a short definition, a category and subcategory, a colour and an icon (a Lucide icon or an emoji, shown to the right of the text). In any text, type `@` and start the term's name, or type `/Term`, to insert it. Edit the term once and every chip updates. Hover, focus or tap a chip to read its definition (Esc closes it).

**Full name and abbreviation.** A term's Text is its full name; add an optional **Abbreviation** (up to 20 characters), for example Stun (STN). **Show terms as** in the Terms panel picks how chips, lists, structured cells and exports show terms: **Full name** (default), **Abbreviation**, or **Both** (`Stun (STN)`). Typing `@name`, `/Term` or a term name in a structured column matches either; an exact full name wins over another term's abbreviation.

**Groups and levels.** Any Term can become a group: open it in Terms, choose **Make This a Group** and add members with **Add member…**. Members can be Terms or other groups, so groups can nest (@All holds @Group1 and @Group2) and mix (@Group3 holds @Group2 and @Term1A); a Term can sit in several groups, but a group can never contain itself, directly or through another group (such a choice is greyed out as "would loop"). The list shows a **Group · L2** badge and a folded list of each group's contents, and the **Show** menu filters by groups or by level. Every Term has a **Level** from 0 (default) to 9. Lower levels come first in the Terms panel and in every Term picker (`@`, `/Term`, structured cells), then by name. In a Structured column's **Import Terms…** menu a group offers *Add it as one choice*, *Add its members* and *Add all terms inside*.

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

**Branches.** A term can be a branch of another: Long Branch and Short Branch under Branch. Use a term's **⋯** menu → **Add branch**, or type in "Branch of" in its editor (it filters the base terms as you type; clear it to make a base term again). Branches take their parent's colour, icon and category unless they set their own, and appear indented under it. Their card says "Branch of Branch" and shows the parent's definition too. A branch can't have its own branches. When you delete a term that has branches, you choose to delete them too or keep them as ordinary terms. The delete prompt shows how many chips use the term. Markdown export writes a term chip as its bold text and drops the definition.

### Locking a page

**Lock page** in the page options makes the whole page read-only: no handles, no typing. Unlock it the same way. Pages in the trash are read-only too.

---

## 4. Databases

A database is a table of **rows**, where every row has the same **columns**. With **Row pages** on (**Page options (⋯) → Database: → Row pages**), each row also opens as a full page with its own blocks: click the open icon on a row. New databases start with Row pages off: rows are data only, and opening a row shows its values. Older databases keep Row pages on. Turning Row pages off when rows have written content asks whether to **Move to Archive** or **Delete** (to the Trash) those bodies; each becomes a page titled after its row, with the row's values as properties. The rows and their values stay.

**Sub-items.** Turn on **Page options (⋯) → Database: → Sub-items** to nest rows under other rows, like tasks under a project. It adds a **Parent item** column (a relation to the same database that holds one row). In a table, sheet or list, a row's sub-items show indented under it; the arrow in front of its title folds them away (until you reload the app). On a board or gallery, a card's sub-items fold into a **N sub-items** toggle on the card (closed at first); click one to open it. A sub-item in another board column than its parent gets a card of its own. Right-click a row and choose **Add sub-item** to add one, or set a row's Parent item yourself. Filters and sorts work within each level: a sub-item whose parent is filtered out shows at the top level, and a loop (a row under its own sub-item) is shown flat. Turning Sub-items off keeps the Parent item column and its values. Calendar, feed, chart and graph views show rows unnested.

Create one from **New → Database**, or **New → Sheet** for a spreadsheet-style start (see views below). The first column is the row's title.

### Columns

**Key column.** In the column editor, tick **Key column** on a text or number column. The key column is the database's primary key (the same setting as **Primary key…**, which formulas and value chips use). Every blank or duplicate value in it is marked red with a warning icon, counting all rows even when a filter hides some. With several key columns (a composite key), the combination must be unique. Text is compared trimmed and ignoring capitals; tick **Case-sensitive** to count "Apple" and "apple" as different.

Each column has a **name** and an optional **label**. The name is what formulas use (`[unit_price]`, `#self.unit_price`, `LOOKUP([items], "unit_price")`): lowercase letters, digits and `_`, not starting with a digit, at most 64 characters, unique in the database. The label is free text (up to 80 characters) shown in headers, cards, row pages, menus and charts; with no label the name is shown. Renaming a name updates the formulas, LOOKUPs in other databases, row templates and rules that use it; changing a label changes only the display. In a new column, typing a label first suggests a name. CSV and Markdown exports use labels as headers; CSV import matches a header to a column's name or label.

*Older databases* had free-text column names. They were converted once, automatically: invalid names became snake_case (`Unit price` → `unit_price`), formulas followed, and labels were left empty until you add them. Names with capitals (columns, databases, repositories, properties and aliases) were later made lowercase the same way: a clash gets `_2`, and the old text became the label (or title) where there was none.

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

One database can be shown in many ways at once. The tabs above the data are **views**; click **+** to add another, and use the arrow on the selected tab to **Rename**, **Duplicate**, **Show as:** (switch its type) or **Delete view**. Deleting a view never deletes rows.

**Row icons.** Each row's icon shows before its title in Table and Sheet views and on board, gallery and list cards. In editable Table and Sheet views a faint **—** marks rows without an icon: click or tap it (or focus it and press Enter / Space) to pick one, with the same picker as on the row page. Right-click or long-press an icon to remove it. Read-only and locked views show icons but don't change them.

| View | Good for |
|---|---|
| **Table** | The classic grid. Click a cell to edit; open icon on each row opens it as a page |
| **Sheet** | Spreadsheet feel. Arrow keys move, Shift extends a selection, Enter, F2 or just typing edits a cell, Delete clears it, **Ctrl/Cmd + C / V** copy and paste (including to and from Excel or Google Sheets). A footer row can total each column (Count, Sum, Average, Min, Max…) |
| **Board** | Cards in columns by a field (a select or checkbox by default). Drag cards between columns to change the value. An empty Board offers **Choose a Group…** |
| **List** | A compact list, one row per line |
| **Gallery** | Cards in a grid |
| **Calendar** | Rows on a month grid, based on a date column. Choose which date column with the **Date** button; use the arrows to change month. Rows with no date wait underneath |
| **Feed** | A stream of posts: each row's title, date and the start of its text |
| **Chart** | Bar, line or pie. Pick the **X axis (group by)**, and the value: row count, or Sum, Average, Min or Max of a number column |
| **Dashboard** | A ready-made overview: counts and totals for your number and checkbox columns, plus charts |
| **Graph** | Rows as nodes and relation columns as edges, see [Graph view](#graph-view) |

Boards, lists, galleries, the calendar and feeds all have an add button so you can create a row right there.

**Row height.** In a table or sheet view, **Row height…** (toolbar **⋯**, or the view tab's menu) sets Compact, Normal or Tall, or a custom size, for that view only.

### Graph view

Add a view with **+** and choose **Graph**, or switch a view with **Show as:**. Every row is a node, laid out by force; drag to move, scroll or pinch to zoom, click a node to open its row. Filters and sorts of the view decide which rows appear. The **Fit** button resets the zoom. **Nodes as a list** under the graph lists the same nodes for keyboard and screen readers.

**Graph** in the toolbar (the settings) has:
- **Edges from**: which Relation columns draw lines. Up to two one-way relations, or one two-way relation. Without one, you see the rows only.
- **Colour by**: a Select or Choice column; each option gets a hue.
- **Size by**: a Number column; nodes grow with the value. The default is the number of links.
- **Sources**: up to 4 other databases drawn in the same graph, each with its own node shape, its own edge columns and its own legend entry. Rows they link to that are not in the graph appear as rings.

**Link mode** (toolbar switch) links rows by hand. With the pointer, drag an arrow from one node and release it on another: it latches onto the target and writes the link into the relation column (a Back-reference writes into the relation it mirrors). Releasing on empty space does nothing. On a touch screen, tap one node, then another. From the keyboard, use the node list: pick a node, then another. When several relations are drawn, choose which one Link mode writes with the buttons next to the switch. For a "One row" relation the new link replaces the old one. To remove a link, tap or click its line and choose **Remove link** (or use the remove button in the list). Each link or removal is an ordinary row edit with one **Undo** toast. Link mode is off in read-only and locked views, and it refuses a database that is locked, trashed or archived.

### Filter, sort, group

A Table or Sheet on its own page scrolls inside its box: the title, the toolbar and the column header row stay in place, and the scroll bars sit at the bottom and right of the window.

The toolbar above the data has:

- **Filter:** add one or more rules, such as "Status is Done" or "Amount greater than 100". Choose whether **all** or **any** rules must match. The available conditions depend on the column type (contains, is, before, after, is empty, checked, and so on). **Clear Filters** removes them.
- **Sort:** sort by one or more columns, each ascending or descending. Empty values always come last. **Clear Sorting** removes them.
- **Group:** group rows by any column (not offered for Calendar, Sheet, Chart and Dashboard).
- **Properties:** choose which columns this view shows. The first column (the title) always stays.
- **Layout…** (Table and Sheet; in the toolbar's **⋯** menu and the view tab's menu): **Wrap all cells** or wrap particular columns, **Freeze columns:** (the first 1, 2 or 3 stay in place when you scroll sideways), **Column display:**, **Column width:** (Narrow, Medium, Wide, Extra wide) and **Reset column widths**.

Press **Alt+Shift+F** to open Filter and **Alt+Shift+S** to open Sort while focus is in the database (**Option** on a Mac). **⋯ (More) → Show toolbar labels** (or **Hide toolbar labels**) writes the tool names next to their icons (remembered, and shared by every database view).

Filters, sorts and layout are saved per view, so a "Done" view and a "To do" view of the same data can sit side by side.

### Linked views

Want the same data in two places? **New → Database view of:** or **Sheet view of:** and pick the source database. You get a new item in the sidebar, with its own filters, sorts and layout, that **always shows the same rows** as the original. Edit a row in either place and both update. Adding a row works from either one. If the source database goes to the trash, the linked view says so; restore the source to bring it back.

### Database views in a page, and data sources

**Show a database inside a page.** Type `/view` (Database view) and pick a source: databases marked as data sources come first, then your other databases, then tables marked as data sources. Then choose a tab: one of the source's own views (always showing its current filters and layout), or **Custom**, a view that belongs only to this block (its own layout, filters, sorts, groups and column display). Rows you edit or add in the block are the source's rows. The block's ⋯ menu (or right-click / long-press its header) can change the source, open it, copy a source view into a custom one, or turn a custom view into a view of the source. If the source is in the trash, the block says so. Tall tables scroll inside the block.

**Data sources.** Right-click a database in the sidebar and choose **Other:** → **Set as data source** (**Unset data source** turns it off), or use **Page options (⋯) → Database: → Data source**. It stays in the tree with a small badge and is listed first in every source list: view blocks, **New → Database view of:**, value chips and record previews. It's still an ordinary, editable database.

**Tables as data sources.** In a `/table` block's handle menu choose **Data source: → Set as data source**, give it a name and pick a key column (**Set as Data Source**). The first row becomes the column names. The table then appears as "Table: <name> on <page>" and can be shown in a view block, used in value chips and previewed, read-only (edit the table block itself). **Data source: → Convert to database…** turns it into a real database next to the page and replaces the table with a view of it.

### Import and export CSV

- **Create a new database from a CSV file:** **New → Database from CSV…** and choose a `.csv`, `.tsv` or `.txt` file. The first line becomes the column names. Denotation guesses each column's type (number, checkbox for true/false/yes/no, date for `YYYY-MM-DD`, otherwise text) and works out the separator (comma, semicolon, tab or `|`). Up to 5,000 rows and 1,000 columns ("Too many columns (N). The limit is 1000.").
- **Add rows to an existing database:** **⋯ → CSV: → Import rows from CSV…** in the toolbar. Columns are matched by name; if no names match, the columns are matched by position instead.
- **Export:** **⋯ → CSV: → Export view as CSV…** saves what the current view shows (so filters and sorts apply). Text cells that start with `=`, `+`, `-` or `@` get a leading `'` so a spreadsheet opens them as text, not formulas.

---

### Custom (JSON) columns

Choose the column type **Custom (JSON)** and write a type, for example `Dictionary{name: String, level: int(1..99), stats: Dictionary{hp: int, sp: int}}`. Building blocks:

- `String`, `bool`, `int`, `float`; ranges `int(0..10)`, `float(..1.5)`
- one of several words `("low", "mid", "high")`; any of several `Array[("a", "b")]`
- lists `Array[T]`; fixed fields `Dictionary{key: T, …}` (nest freely); any object `Dictionary`
- alternatives `String | Dictionary{…}`

Click a cell to edit it in a form (number fields with sliders, pickers for choices, add/remove/reorder for lists, a shape switch for alternatives) or in the **Raw JSON** tab. Numbers outside their range are clamped when you leave the field. Values that don't match the type are kept as written and marked with a warning icon and the reason. The row page shows the full form. Filters and sorts can read a field: type a path such as `stats.hp` next to the property. CSV export writes the JSON text.

**Type library.** Types you reuse can live in the repository: **⋯ → Repository: → Types…** lists them, and you add, rename, edit, delete or see where each is used. In the column editor, **Type source** is **Own** (a type written in this column) or **Linked** (a library type; edit it once and every linked column follows). **Save as a library type** keeps a column's own type in the library. In type text, `@Name` uses a library type inside another. Values are stored with internal ids and shown with names everywhere (cells, CSV, Markdown, AI access, formulas, filter paths), so renaming a field or option never breaks a value. If a type text edit removes a key or option that values still use, Denotation asks for each one whether it was **removed or renamed to…** something, so nothing is lost by accident. Columns made before this are converted once, when the repository loads.

**Edit columns as JSON** (column header menu, or **Properties → Edit Columns as JSON…** in the toolbar) edits the whole column setup as `{ columns, columnGroups }`. It's checked before saving, with a message for each problem. Keep each column's `id` so its values survive; removing a column asks first. For a Custom (JSON) column, a pasted new type keeps existing values: fields and choices are matched by name, and unmatched ones are kept as extra keys.

### Column groups

In a column header's menu choose **Group with…**, pick the columns and name the group. Grouped columns sit next to each other under a label row in tables and sheets. Click or right-click a label to rename it, add or remove columns, collapse or expand it (each view remembers its own), add a subgroup (two levels at most) or ungroup. Row pages and record previews list properties under their group headings.

### Column display

Each column can show values as **Clip** (default), **Wrap**, **Marquee** (long text scrolls sideways; it stays still with reduced motion), **Obfuscate** (`———` until you open the cell) or **Hide contents** (a narrow blank column). Set it in the column editor for all views, or per view in the column header menu (**Display in this view:**), **Properties**, or **⋯ → Layout… → Column display:**. Search, filters, sorts, formulas and exports always use the real value. Obfuscate is for tidiness and screen privacy, not security. **Column width…** in the column menu sets a width from the keyboard or on touch.

On a phone, tap a calendar day to see its rows and add one.

### Right-click menus in databases

- Right-click a row, card or post in any layout (long-press on a phone, or Shift+F10 / the Menu key on a focused item) to open, duplicate, copy a link to, or delete it. Delete asks first and can't be undone.
- Right-click a column header in a table or sheet to edit the column (**Edit column…**), sort by it (**Sort ascending**, **Sort descending**, **Clear sorting**), hide it in this view, change its display or width, group it, or add a column.
- Right-click a view tab to rename, duplicate, switch its type (**Show as:**) or delete the view (the active table or sheet view also has **Layout…** and **Row height…**).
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

A database has a **name** (an identifier, like a column's) and a **label** (its title). Open the database's **Page options (⋯) → Database: → Rename…** to change both, and **Page options (⋯) → Database: → Primary key…** to choose the column (or several) whose value names a row; the default is the first text column. Older databases got a name made from their title once. Renaming a database updates formulas that use the old name.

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
5. Press **File Feedback** (or **Cancel**, which leaves no trace).

The first one creates a database called **Feedback** in your repository, with the columns *Title*, *Type*, *Status* (Open, In progress or Done) and *Details*, and two views: **All feedback** (a table) and **By status** (a board). Each item is a row and a full page. Move items across the board as they progress. A database from an older version called **Tickets** is renamed to Feedback automatically.

---

## 7. Your data

### Where it lives

Denotation has no server. In a normal browser, everything is stored in that browser's own database (**IndexedDB**), for the exact address you opened. The sidebar footer says **Storage: this browser**. Its **Refresh** button (circular arrows) reads the latest changes from storage now and redraws the open page: with a main folder it syncs right away, for example after the AI assistant changed files. After updating from an older version, your data moves there from the old localStorage by itself on the next start (close other Denotation tabs first); if the move can't finish, the app keeps using the old storage and shows a note.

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

Open **⋯ → Manage:** at the top of the sidebar. It is grouped by what you get.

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

Names are tidied so they work on every computer, and links between pages become ordinary relative links.

Blocks come out as plain Markdown where it has a form for them:
- A **toggle** is `<details><summary>…</summary>`, and a heading with blocks inside is `<details><summary><h2>…</h2></summary>`. Both import back as toggles.
- A **callout** is a `> [!NOTE]` quote. On import, the GitHub alert types (Note, Tip, Important, Warning, Caution) become callouts.
- A **table of contents** is a nested list of the page's headings. Code fences are made longer than any run of backticks inside the code, and image captions are escaped.
- A picture that has no stored file is written as `[image: caption]`. A bookmark with an unsafe link (for example `javascript:`) is written as plain text.
- **Pivot tables, breadcrumbs and graphs** are not exported.
- Blocks nested inside a plain paragraph or list item come back as ordinary blocks one after the other, not as children. Images that were uploaded as files are written as their originals into `attachments/<name>`; older pictures are written from their stored copy.

**Import** offers:
- **File…:** pick one or more `.zip`, `.json`, `.md` or `.csv` files.
- **Folder…** (Chrome or Edge on a computer): read a whole folder, for example an Obsidian vault.

What happens depends on the format:
- A file that isn't a Denotation backup is refused with "This file isn't a Denotation backup."
- **Denotation JSON** (a ZIP or JSON export) **restores**: pages and rows with the same identity are overwritten, new ones are added, nothing is deleted.
- **Markdown** never overwrites anything. A ZIP or folder becomes a **new repository** named after it, so importing twice gives two copies. Folders become sub-pages, `.csv` files become databases, front-matter `title:` or the first `# Heading` becomes the page title, pictures next to the notes are embedded (up to 200 KB each), and `[[wiki links]]` become page links. Hidden folders like `.obsidian` are skipped. A file that can't be read (damaged, or not valid data) is skipped and the result lists it: "Skipped: path (reason); …". A ZIP with a damaged entry says which one: "Corrupt ZIP (damaged compressed data): <entry>". Files may start with a byte order mark.

Exporting and re-importing is also how you move your workspace to another browser or computer.

Smaller exports are available too: **Export…** for a page, row or database (**PDF**, regular **Markdown** or **CSV**; see [Export](#export-pdf-markdown-csv)), and a database view's **⋯ → CSV: → Export view as CSV…**.

> **Make a backup now and then.** Browser storage is convenient but not permanent. Exporting once a week, or before clearing your browser, takes ten seconds.

### Storage: main and backups

In Chrome or Edge on a computer, **⋯ → Settings → Storage & sync → Storage** lets you choose where your workspace is kept besides this browser.

**Add a location.** **Add location… → Folder as main…** or **Folder as backup…**, then pick a folder. (Google Drive and OneDrive are also available, see *Adding Google Drive or OneDrive* below. You can still pick a folder inside a Dropbox or similar folder on your computer.) Denotation only writes its own files there: `denotation.json`, `pages/`, `rows/`, `tombstones/` and `permissions.json`. Anything else in the folder is left alone. See *Folder layout* below for what goes where. A folder named `_temporary` is yours for local-only things (backups, scratch notes, exports): Denotation never reads, writes, syncs or deletes anything inside it, on a computer folder or in the cloud.

**Folder layout.** Each repository gets its own folder, named after the repository's name (for example `my_notes/`), not its label. Changing the label never moves the folder; changing the name moves it at the next sync. Folders written by earlier versions with the label are moved to the name automatically on the first sync; a folder that differs only in capitals is kept as it is. Copies you made yourself are left alone. Update Denotation on every device together: an older version would move folders back.

```
<your folder>/
  denotation.json          the manifest (it says layout 2)
  permissions.json         AI access settings
  <repository name>/
    repo.json              the repository page
    pages/  rows/  tombstones/
    files/                 <id>.<ext> original files, each with <id>.<ext>.json (name, type, size, checksum)
  _workspace/              pages outside any repository (pages/ rows/ tombstones/ files/)
  _temporary/              yours; never touched
```

- **Older folders.** A folder written by an earlier version has `pages/`, `rows/` and `tombstones/` directly in it. Denotation moves it to the new layout on the first sync: every record is written in its new place and read back before the old copy is removed, and anything it can't read is left alone. A folder with a newer layout than your Denotation understands is refused, so update the app first.
- **Encrypted locations** name the repository folders by opaque ids instead of names, so names are not exposed.
- **Files.** Images are stored once as their original bytes. Google Drive takes files up to 25 MB (resumable upload); bigger ones stay in this browser and a warning says so. OneDrive does not store files yet.
- The assistant connector reads both layouts and writes into the repository folders (see [source/mcp/README.md](source/mcp/README.md)).

**Main** (at most one): your workspace syncs with it both ways.
- **Auto** (default): Denotation pulls the main's changes when you connect, and whenever the folder has a newer version (checked when you come back to the window and every 30 seconds). Your edits are pushed every 5 minutes (choose 5, 10, 15, 30 or 60 under **Auto push every** in Storage), and right away when you close or leave the tab. The footer shows how many changes are waiting and when the next push is. When both sides changed the same page, the newest version wins.
- **Manual:** nothing happens on its own. Use **Pull** (main → this browser) and **Push** (this browser → main) from the ⋯ menu, the Storage dialog or the footer. Pulls and pushes (including automatic pulls) share a **30-second cooldown**: after one runs, the buttons stay clickable but say "wait Ns", and clicking says "Push is available in Ns…". The footer tells you about *changes not pushed* and when *the folder has newer changes*.
- **Warnings:** **Push** warns you when the folder has newer copies than yours ("The folder has newer changes"), and **Pull** warns you when the folder's copies are older than yours ("This browser has newer changes"). The warning lists the pages with both dates. Choose **Cancel**, **Merge (keep newest)**, or **Push anyway** / **Pull anyway** to overwrite.
- Deleting a page on one computer also deletes it on the others (unless someone edits it again afterwards).

**Backups** (any number) are **copy-only**: Denotation copies your workspace into them after each sync, but never reads them on its own. Each backup has:
- **Back Up Now**, which copies this browser to that backup right away instead of waiting for the next sync. A toast says "Copying to "X"…" until it is done, then "Copied to "X"." Back Up Now also re-reads the whole backup, so files changed outside Denotation are repaired. Ordinary copies only write what changed.
- **Restore Backup**, which brings the backup's pages and rows back (after a warning; the button reads "Reading…" while the backup is read). Pages created since the backup are kept.
- **Make Main**, which turns it into the main; the old main becomes a backup. Denotation checks first that the location can be reached: if not, it says "Could not reach "X", so nothing was changed." and changes nothing. The new main shows "last synced never" until it really syncs.

**Make Main** and **Restore Backup** are disabled ("Wait for the copy to finish") while a copy is running. A location in error shows **Try Again** (for a backup it runs the copy, for the main it reconnects), and retries show as "Retrying…". Adding a main says how much was loaded and saved, for example "Connected "vault". 5 items saved."

**Damaged files are never written over.** If a file in a location can't be read (it is cut off or not valid), Denotation leaves it exactly as it is, skips it and tells you in Storage: "1 file couldn't be read and was left as it is: … Fix or remove it; it syncs again after that." Files that couldn't be copied are listed the same way. If the location's main file, `denotation.json`, is damaged, sync stops with "denotation.json can't be read … Nothing was changed; fix or remove that file and sync again." The AI connector stops the same way, and a damaged `permissions.json` is never rewritten. Records nested deeper than 512 levels are refused.

**Remove** stops using a location; its files stay where they are. After a restart, your browser may need your permission again: the footer says so, and your first click anywhere asks for all locations at once (Chrome can offer **Allow on every visit**).

Other browsers (Firefox, Safari, phones) can't use folders. Use Google Drive, OneDrive or the ZIP export instead.

**Adding Google Drive or OneDrive.** Open **⋯ → Settings → Storage & sync → Storage → Add location…**, then choose Google Drive or OneDrive as main or as backup. Enter a workspace folder name (default "Denotation"; use the same name on every device). For Google Drive, pick where the workspace lives:
- **Folder in My Drive:** visible in Drive. Denotation only sees the files it creates.
- **Full Access (Existing Files):** the same folder in My Drive, but Denotation also sees files that were already there (added by hand, by Drive for desktop or by another device). Google asks for access to your whole Drive, but Denotation only ever reads, writes or trashes files inside that workspace folder, and skips Google Docs and shortcuts. The site's Google project must list the `drive` scope; while it is in testing, your account must be one of its test users.
- **Hidden App Folder:** not visible in Drive. Denotation only sees the files it creates.

Press **Sign in…** and allow access in the window that opens. With **Full Access (Existing Files)** you don't type a folder name: after you sign in, a folder browser opens on My Drive. Click a folder to open it, use the path at the top to go back up, and press **Use this folder**; Denotation's files (denotation.json, pages/, rows/ …) go inside it. Nested folders work (for example Work › Notes › folder_a); My Drive itself can't be the workspace folder. **New folder…** creates one inside the folder you're viewing, and **Cancel** adds nothing and forgets the sign-in. Pick the same folder on every device. Denotation remembers the folder itself, not its name, so renaming or moving it keeps sync working. If the folder is deleted or trashed, the location shows an error: remove it and add it again. Only My Drive can be browsed, not *Shared with me* or shared drives. **Change Folder** on a Google Drive location points it at another folder and keeps it as the main or backup with the same sync settings, so you don't need to remove and re-add it. A *Folder in My Drive* or *Hidden App Folder* location first switches to full access (Google asks for access to your whole Drive; Denotation still only touches the folder you choose). A main merges with the new folder the way a newly added main does (nothing in this browser is deleted because the new folder lacks it); a backup gets a full copy. Nothing in the old folder is moved or deleted. Folders on this computer have **Change Folder** too (Chrome or Edge): pick another folder and the location keeps its role and sync settings, merging the same way. If pop-ups are blocked, you can sign in in the same tab; the page reloads and adds the location.

Google sign-ins last about an hour and OneDrive sign-ins about a day. When one runs out, the location shows **Signed out**: press **Sign in…** to resume; your edits stay in this browser meanwhile. Encryption, Pull / Push, auto sync and restoring from a backup work as they do for folders. Requests to Google Drive or OneDrive give up after about a minute (a bit longer for big files) with "Google Drive didn't answer in time. Check your connection and try again." Records over 4 MB stay in this browser only (a warning says so); files follow the limits above. If an entry says **not available yet**, the site owner hasn't added a client ID for it yet.

### Let an AI assistant use your workspace

Assistants such as Claude Code can read and change your workspace through a small local connector (an MCP server that comes with Denotation). You decide exactly what they may do.

**1. Set permissions.** Open **⋯ → Settings → AI → AI Access**. For each action (**Read**, **Create**, **Edit**, **Delete**) choose:
- ✗ **No:** not allowed.
- ✓ **Yes:** allowed.
- – **Ignore:** not set here, so the level above decides.

That's the **workspace** setting. To set one page or database differently, right-click it in the sidebar (or long-press, or Shift+F10) and choose **Other:** → **AI access…**. For the repository, use **⋯ → Repository: → AI access…**. The closest setting wins: a page's own choice, then its parent's, and so on up to its repository, then the workspace. Rows follow their database. If nothing says Yes, the answer is **No**, so by default assistants can do nothing. The page dialog shows the effective result and where it comes from.

**2. Connect.** The connector works on a [connected folder](#storage-main-and-backups), so connect one first (Chrome or Edge). Then add the connector to your assistant. For Claude Code:

```bash
claude mcp add denotation -- node <path to Denotation>/source/mcp/denotation-mcp.mjs --folder <path to your folder>
```

It needs [Node.js](https://nodejs.org) on your computer. Other assistants and options are in [source/mcp/README.md](source/mcp/README.md).

**3. Use it.** Ask the assistant to list, read, search, create, edit or delete pages and rows. Anything not allowed is refused, and pages it can't read stay invisible, titles included. Archived pages are hidden from its page list and search unless it asks to include them. Its changes show up in Denotation when you switch back to the window, or within 30 seconds: the assistant marks the folder as changed and Denotation then pulls (in manual mode use **Pull**). Press **Refresh** in the sidebar footer to pull at once. If an assistant edits the folder's files directly instead of through its tools, it should call its **refresh** tool afterwards so Denotation notices.

> **Keep the folder private to the connector.** Permissions are checked by the connector. An assistant that can also open files directly (for example one started inside that folder) could get around them.

### Security and PIN lock

Open **⋯ → Settings → Privacy → Security** and press **Set PIN Lock** to set a 4- or 6-digit PIN for this browser.

- With a PIN, Denotation opens on a lock screen. It locks itself after the idle time you choose under **Lock when idle** (Never, or after 1, 5 or 15 minutes, or 1 hour; the default is 5 minutes). **⋯ → Lock now** locks at once.
- On its own, the PIN hides the app on this device. It doesn't encrypt your pages. For that, turn on encryption (below).
- With a PIN set, your Google Drive and OneDrive sign-ins are stored encrypted. While the app is locked, cloud sync pauses ("Locked") and carries on when you unlock. Removing the PIN keeps you signed in.
- After a wrong PIN, input is blocked for 3 seconds. There is no PIN reset. If you forget it, choose **Forgot PIN? Reset This Browser** on the lock screen.
- **Change PIN** and **Remove PIN** appear once a PIN is set.
- Locking reaches every open tab: **Lock now**, the idle lock, and setting or changing the PIN lock all open Denotation tabs in this browser. The idle timer counts activity in any tab. Removing the PIN opens the other tabs again.

**Reset Local Cache** (**⋯ → Settings → Privacy → Security**) deletes all Denotation data in this browser: pages and rows, original files, preferences, the PIN, the AI access copy and storage-location links. Folders on disk are not touched. To confirm, type the 8-digit number shown (a new one each time), then press **Delete Everything**. Export first if you have no main storage location or have unpushed changes. Other open Denotation tabs stop saving, show "Reset in another tab. Reloading…" and start fresh.

**Linked images.** **⋯ → Settings → Privacy → Linked images** is **Load automatically** (default) or **Click to load**. A picture linked from another website tells that site when you open the page. With **Click to load**, each one shows a placeholder (alt text and site) with a **Load image** button that loads just that picture until you leave the page. Uploaded pictures always show.

### Encryption

Encryption needs a PIN. It is under **⋯ → Settings → Privacy → Security**.

- **Encrypt Storage** encrypts every page and row file in your main location and backups, with a key unlocked by your PIN. Folder and file names stay visible. Every location must be connected, and you can export a backup first. Progress is shown, and an interrupted job continues on the next unlock. **Turn Off Encryption** decrypts every file again, resuming if interrupted.
- When you turn it on, a **recovery key** (8 groups of 4 characters) is shown once. Save it: it's the only way back if you forget your PIN. Tick **Keep recovery key in the app** to see it later with **Show Recovery Key** whenever the app is unlocked. Changing that setting later makes a new recovery key.
- **Encrypt Browser Copy** encrypts the pages kept in this browser too (off by default).
- **Another device:** when you connect an encrypted folder, enter that folder's PIN or its recovery key. If it differs from this device's PIN, you're asked for this device's PIN too. Until then the folder shows **Encrypted — unlock to sync** and nothing is written to it.
- **Changing the PIN** re-protects the key everywhere. **Removing the PIN** needs encryption turned off first.
- A 4 to 6-digit PIN can be guessed by someone who has a copy of the files, so keep the files private. If you forget the PIN and lose the recovery key, encrypted data can't be recovered. The AI access connector can't read encrypted folders.

**Password-protected exports.** **⋯ → Manage: → ZIP file with password…** has a **Protect with a password** option. It makes a standard AES-256 ZIP (meant for 7-Zip, WinRAR, Keka and the macOS Archive Utility, though not yet tried in those apps; Windows Explorer may not open it). JSON exports are always plain. Importing a protected ZIP asks for the password.

---

## 8. Appearance

Open **⋯ → Settings**. It has five sections: **Appearance**, **Privacy** (linked images, PIN lock and encryption), **Storage & sync**, **AI** and **About** (version, **Install App** and **Check for Updates**). On a computer the sections are listed on the left. On a phone you see the list first, tap a section to open it and use **Settings** (back) to return. The section you were in is remembered. This part covers **Appearance**. Changes apply at once and are remembered in your browser.

- **Theme**: Denotation has one clean theme in four shades:
  - **Neutral** (the default): a soft, low-glare grey.
  - **Light:** white pages.
  - **Dark:** dark pages for night use.
  - **Adapt:** follows your device's light or dark setting, and switches when it does.
- **Font**
  - **Recommended:** System sans (the default), System serif, System monospace, Noto Sans, Noto Serif and Noto Sans Mono. The Noto fonts come with the app, so they work offline and look the same everywhere.
  - **On this device:** in Chrome or Edge, **Show Device Fonts** lists the fonts on your computer (your browser asks for permission first). In other browsers, type a font name instead. These fonts only work on the device that has them, so they aren't recommended.
- **Size**: a slider from 12 to 24 px.
- **Heading sizes**: three numbers.
  - **Font size steps** is the size added for each heading level. `0` keeps the default heading sizes.
  - **Font size intercept** is added to every heading.
  - **Space above and below** is the gap in px above and below every heading (default 8).
  - A preview line shows the resulting H4 to H1 sizes.
- **Accent**: pick one of 24 hues (every 15° round the colour wheel, at 80% saturation and brightness) or grey. Text on accent buttons turns dark on light hues such as yellow. Grey shows as dark grey in Neutral and Light, and light grey in Dark. By default the accent is **Random**: a different hue each time you open the app, never grey. Choose Random again to go back to it.
- **Sidebar → Long titles**: **Marquee** (the default: a title too long for one line scrolls sideways, still with reduced motion) or **Wrap** onto up to 1–4 lines (pick the number); text beyond the last line is cut off with `…`. Term descriptions in the Terms panel follow the same choice (hover one to read it all).
- **Reset Appearance** (bottom of this tab only): puts theme, font, sizes, accent and sidebar titles back to the defaults, then offers Undo. Privacy settings, the sidebar lock and the folds are not touched.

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
| Ctrl/Cmd + click, or middle-click | Open a link or page in a new tab (installed app only) |
| Ctrl + Page Down / Page Up | Next / previous tab (installed app only) |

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
- If you cleared your browser's site data, the workspace was cleared with it. Restore from an export with **⋯ → Manage:** → **File…**.
- Check the sidebar footer. If it says changes last only until you close the page, your browser is blocking storage.

**A message says it could not save, or things stop saving.**
Browser storage is probably full (very rare with IndexedDB; with the older localStorage fallback it is around 5 MB). Export a backup, then delete large images, old pages and trashed items.

**An image won't show.**
Pictures linked from other websites are sometimes blocked, especially inside Claude artifacts. Use **Upload Image** to embed the file itself.

**I can't type in a page.**
The page may be locked. Open **Page options (⋯) → Display: → Lock page** to switch it off. Pages in the trash are read-only: restore them first.

**A page vanished from the sidebar.**
Look in **Trash** and press **Restore**. Pages inside a trashed page are hidden with it.

**A formula shows an error code.**
`#DIV/0!` is a division by zero, `#VALUE!` means a value of the wrong kind (such as text in a sum), `#NAME?` is a misspelled function, `#NUM!` is an impossible number. Check the column names in `[brackets]` match exactly, and that text is in double quotes.

**A CSV import said there is no data, or too many rows.**
The file needs at least one line, and the limit is 5,000 rows. For rows added to an existing database, at least one column name must match, otherwise columns are matched by position.

**A location says a file couldn't be read.**
That file is damaged or cut off, and Denotation has left it alone on purpose. Open the folder, fix or delete the file named in Storage, then sync again. Your pages in this browser are not affected: until the file is fixed or removed, that one item just isn't synced with the location.

**Import failed: "Not a Denotation export file".**
That `.json` file wasn't made by Denotation's own export. Use a file from **⋯ → Manage:**. Markdown and CSV files import too, as `.md` or `.csv` files or in a ZIP.

**Export gave me nothing to download.**
Some embedded views block downloads. Denotation then copies the data to your clipboard. Paste it into a text file and save it as `.json`.

**Ctrl/Cmd + K typed a link instead of opening quick find.**
Inside a block, that key makes a link. Click outside the text first, or use the search icon in the sidebar.

**Check for Updates says the update is taking too long.**
The new version keeps downloading in the background. Close and reopen the app later to get it. In a browser tab with no offline support, reload the page instead.

**Something else is wrong.**
Reload the page, since your changes are saved as you go. If it keeps happening, file **Feedback** (section 6) describing what you did, then export a backup.
