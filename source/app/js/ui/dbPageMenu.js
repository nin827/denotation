// The database-specific page actions (shared by the page ⋯ menu "Database:" and the database toolbar ⋯).
import { isHidden, inTemplate, ancestors } from "../workspace.js";
import { h } from "./dom.js";
import { ico, pageIcon } from "../icons/index.js";
import { toast } from "./dialogs.js";
import { setDataSource } from "../sources.js";
import { openRulesEditor } from "./autoCalloutsUi.js";
import { cleanProps } from "../pageProps.js";
import { effectiveProps } from "../repoProps.js";
import { openModal } from "./modal.js";
import { openDbRename, openPrimaryKey } from "./dbRename.js";
import { subItemsColumn, enableSubItems, disableSubItems } from "../subItems.js";

/** A page (or, for a row template, a row) made from this template. */
export async function useTemplate(env, t) {
  await env.persistence.flush();
  if (t.templateFor) {
    const db = env.pages().find((p) => p.id === t.templateFor && p.type === "database");
    if (!db) return toast("This row template's database no longer exists.", "error");
    const row = await env.ws.createRowFromTemplate(db, t.id);
    await env.refresh();
    toast("Row added from template");
    return db.rowPages === false ? env.open(db.id) : env.openRow(row.id);
  }
  const pages = env.pages();
  const parent = pages.find((p) => p.id === t.parentId && ["doc", "repo"].includes(p.type) && !isHidden(pages, p) && !inTemplate(pages, p));
  const repo = ancestors(pages, t.id).find((p) => p.type === "repo");
  return env.create("template", parent?.id ?? repo?.id ?? null, { templateId: t.id });
}
/**
 * Row pages on/off for a database. Turning it off when rows have written bodies asks where those bodies go:
 * Move to Archive or Delete (to Trash). Nothing changes on Cancel.
 */
async function toggleRowPages(env, db) {
  const { ws } = env;
  await env.persistence.flush();
  const on = db.rowPages === false;
  if (on) {
    await ws.setRowPages(db.id, true);
    toast("Row pages are on: each row opens as a page.");
    await env.refresh();
    return env.rerender();
  }
  const written = await ws.rowsWithBodies(db.id);
  let bodies = null;
  if (written.length) {
    bodies = await new Promise((resolve) => {
      let picked = null;
      openModal({
        title: "Turn off row pages",
        content: h("div", {}, h("p", {}, `${written.length} row${written.length === 1 ? " has" : "s have"} written content in ${written.length === 1 ? "its" : "their"} page body. Where should ${written.length === 1 ? "it" : "they"} go?`),
          h("p", { class: "hint" }, "Each body becomes a page titled after its row, with the row's values as properties. Archive keeps them read-only; Move to Trash puts them in the Trash. Your rows and their values stay in the database.")),
        actions: [
          { label: "Cancel" },
          { label: "Move to Trash", class: "danger rp-trash", run: () => {
            picked = "trash";
          } },
          { label: "Move to Archive", class: "primary rp-archive", run: () => {
            picked = "archive";
          } }
        ],
        onClose: () => resolve(picked)
      });
    });
    if (!bodies) return;
  }
  const r = await ws.setRowPages(db.id, false, { bodies });
  if (!r.ok) return toast("Could not turn off row pages. Try again.", "error");
  toast(r.moved ? `Row pages are off. ${r.moved} row bod${r.moved === 1 ? "y" : "ies"} moved to ${bodies === "trash" ? "the Trash" : "the Archive"}.` : "Row pages are off. Rows now hold data only.");
  await env.refresh();
  env.rerender();
}
/** Rules editor for a page or database; `holder` is saved with the cleaned list. */
export function editRules(env, holder) {
  const isDb = holder.type === "database";
  const all = env.pages();
  // suggestions carry the name (what rules match) and the label (what the list shows); Global properties come from the repository
  const repo = ancestors(all, holder.id).find((p) => p.type === "repo") ?? null;
  const pick = (x) => ({ name: x.name, label: x.label ?? "" });
  const seen = new Set();
  const names = (isDb ? (holder.sourceId ? all.find((p) => p.id === holder.sourceId)?.columns ?? [] : holder.columns ?? []).map(pick)
    : [...effectiveProps(holder, repo).map(pick), ...all.filter((p) => p.parentId === holder.id).flatMap((p) => effectiveProps(p, repo).map(pick)), { name: "Title", label: "" }])
    .filter((s) => s.name && !seen.has(s.name) && seen.add(s.name));
  openRulesEditor({
    rules: holder.autoCallouts,
    propNames: names,
    where: isDb ? "These rules apply to the row pages of this database (column names)." : holder.template ? "Pages made from this template get a copy of these rules." : "These rules apply to this page and its sub-pages (unless a nearer page has its own).",
    onSave: async (list) => {
      if (list.length) holder.autoCallouts = list;
      else delete holder.autoCallouts;
      await env.persistence.flush();
      await env.ws.savePage(holder);
      toast(list.length ? `${list.length} automatic callout rule${list.length === 1 ? "" : "s"} saved` : "Automatic callouts removed");
      env.rerender();
    }
  });
}
/** A new row template for `db`: a template page with one property per column, next to the database. */
async function newRowTemplate(env, db) {
  await env.persistence.flush();
  const { ws } = env;
  const all = env.pages();
  const parent = all.find((p) => p.id === db.parentId && ["doc", "repo"].includes(p.type));
  const t = await ws.createPage({ type: "doc", title: `${db.title || "Untitled"} row`, parentId: parent?.id ?? db.parentId ?? null });
  const src = db.sourceId ? all.find((p) => p.id === db.sourceId) ?? db : db;
  const typeOf = (c) => (["text", "number", "checkbox", "date", "select"].includes(c.type) ? c.type : c.type === "multiSelect" ? "multi" : "text");
  // computed and relation columns have no page-property equivalent
  t.props = cleanProps(src.columns.slice(1).filter((c) => !["formula", "rollup", "relation"].includes(c.type)).map((c) => ({ name: c.name, type: typeOf(c), options: c.config?.options ?? [], value: null })));
  if (!t.props.length) delete t.props;
  t.template = true;
  t.templateFor = src.id;
  await ws.savePage(t);
  await env.refresh();
  toast("Row template created: fill in its properties and body.");
  env.open(t.id);
}
/**
 * Menu items for the database actions of `db`. `env` is the page env (ws, pages, persistence, refresh, rerender,
 * open, openRow, create). `opts.locked` hides the editing-only entries. Returns [] when nothing applies.
 */
