# 027: Notion workspace import follow-ups

Status: open (only the items under "Still open")
Raised: 2026-11-30

The owner's Notion workspace was imported into their workspace folder (outside this repo): repo **Idlecrafts** with
Data (19 databases), Game, Internal, Project; 199 pages, 5,215 rows, 285 Terms.

## Resolved (2026-11-30)
1. Term naming: terms now have an optional abbreviation and a "Show terms as" setting (full / abbr / both). 124
   imported terms migrated to full name + abbreviation (e.g. Stun (STN)); display set to full.
2. Bold headers: already a column setting ("Highlight headers in bold"); left off.
4. View filters: recreated from Notion for 34 linked views (Action X, Article X, Member, Stamp Groups) plus three
   Data Action views; each checked against Notion's exported rows.
5. Icons: 17 `icon` / `link.icon` columns removed (3,004 values, 24 `attachment:` refs). New feature: uploaded image
   icons on pages/rows keep file name, size and resolution.
6. Holy Embrace and Holy Resurrect converted to Structured; Physical Reposition stays text.
8. `_temporary/` inside a workspace folder is local only (never synced). Backups are in
   `D:\Files\idlecrafts_denotation\_temporary\backups`.

## Still open
3. **Formulas:** rebuild chosen columns as live formulas later; the owner names the columns and confirms expressions.
7. **Export folder:** safe to delete except for (a) the 1.2 MB image `Idlecrafts/Data/Character/(Character Duo)/
   ad804b30-….png` (too large to import; keep a copy elsewhere first) and (b) three tiny databases embedded in the
   "(Character: Duo)" page (Entry Character 1 row, Outfit/Update Character empty) that were not imported.
9. **Duplicate term names after migration:** Block, Sense, Interrupt, Tether now each exist twice (a stat term and
   another term). Merge or rename?
10. **View sorts/grouping** from Notion were not applied (filters only). Add them?
11. **Map `adjacent` rollup** differs from Notion's CSV in 61 rows (e.g. Default Map). Check the relation it rolls up.
12. The "one of" exclusive filter on Action views is stored as several "is not" rules; a new exclusive option would
    pass the filter.

## Answers (2026-11-30)
- 9: solved by Term domains (ticket 026 resolution), not by renaming or merging.
- 10: yes, add Notion view sorts and grouping. Needs the Notion export and the workspace folder on the owner's computer.
- 11, 12: not now.
- 3, 7: unchanged (owner names formula columns; export folder notes stand).
