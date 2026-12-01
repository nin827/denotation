import { test } from "node:test";
import assert from "node:assert/strict";
import { rangeIds, pruneSelection, topLevel, commonTargets, pagesLabel, selectionInfo, batchLabel, skippedNote } from "../../source/app/js/pageSelect.js";

test("rangeIds runs either way and falls back", () => {
  const o = ["a", "b", "c", "d"];
  assert.deepEqual(rangeIds(o, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(o, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(o, "c", "c"), ["c"]);
  assert.deepEqual(rangeIds(o, "zz", "c"), ["c"]);
  assert.deepEqual(rangeIds(o, "a", "zz"), []);
});

test("pruneSelection drops vanished ids", () => {
  assert.deepEqual(pruneSelection(new Set(["a", "x", "b"]), ["b", "a"]), ["a", "b"]);
});

test("topLevel skips pages under a selected page", () => {
  const pages = [{ id: "a", parentId: null }, { id: "b", parentId: "a" }, { id: "c", parentId: "b" }, { id: "d", parentId: null }];
  assert.deepEqual(topLevel(pages, ["a", "c", "d"]).map((p) => p.id), ["a", "d"]);
  assert.deepEqual(topLevel(pages, ["c"]).map((p) => p.id), ["c"]);
  assert.deepEqual(topLevel(pages, ["nope"]), []);
});

test("topLevel survives a parent cycle", () => {
  const pages = [{ id: "a", parentId: "b" }, { id: "b", parentId: "a" }];
  assert.doesNotThrow(() => topLevel(pages, ["a"]));
});

test("commonTargets is the intersection", () => {
  const t = { 1: [{ id: "x" }, { id: "y" }], 2: [{ id: "y" }, { id: "z" }] };
  assert.deepEqual(commonTargets([{ id: 1 }, { id: 2 }], (p) => t[p.id]).map((x) => x.id), ["y"]);
  assert.deepEqual(commonTargets([], () => []), []);
});

test("pagesLabel pluralises", () => {
  assert.equal(pagesLabel(1), "1 page");
  assert.equal(pagesLabel(3), "3 pages");
});

test("selectionInfo counts folded sub-pages and skipped repositories so the bar and the confirm agree", () => {
  const pages = [{ id: "r", type: "repo" }, { id: "a", type: "doc", parentId: "r" }, { id: "b", type: "doc", parentId: "a" }, { id: "c", type: "doc", parentId: "r" }];
  const j = selectionInfo(pages, ["a", "b", "c"]);
  assert.equal(j.list.length, 2);
  assert.equal(j.subs, 1);
  assert.equal(j.repos, 0);
  assert.equal(batchLabel(j), "2 pages and 1 sub-page");
  const k = selectionInfo([...pages, { id: "x", type: "doc", parentId: null }], ["r", "x"]);
  assert.equal(k.repos, 1);
  assert.equal(k.list.length, 1);
  assert.equal(skippedNote(k.repos), " (1 repository is skipped)");
  assert.equal(skippedNote(0), "");
});
