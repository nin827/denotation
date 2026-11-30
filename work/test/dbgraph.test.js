import test from "node:test";
import assert from "node:assert/strict";
import {
  edgeColumnsOf, normalizeEdges, edgeBlocked, cleanGraphSettings, buildDbGraph, groupParts, groupOffsets,
  trimGroupCache, withLink, withoutLink, linkPlan, optionHue
} from "../../source/app/js/graph/dbModel.js";

const rel = (id, target, config = {}) => ({ id, name: id, type: "relation", config: { target, ...config } });
const A = { id: "dbA", title: "Tasks", columns: [{ id: "t", name: "t", type: "text", config: {} }, { id: "s", name: "s", type: "select", config: { options: ["x", "y"] } }, { id: "n", name: "n", type: "number", config: {} }, rel("r1", "dbA"), rel("r2", "dbB"), rel("r3", "dbA"), rel("r4", "dbA"), { id: "b3", name: "b3", type: "backlink", config: { target: "dbA", relation: "r3" } }] };
const colsOf = (id) => (id === "dbA" ? A.columns : null);
const row = (id, db, values) => ({ id, dbId: db, values });

test("edge columns and the edge rule", () => {
  const specs = edgeColumnsOf(A, colsOf);
  assert.deepEqual(specs.map((s) => s.kind), ["oneway", "oneway", "twoway", "oneway", "twoway"]);
  assert.equal(specs[4].via.colId, "r3");
  assert.equal(edgeColumnsOf(A)[2].kind, "oneway"); // unknown target columns: one-way
  assert.deepEqual(normalizeEdges(specs, ["r1", "r2", "r4"]), ["r1", "r2"]);
  assert.deepEqual(normalizeEdges(specs, ["r3", "r1"]), ["r3"]);
  assert.deepEqual(normalizeEdges(specs, ["r1", "r3"]), ["r1"]);
  assert.deepEqual(normalizeEdges(specs, ["nope", "r1", "r1"]), ["r1"]);
  assert.ok(edgeBlocked(specs, ["r1", "r2"], "r4"));
  assert.ok(edgeBlocked(specs, ["r1"], "r3"));
  assert.equal(edgeBlocked(specs, [], "r3"), null);
  const c = cleanGraphSettings(A, { edges: ["r1", "r2", "r4"], colorBy: "n", sizeBy: "n", sources: [{ db: "dbA" }, { db: "dbB", edges: [] }, { db: "dbB" }] });
  assert.deepEqual(c.edges, ["r1", "r2"]);
  assert.equal(c.colorBy, null);
  assert.equal(c.sizeBy, "n");
  assert.equal(c.sources.length, 1);
});

test("graph: edges, ring nodes, sources", () => {
  const specs = edgeColumnsOf(A, colsOf);
  const rows = [row("a", "dbA", { r1: ["b"], r2: ["x1"], s: "y", n: 1 }), row("b", "dbA", { r1: ["a", "zz"], n: 5 }), row("c", "dbA", { r2: ["x1", "x2"] })];
  const ext = new Map([["dbB", { db: { id: "dbB", title: "People" }, byId: new Map([["x1", row("x1", "dbB", {})], ["x2", row("x2", "dbB", {})]]), title: (r) => r.id }]]);
  const g = buildDbGraph({ main: { db: A, rows, title: (r) => r.id }, edges: [specs[0], specs[1]], external: ext, colorBy: A.columns[1], sizeBy: A.columns[2] });
  assert.equal(g.nodes.length, 5);
  assert.equal(g.nodes.filter((n) => n.ring).length, 2);
  assert.equal(g.edgeCount, 5); // a>b, a>x1, b>a, c>x1, c>x2 (zz dangles)
  assert.equal(g.rings[0].count, 2);
  assert.equal(g.nodes[0].graph.color, optionHue(A.columns[1], "y"));
  assert.ok(g.nodes[1].graph.size > g.nodes[0].graph.size);
  assert.deepEqual([...g.edgeKind].sort(), [0, 0, 1, 1, 1]);
  const parts = groupParts(g, 0);
  assert.equal(parts.nodes.length, 5);
  // sources: own group, its rows are nodes even without edges; edges into main rows are cross-group
  const B = { id: "dbB", title: "People", columns: [{ id: "p", name: "p", type: "text", config: {} }, rel("toA", "dbA")] };
  const srows = [row("x1", "dbB", { toA: ["a"] }), row("x2", "dbB", {})];
  const g2 = buildDbGraph({ main: { db: A, rows, title: (r) => r.id }, edges: [specs[0]], sources: [{ db: B, rows: srows, edges: edgeColumnsOf(B), title: (r) => r.id }] });
  assert.equal(g2.groups.length, 2);
  assert.equal(g2.nodes.length, 5);
  assert.equal(g2.edgeCount, 3);
  assert.equal(groupParts(g2, 1).nodes.length, 2);
  assert.equal(groupParts(g2, 1).source.length, 0);
  // the edge for a relation to a wrong database is ignored
  const bad = buildDbGraph({ main: { db: A, rows: [row("a", "dbA", { r1: ["x1"] })], title: (r) => r.id }, edges: [specs[0]], sources: [{ db: B, rows: srows, edges: [], title: (r) => r.id }] });
  assert.equal(bad.edgeCount, 0);
});

