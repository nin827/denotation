// Layout v2 (ticket 029): one folder per repository, files/ with sidecars, migration from the flat layout.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createFolderAdapter } from "../../source/app/js/adapters/folder.js";
import { createLocationRegistry, memoryHandles } from "../../source/app/js/adapters/locations.js";
import { createMemoryFileStore, addFile } from "../../source/app/js/fileStore.js";
import { fakeFs } from "./fixtures/fake-fs.js";
import { stableJson } from "../../source/app/js/sync.js";

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
};
const T0 = 1_700_000_000_000;
const repo = (id, title, extra = {}) => ({ id, type: "repo", title, parentId: null, name: title.toLowerCase().replace(/\W+/g, "_"), createdAt: T0 + 1, updatedAt: T0 + 1, blocks: [], ...extra });
const doc = (id, title, parentId, extra = {}) => ({ id, type: "doc", title, parentId, createdAt: T0 + 2, updatedAt: T0 + 2, blocks: [], ...extra });
const db = (id, title, parentId) => ({ id, type: "database", title, parentId, createdAt: T0 + 2, updatedAt: T0 + 2, blocks: [], columns: [{ id: "c1", name: "name", type: "text" }], views: [] });
const row = (id, dbId, extra = {}) => ({ id, dbId, values: { c1: id }, createdAt: T0 + 3, updatedAt: T0 + 3, ...extra });
const json = (r) => JSON.stringify(r, null, 2);

/** An adapter on its own memory cache and file store. */
function device(opts = {}) {
  const cache = createMemoryAdapter();
  const files = opts.files === null ? null : createMemoryFileStore();
  const storage = memStorage();
  const adapter = createFolderAdapter(cache, { storage, registry: createLocationRegistry({ storage, handles: memoryHandles() }), mergeOnFocus: false, cooldownMs: 0, pollMs: 0, files, ...opts });
  return { cache, files, adapter };
}
const seedFlat = (dir, { pages = [], rows = [], tombs = [] } = {}) => {
  dir.put("denotation.json", JSON.stringify({ app: "denotation", format: "json", version: 1, exportedAt: "2026-01-01T00:00:00.000Z" }));
  for (const p of pages) dir.put(`pages/${p.id}.json`, json(p));
  for (const r of rows) dir.put(`rows/${r.id}.json`, json(r));
  for (const t of tombs) dir.put(`tombstones/${t.id}.json`, json(t));
};
const readJson = (dir, path) => JSON.parse(dir.read(path));
const manifest = (dir) => readJson(dir, "denotation.json");

const WORKSPACE = {
  pages: [repo("r1", "Notes"), repo("r2", "Work: Plans/2026"), doc("d1", "Intro", "r1"), doc("d2", "Sub", "d1"), db("db1", "Tasks", "r2"), doc("loose", "Loose page", null)],
  rows: [row("row1", "db1"), row("row2", "db1")],
  tombs: [{ id: "gone", collection: "pages", deletedAt: Date.now() - 1000 }]
};

// ---------- migration ----------
test("a flat location moves to one folder per repository on the first sync; the old files go last", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  dir.put("pages/notes.txt", "mine");
  dir.put("pages/broken.json", "{not json");
  dir.put("Photos/cat.jpg", "jpeg");
  const { adapter, cache } = device();
  await adapter.connect(dir);
  assert.equal(manifest(dir).layout, 2);
  // layout
  assert.deepEqual(readJson(dir, "notes/repo.json").id, "r1");
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Intro");
  assert.equal(readJson(dir, "notes/pages/d2.json").parentId, "d1");
  assert.equal(readJson(dir, "work_plans_2026/repo.json").id, "r2", "illegal characters in the title are replaced");
  assert.equal(readJson(dir, "work_plans_2026/pages/db1.json").type, "database");
  assert.equal(readJson(dir, "work_plans_2026/rows/row1.json").dbId, "db1");
  assert.equal(readJson(dir, "_workspace/pages/loose.json").title, "Loose page");
  assert.equal(readJson(dir, "_workspace/tombstones/gone.json").collection, "pages");
  // the old flat records are gone; what is not ours is untouched
  for (const id of ["r1", "r2", "d1", "d2", "db1", "loose"]) assert.equal(dir.exists(`pages/${id}.json`), false, id);
  assert.equal(dir.exists("rows/row1.json"), false);
  assert.equal(dir.exists("tombstones/gone.json"), false);
  assert.equal(dir.read("pages/notes.txt"), "mine");
  assert.equal(dir.read("pages/broken.json"), "{not json");
  assert.equal(dir.read("Photos/cat.jpg"), "jpeg");
  // the browser copy holds every record, unchanged
  assert.equal((await cache.list("pages")).length, 6);
  assert.equal((await cache.list("rows")).length, 2);
  assert.equal(stableJson(await cache.get("pages", "d1")), stableJson(WORKSPACE.pages[2]));
  // the repository pages are only in repo.json (not also in pages/)
  assert.equal(dir.exists("notes/pages/r1.json"), false);
});

test("a second sync changes nothing (no writes) once the location is in layout 2", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  const { adapter } = device();
  await adapter.connect(dir);
  const writes = dir.stats.writes;
  const removes = dir.stats.removes;
  await adapter.syncNow();
  assert.equal(dir.stats.writes - writes <= 1, true, "at most the manifest stamp");
  assert.equal(dir.stats.removes, removes);
});

test("migration interrupted by a failing disk keeps every flat file; a retry finishes it with nothing lost", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  const before = dir.files().filter((f) => f.startsWith("pages/") || f.startsWith("rows/") || f.startsWith("tombstones/"));
  let n = 0;
  dir.hooks.beforeWrite = (path) => {
    if (path.startsWith("notes/") || path.startsWith("Work")) {
      if (++n === 3) throw Object.assign(new Error("disk full"), { name: "QuotaExceededError" });
    }
  };
  const { adapter } = device();
  await assert.rejects(adapter.connect(dir), /disk full/);
  assert.equal(manifest(dir).layout, undefined, "the location is still layout 1");
  for (const f of before) assert.ok(dir.exists(f), `${f} is still there`);
  dir.hooks.beforeWrite = null;
  await adapter.syncNow();
  assert.equal(manifest(dir).layout, 2);
  for (const f of before) assert.equal(dir.exists(f), false, `${f} moved`);
  assert.equal(readJson(dir, "notes/pages/d2.json").title, "Sub");
  assert.equal(readJson(dir, "work_plans_2026/rows/row2.json").id, "row2");
});

test("interrupted after the manifest says layout 2 but before the old files are removed: strays are absorbed, nothing lost", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  let armed = true;
  dir.hooks.beforeRemove = (path) => {
    if (armed && /^(pages|rows|tombstones)\//.test(path)) throw new Error("connection lost");
  };
  const { adapter, cache } = device();
  await assert.rejects(adapter.connect(dir), /connection lost/);
  assert.equal(manifest(dir).layout, 2, "the new layout was verified and stamped first");
  assert.ok(dir.exists("pages/d1.json"), "the old copy is still there");
  armed = false;
  await adapter.syncNow();
  assert.equal(dir.exists("pages/d1.json"), false);
  assert.equal((await cache.list("pages")).length, 6);
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Intro");
});

test("migration verifies what it wrote: a silently damaged write aborts it and the flat files stay", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  dir.hooks.beforeWrite = (path, data) => (path === "notes/pages/d2.json" ? new TextEncoder().encode('{"id":"d2","type":"doc"}') : undefined);
  const { adapter } = device();
  await assert.rejects(adapter.connect(dir), /check failed/);
  assert.equal(manifest(dir).layout, undefined);
  assert.ok(dir.exists("pages/d2.json"));
  assert.ok(dir.exists("pages/d1.json"));
});

test("a flat copy newer than the one in the repository folder wins when the migration is run again", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, { pages: [repo("r1", "Notes"), doc("d1", "Old title", "r1")] });
  dir.put("notes/repo.json", json(repo("r1", "Notes")));
  dir.put("notes/pages/d1.json", json(doc("d1", "Old title", "r1", { updatedAt: T0 + 10 })));
  dir.put("pages/d1.json", json(doc("d1", "Newer title", "r1", { updatedAt: T0 + 20 })));
  const { adapter } = device({});
  await adapter.connect(dir);
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Newer title");
  assert.equal(dir.exists("pages/d1.json"), false);
});

