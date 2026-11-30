import { test } from "node:test";
import assert from "node:assert/strict";
import { findInPages, replaceInPages } from "../../source/app/js/findReplace.js";
import { massModify, propNameProblem, derivePropName, propChoices } from "../../source/app/js/massProps.js";
import { setDefs, effectiveProps } from "../../source/app/js/repoProps.js";

const page = (id, blocks, extra = {}) => ({ id, type: "doc", title: `T ${id}`, parentId: "r", blocks, ...extra });
const p = (text, type = "p") => ({ id: `b${Math.random()}`, type, text });

test("find: case, whole word, literal regex characters, snippets", () => {
  const pg = page("a", [p("Cat cat concat. a.b a*b (x)")]);
  assert.equal(findInPages([pg], "cat", { matchCase: false })[0].count, 3);
  assert.equal(findInPages([pg], "cat", { matchCase: true })[0].count, 2);
  assert.equal(findInPages([pg], "cat", { wholeWord: true })[0].count, 2);
  assert.equal(findInPages([pg], "a.b")[0].count, 1);
  assert.equal(findInPages([pg], "a*b")[0].count, 1);
  assert.equal(findInPages([pg], "(x)")[0].count, 1);
  assert.deepEqual(findInPages([pg], ""), []);
  const f = findInPages([pg], "cat")[0];
  assert.equal(f.snippets.length, 3);
  assert.equal(f.snippets[0].match, "Cat");
});

test("replace: tokens, link targets, code spans, block refs are untouched", () => {
  const text = "foo {{link:foo}} [foo](https://foo.example/foo) `foo` {{= foo + 1}} @foo.foo foo {{icon:foo|30}}";
  const pg = page("a", [p(text)]);
  const r = replaceInPages([pg], "foo", "bar");
  assert.equal(r.changed.length, 1);
  assert.equal(r.changed[0].blocks[0].text, "bar {{link:foo}} [bar](https://foo.example/foo) `foo` {{= foo + 1}} @foo.foo bar {{icon:foo|30}}");
  assert.equal(pg.blocks[0].text, text); // not mutated
  assert.equal(r.counts.matches, 3);
});

test("replace: a replacement cannot open a token", () => {
  const r = replaceInPages([page("a", [p("x")])], "x", "{{link:abc}}");
  assert.ok(!r.changed[0].blocks[0].text.includes("{{"));
});

test("replace: nested blocks, tables, captions, titles; code is left alone", () => {
  const nested = { id: "t", type: "toggle", text: "foo", children: [p("foo", "bullet"), { id: "cols", type: "columns", children: [{ id: "c1", type: "column", children: [p("foo")] }] }] };
  const table = { id: "tb", type: "table", cells: [["foo", "x"], ["y", "foo"]] };
  const code = { id: "cd", type: "code", text: "foo", lang: "js" };
  const img = { id: "im", type: "image", src: "foo.png", caption: "foo" };
  const pg = page("a", [nested, table, code, img], { title: "Foo title" });
  const r = replaceInPages([pg], "foo", "bar");
  const c = r.changed[0];
  assert.equal(c.title, "bar title");
  assert.equal(c.blocks[0].text, "bar");
  assert.equal(c.blocks[0].children[0].text, "bar");
  assert.equal(c.blocks[0].children[1].children[0].children[0].text, "bar");
  assert.deepEqual(c.blocks[1].cells, [["bar", "x"], ["y", "bar"]]);
  assert.equal(c.blocks[2].text, "foo");
  assert.equal(c.blocks[3].src, "foo.png");
  assert.equal(c.blocks[3].caption, "bar");
  assert.equal(replaceInPages([pg], "foo", "bar", { titles: false, text: false, props: false }).changed.length, 0);
  assert.equal(replaceInPages([pg], "foo", "bar", { text: false }).changed[0].blocks[0].text, "foo");
});

