import test from "node:test";
import assert from "node:assert/strict";
import { itemFromText, itemOk, numberFromText, choiceConfigProblem, allowsText, allowsNumber } from "../../source/app/js/choice.js";
import { choiceBlock, validateColumn, defaultValue } from "../../source/app/js/schema.js";

test("numberFromText reads finite numbers only", () => {
  assert.equal(numberFromText(" 12 "), 12);
  assert.equal(numberFromText("-1.5e2"), -150);
  assert.equal(numberFromText("1e999"), null);
  assert.equal(numberFromText("abc"), null);
  assert.equal(numberFromText(""), null);
});
test("custom modes decide what text is accepted", () => {
  const o = ["a", "b"];
  assert.equal(itemFromText({ options: o, custom: "none" }, "zzz"), null);
  assert.equal(itemFromText({ options: o, custom: "none" }, "a"), "a");
  assert.equal(itemFromText({ options: o, custom: "number" }, "7"), 7);
  assert.equal(itemFromText({ options: o, custom: "number" }, "seven"), null);
  assert.equal(itemFromText({ options: o, custom: "text" }, "7"), "7");
  assert.equal(itemFromText({ options: o }, "7"), 7);
  assert.equal(itemFromText({ options: o }, "x".repeat(81)), null);
  assert.ok(allowsText({}) && allowsNumber({}) && !allowsText({ custom: "number" }) && !allowsNumber({ custom: "text" }));
});
test("itemOk and config problems", () => {
  assert.ok(itemOk({ options: ["a"], custom: "none" }, "a"));
  assert.ok(!itemOk({ options: ["a"], custom: "none" }, "b"));
  assert.ok(!itemOk({}, Infinity));
  assert.ok(!itemOk({}, "  "));
  assert.ok(itemOk({ refs: true }, "@abcdefgh-1"));
  assert.match(choiceConfigProblem({ custom: "zzz" }), /Custom/);
  assert.match(choiceConfigProblem({ refs: "yes" }), /References/);
  assert.equal(choiceConfigProblem({ custom: "any", refs: true, refShow: "Owner" }), null);
});
test("choiceBlock: maximum and pair rules (listed options only)", () => {
  const cfg = { options: ["a", "b", "c"], max: 2, pairs: [["a", "b"]], pairMode: "restrict" };
  assert.match(choiceBlock(cfg, ["a"], "b"), /Not together/);
  assert.equal(choiceBlock(cfg, ["a"], "c"), null);
  assert.match(choiceBlock(cfg, ["a", "c"], "b") ?? "", /At most 2/);
  assert.equal(choiceBlock(cfg, ["a"], "custom"), null);
  const allow = { options: ["a", "b", "c"], pairs: [["a", "b"]], pairMode: "allow" };
  assert.equal(choiceBlock(allow, ["a"], "b"), null);
  assert.match(choiceBlock(allow, ["a"], "c"), /Only allowed/);
});
test("validateColumn checks Choice settings", () => {
  const col = (config) => ({ name: "c", type: "multiSelect", config });
  assert.match(validateColumn(col({ options: ["a"], max: -1 })), /Maximum/);
  assert.match(validateColumn(col({ options: ["a"], pairMode: "x" })), /Pair rule/);
  assert.match(validateColumn(col({ options: ["a", "b"], pairs: [["a", "c"]] })), /pair/i);
  assert.equal(validateColumn(col({ options: ["a", "b"], pairs: [["a", "b"]], pairMode: "restrict", max: 2 })), null);
  assert.deepEqual(defaultValue(col({})), []);
});
