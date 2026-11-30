// Graph layout of a database view: rows are nodes (after the view's filters), the picked relation columns draw the
// edges, other databases can be compared in the same graph ("Sources"), and Link mode links rows by dragging an arrow
// from one node onto another (each link is an ordinary row edit). Engine: js/graph/* (dbModel.js builds the graph,
// layout.js lays out each source on its own and caches it, render.js draws and handles the pointer).
// The toolbar part is graphTools(a); the body is renderGraph(a).
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openMenu } from "./popover.js";
import { openModal } from "./modal.js";
import { toast, errorToast } from "./dialogs.js";
import { VIEW_TYPES } from "../dbviews.js";
import { colLabel } from "../columnNames.js";
import { validate } from "../schema.js";
import { rowTitle } from "../relations.js";
import { refreshRelated } from "../formulaRefresh.js";
import { isHidden } from "../workspace.js";
import { createRenderer, colorCss } from "../graph/render.js";
import { createLayoutRunner } from "../graph/runner.js";
import { importPositions } from "../graph/layout.js";
import { styleGraph } from "../graph/style.js";
import { createGraphList } from "../graph/list.js";
import {
  edgeColumnsOf, normalizeEdges, edgeBlocked, cleanGraphSettings, defaultEdges, buildDbGraph, groupParts, groupSignature,
  groupOffsets, trimGroupCache, withLink, withoutLink, linkPlan, writeSpec, MAX_SOURCES, HUES
} from "../graph/dbModel.js";

// the view type shows up in "Add a view" and "Show as" (dbviews.js lists the built-in types)
if (!VIEW_TYPES.some((t) => t.id === "graph")) VIEW_TYPES.push({ id: "graph", label: "Graph", icon: "network" });

const quietMotion = () => !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const safe = (f) => { try { return f(); } catch { return null; } };

// ---------- positions cache: memory + a bounded localStorage copy, one entry per view and source ----------
const POS_KEY = "denotation-dbgraph-pos";
const memCache = new Map();
let diskCache = null, diskTimer = 0;
const loadDisk = () => (diskCache ??= safe(() => JSON.parse(localStorage.getItem(POS_KEY) || "{}")) || {});
const cacheGet = (key) => memCache.get(key) ?? loadDisk()[key] ?? null;
function cacheSet(key, val) {
  memCache.delete(key);
  memCache.set(key, val);
  while (memCache.size > 40) memCache.delete(memCache.keys().next().value); // oldest first
  const all = loadDisk();
  all[key] = { ...val, t: Date.now() };
  diskCache = trimGroupCache(all);
  clearTimeout(diskTimer);
  diskTimer = setTimeout(() => safe(() => localStorage.setItem(POS_KEY, JSON.stringify(diskCache))), 600);
}

// ---------- per-view session state (Link mode is a toolbar toggle, off by default, never saved) ----------
const states = new Map();
const latestApi = new Map(); // viewId -> the newest view api (Undo reads fresh rows through it)
const stateOf = (viewId) => {
  let s = states.get(viewId);
  if (!s) states.set(viewId, s = { on: false, active: {}, inst: null, viewport: null });
  return s;
};
/** Graphs whose element left the page are released (as graphView.sweepGraphs); idle states are bounded. */
function sweep(keep) {
  for (const [id, s] of states) {
    if (id !== keep && s.inst && !s.inst.root.isConnected) s.inst.destroy();
  }
  if (states.size > 30) for (const [id, s] of states) { if (states.size <= 30) break; if (id !== keep && !s.inst) { states.delete(id); latestApi.delete(id); } }
}
let undoToast = null; // one Undo toast at a time
const activeOf = (st, dbId, n) => Math.min(st.active[dbId] ?? 0, Math.max(0, n - 1));

/** Settings of the current view, cleaned against the current columns (a view with none starts with up to 2 one-way relations). */
function settingsOf(a, dbOf) {
  const raw = a.view.graph ?? { edges: defaultEdges(mainDb(a), colsOf) };
  return cleanGraphSettings(a.db, raw, dbOf, colsOf);
}
// stored columns of every database (two-way detection needs the target's columns); refreshed whenever a graph loads
const colsCache = new Map();
const colsOf = (id) => colsCache.get(id) ?? null;
async function primeCols(ws) {
  const pages = (await ws.listPages?.().catch(() => null)) ?? [];
  for (const p of pages) if (p.type === "database" && !p.sourceId) colsCache.set(p.id, p.columns ?? []);
  return pages;
}
const dataId = (a) => a.dataId ?? a.allRows[0]?.dbId ?? a.db.id;
const mainDb = (a) => ({ id: dataId(a), title: a.db.title, columns: a.db.columns });

