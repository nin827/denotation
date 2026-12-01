import { test } from "node:test";
import assert from "node:assert/strict";
import { detectShortcut, detectFenceEnter, parseInline, scanTokens } from "../../source/app/js/blocks/inline.js";
import { filterCatalog, CATALOG } from "../../source/app/js/blocks/catalog.js";

test("code fence converts on Space and takes the typed language", () => {
  assert.equal(detectShortcut("```"), null);
  assert.equal(detectShortcut("```js"), null);
  assert.deepEqual(detectShortcut("```js "), { type: "code", props: { lang: "js" }, rest: "" });
  assert.deepEqual(detectShortcut("``` "), { type: "code", props: { lang: "plain" }, rest: "" });
  assert.equal(detectShortcut("```js x"), null);
  assert.equal(detectShortcut("```js  "), null);
});

test("code fence converts on Enter", () => {
  assert.deepEqual(detectFenceEnter("```python"), { type: "code", props: { lang: "python" }, rest: "" });
  assert.deepEqual(detectFenceEnter("```"), { type: "code", props: { lang: "plain" }, rest: "" });
  assert.equal(detectFenceEnter("```js x"), null);
  assert.equal(detectFenceEnter("text"), null);
});

test("hand-typed tokens parse", () => {
  const [a] = scanTokens("{{= 1+2}}");
  assert.equal(a.node.kind, "formula");
  assert.equal(scanTokens("x {{date:2026-11-30}} y")[0].node.kind, "date");
  assert.equal(scanTokens("{{").length, 0);
});

test("a blocked link stays whole, as plain text", () => {
  for (const src of ["[a](javascript:alert(1))", "[a](data:text/html,<script>x</script>)", "[a](JaVaScRiPt:x)"]) {
    const nodes = parseInline(`${src} tail`);
    assert.ok(nodes.every((n) => n.t === "text"), src);
    assert.equal(nodes.map((n) => n.v).join(""), `${src} tail`);
  }
  const ok = parseInline("[a](https://example.com)");
  assert.equal(ok[0].t, "link");
});

test("slash ranking puts an exact name first", () => {
  assert.equal(filterCatalog("page")[0].id, "page");
  assert.equal(filterCatalog("database")[0].id, "database");
  assert.equal(filterCatalog("Table")[0].id, "table");
  assert.equal(filterCatalog("page chip")[0].id, "ipage");
  assert.ok(filterCatalog("").length === CATALOG.length);
});
