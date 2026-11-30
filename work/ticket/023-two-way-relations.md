# 023: Two-way relations

Status: resolved (planned for 0.3, group B)
Raised: 2026-11-29

## Question

Relation columns are one-way for now: a relation in database A pointing at B holds row ids of B, and B shows
nothing. Notion relations are usually two-way (B gets a back-reference column kept in sync). Should Denotation add
that, and how?

## Options

1. **Computed back-reference column (recommended).** A new column type in B (e.g. `backlink`, config: the relation
   column in A) whose value is computed like a rollup: the A rows whose relation includes this row. Read-only, never
   out of sync, no writes to the other database. Editing happens on A's side only.
2. **Synced pair of relation columns.** Both sides store ids; saving one side rewrites the matching rows of the other.
   Editable from both sides like Notion, but every edit writes two databases, and sync conflicts or partial imports can
   leave the two sides disagreeing.
3. **Leave one-way.** Rollups and filters work from the side that holds the relation; the Notion import maps each
   two-way pair to one relation column (pick one side).

Decision needed before the Notion import (19 tables with many relations): with option 1 or 3 the importer keeps one
side of each pair.

## Resolution (2026-11-30)
Relations stay **one-way by default**. A relation column gets a **Two-way** switch; when on, the target database shows
a **read-only computed column** listing the rows that link to it (option 1). Editing happens only on the relation's side.
