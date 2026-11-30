import test from "node:test";
import assert from "node:assert/strict";
import { resolveStyle, baseRadius } from "../../source/app/js/graph/style.js";
import { cleanGraphRules } from "../../source/app/js/graph/workspaceLinks.js";

const rules = [
  { when: { prop: "Status", op: "is", value: "done" }, color: "green" },
  { when: { prop: "Type", op: "is", value: "Person" }, size: 2 },
  { when: { field: "type", op: "is", value: "page" }, size: 3, color: "blue" }
];

test("rule size: first matching rule decides, no size falls through to the mode", () => {
  const a = resolveStyle({ kind: "page", props: { Status: "Done", Type: "Person" } }, rules, { degree: 4 });
  assert.equal(a.rule, 0);
  assert.equal(a.size, 1, "top rule has no size: not merged from lower rules");
  assert.equal(a.radius, baseRadius(4, "links"));
  const b = resolveStyle({ kind: "page", props: { Type: "Person" } }, rules, { degree: 0 });
  assert.equal(b.size, 2);
  assert.equal(b.radius, baseRadius(0, "links") * 2);
  const c = resolveStyle({ kind: "page" }, rules, { degree: 0, sizeMode: "fixed" });
  assert.equal(c.radius, baseRadius(0, "fixed") * 3);
});

test("rule size: a page's own graph size beats the rule; bad sizes are ignored", () => {
  const r = resolveStyle({ kind: "page", props: { Type: "Person" }, graph: { size: 4 } }, rules, {});
  assert.equal(r.size, 4);
  const bad = resolveStyle({ kind: "page" }, [{ when: { field: "type", op: "is", value: "page" }, size: "abc" }], {});
  assert.equal(bad.size, 1);
});

test("cleanGraphRules sanitises rule size", () => {
  const w = { field: "type", op: "is", value: "page" };
  const out = cleanGraphRules([{ when: w, size: 100 }, { when: w, size: -1, color: "red" }, { when: w, size: "x" }, { when: w, size: 0.01 }]);
  assert.equal(out[0].size, 6);
  assert.equal(out[1].size, undefined);
  assert.equal(out[1].color, "red");
  assert.equal(out.length, 3, "a rule with nothing to show is dropped");
  assert.equal(out[2].size, 0.25);
});