test("an empty new location starts in layout 2", async () => {
  const dir = fakeFs("Vault");
  const { adapter, cache } = device();
  await cache.set("pages", "r1", repo("r1", "Notes"));
  await cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await cache.set("pages", "x", doc("x", "Loose", null));
  await adapter.connect(dir);
  assert.equal(manifest(dir).layout, 2);
  assert.equal(readJson(dir, "notes/repo.json").title, "Notes");
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Intro");
  assert.equal(readJson(dir, "_workspace/pages/x.json").title, "Loose");
  assert.equal(dir.exists("pages"), false, "no flat folders are created");
});

test("a location written by a newer layout is never written", async () => {
  const dir = fakeFs("Vault");
  dir.put("denotation.json", JSON.stringify({ app: "denotation", format: "json", version: 1, layout: 3 }));
  dir.put("future/repo.json", json(repo("r9", "Future")));
  const { adapter, cache } = device();
  await cache.set("pages", "d1", doc("d1", "Mine", null));
  const files = dir.files();
  const before = dir.stats.writes;
  await assert.rejects(adapter.connect(dir), (e) => e.code === "newer-layout");
  assert.equal(adapter.status().state, "error");
  assert.deepEqual(dir.files(), files);
  assert.equal(dir.stats.writes, before);
});

// ---------- placement, renames and moves ----------
test("renaming a repository renames its folder; moving a page moves its subtree; old folders disappear", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  const { adapter, cache } = device();
  await adapter.connect(dir);
  // rename Notes -> Journal
  const r1 = await cache.get("pages", "r1");
  await adapter.set("pages", "r1", { ...r1, title: "Journal", name: "journal", updatedAt: T0 + 100 });
  await adapter.syncNow();
  assert.equal(readJson(dir, "journal/repo.json").title, "Journal");
  assert.equal(readJson(dir, "journal/pages/d1.json").title, "Intro");
  assert.equal(readJson(dir, "journal/pages/d2.json").parentId, "d1");
  assert.equal(dir.exists("notes/repo.json"), false);
  assert.equal(dir.dirs().includes("notes"), false, "the empty old folder is removed");
  // move d1 (and so d2) to the other repository
  const d1 = await cache.get("pages", "d1");
  await adapter.set("pages", "d1", { ...d1, parentId: "r2", updatedAt: T0 + 200 });
  await adapter.syncNow();
  assert.equal(readJson(dir, "work_plans_2026/pages/d1.json").parentId, "r2");
  assert.equal(readJson(dir, "work_plans_2026/pages/d2.json").title, "Sub", "the sub-page followed without being edited");
  assert.equal(dir.exists("journal/pages/d1.json"), false);
  assert.equal(dir.exists("journal/pages/d2.json"), false);
});

test("repositories whose names clash get distinct folders; swapping two names never overwrites a repo.json", async () => {
  const dir = fakeFs("Vault");
  dir.put("beta/readme.txt", "my own folder"); // not a repository: its name is taken
  const { adapter, cache } = device();
  await cache.set("pages", "aaa111", repo("aaa111", "Alpha", { createdAt: T0 + 1, name: "alpha" }));
  await cache.set("pages", "bbb222", repo("bbb222", "Beta", { createdAt: T0 + 2, name: "beta" }));
  await cache.set("pages", "ccc333", repo("ccc333", "alpha", { createdAt: T0 + 3, name: "alpha" })); // a duplicate name (an older device)
  await adapter.connect(dir);
  assert.equal(readJson(dir, "alpha/repo.json").id, "aaa111");
  assert.equal(readJson(dir, "alpha_2/repo.json").id, "ccc333", "a duplicate name gets the name the migration gives it");
  assert.equal(readJson(dir, "beta (bbb222)/repo.json").id, "bbb222", "a folder that is not a repository is never used");
  assert.equal(dir.read("beta/readme.txt"), "my own folder");
  // swap the names alpha <-> alpha_2 (through a free name, as the app's unique-name rule requires)
  const set = async (id, name, at) => adapter.set("pages", id, { ...(await cache.get("pages", id)), name, updatedAt: at });
  await set("aaa111", "tmp", T0 + 50);
  await set("ccc333", "alpha", T0 + 51);
  await set("aaa111", "alpha_2", T0 + 52);
  await adapter.syncNow();
  await adapter.syncNow();
  const seen = new Set();
  for (const f of dir.files().filter((x) => x.endsWith("/repo.json"))) seen.add(readJson(dir, f).id);
  assert.deepEqual([...seen].sort(), ["aaa111", "bbb222", "ccc333"], "all three repositories survive");
  assert.equal(readJson(dir, "alpha/repo.json").id, "ccc333");
  assert.equal(readJson(dir, "alpha_2/repo.json").id, "aaa111");
});

test("renaming a repository's label never moves its folder; changing its name does", async () => {
  const dir = fakeFs("Vault");
  const { adapter, cache } = device();
  await cache.set("pages", "r1", repo("r1", "Notes"));
  await cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await adapter.connect(dir);
  assert.equal(readJson(dir, "notes/repo.json").id, "r1");
  await adapter.set("pages", "r1", { ...(await cache.get("pages", "r1")), title: "My Journal", updatedAt: T0 + 50 });
  await adapter.syncNow();
  assert.equal(readJson(dir, "notes/repo.json").title, "My Journal");
  assert.ok(dir.exists("notes/pages/d1.json"));
  assert.deepEqual(dir.dirs().filter((d) => !d.includes("/") && !d.startsWith("_")), ["notes"], "no new folder");
  await adapter.set("pages", "r1", { ...(await cache.get("pages", "r1")), name: "journal", updatedAt: T0 + 60 });
  await adapter.syncNow();
  await adapter.syncNow();
  assert.equal(readJson(dir, "journal/repo.json").name, "journal");
  assert.equal(readJson(dir, "journal/pages/d1.json").title, "Intro");
  assert.equal(dir.exists("notes"), false, "the old folder is removed once empty");
});

test("a repository folder is found by the id in repo.json, not by its name", async () => {
  const dir = fakeFs("Vault");
  const { adapter, cache } = device();
  await cache.set("pages", "r1", repo("r1", "Notes"));
  await cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await adapter.connect(dir);
  // the user renames the folder by hand in the file manager
  const files = dir.files().filter((f) => f.startsWith("notes/"));
  for (const f of files) dir.put(f.replace("notes/", "My notes/"), dir.read(f));
  for (const f of files) dir.remove(f);
  const other = device();
  await other.adapter.connect(dir);
  assert.equal((await other.cache.get("pages", "d1")).title, "Intro", "found under its new folder name");
  // and the next sync gives the folder its name again
  await other.adapter.syncNow();
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Intro");
  assert.equal(dir.exists("My notes/repo.json"), false);
});

test("folders that are not repositories are left alone and their names are not taken", async () => {
  const dir = fakeFs("Vault");
  dir.put("notes/readme.txt", "my own folder");
  const { adapter, cache } = device();
  await cache.set("pages", "r1", repo("r1", "Notes"));
  await adapter.connect(dir);
  assert.equal(dir.read("notes/readme.txt"), "my own folder");
  assert.equal(readJson(dir, "notes (r1)/repo.json").id, "r1");
});

test("a deleted row's tombstone sits next to where the row was; another device drops its copy", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  const a = device();
  await a.adapter.connect(dir);
  const b = device();
  await b.adapter.connect(dir);
  await a.adapter.remove("rows", "row1");
  await a.adapter.syncNow();
  assert.equal(dir.exists("work_plans_2026/rows/row1.json"), false);
  assert.equal(readJson(dir, "work_plans_2026/tombstones/row1.json").collection, "rows");
  await b.adapter.syncNow();
  assert.equal(await b.cache.get("rows", "row1"), null);
  assert.ok(await b.cache.get("rows", "row2"));
});

test("an older app writing flat files into a layout-2 location is absorbed on the next sync", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  const a = device();
  await a.adapter.connect(dir);
  // an old version (no layout check) pushes an edit and a new page the flat way
  dir.put("pages/d1.json", json(doc("d1", "Edited by an old version", "r1", { updatedAt: T0 + 500 })));
  dir.put("pages/fresh.json", json(doc("fresh", "Fresh", "r1", { updatedAt: T0 + 501 })));
  await a.adapter.syncNow();
  assert.equal((await a.cache.get("pages", "d1")).title, "Edited by an old version");
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Edited by an old version");
  assert.equal(readJson(dir, "notes/pages/fresh.json").title, "Fresh");
  assert.equal(dir.exists("pages/d1.json"), false);
  assert.equal(dir.exists("pages/fresh.json"), false);
});

