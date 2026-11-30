// Group D: term domains, level sort, @#column / @#page references, #self, typed @Name in definitions (js/links.js, js/terms.js).
import test from "node:test";
import assert from "node:assert/strict";
import { parseWikiSyntax, toWikiSyntax, makeTitleResolver, crefValue, prefValue } from "../../source/app/js/links.js";
import { readToken, buildToken, tokenFallback } from "../../source/app/js/blocks/inline.js";
import { cleanTerms, findTermByRef, termNameTaken, treeOrder, filterTerms, convertDefinitionMentions, termRefName, resolveTerm } from "../../source/app/js/terms.js";

const db = { id: "db-1", type: "database", title: "Items", columns: [{ id: "c-1", name: "price", label: "Unit price", description: "Price in euro" }, { id: "c-2", name: "qty" }] };
const db2 = { id: "db-2", type: "database", title: "Orders", columns: [{ id: "c-9", name: "price", description: "Order price" }] };
const view = { id: "pv-1", type: "database", title: "Items view", sourceId: "db-1", columns: [] };
const doc = { id: "pg-1", type: "doc", title: "Notes", blocks: [], props: [{ id: "p-1", name: "Status", type: "text", value: "Draft" }, { id: "p-2", name: "Due date", type: "date", value: "2030-01-02" }] };
const other = { id: "pg-2", type: "doc", title: "Other Page", blocks: [{ id: "b-1", type: "p", alias: "top", text: "x" }], props: [{ id: "p-3", name: "Owner", type: "text", value: "Zed" }] };
const pages = [db, db2, view, doc, other];
const resolve = makeTitleResolver(pages);
const at = (self, extra = {}) => (t) => parseWikiSyntax(t, resolve, { self, pages, ...extra }).text;

test("@#column on the current database, by name or label, description and name", () => {
  const p = at(db);
  assert.equal(p("a @#column.price.description b"), "a {{cref:db-1|c-1|description}} b");
  assert.equal(p("@#column.Unit price.label."), "{{cref:db-1|c-1|label}}.");
  assert.equal(p("@#column.price.name."), "{{cref:db-1|c-1|name}}.");
  assert.equal(p("@#column.#self.qty.name"), "{{cref:db-1|c-2|name}}");
  assert.equal(p("@#column.#self.qty.label"), "{{cref:db-1|c-2|label}}");
  assert.equal(at(view)("@#column.price.description"), "{{cref:db-1|c-1|description}}");
  assert.equal(p("@#column.nothing.description"), "@#column.nothing.description");
  assert.equal(at(doc)("@#column.price.description"), "@#column.price.description"); // no database context
});
test("@#column.<Database>.<Column>", () => {
  assert.equal(at(doc)("@#column.Orders.price.description"), "{{cref:db-2|c-9|description}}");
  assert.equal(at(db)("@#column.orders.price.name"), "{{cref:db-2|c-9|name}}");
  // a dotted core is Database.Column: never loose-matched as one column of this database (orders_price)
  const odd = { ...db, columns: [{ id: "c-7", name: "orders_price" }] };
  assert.equal(at(odd, { pages: [odd, db2] })("@#column.Orders.price.name"), "{{cref:db-2|c-9|name}}");
  assert.equal(at(doc)("@#column.Items.price.description"), "{{cref:db-1|c-1|description}}");
  assert.equal(at(doc)("@#column.Nope.price.description"), "@#column.Nope.price.description");
});
test("cref / pref tokens and values", () => {
  assert.equal(readToken("{{cref:db-1|c-1|other}}", 0), null);
  assert.equal(readToken("{{pref:pg-1}}", 0), null);
  assert.equal(buildToken("pref", ["pg-1", "p-1"]), "{{pref:pg-1|p-1}}");
  const get = (id) => pages.find((x) => x.id === id);
  assert.equal(crefValue(get, "db-1", "c-1", "description"), "Price in euro");
  assert.equal(crefValue(get, "db-1", "c-1", "name"), "price");
  assert.equal(crefValue(get, "db-1", "c-1", "label"), "Unit price");
  assert.equal(crefValue(get, "db-1", "c-2", "label"), "qty");
  assert.equal(crefValue(get, "db-1", "c-2", "description"), "");
  assert.equal(crefValue(get, "db-1", "zz", "name"), null);
  assert.equal(prefValue(get, "pg-1", "p-1"), "Draft");
  assert.equal(prefValue(get, "pg-1", "zz"), null);
  assert.equal(prefValue(get, "gone", "p-1"), null);
  assert.equal(tokenFallback(readToken("{{cref:db-1|c-1|name}}", 0).node), "Column");
  assert.ok(readToken("{{cref:db-1|c-1|label}}", 0));
});
test("@#page.<Page>.<property> and #self", () => {
  const p = at(doc);
  assert.equal(p("@#page.#self.Status"), "{{pref:pg-1|p-1}}");
  assert.equal(p("is @#page.Other Page.Owner, ok"), "is {{pref:pg-2|p-3}}, ok");
  assert.equal(p("@#page.#self.Due date."), "{{pref:pg-1|p-2}}.");
  assert.equal(p("@#page.pg-2.owner"), "{{pref:pg-2|p-3}}");
  assert.equal(p("@#page.#self.Nothing"), "@#page.#self.Nothing");
  assert.equal(p("@#page.Missing.Owner"), "@#page.Missing.Owner");
  assert.equal(p("`@#page.#self.Status`"), "`@#page.#self.Status`");
  assert.equal(p("x@#page.#self.Status"), "x@#page.#self.Status");
});
test("@@#self.alias and the older @@.alias both mean this page", () => {
  const self = { id: "pg-2", blocks: other.blocks };
  const p = at(self);
  assert.equal(p("@@#self.top"), "{{bref:pg-2|b-1}}");
  assert.equal(p("@@.top"), "{{bref:pg-2|b-1}}");
  assert.equal(p("!@@#self.top"), "{{embed:pg-2|b|b-1}}");
});

