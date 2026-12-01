// Backups: no rewrites on a full re-read, self-healing after an outside edit or a failure, "Copying…" only when
// something is copied, Make Main vs queued copies, and cloud request timeouts.
// Assertions never depend on folder names (repository folders may be named by title or by identifier).
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createFolderAdapter } from "../../source/app/js/adapters/folder.js";
import { createLocationRegistry, memoryHandles } from "../../source/app/js/adapters/locations.js";
import { createMemoryFileStore } from "../../source/app/js/fileStore.js";
import { gdriveProvider } from "../../source/app/js/adapters/gdrive.js";
import { onedriveProvider } from "../../source/app/js/adapters/onedrive.js";
import { config } from "../../source/app/js/config.js";
import { fakeFs } from "./fixtures/fake-fs.js";
import { makeFetch, fakeDrive } from "./fixtures/cloud-fakes.js";

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
};
const T0 = 1_700_000_000_000;
const repo = (id, title) => ({ id, type: "repo", title, parentId: null, name: title.toLowerCase(), createdAt: T0 + 1, updatedAt: T0 + 1, blocks: [] });
const doc = (id, title, parentId, extra = {}) => ({ id, type: "doc", title, parentId, createdAt: T0 + 2, updatedAt: T0 + 2, blocks: [], ...extra });
const PAGES = [repo("r1", "Notes"), doc("d1", "Intro", "r1"), doc("d2", "Second", "r1")];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function device(opts = {}) {
  const cache = createMemoryAdapter();
  const files = createMemoryFileStore();
  const storage = memStorage();
  const adapter = createFolderAdapter(cache, { storage, registry: createLocationRegistry({ storage, handles: memoryHandles() }), mergeOnFocus: false, cooldownMs: 0, pollMs: 0, files, ...opts });
  return { cache, adapter };
}
async function seeded(opts) {
  const d = device(opts);
  for (const p of PAGES) await d.cache.set("pages", p.id, p);
  return d;
}
/** The path of a record file wherever its folder is. */
const recPath = (dir, id) => dir.files().find((f) => f.endsWith(`/pages/${id}.json`));
const readRec = (dir, id) => JSON.parse(dir.read(recPath(dir, id)));
/** Counts writes of record files (not the manifest or other root files). */
const recordWrites = (dir) => {
  const out = [];
  dir.hooks.beforeWrite = (path) => void (path.includes("/") && out.push(path));
  return out;
};
const locOf = (adapter, id) => adapter.status().locations.find((l) => l.id === id);

test("a fresh adapter re-reading a backup from disk rewrites no record; a full Back Up Now neither", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = await seeded();
  await a.adapter.connect(main);
  const { id } = await a.adapter.addLocation(bak, { role: "backup" });
  assert.equal(readRec(bak, "d1").title, "Intro");
  const writes = recordWrites(bak);
  await a.adapter.backupNow(id); // explicit: re-reads the whole backup
  assert.deepEqual(writes, [], "an explicit full re-read writes nothing when nothing changed");
  // a second device with the same records, reading the backup from scratch
  const b = await seeded();
  await b.adapter.connect(main);
  await b.adapter.addLocation(bak, { role: "backup" });
  await b.adapter.backupNow();
  assert.deepEqual(writes, [], "a fresh adapter makes no rewrites");
});

test("same stamp, different content in the backup: the browser's copy is written", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = await seeded();
  await a.adapter.connect(main);
  await a.adapter.addLocation(bak, { role: "backup" });
  const p = recPath(bak, "d1");
  bak.put(p, JSON.stringify({ ...readRec(bak, "d1"), title: "Changed outside" }, null, 2));
  const b = await seeded();
  await b.adapter.connect(main);
  const writes = recordWrites(bak);
  await b.adapter.addLocation(bak, { role: "backup" });
  assert.equal(readRec(bak, "d1").title, "Intro");
  assert.deepEqual(writes, [p], "only that record is written");
});

test("a backup file edited outside the app is repaired by backupNow(id) (the cached listing is re-read)", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = await seeded();
  await a.adapter.connect(main);
  const { id } = await a.adapter.addLocation(bak, { role: "backup" });
  await a.adapter.backupNow(); // the listing is cached now
  bak.put(recPath(bak, "d2"), JSON.stringify({ ...readRec(bak, "d2"), title: "Damaged" }, null, 2));
  await a.adapter.backupNow(); // auto-style copy: uses the cached listing, doesn't see the edit
  await a.adapter.backupNow(id);
  assert.equal(readRec(bak, "d2").title, "Second");
});

