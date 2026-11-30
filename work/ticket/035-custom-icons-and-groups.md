# 035: Repository custom icons, icon colours everywhere, page groups

Status: built with defaults; questions below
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
