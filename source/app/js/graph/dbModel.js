// Database graph model (pure, no DOM): which relation columns can draw edges, the view settings rules, and the
// conversion of database rows into the arrays the layout and renderer use (same shape as model.buildGraph).
//
// View settings (stored as `view.graph`, see cleanGraphSettings):
//   { edges: [colId, colId?],                 up to 2 one-way relation columns OR 1 two-way relation (MAX_EDGES)
//     colorBy: colId | null,                  a Select / Choice column: one hue per option
//     sizeBy: colId | null,                   a Number column: node size follows the value
//     sources: [{ db: pageId, edges: [colId…] }]   other databases compared in the same graph (MAX_SOURCES)
//   }
//
// EDGE SOURCES: edgeColumnsOf(db, colsOf) lists the columns of a database that can draw edges as "specs":
//   { colId, ownerDb, target, kind: "oneway" | "twoway", editable, label, limit, via? }
// - a `relation` column is read at its owner (ownerDb = this database). It is two-way when the target database has a
//   backlink column mirroring it (relations.findBacklink; `colsOf(dbId)` gives a database's stored columns, null = unknown).
// - a `backlink` column ({ target: A, relation: R }) of this database is the read-only other side of A's relation R: its
//   edges are the A rows that link to each row here (inverted from A's rows, never stored), and `via` describes the
//   column that is actually written ({ colId: R, ownerDb: A, target: this db, limit }): links are always written on the
//   owning relation's side (see writeSpec / linkPlan).
import { isRowId } from "../schema.js";
import { backlinkMap, findBacklink } from "../relations.js";

export const MAX_EDGES = 2;
export const MAX_SOURCES = 4;
export const MAX_NODES = 4000;
/** Node shapes (renderer): 0 circle, 1 ring, 2 square, 3 diamond, 4 triangle. */
export const SOURCE_SHAPES = [2, 3, 4, 2];
/** Hues (OKLCH degrees) for sources, outside databases and Select options. */
export const HUES = [250, 25, 145, 300, 55, 185, 345, 90, 275, 210];
export const SOURCE_HUES = [25, 145, 300, 185];

const labelOf = (c) => String(c?.label || c?.name || c?.id || "");

/** The columns of `db` that can draw edges (see the header). `colsOf(dbId)` = a database's columns or null. */
export function edgeColumnsOf(db, colsOf = () => null) {
  const out = [];
  for (const c of Array.isArray(db?.columns) ? db.columns : []) {
    if (c?.type === "relation" && isRowId(c.config?.target)) {
      const back = findBacklink(colsOf(c.config.target), db.id, c.id);
      out.push({ colId: c.id, ownerDb: db.id, target: c.config.target, kind: back ? "twoway" : "oneway", editable: true, label: labelOf(c), limit: c.config?.limit === 1 ? 1 : null });
    } else if (c?.type === "backlink" && isRowId(c.config?.target) && typeof c.config?.relation === "string") {
      const rel = (colsOf(c.config.target) ?? []).find((x) => x.id === c.config.relation && x.type === "relation");
      out.push({
        colId: c.id, ownerDb: db.id, target: c.config.target, kind: "twoway", editable: !!rel, label: labelOf(c), limit: null,
        via: { colId: c.config.relation, ownerDb: c.config.target, target: db.id, limit: rel?.config?.limit === 1 ? 1 : null }
      });
    }
  }
  return out;
}
/** The spec that is written when a link is made through `spec` (a backlink writes the relation it mirrors). */
export const writeSpec = (spec) => (spec.via ? { colId: spec.via.colId, ownerDb: spec.via.ownerDb, target: spec.via.target, kind: "twoway", editable: true, label: spec.label, limit: spec.via.limit } : spec);

/**
 * Applies the edge rule to a list of picked column ids: only columns that exist, no repeats, and either up to two
 * one-way relations or a single two-way relation (the first picked kind wins).
 */
export function normalizeEdges(specs, ids) {
  const byId = new Map(specs.map((s) => [s.colId, s]));
  const picked = [];
  for (const id of Array.isArray(ids) ? ids : []) if (byId.has(id) && !picked.includes(id)) picked.push(id);
  if (!picked.length) return [];
  if (byId.get(picked[0]).kind === "twoway") return [picked[0]];
  return picked.filter((id) => byId.get(id).kind === "oneway").slice(0, MAX_EDGES);
}
/** Can `id` be added to the picked list without breaking the rule? (reason string when not, else null) */
export function edgeBlocked(specs, picked, id) {
  const s = specs.find((x) => x.colId === id);
  if (!s) return "Not a relation column";
  if (picked.includes(id)) return null;
  const kinds = picked.map((p) => specs.find((x) => x.colId === p)?.kind);
  if (kinds.includes("twoway")) return "A graph shows one two-way relation or up to two one-way relations";
  if (s.kind === "twoway") return picked.length ? "A two-way relation cannot be combined with another relation" : null;
  return picked.length >= MAX_EDGES ? "At most two one-way relations" : null;
}

