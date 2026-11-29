import test from "node:test";
import assert from "node:assert/strict";
import { cleanConfig, configProblem, splitItems, parseStructured, validateStructured, normalizeStructured, skeleton, addLine, summaryStructured, plainStructured, itemsOf } from "../../source/app/js/structured.js";

const cfg = { lines: [
  { id: "thing", header: "Thing", required: true, sep: "|", item: { type: "text" }, unique: true, maxItems: 4 },
  { id: "size", header: "Size", repeat: true, sep: ",", item: { type: "int", min: 1, max: 99 } },
  { id: "tag", header: "Tag", sep: "|", commaInItem: false, item: { type: "choice", options: ["red", "blue"] } },
  { id: "who", header: "Who", sep: ";", item: { type: "term", category: "People" } }
] };

test("cleanConfig fills defaults and drops junk; configProblem names the first problem", () => {
  const c = cleanConfig({ lines: [{ header: " A:b ", sep: "ab\\", item: { type: "nope" } }, "x", { header: "B", item: { type: "number", min: "1" } }], extra: 1 });
  assert.deepEqual(c.lines.map((l) => [l.id, l.header, l.sep, l.item.type, l.required, l.repeat, l.commaInItem]), [["l1", "A b", "|", "text", false, false, true], ["l2", "B", "|", "number", false, false, true]]);
  assert.equal(c.extra, false);
  assert.match(configProblem({ lines: [] }), /at least one/);
  assert.match(configProblem({ lines: [{ header: "" }] }), /header/);
  assert.match(configProblem({ lines: [{ header: "A" }, { header: "a" }] }), /twice/);
  assert.match(configProblem({ lines: [{ header: "A", item: { type: "choice" } }] }), /choices/);
  assert.match(configProblem({ lines: [{ header: "A", item: { type: "int", min: 5, max: 1 } }] }), /minimum/);
  assert.equal(configProblem(cfg), null);
});
test("splitItems: separators, escapes, tokens", () => {
  assert.deepEqual(splitItems("Apple. | Bee. | Cow.", "|"), ["Apple.", "Bee.", "Cow."]);
  assert.deepEqual(splitItems("a\\| b | c", "|"), ["a| b", "c"]);
  assert.deepEqual(splitItems("{{term:t1}} | x", "|"), ["{{term:t1}}", "x"]);
  assert.deepEqual(splitItems("1, 2,3", ","), ["1", "2", "3"]);
  assert.deepEqual(splitItems("", "|"), [""]);
});
test("parseStructured: headers, required, repeat, unique, limits, items", () => {
  const ok = parseStructured("Thing: Apple. | Bee. | Cow.\nSize: 3, 10\nSize: 7", cfg);
  assert.deepEqual(ok.issues, []);
  assert.deepEqual(ok.lines.map((l) => [l.header, l.items.length]), [["Thing", 3], ["Size", 2], ["Size", 1]]);
  const msgs = (t, o) => parseStructured(t, cfg, o).issues.map((i) => `${i.line}:${i.message}`);
  assert.deepEqual(msgs("Size: 3"), ["0:the line \"Thing:\" is required"]);
  assert.match(msgs("Thing: a\nThing: b")[0], /only appear once/);
  assert.match(msgs("Thing: a | A")[0], /appears twice/);
  assert.match(msgs("Thing: a | b | c | d | e")[0], /at most 4/);
  assert.match(msgs("Thing: a\nSize: 0, x, 2.5")[0], /below 1/);
  assert.match(msgs("Thing: a\nSize: x")[0], /not a number/);
  assert.match(msgs("Thing: a\nSize: 2.5")[0], /not a whole number/);
  assert.match(msgs("Thing: a\nTag: green")[0], /not one of/);
  assert.match(msgs("Thing: a\nTag: red | b, c")[0], /not one of|comma/);
  assert.match(msgs("Thing: a\nOther: x")[0], /not a header/);
  assert.match(msgs("Thing: a\nno header")[0], /header and a colon/);
  assert.match(msgs("Thing: a |  | b")[0], /empty item/);
  assert.equal(parseStructured("Thing: a\nOther: x", { ...cfg, extra: true }).issues.length, 0);
});
test("terms: token shape, existence and category", () => {
  const terms = [{ id: "t1", category: "People" }, { id: "t2", category: "Places" }];
  const t = (v, o) => validateStructured(`Thing: a\nWho: ${v}`, cfg, o);
  assert.equal(t("{{term:t1}} ; {{term:t2}}").ok, true); // shape only, no term list given
  assert.equal(t("plain").ok, false);
  assert.equal(t("{{term:t1}} ; {{term:t1}}", { terms }).ok, true);
  assert.match(t("{{term:t2}}", { terms }).error, /category "People"/);
  assert.match(t("{{term:zz}}", { terms }).error, /does not exist/);
});
test("normalize, skeleton, addLine, summary, plain text, itemsOf", () => {
  assert.equal(normalizeStructured("thing:Apple.|  Bee. \n\n SIZE:3,10", cfg), "Thing: Apple. | Bee.\nSize: 3, 10");
  assert.equal(normalizeStructured("Thing: a\nfree text", { ...cfg, extra: true }), "Thing: a\nfree text");
  assert.equal(skeleton(cfg), "Thing: ");
  assert.equal(addLine("Thing: a", "Size"), "Thing: a\nSize: ");
  assert.equal(addLine("", "Size"), "Size: ");
  assert.equal(summaryStructured("Thing: Apple. | Bee.\nSize: 3", cfg), "Thing: Apple. | Bee.; Size: 3");
  assert.equal(summaryStructured("Thing: x\nWho: {{term:t1}}", cfg, 99, (id) => (id === "t1" ? "Ann" : null)), "Thing: x; Who: Ann");
  assert.equal(plainStructured("a {{term:t1}} b"), "a term b");
  assert.deepEqual(itemsOf("Size: 1, 2\nsize: 3", cfg, "Size"), ["1", "2", "3"]);
  assert.deepEqual(validateStructured("", cfg), { ok: true, value: "" });
  assert.deepEqual(validateStructured("thing:  a|b", cfg), { ok: true, value: "Thing: a | b" });
  assert.equal(validateStructured(5, cfg).ok, false);
});
test("parseStructured never throws on random text", () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const alphabet = ["Thing", "Size", ":", "|", ",", ";", "\n", "\\", "{{term:t1}}", "{{", " ", "1", "x"];
  for (let n = 0; n < 500; n++) {
    const s = Array.from({ length: 1 + Math.floor(rnd() * 25) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join("");
    const r = parseStructured(s, cfg, { terms: [] });
    assert.ok(Array.isArray(r.lines) && Array.isArray(r.issues));
    normalizeStructured(s, cfg);
    summaryStructured(s, cfg);
  }
});
