import test from "node:test";
import assert from "node:assert/strict";
import { sortPages, sanitizeSort, rowLabel, pageIdent, MAX_SORTS } from "../../source/app/js/sidebarSort.js";
import { sanitizePrefs, DEFAULTS } from "../../source/app/js/prefs.js";

const P = (id, title, extra = {}) => ({ id, title, type: "doc", ...extra });
const ids = (l) => l.map((p) => p.id);

test("no sort returns the same list", () => {
  const l = [P("a", "B"), P("b", "A")];
  assert.equal(sortPages(l, []), l);
  assert.equal(sortPages(l, undefined), l);
});

test("name: numeric, case-insensitive, both directions", () => {
  const l = [P("1", "item 10"), P("2", "Item 2"), P("3", "apple")];
  assert.deepEqual(ids(sortPages(l, [{ key: "name", dir: "asc" }])), ["3", "2", "1"]);
  assert.deepEqual(ids(sortPages(l, [{ key: "name", dir: "desc" }])), ["1", "2", "3"]);
});

test("stacking: later keys break ties; final ties keep list order", () => {
  const l = [
    P("a", "x", { type: "database", createdAt: 1 }),
    P("b", "x", { createdAt: 3 }),
    P("c", "x", { createdAt: 2 }),
    P("d", "x", { createdAt: 2 })
  ];
  const out = sortPages(l, [{ key: "type", dir: "asc" }, { key: "created", dir: "desc" }]);
  assert.deepEqual(ids(out), ["b", "c", "d", "a"]);
  assert.deepEqual(ids(l), ["a", "b", "c", "d"]); // not mutated
});

test("missing dates sort last in both directions", () => {
  const l = [P("a", "a"), P("b", "b", { updatedAt: 5 }), P("c", "c", { updatedAt: 9 })];
  assert.deepEqual(ids(sortPages(l, [{ key: "modified", dir: "asc" }])), ["b", "c", "a"]);
  assert.deepEqual(ids(sortPages(l, [{ key: "modified", dir: "desc" }])), ["c", "b", "a"]);
});

test("type groups pages before databases; desc flips", () => {
  const l = [P("d", "A", { type: "database" }), P("p", "B")];
  assert.deepEqual(ids(sortPages(l, [{ key: "type", dir: "asc" }])), ["p", "d"]);
  assert.deepEqual(ids(sortPages(l, [{ key: "type", dir: "desc" }])), ["d", "p"]);
});

test("sanitizeSort: known keys, no duplicates, max, direction default", () => {
  assert.deepEqual(sanitizeSort("x"), []);
  const out = sanitizeSort([{ key: "name", dir: "bogus" }, { key: "name", dir: "desc" }, { key: "nope" }, null, { key: "type", dir: "desc" }]);
  assert.deepEqual(out, [{ key: "name", dir: "asc" }, { key: "type", dir: "desc" }]);
  const many = sanitizeSort(["name", "created", "modified", "type"].map((key) => ({ key })));
  assert.equal(many.length, MAX_SORTS);
});

test("rowLabel and identifiers", () => {
  const db = { id: "i1", type: "database", title: "My notes", name: "my_notes" };
  const doc = P("p1", "Plain");
  assert.equal(pageIdent(db), "my_notes");
  assert.equal(pageIdent(doc), "p1");
  assert.equal(rowLabel(db), "My notes");
  assert.equal(rowLabel(db, true, true), "My notes (my_notes)");
  assert.equal(rowLabel(db, false, true), "my_notes");
  assert.equal(rowLabel(doc, false, true), "p1");
  assert.equal(rowLabel(db, false, false), "My notes"); // never both off
  assert.equal(rowLabel({ id: "z", type: "doc" }), "Untitled");
});

test("prefs: file name / id never both off; sort sanitized", () => {
  assert.equal(DEFAULTS.showFileName, true);
  const f = (o) => { const p = sanitizePrefs(o); return [p.showFileName, p.showFileId]; };
  assert.deepEqual(f({}), [true, false]);
  assert.deepEqual(f({ showFileName: false, showFileId: false }), [true, false]);
  assert.deepEqual(f({ showFileName: false, showFileId: true }), [false, true]);
  assert.deepEqual(f({ showFileName: true, showFileId: true }), [true, true]);
  assert.deepEqual(sanitizePrefs({ sidebarSort: [{ key: "zzz" }] }).sidebarSort, []);
});
