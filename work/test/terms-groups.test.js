import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanTerms, isGroup, canAddMember, memberTerms, groupsOf, deleteTerm, resolveTerm, filterTerms, termMatches, filterByKind,
  definitionParts, definitionText, MAX_TERM_DEF
} from "../../source/app/js/terms.js";

const T = (id, text, extra = {}) => ({ id, text, ...extra });
const ids = (l) => l.map((t) => t.id);
const sample = () => cleanTerms([
  T("all", "All", { members: ["g1", "g2"], level: 2 }),
  T("g1", "Group1", { members: ["t1a", "t1b"] }),
  T("g2", "Group2", { members: ["t2a"] }),
  T("g3", "Group3", { members: ["g2", "t1a"], level: 1 }),
  T("t1a", "Term1A"), T("t1b", "Term1B"), T("t2a", "Term2A")
]);

test("cleanTerms keeps valid members and level, drops the rest", () => {
  const out = cleanTerms([
    T("a", "A", { members: ["b", "b", "a", "nope", 7, "c"], level: 3 }),
    T("b", "B", { level: 0 }), T("c", "C", { level: 12 }), T("d", "D", { level: 2.5, members: [] }), T("e", "E", { members: "x" })
  ]);
  assert.deepEqual(out[0].members, ["b", "c"]);
  assert.equal(out[0].level, 3);
  assert.equal(out[1].level, undefined);
  assert.equal(out[2].level, undefined);
  assert.equal(out[3].level, undefined);
  assert.deepEqual(out[3].members, []); // an empty group stays a group
  assert.equal(out[4].members, undefined);
  assert.ok(isGroup(out[3]) && !isGroup(out[4]) && !isGroup(null));
});
test("cleanTerms breaks cycles deterministically and is idempotent", () => {
  const list = [T("a", "A", { members: ["b"] }), T("b", "B", { members: ["c"] }), T("c", "C", { members: ["a", "d"] }), T("d", "D")];
  const out = cleanTerms(list);
  assert.deepEqual(out.find((t) => t.id === "c").members, ["d"]); // the edge that closes the loop goes
  assert.deepEqual(out.find((t) => t.id === "a").members, ["b"]);
  assert.deepEqual(cleanTerms(out), out);
  assert.deepEqual(cleanTerms(list), out);
});
test("canAddMember refuses self, duplicates, unknown ids and cycles", () => {
  const s = sample();
  assert.equal(canAddMember(s, "g1", "g1"), false);
  assert.equal(canAddMember(s, "g1", "t1a"), false); // already in
  assert.equal(canAddMember(s, "g1", "zzz"), false);
  assert.equal(canAddMember(s, "g1", "t2a"), true);
  assert.equal(canAddMember(s, "g1", "g2"), true);
  assert.equal(canAddMember(s, "g2", "all"), false); // all contains g2
  assert.equal(canAddMember(s, "g2", "g3"), false); // g3 contains g2
});
test("memberTerms: direct and deep, deduped, cycle-safe", () => {
  const s = sample();
  assert.deepEqual(ids(memberTerms(s, "all")), ["g1", "g2"]);
  assert.deepEqual(ids(memberTerms(s, "all", { deep: true })), ["t1a", "t1b", "t2a"]);
  assert.deepEqual(ids(memberTerms(s, "g3", { deep: true })), ["t2a", "t1a"]);
  assert.deepEqual(memberTerms(s, "t1a"), []);
  assert.deepEqual(memberTerms(s, "none", { deep: true }), []);
  // an uncleaned loop must not hang
  const loop = [T("a", "A", { members: ["b", "x"] }), T("b", "B", { members: ["a", "x"] }), T("x", "X")];
  assert.deepEqual(ids(memberTerms(loop, "a", { deep: true })), ["x"]);
  assert.deepEqual(ids(memberTerms(loop, "a")), ["b", "x"]);
});
test("groupsOf", () => {
  const s = sample();
  assert.deepEqual(ids(groupsOf(s, "t1a")), ["g1", "g3"]);
  assert.deepEqual(groupsOf(s, "all"), []);
});
test("deleteTerm removes the term from every group", () => {
  const s = sample();
  const r = deleteTerm(s, "t1a");
  assert.deepEqual(r.terms.find((t) => t.id === "g1").members, ["t1b"]);
  assert.deepEqual(r.terms.find((t) => t.id === "g3").members, ["g2"]);
  const r2 = deleteTerm(s, "g2");
  assert.deepEqual(r2.terms.find((t) => t.id === "all").members, ["g1"]);
  assert.ok(isGroup(r2.terms.find((t) => t.id === "g3")));
});
test("filterByKind", () => {
  const s = sample();
  assert.deepEqual(ids(filterByKind(s, "groups")), ["all", "g1", "g2", "g3"]);
  assert.deepEqual(ids(filterByKind(s, "L2")), ["all"]);
  assert.deepEqual(ids(filterByKind(s, "L0")), ["g1", "g2", "t1a", "t1b", "t2a"]);
  assert.equal(filterByKind(s, "all").length, s.length);
});
test("definitions: term tokens become names, never expand, half tokens are cut", () => {
  const terms = cleanTerms([
    T("a", "Apple", { definition: "A fruit like {{term:b}} and {{term:gone}}." }),
    T("b", "Banana", { definition: "Related to {{term:a}}" })
  ]);
  assert.deepEqual(definitionParts("x {{term:b}} y", new Map(terms.map((t) => [t.id, t]))), ["x ", { id: "b" }, " y"]);
  assert.equal(definitionText(terms[0].definition, terms), "A fruit like Banana and (missing term).");
  const r = resolveTerm(terms, [], "a");
  assert.equal(r.definitionText, "A fruit like Banana and (missing term).");
  const ref = r.definitionParts.find((p) => p && p.id === "b");
  assert.equal(ref.text, "Banana");
  assert.equal(ref.definition, undefined); // no recursion
  assert.ok(r.definitionParts.some((p) => p && p.missing));
  assert.ok(termMatches(terms[0], "banana", new Map(terms.map((t) => [t.id, t]))));
  assert.ok(!termMatches(terms[0], "banana"));
  assert.ok(filterTerms(terms, "banana").has("a"));
  const long = cleanTerms([T("z", "Z", { definition: `${"x".repeat(MAX_TERM_DEF - 5)}{{term:abcdef}}` })]);
  assert.ok(!/\{\{/.test(long[0].definition));
  assert.deepEqual(cleanTerms(long), long);
});
