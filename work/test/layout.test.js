import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeFolderName, assignFolders, repoFolderBase, repoIdOf, repoIdOfPage, recordPath, placer, ownerOf, manifestLayout, WORKSPACE_DIR } from "../../source/app/js/layout.js";
import { parseFileName, cleanSidecar, extFor, attachmentNamer, collectFileRefs, sha256Hex, dataUrlBytes, legacyFileId, parseFileRef } from "../../source/app/js/fileMeta.js";
import { createMemoryFileStore, addFile } from "../../source/app/js/fileStore.js";

const repo = (id, title, createdAt = 1) => ({ id, type: "repo", title, createdAt });
test("sanitizeFolderName: illegal characters, dots, reserved names, length, empty", () => {
  assert.equal(sanitizeFolderName('a/b\\c:d*e?f"g<h>i|j'), "a b c d e f g h i j");
  assert.equal(sanitizeFolderName("  ..Notes.. "), "Notes");
  assert.equal(sanitizeFolderName(""), "Untitled");
  assert.equal(sanitizeFolderName("CON"), "_CON");
  assert.equal(sanitizeFolderName("_workspace"), "_workspace (repository)");
  assert.equal(sanitizeFolderName("Denotation.json"), "Denotation.json (repository)");
  assert.equal([...sanitizeFolderName("x".repeat(200))].length, 80);
  assert.equal(sanitizeFolderName("C# notes %20"), "C notes 20");
  assert.equal(sanitizeFolderName("Café"), "Café"); // NFC
});
test("assignFolders: names, clashes (case-insensitive), current owner keeps, foreign names reserved, opaque", () => {
  const named = (id, title, name, createdAt) => ({ ...repo(id, title, createdAt), name });
  // folders follow the identifier name, not the label; a repository without a valid name gets the one the migration gives it (valid names first, then lowercased ones, then derived)
  const m = assignFolders([named("aaa111", "My Repo", "my_repo", 1), named("bbb222", "Notes", undefined, 2), named("ccc333", "Notes", "Notes", 3), named("ddd444", "x", "pages", 4)]);
  assert.deepEqual([...m.values()], ["my_repo", "notes_2", "notes", "pages (repository)"]);
  assert.equal(repoFolderBase({ name: "con" }), "_con");
  assert.equal(repoFolderBase({ name: "Bad name", title: "T: x" }), "T x", "an invalid name falls back to the sanitised title");
  // names that clash (an older device) get distinct folders
  const rs = [named("aaa111", "Notes", "notes", 1), named("bbb222", "Notes", "notes", 2)];
  assert.deepEqual([...assignFolders(rs).values()], ["notes", "notes_2"]);
  // a location written with titles: a folder that differs from the name only by case is kept; any other title folder moves
  const cur = assignFolders([named("r1", "Notes", "notes", 1), named("r2", "My Repo", "my_repo", 2)], { current: new Map([["r1", "Notes"], ["r2", "My Repo"]]) });
  assert.equal(cur.get("r1"), "Notes");
  assert.equal(cur.get("r2"), "my_repo");
  // the label alone never moves a folder
  assert.equal(assignFolders([named("r1", "Renamed", "notes", 1)], { current: new Map([["r1", "notes"]]) }).get("r1"), "notes");
  // the one that already sits in the folder keeps it, even when younger (another repository's title folder)
  const m2 = assignFolders([named("aaa111", "x", "work", 1), named("ccc333", "work", "other", 3)], { current: new Map([["ccc333", "work"]]) });
  assert.equal(m2.get("aaa111"), "work (aaa111)");
  assert.equal(m2.get("ccc333"), "other");
  assert.equal(assignFolders([named("r", "Mine", "mine")], { reserved: ["Mine"] }).get("r"), "mine (r)");
  assert.deepEqual([...assignFolders(rs, { opaque: true }).values()], ["aaa111", "bbb222"]);
  // a swap of two names never hands a repository the folder another one is still in
  const swap = assignFolders([named("x1", "B", "b", 1), named("y2", "A", "a", 2)], { current: new Map([["x1", "a"], ["y2", "b"]]) });
  assert.notEqual(swap.get("x1"), "a");
  assert.notEqual(swap.get("y2"), "b");
  assert.equal(new Set([...swap.values()].map((v) => v.toLowerCase())).size, 2);
});
test("repo of a record: parent chain, rows via their database, cycles and orphans", () => {
  const pages = [repo("r1", "R"), { id: "d1", type: "doc", parentId: "r1" }, { id: "d2", type: "doc", parentId: "d1" }, { id: "db", type: "database", parentId: "d2" }, { id: "o", type: "doc", parentId: "missing" }, { id: "c1", type: "doc", parentId: "c2" }, { id: "c2", type: "doc", parentId: "c1" }];
  const byId = new Map(pages.map((p) => [p.id, p]));
  assert.equal(repoIdOfPage(byId, "d2"), "r1");
  assert.equal(repoIdOf("rows", { id: "x", dbId: "db" }, byId), "r1");
  assert.equal(repoIdOf("rows", { id: "x", dbId: "nope" }, byId), null);
  assert.equal(repoIdOfPage(byId, "o"), null);
  assert.equal(repoIdOfPage(byId, "c1"), null);
  const { folderOf } = placer(pages, new Map([["r1", "Notes"]]));
  assert.equal(folderOf("pages", pages[2]), "Notes");
  assert.equal(folderOf("pages", pages[4]), WORKSPACE_DIR);
  assert.equal(recordPath("Notes", "pages", pages[0]), "Notes/repo.json");
  assert.equal(recordPath("Notes", "rows", { id: "x" }), "Notes/rows/x.json");
});
test("ownerOf: references decide, the current place wins ties, no references = stays", () => {
  const refs = new Map([["a", new Set(["r2", "r1"])], ["b", new Set([null])], ["c", new Set(["r2"])]]);
  assert.equal(ownerOf(refs, "a"), "r1");
  assert.equal(ownerOf(refs, "a", "r2"), "r2");
  assert.equal(ownerOf(refs, "b"), null);
  assert.equal(ownerOf(refs, "c", "r1"), "r2");
  assert.equal(ownerOf(refs, "zzz", "r1"), "r1");
  assert.equal(manifestLayout({ layout: 2 }), 2);
  assert.equal(manifestLayout({ layout: "2" }), 1);
  assert.equal(manifestLayout(null), 1);
});
test("file names, sidecars (unknown fields kept), refs, attachment names", async () => {
  assert.deepEqual(parseFileName("abc.png"), { id: "abc", ext: "png", kind: "bytes" });
  assert.deepEqual(parseFileName("abc.png.json"), { id: "abc", ext: "png", kind: "sidecar" });
  assert.deepEqual(parseFileName("abc.json"), { id: "abc", ext: "json", kind: "bytes" });
  assert.equal(parseFileName("noext"), null);
  assert.equal(parseFileName("../x.png"), null);
  assert.equal(extFor("a.TAR.GZ", ""), "gz");
  assert.equal(extFor("noext", "image/webp"), "webp");
  assert.equal(extFor("x.e xe", ""), "bin");
  const sha = await sha256Hex(new Uint8Array([1, 2, 3]));
  assert.equal(sha.length, 64);
  const s = cleanSidecar({ id: "f1", name: "a\n.png", type: "IMAGE/PNG", size: 3, sha256: sha.toUpperCase(), createdAt: 5, future: { x: 1 }, __proto__: { bad: 1 }, width: -1, alt: "hi" });
  assert.equal(s.name, "a .png");
  assert.equal(s.type, "image/png");
  assert.equal(s.sha256, sha);
  assert.equal(s.ext, "png");
  assert.deepEqual(s.future, { x: 1 });
  assert.equal(s.width, undefined);
  assert.equal(s.updatedAt, 5);
  assert.equal(cleanSidecar({ id: "f1", size: 3, sha256: "nope" }), null);
  assert.equal(cleanSidecar({ id: "../x", size: 3, sha256: sha }), null);
  assert.deepEqual([...collectFileRefs({ blocks: [{ file: "file:a1", children: [{ file: "file:b2" }] }], iconFile: { file: "file:c3" }, t: "file:", u: "xfile:q" })].sort(), ["a1", "b2", "c3"]);
  assert.equal(parseFileRef("file:abc"), "abc");
  assert.equal(parseFileRef("file:a/b"), null);
  const name = attachmentNamer();
  assert.equal(name({ id: "1", name: "photo.png", ext: "png" }), "attachments/photo.png");
  assert.equal(name({ id: "2", name: "Photo.png", ext: "png" }), "attachments/Photo 2.png");
  assert.equal(name({ id: "1", name: "photo.png", ext: "png" }), "attachments/photo.png", "same id, same path");
  assert.equal(name({ id: "3", name: "../../etc/passwd", type: "text/plain" }), "attachments/etc passwd.txt");
  assert.equal(name({ id: "4", name: "CON.txt", ext: "txt" }), "attachments/_CON.txt");
  assert.equal(dataUrlBytes("data:image/png;base64,AAAA").bytes.length, 3);
  assert.equal(dataUrlBytes("data:image/svg+xml;base64,AAAA"), null);
  assert.match(legacyFileId(sha), /^img-[0-9a-f]{32}$/);
});
test("file store: put/get, details-only entries, on-demand load with checksum, change events", async () => {
  const fs = createMemoryFileStore();
  const events = [];
  fs.onChange((ids) => events.push(ids));
  const meta = await addFile(fs, { id: "f1", bytes: new Uint8Array([9, 8, 7]), name: "x.bin", type: "application/octet-stream" });
  assert.equal(meta.size, 3);
  assert.deepEqual([...(await fs.getBytes("f1"))], [9, 8, 7]);
  const other = createMemoryFileStore();
  await other.putMeta(meta);
  assert.equal(await other.getBytes("f1"), null);
  assert.equal(await other.load("f1"), null, "no source");
  other.setLoader(async () => new Uint8Array([9, 8, 7]));
  assert.deepEqual([...(await other.load("f1"))], [9, 8, 7]);
  assert.equal(await other.hasBytes("f1"), true);
  const bad = createMemoryFileStore();
  await bad.putMeta(meta);
  bad.setLoader(async () => new Uint8Array([1, 1, 1]));
  await assert.rejects(bad.load("f1"), /checksum/);
  assert.equal(await bad.hasBytes("f1"), false);
  await assert.rejects(fs.put({ ...meta }, new Uint8Array(2)), /size/);
  // a different checksum in new details drops the stale bytes
  await fs.putMeta({ ...meta, sha256: "0".repeat(64) });
  assert.equal(await fs.hasBytes("f1"), false);
  assert.ok(events.length >= 2);
});
