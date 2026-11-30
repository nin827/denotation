# 025: Linked JSON types and stable internal IDs (Custom JSON columns)

Status: resolved (planned for 0.3, group G)
Raised: 2026-11-29

## Request

1. A Custom (JSON) column should **link to a shared type definition** instead of carrying its own copy of the type text.
2. A **dedicated JSON editor with syntax colours** (built: `js/jsonSyntax.js`, `ui/jsonCode.js`, used by "Edit columns as JSON"
   and the raw tab of JSON cells).
3. Custom types need their **own internal IDs** (not shown on export) so renaming values or reordering a dictionary never
   breaks existing data unless something is explicitly removed.

## Today (why it is fragile)

- `column.typeText` is a string copied into every column that uses the type; fixing a type means editing each column.
- Struct values are stored by **key name** (`{ "name": "Ava", "level": 12 }`), enum values by their **word**. Renaming a key
  or a word in the type text leaves old values flagged as "unknown key" or silently orphaned.

## Proposal (defaults, change any of them)

**A. Type library, per repository** (like constants / statuses / terms; managed from the repository's settings):
`repo.types = [{ id, name, schema }]`. A JSON column stores `typeRef: <typeId>` instead of `typeText`. Editing the type
updates every column linked to it. Types may reference other types (`ref` nodes); cycles are refused when saving.
Removing a type that is in use asks first and, if confirmed, copies it into the linked columns (unlink) rather than breaking them.

**B. Stable internal IDs.** The schema becomes a tree where every struct field and enum choice has an internal id:
`{ id: "f_k3x", key: "name", spec: { kind: "string" } }`, enum choices `{ id, label }`. **Cell values store ids**
(`{ "f_k3x": "Ava" }`). Rename = change `key`/`label` (ids unchanged, values intact). Reorder = reorder the list.
Delete a field = explicit action that drops its values (confirmed). The type **text** stays as an authoring view: saving
text diffs against the current tree by key so unchanged keys keep their ids; a key that disappears asks "removed, or
renamed to ...?" before any values are dropped.
Ids never appear in CSV / Markdown / MCP / formula output (they are translated to names on the way out and back in on import).

**C. Migration** (data-sensitive, Opus per CLAUDE.md): existing `typeText` columns are converted lazily when first opened:
parse text -> tree with fresh ids -> rewrite each row's value name -> id. Keep the original `typeText` and the old values until
the conversion succeeds for the whole column; tests with seeded fuzz round-trips; unknown keys are kept as "extra" entries,
never dropped.

## Questions

1. Library per repository (proposed) or one global library?
2. Is it acceptable that the raw files (JSON export, sync files) hold ids in JSON cells? (Exports to CSV / Markdown / MCP
   show names.) Alternative: store names and keep a separate id map, which is simpler but loses rename safety for values
   edited outside the app.
3. Should dotted-path filters / sorts (`stats.hp`) and formulas keep using names (proposed: yes, resolved through the schema)?

## Next step

On the owner's go-ahead: one Opus agent for B + C (schema tree, translation layer, migration, tests), then a Sonnet agent for
A (library UI in repository settings, column editor "Linked type" picker).

## Resolution (2026-11-30)
1. Type library **per repository**.
2. Raw files (JSON backup, sync files) may hold **internal ids** in JSON cells; CSV / Markdown / MCP show names.
3. Dotted-path filters / sorts and formulas keep using **names**, translated through the schema.