const T = (id, text, extra = {}) => ({ id, text, ...extra });
test("term domains: cleaning, lookup, uniqueness", () => {
  const list = cleanTerms([T("a", "Block", { domain: "stat" }), T("b", "Block", { domain: "ui" }), T("c", "Block"), T("d", "Solo", { domain: "bad domain!" }), T("e", "Only", { domain: "x_1-2" })]);
  assert.equal(list[0].domain, "stat");
  assert.equal(list[3].domain, undefined);
  assert.equal(list[4].domain, "x_1-2");
  assert.equal(findTermByRef(list, "stat:Block"), "a");
  assert.equal(findTermByRef(list, "UI:block"), "b");
  assert.equal(findTermByRef(list, "Block"), "c");
  assert.equal(findTermByRef(list.filter((t) => t.id !== "c"), "Block"), null); // two domains: ambiguous
  assert.equal(findTermByRef(list, "Only"), "e"); // the only one anywhere
  assert.equal(termNameTaken(list, "block", "stat"), true);
  assert.equal(termNameTaken(list, "block", "other"), false);
  assert.equal(termNameTaken(list, "Block", "", "c"), false);
  assert.equal(termRefName(list[0]), "stat:Block");
  assert.equal(resolveTerm(list, [], "a").domain, "stat");
});
test("@#term.<domain>:<name> parses through the registered lookup", () => {
  const list = cleanTerms([T("t-1", "Block", { domain: "stat" }), T("t-2", "Block", { domain: "ui" })]);
  const termByName = (n) => findTermByRef(list, n);
  const p = (t) => parseWikiSyntax(t, resolve, { self: doc, pages, termByName }).text;
  assert.equal(p("@#term.stat:Block.description"), "{{tref:t-1|description}}");
  assert.equal(p("@#term.ui:Block.name"), "{{tref:t-2|name}}");
  assert.equal(p("@#term.Block.name"), "@#term.Block.name"); // ambiguous across domains
});
test("level sorts terms: lower first, then name; branches too", () => {
  const list = cleanTerms([T("a", "Zeta"), T("b", "Alpha", { level: 2 }), T("c", "Beta", { level: 1 }), T("d", "Gamma"), T("e", "Kid2", { parentId: "a", level: 3 }), T("f", "Kid1", { parentId: "a" })]);
  assert.deepEqual(treeOrder(list).map((x) => x.term.text), ["Gamma", "Zeta", "Kid1", "Kid2", "Beta", "Alpha"]);
  assert.ok(filterTerms(list, "stat").size === 0);
});
test("typed @Name in a definition becomes a term token", () => {
  const list = cleanTerms([T("a", "Credit Limit", { abbr: "CL" }), T("b", "Credit"), T("c", "Blk", { domain: "stat" }), T("s", "Self")]);
  const c = (t, o) => convertDefinitionMentions(t, list, o).text;
  assert.equal(c("see @Credit Limit, ok"), "see {{term:a}}, ok");
  assert.equal(c("see @credit now"), "see {{term:b}} now");
  assert.equal(c("see @CL."), "see {{term:a}}.");
  assert.equal(c("see @Blk x and @stat:Blk x"), "see {{term:c}} x and {{term:c}} x");
  assert.equal(c("end @Credit"), "end @Credit");
  assert.equal(c("end @Credit", { atEnd: true }), "end {{term:b}}");
  assert.equal(c("a@Credit b mail@x.com @Creditor "), "a@Credit b mail@x.com @Creditor ");
  assert.equal(c("@Self x", { selfId: "s" }), "@Self x");
});

