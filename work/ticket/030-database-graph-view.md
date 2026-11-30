# 030: Graph view inside a database, with Link mode

Status: resolved (planned for 0.3, group B2)
Raised: 2026-11-30

## Request
1. A **Graph** view for databases (next to table, board, calendar, …).
2. A **Link mode**: when it is on, the user can link one node to another by hand. This needs relation columns picked
   for the view; a link can go to another row of the same database or of a different database.

## Defaults
- **Nodes** = the view's rows (after its filters). Label = title column; colour / icon / size from a chosen
  Select / Choice / number column (optional). Reuses the existing graph engine (`js/graph/*`: layout worker, renderer).
- **Edges** = values of the relation columns picked in the view settings ("Edges from": one or more relation
  columns). Each column gets its own line style / colour and a legend entry. Two-way relation back-columns (ticket 023)
  can be picked too (shown, not editable).
- **Other databases:** if a picked relation points at another database, its linked rows appear as nodes in a second
  shape (ring), labelled with that database's name in the legend. Off-switch: "Show rows of other databases".
- **Link mode** (toolbar toggle, off by default):
  - Drag from one node to another (or tap one, then the other on phones) to add a link.
  - The link is written into a relation column of the *source* row. If only one picked relation column fits the
    target's database, it is used; if **two or more** fit (e.g. two relation columns pointing at the same database),
    a small menu asks which one.
  - Tapping an existing edge in Link mode offers **Remove link**.
  - Read-only columns (two-way back-columns, linked views without write access) can't receive links.
  - Each link is a normal row edit: undo, sync and AI permissions apply as usual.
- Layout positions are automatic (as in the global graph); optional "Pin" of a dragged node outside Link mode.

## Questions
1. Should Link mode also be able to **create a new row** (drop on empty space → new row linked to the source)?
2. Should node positions be saved per view (manual layout), or always automatic?

## Resolution (2026-11-30)
- **Sources:** a graph view can add other sources (databases / data sources) to compare them together in one graph;
  each source has its own node style and legend entry. The automatic layout is cached per source (warm start, as the
  global graph does), so adding or removing a source doesn't reshuffle the others.
- **Edges limit:** a graph view shows either **up to 2 one-way relation columns** or **1 two-way relation**. The view
  settings enforce this.
- **Link mode:** dragging from a node draws an **arrow** that follows the pointer and **latches onto** the target node;
  the nodes themselves never move. Releasing on a node links it through the chosen relation property (with 2 one-way
  columns, the toolbar shows which one is active; switch before dragging, no pop-up menu). With a two-way relation the
  link is written on the side that owns the relation column.
- **Dropping on empty space does nothing** (no new row).
- **No saved manual positions:** layout stays automatic.
