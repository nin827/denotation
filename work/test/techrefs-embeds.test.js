// !@@ / x!@@ embeds and @#term technical references (js/links.js).
import test from "node:test";
import assert from "node:assert/strict";
import { parseWikiSyntax, toWikiSyntax, extractLinks, makeTitleResolver, parseEmbed, embedKey, resolveEmbed, trefValue } from "../../source/app/js/links.js";
import { readToken, buildToken, scanTokens } from "../../source/app/js/blocks/inline.js";

const target = { id: "pg-2", title: "My Target", blocks: [{ id: "b-1", type: "p", text: "hi", alias: "intro", children: [{ id: "b-2", type: "p", text: "kid", alias: "kid" }] }, { id: "b-3", type: "p", text: "x", alias: "other" }] };
const self = { id: "pg-1", title: "Self", blocks: [{ id: "s-1", type: "p", text: "me", alias: "top" }] };
const resolve = makeTitleResolver([target, self]);
const opts = { self, pages: [target, self] };
const parse = (t) => parseWikiSyntax(t, resolve, opts);

test("!@@ parses to embed tokens: page, block by alias, child, current page", () => {
  assert.equal(parse("a !@@My_Target b").text, "a {{embed:pg-2|p|}} b");
  assert.equal(parse("!@@My_Target.intro ").text, "{{embed:pg-2|b|b-1}} ");
  assert.equal(parse("!@@pg-2.b-1.kid").text, "{{embed:pg-2|b|b-2}}");
  assert.equal(parse("!@@.top").text, "{{embed:pg-1|b|s-1}}");
  assert.equal(parse("x!@@My_Target.intro").text, "{{xembed:pg-2|b|b-1}}");
  assert.equal(parse("x!@@My_Target").text, "{{xembed:pg-2|p|}}");
  assert.equal(parse("see !@@My_Target.").text, "see {{embed:pg-2|p|}}.");
});
test("!@@ boundaries: x needs a word boundary, code spans and escapes are ignored, unresolved stays literal", () => {
  assert.equal(parse("box!@@My_Target").text, "box{{embed:pg-2|p|}}");
  assert.equal(parse("`!@@My_Target`").text, "`!@@My_Target`");
  assert.equal(parse("\\!@@My_Target").text, "\\!@@My_Target");
  assert.equal(parse("!@@Nowhere !@@My_Target.nope").text, "!@@Nowhere !@@My_Target.nope");
  assert.equal(parse("{{embed:pg-2|p|}} !@@My_Target").text, "{{embed:pg-2|p|}} {{embed:pg-2|p|}}");
});
test("embed tokens: modes, keys, resolve", () => {
  const n = readToken("{{embed:pg-2|p|}}", 0).node;
  assert.deepEqual(parseEmbed(n), { pageId: "pg-2", mode: "p" });
  assert.equal(embedKey(parseEmbed(n)), "pg-2|p|");
  assert.equal(readToken("{{embed:pg-2|p|x}}", 0), null);
  assert.equal(readToken("{{xembed:pg-2|b|b-1}}", 0).node.kind, "xembed");
  const r = resolveEmbed([target], n);
  assert.equal(r.ok, true);
  assert.equal(r.blocks.length, 2);
  assert.deepEqual(parseEmbed(parseEmbed(n)), { pageId: "pg-2", mode: "p" });
});
test("extractLinks: embed is a normal edge, xembed hidden", () => {
  const page = { id: "pg-1", blocks: [{ id: "a", type: "p", text: "{{embed:pg-2|p|}} {{xembed:pg-3|b|b-1}}" }] };
  const l = extractLinks(page);
  assert.deepEqual(l.map((x) => [x.to, x.hidden, x.kind, x.via]), [["pg-2", false, "embed", "embed"], ["pg-3", true, "embed", "xembed"]]);
});
test("toWikiSyntax shows !@@ forms and round-trips", () => {
  const info = [target, self];
  const text = "a {{embed:pg-2|p|}} {{embed:pg-2|b|b-1}} {{xembed:pg-2|b|b-2}} {{xembed:pg-2|p|}}";
  const typed = toWikiSyntax(text, info, resolve);
  assert.equal(typed, "a !@@My_Target !@@My_Target.intro x!@@My_Target.kid x!@@My_Target");
  assert.equal(parse(typed).text, text);
  assert.equal(toWikiSyntax("{{embed:pg-2|h|b-1}}", info, resolve), "{{embed:pg-2|h|b-1}}");
  assert.equal(toWikiSyntax("{{embed:pg-9|p|}}", info, resolve), "{{embed:pg-9|p|}}");
});

const terms = [{ id: "t-1", text: "Alpha Beta", definition: "Defined with {{term:t-2}} and {{term:nope}}." }, { id: "t-2", text: "Gamma", definition: "Other {{term:t-1}}" }];
const byName = (n) => terms.find((t) => t.text.toLowerCase() === n.toLowerCase())?.id ?? null;
test("@#term parsing: names with spaces, case-insensitive, unknown and reserved kinds stay literal", () => {
  const p = (t) => parseWikiSyntax(t, resolve, { ...opts, termByName: byName });
  assert.equal(p("x @#term.alpha beta.description y").text, "x {{tref:t-1|description}} y");
  assert.equal(p("@#term.Gamma.name.").text, "{{tref:t-2|name}}.");
  assert.equal(p("@#term.Nobody.name").text, "@#term.Nobody.name");
  assert.equal(p("@#col.Price.description").text, "@#col.Price.description");
  assert.equal(p("`@#term.Gamma.name`").text, "`@#term.Gamma.name`");
  assert.equal(p("a@#term.Gamma.name").text, "a@#term.Gamma.name");
  assert.equal(readToken("{{tref:t-1|other}}", 0), null);
  assert.equal(buildToken("tref", ["t-1", "name"]), "{{tref:t-1|name}}");
});
test("trefValue: name, description with term tokens as names, never recursive", () => {
  const get = (id) => terms.find((t) => t.id === id) ?? null;
  assert.equal(trefValue(get, "t-1", "name"), "Alpha Beta");
  assert.equal(trefValue(get, "t-1", "description"), "Defined with Gamma and Term.");
  assert.equal(trefValue(get, "t-2", "description"), "Other Alpha Beta");
  assert.equal(trefValue(get, "zz", "name"), null);
});
test("toWikiSyntax shows @#term with the current name", () => {
  const tw = { nameOf: (id) => terms.find((t) => t.id === id)?.text, byName };
  const typed = toWikiSyntax("v: {{tref:t-1|description}}", [], resolve, tw);
  assert.equal(typed, "v: @#term.Alpha Beta.description");
  assert.equal(toWikiSyntax("v: {{tref:t-9|name}}", [], resolve, tw), "v: {{tref:t-9|name}}");
  assert.equal(scanTokens("{{tref:t-1|name}}").length, 1);
});
