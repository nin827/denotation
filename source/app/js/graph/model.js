// Graph model (pure, no DOM): a link index kept up to date on page save, and buildGraph() turning pages + links into
// the arrays the layout and renderer use. Imported by Node tests, so keep it free of browser globals.
//
// Page record (what the caller passes in `pages`):
//   { id, title, kind: "page" | "database" | "row" | "repo", repo?: id, db?: id (rows: their database),
//     tags?: string[], props?: { [name]: value }, icon?: string, graph?: { icon?, color?, size? } }
// Link: { from, to, hidden }   hidden = the link was written x[[…]] (no edge in the graph).
//
// Edge rules (per unordered pair a/b):
//   a→b normal and b→a normal  → one two-way edge (no arrow)
//   only one side normal        → one one-way edge from the normal side (an arrow); a hidden link back changes nothing
//   no normal link              → no edge (hidden links never draw)
// Several links a→b collapse to one; any normal one makes the pair normal.

import { matches } from "./style.js";

/**
 * Link index: from → (to → hidden). `update(from, links)` replaces one page's outgoing links, so saving a page
 * costs O(its links) and opening the graph never re-scans page content.
 * @param {Array<{from:string,to:string,hidden?:boolean}>} [links]
 */
export function createLinkIndex(links = []) {
  const out = new Map(); // from -> Map(to -> hidden)
  const inc = new Map(); // to -> Set(from)
  let version = 0;
  const unlinkAll = (from) => {
    const m = out.get(from);
    if (!m) return;
    for (const to of m.keys()) {
      const s = inc.get(to);
      if (s) { s.delete(from); if (!s.size) inc.delete(to); }
    }
    out.delete(from);
  };
  const collapse = (list) => {
    const m = new Map();
    for (const l of list || []) {
      const to = typeof l === "string" ? l : l?.to;
      if (to == null || to === "") continue;
      const hidden = typeof l === "object" && !!l.hidden;
      m.set(to, m.has(to) ? m.get(to) && hidden : hidden); // normal wins
    }
    return m;
  };
  const sameMap = (a, b) => {
    if (!a) return b.size === 0;
    if (a.size !== b.size) return false;
    for (const [k, v] of b) if (a.get(k) !== v) return false;
    return true;
  };
  const index = {
    /** Replaces the outgoing links of `from`; returns true when anything changed. */
    update(from, links) {
      const m = collapse(links);
      if (sameMap(out.get(from), m)) return false;
      unlinkAll(from);
      if (m.size) {
        out.set(from, m);
        for (const to of m.keys()) {
          let s = inc.get(to);
          if (!s) inc.set(to, (s = new Set()));
          s.add(from);
        }
      }
      version++;
      return true;
    },
    /** Drops a page's outgoing links (incoming links from other pages stay; they point at nothing until it's back). */
    remove(from) {
      if (!out.has(from)) return false;
      unlinkAll(from);
      version++;
      return true;
    },
    /** @returns {Map<string, boolean>} to → hidden */
    outgoing: (from) => out.get(from) || new Map(),
    /** @returns {string[]} pages linking to `to` */
    incoming: (to) => [...(inc.get(to) || [])],
    /** Iterates every { from, to, hidden }. */
    *links() { for (const [from, m] of out) for (const [to, hidden] of m) yield { from, to, hidden }; },
    get size() { let n = 0; for (const m of out.values()) n += m.size; return n; },
    get version() { return version; }
  };
  const byFrom = new Map();
  for (const l of links) {
    if (!byFrom.has(l.from)) byFrom.set(l.from, []);
    byFrom.get(l.from).push(l);
  }
  for (const [from, list] of byFrom) index.update(from, list);
  version = 0;
  return index;
}

/** Edge classes (g.edgeClass): a written @ / [[ link, a database relation value, a database containing its row. */
export const EDGE_LINK = 0, EDGE_RELATION = 1, EDGE_CONTAINS = 2;
/** Default cap on database rows drawn at once (the controls can raise it). */
export const ROW_CAP = 1500;

