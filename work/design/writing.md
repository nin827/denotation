# Writing style

How Denotation words things, in the app and in the docs. It follows what most of the app already does. When text breaks a rule, fix the text, not the rule.

## Voice

- **Plain words, short sentences.** One idea per sentence. Prefer "use" to "utilise", "pick" to "select from the list of available".
- **Second person.** Talk to the reader: "Your workspace stays on this device", not "The user's workspace…".
- **Calm.** No exclamation marks, no "simply", "just", "easily" or "Oops".
- **UK spelling:** colour, favourite, organise, behaviour, centre, licence (noun). Code identifiers keep their own spelling (`color`, CSS).
- **Say what it does, not how it is built.** "Saved in this browser", not "Written to IndexedDB" (the technical manual is the exception).
- Contractions are fine ("can't", "doesn't").

## Labels

| Kind | Case | Example |
|---|---|---|
| Buttons (every button: dialogs, Settings, toolbars, panels, page links like **New Page**) | Title Case, naming the action | **Set PIN Lock**, **Copy ID**, **Set as Data Source**, **Add a Property** |
| Generic dialog buttons | One word | **Cancel**, **Save**, **Done**, **Close** |
| Menu items (right-click, ⋯ and other popup menus) and dropdown / select options | Sentence case | **Move to trash**, **Set as data source**, **Only this page** |
| Toggles in a menu | Name the action, not the state: the label flips | **Set as data source** / **Unset data source** |
| Submenus | Sentence case, ending in ":" | **Show:**, **Sort:**, **Move:**, **Other:** |
| Items that open a dialog or picker | End in "…" (one character, not three dots) | **Rename…**, **Set property…**, **Export…** |
| Dialog titles | Sentence case, no full stop | "Page ID", "Automatic callouts" |
| Section headings | Sentence case | "Storage & sync" |

- Title Case: capitalise every word except short articles, conjunctions and prepositions (a, an, the, and, or, of, to, in, on, as, for, with) unless first. Keep fixed spellings: PIN, ID, CSV, AI.
- A confirm button names the action ("Delete page", "Remove", "Replace"), never "OK" or "Yes". `confirmDialog` defaults to **Delete**: pass `confirmLabel` whenever the action is not a deletion.
- Title or confirm: say what will happen, and whether it can be undone. "Move 3 pages to trash?" beats "Are you sure?".
- Keep labels short: two or three words, verb first for actions.

## Messages

- **Toasts** are one short sentence. Confirmations are past tense with a full stop: "Link copied.", "Page duplicated.".
- **Errors** say what happened, then what to do: "Could not reach Google Drive. Check your connection and try Sync again." Never show only a code or a raw exception; add it after the plain message if it helps.
- **Hints and field notes** are one sentence, two at most, ending in a full stop. Say what the field is for or what changes, not how the field works.
- **Empty states** say what is missing and how to add it: "No pages yet. Click **+** to add one."
- **Tooltips and `aria-label`s** name the control in sentence case with no full stop: "Delete row", "Move up". An icon-only button always has one.
- Don't rely on colour alone: pair a state with an icon or a word ("Key", "Duplicate").

## Numbers, keys and units

- Digits for all numbers in the UI ("3 pages"), with the correct plural ("1 row", "2 rows"). Thousands with a comma: 1,500.
- A space between number and unit: 25 MB, 15 s, 64 × 64 px.
- Keys: **Ctrl/Cmd + K** form in the docs; in the app, "Ctrl/Cmd+K" (no spaces). Name a key as printed: Shift, Alt, Enter, Esc.
- Dates in examples: 2026-11-30.

## Docs

- **Bold** for every UI label, exactly as the app shows it (case and "…" included).
- Menu paths with →: **⋯ → Repository → Types…**. Right-click menus start from the thing clicked: "Right-click a page → **Other:** → **ID**".
- `Code` for things you type: `@@alias`, `/icon`, formulas, file names.
- Lead with what the feature is for, then the steps. Steps as a numbered list only when order matters.
- One topic per section. If a section needs more than about 15 lines, split it or cut it.
- No version numbers or ticket numbers in the user guide (they belong in `CHANGELOG.md` and the technical manual).
- `README.md` stays short: what it is, what it can do, how to start, links.

## Known breaks

Text that broke these rules in November 2026. Most in-app cases are now fixed; what is left is listed under Progress in `work/ticket/038-writing-style.md`.

- **Toasts without a full stop:** about 40 ("Page duplicated", "Copied", "Link copied", "PIN removed", "Restored").
- **Errors with no next step:** about 40, including about 15 toasts that show only a raw `e.message` and about 25 storage-adapter errors ("Invalid PIN.", "Unknown storage location.").
- **Dialog titles in Title Case:** about 13 in Settings → Privacy → Security and Storage ("Encrypt Storage", "Make Main").
- **US spelling in visible labels:** "Color", "Text color", "Background color", "Block color", "Accent color".
- **Key names:** "Ctrl+C" and "Ctrl+\" next to "Ctrl/Cmd+C".
- **Confirm buttons that don't name the action:** "Make page-only" and "Turn off row pages" both say **Delete**.
- **Delete confirms that don't say they can't be undone:** emptying the trash, deleting a page for good.
- **Long or run-on hints:** the JSON type editor (100+ words), the structured editor and the types panel.
- **Menu labels:** Title Case **Show:** items ("File Name", "File ID", "Hidden Files", "Print Mode"), state in a label ("Data source (on)", "Sorted by (1 first)"), "Move to..." with three dots, **Rename** vs **Rename…**.
- **Docs:** the duplicate-mode names differ between `CHANGELOG.md` ("Duplicate Property Unique / Break") and the app (**Unique (linked)** / **Break**).
