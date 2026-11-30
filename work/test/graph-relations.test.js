// Graph model: database relation edges, "contains" edges, the Relations toggle, the row cap and local-graph BFS through
// relations (graph/model.js), plus graphNodes() carrying relation values (graph/workspaceLinks.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph, normalizeFilter, EDGE_LINK, EDGE_RELATION, EDGE_CONTAINS } from "../../source/app/js/graph/model.js";
import { graphNodes } from "../../source/app/js/graph/workspaceLinks.js";

const P = (id, extra = {}) => ({ id, title: id.toUpperCase(), kind: "page", repo: "r1", ...extra });
const DB = (id) => P(id, { kind: "database" });
const R = (id, db, rels, extra = {}) => P(id, { kind: "row", db, ...(rels ? { rels } : {}), ...extra });
const edges = (g, cls) => {
  const out = [];
  for (let e = 0; e < g.edgeCount; e++) if (g.edgeClass[e] === cls) out.push(`${g.nodes[g.source[e]].id}${g.twoWay[e] ? "<->" : "->"}${g.nodes[g.target[e]].id}`);
  return out.sort();
};
const ids = (g) => g.nodes.map((p) => p.id).sort();

// two databases: People (p1, p2) and Teams (t1, t2); relation stored on people rows
const world = (rels) => [DB("people"), DB("teams"), R("p1", "people", rels.p1), R("p2", "people", rels.p2), R("t1", "teams", rels.t1), R("t2", "teams", rels.t2)];

test("one-way relation: one edge from the row holding the value (arrow), classed as relation", () => {
  const g = buildGraph({ pages: world({ p1: [{ two: false, to: ["t1", "t2"] }] }) }, { includeDbs: ["people", "teams"] });
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1->t1", "p1->t2"]);
  assert.deepEqual(edges(g, EDGE_LINK), []);
});

test("two-way relation: one edge without an arrow; mutual one-way relations collapse the same way", () => {
  let g = buildGraph({ pages: world({ p1: [{ two: true, to: ["t1"] }] }) }, { includeDbs: ["people", "teams"] });
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1<->t1"]);
  g = buildGraph({ pages: world({ p1: [{ two: false, to: ["t1"] }], t1: [{ two: false, to: ["p1", "p1"] }] }) }, { includeDbs: ["people", "teams"] });
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1<->t1"]);
});

test("dangling ids, self relations and non-row ids draw nothing", () => {
  const g = buildGraph({ pages: world({ p1: [{ two: false, to: ["gone", "p1", "people", 7, null] }] }) }, { includeDbs: ["people"] });
  assert.deepEqual(edges(g, EDGE_RELATION), []);
});

test("rows filtered out draw no relation edge", () => {
  const pages = world({ p1: [{ two: false, to: ["t1"] }] });
  // only people rows are included, and the filter excludes rows of repo r2 (t1)
  pages.find((p) => p.id === "t1").repo = "r2";
  const g = buildGraph({ pages }, { includeDbs: ["people"], repo: "r1" });
  assert.deepEqual(edges(g, EDGE_RELATION), []);
  assert.ok(!ids(g).includes("t1"));
  // a kinds filter without rows: no rows, no edges
  assert.equal(buildGraph({ pages: world({ p1: [{ two: false, to: ["t1"] }] }) }, { includeDbs: ["people", "teams"], kinds: ["page", "database"] }).edgeCount, 0);
});

test("a row related to an included row comes in (one step) so the edge is not dangling", () => {
  const pages = world({ p1: [{ two: false, to: ["t1"] }], t1: [{ two: false, to: ["t2"] }] });
  const g = buildGraph({ pages }, { includeDbs: ["people"] });
  assert.deepEqual(ids(g).filter((i) => i.startsWith("t")), ["t1", "teams"]); // t1 pulled in, not t2 (second step)
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1->t1"]);
  // incoming one-way relations pull the row that holds them in as well
  const g2 = buildGraph({ pages: world({ t1: [{ two: false, to: ["p2"] }] }) }, { includeDbs: ["people"] });
  assert.deepEqual(edges(g2, EDGE_RELATION), ["t1->p2"]);
});

test("Relations off: no relation edges and no rows pulled in by relations; links are untouched", () => {
  const pages = [...world({ p1: [{ two: false, to: ["t1"] }] }), P("a")];
  const links = [{ from: "a", to: "p1" }];
  const on = buildGraph({ pages, links }, { includeDbs: ["people"] });
  const off = buildGraph({ pages, links }, { includeDbs: ["people"], relations: false });
  assert.equal(normalizeFilter({}).relations, true);
  assert.deepEqual(edges(on, EDGE_LINK), edges(off, EDGE_LINK));
  assert.deepEqual(edges(on, EDGE_LINK), ["a->p1"]);
  assert.deepEqual(edges(off, EDGE_RELATION), []);
  assert.ok(ids(on).includes("t1") && !ids(off).includes("t1"));
  assert.equal(off.rowInfo.relations, 0);
});

test("a database contains its rows (faint edge, no arrow); a link and a relation between the same rows stay separate edges", () => {
  const pages = world({ p1: [{ two: false, to: ["p2"] }] });
  const g = buildGraph({ pages, links: [{ from: "p1", to: "p2" }] }, { includeDbs: ["people"] });
  assert.deepEqual(edges(g, EDGE_CONTAINS), ["people<->p1", "people<->p2"]);
  assert.deepEqual(edges(g, EDGE_LINK), ["p1->p2"]);
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1->p2"]);
  assert.equal(g.rowInfo.relations, 1);
  // contains edges don't count toward linkDegree (node size, the "links" rule); degree still counts every edge
  const at = (id) => g.index.get(id);
  assert.equal(g.linkDegree[at("people")], 0);
  assert.equal(g.degree[at("people")], 2);
  assert.equal(g.linkDegree[at("p1")], 2); // the link and the relation to p2
});

