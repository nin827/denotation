# 033: Formula references to whole columns and specific rows

Status: resolved (planned for 0.3)
Raised: 2026-11-30

## Proposal
- `#self.<col>`: this row (exists).
- `#column.<col>`: every value of a column in this database, as an array (stored row order, view filters ignored).
  `#column.[Other db].<col>` for another database.
- `#row.<db>.<row>.<col>`: one row. Row by title in brackets (`[Apple]`) or position (`#3`); `#row.[Apple].amount`
  without a database means this database. `#row.[Prices].[Apple]` is the whole row (`.id`, `.title`, columns).
  The picker stores the row id and shows the title, so renames never break it; missing row = "Row not found";
  duplicate titles use the first and warn.
- Element-wise operators on arrays (`#column.a * #column.b`, `#column.status = "Done"`); new functions FILTER,
  UNIQUE, RANK, INDEX, MATCH, SORT; SUM / AVERAGE / MIN / MAX / COUNT / JOIN accept arrays.
- A formula column can't use `#column` of itself or of a column depending on it (cycle error).
- Arrays built once per recompute and shared by all rows.

## Questions
1. Other databases by title in brackets, or give databases a name / label like repositories (`#column.sales_2025.price`)?
2. `#column` ignores view filters (proposed), or a variant that follows the current view?

## Resolution (2026-11-30)
- `#row.<DATABASE>.<ROW>` returns the row as a dictionary (`.id`, `.title`, every column by name);
  `#row.<DATABASE>.<ROW>.<COLUMN>` returns one value.
- ROW matches by the database's **primary key** (one or more key columns, set per database; default the title) or by
  **row id**, which is never duplicated. Composite keys list each part.
- Defaults taken (not answered yet): databases get a **name** (identifier) and keep their title as label, like
  repositories; `[Title]` in brackets is also accepted. `#column` ignores view filters.