test("autoPush writes edits into the right folder and a moved page triggers a full merge for its subtree", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  const a = device();
  await a.adapter.connect(dir);
  await a.adapter.set("pages", "d2", { ...(await a.cache.get("pages", "d2")), title: "Sub edited", updatedAt: T0 + 300 });
  await a.adapter.pushNow();
  assert.equal(readJson(dir, "notes/pages/d2.json").title, "Sub edited");
  const d1 = await a.cache.get("pages", "d1");
  await a.adapter.set("pages", "d1", { ...d1, parentId: "r2", updatedAt: T0 + 400 });
  await a.adapter.pushNow();
  assert.equal(readJson(dir, "work_plans_2026/pages/d1.json").parentId, "r2");
  assert.equal(dir.exists("notes/pages/d1.json"), false);
  assert.equal(readJson(dir, "work_plans_2026/pages/d2.json").title, "Sub edited", "the sub-page moved with it");
  // a new repository gets its folder (repo.json first)
  await a.adapter.set("pages", "r3", repo("r3", "Fresh repo", { createdAt: T0 + 600, updatedAt: T0 + 600 }));
  await a.adapter.set("pages", "n1", doc("n1", "In the new repo", "r3", { updatedAt: T0 + 601 }));
  await a.adapter.pushNow();
  assert.equal(readJson(dir, "fresh_repo/repo.json").id, "r3");
  assert.equal(readJson(dir, "fresh_repo/pages/n1.json").title, "In the new repo");
});

// ---------- files ----------
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3, 4, 5, 6, 7, 8]);
const imgBlock = (fileId) => ({ id: `b-${fileId}`, type: "image", src: "data:image/png;base64,AAAA", caption: "", file: `file:${fileId}` });

test("an uploaded original is stored in the repository's files/ with a sidecar; unchanged files are never sent again", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Pics", "r1", { blocks: [imgBlock("f1")] }));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "Holiday photo.PNG", type: "image/png", width: 4, height: 6, alt: "A photo" });
  await a.adapter.connect(dir);
  assert.deepEqual([...dir.readBytes("notes/files/f1.png")], [...PNG]);
  const side = readJson(dir, "notes/files/f1.png.json");
  assert.equal(side.name, "Holiday photo.PNG");
  assert.equal(side.type, "image/png");
  assert.equal(side.size, PNG.length);
  assert.match(side.sha256, /^[0-9a-f]{64}$/);
  assert.equal(side.alt, "A photo");
  const bytesWritten = dir.stats.bytesWritten;
  const writes = dir.stats.writes;
  await a.adapter.syncNow();
  await a.adapter.syncNow();
  assert.equal(dir.stats.bytesWritten - bytesWritten < 400, true, "only the manifest stamp may be written again");
  assert.equal(dir.stats.writes - writes <= 2, true);
  // editing the caption sends the sidecar, not the bytes
  await a.files.update("f1", { caption: "Beach" }, T0 + 9_000_000_000);
  const before = dir.stats.bytesWritten;
  await a.adapter.syncNow();
  assert.equal(readJson(dir, "notes/files/f1.png.json").caption, "Beach");
  assert.equal(dir.stats.bytesWritten - before < 1500, true, "the original was not re-sent");
});

test("another device gets the sidecar at once and the bytes on demand, checked against the checksum", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Pics", "r1", { blocks: [imgBlock("f1")] }));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "p.png", type: "image/png" });
  await a.adapter.connect(dir);
  const b = device();
  await b.adapter.connect(dir);
  const meta = await b.files.getMeta("f1");
  assert.equal(meta.name, "p.png");
  assert.equal(await b.files.hasBytes("f1"), false, "not downloaded yet");
  assert.deepEqual([...(await b.files.load("f1"))], [...PNG]);
  assert.equal(await b.files.hasBytes("f1"), true, "kept after the first load");
  // a damaged original is refused
  dir.put("notes/files/f1.png", new Uint8Array([1, 2, 3]));
  const c = device();
  await c.adapter.connect(dir);
  await assert.rejects(c.files.load("f1"), /checksum|match/);
});

test("moving a page to another repository moves its file", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "r2", repo("r2", "Work", { createdAt: T0 + 2 }));
  await a.cache.set("pages", "d1", doc("d1", "Pics", "r1", { blocks: [imgBlock("f1")] }));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "p.png", type: "image/png" });
  await a.adapter.connect(dir);
  assert.ok(dir.exists("notes/files/f1.png"));
  await a.adapter.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), parentId: "r2", updatedAt: T0 + 700 });
  await a.adapter.syncNow();
  assert.deepEqual([...dir.readBytes("work/files/f1.png")], [...PNG]);
  assert.ok(dir.exists("work/files/f1.png.json"));
  assert.equal(dir.exists("notes/files/f1.png"), false);
  assert.equal(dir.exists("notes/files/f1.png.json"), false);
});

test("an unreferenced file stays where it is; a repository rename moves it with the repository", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await addFile(a.files, { id: "orphan", bytes: PNG, name: "o.png", type: "image/png" });
  await a.cache.set("pages", "d1", doc("d1", "Pics", "r1", { blocks: [imgBlock("orphan")] }));
  await a.adapter.connect(dir);
  await a.adapter.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), blocks: [], updatedAt: T0 + 5000 });
  await a.adapter.syncNow();
  assert.ok(dir.exists("notes/files/orphan.png"), "nothing is deleted when the last reference goes");
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Renamed", name: "renamed", updatedAt: T0 + 6000 });
  await a.adapter.syncNow();
  assert.ok(dir.exists("renamed/files/orphan.png"));
  assert.equal(dir.exists("notes/files/orphan.png"), false);
});

test("files without a place to live (no IndexedDB, no file store) are simply not synced", async () => {
  const dir = fakeFs("Vault");
  const a = device({ files: null });
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.adapter.connect(dir);
  assert.ok(dir.exists("notes/repo.json"));
  assert.equal(dir.files().some((f) => f.includes("/files/")), false);
});

test("an embedded picture gets a file with a deterministic id, the preview stays, updatedAt is unchanged, and it syncs", async () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const dir = fakeFs("Vault");
  seedFlat(dir, { pages: [repo("r1", "Notes"), doc("d1", "Pics", "r1", { blocks: [{ id: "b1", type: "image", src: png, caption: "x" }], iconFile: { src: png, name: "logo.svg", size: 999, width: 40, height: 40, type: "image/svg+xml" } })] });
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", JSON.parse(dir.read("pages/d1.json")));
  await a.adapter.connect(dir);
  const d1 = await a.cache.get("pages", "d1");
  assert.match(d1.blocks[0].file, /^file:img-[0-9a-f]{32}$/);
  assert.equal(d1.blocks[0].src, png, "the preview is kept");
  assert.equal(d1.updatedAt, T0 + 2, "linking does not touch the edit time");
  assert.equal(d1.iconFile.file, d1.blocks[0].file, "the same picture is stored once");
  const id = d1.blocks[0].file.slice(5);
  assert.ok(dir.exists(`notes/files/${id}.png`));
  const side = readJson(dir, `notes/files/${id}.png.json`);
  assert.equal(side.legacy, true);
  // a second device ends with the same ids
  const b = device();
  await b.adapter.connect(dir);
  assert.equal((await b.cache.get("pages", "d1")).blocks[0].file, d1.blocks[0].file);
});

// ---------- encryption ----------
import { createKeyFile, createKeyring, isEnvelope, isSealedBytes, openBytes, decryptText } from "../../source/app/js/crypto.js";
const FASTK = 1000;
async function encSetup() {
  const storage = memStorage();
  const keyring = createKeyring({ storage });
  const { file, dek } = await createKeyFile({ pin: "1234", iterations: FASTK });
  keyring.adopt(dek, file);
  return { storage, keyring, dek, file };
}
const encDevice = (enc, extra = {}) => {
  const cache = createMemoryAdapter();
  const files = createMemoryFileStore();
  const adapter = createFolderAdapter(cache, { storage: enc.storage, keyring: enc.keyring, registry: createLocationRegistry({ storage: memStorage(), handles: memoryHandles() }), mergeOnFocus: false, cooldownMs: 0, pollMs: 0, files, ...extra });
  return { cache, files, adapter };
};
const allText = (dir) => dir.files().map((f) => `${f}\n${new TextDecoder("latin1").decode(dir.readBytes(f))}`).join("\n");

