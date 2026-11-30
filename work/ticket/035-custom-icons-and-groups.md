# 035: Repository custom icons, icon colours everywhere, page groups

Status: answered 2026-11-30; follow-ups in progress
Raised: 2026-11-30

## Request
- A repository can hold its own icons (like Lucide), with a short guide on how to make them. PNG is accepted as well
  as SVG; masks and colour changes must work for both.
- Icons on columns, callouts and the like can be recoloured.
- Pages (including data sources) can be put in **groups**, so functions can act on a folder or a group at once
  (for example mass property changes or automatic callouts).

## Defaults taken
- **Custom icons** live on the repository page (`repo.icons`), are picked from the same icon picker as Lucide icons
  and are drawn as a CSS mask: the shape comes from the image's opacity and the colour from the icon colour. SVG is
  sanitised (shapes only, no scripts, styles, links or external references). PNG is scaled down and used the
  same way ("read as SVG" was taken to mean "behaves like an SVG icon"). Size limits keep the repository record small.
- **Icon colour** uses the 12 block colours plus Grey (as column icons already do), wherever an icon can be picked.
- **Groups** are per repository (`repo.groups`); a page lists its groups (`page.groups`). A page can be in several
  groups. Rows are not grouped.
- **Folder** means a page and all its sub-pages.
- Mass actions for a folder or a group: set or remove a property, and automatic callouts scoped to the group. Graph
  rules get a "group" condition.

## Also built
- Icon colour on pages, rows, columns, select options, callouts and page properties (one shared colour control).
- Inline icons (`/icon` → Inline icon, token `{{icon:<icon>|<color>}}`) and a Block icon (size 16–256 px, align, colour).
- Page properties: optional Label (display) and Icon; duplicate-name warning (page props among themselves, shared ones among
  themselves). Iconless pages show a faint — before the title.

## Questions
1. Should custom icons be shared across repositories (workspace-wide) instead of per repository?
2. Did "reading PNG as SVG" mean tracing a PNG into real SVG paths? (Built: PNG used as a mask as it is.)
3. Which other mass actions do you want for groups (move, archive, export, AI access, template…)?
4. Should page property **names** become identifiers like column names (letters, digits, _), with the label for display? (Built: names stay free text; the label is optional.)
5. Should renaming or deleting a custom icon rewrite the pages, columns and options that use it? (Built: they show a placeholder.)
6. Should the icon picker get an emoji tab? (Emoji in inline icons only come from pasted tokens for now.)

## Answers (owner, 2026-11-30)
1. Per repository (as built).
2. Yes: trace a PNG into real SVG paths.
3. Group / folder mass actions, two for now: **Find and Replace** and **Modify Properties** (more later).
4. Yes, for safety: property names become identifiers like column names, with the label for display. Shared properties keep one
   id. UI terms: **Global** (was Repo-wide) and **Linked** (was Linked pages; a "Linked property").
5. A missing custom icon counts as removed and shows a magenta-black 2×2 checkerboard.
6. Yes: an emoji tab in the icon picker, everywhere icons can be picked (including the icon block and inline icons).
7. (Later the same day) Every **name** paired with a label (page property, column, database, repository) is always saved **lowercase**; labels keep their case. Existing names are migrated and references follow.
8. Page aliases are lowercase too (migrated; typed references resolve in any case).

## Follow-ups built (2026-11-30)
- PNG uploads are traced in house into SVG paths (`js/iconTrace.js`); old `kind: "png"` icons still work.
- Missing custom icon: magenta/black 2×2 checkerboard, tooltip "Missing icon: <name>".
- Icon picker: Icons / Emoji tabs everywhere; emoji are now shown as emoji (the old emoji → Lucide display swap was removed).
- Group / folder: **Modify properties…** (set, remove, rename, change type, icon; Set property… folded in) and **Find and replace…** (Undo toast).
- Names are lowercase identifiers: page properties (label for display), columns, databases, repositories, page aliases; load-time
  migration keeps `updatedAt`. UI terms Global / Linked; Duplicate modes Linked / Unlinked.
- Key column = primary key (ticket 034), key checks ignore case unless the column is Case-sensitive.

## New questions
7. Front matter export writes property names, so a label is lost on a Markdown round trip. Write the label as the key instead
   (re-import converts it back to the same name + label)?
8. After migration a valid local `due_date` pairs with a Global "Due date" (both are `due_date`); the value shows on the Global
   property. OK?
9. Retyping a Global property to Select/Choice in Modify properties collects options only from the selected pages' values. OK?
10. Set a value / Remove in Modify properties have no Undo (rename, retype, icon and Find and replace do). Add it?
11. A database with one key column and no explicit primary key now uses that column as its primary key, so `#row.<db>.<value>`
    formulas there may find another row. OK?