export function databaseMenuItems(env, db, opts = {}) {
  const { ws } = env;
  const all = env.pages();
  const callouts = [];
  if (!opts.locked) {
    const n = db.autoCallouts?.length ?? 0;
    callouts.push({ label: "Automatic callouts…", icon: ico("wand-sparkles"), hint: n ? `${n} rule${n === 1 ? "" : "s"}` : null, onSelect: () => editRules(env, db) });
  }
  if (db.sourceId) return callouts;
  // Groups: identity (Rename, Primary key), data behaviour (Row pages, Data source), templates, Automatic callouts.
  const identity = [
    { label: "Rename…", icon: ico("pencil"), hint: "label and name", onSelect: async () => {
      await env.persistence.flush();
      openDbRename(env, db);
    } },
    { label: "Primary key…", icon: ico("key-round"), hint: db.primaryKey ? "custom" : "first text column", onSelect: async () => {
      await env.persistence.flush();
      openPrimaryKey(env, db);
    } }
  ];
  const on = db.rowPages !== false;
  const behaviour = [
    { label: "Row pages", icon: ico("file-text"), checked: on, hint: on ? "rows open as pages" : "rows are data only", onSelect: () => toggleRowPages(env, db) },
    {
      label: "Sub-items",
      icon: ico("list-tree"),
      checked: !!subItemsColumn(db),
      hint: subItemsColumn(db) ? "rows nest under their parent" : null,
      onSelect: async () => {
        await env.persistence.flush();
        if (subItemsColumn(db)) {
          disableSubItems(db);
          toast("Sub-items are off. The Parent item column and its values are kept.");
        } else {
          const { added } = enableSubItems(db);
          toast(added ? "Sub-items are on. A Parent item column was added." : "Sub-items are on.");
        }
        await ws.savePage(db);
        await env.refresh();
        env.rerender();
      }
    },
    {
      label: "Data source",
      icon: ico("database-zap"),
      checked: !!db.dataSource,
      hint: db.dataSource ? "listed first in pickers" : null,
      onSelect: async () => {
        setDataSource(db, !db.dataSource);
        await ws.savePage(db);
        await env.refresh();
        env.rerender();
      }
    }
  ];
  const rowTemplates = all.filter((p) => p.template && p.templateFor === db.id && !isHidden(all, p));
  const templates = [{ label: "New row template", icon: ico("layout-template"), onSelect: () => newRowTemplate(env, db) }];
  if (rowTemplates.length) templates.push({ label: "New row from template:", icon: ico("copy-plus"), items: rowTemplates.map((t) => ({ label: t.title || "Untitled", icon: pageIcon(t), onSelect: () => useTemplate(env, t) })) });
  return [identity, behaviour, templates, callouts].filter((g) => g.length).flatMap((g, i) => (i ? [{ separator: true }, ...g] : g));
}