test("encrypted location in layout 2: folders are named by id (no titles), records, sidecars and originals are encrypted", async () => {
  const enc = await encSetup();
  const dir = fakeFs("Vault");
  seedFlat(dir, { pages: [repo("r1", "Secret diary"), doc("d1", "Private page", "r1", { blocks: [imgBlock("f1")] })], rows: [] });
  const a = encDevice(enc);
  await a.cache.set("pages", "r1", repo("r1", "Secret diary"));
  await a.cache.set("pages", "d1", doc("d1", "Private page", "r1", { blocks: [imgBlock("f1")] }));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "passport scan.png", type: "image/png" });
  await a.adapter.connect(dir);
  const res = await a.adapter.setEncryption(true);
  assert.equal(res[0].error, undefined, res[0].error);
  await a.adapter.syncNow();
  const text = allText(dir);
  assert.ok(!/Secret diary|Private page|passport|diary/.test(text), "no title or file name in clear, in names or content");
  assert.ok(dir.exists("r1/repo.json"), "folder named by the repository id");
  assert.ok(isEnvelope(readJson(dir, "r1/repo.json")));
  assert.ok(isEnvelope(readJson(dir, "r1/pages/d1.json")));
  assert.ok(isEnvelope(readJson(dir, "r1/files/f1.png.json")));
  assert.ok(isSealedBytes(dir.readBytes("r1/files/f1.png")));
  assert.ok(!dir.dirs().includes("Secret diary"));
  // another browser with the key reads it all, and gets the original on demand
  const b = encDevice(enc);
  await b.adapter.connect(dir);
  assert.equal((await b.cache.get("pages", "d1")).title, "Private page");
  assert.equal((await b.files.getMeta("f1")).name, "passport scan.png");
  assert.deepEqual([...(await b.files.load("f1"))], [...PNG]);
  // turning it off again restores titles as folder names and plain files
  const off = await a.adapter.setEncryption(false);
  assert.equal(off[0].error, undefined, off[0].error);
  assert.ok(dir.exists("secret_diary/repo.json"), "titles are back");
  assert.equal(dir.exists("r1/repo.json"), false, dir.files().join(", "));
  assert.equal(readJson(dir, "secret_diary/pages/d1.json").title, "Private page");
  assert.deepEqual([...dir.readBytes("secret_diary/files/f1.png")], [...PNG]);
  assert.equal(readJson(dir, "secret_diary/files/f1.png.json").name, "passport scan.png");
});

test("an encrypted flat location is migrated with its records re-written as envelopes under opaque folder names", async () => {
  const enc = await encSetup();
  const { encryptText } = await import("../../source/app/js/crypto.js");
  const dir = fakeFs("Vault");
  dir.put("denotation.json", JSON.stringify({ app: "denotation", format: "json", version: 1, encrypted: true, keyId: enc.keyring.kid }));
  dir.put("keys.json", JSON.stringify(enc.file));
  for (const [col, rec] of [["pages", repo("r1", "Secret diary")], ["pages", doc("d1", "Private page", "r1")], ["rows", row("row1", "db1")], ["pages", db("db1", "Tasks", "r1")]]) {
    dir.put(`${col}/${rec.id}.json`, JSON.stringify(await encryptText(enc.dek, enc.keyring.kid, col, rec.id, JSON.stringify(rec))));
  }
  const a = encDevice(enc);
  await a.adapter.connect(dir);
  assert.equal(manifest(dir).layout, 2);
  assert.equal(manifest(dir).encrypted, true, "encryption fields survive");
  assert.ok(isEnvelope(readJson(dir, "r1/repo.json")));
  assert.equal(JSON.parse(await decryptText(enc.dek, "pages", "d1", readJson(dir, "r1/pages/d1.json"))).title, "Private page");
  assert.equal(dir.exists("pages/d1.json"), false);
  assert.ok(!/Secret diary|Private page/.test(allText(dir)));
  assert.equal((await a.cache.get("rows", "row1")).dbId, "db1");
});

test("without the key an encrypted layout-2 location is locked and nothing is written", async () => {
  const enc = await encSetup();
  const dir = fakeFs("Vault");
  const a = encDevice(enc);
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.adapter.connect(dir);
  await a.adapter.setEncryption(true);
  const files = dir.files();
  const writes = dir.stats.writes;
  const other = { storage: memStorage(), keyring: createKeyring({ storage: memStorage() }) };
  const b = encDevice(other);
  await b.cache.set("pages", "x", doc("x", "Mine", null));
  await assert.rejects(b.adapter.connect(dir), /locked|encrypted|unlock/i);
  assert.deepEqual(dir.files(), files);
  assert.equal(dir.stats.writes, writes);
});

// ---------- backups, manual mode, interrupted uploads ----------
test("a backup in layout 2 is copy-only: foreign records stay, renames and files follow, a flat backup is migrated", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  seedFlat(bak, { pages: [repo("r1", "Notes"), doc("old", "Only in the backup", "r1")] });
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1", { blocks: [imgBlock("f1")] }));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "p.png", type: "image/png" });
  await a.adapter.connect(main);
  await a.adapter.addLocation(bak, { role: "backup" });
  assert.equal(manifest(bak).layout, 2, "the flat backup was moved");
  assert.equal(readJson(bak, "notes/pages/old.json").title, "Only in the backup", "a record only the backup has is kept");
  assert.equal(readJson(bak, "notes/pages/d1.json").title, "Intro");
  assert.ok(bak.exists("notes/files/f1.png"));
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Journal", name: "journal", updatedAt: T0 + 90 });
  await a.adapter.syncNow();
  await a.adapter.backupNow();
  assert.equal(readJson(bak, "journal/pages/d1.json").title, "Intro");
  assert.equal(readJson(bak, "journal/pages/old.json").title, "Only in the backup", "followed the rename, not deleted");
  assert.ok(bak.exists("journal/files/f1.png"));
  assert.equal(bak.exists("notes/pages/d1.json"), false);
});

test("Back Up Now with nothing changed rewrites no record files; an edit rewrites only that record", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = device();
  for (const p of WORKSPACE.pages) await a.cache.set("pages", p.id, p);
  for (const r of WORKSPACE.rows) await a.cache.set("rows", r.id, r);
  await a.adapter.connect(main);
  await a.adapter.addLocation(bak, { role: "backup" });
  const recWrites = () => bak.stats.writes;
  const before = recWrites();
  await a.adapter.backupNow();
  await a.adapter.backupNow();
  assert.equal(recWrites(), before, "an unchanged backup is not rewritten");
  await a.cache.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Intro 2", updatedAt: T0 + 50 });
  const mid = recWrites();
  await a.adapter.backupNow();
  assert.equal(recWrites() - mid, 1, "only the edited record is written");
  assert.equal(readJson(bak, "notes/pages/d1.json").title, "Intro 2");
});

test("manual mode: connecting only reads (a flat location is not touched); Push migrates it", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, WORKSPACE);
  const before = dir.files();
  const a = device({ mode: "manual" });
  await a.adapter.connect(dir);
  assert.deepEqual(dir.files(), before, "nothing written or moved");
  assert.equal(a.adapter.status().incoming > 0, true);
  await a.adapter.pull({ force: true });
  assert.deepEqual(dir.files(), before, "pull never writes to the location");
  assert.equal((await a.cache.list("pages")).length, 6);
  await a.adapter.push({ force: true });
  assert.equal(manifest(dir).layout, 2);
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Intro");
});

