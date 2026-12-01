# 039 Sub-items (Notion-style nested rows)

Queued 2026-12-01 by the owner: "Sub-item like in Notion, please implement".

Notion: a database can turn on **Sub-items**. It adds a self-relation pair (Parent item / Sub-items); the table shows
each row's sub-items nested under it with a fold arrow, "+ New sub-item" on a row, and filters can show sub-items
nested or flat.

Plan (default choices, open to change):
- A database option **Sub-items** (database menu). Turning it on adds a `relation` column to the same database named
  `parent_item` (label "Parent item", limit 1) and uses its computed `backlink` as "Sub-items". Turning it off keeps
  the column (data is never dropped) and only stops the nesting.
- Table view: rows with a parent are drawn under it, indented, with a fold toggle on rows that have sub-items.
  Sorting and filtering apply within each level; a sub-item whose parent is filtered out shows at the top level.
- Row menu: **Add sub-item**. New sub-items get the parent set.
- Cycles (A under B under A) are refused when setting the parent.

Status: built. Table, sheet and list nest with fold arrows; board and gallery cards show an "N sub-items" toggle
(owner asked for all layouts, 2026-12-01). Fold state is per database for the app session, not saved per view.

Open questions:
1. (answered: all layouts)
2. Fold state per view, saved? Default: per view, saved with the view.
