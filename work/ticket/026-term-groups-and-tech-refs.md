# 026 Term groups, `@#` technical references, `!@@` embeds

Status: resolved (follow-ups planned for 0.3, group D)
Raised: 2026-11-29

Built with the defaults below (all five items), confirm or change. Known gaps: typing `!@@` doesn't open the page picker; pasted `!@@`/`@#` text isn't converted; level has a filter but no sort; typed `@Name` in definitions isn't converted (use the `@` picker).

## Defaults taken

1. **Groups are Terms.** A group is a Term with `members` (ids of Terms or other groups) and a `level` (0-9, default 0).
   So a group has a colour, icon and description, can be referenced like any Term (`{{term:id}}`) and imported as a
   choice. Membership is a graph (a Term or group may sit in several groups); a member that would create a loop is refused.
   The older category / subcategory fields stay as they are.
2. **What "level" does.** Only stored and shown (badge, sort, filter in the Terms panel). Nothing is computed from it yet.
3. **`@#` = technical data.** First kind: `@#term.<Term name>.description` (also `.name`), stored as a token by term id,
   rendered as the current value. Other `@#` kinds (column name / description, page properties) are reserved, not built.
4. **Term descriptions** can contain `@`-Term mentions, shown as chips; a description never expands another description
   (no recursion), so no loop is possible there.
5. **`!@@` / `x!@@`** embed a page (`!@@page`) or blocks (`!@@page.alias`) read-only; `x!@@` does the same without a graph
   edge. An embed already being shown higher up the same chain (self or loop) renders as its raw `!@@…` text.

## Questions

- Should groups instead be a separate kind (not Terms), e.g. without colour or without being usable as a chip?
- What should the group level drive (ordering, which levels a picker shows, export depth)?
- Which `@#` kinds next: `@#col.<Column>.description`? page properties?

## Resolution (2026-11-30)
- Groups stay **Terms**.
- Level drives **sort order** only (panel and pickers); nothing else for now.
- Next `@#` kinds (owner, 2026-11-30): `@#column.<Column>.description` (and `.name`) and `@#page.<Page>.<property>`.
  The kind is spelled `column`, not `col`.
- **Self references use `#self` instead of a leading `.`**: `@@#self.alias` replaces `@@.alias`, and
  `@#page.#self.<property>` / `@#column` on the current database work the same way. The old `@@.alias` spelling keeps
  working when read (converted to `#self` on save).
- Typing `!@` opens the page picker like `@` (picking writes `!@@page`; Esc or not picking leaves plain text).
- Duplicate names (027 item 9): Terms get an optional **domain**; references read `@#term.<domain>:<name>.description`
  (e.g. `@#term.stat:Block.description`), so the same name may exist once per domain.