test("an upload that fails halfway leaves no sidecar (bytes first, sidecar last); the retry completes it", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Pics", "r1", { blocks: [imgBlock("f1")] }));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "p.png", type: "image/png" });
  dir.hooks.beforeWrite = (path) => {
    if (path.endsWith("files/f1.png")) throw new Error("connection lost");
  };
  await a.adapter.connect(dir); // one bad file does not fail the sync: the records are in, the file is reported
  assert.equal(dir.exists("notes/files/f1.png.json"), false);
  assert.match(a.adapter.status().locations[0].fileProblems[0], /connection lost/);
  assert.equal(readJson(dir, "notes/repo.json").id, "r1");
  dir.hooks.beforeWrite = null;
  await a.adapter.syncNow();
  assert.deepEqual([...dir.readBytes("notes/files/f1.png")], [...PNG]);
  assert.ok(dir.exists("notes/files/f1.png.json"));
});

test("a damaged sidecar or an unrelated file in files/ is skipped, never removed", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.adapter.connect(dir);
  dir.put("notes/files/bad.png.json", "{oops");
  dir.put("notes/files/readme.txt", "mine");
  dir.put("notes/pages/odd.json", "[1,2]");
  const b = device();
  await b.adapter.connect(dir);
  await b.adapter.syncNow();
  assert.equal(dir.read("notes/files/bad.png.json"), "{oops");
  assert.equal(dir.read("notes/files/readme.txt"), "mine");
  assert.equal(dir.read("notes/pages/odd.json"), "[1,2]");
});

// ---------- review regressions (data-loss cases) ----------
import { fakeFs as fakeFsCi } from "./fixtures/fake-fs-ci.js";

test("deleting a repository and its page: the tombstones stay visible, nothing is resurrected on any device", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.cache.set("pages", "keep", doc("keep", "Keep", null));
  await a.adapter.connect(dir);
  const b = device();
  await b.adapter.connect(dir);
  assert.ok(await b.cache.get("pages", "d1"));
  await a.adapter.remove("pages", "d1");
  await a.adapter.remove("pages", "r1");
  await a.adapter.syncNow();
  await b.adapter.syncNow();
  assert.equal(await b.cache.get("pages", "d1"), null);
  assert.equal(await b.cache.get("pages", "r1"), null);
  await a.adapter.syncNow();
  assert.equal(await a.cache.get("pages", "d1"), null, "not resurrected");
  assert.equal(await a.cache.get("pages", "r1"), null);
  assert.ok(await a.cache.get("pages", "keep"));
});

test("an interrupted repository rename loses nothing: records stay found, the next sync finishes it", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.cache.set("pages", "d2", doc("d2", "Two", "r1"));
  await a.adapter.connect(dir);
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Journal", name: "journal", updatedAt: T0 + 100 });
  dir.hooks.beforeWrite = (p) => {
    if (p.startsWith("journal/pages/")) throw new Error("network lost");
  };
  await assert.rejects(a.adapter.syncNow(), /network lost/);
  dir.hooks.beforeWrite = null;
  const b = device();
  await b.adapter.connect(dir);
  assert.ok(await b.cache.get("pages", "d1"));
  assert.ok(await b.cache.get("pages", "d2"));
  await a.adapter.syncNow();
  assert.equal(readJson(dir, "journal/pages/d1.json").title, "Intro");
  assert.equal(dir.exists("notes/repo.json"), false, "the old repo.json went last, with the folder empty");
  assert.equal(dir.dirs().includes("notes"), false);
});

test("an edit made while the flat files are being migrated is not deleted unseen", async () => {
  const dir = fakeFs("Vault");
  seedFlat(dir, { pages: [repo("r1", "Notes"), doc("d1", "Intro", "r1")] });
  let fired = false;
  dir.hooks.beforeWrite = (p) => {
    if (!fired && p === "notes/pages/d1.json") {
      fired = true;
      queueMicrotask(() => dir.put("pages/d1.json", json(doc("d1", "EDITED BY AN OLD APP", "r1", { updatedAt: T0 + 999 }))));
    }
  };
  const a = device();
  await a.adapter.connect(dir);
  const mid = (await a.cache.get("pages", "d1")).title;
  assert.ok(["Intro", "EDITED BY AN OLD APP"].includes(mid));
  await a.adapter.syncNow();
  assert.equal((await a.cache.get("pages", "d1")).title, "EDITED BY AN OLD APP");
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "EDITED BY AN OLD APP");
  assert.equal(dir.exists("pages/d1.json"), false);
});

test("a case-only rename on a case-insensitive storage keeps everything", async () => {
  const dir = fakeFsCi("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "notes", updatedAt: T0 + 100 });
  await a.adapter.syncNow();
  await a.adapter.syncNow();
  const b = device();
  await b.adapter.connect(dir);
  assert.equal((await b.cache.get("pages", "r1")).title, "notes");
  assert.equal((await b.cache.get("pages", "d1")).title, "Intro");
  assert.equal(dir.files().filter((f) => /repo\.json$/i.test(f)).length, 1);
});

test("a stale device can't bring back a row deleted before a repository rename (tombstones move with the rename)", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.cache.set("pages", "d2", doc("d2", "Doomed", "r1"));
  await a.adapter.connect(dir);
  await a.adapter.remove("pages", "d2");
  await a.adapter.syncNow();
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Journal", name: "journal", updatedAt: T0 + 100 });
  await a.adapter.syncNow();
  assert.ok(Object.keys(Object.fromEntries(dir.files().map((f) => [f, 1]))).some((f) => /tombstones\/d2\.json$/.test(f)));
  const b = device();
  await b.cache.set("pages", "r1", repo("r1", "Notes"));
  await b.cache.set("pages", "d2", doc("d2", "Doomed", "r1"));
  await b.adapter.connect(dir);
  await a.adapter.syncNow();
  assert.equal(await a.cache.get("pages", "d2"), null);
  assert.equal(await b.cache.get("pages", "d2"), null);
});

test("a repo.json that can't be read aborts the sync; nothing is written, moved or resurrected", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  dir.put("notes/repo.json", "{damaged");
  const files = dir.files();
  const writes = dir.stats.writes;
  await assert.rejects(a.adapter.syncNow(), (e) => e.code === "unreadable");
  assert.deepEqual(dir.files(), files);
  assert.equal(dir.stats.writes, writes);
});

test("one damaged original does not fail the sync; other files and the records go on", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Pics", "r1", { blocks: [imgBlock("f1"), imgBlock("f2")] }));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "one.png", type: "image/png" });
  await addFile(a.files, { id: "f2", bytes: new Uint8Array([5, 5, 5, 5]), name: "two.png", type: "image/png" });
  await a.adapter.connect(dir);
  dir.put("notes/files/f1.png", new Uint8Array([9, 9]));
  await a.files.update("f1", { caption: "x" }, T0 * 2); // new sidecar edit: re-sent with the bytes check
  await a.cache.set("pages", "r1", repo("r1", "Renamed", { updatedAt: T0 + 50 }));
  await a.adapter.syncNow();
  assert.ok(dir.exists("renamed/files/f2.png") || dir.exists("notes/files/f2.png"), "the other file is fine");
  assert.equal(a.adapter.status().state, "synced");
});

test("an auto push never overwrites another repository's repo.json with a stale folder name", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.adapter.connect(dir);
  // another repository took the name "Notes" in the meantime (same stamp left alone, so no full merge is forced)
  dir.put("notes/repo.json", json(repo("r9", "Notes")));
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), blocks: [{ id: "b", type: "p", text: "x" }], updatedAt: T0 + 5 });
  await a.adapter.pushNow().catch(() => {});
  // (with the duplicate name "notes" the other repository gets "notes_2" from the name rule, so its folder may move; it is never overwritten)
  const owners = dir.files().filter((f) => f.endsWith("/repo.json")).map((f) => readJson(dir, f));
  assert.equal(owners.filter((r) => r.id === "r9").length, 1, "the other repository's file is not overwritten");
  assert.equal(owners.find((r) => r.id === "r9").updatedAt, T0 + 1);
  assert.equal(owners.filter((r) => r.id === "r1").length, 1);
});