test("states: Back Up Now goes syncing -> synced; a failure goes syncing -> error and forgets the listing; a no-op auto copy is silent", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = await seeded();
  await a.adapter.connect(main);
  const { id } = await a.adapter.addLocation(bak, { role: "backup" });
  const seen = [];
  let events = 0;
  a.adapter.onStatus((s) => {
    events++;
    const st = s.locations.find((l) => l.id === id).state;
    if (seen.at(-1) !== st) seen.push(st);
  });
  await a.adapter.backupNow(id);
  assert.deepEqual(seen, ["syncing", "synced"]);
  // a no-op auto copy: no "Copying…" and no notification
  events = 0;
  seen.length = 0;
  await a.adapter.backupNow();
  assert.equal(events, 0, "nothing to copy: no status change");
  // a failing copy
  await a.cache.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Intro 2", updatedAt: T0 + 50 });
  bak.hooks.beforeWrite = () => {
    throw Object.assign(new Error("Disk full"), { name: "QuotaExceededError" });
  };
  seen.length = 0;
  await assert.rejects(() => a.adapter.backupNow(id), /Disk full|copy/);
  assert.deepEqual(seen, ["syncing", "error"]);
  assert.equal(locOf(a.adapter, id).state, "error");
  // edited outside while it was failing; the next auto copy re-reads the backup (the listing was forgotten)
  bak.hooks.beforeWrite = null;
  bak.put(recPath(bak, "d2"), JSON.stringify({ ...readRec(bak, "d2"), title: "Damaged" }, null, 2));
  await a.adapter.backupNow();
  assert.equal(locOf(a.adapter, id).state, "synced");
  assert.equal(readRec(bak, "d1").title, "Intro 2");
  assert.equal(readRec(bak, "d2").title, "Second", "repaired by the re-read after the failure");
});

test("an auto copy with something to write shows Copying… only then", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = await seeded();
  await a.adapter.connect(main);
  const { id } = await a.adapter.addLocation(bak, { role: "backup" });
  const seen = [];
  a.adapter.onStatus((s) => seen.push(s.locations.find((l) => l.id === id).state));
  await a.cache.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Intro 3", updatedAt: T0 + 60 });
  await a.adapter.backupNow();
  assert.ok(seen.includes("syncing"));
  assert.equal(seen.at(-1), "synced");
});

test("Make Main while copies to it are queued: no copy runs on it once it is the main", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  // a slow backup: while the gate is shut, every lookup at its root waits
  let gate = null;
  const orig = bak.getFileHandle;
  bak.getFileHandle = async (...args) => {
    await gate?.promise;
    await sleep(1);
    return orig.apply(bak, args);
  };
  const a = await seeded({ mode: "manual" }); // manual: becoming the main writes nothing, so any write after the switch is a stray copy
  await a.adapter.connect(main);
  await a.adapter.push({ force: true });
  const { id } = await a.adapter.addLocation(bak, { role: "backup" });
  const asMain = [];
  const more = [];
  let n = 0;
  bak.hooks.beforeWrite = (path) => {
    if (locOf(a.adapter, id)?.role === "main") asMain.push(path);
    // each copy queues another one with something to write, so copies keep arriving while Make Main waits
    else if (path.endsWith(".json") && path.includes("/") && n < 6) {
      n++;
      more.push(a.cache.set("pages", "d2", { ...PAGES[2], title: `Edit ${n}`, updatedAt: T0 + 100 + n }).then(() => a.adapter.backupNow()));
    }
  };
  await a.cache.set("pages", "d1", { ...(await a.cache.get("pages", "d1")), title: "Edited", updatedAt: T0 + 70 });
  let open;
  gate = { promise: new Promise((r) => (open = r)) };
  const first = a.adapter.backupNow(id).catch(() => {}); // held at the gate
  await sleep(5);
  const switching = a.adapter.makeMain(id); // waits for that copy
  await sleep(5);
  await a.cache.set("pages", "d2", { ...(await a.cache.get("pages", "d2")), title: "Edited too", updatedAt: T0 + 80 });
  const queued = [a.adapter.backupNow(), a.adapter.backupNow()]; // queued behind it while Make Main waits
  await sleep(5);
  gate = null;
  open();
  await Promise.all([first, switching, ...queued]);
  await Promise.all(more);
  await a.adapter.backupNow(); // and one after the switch
  assert.ok(n > 1, "copies were queued during the switch");
  assert.equal(locOf(a.adapter, id).role, "main");
  assert.deepEqual(asMain, [], "nothing was copied to it after it became the main");
  assert.notEqual(locOf(a.adapter, id).state, "syncing", "not left on Copying…");
});