// ---------- toolbar ----------
export function graphTools(a) {
  const st = stateOf(a.view.id);
  const cfg = settingsOf(a);
  const specs = edgeColumnsOf(mainDb(a), colsOf);
  const picks = cfg.edges.map((id) => specs.find((s) => s.colId === id)).filter(Boolean);
  const canWrite = !(a.locked || a.readOnly);
  const linkBtn = h("button", {
    class: "tool-linkmode", "aria-pressed": String(st.on), disabled: canWrite ? null : "true",
    title: canWrite ? "Link mode: drag from one node onto another to link them" : "This view is read-only",
    onClick: () => {
      st.on = !st.on;
      linkBtn.setAttribute("aria-pressed", String(st.on));
      linkBtn.classList.toggle("on", st.on);
      linkBtn.querySelector(".lm-state").textContent = st.on ? "on" : "off";
      st.inst?.refresh();
    }
  }, ico("link"), h("span", { class: "tool-val" }, "Link mode: ", h("span", { class: "lm-state" }, st.on ? "on" : "off")));
  linkBtn.classList.toggle("on", st.on);
  // the relation switch: one group of buttons per database that has two relation picks (labelled by database when
  // several do); filled again by the graph once the sources and target databases are known
  const which = h("div", { class: "dbg-whichs" });
  const fillWhich = (groups) => {
    const multi = groups.length > 1;
    which.hidden = !groups.length;
    which.replaceChildren(...groups.map((g) => {
      const box = h("div", { class: "dbg-which", role: "group", "aria-label": `Relation used by Link mode${multi ? ` for ${g.title}` : ""}` });
      const on = activeOf(st, g.dbId, g.picks.length);
      box.append(...(multi ? [h("span", { class: "hint dbg-which-name" }, `${g.title}: `)] : []), ...g.picks.map((p, i) => h("button", {
        "aria-pressed": String(on === i), title: `Link mode writes into ${p.label}`,
        onClick: () => {
          st.active[g.dbId] = i;
          box.querySelectorAll("button").forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
          st.inst?.refresh();
        }
      }, p.label)));
      return box;
    }));
  };
  fillWhich(picks.length > 1 ? [{ dbId: dataId(a), title: a.db.title || "this database", picks }] : []);
  st.fillWhich = fillWhich;
  return [
    h("button", { class: "tool-graph", title: "Graph settings: edges, sources, colour, size", "aria-label": "Graph settings", onClick: () => openSettings(a) }, ico("settings-2"), h("span", { class: "tool-val" }, "Graph")),
    linkBtn,
    which,
    h("button", { class: "icon tool-fit", title: "Fit the graph to the view", "aria-label": "Fit the graph", onClick: () => st.inst?.fit() }, ico("maximize"))
  ].filter(Boolean);
}