test("row cap: at most rowCap rows, the note counts what was left out, 0 lifts the cap", () => {
  const pages = [DB("big")];
  for (let i = 0; i < 50; i++) pages.push(R("r" + i, "big", i ? [{ two: false, to: ["r" + (i - 1)] }] : null));
  let g = buildGraph({ pages }, { includeDbs: ["big"], rowCap: 10 });
  assert.equal(g.rowInfo.shown, 10);
  assert.equal(g.rowInfo.capped, 40);
  assert.equal(g.nodes.filter((p) => p.kind === "row").length, 10);
  assert.equal(edges(g, EDGE_RELATION).length, 9); // the chain among the 10 kept rows; nothing dangles
  g = buildGraph({ pages }, { includeDbs: ["big"], rowCap: 0 });
  assert.equal(g.rowInfo.shown, 50);
  assert.equal(g.rowInfo.capped, 0);
  assert.equal(buildGraph({ pages }, { includeDbs: ["big"] }).rowInfo.cap, 1500);
  // rows pulled in by a relation respect the cap too
  const g3 = buildGraph({ pages: world({ p1: [{ two: false, to: ["t1", "t2"] }] }) }, { includeDbs: ["people"], rowCap: 3 });
  assert.equal(g3.rowInfo.shown, 3);
  assert.equal(g3.rowInfo.capped, 1);
});

test("local graph of a database: the database, its rows and their relations, to the panel's depth", () => {
  const pages = [...world({ p1: [{ two: false, to: ["t1"] }], t1: [{ two: false, to: ["t2"] }] }), P("far")];
  let g = buildGraph({ pages }, { focus: "people", depth: 1 });
  assert.deepEqual(ids(g), ["p1", "p2", "people", "t1", "teams"]); // rows are the centre: one step reaches t1 and teams
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1->t1"]);
  assert.equal(g.nodes[g.focus].id, "people");
  g = buildGraph({ pages }, { focus: "people", depth: 2 });
  assert.ok(ids(g).includes("t2"));
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1->t1", "t1->t2"]);
  assert.ok(!ids(g).includes("far"));
  // with relations off, only the database and its own rows
  g = buildGraph({ pages }, { focus: "people", depth: 3, relations: false });
  assert.deepEqual(ids(g), ["p1", "p2", "people"]);
});

test("local graph of a row: the row, its database, related rows and linked pages; siblings stay out", () => {
  const pages = [...world({ p1: [{ two: false, to: ["t1"] }] }), P("a"), P("b")];
  const links = [{ from: "p1", to: "a" }, { from: "b", to: "p1" }, { from: "b", to: "p2" }];
  let g = buildGraph({ pages, links }, { focus: "p1", depth: 1 });
  assert.deepEqual(ids(g), ["a", "b", "p1", "people", "t1", "teams"]); // t1's database comes along with it
  assert.deepEqual(edges(g, EDGE_RELATION), ["p1->t1"]);
  assert.deepEqual(edges(g, EDGE_CONTAINS), ["people<->p1", "teams<->t1"]);
  g = buildGraph({ pages, links }, { focus: "p1", depth: 2 });
  assert.ok(ids(g).includes("teams") && ids(g).includes("p2")); // via t1 → teams, and via the page b → p2
  assert.ok(!g.nodes.some((p) => p.id === "t2"));
});

test("a row with no links and no relations is still shown as the focus", () => {
  const g = buildGraph({ pages: world({}) }, { focus: "p2", depth: 1 });
  assert.deepEqual(ids(g), ["p2", "people"]);
});

test("graphNodes carries relation values; a back column on the target makes the relation two-way", () => {
  const pages = [
    { id: "A", type: "database", title: "A", columns: [{ id: "n", name: "Name" }, { id: "rel", name: "Rel", type: "relation", config: { target: "B" } }, { id: "one", name: "One", type: "relation", config: { target: "B" } }] },
    { id: "B", type: "database", title: "B", columns: [{ id: "n", name: "Name" }, { id: "back", name: "Back", type: "backlink", config: { target: "A", relation: "rel" } }] }
  ];
  const rows = [{ id: "a1", dbId: "A", values: { n: "x", rel: ["b1", 5], one: ["b1"] } }, { id: "b1", dbId: "B", values: { n: "y" } }, { id: "a2", dbId: "A", values: { n: "z", rel: [] } }];
  const nodes = graphNodes(pages, rows);
  assert.deepEqual(nodes.find((n) => n.id === "a1").rels, [{ two: true, to: ["b1"] }, { two: false, to: ["b1"] }]);
  assert.equal(nodes.find((n) => n.id === "a2").rels, undefined);
  assert.equal(nodes.find((n) => n.id === "b1").rels, undefined);
  const g = buildGraph({ pages: nodes }, { includeDbs: ["A"] });
  assert.deepEqual(edges(g, EDGE_RELATION), ["a1<->b1"]); // the one-way column adds no second edge (same pair, already two-way)
});

test("relation edges build in linear time for thousands of rows", () => {
  const N = 20000, pages = [DB("d")];
  for (let i = 0; i < N; i++) pages.push(R("r" + i, "d", [{ two: false, to: ["r" + ((i + 1) % N), "r" + ((i * 7) % N)] }]));
  const t = performance.now();
  const g = buildGraph({ pages }, { includeDbs: ["d"], rowCap: 0 });
  const ms = performance.now() - t;
  assert.equal(g.rowInfo.shown, N);
  assert.ok(g.rowInfo.relations > N);
  assert.ok(ms < 3000, `buildGraph took ${ms.toFixed(0)} ms`);
});
