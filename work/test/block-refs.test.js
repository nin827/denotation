// Block aliases and @pageId.blockId references.
import test from "node:test";
import assert from "node:assert/strict";
import { parseInline } from "../../source/app/js/blocks/inline.js";
import { normalizeBlocks, newBlock, cloneBlock, ALIAS_RE } from "../../source/app/js/blocks/model.js";

const PID = "123e4567-e89b-12d3-a456-426614174000";
test("@page.block reads as a link to that block; plain @ stays text", () => {
  const n = parseInline(`see @${PID}.intro now`);
  assert.deepEqual(n.map((x) => x.t), ["text", "link", "text"]);
  assert.equal(n[1].href, `#page-${PID}~intro`);
  assert.equal(n[1].children[0].v, `@${PID}.intro`);
  assert.equal(parseInline("mail me@example.com").every((x) => x.t === "text"), true);
  assert.equal(parseInline("ends with @abc.").every((x) => x.t === "text"), true);
  const uuid = parseInline(`@${PID}.123e4567-e89b-12d3-a456-426614174001`);
  assert.equal(uuid[0].t, "link");
});
test("aliases: valid, unique per page, dropped on duplicate and clone", () => {
  const a = newBlock("p", { alias: "intro" });
  const b = newBlock("p", { alias: "intro" });
  const c = newBlock("p", { alias: "1bad" });
  const kid = newBlock("p", { alias: "kid" });
  a.children = [kid];
  const list = normalizeBlocks([a, b, c]);
  assert.equal(list[0].alias, "intro");
  assert.equal("alias" in list[1], false);
  assert.equal("alias" in list[2], false);
  assert.equal(list[0].children[0].alias, "kid");
  assert.equal("alias" in cloneBlock(a), false);
  assert.equal("alias" in cloneBlock(a).children[0], false);
  assert.ok(ALIAS_RE.test("a_b-1") && !ALIAS_RE.test("a b"));
});

import { parseWikiSyntax, extractLinks, makeTitleResolver } from "../../source/app/js/links.js";
test("@@Title#alias@@ and x@@...@@ become bref / xbref tokens that count as links", () => {
  const target = { id: "pg-2", title: "Target", blocks: [{ id: "b-1", type: "p", text: "hi", alias: "intro" }] };
  const resolve = makeTitleResolver([target]);
  const r = parseWikiSyntax("see @@Target#intro@@ and x@@Target#b-1@@ and @@Target#nope@@", resolve);
  assert.match(r.text, /\{\{bref:pg-2\|b-1\}\} and \{\{xbref:pg-2\|b-1\}\} and @@Target#nope@@/);
  assert.equal(r.replaced, 2);
  assert.equal(r.unresolved.length, 1);
  const links = extractLinks({ id: "pg-1", blocks: [{ id: "x", type: "p", text: r.text + ` and @pg-3.intro` }] });
  assert.deepEqual(links.map((l) => [l.to, l.hidden, l.via]), [["pg-2", false, "bref"], ["pg-2", true, "xbref"], ["pg-3", false, "ref"]]);
});