// ---------- settings dialog ----------
async function openSettings(a) {
  const ws = a.ws;
  await primeCols(ws);
  const pages = (await ws.listPages?.().catch(() => [])) ?? [];
  const dbs = pages.filter((p) => p.type === "database" && !p.sourceId && !p.trashedAt && p.id !== dataId(a));
  const dbOf = (id) => dbs.find((p) => p.id === id) ?? null;
  const draft = settingsOf(a, dbOf);
  const mainSpecs = edgeColumnsOf(mainDb(a), colsOf);
  const box = h("div", { class: "dbg-settings" });
  const edgeBoxes = (specs, list, onChange) => h("div", { class: "dbg-checks" }, specs.length ? specs.map((s) => {
    const on = list.includes(s.colId);
    const why = on ? null : edgeBlocked(specs, list, s.colId);
    return h("label", { class: "dbg-check", title: why || "" }, h("input", {
      type: "checkbox", checked: on, disabled: why ? "true" : null,
      onChange: (e) => { onChange(e.currentTarget.checked ? [...list, s.colId] : list.filter((x) => x !== s.colId)); draw(); }
    }), ` ${s.label}`, h("span", { class: "hint" }, s.kind === "twoway" ? " (two-way)" : " (one-way)"));
  }) : [h("p", { class: "hint" }, "No relation columns. Add a Relation column to draw edges.")]);
  const select = (cols, cur, none, onPick) => h("select", { onChange: (e) => onPick(e.currentTarget.value || null) },
    h("option", { value: "" }, none), cols.map((c) => h("option", { value: c.id, selected: c.id === cur ? "true" : null }, colLabel(c))));
  function draw() {
    const cols = a.db.columns;
    box.replaceChildren(
      h("div", { class: "dbg-field" }, h("strong", {}, "Edges from"), h("p", { class: "hint" }, "Up to two one-way relations, or one two-way relation."),
        edgeBoxes(mainSpecs, draft.edges, (v) => { draft.edges = normalizeEdges(mainSpecs, v); })),
      h("div", { class: "dbg-field" }, h("label", {}, "Colour by ", select(cols.filter((c) => c.type === "select" || c.type === "multiSelect"), draft.colorBy, "Nothing", (v) => { draft.colorBy = v; }))),
      h("div", { class: "dbg-field" }, h("label", {}, "Size by ", select(cols.filter((c) => c.type === "number"), draft.sizeBy, "Number of links", (v) => { draft.sizeBy = v; }))),
      h("div", { class: "dbg-field" }, h("strong", {}, "Sources"),
        h("p", { class: "hint" }, "Compare other databases in the same graph. Each has its own node shape and legend entry; rows they link to appear as rings."),
        draft.sources.map((s, i) => {
          const sdb = dbOf(s.db);
          const specs = sdb ? edgeColumnsOf(sdb, colsOf) : [];
          return h("div", { class: "dbg-source" },
            h("div", { class: "dbg-source-head" }, h("strong", {}, sdb?.title || "Missing database"),
              h("button", { class: "icon", title: "Remove source", "aria-label": `Remove source ${sdb?.title || ""}`, onClick: () => { draft.sources.splice(i, 1); draw(); } }, ico("x"))),
            edgeBoxes(specs, s.edges, (v) => { s.edges = normalizeEdges(specs, v); }));
        }),
        draft.sources.length < MAX_SOURCES ? h("label", {}, "Add a database ", h("select", { class: "dbg-add-source", onChange: (e) => {
          const id = e.currentTarget.value;
          if (id) { draft.sources.push({ db: id, edges: [] }); draw(); }
        } }, h("option", { value: "" }, "Choose…"), dbs.filter((p) => !draft.sources.some((s) => s.db === p.id)).map((p) => h("option", { value: p.id }, p.title || "Untitled")))) : null)
    );
  }
  draw();
  openModal({
    title: "Graph settings",
    content: box,
    actions: [{ label: "Cancel" }, { label: "Apply", class: "primary", run: async () => {
      a.view.graph = cleanGraphSettings(a.db, draft, dbOf, colsOf);
      await a.saveView();
      a.redraw();
    } }]
  });
}

// ---------- the graph ----------
async function loadData(a, st) {
  const ws = a.ws, id = dataId(a);
  const pages = await primeCols(ws);
  const pageById = new Map();
  const getDb = async (dbId) => {
    if (pageById.has(dbId)) return pageById.get(dbId);
    const p = pages.find((x) => x.id === dbId) ?? await ws.getPage(dbId).catch(() => null);
    const ok = p && p.type === "database" && !p.sourceId && !isHidden(pages, p) ? p : null;
    pageById.set(dbId, ok);
    return ok;
  };
  const main = mainDb(a);
  const mainSpecs = edgeColumnsOf(main, colsOf);
  const edges = normalizeEdges(mainSpecs, st.edges).map((c) => mainSpecs.find((s) => s.colId === c));
  const sources = [];
  for (const s of st.sources) {
    const page = await getDb(s.db);
    if (!page) continue;
    const specs = edgeColumnsOf(page, colsOf);
    sources.push({ db: page, rows: await ws.listRows(page.id).catch(() => []), edges: normalizeEdges(specs, s.edges).map((c) => specs.find((x) => x.colId === c)), title: (row) => rowTitle(page, row) });
  }
  const inGraph = new Set([id, ...sources.map((s) => s.db.id)]);
  const external = new Map();
  for (const spec of [...edges, ...sources.flatMap((s) => s.edges)]) {
    if (inGraph.has(spec.target) || external.has(spec.target)) continue;
    const page = await getDb(spec.target);
    if (!page) continue;
    const rows = await ws.listRows(page.id).catch(() => []);
    external.set(spec.target, { db: page, byId: new Map(rows.map((r) => [r.id, r])), title: (row) => rowTitle(page, row) });
  }
  return { main, edges, sources, external, pageById, pages };
}