test("replace: locked skipped, unchanged pages not returned, property values", () => {
  const a = page("a", [p("foo")]);
  const b = page("b", [p("foo")], { locked: true });
  const c = page("c", [p("nothing")]);
  const d = page("d", [], { props: [{ id: "p1", name: "note", type: "text", value: "a foo" }, { id: "p2", name: "n", type: "number", value: 5 }, { id: "p3", name: "u", type: "url", value: "https://foo.test/" }] });
  const r = replaceInPages([a, b, c, d], "foo", "bar");
  assert.deepEqual(r.changed.map((x) => x.id), ["a", "d"]);
  assert.deepEqual(r.skipped.locked, ["b"]);
  assert.equal(r.changed[1].props[0].value, "a bar");
  assert.equal(r.changed[1].props[2].value, "https://bar.test/");
  assert.equal(d.props[0].value, "a foo");
  assert.equal(findInPages([a, b], "foo").find((x) => x.pageId === "b").locked, true);
  assert.equal(r.counts.pages, 2);
});

test("replace: Global property value entries follow the definition type", () => {
  const repo = setDefs({ id: "r", type: "repo" }, [{ id: "g1", name: "note", type: "text", scope: "repo" }, { id: "g2", name: "when", type: "date", scope: "repo" }]);
  const pg = page("a", [], { props: [{ id: "g1", name: "note", type: "text", value: "foo", repo: true }, { id: "g2", name: "when", type: "text", value: "foo", repo: true }] });
  const r = replaceInPages([pg], "foo", "bar", { repo });
  assert.equal(r.changed[0].props[0].value, "bar");
  assert.equal(r.changed[0].props[1].value, "foo");
});