// ---------- second review ----------
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
test("a page with a legacy embedded picture can be deleted and its repository renamed; nothing comes back after 91 days", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d0", doc("d0", "plain", "r1"));
  await a.adapter.connect(dir);
  dir.put("notes/pages/d1.json", json(doc("d1", "Pic", "r1", { updatedAt: T0 + 50, blocks: [{ id: "b1", type: "image", src: PIXEL }] }))); // an older app / the MCP server
  await a.adapter.syncNow();
  assert.ok((await a.cache.get("pages", "d1")).blocks[0].file, "linked in the browser copy");
  await a.adapter.remove("pages", "d1");
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Journal", name: "journal", updatedAt: T0 + 100 });
  await a.adapter.syncNow();
  await a.adapter.syncNow();
  assert.equal(dir.files().some((f) => /pages\/d1\.json$/.test(f)), false, "the deleted page's file is gone");
  const real = Date.now;
  Date.now = () => real() + 91 * 24 * 3600 * 1000;
  try {
    await a.adapter.syncNow();
    await a.adapter.syncNow();
    const b = device();
    await b.adapter.connect(dir);
    assert.equal(await a.cache.get("pages", "d1"), null);
    assert.equal(await b.cache.get("pages", "d1"), null);
  } finally {
    Date.now = real;
  }
});

test("the user's own copy of a repository folder (with or without repo.json) is not consumed", async () => {
  for (const withRepo of [true, false]) {
    const dir = fakeFs("Vault");
    const a = device();
    await a.cache.set("pages", "r1", repo("r1", "Notes"));
    await a.cache.set("pages", "d1", doc("d1", "Intro v1", "r1"));
    await a.adapter.connect(dir);
    for (const f of dir.files().filter((x) => x.startsWith("notes/"))) if (withRepo || !f.endsWith("repo.json")) dir.put(f.replace("notes/", "Notes backup 2025/"), dir.read(f));
    const backup = dir.files().filter((f) => f.startsWith("Notes backup 2025/")).map((f) => [f, dir.read(f)]);
    await a.adapter.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Intro v2", updatedAt: T0 + 500 });
    await a.adapter.syncNow();
    await a.adapter.syncNow();
    assert.equal(readJson(dir, "notes/pages/d1.json").title, "Intro v2");
    for (const [f, text] of backup) assert.equal(dir.read(f), text, `${f} (repo.json: ${withRepo}) untouched`);
  }
});

test("deleting a repository on one device leaves the files other repositories use readable by everyone", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await addFile(a.files, { bytes: new Uint8Array([1, 2, 3, 4]), name: "x.bin", type: "application/octet-stream", id: "f1" });
  await a.cache.set("pages", "r1", repo("r1", "Alpha"));
  await a.cache.set("pages", "r2", repo("r2", "Beta", { createdAt: T0 + 2 }));
  await a.cache.set("pages", "d1", doc("d1", "A", "r1", { blocks: [{ id: "b", type: "image", src: "data:image/png;base64,AAAA", file: "file:f1" }] }));
  await a.cache.set("pages", "d2", doc("d2", "B", "r2", { blocks: [{ id: "b", type: "image", src: "data:image/png;base64,AAAA", file: "file:f1" }] }));
  await a.adapter.connect(dir);
  const b = device();
  await b.adapter.connect(dir);
  await b.adapter.remove("pages", "d1");
  await b.adapter.remove("pages", "r1");
  await b.adapter.pushNow();
  await b.adapter.syncNow();
  assert.ok(dir.files().some((f) => /^beta\/files\/f1\./.test(f)), "the shared file moved to the repository that still uses it");
  const c = device();
  await c.adapter.connect(dir);
  assert.deepEqual([...(await c.files.load("f1"))], [1, 2, 3, 4]);
});

test("registered flush hooks run before another tab's database upgrade closes this tab's connection", async () => {
  const { createFakeIndexedDB } = await import("./fixtures/fake-idb.js");
  const { openIndexedDbAdapter, registerFlushHook, IDB_NAME } = await import("../../source/app/js/adapters/indexeddb.js");
  const fake = createFakeIndexedDB();
  const a = await openIndexedDbAdapter({ indexedDB: fake.indexedDB, IDBKeyRange: fake.IDBKeyRange, storage: memStorage(), Channel: null, locks: null });
  let flushed = 0;
  const off = registerFlushHook(async () => void flushed++);
  const reloads = [];
  globalThis.location = { reload: () => reloads.push(1) };
  try {
    await new Promise((res) => {
      const r = fake.indexedDB.open(IDB_NAME, 3);
      r.onupgradeneeded = () => {};
      r.onsuccess = () => {
        r.result.close();
        res();
      };
    });
    assert.equal(flushed, 1);
    assert.equal(reloads.length, 1);
  } finally {
    off();
    delete globalThis.location;
    a.close();
  }
});

// ---------- the folders the app manages (manifest `folders`) ----------
const snapshotOf = (dir, prefix) => dir.files().filter((f) => f.startsWith(prefix)).map((f) => [f, [...dir.readBytes(f)].join(",")]);
const copyFolder = (dir, from, to) => {
  for (const f of dir.files().filter((x) => x.startsWith(`${from}/`))) dir.put(`${to}/${f.slice(from.length + 1)}`, dir.readBytes(f));
};

test("folders: the app records its repository folders; a user's copy with repo.json made later is never read, changed or brought back", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro v1", "r1", { blocks: [imgBlock("f1")] }));
  await a.cache.set("pages", "d2", doc("d2", "Old page", "r1"));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "photo.png", type: "image/png" });
  await a.adapter.connect(dir);
  assert.deepEqual(manifest(dir).folders, { r1: "notes" });
  // the user copies the folder in the file manager (repo.json and all), and adds a page there
  copyFolder(dir, "notes", "notes_backup");
  dir.put("notes_backup/pages/extra.json", json(doc("extra", "Only in the copy", "r1", { updatedAt: T0 + 9000 })));
  const copy = snapshotOf(dir, "notes_backup/");
  assert.ok(copy.length >= 5);
  // d2 is deleted and d1 edited
  await a.adapter.remove("pages", "d2");
  await a.adapter.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Intro v2", updatedAt: T0 + 500 });
  await a.adapter.syncNow();
  await a.adapter.syncNow();
  assert.equal(readJson(dir, "notes/pages/d1.json").title, "Intro v2");
  assert.equal(dir.exists("notes/pages/d2.json"), false);
  assert.deepEqual(snapshotOf(dir, "notes_backup/"), copy, "the copy is byte-identical");
  assert.deepEqual(manifest(dir).folders, { r1: "notes" }, "the copy is not recorded");
  assert.equal(await a.cache.get("pages", "extra"), null, "the copy's pages are not workspace data");
  // a fresh device sees only the managed folder
  const b = device();
  await b.adapter.connect(dir);
  assert.deepEqual((await b.cache.list("pages")).map((p) => p.id).sort(), ["d1", "r1"]);
  assert.equal((await b.cache.get("pages", "d1")).title, "Intro v2");
  // 91 days on, d2's tombstone has expired: the old copy of d2 in the user's folder still doesn't come back
  const real = Date.now;
  Date.now = () => real() + 91 * 24 * 3600 * 1000;
  try {
    await a.adapter.syncNow();
    await a.adapter.syncNow();
    assert.equal(dir.files().some((f) => f.startsWith("notes/") && f.includes("tombstones/d2")), false, "the tombstone was pruned");
    const c = device();
    await c.adapter.connect(dir);
    await b.adapter.syncNow();
    for (const d of [a, b, c]) {
      assert.equal(await d.cache.get("pages", "d2"), null);
      assert.equal(await d.cache.get("pages", "extra"), null);
    }
    assert.deepEqual(snapshotOf(dir, "notes_backup/"), copy, "still byte-identical");
  } finally {
    Date.now = real;
  }
  // its name is never given to a repository
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Notes backup", name: "notes_backup", updatedAt: T0 + 9_999_999_999_999 });
  await a.adapter.syncNow();
  assert.equal(readJson(dir, "notes_backup (r1)/repo.json").name, "notes_backup");
  assert.deepEqual(snapshotOf(dir, "notes_backup/"), copy);
  assert.deepEqual(manifest(dir).folders, { r1: "notes_backup (r1)" });
});

