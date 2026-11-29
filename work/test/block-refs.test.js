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
test("@@page.alias, x@@page.alias.child and @@.alias become bref / xbref tokens that count as links", () => {
  const target = { id: "pg-2", title: "My Target", blocks: [{ id: "b-1", type: "p", text: "hi", alias: "intro", children: [{ id: "b-2", type: "p", text: "kid", alias: "kid" }] }, { id: "b-3", type: "p", text: "x", alias: "other" }] };
  const self = { id: "pg-1", blocks: [{ id: "s-1", type: "p", text: "me", alias: "top" }] };
  const resolve = makeTitleResolver([target, self]);
  const opts = { self, pages: [target, self] };
  const r = parseWikiSyntax("see @@My_Target.intro, x@@pg-2.b-1.kid and @@.top. @@My_Target.nope @@My_Target.other.kid @@Nowhere.intro", resolve, opts);
  assert.match(r.text, /^see \{\{bref:pg-2\|b-1\}\}, \{\{xbref:pg-2\|b-2\}\} and \{\{bref:pg-1\|s-1\}\}\. @@My_Target\.nope @@My_Target\.other\.kid @@Nowhere\.intro$/);
  assert.equal(r.replaced, 3);
  assert.equal(r.unresolved.length, 3);
  const links = extractLinks({ id: "pg-1", blocks: [{ id: "x", type: "p", text: r.text + " and @pg-3.intro" }] });
  assert.deepEqual(links.map((l) => [l.to, l.hidden, l.via]), [["pg-2", false, "bref"], ["pg-2", true, "xbref"], ["pg-1", false, "bref"], ["pg-3", false, "ref"]]);
});

import { brefTrigger } from "../../source/app/js/links.js";
test("brefTrigger: @@name searches until a dot; x@@ hidden; not in code", () => {
  assert.deepEqual(brefTrigger("see @@My Not"), { start: 4, hidden: false, embed: false, query: "My Not" });
  assert.deepEqual(brefTrigger("see x@@abc"), { start: 4, hidden: true, embed: false, query: "abc" });
  assert.deepEqual(brefTrigger("box@@abc"), { start: 3, hidden: false, embed: false, query: "abc" });
  assert.equal(brefTrigger("@@abc.d"), null);
  assert.equal(brefTrigger("`@@abc"), null);
  assert.deepEqual(brefTrigger("@@"), { start: 0, hidden: false, embed: false, query: "" });
});

test("brefTrigger: !@@ and x!@@ open the same picker and keep the ! (the result is an embed)", () => {
  assert.deepEqual(brefTrigger("see !@@My"), { start: 4, hidden: false, embed: true, query: "My" });
  assert.deepEqual(brefTrigger("x!@@"), { start: 0, hidden: true, embed: true, query: "" });
  assert.deepEqual(brefTrigger("box!@@a"), { start: 3, hidden: false, embed: true, query: "a" });
  assert.equal(brefTrigger("`!@@a"), null);
  assert.equal(brefTrigger("!@@a.b"), null);
});

test("extractLinks: one entry per @pageId.block reference, none in code spans, none for an unresolved @@name.alias", () => {
  const text = "@pg-2.intro and [x](#page-pg-3) `@pg-4.intro` @@pg-5.intro";
  const links = extractLinks({ id: "pg-1", blocks: [{ id: "x", type: "p", text }] });
  assert.deepEqual(links.map((l) => [l.to, l.via]), [["pg-2", "ref"], ["pg-3", "md"]]);
});