test("fuzz: tokens survive, and replacing back restores the text", () => {
  let seed = 12345;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const words = ["alpha", "beta", "gamma", "delta", "x"];
  const toks = ["{{link:alpha}}", "{{icon:beta|30}}", "{{term:abc}}", "{{= alpha + 1}}", "`alpha`", "[beta](https://alpha.test)", "@alpha.beta"];
  for (let n = 0; n < 200; n++) {
    const parts = [];
    for (let i = 0; i < 1 + rnd(8); i++) parts.push(rnd(3) ? words[rnd(words.length)] : toks[rnd(toks.length)]);
    const text = parts.join(" ");
    const r = replaceInPages([page("a", [p(text)])], "alpha", "ZZZ");
    const out = r.changed[0]?.blocks[0].text ?? text;
    const tokensOf = (s) => (s.match(/\{\{[^}]*\}\}|`[^`]+`|\]\([^)]*\)|@\w+\.\w+/g) ?? []).sort().join("|");
    assert.equal(tokensOf(out), tokensOf(text), text);
    const back = replaceInPages([page("a", [p(out)])], "ZZZ", "alpha").changed[0]?.blocks[0].text ?? out;
    assert.equal(back, text);
  }
});

const mkRepo = () => {
  const repo = { id: "r", type: "repo", title: "R" };
  const a = page("a", [], { props: [{ id: "l1", name: "Level", type: "text", value: "3" }, { id: "l2", name: "tag", type: "text", value: "x" }] });
  const b = page("b", [], { props: [{ id: "l3", name: "level", type: "text", value: "4" }] });
  const c = page("c", [], { props: [{ id: "l4", name: "Level", type: "text", value: "5" }], locked: true });
  return { repo, a, b, c };
};

test("propNameProblem / derivePropName", () => {
  assert.equal(propNameProblem("level_2"), null);
  assert.ok(propNameProblem("Level"));
  assert.ok(propNameProblem("2x"));
  assert.ok(propNameProblem("a b"));
  assert.ok(propNameProblem(""));
  assert.equal(derivePropName("Unit Price"), "unit_price");
});

test("massModify rename: local, clash, locked, renames list", () => {
  const { repo, a, b, c } = mkRepo();
  const r = massModify([a, b, c], repo, { action: "rename", name: "level", newName: "lvl", label: "Level" });
  assert.equal(r.changes, 2);
  assert.equal(r.skipped.locked, 1);
  assert.equal(r.items[0].next.props[0].name, "lvl");
  assert.equal(r.items[0].next.props[0].label, "Level");
  assert.equal(a.props[0].name, "Level");
  assert.deepEqual(r.renames, [{ scope: "page", pageId: "a", from: "Level", to: "lvl" }, { scope: "page", pageId: "b", from: "level", to: "lvl" }]);
  const clash = massModify([a], repo, { action: "rename", name: "level", newName: "tag" });
  assert.equal(clash.changes, 0);
  assert.equal(clash.skipped.clash, 1);
  assert.ok(massModify([a], repo, { action: "rename", name: "level", newName: "Bad Name" }).problem);
  const lab = massModify([a], repo, { action: "rename", name: "Level", label: "Lv" });
  assert.equal(lab.changes, 1);
  assert.deepEqual(lab.renames, []);
  assert.equal(massModify([a], repo, { action: "rename", name: "tag", newName: "tag" }).changes, 0);
});

test("massModify rename: a Global definition changes once", () => {
  const repo = setDefs({ id: "r", type: "repo" }, [{ id: "g1", name: "Status", type: "text", scope: "repo" }]);
  const a = page("a", [], { props: [{ id: "g1", name: "Status", type: "text", value: "x", repo: true }] });
  const b = page("b", []);
  const r = massModify([a, b], repo, { action: "rename", name: "status", newName: "state" });
  assert.equal(r.changes, 0);
  assert.equal(r.shared, true);
  assert.equal(r.repoNext.pageProps[0].name, "state");
  assert.equal(repo.pageProps[0].name, "Status");
  assert.deepEqual(r.renames, [{ scope: "repo", repoId: "r", from: "Status", to: "state" }]);
  assert.equal(effectiveProps(b, r.repoNext)[0].name, "state");
});

test("massModify retype converts, icon sets and removes", () => {
  const { repo, a } = mkRepo();
  const r = massModify([a], repo, { action: "retype", name: "tag", to: "select" });
  assert.equal(r.changes, 1);
  const e = r.items[0].next.props[1];
  assert.equal(e.type, "select");
  assert.equal(e.value, "x");
  assert.deepEqual(e.options, ["x"]);
  const ic = massModify([a], repo, { action: "icon", name: "tag", icon: "icon:star", iconColor: 30 });
  assert.equal(ic.items[0].next.props[1].icon, "icon:star");
  assert.equal(ic.items[0].next.props[1].iconColor, 30);
  const back = massModify([ic.items[0].next], repo, { action: "icon", name: "tag", icon: null });
  assert.equal(back.items[0].next.props[1].icon, undefined);
  assert.equal(massModify([a], repo, { action: "icon", name: "tag", icon: null }).changes, 0);
  const g = setDefs({ id: "r", type: "repo" }, [{ id: "g1", name: "Pts", type: "text", scope: "linked" }]);
  const p1 = page("p1", [], { props: [{ id: "g1", name: "Pts", type: "text", value: "a, b", repo: true }] });
  const rt = massModify([p1], g, { action: "retype", name: "Pts", to: "multi" });
  assert.equal(rt.repoNext.pageProps[0].type, "multi");
  assert.deepEqual(rt.repoNext.pageProps[0].options, ["a", "b"]);
  const si = massModify([p1], g, { action: "icon", name: "Pts", icon: "icon:star" });
  assert.equal(si.repoNext.pageProps[0].icon, "icon:star");
  assert.equal(si.repoNext.pageProps[0].scope, "linked");
});

test("massModify set / remove keep the old behaviour; propChoices carry scope", () => {
  const { repo, a, b } = mkRepo();
  assert.equal(massModify([a, b], repo, { action: "remove", name: "tag", type: "text" }).changes, 1);
  assert.equal(massModify([a, b], repo, { action: "set", name: "tag", type: "text", value: "z", overwrite: true }).changes, 2);
  const g = setDefs({ id: "r", type: "repo" }, [{ id: "g1", name: "Pts", type: "text", scope: "repo" }]);
  assert.equal(propChoices([page("x", [])], g)[0].scope, "repo");
});