test("a column called name or description, and the longest column core wins", () => {
  const t = { id: "db-3", type: "database", title: "Tasks", columns: [{ id: "k-1", name: "name", description: "The task" }, { id: "k-2", name: "description" }, { id: "k-3", name: "x" }] };
  const all = [t, doc];
  const p = (txt, self = doc) => parseWikiSyntax(txt, makeTitleResolver(all), { self, pages: all }).text;
  assert.equal(p("@#column.Tasks.name.description"), "{{cref:db-3|k-1|description}}");
  assert.equal(p("@#column.Tasks.description.name"), "{{cref:db-3|k-2|name}}");
  assert.equal(p("@#column.Tasks.description.description"), "{{cref:db-3|k-2|description}}");
  assert.equal(p("@#column.name.label", t), "{{cref:db-3|k-1|label}}");
  assert.equal(p("@#column.x.name.", t), "{{cref:db-3|k-3|name}}.");
});
test("unresolved cref / pref are reported like tref; #self has no properties on a row page", () => {
  const r = parseWikiSyntax("a @#column.Nope.description b @#page.Missing.Owner c @#term.Zed.name", resolve, { self: db, pages });
  assert.equal(r.replaced, 0);
  assert.deepEqual(r.unresolved.map((u) => u.what), ["column", "property", "term"]);
  const row = parseWikiSyntax("@#page.#self.Status @#column.#self.price.name", resolve, { self: db, pages, selfIsRow: true });
  assert.equal(row.text, "@#page.#self.Status {{cref:db-1|c-1|name}}");
  assert.equal(row.unresolved[0].what, "property");
});
test("typing one character at a time: @#page property waits while a longer property continues it", () => {
  const d = { ...doc, props: [{ id: "p-1", name: "Status", type: "text", value: "x" }, { id: "p-5", name: "Status note", type: "text", value: "y" }] };
  const all = [d, other];
  const typeAll = (full, typing = true) => {
    let text = "";
    for (const ch of full) {
      text += ch;
      if (/\s/.test(ch)) text = parseWikiSyntax(text, makeTitleResolver(all), { self: d, pages: all, typing }).text; // the editor converts on a typed space
    }
    return text;
  };
  assert.equal(typeAll("@#page.#self.Status note, ok"), "{{pref:pg-1|p-5}}, ok");
  assert.equal(typeAll("@#page.#self.Status, ok"), "{{pref:pg-1|p-1}}, ok");
  assert.equal(typeAll("@#page.#self.Status then "), "@#page.#self.Status then "); // deferred while typing
  assert.equal(parseWikiSyntax("@#page.#self.Status then ", makeTitleResolver(all), { self: d, pages: all }).text, "{{pref:pg-1|p-1}} then "); // blur / paste
});
test("typing one character at a time: @Name in a definition", () => {
  const list = cleanTerms([T("a", "Credit"), T("b", "Credit Limit")]);
  const typeAll = (full) => {
    let text = "";
    for (const ch of full) {
      text += ch;
      text = convertDefinitionMentions(text, list).text;
    }
    return text;
  };
  assert.equal(typeAll("see @Credit Limit now"), "see {{term:b}} now");
  assert.equal(typeAll("see @Credit, then"), "see {{term:a}}, then");
  assert.equal(typeAll("see @Credit"), "see @Credit");
  assert.equal(convertDefinitionMentions("see @Credit", list, { atEnd: true }).text, "see {{term:a}}");
  assert.equal(convertDefinitionMentions("see @Credit ", list, { atEnd: true }).text, "see {{term:a}} ");
  // case folding that changes length (dotted capital I) can't shift the match
  assert.equal(convertDefinitionMentions("\u0130 @credit now", list).text, "\u0130 {{term:a}} now");
});
test("toWikiSyntax writes @#term with the domain when the caller gives domain:name", () => {
  const list = cleanTerms([T("t-1", "Block", { domain: "stat" }), T("t-2", "Block", { domain: "ui" })]);
  const tw = { nameOf: (id) => termRefName(list.find((x) => x.id === id)), byName: (n) => findTermByRef(list, n) };
  assert.equal(toWikiSyntax("{{tref:t-2|name}}", [], resolve, tw), "@#term.ui:Block.name");
});