const optionColumn = (c) => c && (c.type === "select" || c.type === "multiSelect");
/** Clean view settings against the current columns. `db` = the viewed database, `dbOf(id)` = a source database or null. */
export function cleanGraphSettings(db, raw, dbOf = () => null, colsOf = () => null) {
  const cols = Array.isArray(db?.columns) ? db.columns : [];
  const g = raw && typeof raw === "object" ? raw : {};
  const edges = normalizeEdges(edgeColumnsOf(db, colsOf), g.edges);
  const colorBy = optionColumn(cols.find((c) => c.id === g.colorBy)) ? g.colorBy : null;
  const sizeBy = cols.find((c) => c.id === g.sizeBy)?.type === "number" ? g.sizeBy : null;
  const sources = [];
  for (const s of Array.isArray(g.sources) ? g.sources : []) {
    if (sources.length >= MAX_SOURCES) break;
    if (!s || typeof s.db !== "string" || s.db === db?.id || sources.some((x) => x.db === s.db)) continue;
    const sdb = dbOf(s.db);
    sources.push({ db: s.db, edges: sdb ? normalizeEdges(edgeColumnsOf(sdb, colsOf), s.edges) : Array.isArray(s.edges) ? s.edges.filter((x) => typeof x === "string").slice(0, MAX_EDGES) : [] });
  }
  return { edges, colorBy, sizeBy, sources };
}
/** A first guess for a view with no settings: up to two one-way relations (or none). */
export const defaultEdges = (db, colsOf) => { const all = edgeColumnsOf(db, colsOf); return normalizeEdges(all, all.filter((s) => s.kind === "oneway").map((s) => s.colId)); };

/** Hue for a Select option: by its position in the column's option list. */
export const optionHue = (col, value) => {
  const i = (col?.config?.options ?? []).indexOf(value);
  return i < 0 ? null : HUES[i % HUES.length];
};

/**
 * Builds the graph.
 * @param {object} p
 *   main     { db, rows, title(row) }       rows = the view's rows (after filters)
 *   edges    spec[]                          picked specs of the main database (already normalised)
 *   sources  [{ db, rows, edges: spec[], title(row) }]
 *   external Map(dbId -> { db, byId, title(row) })   databases only linked to (their linked rows become ring nodes)
 *   colorBy, sizeBy                          columns of main.db (or null)
 * @returns {object} graph: nodes[{ id, title, kind, group, db, ring, row, graph }], source, target, twoWay, edgeKind,
 *   edgeMeta, edgeCount, degree, adjOffset, adj, focus, index, groups, rings, truncated
 */
