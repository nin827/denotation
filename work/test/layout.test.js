import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeFolderName, assignFolders, repoIdOf, repoIdOfPage, recordPath, placer, ownerOf, manifestLayout, WORKSPACE_DIR } from "../../source/app/js/layout.js";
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
test("assignFolders: titles, clashes (case-insensitive), current owner keeps, foreign names reserved, opaque", () => {
  const rs = [repo("aaa111", "Notes", 1), repo("bbb222", "notes", 2), repo("ccc333", "Notes", 3)];
  const m = assignFolders(rs);
  assert.deepEqual([...m.values()], ["Notes", "notes (bbb222)", "Notes (ccc333)"]);
  // the one that already sits in the folder keeps it, even when younger
  const m2 = assignFolders(rs, { current: new Map([["ccc333", "Notes"]]) });
  assert.equal(m2.get("ccc333"), "Notes");
  assert.equal(m2.get("aaa111"), "Notes (aaa111)");
  assert.equal(assignFolders([repo("r", "Mine")], { reserved: ["mine"] }).get("r"), "Mine (r)");
  assert.deepEqual([...assignFolders(rs, { opaque: true }).values()], ["aaa111", "bbb222", "ccc333"]);
  // a title swap never hands a repository the folder another one is still in
  const swap = assignFolders([repo("x1", "B", 1), repo("y2", "A", 2)], { current: new Map([["x1", "A"], ["y2", "B"]]) });
  assert.notEqual(swap.get("x1"), "A");
  assert.notEqual(swap.get("y2"), "B");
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
