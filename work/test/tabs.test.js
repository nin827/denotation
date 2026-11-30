import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeTabs, emptyTabs, ensureTab, openTab, navigateTab, switchTab, closeTab, cycleTab, dropMissing, retitle, validHash, MAX_TABS } from "../../source/app/js/tabsModel.js";
import { sanitizePrefs } from "../../source/app/js/prefs.js";

const mk = (...hs) => ({ list: hs.map((h) => ({ hash: `#page-${h}`, title: h })), active: 0 });

test("validHash: routes only", () => {
  for (const h of ["#page-abc", "#row-a1-b", "#graph", "#graph-all", "#graph-x1", "#trash", "#archive", "#page-abc~node_1"]) assert.ok(validHash(h), h);
  for (const h of ["", "#", "page-1", "#page-", "#page-a b", "javascript:1", "#other", null, 5, "#page-<x>"]) assert.ok(!validHash(h), String(h));
});
test("sanitize: junk, bad hashes, caps, clamped active", () => {
  assert.deepEqual(sanitizeTabs(null), emptyTabs());
  assert.deepEqual(sanitizeTabs({ list: "x", active: 3 }), emptyTabs());
  const s = sanitizeTabs({ list: [{ hash: "#page-a", title: "  A\n b " }, { hash: "evil" }, null, { hash: "#trash", title: 5 }], active: 9 });
  assert.deepEqual(s, { list: [{ hash: "#page-a", title: "A b" }, { hash: "#trash", title: "" }], active: 1 });
  const many = sanitizeTabs({ list: Array.from({ length: 50 }, (_, i) => ({ hash: `#page-${i}`, title: "x".repeat(500) })), active: -4 });
  assert.equal(many.list.length, MAX_TABS);
  assert.equal(many.list[0].title.length, 80);
  assert.equal(many.active, 0);
  assert.equal(Object.getPrototypeOf(sanitizePrefs({ tabs: { list: [{ hash: "#page-z" }], active: 0 } }).tabs), Object.prototype);
});
test("open: next to the active tab and becomes active; limit replaces the active one", () => {
  let s = mk("a", "b", "c");
  s = openTab(s, "#page-n", "N");
  assert.deepEqual(s.list.map((t) => t.title), ["a", "N", "b", "c"]);
  assert.equal(s.active, 1);
  assert.equal(openTab(s, "bad").list.length, 4);
  let full = sanitizeTabs({ list: Array.from({ length: MAX_TABS }, (_, i) => ({ hash: `#page-${i}` })), active: 2 });
  full = openTab(full, "#page-x", "X");
  assert.equal(full.list.length, MAX_TABS);
  assert.equal(full.list[2].hash, "#page-x");
  assert.equal(openTab(emptyTabs(), "#trash").list.length, 1);
});
test("navigate replaces only the active tab (title kept when none given)", () => {
  const s = navigateTab({ ...mk("a", "b"), active: 1 }, "#page-q");
  assert.deepEqual(s.list.map((t) => t.hash), ["#page-a", "#page-q"]);
  assert.equal(s.list[1].title, "b");
  assert.equal(navigateTab(s, "nope"), s);
  assert.equal(ensureTab(s, "#trash"), s);
  assert.deepEqual(ensureTab(emptyTabs(), "#trash", "T").list, [{ hash: "#trash", title: "T" }]);
});
test("switch and cycle", () => {
  const s = mk("a", "b", "c");
  assert.equal(switchTab(s, 2).active, 2);
  assert.equal(switchTab(s, 3), s);
  assert.equal(cycleTab(s, -1).active, 2);
  assert.equal(cycleTab({ ...s, active: 2 }, 1).active, 0);
  const one = mk("a");
  assert.equal(cycleTab(one, 1), one);
});
test("close: last tab stays, active follows", () => {
  const one = mk("a");
  assert.equal(closeTab(one, 0), one);
  let s = { ...mk("a", "b", "c", "d"), active: 2 };
  assert.equal(closeTab(s, 0).active, 1); // left of active: active shifts down
  assert.equal(closeTab(s, 3).active, 2);
  const c = closeTab(s, 2);
  assert.equal(c.list[c.active].hash, "#page-d"); // active closed: right neighbour
  s = { ...mk("a", "b"), active: 1 };
  assert.equal(closeTab(s, 1).active, 0); // last closed: left neighbour
  assert.equal(closeTab(s, 9), s);
});
test("dropMissing keeps the active tab on its page, never empties", () => {
  const s = { ...mk("a", "b", "c"), active: 2 };
  const d = dropMissing(s, (h) => h !== "#page-a");
  assert.deepEqual(d.list.map((t) => t.title), ["b", "c"]);
  assert.equal(d.active, 1);
  const d2 = dropMissing(s, (h) => h !== "#page-c");
  assert.equal(d2.active, 1);
  assert.equal(dropMissing(s, () => false), s);
});
test("retitle follows renames, same state when nothing changed", () => {
  const s = mk("a", "b");
  assert.equal(retitle(s, () => null), s);
  const r = retitle(s, (h) => (h === "#page-b" ? "Renamed" : "a"));
  assert.equal(r.list[1].title, "Renamed");
  assert.equal(s.list[1].title, "b"); // input untouched
});
