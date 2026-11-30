import test from "node:test";
import assert from "node:assert/strict";
import { moveTargets } from "../../source/app/js/moveTargets.js";

const P = (id, parentId, extra = {}) => ({ id, parentId, type: "doc", title: id, ...extra });
const ids = (l) => l.map((p) => p.id);

test("moveTargets: excludes self, descendants, current parent, trashed, archived, template and non-container pages", () => {
  const pages = [
    P("r", null, { type: "repo" }), P("a", "r"), P("b", "a"), P("c", "b"), P("d", "r"),
    P("h", "r", { trashedAt: 1 }), P("hk", "h"), P("ar", "r", { archivedAt: 1 }), P("db", "r", { type: "database" }),
    P("t", "r", { template: true }), P("tk", "t")
  ];
  assert.deepEqual(ids(moveTargets(pages, pages.find((p) => p.id === "a"))), ["d"]);
  assert.deepEqual(ids(moveTargets(pages, pages.find((p) => p.id === "c"))).sort(), ["a", "d", "r"]);
});

test("moveTargets: repos and missing targets have none; list is capped at 40", () => {
  const pages = [P("r", null, { type: "repo" }), P("x", "r")];
  assert.deepEqual(moveTargets(pages, pages[0]), []);
  assert.deepEqual(moveTargets(pages, null), []);
  const many = [P("r", null, { type: "repo" }), P("x", "r"), ...Array.from({ length: 60 }, (_, i) => P(`p${i}`, "r"))];
  assert.equal(moveTargets(many, many[1]).length, 40);
  assert.equal(moveTargets(many, many[1], 5).length, 5);
});
