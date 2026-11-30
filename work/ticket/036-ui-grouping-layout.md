# 036: UI grouping and layout sweep, open questions

Status: open
Raised: 2026-11-30

The sweep grouped the page ⋯ menu, the workspace menu's Repository: submenu, the database menus (column header,
view tab, toolbar ⋯, Layout, Database:), the block menu, the table block menu, the database view block menu and the
slash menu. These are the changes we left out because they're debatable. Each one has a recommended default, and
nothing below is built.

## Questions

1. **Two Graph entries in the workspace menu.** The top-level **Graph** item and **Repository: › Repository graph**
   open the same view when a repository is selected.
   - a) Keep both (recommended: top-level Graph is one click, and the submenu entry sits with the repository's other actions).
   - b) Drop Repository graph from the submenu.
2. **Database: appears in two places.** It is in both the page ⋯ menu and the database toolbar ⋯.
   - a) Keep both (recommended: the toolbar ⋯ is closer when the database is embedded or scrolled).
   - b) Keep it only in the page ⋯ menu.
3. **Lock page under Display:.** Locking is a state change, not a display setting.
   - a) Leave it under Display: (recommended: people already find it there).
   - b) Move it next to Duplicate as its own item.
4. **Feedback / Install app** sit at the top level of the workspace menu.
   - a) Leave them (recommended: smoke tests and first-run users rely on Install app being visible).
   - b) Move both under an Other: submenu.
5. **Copy / Cut in the block menu** are now under **Clipboard:** (Copy, Cut, Paste below).
   - a) Keep them grouped (recommended: Ctrl+C / Ctrl+X on a selected block still work).
   - b) Put Copy and Cut back at the top level.
6. **Flowchart node menu** (Shape, Outline colour, Fill, Move earlier/later) is flat.
   - a) Leave it (recommended).
   - b) Group the first three under Style: and the moves under Order:.
7. **Add a view menu** lists every layout flat (Table, Sheet, Board, List, Gallery, Calendar, Feed, Chart, Dashboard, Graph).
   - a) Leave it flat (recommended: ten items, all one click).
   - b) Put Table / Board / List first and the rest under More layouts:.
8. **New button in the database toolbar** sits after ⋯.
   - a) Leave it (recommended).
   - b) Put New (and the template button) before ⋯ so ⋯ is last. This needs a CSS check.
9. **Graph view block menu** (Graph of / Depth / View) and the record preview menu were not regrouped.
   - a) Leave them (recommended: they're short already).
10. **Property menu** (`propsPanel.js`) and the group menus (`groupsUi.js`) were left alone because ticket 035
    follow-ups own those files. The property menu needs a separate pass once that work lands.

## Answers (owner, 2026-11-30)
All recommended defaults accepted. Question 10 (property and group menus) gets its pass after ticket 035 lands.