// ---------- cloud request timeouts ----------
const never = () => new Promise(() => {});
test("Google Drive: a request that never answers fails with a clear timeout error", async () => {
  config.oauth.google.clientId = "google-client-id-123.apps.googleusercontent.com";
  const TK = "tok:google:0123456789abcdef0123";
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: "https://www.googleapis.com/auth/drive.file", account: { id: "perm-1", hint: "" } });
  let calls = 0;
  const fetch = () => (calls++, never());
  const p = gdriveProvider({ cloud: "gdrive", v: 1, tokenKey: TK, folder: "Denotation", space: "drive", account: { id: "perm-1", hint: "" } }, { fetch, handles, sleep: async () => {}, silent: false, timeoutMs: 20 });
  const t = Date.now();
  await assert.rejects(() => p.readText("denotation.json"), (e) => e.code === "timeout" && /Google Drive didn't answer in time\. Check your connection and try again\./.test(e.message) && e.name !== "AbortError");
  assert.ok(Date.now() - t < 2000);
  assert.equal(calls, 1, "a stalled request is not retried");
});

test("Google Drive: a stalled body read also times out; 5xx still retries", async () => {
  const TK = "tok:google:0123456789abcdef0123";
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: "https://www.googleapis.com/auth/drive.file", account: { id: "perm-1", hint: "" } });
  let calls = 0;
  const fetch = async () => {
    calls++;
    if (calls === 1) return new Response("busy", { status: 503 });
    return { status: 200, ok: true, headers: new Headers(), arrayBuffer: never };
  };
  const p = gdriveProvider({ cloud: "gdrive", v: 1, tokenKey: TK, folder: "Denotation", space: "drive", account: { id: "perm-1", hint: "" } }, { fetch, handles, sleep: async () => {}, silent: false, timeoutMs: 20 });
  await assert.rejects(() => p.readText("denotation.json"), /didn't answer in time/);
  assert.equal(calls, 2, "the 503 was retried, then the stalled one failed");
});

test("OneDrive: a request that never answers fails with a clear timeout error", async () => {
  const TK = "tok:microsoft:0123456789abcdef0123";
  const handles = memoryHandles();
  await handles.put(TK, { provider: "microsoft", accessToken: "mtoken", refreshToken: "r", expiresAt: Date.now() + 3600_000, scope: "Files.ReadWrite.AppFolder", account: { id: "oid-1", hint: "" } });
  const p = onedriveProvider({ cloud: "onedrive", v: 1, tokenKey: TK, folder: "Denotation", account: { id: "oid-1", hint: "" } }, { fetch: never, handles, sleep: async () => {}, timeoutMs: 20 });
  await assert.rejects(() => p.readText("denotation.json"), /OneDrive didn't answer in time/);
});

// ---------- Make Main to an unreachable location ----------
test("Make Main to a backup that can't be reached changes nothing", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = await seeded();
  await a.adapter.connect(main);
  const { id } = await a.adapter.addLocation(bak, { role: "backup" });
  const before = a.adapter.status().locations.map((l) => ({ ...l }));
  const orig = bak.getFileHandle;
  bak.getFileHandle = async () => {
    throw new Error("The device is not ready.");
  };
  await assert.rejects(() => a.adapter.makeMain(id), (e) => e.code === "unreachable" && /Could not reach "Backup", so nothing was changed\. The device is not ready\. Check your connection and try again\./.test(e.message));
  assert.deepEqual(a.adapter.status().locations, before, "roles, states and last sync times are unchanged");
  bak.getFileHandle = orig;
  const r = await a.adapter.makeMain(id);
  assert.ok(r.counts, "reachable again: the switch works");
  assert.equal(locOf(a.adapter, id).role, "main");
});

