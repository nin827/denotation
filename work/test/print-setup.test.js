import test from "node:test";
import assert from "node:assert/strict";
import { cleanPrintSetup, printSetupOf, samePrintSetup, repoForItems, applyPreset, presetUnlinks, sanitizeStore, withPreset, DEFAULTS } from "../../source/app/js/exportOpts.js";

const pages = [
  { id: "r1", type: "repo", title: "One" }, { id: "r2", type: "repo", title: "Two" },
  { id: "a", type: "doc", parentId: "r1" }, { id: "b", type: "doc", parentId: "a" }, { id: "c", type: "doc", parentId: "r2" },
  { id: "gone", type: "repo", title: "Gone", trashedAt: 1 }
];
test("cleanPrintSetup: junk gives the defaults, bad values are replaced, numbers and margins aliases work", () => {
  const d = { paper: "A4", orientation: "portrait", paperColor: "#ffffff", margin: { ...DEFAULTS.margin } };
  assert.deepEqual(cleanPrintSetup(undefined), d);
  assert.deepEqual(cleanPrintSetup("x"), d);
  assert.deepEqual(cleanPrintSetup({ paper: "Nope", orientation: "x", paperColor: "red", margin: [] }), d);
  assert.deepEqual(cleanPrintSetup({ paper: "Letter", orientation: "landscape", paperColor: "#ABCDEF", margin: { top: 5, right: 999 }, evil: 1 }),
    { paper: "Letter", orientation: "landscape", paperColor: "#abcdef", margin: { top: 5, right: 60, bottom: 20, left: 20, unit: "mm" } });
  assert.deepEqual(cleanPrintSetup({ margin: 10 }).margin, { top: 10, right: 10, bottom: 10, left: 10, unit: "mm" });
  assert.deepEqual(cleanPrintSetup({ margins: { left: 3 } }).margin.left, 3);
  assert.deepEqual(printSetupOf({ printSetup: { paper: "A3" } }).paper, "A3");
  assert.deepEqual(printSetupOf(null), d);
  assert.ok(samePrintSetup(undefined, { paper: "A4" }));
  assert.ok(!samePrintSetup(undefined, { paper: "A3" }));
});
test("repoForItems: the first item's repository, sidebar repository when empty, mixed note", () => {
  assert.equal(repoForItems(pages, [{ pageId: "b" }]).repo.id, "r1");
  assert.equal(repoForItems(pages, [{ pageId: "c" }, { pageId: "b" }]).repo.id, "r2");
  assert.equal(repoForItems(pages, [{ pageId: "c" }, { pageId: "b" }]).mixed, true);
  assert.equal(repoForItems(pages, [{ pageId: "a" }, { pageId: "b" }]).mixed, false);
  assert.equal(repoForItems(pages, [], { fallbackId: "r2" }).repo.id, "r2");
  assert.equal(repoForItems(pages, [], { fallbackId: "gone" }).repo.id, "r1");
  assert.equal(repoForItems(pages, [{ pageId: "@self" }], { selfId: "c" }).repo.id, "r2");
  assert.equal(repoForItems([], [{ pageId: "x" }]).repo, null);
});
test("presets: linked presets keep the repository's paper, unlinked and older ones apply their own", () => {
  const cur = { ...DEFAULTS, paper: "A3", orientation: "landscape", paperColor: "#101418", margin: { top: 1, right: 2, bottom: 3, left: 4, unit: "mm" } };
  let s = withPreset(sanitizeStore(null), "Linked", { format: "md", paper: "Letter" });
  const linked = s.presets[0];
  assert.equal(linked.unlink, false);
  assert.equal(linked.options.paper, "A4"); // paper fields are not stored
  const a = applyPreset(cur, linked);
  assert.equal(a.unlink, null);
  assert.equal(a.options.format, "md");
  assert.equal(a.options.paper, "A3");
  assert.deepEqual(a.options.margin, cur.margin);
  s = withPreset(s, "Own", { paper: "Legal", paperColor: "#fff8e1" }, { unlink: true });
  const own = s.presets.find((p) => p.name === "Own");
  assert.equal(own.unlink, true);
  const b = applyPreset(cur, own);
  assert.equal(b.unlink, true);
  assert.equal(b.options.paper, "Legal");
  // the store round trip keeps the flag; an older preset (paper fields, no flag) unlinks, one without paper fields does not
  const back = sanitizeStore(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(back.presets.map((p) => p.unlink), [false, true]);
  const old = sanitizeStore({ presets: [{ id: "o1", name: "Old", options: { paper: "Letter" } }, { id: "o2", name: "Old2", options: { format: "csv" } }] });
  assert.deepEqual(old.presets.map((p) => p.unlink), [true, false]);
  assert.equal(presetUnlinks({ options: { orientation: "landscape" } }), true);
  assert.equal(presetUnlinks({ options: {} }), false);
});
