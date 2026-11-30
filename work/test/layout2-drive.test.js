// Layout v2 and files over Google Drive (fake Drive): nested folders, resumable uploads, the 25 MB limit, migration.
import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../../source/app/js/config.js";
import { gdriveProvider } from "../../source/app/js/adapters/gdrive.js";
import { onCloudWarning } from "../../source/app/js/adapters/oauth.js";
import { memoryHandles, createLocationRegistry } from "../../source/app/js/adapters/locations.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createFolderAdapter } from "../../source/app/js/adapters/folder.js";
import { createMemoryFileStore, addFile } from "../../source/app/js/fileStore.js";
import { makeFetch, fakeDrive } from "./fixtures/cloud-fakes.js";

config.oauth.google.clientId = "google-client-id-123.apps.googleusercontent.com";
const ROOT = "Denotation";
const TK = "tok:google:0123456789abcdef0123";
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
};
async function driveDevice(drive) {
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: "https://www.googleapis.com/auth/drive.file", account: { id: "perm-1", hint: "" } });
  const fetch = makeFetch(drive);
  const p = gdriveProvider({ cloud: "gdrive", v: 1, tokenKey: TK, folder: ROOT, space: "drive", account: { id: "perm-1", hint: "" } }, { fetch, handles, sleep: async () => {}, silent: false });
  return { p, handles, fetch };
}
const T0 = 1_700_000_000_000;
const repo = (id, title) => ({ id, type: "repo", title, parentId: null, name: title.toLowerCase(), createdAt: T0, updatedAt: T0, blocks: [] });
const doc = (id, title, parentId, extra = {}) => ({ id, type: "doc", title, parentId, createdAt: T0, updatedAt: T0, blocks: [], ...extra });
const bytes = (n, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);
const adapterFor = (cache, dev, files) => createFolderAdapter(cache, { storage: memStorage(), registry: createLocationRegistry({ storage: memStorage(), handles: dev.handles }), mergeOnFocus: false, cooldownMs: 0, pollMs: 0, files });
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

test("provider: nested folders, byte round trip, resumable pieces, size, removeDir only when empty", async () => {
  const drive = fakeDrive();
  const { p } = await driveDevice(drive);
  await p.writeText("My Repo/pages/a.json", '{"x":1}');
  assert.equal(await p.readText("My Repo/pages/a.json"), '{"x":1}');
  assert.deepEqual((await p.list("My Repo")).map((e) => e.name + ":" + e.kind), ["pages:directory"]);
  assert.deepEqual((await p.list("")).map((e) => e.name), ["My Repo"]);
  const small = bytes(1000);
  await p.writeBytes("My Repo/files/s.bin", small, "application/octet-stream");
  assert.ok(same(await p.readBytes("My Repo/files/s.bin"), small));
  assert.equal(await p.size("My Repo/files/s.bin"), 1000);
  const big = bytes(9 * 1048576 + 5, 7); // two pieces
  const uploadsBefore = drive.stats.update;
  await p.writeBytes("My Repo/files/big.bin", big, "application/octet-stream");
  assert.equal(drive.stats.update - uploadsBefore, 1);
  assert.ok(same(await p.readBytes("My Repo/files/big.bin"), big));
  // replacing keeps one file
  await p.writeBytes("My Repo/files/s.bin", bytes(10), "application/octet-stream");
  assert.equal((await p.list("My Repo/files")).filter((e) => e.name === "s.bin").length, 1);
  assert.equal(await p.size("My Repo/files/s.bin"), 10);
  // removeDir: not while it holds something
  await p.removeDir("My Repo/pages");
  assert.ok((await p.list("My Repo")).some((e) => e.name === "pages"), "non-empty folder kept");
  await p.remove("My Repo/pages/a.json");
  await p.removeDir("My Repo/pages");
  assert.equal((await p.list("My Repo")).some((e) => e.name === "pages"), false);
});

