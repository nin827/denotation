// ⋯ › Repository › Types…: the type library dialog wired to the workspace (ticket 025). The panel itself is ui/typesPanel.js.
import { openTypesDialog } from "./typesPanel.js";
import { findRepo } from "../constants.js";
import { cleanTypes, purgeRowValues, rememberTypes, remapViewPaths, remapBlockViewPaths, typeUsage } from "../typeLibrary.js";
import { toast } from "./dialogs.js";

/** Every Custom (JSON) column of the repository's databases: [{ dbId, dbTitle, column }]. */
async function jsonColumns(env, repoId) {
  const pages = await env.ws.listPages();
  const out = [];
  for (const p of pages) {
    if (p.type !== "database" || p.sourceId || p.trashedAt || !Array.isArray(p.columns)) continue;
    if (findRepo(pages, p.id)?.id !== repoId) continue;
    for (const column of p.columns) if (column.type === "json") out.push({ dbId: p.id, dbTitle: p.title || "Untitled", column });
  }
  return out;
}

/**
 * Filters and sorts on a renamed field follow the new name: the views of database `dbId` and of its linked views, and the view
 * blocks (custom views) that show them, in pages and in row bodies. `renames` = [{ from, to }] (dotted name paths). Each page is
 * re-read before it is changed.
 */
export async function followFieldRenames(ws, dbId, colId, renames) {
  if (!renames?.length || !ws?.listPages) return;
  const pages = await ws.listPages();
  const sources = new Set([dbId, ...pages.filter((p) => p.sourceId === dbId).map((p) => p.id)]);
  for (const p of pages) {
    if (!sources.has(p.id) || !Array.isArray(p.views) || !remapViewPaths(p.views, colId, renames)) continue;
    const fresh = await ws.getPage(p.id);
    const views = remapViewPaths(fresh?.views, colId, renames);
    if (views) await ws.savePage({ ...fresh, views });
  }
  for (const p of pages) {
    if (!Array.isArray(p.blocks) || !remapBlockViewPaths(p.blocks, sources, colId, renames).changed) continue;
    const fresh = await ws.getPage(p.id);
    const r = remapBlockViewPaths(fresh?.blocks, sources, colId, renames);
    if (r.changed) await ws.savePage({ ...fresh, blocks: r.blocks });
  }
  for (const db of pages.filter((p) => p.type === "database" && !p.sourceId)) {
    for (const row of await ws.listRows(db.id)) {
      if (!Array.isArray(row.blocks) || !row.blocks.length || !JSON.stringify(row.blocks).includes('"dbview"')) continue;
      const r = remapBlockViewPaths(row.blocks, sources, colId, renames);
      if (r.changed) await ws.saveRow({ ...row, blocks: r.blocks });
    }
  }
}

export function openRepoTypes(env, repo) {
  const repoId = repo.id;
  const current = () => env.pages().find((p) => p.id === repoId);
  let chain = Promise.resolve();
  const loaded = cleanTypes(current()?.types);
  if (loaded.problems.length) toast(`Some types were skipped because they are not valid (${loaded.problems.length}). They stay in the file until you save the list.`, "warning");
  const save = (change) => {
    const run = chain.then(async () => {
      const { ws } = env;
      await env.persistence?.flush();
      // 1. rows: confirmed removals and kind changes, read with the types as they were (a value written with names is normalised first)
      for (const { dbId, column } of change.purge?.columns ?? []) {
        const rows = await ws.listRows(dbId);
        const changed = purgeRowValues(column, rows, change.purge.change, change.oldTypes, change.types, { typeId: change.purge.typeId });
        for (const r of changed) {
          const fresh = await ws.getRow(r.id);
          if (fresh && JSON.stringify(fresh.values?.[column.id]) === JSON.stringify(rows.find((x) => x.id === r.id)?.values?.[column.id])) {
            fresh.values = { ...fresh.values, [column.id]: r.values[column.id] };
            await ws.saveRow(fresh);
          }
        }
      }
      // 2. columns that were unlinked (they hold their own copy now)
      for (const { dbId, before, after } of change.columns ?? []) {
        const db = await ws.getPage(dbId);
        if (db && Array.isArray(db.columns)) await ws.updateColumns(db, db.columns.map((c) => c.id === before.id ? after : c));
      }
      // 3. the list itself: saved from a copy, so nothing in memory changes unless the save works
      const cur = current();
      if (!cur) throw new Error("The repository was not found.");
      const next = { ...cur };
      if (change.types.length) next.types = change.types;
      else delete next.types;
      await ws.savePage(next);
      const shown = env.shownPage?.();
      for (const o of shown && shown.id === repoId && shown !== cur ? [cur, shown] : [cur]) {
        if (change.types.length) o.types = change.types;
        else delete o.types;
        o.updatedAt = next.updatedAt;
      }
      rememberTypes(change.types);
      // 4. filters and sorts on renamed fields (of every column that uses the type), then the views
      if (change.renames?.length && change.typeId) {
        for (const { dbId, column } of await jsonColumns(env, repoId)) {
          if (typeUsage(change.types, change.typeId, [column]).columns.length) await followFieldRenames(ws, dbId, column.id, change.renames);
        }
      }
      await env.refresh();
      env.rerender?.(); // open databases show the new names, rows and views
    });
    chain = run.catch(() => {});
    return run;
  };
  return openTypesDialog({
    getTypes: () => cleanTypes(current()?.types).types,
    getColumns: () => jsonColumns(env, repoId),
    save
  }, { title: `Types · ${repo.title || "Untitled"}` });
}