test("folders: an interrupted rename keeps both names recorded; every record is still found, the next sync finishes it", async () => {
  for (const stopAt of ["journal/repo.json", "journal/pages/"]) {
    const dir = fakeFs("Vault");
    const a = device();
    await a.cache.set("pages", "r1", repo("r1", "Notes"));
    await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
    await a.cache.set("pages", "d2", doc("d2", "Two", "r1"));
    await a.adapter.connect(dir);
    await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Journal", name: "journal", updatedAt: T0 + 100 });
    dir.hooks.beforeWrite = (p) => {
      if (p.startsWith(stopAt)) throw new Error("crash");
    };
    await assert.rejects(a.adapter.syncNow(), /crash/);
    dir.hooks.beforeWrite = null;
    if (dir.read("journal/repo.json") === "") dir.remove("journal/repo.json"); // the fake leaves an empty file; a real write is atomic
    assert.deepEqual(manifest(dir).folders, { r1: ["journal", "notes"] }, "the new name was recorded before anything moved");
    assert.equal(dir.exists("journal/repo.json"), stopAt !== "journal/repo.json");
    const b = device();
    await b.adapter.connect(dir);
    for (const id of ["r1", "d1", "d2"]) assert.ok(await b.cache.get("pages", id), `${id} found (${stopAt})`);
    await a.adapter.syncNow();
    assert.equal(readJson(dir, "journal/pages/d1.json").title, "Intro");
    assert.equal(readJson(dir, "journal/pages/d2.json").title, "Two");
    assert.equal(dir.dirs().includes("notes"), false);
    assert.deepEqual(manifest(dir).folders, { r1: "journal" }, "the old name leaves the record once its folder is gone");
    const c = device();
    await c.adapter.connect(dir);
    for (const id of ["r1", "d1", "d2"]) assert.ok(await c.cache.get("pages", id));
  }
});

test("folders: a location from the earlier build (no record) keeps all its data; duplicates there are both recorded, later copies are not", async () => {
  const dir = fakeFs("Vault");
  dir.put("denotation.json", JSON.stringify({ app: "denotation", format: "json", version: 1, layout: 2, rev: 3, writer: "old", updatedAt: T0, extra: "kept" }));
  dir.put("notes/repo.json", json(repo("r1", "Notes")));
  dir.put("notes/pages/d1.json", json(doc("d1", "Intro", "r1")));
  dir.put("Notes copy/repo.json", json(repo("r1", "Notes")));
  dir.put("Notes copy/pages/c1.json", json(doc("c1", "Only in the copy", "r1")));
  dir.put("work/repo.json", json(repo("r2", "Work")));
  dir.put("work/pages/w1.json", json(doc("w1", "Plan", "r2")));
  dir.put("_workspace/pages/loose.json", json(doc("loose", "Loose", null)));
  const a = device();
  const written = [];
  dir.hooks.beforeWrite = (p, data) => {
    if (p === "denotation.json") written.push(JSON.parse(new TextDecoder().decode(data)));
  };
  await a.adapter.connect(dir);
  dir.hooks.beforeWrite = null;
  assert.deepEqual((await a.cache.list("pages")).map((p) => p.id).sort(), ["c1", "d1", "loose", "r1", "r2", "w1"], "nothing is hidden");
  const first = written.find((m) => m.folders);
  assert.deepEqual(first.folders, { r1: ["notes", "Notes copy"], r2: "work" }, "both claims recorded first: nobody can tell which is the copy");
  assert.equal(first.rev, 3, "recording folders is not a change of records");
  // both were live, so (as before) the duplicate's records were gathered into the repository's folder and it was tidied away
  assert.equal(readJson(dir, "notes/pages/c1.json").title, "Only in the copy");
  const m = manifest(dir);
  assert.equal(m.extra, "kept");
  assert.deepEqual(m.folders, { r1: "notes", r2: "work" });
  await a.adapter.syncNow();
  // a copy made from now on is the user's
  copyFolder(dir, "work", "Work 2");
  dir.put("Work 2/pages/w2.json", json(doc("w2", "Copy only", "r2")));
  const copy = snapshotOf(dir, "Work 2/");
  await a.adapter.syncNow();
  const b = device();
  await b.adapter.connect(dir);
  assert.equal(await b.cache.get("pages", "w2"), null);
  assert.ok(await b.cache.get("pages", "c1"));
  assert.deepEqual(snapshotOf(dir, "Work 2/"), copy);
});

test("folders: a folder renamed by hand is adopted; a deleted repository is recorded as deleted so a copy of it stays out", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  copyFolder(dir, "notes", "Notes old");
  await a.adapter.remove("pages", "d1");
  await a.adapter.remove("pages", "r1");
  await a.adapter.syncNow();
  assert.deepEqual(manifest(dir).folders, { r1: [] });
  const b = device();
  await b.adapter.connect(dir);
  assert.equal(await b.cache.get("pages", "r1"), null);
  assert.equal(await b.cache.get("pages", "d1"), null);
  assert.ok(dir.exists("Notes old/pages/d1.json"), "the user's copy stays");
});

test("folders: an encrypted location (folders named by id) leaves a user's copy alone as well", async () => {
  const enc = await encSetup();
  const dir = fakeFs("Vault");
  const a = encDevice(enc);
  await a.cache.set("pages", "r1", repo("r1", "Secret"));
  await a.cache.set("pages", "d1", doc("d1", "Page v1", "r1"));
  await a.adapter.connect(dir);
  assert.equal((await a.adapter.setEncryption(true))[0].error, undefined);
  await a.adapter.syncNow();
  assert.deepEqual(manifest(dir).folders, { r1: "r1" });
  copyFolder(dir, "r1", "r1 copy");
  const copy = snapshotOf(dir, "r1 copy/");
  await a.adapter.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Page v2", updatedAt: T0 + 500 });
  await a.adapter.syncNow();
  await a.adapter.syncNow();
  assert.deepEqual(snapshotOf(dir, "r1 copy/"), copy);
  const b = encDevice(enc);
  await b.adapter.connect(dir);
  assert.equal((await b.cache.get("pages", "d1")).title, "Page v2");
  assert.deepEqual(manifest(dir).folders, { r1: "r1" });
});

test("folders: each repository folder names itself in a marker; a copy carries the original's marker and stays out even with a newer repo.json", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes"));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  assert.equal(readJson(dir, "notes/.denotation-folder").folder, "notes");
  copyFolder(dir, "notes", "Notes backup");
  // the copy's repo.json looks newer (a clock that is ahead, an edit by hand): the marker still says it's a copy
  dir.put("Notes backup/repo.json", json(repo("r1", "Notes", { updatedAt: T0 + 9_000_000 })));
  dir.put("Notes backup/pages/extra.json", json(doc("extra", "Copy only", "r1")));
  const copy = snapshotOf(dir, "Notes backup/");
  await a.adapter.syncNow();
  const b = device();
  await b.adapter.connect(dir);
  assert.equal(await b.cache.get("pages", "extra"), null);
  assert.equal((await b.cache.get("pages", "r1")).updatedAt, T0 + 1);
  assert.deepEqual(snapshotOf(dir, "Notes backup/"), copy);
  // a rename moves the marker with the repository; the old folder goes completely
  await a.adapter.set("pages", "r1", { ...(await a.cache.get("pages", "r1")), title: "Journal", name: "journal", updatedAt: T0 + 100 });
  await a.adapter.syncNow();
  assert.equal(readJson(dir, "journal/.denotation-folder").folder, "journal");
  assert.equal(dir.dirs().includes("notes"), false);
  assert.deepEqual(snapshotOf(dir, "Notes backup/"), copy, "the copy's marker names a folder that is gone: the record keeps it out");
  const c = device();
  await c.adapter.connect(dir);
  assert.equal(await c.cache.get("pages", "extra"), null);
  assert.equal((await c.cache.get("pages", "r1")).title, "Journal");
});

