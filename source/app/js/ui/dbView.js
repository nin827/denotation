import { colLabel } from "../columnNames.js";
import { databaseMenuItems } from "./dbPageMenu.js";
import { applyFormulas, formulaShown, isErrorValue, renameColumnRefs } from "../formula.js";
import { validate, describe, typeLabel, rollupShown, rollupErrorTitle, rollupTitle } from "../schema.js";
import { applyRollups, loadRelated, hasRelations, rowTitle, titleColumn, rowLocalColumns } from "../relations.js";
import { refreshRelated, loadFormulaEnv } from "../formulaRefresh.js";
import {
  ensureViews,
  visibleRows,
  isNumeric,
  CHART_TYPES,
  CHART_AGGS,
  newView,
  VIEW_TYPES,
  typeInfo,
  colWidth
} from "../dbviews.js";
import { databaseToCsv } from "../csv.js";
import { descButton, colIcon } from "./colDesc.js";
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openMenu } from "./popover.js";
import { openModal } from "./modal.js";
import { renderCell, backlinkCell } from "./cellEditors.js";
import { rowIconNode } from "./rowIcon.js";
import { noteNumberStats } from "./numberVisual.js";
import { toast, confirmDialog, errorToast } from "./dialogs.js";
import { openColumnEditor } from "./columnEditor.js";
import { openDbOptions } from "./dbOptions.js";
import { rowHeightAttrs, rowHeightInfo } from "../sizes.js";
import {
  groupSections,
  renderBoard,
  renderList,
  renderGallery,
  renderCalendar,
  renderFeed
} from "./dbLayouts.js";
import { renderChart, renderDashboard } from "./dbCharts.js";
import { renderGraph, graphTools } from "./dbGraph.js";
import {
  openLayoutMenu,
  tableWidth,
  frozenClass,
  cellStyle,
  resizeHandle,
  wrapClass,
  displayClass,
  displayItems,
  openWidthDialog,
  keyState,
  stackHeadRows
} from "./dbCols.js";
import { resolveDisplay, orderColumns, gridColumns, cleanGroups, headerRows, toggleCollapsed } from "../columns.js";
import { groupMenuItems, columnGroupItems, openColumnsJson, groupHeaderCell } from "./dbGroups.js";
import { renderSheet } from "./dbSheet.js";
import { pickCsv } from "./csvFile.js";
import { saveTextFile } from "./files.js";
import { bindContextMenu } from "./contextMenu.js";
import { bindRowMenu } from "./dbMenus.js";
import { loadPrefs, savePrefs } from "./appearance.js";
import { setRowCreator } from "./relationEditors.js";
import { sortOnly, sortDir, clearSort, hideColumn, tidyMenu } from "../dbMenuLogic.js";
import { windowedRows } from "./bigLists.js";
import { subItemsColumn } from "../subItems.js";
import { treeRows, treeCtl } from "./subTree.js";

const activeView = new Map();
// Sub-items, per database (row ids), kept for the app session: rows folded in tables, sheets and lists, and cards
// whose sub-items are shown (boards, galleries).
const foldedRows = new Map();
const openedCards = new Map();
const setOf = (map, dbId) => map.get(dbId) ?? map.set(dbId, new Set()).get(dbId);
/**
 * Sizes a full-page table box (.db-wrap.fill) to end at the bottom of #main's visible area, so its header row, both
 * scroll bars and the toolbar above stay on screen while the rows scroll inside it. Kept up to date on resize.
 */
function fitToMain(box) {
  const fit = () => {
    const main = box.closest("#main");
    if (!main || !box.isConnected) return;
    const top = box.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
    box.style.setProperty("--db-fill", `${Math.max(240, Math.floor(main.clientHeight - top - 16))}px`);
  };
  requestAnimationFrame(fit);
  if (typeof ResizeObserver !== "function") return;
  const ro = new ResizeObserver(() => box.isConnected ? fit() : ro.disconnect());
  requestAnimationFrame(() => {
    const main = box.closest("#main");
    if (main) ro.observe(main);
    if (box.previousElementSibling) ro.observe(box.previousElementSibling);
  });
}
/**
 * Renders a database view (toolbar + layout) into `root`. `link` holds the views (a database page, a linked view, or a
 * pseudo page `{ id, title, sourceId, views }` for a view block); rows and columns come from `link.sourceId`'s page.
 * `embed` (view blocks, ui/viewBlock.js) = { viewId, save, readOnly }:
 *   viewId   show exactly this view of `link` (no tabs), else the usual tabs
 *   save     async (link) => ..., stores the views instead of ws.savePage(link) (a custom view lives in the block)
 *   readOnly rows, columns and views of a virtual table source cannot be edited
 */
