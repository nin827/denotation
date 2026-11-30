import test from "node:test";
import assert from "node:assert/strict";
import { tokenizeJson, formatJson } from "../../source/app/js/jsonSyntax.js";

const kinds = (s) => tokenizeJson(s).filter((t) => t.t !== "ws").map((t) => `${t.t}:${t.v}`);
test("tokenizeJson: keys, strings, numbers, literals, punctuation", () => {
  assert.deepEqual(kinds('{"a": 1.5e3, "b": [true, null, "x"], "c": -2}'), [
    "punct:{", 'key:"a"', "punct::", "num:1.5e3", "punct:,", 'key:"b"', "punct::", "punct:[", "lit:true", "punct:,", "lit:null", "punct:,", 'str:"x"', "punct:]", "punct:,", 'key:"c"', "punct::", "num:-2", "punct:}"
  ]);
});
test("tokenizeJson: forgiving and lossless on broken input", () => {
  const broken = '{"a": tru, "b": "open\n  @ 0x1F }';
  const t = tokenizeJson(broken);
  assert.equal(t.map((x) => x.v).join(""), broken);
  assert.ok(t.some((x) => x.t === "err"));
  assert.deepEqual(kinds('"esc \\" quote"'), ['str:"esc \\" quote"']);
});
test("tokenizeJson: random text is always covered exactly", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const alphabet = ['"', "{", "}", "[", "]", ",", ":", "\\", " ", "\n", "1", "-", "e", "t", "n", "x", "."];
  for (let n = 0; n < 300; n++) {
    const s = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join("");
    assert.equal(tokenizeJson(s).map((x) => x.v).join(""), s);
  }
});
test("formatJson", () => {
  assert.equal(formatJson('{"a":[1,2]}'), '{\n  "a": [\n    1,\n    2\n  ]\n}');
  assert.equal(formatJson("{nope"), null);
});

test("tokenizeType covers every character and colours type text", async () => {
  const { tokenizeType } = await import("../../source/app/js/jsonSyntax.js");
  const text = 'Dictionary{name: String, "my key": int(0..10), tags: Array[("a", "b")], who: @Item | Foo, 0: any}';
  const toks = tokenizeType(text);
  assert.equal(toks.map((t) => t.v).join(""), text);
  const of = (t) => toks.filter((x) => x.t === t).map((x) => x.v);
  assert.deepEqual(of("key"), ["name", '"my key"', "tags", "who", "0"]);
  assert.deepEqual(of("ref"), ["@Item"]);
  assert.deepEqual(of("err"), ["Foo"]);
  assert.ok(of("lit").includes("Dictionary") && of("lit").includes("int"));
  assert.deepEqual(of("num"), ["0", "10"]);
  let seed = 3;
  for (let i = 0; i < 300; i++) {
    let s = "";
    for (let n = 0; n < 40; n++) s += "{}[]()@\"' :,|.-09aZ\n\\é"[(seed = (seed * 1664525 + 1013904223) >>> 0) % 21];
    assert.equal(tokenizeType(s).map((t) => t.v).join(""), s);
  }
});