/**
 * Normalises a filter. Defaults: whole workspace, no database rows, orphans shown, no search, no focus, relation edges on.
 * @typedef {object} GraphFilter
 * @property {string|string[]|null} [repo]   only pages in this repository (or any of these)
 * @property {string[]} [includeDbs]          also show every row of these databases
 * @property {boolean} [orphans]              show nodes with no edges (default true)
 * @property {string} [search]                keep only nodes whose title contains this (case-insensitive)
 * @property {string[]} [kinds]               only these kinds (default: all but "repo")
 * @property {object|object[]} [where]        style-rule condition(s) every node must match (tags/properties)
 * @property {string|null} [focus]            local graph: centre node …
 * @property {number} [depth]                 … and how many steps out (1–3; default 1)
 * @property {boolean} [relations]            draw database relation edges and pull in rows they point at (default true)
 * @property {number} [rowCap]                most database rows drawn (default 1500; 0 = no cap)
 */
export function normalizeFilter(f = {}) {
  const repo = f.repo == null || f.repo === "" ? null : Array.isArray(f.repo) ? (f.repo.length ? f.repo.map(String) : null) : [String(f.repo)];
  const depth = Math.max(0, Math.min(10, Math.floor(Number(f.depth ?? 1)) || 0));
  const cap = f.rowCap == null ? ROW_CAP : Number(f.rowCap);
  return {
    repo,
    includeDbs: Array.isArray(f.includeDbs) ? f.includeDbs.map(String) : [],
    orphans: f.orphans !== false,
    search: String(f.search ?? "").trim().toLowerCase(),
    kinds: Array.isArray(f.kinds) && f.kinds.length ? f.kinds.map(String) : null,
    where: f.where ? (Array.isArray(f.where) ? f.where : [f.where]) : [],
    focus: f.focus == null || f.focus === "" ? null : String(f.focus),
    depth,
    relations: f.relations !== false,
    rowCap: cap > 0 && isFinite(cap) ? Math.floor(cap) : cap === 0 || cap === Infinity ? Infinity : ROW_CAP
  };
}

/**
 * Builds the visible graph. Row records may carry `rels: [{ two: boolean, to: string[] }]` (one entry per relation
 * column with values: the related row ids; `two` = the target database mirrors it with a back column).
 *
 * Edge classes: links (as described at the top of this file), relations (row → related row; two-way relations and
 * mutual one-way ones collapse to one edge without an arrow) and "contains" (database → each of its rows, no arrow).
 * Rows come in through: the databases in `includeDbs`, a normal link to or from a page, the focus (a row, or every row
 * of a focus database), and, with `relations`, any row related to a row already in (one step; `depth` steps in a local
 * graph). At most `rowCap` rows are drawn; `g.rowInfo` says how many were left out.
 * @param {{ pages: object[], links?: Array<{from,to,hidden}>, linkIndex?: ReturnType<typeof createLinkIndex> }} data
 * @param {GraphFilter} [filter]
 * @returns {{
 *   nodes: object[],              // visible page records, index = node number
 *   index: Map<string, number>,   // id -> node number
 *   source: Uint32Array, target: Uint32Array, // edge endpoints (node numbers); for a one-way edge source → target
 *   twoWay: Uint8Array,           // 1 = mutual link (no arrow)
 *   edgeClass: Uint8Array,        // EDGE_LINK | EDGE_RELATION | EDGE_CONTAINS per edge
 *   edgeCount: number,
 *   degree: Uint32Array,          // visible edges per node
 *   adjOffset: Uint32Array, adj: Uint32Array // CSR neighbour lists: neighbours of i = adj[adjOffset[i] .. adjOffset[i+1])
 *   focus: number,                // node number of the focus node, or -1
 *   rowInfo: { shown: number, capped: number, cap: number, relations: number } // rows drawn, rows left out by the cap, the cap, relation edges
 * }}
 */