export function buildDbGraph({ main, edges = [], sources = [], external = new Map(), colorBy = null, sizeBy = null }) {
  const nodes = [];
  const index = new Map();
  let truncated = false;
  const groups = [];
  const addGroup = (db, rows, title, picks, i) => {
    const gi = groups.length;
    const grp = { index: gi, dbId: db.id, title: String(db.title || "Untitled"), picks, shape: gi === 0 ? 0 : SOURCE_SHAPES[(gi - 1) % SOURCE_SHAPES.length], hue: gi === 0 ? null : SOURCE_HUES[(gi - 1) % SOURCE_HUES.length], count: 0 };
    groups.push(grp);
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || index.has(row.id)) continue;
      if (nodes.length >= MAX_NODES) { truncated = true; break; }
      index.set(row.id, nodes.length);
      nodes.push({ id: row.id, title: title(row), kind: gi === 0 ? "main" : "row", group: gi, db: db.id, ring: false, row });
      grp.count++;
    }
    return grp;
  };
  addGroup(main.db, main.rows, main.title, edges, 0);
  sources.forEach((s, i) => addGroup(s.db, s.rows, s.title, s.edges, i + 1));
  const sourceDbs = new Set(groups.map((g) => g.dbId));

  // style from the colour / size columns (main rows only)
  if (colorBy || sizeBy) {
    let lo = Infinity, hi = -Infinity;
    if (sizeBy) for (const n of nodes) if (n.group === 0) {
      const v = n.row.values?.[sizeBy.id];
      if (typeof v === "number" && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
    for (const n of nodes) {
      if (n.group !== 0) continue;
      const st = {};
      if (colorBy) {
        const v = n.row.values?.[colorBy.id];
        const first = Array.isArray(v) ? v.find((x) => typeof x === "string") : v;
        const hue = typeof first === "string" ? optionHue(colorBy, first) : null;
        if (hue != null) st.color = hue;
      }
      if (sizeBy) {
        const v = n.row.values?.[sizeBy.id];
        if (typeof v === "number" && isFinite(v) && hi > lo) st.size = 0.7 + 1.8 * ((v - lo) / (hi - lo));
      }
      if (Object.keys(st).length) n.graph = st;
    }
  }

  // edges: every group's picked relation columns, read on the group's own rows
  const S = [], T = [], W = [], K = [], M = [];
  const seen = new Set();
  const invs = new Map();
  // the owner's rows: the viewed database's UNFILTERED rows (main.allRows), a source's rows, or an outside database's rows
  const ownerRows = (dbId) => (dbId === main.db.id ? (main.allRows ?? main.rows) : sources.find((x) => x.db.id === dbId)?.rows ?? [...(external.get(dbId)?.byId?.values() ?? [])]);
  const inverse = (spec) => { const k = spec.colId; let m = invs.get(k); if (!m) invs.set(k, m = backlinkMap(ownerRows(spec.via.ownerDb), spec.via.colId)); return m; };
  const rings = new Map(); // external db id -> { dbId, title, hue, count }
  const groupNodeCount = nodes.length;
  for (let i = 0; i < groupNodeCount; i++) {
    const n = nodes[i];
    const grp = groups[n.group];
    grp.picks.forEach((spec, k) => {
      const ids = spec.via ? inverse(spec).get(n.id) : n.row.values?.[spec.colId];
      if (!Array.isArray(ids)) return;
      for (const tid of ids) {
        if (typeof tid !== "string" || tid === n.id) continue;
        let j = index.get(tid);
        if (j === undefined) {
          const ext = !sourceDbs.has(spec.target) && external.get(spec.target);
          const row = ext?.byId?.get(tid);
          if (!row || nodes.length >= MAX_NODES) continue;
          j = nodes.length;
          index.set(tid, j);
          nodes.push({ id: tid, title: ext.title(row), kind: "row", group: n.group, db: spec.target, ring: true, row });
          let r = rings.get(spec.target);
          if (!r) rings.set(spec.target, r = { dbId: spec.target, title: String(ext.db?.title || "Untitled"), hue: HUES[(3 + rings.size * 3) % HUES.length], count: 0 });
          r.count++;
        } else if (nodes[j].db !== spec.target) continue; // an id of another database: not what this relation points at
        const key = `${i}>${j}>${k}`;
        if (seen.has(key)) continue;
        seen.add(key);
        S.push(i); T.push(j); W.push(spec.kind === "twoway" ? 1 : 0); K.push(k);
        // meta is always in storage direction: the row that holds the ids -> the row they point at
        M.push(spec.via ? { colId: spec.via.colId, ownerDb: spec.via.ownerDb, spec: writeSpec(spec), from: tid, to: n.id } : { colId: spec.colId, ownerDb: spec.ownerDb, spec, from: n.id, to: tid });
      }
    });
  }
  const N = nodes.length;
  const source = Uint32Array.from(S), target = Uint32Array.from(T);
  const off = new Uint32Array(N + 1);
  for (let e = 0; e < S.length; e++) { off[S[e] + 1]++; off[T[e] + 1]++; }
  for (let i = 0; i < N; i++) off[i + 1] += off[i];
  const fill = off.slice(0, N), adj = new Uint32Array(off[N]);
  for (let e = 0; e < S.length; e++) { adj[fill[S[e]]++] = T[e]; adj[fill[T[e]]++] = S[e]; }
  const degree = new Uint32Array(N);
  for (let i = 0; i < N; i++) degree[i] = off[i + 1] - off[i];
  return {
    nodes, index, source, target, twoWay: Uint8Array.from(W), edgeKind: Uint8Array.from(K), edgeMeta: M, edgeCount: S.length,
    degree, adjOffset: off, adj, focus: -1, groups, rings: [...rings.values()], truncated
  };
}

/** Node numbers of one layout group (a database and the rows it links to) and its edges, with group-local numbers. */
export function groupParts(g, gi) {
  const ids = [], local = new Map();
  g.nodes.forEach((n, i) => { if (n.group === gi) { local.set(i, ids.length); ids.push(i); } });
  const s = [], t = [];
  for (let e = 0; e < g.edgeCount; e++) {
    const a = local.get(g.source[e]), b = local.get(g.target[e]);
    if (a !== undefined && b !== undefined) { s.push(a); t.push(b); }
  }
  return { nodes: ids, source: s, target: t };
}
/** Order-independent signature of a group's nodes and inner edges (a changed signature reheats the layout gently). */
export function groupSignature(g, gi) {
  const p = groupParts(g, gi);
  let h = p.nodes.length * 2654435761 >>> 0;
  const hs = (str) => { let x = 2166136261; for (let i = 0; i < str.length; i++) x = Math.imul(x ^ str.charCodeAt(i), 16777619); return x >>> 0; };
  for (let e = 0; e < p.source.length; e++) h = (h + hs(g.nodes[p.nodes[p.source[e]]].id + ">" + g.nodes[p.nodes[p.target[e]]].id)) >>> 0;
  for (const i of p.nodes) h = (h + hs(g.nodes[i].id)) >>> 0;
  return h + ":" + p.source.length;
}

/**
 * Places the groups' local layouts side by side (left to right, `gap` apart, vertically centred). `local[gi]` is an
 * interleaved xy array of that group's nodes; returns the x/y offset to add per group. One group has offset 0.
 */
export function groupOffsets(local, gap = 70) {
  const out = [];
  let x = 0;
  for (const xy of local) {
    if (!xy || !xy.length) { out.push([0, 0]); continue; }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < xy.length; i += 2) { x0 = Math.min(x0, xy[i]); x1 = Math.max(x1, xy[i]); y0 = Math.min(y0, xy[i + 1]); y1 = Math.max(y1, xy[i + 1]); }
    if (local.length === 1) { out.push([0, 0]); continue; }
    out.push([x - x0, -(y0 + y1) / 2]);
    x += x1 - x0 + gap;
  }
  return out;
}