test("offsets, cache trim, link helpers", () => {
  assert.deepEqual(groupOffsets([new Float32Array([5, 5, 9, 9])]), [[0, 0]]);
  const o = groupOffsets([new Float32Array([0, 0, 10, 10]), new Float32Array([0, 0, 10, 20])], 20);
  assert.deepEqual(o[0], [0, -5]);
  assert.equal(o[1][0], 30);
  const t = trimGroupCache({ a: { t: 1, s: "q", p: { x: [1.234, 2], bad: [NaN, 1] } }, b: { t: 2, p: { y: [0, 0] } } }, { maxKeys: 1 });
  assert.deepEqual(Object.keys(t), ["b"]);
  // whole keys only: an entry that does not fit is dropped, never cut
  const big = trimGroupCache({ a: { t: 3, p: { x: [0, 0], y: [1, 1], z: [2, 2] } }, b: { t: 2, p: { u: [0, 0], v: [1, 1] } } }, { maxEntries: 4 });
  assert.equal(Object.keys(big.a.p).length, 3);
  assert.equal(big.b, undefined);
  assert.deepEqual(withLink(["a"], "b").value, ["a", "b"]);
  assert.equal(withLink(["a"], "a").changed, false);
  assert.deepEqual(withLink(["a"], "b", 1).value, ["b"]);
  assert.deepEqual(withoutLink(["a", "b"], "a").value, ["b"]);
  const specs = edgeColumnsOf(A, colsOf);
  const g = { nodes: [{ db: "dbA" }, { db: "dbB" }, { db: "dbA" }] };
  assert.deepEqual(linkPlan(g, 0, 2, specs[0]), { owner: 0, other: 2 });
  assert.ok(linkPlan(g, 0, 1, specs[0]).error);
  assert.ok(linkPlan(g, 1, 0, specs[0]).error); // one-way never writes on the target side
  assert.deepEqual(linkPlan(g, 1, 0, { ...specs[1], kind: "twoway" }), { owner: 0, other: 1 }); // two-way: owner side
});

test("backlink column: edges come from the owner's rows, links are written on the owner", () => {
  const P = { id: "dbP", title: "People", columns: [{ id: "pn", name: "pn", type: "text", config: {} }, { id: "bk", name: "bk", type: "backlink", label: "Tasks (r3)", config: { target: "dbA", relation: "r3" } }] };
  const cols = (id) => (id === "dbA" ? A.columns : id === "dbP" ? P.columns : null);
  const specs = edgeColumnsOf(P, cols);
  assert.equal(specs.length, 1);
  assert.equal(specs[0].kind, "twoway");
  const aRows = [row("a", "dbA", { r3: ["p1"] }), row("b", "dbA", { r3: ["p1", "p2"] })];
  const ext = new Map([["dbA", { db: A, byId: new Map(aRows.map((r) => [r.id, r])), title: (r) => r.id }]]);
  const g = buildDbGraph({ main: { db: P, rows: [row("p1", "dbP", {}), row("p2", "dbP", {})], title: (r) => r.id }, edges: specs, external: ext });
  assert.equal(g.edgeCount, 3);
  assert.equal(g.nodes.filter((n) => n.ring).length, 2);
  assert.ok(g.edgeMeta.every((m) => m.colId === "r3" && m.ownerDb === "dbA" && (m.from === "a" || m.from === "b")));
  // dragging a person onto a task (or back) writes the task's relation
  const nodes = { nodes: [{ db: "dbP" }, { db: "dbA" }] };
  assert.deepEqual(linkPlan(nodes, 0, 1, specs[0]), { owner: 1, other: 0 });
  assert.deepEqual(linkPlan(nodes, 1, 0, specs[0]), { owner: 1, other: 0 });
});

test("a backlink owned by the viewed database reads the main rows", () => {
  const specs = edgeColumnsOf(A, colsOf);
  const b3 = specs.find((x) => x.colId === "b3");
  const rows = [row("a", "dbA", { r3: ["b"] }), row("b", "dbA", {}), row("c", "dbA", { r3: ["b"] })];
  const g = buildDbGraph({ main: { db: A, rows: rows.slice(0, 2), allRows: rows, title: (r) => r.id }, edges: [b3] });
  assert.equal(g.edgeCount, 1); // b <- a (c is filtered out of the view, its link draws nothing)
  assert.deepEqual([g.edgeMeta[0].from, g.edgeMeta[0].to, g.edgeMeta[0].colId], ["a", "b", "r3"]);
  const g2 = buildDbGraph({ main: { db: A, rows, title: (r) => r.id }, edges: [b3] });
  assert.equal(g2.edgeCount, 2);
});