export function buildGraph(data, filter) {
  const f = normalizeFilter(filter);
  const pages = data?.pages || [];
  const byId = new Map();
  for (const p of pages) if (p && p.id != null) byId.set(String(p.id), p);
  const focusPage = f.focus != null ? byId.get(f.focus) : null;

  // 1. candidate set: kind, repository and condition filters (rows handled below)
  const kindOk = (p) => (f.kinds ? f.kinds.includes(p.kind || "page") : (p.kind || "page") !== "repo");
  const repoOk = (p) => !f.repo || f.repo.includes(String(p.repo ?? ""));
  const whereOk = (p) => !f.where.length || f.where.every((w) => matches(p, w, { degree: 0 }));
  const cand = new Set(); // non-row pages, then the rows that made it in
  const rowCand = new Set(); // rows that pass the filters but still need a way in
  const incRows = []; // rows of the included databases, in page order
  for (const [id, p] of byId) {
    if (!kindOk(p) || !repoOk(p) || !whereOk(p)) continue;
    if (p.kind === "row") {
      rowCand.add(id);
      if (f.focus == null && f.includeDbs.includes(String(p.db ?? ""))) incRows.push(id);
    } else cand.add(id);
  }
  // rows are admitted one at a time, up to the cap: the focus first, then included rows, then rows pulled in by a link or relation
  let rowsIn = 0;
  const refused = new Set();
  const admit = (id) => {
    if (!rowCand.has(id)) return false;
    if (rowsIn >= f.rowCap) { refused.add(id); return false; }
    rowCand.delete(id); cand.add(id); rowsIn++;
    return true;
  };
  const seeds = []; // rows at distance 0 of a database focus
  if (focusPage?.kind === "row") admit(f.focus);
  else if (focusPage?.kind === "database" && cand.has(f.focus)) {
    for (const id of [...rowCand]) if (String(byId.get(id).db ?? "") === f.focus && admit(id)) seeds.push(id);
  }
  for (const id of incRows) admit(id);

  // 2. collapse links into pair states: key -> bits (1 = lo→hi normal, 2 = hi→lo normal)
  const pairs = new Map();
  const visit = (from, to, hidden) => {
    if (hidden || from === to) return;
    from = String(from); to = String(to);
    if (!byId.has(from) || !byId.has(to)) return;
    const lo = from < to ? from : to, hi = from < to ? to : from;
    const key = lo + "\u0000" + hi;
    pairs.set(key, (pairs.get(key) || 0) | (from === lo ? 1 : 2));
  };
  if (data?.linkIndex) for (const l of data.linkIndex.links()) visit(l.from, l.to, l.hidden);
  else for (const l of data?.links || []) visit(l.from, l.to, !!l.hidden);

  // 3. rows linked to/from a candidate page by a normal link join the graph
  if (rowCand.size) {
    for (const key of pairs.keys()) {
      const k = key.indexOf("\u0000");
      const a = key.slice(0, k), b = key.slice(k + 1);
      if (rowCand.has(a) && cand.has(b) && byId.get(b).kind !== "row") admit(a);
      else if (rowCand.has(b) && cand.has(a) && byId.get(a).kind !== "row") admit(b);
    }
  }

  // 4. relation pairs among rows, in O(rows + values): numeric pair keys lo * M + hi, bits 1 = lo→hi, 2 = hi→lo, 4 = two-way
  let relPairs = null, M = 0;
  const rowNum = new Map();
  if (f.relations) {
    for (const [id, p] of byId) if (p.kind === "row") rowNum.set(id, M++);
    for (const [id, p] of byId) {
      if (p.kind !== "row" || !Array.isArray(p.rels)) continue;
      const i = rowNum.get(id);
      for (const r of p.rels) {
        if (!r || !Array.isArray(r.to)) continue;
        for (const t of r.to) {
          const j = typeof t === "string" ? rowNum.get(t) : undefined;
          if (j === undefined || j === i) continue; // dangling id (deleted row), or a row related to itself
          const lo = i < j ? i : j, hi = i < j ? j : i;
          const key = lo * M + hi;
          if (!relPairs) relPairs = new Map();
          relPairs.set(key, (relPairs.get(key) || 0) | (r.two ? 7 : i === lo ? 1 : 2));
        }
      }
    }
  }
  // rows related to a row that is already in come in too (one step; `depth` steps in a local graph), within the cap
  if (relPairs && rowCand.size && cand.size) {
    const rowIds = [...rowNum.keys()];
    const radj = new Map(); // row number -> related row numbers (both directions)
    const add = (a, b) => { const l = radj.get(a); if (l) l.push(b); else radj.set(a, [b]); };
    for (const key of relPairs.keys()) { const lo = Math.floor(key / M), hi = key - lo * M; add(lo, hi); add(hi, lo); }
    const ladj = new Map(); // focus mode: ids linked (either way) to rows
    if (f.focus != null) {
      for (const key of pairs.keys()) {
        const k = key.indexOf("\u0000");
        const a = key.slice(0, k), b = key.slice(k + 1);
        if (byId.get(a)?.kind !== "row" && byId.get(b)?.kind !== "row") continue;
        if (!ladj.has(a)) ladj.set(a, []);
        if (!ladj.has(b)) ladj.set(b, []);
        ladj.get(a).push(b);
        ladj.get(b).push(a);
      }
    }
    let frontier = [];
    for (const id of cand) if (byId.get(id).kind === "row") frontier.push(id);
    for (let round = 0, rounds = f.focus != null ? Math.max(1, f.depth) : 1; round < rounds && frontier.length; round++) {
      const next = [];
      for (const id of frontier) {
        const i = rowNum.get(id);
        if (i !== undefined) for (const j of radj.get(i) || []) { const t = rowIds[j]; if (rowCand.has(t) && admit(t)) next.push(t); }
        for (const t of ladj.get(id) || []) if (rowCand.has(t) && admit(t)) next.push(t);
      }
      frontier = next;
    }
  }

  // 5. edges among candidates
  const ids = [...cand];
  const idx = new Map(ids.map((id, i) => [id, i]));
  const es = [], et = [], e2 = [], ec = [];
  for (const [key, bits] of pairs) {
    const k = key.indexOf("\u0000");
    const a = idx.get(key.slice(0, k)), b = idx.get(key.slice(k + 1));
    if (a === undefined || b === undefined) continue;
    if (bits === 3) { es.push(a); et.push(b); e2.push(1); }
    else if (bits === 1) { es.push(a); et.push(b); e2.push(0); }
    else { es.push(b); et.push(a); e2.push(0); }
    ec.push(EDGE_LINK);
  }
  if (relPairs) {
    const rowIds = [...rowNum.keys()];
    const at = new Int32Array(M).fill(-1);
    for (let i = 0; i < M; i++) { const n = idx.get(rowIds[i]); if (n !== undefined) at[i] = n; }
    for (const [key, bits] of relPairs) {
      const lo = Math.floor(key / M), hi = key - lo * M;
      const a = at[lo], b = at[hi];
      if (a < 0 || b < 0) continue;
      if (bits === 3 || bits & 4) { es.push(a); et.push(b); e2.push(1); }
      else if (bits === 1) { es.push(a); et.push(b); e2.push(0); }
      else { es.push(b); et.push(a); e2.push(0); }
      ec.push(EDGE_RELATION);
    }
  }
  const containsFrom = es.length;
  for (let i = 0; i < ids.length; i++) { // a database contains its rows (faint edge, no arrow)
    const p = byId.get(ids[i]);
    if (p.kind !== "row" || p.db == null) continue;
    const d = idx.get(String(p.db));
    if (d === undefined || byId.get(ids[d]).kind !== "database") continue;
    es.push(d); et.push(i); e2.push(1); ec.push(EDGE_CONTAINS);
  }

  // 6. local graph (BFS over undirected edges), search, orphans: each narrows the node set
  const keep = new Uint8Array(ids.length).fill(1);
  const focusIdx = f.focus != null && idx.has(f.focus) ? idx.get(f.focus) : -1;
  if (f.focus != null) {
    keep.fill(0);
    if (focusIdx >= 0) {
      // a database leads to its rows only when it is the focus; a row always leads to its database
      const fwd = new Uint8Array(es.length).fill(1);
      for (let e = containsFrom; e < es.length; e++) fwd[e] = es[e] === focusIdx ? 1 : 0;
      const { off, adj } = csr(ids.length, es, et, fwd);
      const dist = new Int32Array(ids.length).fill(-1);
      const queue = [focusIdx];
      dist[focusIdx] = 0;
      for (const id of seeds) { const i = idx.get(id); if (i !== undefined && dist[i] < 0) { dist[i] = 0; queue.push(i); } }
      for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi];
        keep[u] = 1;
        if (dist[u] >= f.depth) continue;
        for (let j = off[u]; j < off[u + 1]; j++) {
          const v = adj[j];
          if (dist[v] < 0) { dist[v] = dist[u] + 1; queue.push(v); }
        }
      }
      // a database comes along with the rows that reached it (it is their container, not another step)
      for (let e = containsFrom; e < es.length; e++) if (keep[et[e]]) keep[es[e]] = 1;
    }
  }
  if (f.search) {
    for (let i = 0; i < ids.length; i++) {
      if (keep[i] && i !== focusIdx && !String(byId.get(ids[i]).title ?? "").toLowerCase().includes(f.search)) keep[i] = 0;
    }
  }
  if (!f.orphans) {
    const deg = new Uint32Array(ids.length);
    for (let e = 0; e < es.length; e++) if (keep[es[e]] && keep[et[e]]) { deg[es[e]]++; deg[et[e]]++; }
    for (let i = 0; i < ids.length; i++) if (keep[i] && !deg[i] && i !== focusIdx) keep[i] = 0;
  }

  // 7. compact
  const remap = new Int32Array(ids.length).fill(-1);
  const finalIds = [];
  for (let i = 0; i < ids.length; i++) if (keep[i]) { remap[i] = finalIds.length; finalIds.push(ids[i]); }
  const S = [], T = [], W = [], C = [];
  for (let e = 0; e < es.length; e++) {
    const a = remap[es[e]], b = remap[et[e]];
    if (a >= 0 && b >= 0) { S.push(a); T.push(b); W.push(e2[e]); C.push(ec[e]); }
  }
  const n = finalIds.length;
  const source = Uint32Array.from(S), target = Uint32Array.from(T), twoWay = Uint8Array.from(W), edgeClass = Uint8Array.from(C);
  const { off: adjOffset, adj } = csr(n, source, target);
  const degree = new Uint32Array(n);
  for (let i = 0; i < n; i++) degree[i] = adjOffset[i + 1] - adjOffset[i];
  // linkDegree: links and relations only (a database's "contains" edges to its rows don't count toward size or the links rule)
  const linkDegree = Uint32Array.from(degree);
  for (let e = 0; e < C.length; e++) if (C[e] === EDGE_CONTAINS) { linkDegree[S[e]]--; linkDegree[T[e]]--; }
  const nodes = finalIds.map((id) => byId.get(id));
  let shown = 0, relations = 0;
  for (const p of nodes) if (p.kind === "row") shown++;
  for (let e = 0; e < C.length; e++) if (C[e] === EDGE_RELATION) relations++;
  return {
    nodes,
    index: new Map(finalIds.map((id, i) => [id, i])),
    source, target, twoWay, edgeClass, edgeCount: S.length, degree, linkDegree, adjOffset, adj,
    focus: focusIdx >= 0 ? remap[focusIdx] : -1,
    rowInfo: { shown, capped: refused.size, cap: f.rowCap, relations }
  };
}

/** Undirected CSR adjacency from edge lists (`fwd[e]` = 0 drops the source → target direction of edge e). */
function csr(n, s, t, fwd = null) {
  const off = new Uint32Array(n + 1);
  for (let e = 0; e < s.length; e++) { if (!fwd || fwd[e]) off[s[e] + 1]++; off[t[e] + 1]++; }
  for (let i = 0; i < n; i++) off[i + 1] += off[i];
  const fill = off.slice(0, n);
  const adj = new Uint32Array(off[n]);
  for (let e = 0; e < s.length; e++) { if (!fwd || fwd[e]) adj[fill[s[e]]++] = t[e]; adj[fill[t[e]]++] = s[e]; }
  return { off, adj };
}

/** Neighbour node numbers of `i` in a built graph. */
export const neighbours = (g, i) => Array.from(g.adj.subarray(g.adjOffset[i], g.adjOffset[i + 1]));