test("folders: a move whose record a concurrent writer dropped is still live by its marker (encryption on, unchanged repo.json)", async () => {
  const enc = await encSetup();
  const dir = fakeFs("Vault");
  const a = encDevice(enc);
  await a.cache.set("pages", "r1", repo("r1", "Secret"));
  for (const id of ["d1", "d2", "d3"]) await a.cache.set("pages", id, doc(id, `Page ${id}`, "r1"));
  await a.adapter.connect(dir);
  assert.ok(dir.exists("secret/.denotation-folder"));
  // another writer's manifest write lands over ours and loses the new name; the move stops halfway
  let dropped = false;
  let moved = 0;
  dir.hooks.beforeWrite = (p, data) => {
    if (p === "denotation.json" && !dropped) {
      const m = JSON.parse(new TextDecoder().decode(data));
      if (JSON.stringify(m.folders ?? {}).includes('"r1"')) {
        dropped = true;
        return new TextEncoder().encode(JSON.stringify({ ...m, folders: { r1: "Secret" } }));
      }
    }
    if (p.startsWith("r1/pages/") && ++moved === 2) throw new Error("crash");
  };
  await a.adapter.setEncryption(true).catch(() => null);
  dir.hooks.beforeWrite = null;
  assert.ok(dropped, "the record lost the new folder");
  assert.equal(readJson(dir, "r1/.denotation-folder").folder, "r1");
  assert.ok(dir.files().some((f) => f.startsWith("r1/pages/")), "some pages were moved before the stop");
  const b = encDevice(enc);
  await b.adapter.connect(dir);
  for (const id of ["r1", "d1", "d2", "d3"]) assert.ok(await b.cache.get("pages", id), `${id} found`);
  // the next sync finishes the move and records the folder again
  await a.adapter.syncNow();
  await a.adapter.syncNow();
  assert.deepEqual(manifest(dir).folders, { r1: "r1" });
  assert.equal(dir.dirs().includes("Secret"), false);
  const c = encDevice(enc);
  await c.adapter.connect(dir);
  for (const id of ["r1", "d1", "d2", "d3"]) assert.ok(await c.cache.get("pages", id));
});

// ---------- repository folders named by the repository's name (ticket 040) ----------
/** Turn a location into what a build that named folders by title wrote: folder `from` becomes `to` (marker and record follow). */
const toTitleFolder = (dir, from, to, id) => {
  copyFolder(dir, from, to);
  for (const f of dir.files().filter((x) => x.startsWith(`${from}/`))) dir.remove(f);
  dir.put(`${to}/.denotation-folder`, JSON.stringify({ app: "denotation", folder: to }));
  const m = manifest(dir);
  m.folders = { ...m.folders, [id]: to };
  dir.put("denotation.json", JSON.stringify(m));
};
const tree = (dir, prefix) => dir.files().filter((f) => f.startsWith(prefix) && !f.endsWith("/.denotation-folder")).map((f) => [f.slice(prefix.length), dir.read(f)]);

test("names: a new location names repository folders by the repository name, not the label", async () => {
  const dir = fakeFs("Vault");
  const { adapter, cache } = device();
  await cache.set("pages", "r1", repo("r1", "My Repo", { name: "my_repo" }));
  await cache.set("pages", "r2", repo("r2", "Café & Co", { name: "cafe_co", createdAt: T0 + 2 }));
  await cache.set("pages", "r3", repo("r3", "Older", { name: undefined, createdAt: T0 + 3 })); // no name yet: the one the migration gives it
  await cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await adapter.connect(dir);
  assert.equal(readJson(dir, "my_repo/repo.json").id, "r1");
  assert.equal(readJson(dir, "my_repo/pages/d1.json").title, "Intro");
  assert.equal(readJson(dir, "cafe_co/repo.json").id, "r2");
  assert.equal(readJson(dir, "older/repo.json").id, "r3");
  assert.deepEqual(manifest(dir).folders, { r1: "my_repo", r2: "cafe_co", r3: "older" });
});

test("names: a location written with title folders moves once to name folders; records and files intact, the old folder goes when empty", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "My Repo", { name: "my_repo" }));
  await a.cache.set("pages", "r2", repo("r2", "notes", { name: "notes", createdAt: T0 + 2 }));
  await a.cache.set("pages", "db1", db("db1", "Tasks", "r1"));
  await a.cache.set("pages", "d1", doc("d1", "Pics", "r1", { blocks: [imgBlock("f1")] }));
  await a.cache.set("pages", "d2", doc("d2", "Note", "r2"));
  await a.cache.set("rows", "row1", row("row1", "db1"));
  await addFile(a.files, { id: "f1", bytes: PNG, name: "photo.png", type: "image/png" });
  await a.adapter.connect(dir);
  await a.adapter.remove("rows", "row1"); // a tombstone in the repository's folder
  await a.adapter.syncNow();
  a.close?.();
  toTitleFolder(dir, "my_repo", "My Repo", "r1");
  const before = tree(dir, "My Repo/");
  assert.ok(before.some(([f]) => f === "files/f1.png") && before.some(([f]) => f.startsWith("tombstones/")));
  const notes = tree(dir, "notes/");
  // a device of this version syncs
  const b = device();
  await b.adapter.connect(dir);
  await b.adapter.syncNow();
  const noTombs = (t) => t.filter(([f]) => !f.startsWith("tombstones/"));
  assert.deepEqual(tree(dir, "my_repo/"), noTombs(before), "every record and file moved as it was");
  // a tombstone in a folder that is no longer a repository's goes to _workspace (as for any rename), unchanged
  const tomb = before.find(([f]) => f === "tombstones/row1.json")[1];
  assert.equal(dir.read("_workspace/tombstones/row1.json") ?? dir.read("my_repo/tombstones/row1.json"), tomb);
  assert.equal(dir.dirs().includes("My Repo"), false, "the old folder is removed");
  assert.deepEqual(manifest(dir).folders, { r1: "my_repo", r2: "notes" });
  assert.equal(readJson(dir, "my_repo/.denotation-folder").folder, "my_repo");
  assert.deepEqual(tree(dir, "notes/"), notes, "a folder already named by the name is not touched");
  for (const id of ["r1", "db1", "d1"]) assert.ok(await b.cache.get("pages", id), id);
  assert.equal(await b.cache.get("rows", "row1"), null, "the deleted row stays deleted");
  // once only: another sync writes nothing
  const writes = dir.stats.writes;
  await b.adapter.syncNow();
  assert.equal(dir.stats.writes, writes);
  // a third device sees everything
  const c = device();
  await c.adapter.connect(dir);
  assert.equal((await c.cache.get("pages", "d1")).title, "Pics");
  assert.equal((await c.cache.list("pages")).length, 5);
});

test("names: the old title folder stays while it holds something of the user's; nothing of theirs is lost", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "My Repo", { name: "my_repo" }));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  toTitleFolder(dir, "my_repo", "My Repo", "r1");
  dir.put("My Repo/readme.txt", "mine");
  const b = device();
  await b.adapter.connect(dir);
  await b.adapter.syncNow();
  assert.equal(readJson(dir, "my_repo/pages/d1.json").title, "Intro");
  assert.equal(dir.exists("My Repo/pages/d1.json"), false, "records moved");
  assert.equal(dir.read("My Repo/readme.txt"), "mine", "the user's file stays, and so does its folder");
  const c = device();
  await c.adapter.connect(dir);
  assert.deepEqual((await c.cache.list("pages")).map((p) => p.id).sort(), ["d1", "r1"]);
});

test("names: a folder that differs from the name only by case is kept (case-insensitive storage)", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "Notes", { name: "notes" }));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  toTitleFolder(dir, "notes", "Notes", "r1");
  const before = dir.files().filter((f) => f.startsWith("Notes/")).map((f) => [f, dir.read(f)]);
  const b = device();
  await b.adapter.connect(dir);
  await b.adapter.syncNow();
  assert.deepEqual(dir.files().filter((f) => f.startsWith("Notes/")).map((f) => [f, dir.read(f)]), before, "nothing moved or rewritten");
  assert.equal(dir.dirs().includes("notes"), false);
  assert.deepEqual(manifest(dir).folders, { r1: "Notes" });
});

test("names: the user's copy of a title folder is never touched by the move", async () => {
  const dir = fakeFs("Vault");
  const a = device();
  await a.cache.set("pages", "r1", repo("r1", "My Repo", { name: "my_repo" }));
  await a.cache.set("pages", "d1", doc("d1", "Intro", "r1"));
  await a.adapter.connect(dir);
  toTitleFolder(dir, "my_repo", "My Repo", "r1");
  copyFolder(dir, "My Repo", "My Repo backup"); // the user's copy (its marker names "My Repo")
  const copy = snapshotOf(dir, "My Repo backup/");
  const b = device();
  await b.adapter.connect(dir);
  await b.adapter.syncNow();
  await b.adapter.syncNow();
  assert.equal(readJson(dir, "my_repo/pages/d1.json").title, "Intro");
  assert.equal(dir.dirs().includes("My Repo"), false);
  assert.deepEqual(snapshotOf(dir, "My Repo backup/"), copy, "the copy is byte-identical");
  assert.deepEqual(manifest(dir).folders, { r1: "my_repo" });
});
