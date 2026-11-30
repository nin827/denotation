import test from "node:test";
import assert from "node:assert/strict";
import { resolveStyle, baseRadius, SIZE } from "../../source/app/js/graph/style.js";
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
});

test("rule size replaces the scaling: same radius for any degree, title or mode", () => {
  const n = { kind: "page", props: { Type: "Person" }, title: "x".repeat(40) };
  const want = SIZE.fixed * 2;
  for (const sizeMode of ["links", "fixed", "letters", undefined]) {
    for (const degree of [0, 5, 100]) assert.equal(resolveStyle(n, rules, { degree, sizeMode }).radius, want);
  }
  assert.equal(resolveStyle({ ...n, title: "a" }, rules, { degree: 1, sizeMode: "letters" }).radius, want);
});

test("letters mode: grows with trimmed title length, clamped", () => {
  const r = (title) => resolveStyle({ kind: "page", title }, [], { degree: 9, sizeMode: "letters" }).radius;
  assert.equal(r(""), SIZE.min);
  assert.equal(r("   "), SIZE.min);
  assert.equal(r("  ab  "), r("ab"));
  assert.ok(r("abcd") < r("a".repeat(16)) && r("a".repeat(16)) < r("a".repeat(36)));
  assert.ok(r("a".repeat(40)) > SIZE.max - 1 && r("a".repeat(40)) <= SIZE.max);
  assert.equal(r("a".repeat(500)), SIZE.max);
  assert.equal(r(undefined), SIZE.min);
});

test("no sizeMode (old data) behaves as links", () => {
  const n = { kind: "page", title: "long title here" };
  assert.equal(resolveStyle(n, [], { degree: 7 }).radius, baseRadius(7, "links"));
  assert.equal(resolveStyle(n, [], { degree: 7, sizeMode: "fixed" }).radius, SIZE.fixed);
});

test("rule size: a page's own graph size beats the rule; bad sizes are ignored", () => {
  const r = resolveStyle({ kind: "page", props: { Type: "Person" }, graph: { size: 4 } }, rules, {});
  assert.equal(r.size, 4);
  assert.equal(r.radius, SIZE.fixed * 4, "page size beats rule size and replaces scaling");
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