const HINT_KEY = "denotion:hint-column-header";
const hintSeen = () => { try { return !!localStorage.getItem(HINT_KEY); } catch { return false; } };
export async function renderDatabase(root, ws, link, { onOpenRow: openRow, onOpenPage, embed = null, frozen = false, pageEnv = null } = {}) {
  // frozen: an archived or trashed database page, shown read-only (rows can still be opened)
  const readOnly = !!embed?.readOnly || frozen;
  const onOpenRow = embed?.readOnly ? null : openRow;
  const src = link.sourceId ? await ws.getPage(link.sourceId) : null;
  if (link.sourceId && (!src || src.trashedAt)) {
    root.replaceChildren(h("p", { class: "hint" }, src ? "The source database of this linked view is in the trash. Restore it to see the data." : "The source database of this linked view no longer exists."));
    return;
  }
  const data = src ?? link;
  // a relation to this very database adds its new rows through the open view (rows list, formulas, redraw)
  if (!readOnly) setRowCreator(ws, { dbId: data.id, addRow: (patch) => api().addRow(patch), removeRow: async (row) => {
    await api().removeRow(row);
    draw();
  } });
  const db = Object.create(null);
  Object.defineProperties(db, {
    id: { get: () => link.id },
    title: { get: () => link.title },
    columns: { get: () => data.columns, set: (v) => {
      data.columns = v;
    }, enumerable: true },
    views: { get: () => link.views, set: (v) => {
      link.views = v;
    }, enumerable: true },
    columnGroups: { get: () => data.columnGroups || [], set: (v) => {
      if (v && v.length) data.columnGroups = v;
      else delete data.columnGroups;
    }, enumerable: true }
  });
  let rows = null;
  // related databases (relation titles, rollup sources): loaded fresh on every open and reload, once each
  let related = new Map();
  let formulaDbs = [];
  const loadRel = async () => {
    const pages = ws.listPages ? await ws.listPages().catch(() => null) : null;
    related = hasRelations(data.columns) ? await loadRelated(ws, data.columns, { pages, self: rows ? { db: data, rows } : null }).catch(() => new Map()) : new Map();
    // the other databases that #column.<db>.<col> / #row.<db>.<row> formulas read
    formulaDbs = pages ? await loadFormulaEnv(ws, pages, data).catch(() => []) : [];
  };
  // this database's rows and the databases it relates to are read at the same time, unless a relation points back at itself (it then needs its own rows first)
  if (data.columns.some((c) => (c.type === "relation" || c.type === "backlink") && c.config?.target === data.id)) {
    rows = await ws.listRows(data.id);
    await loadRel();
  } else [rows] = await Promise.all([ws.listRows(data.id), loadRel()]);
  const rowPages = data.rowPages !== false;
  const openLabel = rowPages ? "Open as page" : "Open properties";
  // row templates of this database ("New row from template")
  const rowTemplates = readOnly || !ws.listTemplates ? [] : await ws.listTemplates({ forDb: data.id });
  ensureViews(db);
  const bar = h("div", { class: "db-toolbar" });
  const body = h("div", { class: "db-wrap" });
  const current = () => db.views.find((v) => v.id === (embed?.viewId ?? activeView.get(db.id))) ?? db.views[0];
  const saveViews = () => embed?.save ? embed.save(link) : readOnly ? Promise.resolve() : ws.savePage(link);
  const noWrite = () => ({ ok: false, error: "This table is a read-only data source. Edit the table block itself." });
  /** A linked view keeps its own views: after a column change rewrote their filters on disk, read them back. */
  const refreshLink = async () => {
    if (link === data || embed?.save) return;
    const fresh = await ws.getPage(link.id);
    if (Array.isArray(fresh?.views)) link.views = fresh.views;
  };
  const reload = async () => {
    rows = await ws.listRows(data.id);
    await loadRel();
    settle();
    draw();
  };
  const queue = new Map();
  const saveRow = (row) => {
    const prev = queue.get(row.id) ?? Promise.resolve();
    const next = prev.catch(() => {
    }).then(() => ws.saveRow(row));
    queue.set(row.id, next);
    next.then(() => queue.get(row.id) === next && queue.delete(row.id), () => queue.get(row.id) === next && queue.delete(row.id));
    return next;
  };
  /** One batched save for several rows, queued behind each row's pending save and ahead of later ones. */
  const saveRowsQueued = (list) => {
    const next = Promise.all(list.map((r) => (queue.get(r.id) ?? Promise.resolve()).catch(() => {}))).then(() => ws.saveRows(list));
    const done = () => list.forEach((r) => queue.get(r.id) === next && queue.delete(r.id));
    list.forEach((r) => queue.set(r.id, next));
    next.then(done, done);
    return next;
  };
  // After rows change, databases that roll this one up are recomputed in the background (debounced, newest wins).
  let settled = false;
  let depTimer = null;
  let depGen = 0;
  const refreshDependents = () => {
    if (readOnly || !ws.listPages) return;
    clearTimeout(depTimer);
    const gen = ++depGen;
    depTimer = setTimeout(async () => {
      try {
        await refreshRelated(ws, await ws.listPages(), data.id, { isStale: () => gen !== depGen, known: new Map([[data.id, { db: data, rows, byId: rowById() }]]) });
      } catch {
      }
    }, 1500);
  };
  // id -> row, rebuilt only when the rows array changed (settle runs after every edit: not an O(rows) allocation each time)
  let byIdMemo = null;
  const rowById = () => (byIdMemo?.rows === rows && byIdMemo.n === rows.length ? byIdMemo.map : (byIdMemo = { rows, n: rows.length, map: new Map(rows.map((r) => [r.id, r])) }).map);
  // Computed columns that read only their own row (see rowLocalColumns) are recomputed for the edited rows alone: the
  // same result as a full pass, without touching every row of a big database on each edit.
  let localMemo = null;
  const rowLocal = () => {
    const sig = db.columns.map((c) => `${c.id}|${c.type}|${c.config?.expr ?? ""}|${c.config?.target ?? ""}`).join("\u0001");
    if (localMemo?.sig !== sig) localMemo = { sig, local: rowLocalColumns(db.columns, data.id) };
    return localMemo.local;
  };
  /** Recompute rollups and formulas, then repaint the computed cells that are drawn. `only` = the rows just edited: when given and safe, only those are recomputed. */
  const settle = (only = null) => {
    const part = only && settled && rowLocal() ? only.filter((r) => r?.values) : null;
    const target = part ?? rows;
    if (!part || db.columns.some((c) => c.type === "number" && c.config?.visual)) noteNumberStats(db.columns, rows);
    // rollups first (formulas can read them); a self relation reads the live rows
    if (related.has(data.id)) related.set(data.id, { db: data, rows, byId: new Map(rows.map((r) => [r.id, r])) });
    const changedRows = new Set(applyRollups(db.columns, target, related, { db: data, databases: formulaDbs }));
    for (const r of applyFormulas(db.columns, target, { db: data, databases: formulaDbs, title: (r) => rowTitle(db, r) })) changedRows.add(r);
    const ch = [...changedRows];
    if (ch.length > 1 && ws.saveRows) saveRowsQueued(ch).catch(() => {});
    else for (const r of ch) saveRow(r).catch(() => {});
    if (settled) refreshDependents();
    settled = true;
    // back-reference cells repaint from the freshly computed ids (a self relation changes them when a row is edited)
    for (const el of root.querySelectorAll("[data-brow]")) {
      const col = db.columns.find((c) => c.id === el.dataset.bcol);
      const row = rowById().get(el.dataset.brow);
      if (col && row) el.replaceWith(backlinkCell(col, row.values?.[col.id], { rowId: row.id, wrap: el.classList.contains("wrap") }));
    }
    const els = root.querySelectorAll("[data-frow]");
    if (!els.length) return;
    const byId = rowById();
    const colById = new Map(db.columns.map((c) => [c.id, c]));
    for (const el of els) {
      const row = byId.get(el.dataset.frow);
      const v = row?.values?.[el.dataset.fcol];
      const col = colById.get(el.dataset.fcol);
      el.textContent = col?.type === "rollup" ? rollupShown(col, v) : formulaShown(col?.config?.expr, v);
      // keep the rollup's error explanation in step with its value (cellEditors.rollupCell sets the first one)
      if (col?.type === "rollup") el.title = isErrorValue(v) ? rollupErrorTitle(col, v) : rollupTitle(col);
      el.classList.toggle("f-err", isErrorValue(v));
      el.classList.toggle("num", typeof v === "number");
    }
  };
  settle();
  const editColumn = (col) => readOnly ? null : openColumnEditor({
    column: col,
    columns: db.columns,
    rows,
    ws,
    dbId: data.id,
    onSave: async (next) => {
      try { localStorage.setItem(HINT_KEY, "1"); } catch {}
      let columns = col ? db.columns.map((c) => c.id === col.id ? next : c) : [...db.columns, next];
      if (col && col.name !== next.name) {
        columns = columns.map((c) => (c.type === "formula" || c.type === "rollup" && c.config?.expr) && c.id !== next.id ? { ...c, config: { ...c.config, expr: renameColumnRefs(c.config?.expr, col.name, next.name, data) } } : c);
      }
      db.columnGroups = cleanGroups(columns, db.columnGroups);
      await ws.updateColumns(data, columns);
      await refreshLink();
      ensureViews(db);
      await reload();
    },
    onDelete: col && db.columns.length > 1 ? async () => {
      const left = db.columns.filter((c) => c.id !== col.id);
      db.columnGroups = cleanGroups(left, db.columnGroups);
      await ws.updateColumns(data, left);
      await refreshLink();
      ensureViews(db);
      await saveViews();
      await reload();
    } : null
  });
  /** Saves column groups (cleaned) and the column order they imply. Values are untouched. */
  const saveGroups = async (groups) => {
    db.columnGroups = cleanGroups(db.columns, groups);
    data.columns = orderColumns(db.columns, db.columnGroups);
    ensureViews(db);
    await ws.savePage(data);
    if (data !== link) await saveViews();
    draw();
  };
  // sub-items on: the parent column and the fold state the layouts share (ui/subTree.js)
  const flip = (set, id) => {
    if (!set.delete(id)) set.add(id);
    draw();
  };
  const subApi = () => {
    const col = subItemsColumn(data);
    if (!col) return null;
    const folds = setOf(foldedRows, data.id);
    const opened = setOf(openedCards, data.id);
    return { col, folds, opened, toggle: (id) => flip(folds, id), toggleCard: (id) => flip(opened, id) };
  };
  const api = () => {
    const view = current();
    const ordered = orderColumns(db.columns, db.columnGroups);
    const shown = ordered.filter((c, i) => c.id === db.columns[0].id || !view.hidden.includes(c.id));
    const grid = ["table", "sheet"].includes(view.type) ? gridColumns(shown, db.columnGroups, view) : shown;
    return {
      ws: ws,
      dataId: data.id, // the database that owns the rows (a linked view's source)
      source: data, // that database itself (sub-items, columns)
      sub: subApi(),
      locked: !!link.locked || readOnly,
      readOnly,
      db,
      view: view,
      saveView: saveViews,
      chooseGroup: (anchor) => openGroupMenu(anchor),
      settle,
      allRows: rows,
      rows: visibleRows(db, view, rows),
      cols: grid,
      realCols: shown,
      groups: db.columnGroups,
      saveGroups,
      groupMenu: (g) => groupMenuItems(api(), g),
      toggleGroup: async (gid) => {
        toggleCollapsed(view, gid);
        await saveViews();
        draw();
      },
      displayOf: (col) => resolveDisplay(view, col),
      editColumnsJson: link.locked || readOnly ? null : () => editColumnsJson(),
      onOpenRow,
      editColumn,
      columnMenu,
      saveRow,
      redraw: () => draw(),
      reload,
      title: (row) => String(row.values?.[db.columns[0].id] ?? "") || "Untitled",
      async addRow(patch = {}) {
        if (readOnly) throw new Error(noWrite().error);
        const row = await ws.createRow(data, patch);
        rows.push(row);
        settle([row]);
        return row;
      },
      async removeRow(row) {
        if (readOnly) return;
        await ws.deleteRow(row.id);
        rows = rows.filter((r) => r.id !== row.id);
        settle([]);
      },
      /** Validates a raw input for one cell and saves it. Returns { ok, error }.
       *  `defer` skips the save and the formula pass: the caller then hands every touched row to commitRows once. */
      setCell(row, col, raw, { defer = false } = {}) {
        if (readOnly) return noWrite();
        const r = validate(col, raw);
        if (!r.ok) return r;
        row.values[col.id] = r.value;
        if (!defer) {
          saveRow(row).catch((e) => errorToast("Could not save the row.", e, "Check the storage settings and try again."));
          settle([row]);
        }
        return r;
      },
      /** Saves each distinct row once and recomputes formulas once (after a batch of deferred setCell calls). */
      commitRows(list) {
        const uniq = [...new Set(list)];
        if (uniq.length > 1 && ws.saveRows) saveRowsQueued(uniq).catch((e) => errorToast("Could not save the row.", e, "Check the storage settings and try again."));
        else for (const row of uniq) saveRow(row).catch((e) => errorToast("Could not save the row.", e, "Check the storage settings and try again."));
        settle(uniq);
      }
    };
  };
  function chartMenu(view) {
    const c = view.chart ?? (view.chart = { type: "bar", x: null, agg: "count", y: null });
    const set = (patch) => async () => {
      Object.assign(c, patch);
      await saveViews();
      draw();
    };
    const nums = db.columns.filter(isNumeric);
    const mark = (on) => ico(on ? "check" : "minus");
    return [
      { label: "Chart type:", icon: ico("chart-pie"), items: CHART_TYPES.map((t) => ({ label: t.label, icon: mark(c.type === t.id), onSelect: set({ type: t.id }) })) },
      { label: "X axis (group by):", icon: ico("group"), items: db.columns.filter((col) => ["select", "multiSelect", "checkbox", "text", "date", "number"].includes(col.type)).map((col) => ({ label: colLabel(col), icon: mark(c.x === col.id), onSelect: set({ x: col.id }) })) },
      { label: "Value:", icon: ico("sigma"), items: [
        { label: "Row count", icon: mark(c.agg === "count"), onSelect: set({ agg: "count", y: null }) },
        ...nums.flatMap((col) => CHART_AGGS.filter((g) => g.id !== "count").map((g) => ({ label: `${g.label} of ${colLabel(col)}`, icon: mark(c.agg === g.id && c.y === col.id), onSelect: set({ agg: g.id, y: col.id }) })))
      ] }
    ];
  }
  function renameView(v) {
    const input = h("input", { type: "text", value: v.name, maxlength: 40 });
    openModal({
      title: "Rename view",
      content: h("label", {}, "Name", input),
      actions: [{ label: "Cancel" }, { label: "Save", class: "primary", run: async () => {
        v.name = input.value.trim() || v.name;
        await saveViews();
        draw();
      } }]
    });
    input.focus();
  }
  function viewMenu(anchor, v, { layout = false } = {}) {
    openMenu(anchor, tidyMenu([
      { label: "Rename\u2026", icon: ico("pencil"), onSelect: () => renameView(v) },
      { label: "Duplicate", icon: ico("copy"), onSelect: async () => {
        const c = { ...JSON.parse(JSON.stringify(v)), id: newView("table", db).id, name: `${v.name} copy` };
        db.views.push(c);
        activeView.set(db.id, c.id);
        await saveViews();
        draw();
      } },
      ...layout && ["table", "sheet"].includes(v.type) ? [{ label: "Layout…", icon: ico("move-horizontal"), onSelect: () => openLayoutMenu(anchor, api()) }, { label: "Row height…", icon: ico("rows-3"), hint: rowHeightInfo(v).css ?? rowHeightInfo(v).mode, onSelect: () => openRowHeight() }] : [],
      { separator: true },
      { label: "Show as:", icon: ico("layout-grid"), items: VIEW_TYPES.filter((t) => t.id !== v.type).map((t) => ({ label: t.label, icon: ico(t.icon), onSelect: async () => {
        v.type = t.id;
        const fresh = newView(t.id, db);
        if (t.id === "board" && !v.groupBy) v.groupBy = fresh.groupBy;
        if (t.id === "calendar" && !v.dateCol) v.dateCol = fresh.dateCol;
        await saveViews();
        draw();
      } })) },
      ...db.views.length > 1 ? [{ separator: true }, { label: "Delete view", icon: ico("trash"), danger: true, onSelect: async () => {
        if (!await confirmDialog(`Delete the view "${v.name}"? Your rows are not affected.`, { title: "Delete view" })) return;
        db.views = db.views.filter((x) => x.id !== v.id);
        activeView.set(db.id, db.views[0].id);
        await saveViews();
        draw();
      } }] : []
    ]), { width: 220 });
  }
  function openRowHeight() {
    openDbOptions("rowheight", api(), { onDone: async () => {
      await saveViews();
      draw();
    }, redraw: drawBody });
  }
  function columnMenu(col) {
    const view = current();
    const dir = sortDir(view, col.id);
    const change = (fn) => async () => {
      fn();
      await saveViews();
      draw();
    };
    if (col.stub) {
      const g = db.columnGroups.find((x) => x.id === col.groupId);
      return g ? groupMenuItems(api(), g) : [];
    }
    return tidyMenu([
      readOnly ? null : { label: "Edit column\u2026", icon: ico("pencil"), onSelect: () => editColumn(col) },
      readOnly ? null : { separator: true },
      { label: "Sort ascending", icon: ico("arrow-up"), hint: dir === "asc" ? "on" : null, onSelect: change(() => sortOnly(view, col.id, "asc")) },
      { label: "Sort descending", icon: ico("arrow-down"), hint: dir === "desc" ? "on" : null, onSelect: change(() => sortOnly(view, col.id, "desc")) },
      dir ? { label: "Clear sorting", icon: ico("x"), onSelect: change(() => clearSort(view, col.id)) } : null,
      db.columns[0].id !== col.id ? { label: "Hide in this view", icon: ico("eye-off"), onSelect: change(() => hideColumn(view, db.columns, col.id)) } : null,
      { separator: true },
      { label: "Display in this view:", icon: ico("eye"), items: displayItems(api(), col) },
      ["table", "sheet"].includes(view.type) ? { label: "Column width\u2026", icon: ico("move-horizontal"), onSelect: () => openWidthDialog(api(), col) } : null,
      // one group action (usually "Group with…") stays a plain item; several share a "Column group:" submenu
      ...readOnly ? [] : ((gi) => gi.length > 1 ? [{ label: "Column group:", icon: ico("group"), items: gi }] : gi)(columnGroupItems(api(), col)),
      readOnly ? null : { separator: true },
      readOnly ? null : { label: "Add column\u2026", icon: ico("plus"), onSelect: () => editColumn(null) },
      readOnly ? null : { label: "Edit columns as JSON\u2026", icon: ico("braces"), disabled: !!link.locked, onSelect: () => editColumnsJson() }
    ]);
  }
  const openGroupMenu = (anchor) => openMenu(anchor, [
            { label: "No grouping", icon: ico(view.groupBy ? "x" : "check"), onSelect: async () => {
              view.groupBy = null;
              await saveViews();
              draw();
            } },
            ...db.columns.map((c) => ({ label: colLabel(c), icon: ico(view.groupBy === c.id ? "check" : "group"), onSelect: async () => {
              view.groupBy = c.id;
              await saveViews();
              draw();
            } }))
          ], { width: 200 });
  function editColumnsJson() {
    openColumnsJson({
      columns: db.columns,
      groups: db.columnGroups,
      onSave: async ({ columns, columnGroups }) => {
        const before = new Map(db.columns.map((c) => [c.id, c]));
        let next = columns;
        for (const c of columns) {
          const old = before.get(c.id);
          if (old && old.name !== c.name) next = next.map((x) => (x.type === "formula" || x.type === "rollup" && x.config?.expr) && x.id !== c.id ? { ...x, config: { ...x.config, expr: renameColumnRefs(x.config?.expr, old.name, c.name, data) } } : x);
        }
        db.columnGroups = columnGroups;
        await ws.updateColumns(data, next);
        await refreshLink();
        ensureViews(db);
        await saveViews();
        await reload();
      }
    });
  }
  // Toolbar "expanded": show the tool names beside their icons (remembered in prefs.toolbarLabels)
  let toolLabels = loadPrefs().toolbarLabels === true;
  const toolLabel = (text) => (toolLabels ? h("span", { class: "tool-text" }, text) : null);
  const openFilter = () => openDbOptions("filter", api(), { onDone: async () => {
    await saveViews();
    draw();
  }, redraw: drawBody });
  const openSort = () => openDbOptions("sort", api(), { onDone: async () => {
    await saveViews();
    draw();
  }, redraw: drawBody });
  // Alt+Shift+F / Alt+Shift+S while focus is inside this database view (the physical key, so Option on a Mac works too)
  if (root._dbKeys) root.removeEventListener("keydown", root._dbKeys);
  root._dbKeys = (e) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.defaultPrevented || e.isComposing) return;
    // on a Mac, Option+Shift+letter types a character: leave it alone in text fields
    if (/Mac|iPhone|iPad/.test(navigator.platform || "") && e.target?.closest?.("input, textarea, select, [contenteditable]")) return;
    const open = e.code === "KeyF" ? openFilter : e.code === "KeyS" ? openSort : null;
    if (!open) return;
    e.preventDefault();
    open();
  };
  root.addEventListener("keydown", root._dbKeys);
  // other views (several on a page, other tabs) follow the remembered toolbar-labels state
  const syncLabels = (e) => {
    if (!bar.isConnected) return window.removeEventListener(e.type, syncLabels);
    const on = loadPrefs().toolbarLabels === true;
    if (on !== toolLabels) {
      toolLabels = on;
      drawBar();
    }
  };
  window.addEventListener("denotation:toolbar-labels", syncLabels);
  window.addEventListener("storage", syncLabels);
  function drawBar() {
    const view = current();
    const filterN = view.filter.rules.length;
    const badge = (n) => n ? h("span", { class: "badge" }, String(n)) : null;
    const group = db.columns.find((c) => c.id === view.groupBy);
    bar.replaceChildren(...[
      embed ? null : h(
        "div",
        { class: "view-tabs", role: "toolbar", "aria-label": "Views" },
        db.views.map((v) => {
          const on = v.id === view.id;
          const tab = h(
            "div",
            { class: `view-tab${on ? " on" : ""}` },
            h("button", { class: "vt-main", "aria-pressed": String(on), onClick: () => {
              activeView.set(db.id, v.id);
              draw();
            } }, ico(typeInfo(v.type).icon), h("span", {}, v.name)),
            on ? h("button", { class: "icon vt-menu", title: "View options", "aria-label": `Options for view ${v.name}`, "aria-haspopup": "menu", onClick: (e) => viewMenu(e.currentTarget, v) }, ico("chevron-down")) : null
          );
          tab.addEventListener("contextmenu", (e) => {
            if (e.defaultPrevented) return;
            e.preventDefault();
            viewMenu({ x: e.clientX, y: e.clientY }, v, { layout: on });
          });
          return tab;
        }),
        h("button", {
          class: "icon add-view",
          title: "Add a view",
          "aria-label": "Add a view",
          onClick: (e) => openMenu(e.currentTarget, VIEW_TYPES.map((t) => ({
            label: t.label,
            icon: ico(t.icon),
            onSelect: async () => {
              const v = newView(t.id, db, db.views.some((x) => x.name === t.label) ? `${t.label} ${db.views.length + 1}` : t.label);
              db.views.push(v);
              activeView.set(db.id, v.id);
              await saveViews();
              draw();
            }
          })), { width: 190 })
        }, ico("plus"))
      ),
      h(
        "div",
        { class: `db-tools${toolLabels ? " labels" : ""}` },
        h("button", { class: "tool-filter", title: "Filter (Alt+Shift+F)", "aria-label": "Filter", "aria-keyshortcuts": "Alt+Shift+F", onClick: openFilter }, ico("funnel"), toolLabel("Filter"), badge(filterN)),
        h("button", { class: "tool-sort", title: "Sort (Alt+Shift+S)", "aria-label": "Sort", "aria-keyshortcuts": "Alt+Shift+S", onClick: openSort }, ico("arrow-up-down"), toolLabel("Sort"), badge(view.sorts.length)),
        !["calendar", "sheet", "chart", "dashboard", "graph"].includes(view.type) ? h("button", {
          class: "tool-group",
          title: group ? `Grouped by ${colLabel(group)}` : "Group",
          "aria-label": "Group",
          onClick: (e) => openGroupMenu(e.currentTarget)
        }, ico("group"), group ? h("span", { class: "tool-val" }, colLabel(group)) : toolLabel("Group")) : null,
        ...view.type === "graph" ? graphTools(api()) : [],
        view.type === "chart" ? h("button", { class: "tool-chart", onClick: (e) => openMenu(e.currentTarget, chartMenu(view)) }, ico("chart-column"), h("span", { class: "tool-val" }, "Chart")) : null,
        view.type === "calendar" ? h("button", {
          class: "tool-datecol",
          onClick: (e) => openMenu(e.currentTarget, db.columns.filter((c) => c.type === "date").map((c) => ({
            label: colLabel(c),
            icon: ico(view.dateCol === c.id ? "check" : "calendar"),
            onSelect: async () => {
              view.dateCol = c.id;
              await saveViews();
              draw();
            }
          })), { width: 200, empty: "Add a date column first" })
        }, ico("calendar"), h("span", { class: "tool-val" }, (db.columns.find((c) => c.id === view.dateCol) ? colLabel(db.columns.find((c) => c.id === view.dateCol)) : "none"))) : null,
        h("button", { class: "tool-props", title: "Properties", "aria-label": "Properties", onClick: () => openDbOptions("props", api(), { onDone: async () => {
          await saveViews();
          draw();
        }, redraw: drawBody }) }, ico("sliders-horizontal"), toolLabel("Properties"), badge(view.hidden.length)),
        h("button", { class: "icon tool-more", title: "More: layout, row height, CSV, database", "aria-label": "More", "aria-haspopup": "menu", onClick: (e) => openMenu(e.currentTarget, tidyMenu([
          ["table", "sheet"].includes(view.type) ? { label: "Layout\u2026", icon: ico("move-horizontal"), onSelect: () => openLayoutMenu(e.currentTarget, api()) } : null,
          ["table", "sheet"].includes(view.type) ? { label: "Row height\u2026", icon: ico("rows-3"), onSelect: () => openRowHeight() } : null,
          ["table", "sheet"].includes(view.type) ? { separator: true } : null,
          { label: "CSV:", icon: ico("file-spreadsheet"), items: csvMenu() },
          pageEnv ? { label: "Database:", icon: ico("database"), items: databaseMenuItems(pageEnv, link, { locked: frozen }) } : null,
          { separator: true },
          { label: toolLabels ? "Hide toolbar labels" : "Show toolbar labels", icon: ico(toolLabels ? "check" : "tag"), onSelect: () => {
            toolLabels = !toolLabels;
            try {
              savePrefs({ ...loadPrefs(), toolbarLabels: toolLabels });
            } catch {
            }
            drawBar();
            window.dispatchEvent(new Event("denotation:toolbar-labels")); // other open views follow
          } }
        ]), { width: 210 }) }, ico("ellipsis")),
        readOnly ? null : h("button", { class: "primary add-row-top", onClick: async () => {
          await api().addRow();
          draw();
        } }, ico("plus"), h("span", { class: "new-label" }, "New")),
        readOnly || !rowTemplates.length ? null : h("button", {
          class: "add-row-tpl",
          title: "New row from template",
          "aria-label": "New row from template",
          "aria-haspopup": "menu",
          onClick: (e) => openMenu(e.currentTarget, rowTemplates.map((t) => ({ label: t.title || "Untitled", icon: ico("layout-template"), onSelect: async () => {
            const row = await ws.createRowFromTemplate(data, t.id);
            rows.push(row);
            settle();
            draw();
            toast(`Row added from "${t.title || "Untitled"}"`);
          } })), { width: 220 })
        }, ico("layout-template"))
      )
    ].filter(Boolean));
  }
  function csvMenu() {
    return [
      { label: "Export view as CSV…", icon: ico("download"), onSelect: async () => {
        const a = api();
        const text = `\uFEFF${databaseToCsv(a.realCols, a.rows)}`;
        try {
          const how = await saveTextFile(`${(link.title || "database").replace(/[\\/:*?"<>|]+/g, "-")}.csv`, text, "text/csv;charset=utf-8");
          toast(how === "copied" ? "CSV copied to the clipboard." : `Exported ${a.rows.length} row${a.rows.length === 1 ? "" : "s"}.`);
        } catch (e) {
          if (e.code !== "declined") errorToast("Could not export the CSV file.", e, "Try again.");
        }
      } },
      { label: "Import rows from CSV\u2026", icon: ico("upload"), disabled: link.locked || readOnly, onSelect: async () => {
        const file = await pickCsv();
        if (!file) return;
        try {
          const made = await ws.appendCsv(data, file.text);
          rows.push(...made);
          settle();
          draw();
          toast(`Imported ${made.length} row${made.length === 1 ? "" : "s"}.`);
        } catch (e) {
          errorToast("Could not import the CSV file.", e, "Check the file and try again.");
        }
      } }
    ];
  }
  function tableLayout(a) {
    const ACTIONS = 56;
    const cg = a.cols.map(() => h("col"));
    cg.forEach((c, i) => {
      c.style.width = `${colWidth(a.view, a.cols[i])}px`;
    });
    const rh = rowHeightAttrs(a.view);
    const table = h("table", { class: `db-table fixed${rh.cls}`, style: `width:${tableWidth(a, ACTIONS)}px;${rh.style}` });
    const groupRows = headerRows(a.cols, a.groups).map((cells, level) => h(
      "tr",
      { class: `grp-row lvl-${level}` },
      cells.map((c) => groupHeaderCell(a, c, level)),
      h("th", { class: "grp-blank", "aria-hidden": "true" })
    ));
    const head = h(
      "tr",
      {},
      a.cols.map((col, i) => bindContextMenu(col.stub ? h(
        "th",
        { class: `col-head stub-head${frozenClass(a, i)}`, style: cellStyle(a, col, i), title: `${colLabel(col)}: collapsed group, click to expand` },
        h("button", { class: "stub-btn", "aria-expanded": "false", onClick: () => a.toggleGroup(col.groupId) }, ico("chevrons-left-right"), h("span", {}, colLabel(col)))
      ) : h(
        "th",
        { class: `col-head${frozenClass(a, i)}${displayClass(a, col)}`, style: cellStyle(a, col, i), title: describe(col), tabindex: 0, onClick: () => editColumn(col), onKeydown: (e) => {
          if (e.key === "Enter" && e.target === e.currentTarget) editColumn(col);
        } },
        colIcon(col),
        h("span", { class: "th-name" }, colLabel(col)),
        descButton(col),
        h("small", { class: "type-tag" }, typeLabel(col)),
        resizeHandle(a, col, { colEl: cg[i], tableEl: table, extra: ACTIONS })
      ), () => columnMenu(col))),
      readOnly ? h("th", { class: "add-col ro", "aria-hidden": "true" }) : h("th", { class: "add-col", title: "Add column", "aria-label": "Add column", onClick: () => editColumn(null) }, ico("plus"))
    );
    const keys = keyState(a); // key columns: blank or duplicate cells are marked (over all rows, not just this view's)
    const tCol = titleColumn(a.db);
    // the title column's cell gets the row icon in front (a wrapper keeps the cell's own editor intact)
    const withRowIcon = (api, col, row, cell, info) => {
      const isTitle = col.id === tCol?.id;
      const ic = isTitle ? rowIconNode(api, row) : null;
      const tree = isTitle ? treeCtl(api, info) : null;
      if (!ic && !tree) return [cell];
      return [h("div", { class: "row-icon-cell" }, ...(tree ?? []), ic, h("div", { class: "row-icon-body" }, cell))];
    };
    const rowEl = (row, info = null) => bindRowMenu(h(
      "tr",
      info?.depth ? { class: "sub-row" } : {},
      a.cols.map((col, i) => keys.mark(h(
        "td",
        { class: `${frozenClass(a, i)}${wrapClass(a, col)}${displayClass(a, col)}`.trim(), style: cellStyle(a, col, i) },
        ...(col.stub ? [h("button", { class: "stub-cell", tabindex: -1, title: `${colLabel(col)}: click to expand`, "aria-label": `Expand ${colLabel(col)}`, onClick: () => a.toggleGroup(col.groupId) })] : withRowIcon(a, col, row, renderCell(col, row.values[col.id], (v) => {
          row.values[col.id] = v;
          settle([row]);
          saveRow(row).catch((e) => errorToast("Could not save the row.", e, "Check the storage settings and try again."));
          keys.refresh(table); // key columns: recompute over all rows and repaint
        }, { display: a.displayOf(col), rowId: row.id, readOnly, dbId: data.id }), info))
      ), col, row)),
      readOnly ? h("td", { class: "row-actions" }) : h(
        "td",
        { class: "row-actions" },
        h("button", { class: "icon row-open", title: openLabel, "aria-label": openLabel, onClick: () => onOpenRow?.(row.id) }, ico(rowPages ? "arrow-up-right" : "panel-right-open")),
        h("button", { class: "icon", title: "Delete row", "aria-label": "Delete row", onClick: async () => {
          await a.removeRow(row);
          draw();
        } }, ico("x"))
      )
    ), a, row);
    const sections = groupSections(a);
    // one flat list of group header rows and data rows, so a long table can draw only the rows near the viewport
    const items = sections.flatMap((g) => [
      g.label !== null ? { group: g } : null,
      ...treeRows(a, g.rows).map((info) => ({ row: info.row, info: a.sub ? info : null }))
    ]).filter(Boolean);
    const tbody = h("tbody");
    windowedRows(tbody, {
      count: items.length,
      colSpan: a.cols.length + 1,
      kind: (i) => items[i].group ? 1 : 0,
      render: (i) => {
        const it = items[i];
        return it.group ? h("tr", { class: "group-row" }, h("td", { colspan: a.cols.length + 1 }, h("strong", {}, it.group.label), h("span", { class: "hint" }, ` ${it.group.rows.length}`))) : rowEl(it.row, it.info);
      }
    });
    table.append(h("colgroup", {}, cg, h("col", { style: `width:${ACTIONS}px` })), h("thead", {}, groupRows, head), tbody);
    stackHeadRows(table);
    return h("div", { class: "tbl-scroll" }, table);
  }
  let shownView = null;
  function drawBody() {
    const a = api();
    // a full-page table or sheet scrolls inside its own box (header row pinned, scroll bars on screen); see fitToMain
    const fill = !embed && (a.view.type === "table" || a.view.type === "sheet");
    body.classList.toggle("fill", fill);
    if (fill || embed) body.dataset.vscroll = "";
    else delete body.dataset.vscroll;
    // another view starts at its top-left (a redraw of the same view keeps its place)
    if (shownView !== a.view.id) body.scrollTop = body.scrollLeft = 0;
    shownView = a.view.id;
    let content;
    switch (a.view.type) {
      case "board":
        content = renderBoard(a);
        break;
      case "list":
        content = renderList(a);
        break;
      case "gallery":
        content = renderGallery(a);
        break;
      case "calendar":
        content = renderCalendar(a);
        break;
      case "sheet":
        content = renderSheet(a);
        break;
      case "feed":
        content = renderFeed(a);
        break;
      case "chart":
        content = renderChart(a);
        break;
      case "dashboard":
        content = renderDashboard(a);
        break;
      case "graph":
        content = renderGraph(a);
        break;
      default:
        content = tableLayout(a);
    }
    const empty = !a.rows.length && a.allRows.length ? h("p", { class: "hint" }, "No rows match this view's filter.") : null;
    body.classList.toggle("ro", readOnly);
    body.replaceChildren(...[
      content,
      empty,
      a.view.type === "table" && !readOnly ? h("button", { class: "add-row", onClick: async () => {
        await a.addRow();
        draw();
      } }, ico("plus"), " New Row") : null
    ].filter(Boolean));
  }
  function draw() {
    drawBar();
    drawBody();
  }
  draw();
  if (!embed) fitToMain(body);
  root.replaceChildren(...embed ? [bar, body] : [
    src ? h(
      "p",
      { class: "hint linked-note" },
      ico("link-2"),
      ` Linked view of `,
      h("a", { href: `#page-${src.id}`, class: "linked-src", onClick: (e) => {
        e.preventDefault();
        onOpenPage?.(src.id);
      } }, src.title || "Untitled"),
      ". Rows and columns are shared with the source; filters, sorts and layout are yours."
    ) : hintSeen() ? null : h("p", { class: "hint" }, "Click a column header to change its type or settings."),
    bar,
    body
  ]);
}