export function renderGraph(a) {
  const viewId = a.view.id;
  const st = stateOf(viewId);
  latestApi.set(viewId, a);
  sweep(viewId);
  st.inst?.destroy();
  const root = h("div", { class: "dbg" });
  if (!edgeColumnsOf(mainDb(a), colsOf).length) {
    root.append(h("p", { class: "hint dbg-hint" }, "Add a Relation column to draw links between rows. Without one, the graph shows rows only."));
  }
  const status = h("p", { class: "dbg-status hint", "aria-live": "polite" });
  const stage = h("div", { class: "dbg-stage" });
  const legend = h("div", { class: "dbg-legend", "aria-label": "Legend" });
  const listBox = h("details", { class: "dbg-list" }, h("summary", {}, "Nodes as a list (keyboard)"));
  const listHost = h("div", { class: "dbg-list-body" });
  listBox.append(listHost);
  root.append(status, stage, legend, listBox);
  const inst = { root, destroy() { dead = true; }, refresh() {}, fit() {} };
  let dead = false;
  st.inst = inst;
  root.__inst = inst; // test hook (e2e reads node screen positions)
  init().catch((e) => { if (!dead) root.append(h("p", { class: "hint" }, `Could not draw the graph. ${e.message}`)); });
  return root;

  async function init() {
    const cfgNow = () => settingsOf(a);
    const data = await loadData(a, cfgNow());
    // wait until the page has put the graph into the document (the canvas is sized by its box)
    for (let i = 0; i < 30 && !root.isConnected && !dead; i++) await new Promise((r) => requestAnimationFrame(r));
    if (dead) return;
    const quiet = quietMotion();
    const canvas = h("canvas", { class: "graph-canvas dbg-canvas", tabindex: "0", role: "img" });
    stage.append(canvas);
    let g = null, style = null, runners = [], local = [], settledAll = false, emitted = 0, layoutGen = 0;
    const colorBy = a.db.columns.find((c) => c.id === cfgNow().colorBy) ?? null;
    const sizeBy = a.db.columns.find((c) => c.id === cfgNow().sizeBy) ?? null;
    const dataDbId = data.main.id;
    const pageOf = (dbId) => (dbId === dataDbId ? data.main : data.pageById.get(dbId) ?? data.external.get(dbId)?.db ?? null);
    const dbTitle = (dbId) => pageOf(dbId)?.title || "this database";
    const specsNow = () => data.edges;
    const whichGroups = () => g.groups.filter((grp) => grp.picks.length > 1).map((grp) => ({ dbId: grp.dbId, title: grp.title, picks: grp.picks }));
    const activePick = (grp) => grp.picks[activeOf(st, grp.dbId, grp.picks.length)] ?? null;

    const renderer = createRenderer(canvas, {
      edgeWidth: 1.6,
      linkMode: () => st.on,
      onOpen: (i) => activate(i),
      onLink: (f, t) => { doLink(f, t).catch((e) => errorToast("Could not link the rows.", e, "Choose other rows and try again.")); },
      onArm: () => say(),
      onEdgeTap: (e, x, y) => edgeMenu(e, x, y)
    });
    const list = createGraphList(listHost, { onOpen: (i) => activate(i), onFocusNode: (i) => renderer.setHover(i), onRemove: (e) => removeEdge(e) });

    // outside Link mode a node opens its row; in Link mode it is picked (list buttons, Enter on the canvas): the first
    // pick arms a source, the next one links it (the keyboard path of the drag)
    const activate = (i) => {
      const n = g?.nodes[i];
      if (!n || dead) return;
      if (st.on) {
        const from = renderer.armed;
        if (from < 0) renderer.arm(i);
        else if (from === i) renderer.disarm();
        else { renderer.disarm(); doLink(from, i).catch((e) => errorToast("Could not link the rows.", e, "Choose other rows and try again.")); }
        say();
      } else if (n.db === dataDbId) a.onOpenRow?.(n.id);
      else if (!a.readOnly) location.hash = `#row-${n.id}`;
    };

    function say() {
      if (!st.on) { status.textContent = ""; return; }
      const picks = g.groups.map((grp) => activePick(grp)).filter(Boolean);
      const via = picks.length ? `through ${[...new Set(picks.map((p) => p.label))].join(" / ")}` : "(pick a relation in Graph settings first)";
      const armed = renderer.armed;
      status.textContent = armed >= 0 && g.nodes[armed] ? `Link mode: choose another node to link “${g.nodes[armed].title}” ${via}.` : `Link mode on: drag from a node onto another to link ${via}. On touch or keyboard, pick a node, then another.`;
    }

    // ----- link / unlink: ordinary row edits -----
    const colOf = (dbId, colId) => pageOf(dbId)?.columns?.find((c) => c.id === colId) ?? null;
    const specsFor = () => g.groups.map((grp) => activePick(grp)).filter(Boolean);
    const readOnlyNow = () => !!(a.locked || a.readOnly);
    /**
     * Applies `fn(currentIds)` -> new ids to one row's relation cell, on the row as it is NOW. The viewed database goes
     * through the table's own setCell (formulas, sync, dependents); another database re-reads the row and patches only
     * that column, then its rollups / dependents are recomputed. Returns the ids written.
     */
    async function writeRel(nodeId, dbId, spec, fn) {
      const col = colOf(dbId, spec.colId);
      if (!col) throw new Error("The relation column no longer exists");
      if (dbId === dataDbId) {
        const cur = latestApi.get(viewId) ?? a;
        const row = cur.allRows.find((r) => r.id === nodeId);
        if (!row) throw new Error("The row no longer exists");
        const v = validate(col, fn(row.values?.[spec.colId]));
        if (!v.ok) throw new Error(v.error);
        const r = cur.setCell(row, cur.db.columns.find((c) => c.id === spec.colId), v.value);
        if (!r.ok) throw new Error(r.error);
        return v.value;
      }
      const pages = await a.ws.listPages();
      const page = pages.find((p) => p.id === dbId);
      if (!page || isHidden(pages, page)) throw new Error(`${page?.title || "That database"} is in the trash or archived`);
      if (page.locked) throw new Error(`${page.title || "That database"} is locked`);
      const fresh = await a.ws.getRow(nodeId);
      if (!fresh) throw new Error("The row no longer exists");
      const v = validate(col, fn(fresh.values?.[spec.colId]));
      if (!v.ok) throw new Error(v.error);
      fresh.values = { ...fresh.values, [spec.colId]: v.value };
      await a.ws.saveRow(fresh);
      // the database's own rollups, and everything that rolls it up
      refreshRelated(a.ws, pages, dbId).catch(() => {});
      refreshRelated(a.ws, pages, spec.target).catch(() => {});
      return v.value;
    }
    /** `forward` / `back` = fn(ids) -> ids; Undo applies `back` to the value at that time (never restores a snapshot). */
    async function change(node, spec, forward, back, msg) {
      await writeRel(node.id, node.db, spec, forward);
      if (dead) return;
      rebuild({ still: true });
      undoToast?.remove();
      undoToast = toast(msg, "info", { action: { label: "Undo", run: async () => {
        undoToast = null;
        try {
          await writeRel(node.id, node.db, spec, back);
        } catch (e) { errorToast("Could not undo the change.", e, "Change the link by hand."); }
        if (!dead) rebuild({ still: true });
      } } });
    }
    async function doLink(f, t) {
      if (dead) return;
      if (readOnlyNow()) return toast("This view is read-only.", "error");
      let plan = null, spec = null, err = null;
      const cands = specsFor();
      if (!cands.length) return toast("Pick a relation column in Graph settings first.", "error");
      for (const s of cands) {
        const p = linkPlan(g, f, t, s, dbTitle);
        if (p.error) { err ||= p.error; continue; }
        plan = p; spec = s; break;
      }
      if (!plan) return toast(err || "These nodes can't be linked.", "error");
      const owner = g.nodes[plan.owner], other = g.nodes[plan.other];
      const w = writeSpec(spec); // a backlink column writes the relation it mirrors, on the owning side
      const cur = withLink(owner.row.values?.[w.colId], other.id, w.limit);
      if (!cur.changed) return toast("Already linked.", "info");
      const replaced = cur.replaced;
      await change(owner, w, (ids) => withLink(ids, other.id, w.limit).value,
        (ids) => { const kept = withoutLink(ids, other.id).value; return [...kept, ...replaced.filter((x) => !kept.includes(x))]; },
        `Linked “${owner.title}” to “${other.title}” through ${spec.label}${replaced.length ? " (replaced the previous link)" : ""}.`);
    }
    async function removeEdge(e) {
      const m = g.edgeMeta[e];
      const owner = g.nodes[g.index.get(m.from)], other = g.nodes[g.index.get(m.to)];
      if (!owner || !other) return;
      if (readOnlyNow()) return toast("This view is read-only.", "error");
      await change(owner, m.spec, (ids) => withoutLink(ids, other.id).value, (ids) => withLink(ids, other.id, m.spec.limit).value,
        `Removed the link from “${owner.title}” to “${other.title}”.`).catch((er) => toast(er.message, "error"));
    }
    function edgeMenu(e, x, y) {
      const m = g.edgeMeta[e];
      const owner = g.nodes[g.index.get(m.from)], other = g.nodes[g.index.get(m.to)];
      if (!owner || !other) return;
      openMenu({ x, y }, [
        { header: true, label: `${owner.title} ${m.spec.kind === "twoway" ? "↔" : "→"} ${other.title}` },
        { label: "Remove link", icon: ico("unlink"), danger: true, disabled: readOnlyNow(), onSelect: () => removeEdge(e) }
      ], { width: 220 });
    }

    // ----- build + per-source layout -----
    function stopRunners() { for (const r of runners) r.stop(); runners = []; }
    function compose() {
      if (emitted < g.groups.length) return null;
      const offs = groupOffsets(local.map((x) => x?.xy));
      const out = new Float32Array(2 * g.nodes.length);
      g.groups.forEach((grp, gi) => {
        const part = local[gi];
        if (!part) return;
        part.nodes.forEach((ni, j) => { out[2 * ni] = part.xy[2 * j] + offs[gi][0]; out[2 * ni + 1] = part.xy[2 * j + 1] + offs[gi][1]; });
      });
      return out;
    }
    function combine() {
      const out = compose();
      if (out) renderer.setPositions(out);
    }
    function persist(gen) {
      if (gen !== layoutGen) return;
      g.groups.forEach((grp, gi) => {
        const part = local[gi];
        if (!part) return;
        const p = {};
        part.nodes.forEach((ni, j) => { p[g.nodes[ni].id] = [part.xy[2 * j], part.xy[2 * j + 1]]; });
        cacheSet(`${viewId}~${grp.dbId}`, { s: part.sig, p });
      });
    }
    function rebuild({ still = false, reheat = false } = {}) {
      if (dead) return;
      if (still && g && local.length) persist(layoutGen); // keep the positions the nodes have now (by id) for the new graph
      stopRunners();
      const gen = ++layoutGen;
      const cfg = cfgNow();
      g = buildDbGraph({ main: { db: data.main, rows: a.rows, allRows: a.allRows, title: (r) => a.title(r) }, edges: data.edges, sources: data.sources, external: data.external, colorBy, sizeBy });
      const ringHue = new Map(g.rings.map((r) => [r.dbId, r.hue]));
      for (const n of g.nodes) {
        if (n.ring) n.graph = { ...n.graph, color: ringHue.get(n.db) };
        else if (n.group > 0) n.graph = { ...n.graph, color: g.groups[n.group].hue };
      }
      style = styleGraph(g, [], { sizeMode: "links" });
      style.shape = Uint8Array.from(g.nodes, (n) => (n.ring ? 1 : g.groups[n.group].shape));
      // positions of every group already known (cache / the layout before this rebuild): set at once, indices may have moved
      const warms = g.groups.map((grp, gi) => {
        const parts = groupParts(g, gi);
        const cached = cacheGet(`${viewId}~${grp.dbId}`);
        return { parts, sig: groupSignature(g, gi), cached, warm: parts.nodes.length ? importPositions(parts.nodes.map((i) => g.nodes[i].id), cached?.p) : { count: 0 } };
      });
      local = []; emitted = 0; settledAll = false;
      let startPos = null;
      if (warms.every((w) => !w.parts.nodes.length || w.warm.count === w.parts.nodes.length)) {
        warms.forEach((w, gi) => { local[gi] = { nodes: w.parts.nodes, xy: w.warm.positions || new Float32Array(0), sig: w.sig }; emitted++; });
        startPos = compose();
      }
      renderer.setGraph(g, style, startPos);
      list.setGraph(g);
      canvas.setAttribute("aria-label", `Graph of ${g.nodes.length} rows and ${g.edgeCount} links. “Nodes as a list” below is the keyboard and screen reader alternative.`);
      drawLegend(cfg);
      stage.dataset.state = "layout";
      root.dataset.nodes = String(g.nodes.length); root.dataset.edges = String(g.edgeCount);
      const flags = new Array(g.groups.length).fill(false);
      g.groups.forEach((grp, gi) => {
        const { parts, sig, cached, warm } = warms[gi];
        const n = parts.nodes.length;
        if (!n) { if (!local[gi]) { local[gi] = { nodes: [], xy: new Float32Array(0), sig }; emitted++; } flags[gi] = true; return; }
        const all = warm.count === n;
        const alpha = all ? (still || cached?.s === sig ? 0 : reheat ? 0.15 : 0.15) : undefined;
        const r = createLayoutRunner({
          n, source: parts.source, target: parts.target, radius: parts.nodes.map((i) => style.radius[i]), seed: 1,
          positions: warm.positions, known: warm.known, alpha
        }, {
          quiet, worker: true,
          onTick: (xy, settled) => {
            if (gen !== layoutGen || dead) return;
            if (!local[gi]) emitted++;
            local[gi] = { nodes: parts.nodes, xy, sig };
            flags[gi] = settled;
            combine();
            if (flags.every(Boolean) && !settledAll) {
              settledAll = true; stage.dataset.state = "ready"; persist(gen);
              stopRunners(); // settled: the workers are done (a rebuild starts new ones)
              if (!root.isConnected) inst.destroy();
            }
          }
        });
        runners.push(r);
      });
      st.fillWhich?.(whichGroups());
      say();
      inst.graph = g;
    }
    function drawLegend(cfg) {
      const theme = renderer.theme;
      const sw = (shape, hue) => h("span", { class: `dbg-sw sh${shape}`, style: `--sw:${hue == null ? theme.accent : colorCss({ hue }, theme)}`, "aria-hidden": "true" });
      const items = [];
      g.groups.forEach((grp, gi) => items.push(h("span", { class: "dbg-leg" }, sw(grp.shape, grp.hue), ` ${grp.title}`, h("span", { class: "hint" }, ` ${grp.count}`))));
      for (const r of g.rings) items.push(h("span", { class: "dbg-leg" }, sw(1, r.hue), ` ${r.title}`, h("span", { class: "hint" }, ` ${r.count} linked`)));
      if (colorBy) (colorBy.config?.options ?? []).slice(0, 12).forEach((o, i) => items.push(h("span", { class: "dbg-leg" }, sw(0, HUES[i % HUES.length]), ` ${o}`)));
      const groupEdges = g.groups.flatMap((grp) => grp.picks.map((spec, k) => ({ spec, k, grp })));
      for (const { spec, k, grp } of groupEdges) {
        items.push(h("span", { class: "dbg-leg" }, h("span", { class: `dbg-line k${k}`, "aria-hidden": "true" }), ` ${g.groups.length > 1 ? `${grp.title}: ` : ""}${spec.label}`, h("span", { class: "hint" }, spec.kind === "twoway" ? " ↔ two-way" : ` → ${k ? "dashed" : "solid"}`)));
      }
      if (g.truncated) items.push(h("span", { class: "hint" }, "Showing the first rows only."));
      legend.replaceChildren(...items);
    }

    inst.refresh = () => {
      if (!st.on) renderer.disarm();
      listBox.classList.toggle("linkmode", st.on);
      say();
      renderer.invalidate();
    };
    inst.fit = () => renderer.fit();
    // a graph that left the page (the user went elsewhere) releases its renderer and data even with no new render
    const gone = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (!root.isConnected) inst.destroy(); }) : null;
    gone?.observe(stage);
    let released = false;
    inst.destroy = () => {
      dead = true;
      if (released) return;
      released = true;
      gone?.disconnect();
      const v = renderer.view;
      st.viewport = v.autoFit ? null : { k: v.k, tx: v.tx, ty: v.ty };
      stopRunners();
      renderer.destroy();
      list.destroy();
      if (undoToast && !undoToast.isConnected) undoToast = null;
      if (st.inst === inst) st.inst = null;
      states.get(viewId) === st && !st.on && states.size > 30 && states.delete(viewId);
    };
    inst.renderer = renderer;
    rebuild();
    listBox.classList.toggle("linkmode", st.on);
    if (st.viewport) renderer.setView(st.viewport);
    inst.rebuild = rebuild;
  }
}