/**
 * Bounded positions cache { [key]: { t, s, p: { id: [x, y] } } }: at most `maxKeys` entries and `maxEntries` positions in
 * total; whole keys are dropped, least recently used first (never cut inside a key).
 */
export function trimGroupCache(store, { maxKeys = 40, maxEntries = 20000 } = {}) {
  const keys = Object.keys(store || {}).filter((k) => store[k] && typeof store[k] === "object").sort((a, b) => (store[b].t || 0) - (store[a].t || 0));
  const out = Object.create(null);
  let left = maxEntries, kept = 0;
  for (const k of keys) { // least recently used keys go first, a key is kept whole or not at all
    if (kept >= maxKeys) break;
    const p = Object.create(null);
    let n = 0;
    for (const [id, xy] of Object.entries(store[k].p || {})) {
      if (!Array.isArray(xy) || !isFinite(xy[0]) || !isFinite(xy[1])) continue;
      p[id] = [Math.round(xy[0] * 10) / 10, Math.round(xy[1] * 10) / 10];
      n++;
    }
    if (n > left) continue;
    left -= n; kept++;
    out[k] = { t: store[k].t || 0, s: typeof store[k].s === "string" ? store[k].s : "", p };
  }
  return out;
}

/**
 * The value of a relation cell after adding / removing `id`. Respects a one-row limit (the new link replaces the old).
 * Returns { value, changed, replaced } (replaced = the previous ids that a one-row limit dropped).
 */
export function withLink(current, id, limit = null) {
  const cur = Array.isArray(current) ? current.filter((x) => typeof x === "string") : [];
  if (cur.includes(id)) return { value: cur, changed: false, replaced: [] };
  if (limit === 1) return { value: [id], changed: true, replaced: cur };
  return { value: [...cur, id], changed: true, replaced: [] };
}
export function withoutLink(current, id) {
  const cur = Array.isArray(current) ? current.filter((x) => typeof x === "string") : [];
  return { value: cur.filter((x) => x !== id), changed: cur.includes(id) };
}

/**
 * Which row gets the new link when `from` is dragged onto `to` with relation `spec`?
 * One-way: the row the arrow starts at, if its database owns the relation and `to` is in the target database.
 * Two-way: written on the owning side whichever way the arrow goes.
 * Returns { owner: nodeIndex, other: nodeIndex } or { error }.
 */
export function linkPlan(g, from, to, spec0, groupTitle = (db) => db) {
  const spec = writeSpec(spec0);
  const a = g.nodes[from], b = g.nodes[to];
  if (!a || !b || from === to) return { error: "Choose two different nodes" };
  if (a.db === spec.ownerDb && b.db === spec.target) return { owner: from, other: to };
  if (spec.kind === "twoway" && b.db === spec.ownerDb && a.db === spec.target) return { owner: to, other: from };
  if (a.db !== spec.ownerDb && !(spec.kind === "twoway" && a.db === spec.target)) return { error: `${spec.label} cannot start from a row of ${groupTitle(a.db)}. Choose another row.` };
  return { error: `${spec.label} links to ${groupTitle(spec.target)}, not ${groupTitle(b.db)}` };
}
