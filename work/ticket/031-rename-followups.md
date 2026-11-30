# 031: Rename follow-ups (names stored as text)

Status: open (found in the 0.3 option-rename audit; not fixed yet)
Raised: 2026-11-30

Renaming an option or a column is safe for row values, styles, pairs, view filters, linked views and row templates
(option renames). These still match by text and silently stop matching after a rename:

1. Custom views stored inside view blocks: their filters don't follow option renames.
2. Graph style rules and automatic callouts (`{ prop, op, value }`): property name and value text.
3. Row templates after a **column** rename: templates match columns by name.
4. Option text inside formulas, e.g. `IF([Status]="Done", …)`.

Default plan: fix 1–3 the same way as filters (rewrite on rename); for 4, rewrite string literals compared directly
with that column (`[Col]="Old"`) and leave other literals alone. Long term: stable option ids (like ticket 025).
