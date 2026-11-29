# 027: Notion workspace import follow-ups

Status: open
Raised: 2026-11-30

The owner's Notion workspace was imported into their workspace folder (outside this repo): repo **Idlecrafts** with
Data (19 databases), Game, Internal, Project; 199 pages, 5,215 rows, 285 Terms. Formula and snapshot-rollup columns
were filled with Notion's values; Action `detail.source` is now a Structured column. Defaults were applied; these are
the open choices.

## Questions
1. **Status Terms naming.** Terms use the abbreviation as the term text when the docs define one (STN, PAT…). The data
   writes "Stun" 63 times and "STN" 0 times. Options: keep abbreviations (current) · use full names for Status terms ·
   full names everywhere.
2. **Bold headers in Action `detail.source`.** Off now, so the text reads exactly as in Notion. Turning it on makes
   exports show `**Header**:`. Options: keep off (current) · turn on.
3. **Formulas.** The export has values only, not Notion formula expressions, so formula columns are plain text with
   Notion's values (column descriptions say so). Options: leave as values (current) · rebuild chosen columns as
   Denotation formulas (owner supplies or confirms the expressions).
4. **Linked views lost their Notion filters** (Commit Action/Article views, Data Action, Member views…): they show
   every row. Options: add filters to match Notion · leave.
5. **Icons.** `icon` / `link.icon` columns hold Notion-internal `attachment:` references or are empty. Options: turn
   `link.icon` into relations to *Icon Database* · clear them · leave.
6. **Three Action rows kept as plain text** in the Structured column: Holy Embrace and Holy Resurrect (blocked by the
   escape bug fixed in aa82af3; they can now be converted) and Physical Reposition (its Custom Plug bullets don't fit
   the line format). Options: convert the two Holy rows now (recommended) · leave all three.
7. **The Notion export folder sits inside the workspace folder** (`…_ExportBlock-… (1)`, 20 MB). The app ignores it,
   but it is synced/backed up with the folder by Drive for desktop. Options: move it out (owner's call) · leave.
8. **Backups** of the folder taken before each write live in Claude's temporary scratch folder, which can be cleared.
   Options: owner copies them somewhere durable · drop them once the import is checked in the app.
