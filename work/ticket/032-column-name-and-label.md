# 032: Column name (identifier) and label (display) are separate

Status: resolved (owner, 2026-11-30); building
Raised: 2026-11-30

## Decisions
- **Name**: ASCII letters, digits and `_` only (no spaces, no Unicode). Used by formulas (`[unit_price]`,
  `#self.unit_price`, `LOOKUP([Items], "price")`), unique per database (case-insensitive).
- **Label**: optional free text shown in headers, cards, row pages; empty = the name is shown.
- **Migration**: existing names become snake_case names (`Unit price` → `unit_price`); the label is left empty
  (dropped). Non-ASCII characters are removed; an empty result becomes `col_<n>`; clashes get `_2`, `_3`. The
  conversion is deterministic, so every device produces the same names. Formulas are rewritten to the new names.
- **Formulas** reference the name only. Renaming a label never touches formulas.
- **Exports**: CSV / Markdown headers use the label (the name when no label); import matches label or name. The AI
  connector sees both name and label.