test("Make Main: the new main's \"last synced\" is its first sync as the main, never its last copy", async () => {
  const main = fakeFs("Main");
  const bak = fakeFs("Backup");
  const a = await seeded();
  await a.adapter.connect(main);
  const { id } = await a.adapter.addLocation(bak, { role: "backup" });
  const copied = locOf(a.adapter, id).lastSyncAt;
  assert.ok(copied > 0);
  // the probe works, then the first sync fails
  let reads = 0;
  const orig = bak.getFileHandle;
  bak.getFileHandle = async (...args) => {
    if (++reads > 1) throw new Error("Disk went away.");
    return orig.apply(bak, args);
  };
  await assert.rejects(() => a.adapter.makeMain(id));
  const l = locOf(a.adapter, id);
  assert.equal(l.role, "main", "it switched (the probe worked)");
  assert.equal(l.lastSyncAt, 0, "no fake last-synced time");
  bak.getFileHandle = orig;
});

test("cloud requests report retries (the UI shows Retrying…)", async () => {
  const { authedFetch, onCloudWarning } = await import("../../source/app/js/adapters/oauth.js");
  const seen = [];
  const off = onCloudWarning((w) => w.type === "retrying" && seen.push(w));
  let calls = 0;
  const fetch = async () => {
    if (++calls < 3) throw new TypeError("Failed to fetch");
    return new Response("{}", { status: 200 });
  };
  const res = await authedFetch("https://example.test/x", {}, { getToken: async () => "t", label: "Google Drive", fetch, sleep: async () => {} });
  off();
  assert.equal(res.status, 200);
  assert.deepEqual(seen.map((w) => [w.label, w.attempt]), [["Google Drive", 1], ["Google Drive", 2]]);
});

test("Google Drive backup of a starter-sized workspace: a fresh adapter's explicit Back Up Now uploads nothing when nothing changed", async () => {
  config.oauth.google.clientId = "google-client-id-123.apps.googleusercontent.com";
  const TK = "tok:google:0123456789abcdef0123";
  const drive = fakeDrive();
  const desc = { cloud: "gdrive", v: 1, tokenKey: TK, folder: "Denotation", space: "drive", account: { id: "perm-1", hint: "" } };
  const provider = async () => {
    const handles = memoryHandles();
    await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: "https://www.googleapis.com/auth/drive.file", account: { id: "perm-1", hint: "" } });
    return gdriveProvider(desc, { fetch: makeFetch(drive), handles, sleep: async () => {}, silent: false });
  };
  const pages = [repo("r1", "Notes"), ...Array.from({ length: 60 }, (_, i) => doc(`d${i}`, `Page ${i}`, "r1", { blocks: [{ id: `b${i}`, type: "p", text: `\ufeffText ${i}` }] }))];
  const rows = Array.from({ length: 60 }, (_, i) => ({ id: `row${i}`, dbId: "db1", values: { c1: `v${i}` }, createdAt: T0 + i, updatedAt: T0 + i }));
  pages.push({ id: "db1", type: "database", title: "Tasks", parentId: "r1", createdAt: T0, updatedAt: T0, blocks: [], columns: [{ id: "c1", name: "name", type: "text" }], views: [] });
  const mk = async () => {
    const d = device();
    for (const p of pages) await d.cache.set("pages", p.id, p);
    for (const r of rows) await d.cache.set("rows", r.id, r);
    return d;
  };
  const a = await mk();
  await a.adapter.connect(fakeFs("Main"));
  const { id } = await a.adapter.addLocation(await provider(), { role: "backup" });
  await a.adapter.backupNow(id);
  const writes = () => drive.stats.upload + drive.stats.update + drive.stats.delete + drive.stats.trash;
  const w0 = writes();
  assert.ok(w0 >= pages.length + rows.length, "the first copy wrote every record");
  await a.adapter.backupNow(id); // explicit: re-reads the whole backup
  assert.equal(writes(), w0, "an explicit Back Up Now with nothing changed uploads nothing");
  assert.deepEqual(locOf(a.adapter, id).readProblems, [], "every file read back");
  const b = await mk();
  await b.adapter.connect(fakeFs("Main 2"));
  const loc = await b.adapter.addLocation(await provider(), { role: "backup" });
  await b.adapter.backupNow(loc.id);
  assert.equal(writes(), w0, "a fresh adapter re-reading the backup uploads nothing (the manifest stamp aside)");
});
