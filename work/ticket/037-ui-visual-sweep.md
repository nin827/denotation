# 037 UI visual sweep: overflow and crowding

Status: open
Raised: 2026-11-30

A sweep at 360, 768 and 1280 px (neutral, light and dark) fixed the clear overflow and crowding problems in CSS (see
`work/design/README.md`, "Overflow and crowding rules"). The items below are design choices or need a markup change, so
they wait for the owner. Defaults in brackets are what stays for now.

## Questions

1. **Code block language badge overlaps a long first line** (`.code-badge`, top-right, about 8px of overlap at 360px).
   Options: (a) reserve a strip: `.code-box:has(.code-badge:not([hidden])) { padding-top: 22px }` (recommended);
   (b) move the badge outside the box, above its right edge; (c) leave it. [c]
2. **Touch targets still under 40px:** tab strip close buttons (28px on phones) and "+" (36px); block gutter handle
   (32x36, shown only for the selected block); accent swatches on coarse pointers (38px). Raise them all to 40px?
   It changes the row rhythm of the tab strip and the block list a little. [leave]
3. **Calendar on phones:** each day's "+" now sits on its own line under the day number (before, it overlapped the next
   day). Alternatives: hide "+" below 480px and add rows from the day's tap; or keep the line. [keep the line]
4. **Board / gallery card tools on touch** now sit on their own row above the title (before, they covered the title).
   This makes touch cards about 30px taller. Alternative: move the tools under the chips. [row above the title]
5. **Floating "Open sidebar" button on phones** stays fixed at the top-left and covers the first view tab or text when the
   page is scrolled. Give it a backdrop, or hide it while scrolling down? [leave]
6. **Disabled hint rows in menus** (e.g. Storage > Add location, "Folders need Chrome or Edge on…") are cut with an
   ellipsis though they carry the explanation. Let disabled rows wrap (`.menu-item.disabled .menu-label { white-space:
   normal }`)? [leave]
7. **Callout style menu on phones:** "Custom icon and colour…" truncates in the 217px menu. Shorter label (wording
   agent) or a wider menu? [leave]
8. **Small cosmetic items:** the graph view's "Fit to screen" button has no border while its neighbours do; the Export
   "Paper colour" input shows a double frame (input border around the colour well); the Trash page icon sits about 10px
   below the heading baseline; sidebar group carets (groups.css) sit about 8px above the row text at 360px. [leave]

## For the JS owner (not CSS)

- Board / list chips join multi values with "," and no space ("Tags: alpha,gamma delta epsilon").

## Answers (owner, 2026-11-30)
1. Reserve a top strip for the code badge.
2. Raise the remaining touch targets to 40px on touch screens.
3–5. Keep the defaults as built.
6. Let disabled menu hint rows wrap.
7. Keep (shorter label via the wording pass if needed).
8. Fix the four cosmetic items.