test("provider: a broken piece asks the session how much arrived and carries on", async () => {
  const drive = fakeDrive();
  const { p } = await driveDevice(drive);
  const big = bytes(17 * 1048576, 3); // three pieces
  let hits = 0;
  drive.failNext((u, init) => (init.method === "PUT" && /bytes 8388608-/.test(init.headers?.["Content-Range"] ?? "") ? ++hits <= 6 : false), 500, {}, 6);
  await p.writeBytes("R/files/big.bin", big, "application/octet-stream");
  assert.ok(same(await p.readBytes("R/files/big.bin"), big));
});

test("provider: over 25 MB is refused before any request, with a warning", async () => {
  const drive = fakeDrive();
  const { p, fetch } = await driveDevice(drive);
  const warnings = [];
  const off = onCloudWarning((w) => warnings.push(w));
  const before = fetch.calls.length;
  await assert.rejects(p.writeBytes("R/files/huge.bin", new Uint8Array(25 * 1048576 + 1)), (e) => e.code === "too-large");
  off();
  assert.equal(fetch.calls.length, before);
  assert.equal(warnings[0].type, "too-large");
});

test("sync over Drive: a flat Drive folder is migrated, files are sent once by checksum, big ones stay local with a warning", async () => {
  const drive = fakeDrive();
  drive.put(ROOT, "denotation.json", JSON.stringify({ app: "denotation", format: "json", version: 1 }));
  drive.put(ROOT, "pages/r1.json", JSON.stringify(repo("r1", "Notes")));
  drive.put(ROOT, "pages/d1.json", JSON.stringify(doc("d1", "Intro", "r1")));
  const one = await driveDevice(drive);
  const cache = createMemoryAdapter();
  const files = createMemoryFileStore();
  await addFile(files, { id: "small", bytes: bytes(5000), name: "a.png", type: "image/png" });
  await addFile(files, { id: "huge", bytes: bytes(26 * 1048576), name: "movie.mp4", type: "video/mp4" });
  await cache.set("pages", "d1", doc("d1", "Intro", "r1", { blocks: [{ id: "b", type: "image", src: "data:image/png;base64,AAAA", file: "file:small" }, { id: "c", type: "image", src: "data:image/png;base64,AAAA", file: "file:huge" }] }));
  const warnings = [];
  const off = onCloudWarning((w) => warnings.push(w));
  const fs = adapterFor(cache, one, files);
  await fs.connect(one.p);
  off();
  const tree = drive.tree(ROOT);
  assert.equal(JSON.parse(tree["denotation.json"]).layout, 2);
  assert.equal(JSON.parse(tree["Notes/repo.json"]).id, "r1");
  assert.ok(tree["Notes/pages/d1.json"], JSON.stringify(tree["Notes/pages/d1.json"]));
  assert.equal(tree["pages/d1.json"], undefined, "the flat copy is gone (trashed)");
  assert.ok(same(drive.read(ROOT, "Notes/files/small.png"), bytes(5000)));
  assert.equal(JSON.parse(tree["Notes/files/small.png.json"]).name, "a.png");
  assert.equal(tree["Notes/files/huge.mp4"], undefined);
  assert.equal(tree["Notes/files/huge.mp4.json"], undefined, "no sidecar without bytes");
  assert.ok(warnings.some((w) => w.type === "too-large" && w.size === 26 * 1048576));
  assert.ok(await files.hasBytes("huge"), "kept in this browser");
  // nothing is sent twice
  const calls = drive.stats.upload + drive.stats.update;
  await fs.syncNow();
  await fs.syncNow();
  assert.equal(drive.stats.upload + drive.stats.update - calls <= 2, true, "only the manifest stamp");
  // a second device sees the sidecar and loads the bytes on demand
  const two = await driveDevice(drive);
  const files2 = createMemoryFileStore();
  const fs2 = adapterFor(createMemoryAdapter(), two, files2);
  await fs2.connect(two.p);
  assert.equal((await files2.getMeta("small")).name, "a.png");
  assert.ok(same(await files2.load("small"), bytes(5000)));
});
