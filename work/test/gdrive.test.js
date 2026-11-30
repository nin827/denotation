import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../../source/app/js/config.js";
import { gdriveProvider, sanitizeGdriveHandle, cleanFolderName, gdriveName, gdriveScope, connectGdrive, gdriveFolderBrowser, gdrivePickedHandle, pathSegment, signInGdrivePick, takePendingGdrivePick } from "../../source/app/js/adapters/gdrive.js";
import { onCloudWarning, MAX_CLOUD_FILE_BYTES, tokenRecord, tokenStore, handleRedirect, takeRedirectNotice } from "../../source/app/js/adapters/oauth.js";
import { memoryHandles, createLocationRegistry, sanitizeLocations, locationTypeConfigured, sameCloudFolder } from "../../source/app/js/adapters/locations.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { createFolderAdapter as createFolderAdapterV2 } from "../../source/app/js/adapters/folder.js";
const createFolderAdapter = (cache, opts = {}) => createFolderAdapterV2(cache, { legacyLayout: true, ...opts }); // flat layout 1; layout 2 is tested in layout2.test.js
import { createKeyFile, createKeyring, isEnvelope } from "../../source/app/js/crypto.js";
import { makeFetch, fakeDrive } from "./fixtures/cloud-fakes.js";

config.oauth.google.clientId = "google-client-id-123.apps.googleusercontent.com";
const ROOT = "Denotation";
const TK = "tok:google:0123456789abcdef0123";
const page = (id, title, updatedAt, extra = {}) => ({ id, type: "doc", title, parentId: null, createdAt: 1, updatedAt, blocks: [], ...extra });
const json = (r) => JSON.stringify(r);
function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
}
async function device(drive, { token = "gtoken", space = "drive", folder = ROOT, expiresAt = Date.now() + 3600_000 } = {}) {
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: token, expiresAt, scope: "https://www.googleapis.com/auth/drive.file", account: { id: "perm-1", hint: "" } });
  const fetch = makeFetch(drive);
  const sleep = async () => {};
  const p = gdriveProvider({ cloud: "gdrive", v: 1, tokenKey: TK, folder, space, account: { id: "perm-1", hint: "" } }, { fetch, handles, sleep, silent: false });
  return { p, handles, fetch };
}

test("handles: descriptors are validated; folder names are restricted; config gates the type", () => {
  assert.equal(sanitizeGdriveHandle({ cloud: "gdrive", tokenKey: TK, folder: "a/b" }), null);
  assert.equal(sanitizeGdriveHandle({ cloud: "gdrive", tokenKey: "tok:microsoft:0123456789abcdef0123", folder: "x" }), null);
  assert.deepEqual(sanitizeGdriveHandle({ cloud: "gdrive", tokenKey: TK, folder: " Notes ", space: "weird" }), { cloud: "gdrive", v: 1, tokenKey: TK, folder: "Notes", space: "drive", account: null });
  assert.equal(cleanFolderName(".."), "");
  assert.equal(cleanFolderName("x".repeat(61)), "");
  assert.equal(gdriveName({ folder: "W", space: "appdata" }), "Google Drive (app data): W");
  assert.throws(() => gdriveProvider({ cloud: "gdrive" }), /damaged/);
  assert.equal(locationTypeConfigured("gdrive", { oauth: { google: { clientId: "" } } }), false);
  assert.equal(locationTypeConfigured("gdrive"), true);
  assert.equal(locationTypeConfigured("folder", {}), true);
  assert.deepEqual(sanitizeLocations([{ id: "loc-a", type: "gdrive", name: "G", role: "main" }, { id: "loc-b", type: "dropbox", name: "D" }]).map((l) => l.type), ["gdrive"]);
});

test("CRUD and path mapping: one workspace folder with sub-folders; names and kinds listed", async () => {
  const drive = fakeDrive();
  const { p, fetch } = await device(drive);
  assert.equal(await p.permission(false), "granted");
  assert.equal(await p.readText("denotation.json"), null);
  assert.deepEqual(await p.list("pages"), []);
  await p.writeText("pages/a.json", json(page("a", "A", 1)));
  await p.writeText("pages/b.json", json(page("b", "B", 1)));
  await p.writeText("denotation.json", "{}");
  assert.equal(JSON.parse(await p.readText("pages/a.json")).title, "A");
  assert.deepEqual((await p.list("pages")).map((e) => e.name).sort(), ["a.json", "b.json"]);
  assert.deepEqual((await p.list("")).sort((x, y) => (x.name < y.name ? -1 : 1)), [{ name: "denotation.json", kind: "file" }, { name: "pages", kind: "directory" }]);
  await p.writeText("pages/a.json", json(page("a", "A2", 2)));
  assert.equal(JSON.parse(drive.read(ROOT, "pages/a.json")).title, "A2");
  assert.equal(drive.all(ROOT, "pages/a.json").length, 1, "updated in place");
  await p.remove("pages/a.json");
  await p.remove("pages/never.json");
  assert.equal(await p.readText("pages/a.json"), null);
  assert.equal(drive.stats.trash, 1, "My Drive deletes go to the trash");
  assert.deepEqual(Object.keys(drive.tree(ROOT)).sort(), ["denotation.json", "pages/b.json"]);
  assert.ok(fetch.calls.every((c) => c.auth === "gtoken"), "every request carries the token");
  assert.ok(fetch.calls.every((c) => c.url.startsWith("https://www.googleapis.com/")), "nothing goes elsewhere");
});

test("the hidden app folder lives under appDataFolder and is deleted, not trashed", async () => {
  const drive = fakeDrive();
  const { p } = await device(drive, { space: "appdata" });
  await p.writeText("rows/r.json", "{}");
  const root = [...drive.files.values()].find((f) => f.name === ROOT);
  assert.deepEqual(root.parents, ["appDataFolder"]);
  await p.remove("rows/r.json");
  assert.equal(drive.stats.delete, 1);
  assert.equal(drive.stats.trash, 0);
});

test("duplicates: the newest file wins, writes clean the older copies, removes delete every copy", async () => {
  const drive = fakeDrive();
  drive.put(ROOT, "pages/x.json", json(page("x", "old", 1)));
  drive.put(ROOT, "pages/x.json", json(page("x", "new", 2)), { dup: true });
  const { p } = await device(drive);
  assert.equal((await p.list("pages")).length, 1, "listed once");
  assert.equal(JSON.parse(await p.readText("pages/x.json")).title, "new");
  await p.writeText("pages/x.json", json(page("x", "newest", 3)));
  assert.equal(drive.all(ROOT, "pages/x.json").length, 1, "older duplicate removed");
  assert.equal(JSON.parse(drive.read(ROOT, "pages/x.json")).title, "newest");
  drive.put(ROOT, "pages/x.json", "dup again", { dup: true });
  await p.remove("pages/x.json");
  assert.equal(drive.all(ROOT, "pages/x.json").length, 0);
  // duplicate sub-folders (two devices created pages/ at once): both are listed and read
  const rootId = drive.folderId(ROOT);
  const extra = [...drive.files.values()].length;
  drive.files.set("dupdir", { id: "dupdir", name: "pages", mimeType: "application/vnd.google-apps.folder", parents: [rootId], content: "", createdTime: "2030-01-01T00:00:00Z", modifiedTime: "2030-01-01T00:00:00Z", trashed: false });
  drive.files.set("inDup", { id: "inDup", name: "y.json", mimeType: "application/json", parents: ["dupdir"], content: json(page("y", "Y", 1)), createdTime: "2030-01-01T00:00:00Z", modifiedTime: "2030-01-01T00:00:00Z", trashed: false });
  const { p: p2 } = await device(drive);
  assert.ok((await p2.list("pages")).some((e) => e.name === "y.json"));
  assert.equal(JSON.parse(await p2.readText("pages/y.json")).title, "Y");
  assert.ok(extra > 0);
});

test("search lag: a file created here a moment ago is still listed and read", async () => {
  const drive = fakeDrive();
  const { p } = await device(drive);
  await p.writeText("pages/seed.json", "{}"); // folders exist
  drive.lag.hideNew = 3;
  await p.writeText("pages/fresh.json", json(page("fresh", "F", 1)));
  assert.ok((await p.list("pages")).some((e) => e.name === "fresh.json"));
  assert.equal(JSON.parse(await p.readText("pages/fresh.json")).title, "F");
});

test("the workspace folder: an existing one is reused, a racing second one gives way to the oldest", async () => {
  const drive = fakeDrive();
  drive.put(ROOT, "denotation.json", '{"rev":1}');
  const { p } = await device(drive);
  assert.equal(await p.readText("denotation.json"), '{"rev":1}');
  assert.equal([...drive.files.values()].filter((f) => f.name === ROOT).length, 1);
  // race: another device creates the workspace folder just before this one does
  const d2 = fakeDrive();
  const dev = await device(d2, { folder: "Race" });
  const base = makeFetch(d2);
  let raced = false;
  const racing = async (u, init) => {
    if (!raced && init?.method === "POST" && u.startsWith("https://www.googleapis.com/drive/v3/files") && JSON.parse(init.body).name === "Race") {
      raced = true;
      d2.files.set("older", { id: "older", name: "Race", mimeType: "application/vnd.google-apps.folder", parents: ["root"], content: "", createdTime: "2000-01-01T00:00:00Z", modifiedTime: "2000-01-01T00:00:00Z", trashed: false });
    }
    return base(u, init);
  };
  const p2 = gdriveProvider({ cloud: "gdrive", tokenKey: TK, folder: "Race" }, { fetch: racing, handles: dev.handles, silent: false, sleep: async () => {} });
  await p2.writeText("denotation.json", "{}");
  assert.ok(raced);
  const live = [...d2.files.values()].filter((f) => f.name === "Race" && !f.trashed);
  assert.deepEqual(live.map((f) => f.id), ["older"], "everyone settles on the oldest folder");
  assert.equal(d2.read("Race", "denotation.json"), "{}");
});

test("expired token without a quiet renewal: a permission error, so the location asks to reconnect", async () => {
  const drive = fakeDrive({ tokens: [] });
  const { p } = await device(drive, { expiresAt: Date.now() - 1000 });
  assert.equal(await p.permission(false), "granted", "a stored token counts until a request says otherwise");
  await assert.rejects(p.readText("denotation.json"), (e) => e.name === "NotAllowedError");
  const none = gdriveProvider({ cloud: "gdrive", tokenKey: TK, folder: ROOT }, { handles: memoryHandles(), silent: false });
  assert.equal(await none.permission(false), "prompt");
  // revoked while valid: 401, no renewal possible -> permission error
  const d2 = fakeDrive({ tokens: [] });
  const { p: p2 } = await device(d2);
  await assert.rejects(p2.list("pages"), (e) => e.name === "NotAllowedError");
});

test("throttling: 429 and 403 rateLimitExceeded are retried; other 403s are permission errors", async () => {
  const drive = fakeDrive();
  const { p } = await device(drive);
  await p.writeText("pages/a.json", "{}");
  drive.failNext((u) => u.includes("alt=media"), 429, { "Retry-After": "1" });
  drive.failNext((u) => u.includes("alt=media"), 403, {}, 1, { error: { code: 403, errors: [{ reason: "userRateLimitExceeded" }] } });
  assert.equal(await p.readText("pages/a.json"), "{}");
  drive.failNext((u) => u.includes("alt=media"), 403, {}, 1, { error: { code: 403, errors: [{ reason: "insufficientFilePermissions" }] } });
  await assert.rejects(p.readText("pages/a.json"), (e) => e.name === "NotAllowedError");
});

test("files over the size limit are refused with a warning, never half-written", async () => {
  const drive = fakeDrive();
  const { p } = await device(drive);
  const warnings = [];
  const off = onCloudWarning((w) => warnings.push(w));
  await p.writeText("rows/big.json", "x".repeat(MAX_CLOUD_FILE_BYTES + 1));
  off();
  assert.equal(drive.read(ROOT, "rows/big.json"), undefined);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].path, "rows/big.json");
});

// ---------- the sync engine over Google Drive ----------
test("sync: connect merges (last write wins), a second device sees it, deletes travel as tombstones", async () => {
  const drive = fakeDrive();
  drive.put(ROOT, "pages/a.json", json(page("a", "A remote new", 300)));
  drive.put(ROOT, "pages/c.json", json(page("c", "only remote", 50)));
  drive.put(ROOT, "notes.txt", "keep me");
  const cache = createMemoryAdapter();
  await cache.set("pages", "a", page("a", "A local old", 100));
  await cache.set("pages", "b", page("b", "only local", 200));
  const one = await device(drive);
  const fs = createFolderAdapter(cache, { storage: memStorage(), registry: createLocationRegistry({ storage: memStorage(), handles: one.handles }), mergeOnFocus: false });
  const counts = await fs.connect(one.p);
  assert.deepEqual(counts, { pulled: 2, pushed: 1, deleted: 0 });
  assert.equal((await cache.get("pages", "a")).title, "A remote new");
  assert.equal(JSON.parse(drive.read(ROOT, "pages/b.json")).title, "only local");
  assert.equal(drive.read(ROOT, "notes.txt"), "keep me");
  const m = JSON.parse(drive.read(ROOT, "denotation.json"));
  assert.equal(m.rev, 1);
  assert.equal(fs.status().locations[0].type, "gdrive");
  assert.equal(fs.status().state, "synced");
  // second device
  const cache2 = createMemoryAdapter();
  const two = await device(drive);
  const fs2 = createFolderAdapter(cache2, { storage: memStorage(), registry: createLocationRegistry({ storage: memStorage(), handles: two.handles }), mergeOnFocus: false });
  await fs2.connect(two.p);
  assert.equal((await cache2.get("pages", "b")).title, "only local");
  // delete on device 2 -> tombstone in Drive -> device 1 drops it on its next check
  await fs2.remove("pages", "b");
  await fs2.flush();
  assert.equal(drive.read(ROOT, "pages/b.json"), undefined);
  assert.equal(JSON.parse(drive.read(ROOT, "tombstones/b.json")).collection, "pages");
  const r = await fs.checkNow();
  assert.equal(r.pulled, true, "the manifest stamp changed");
  assert.equal(await cache.get("pages", "b"), null);
  assert.equal((await fs.checkNow()).pulled, false, "unchanged stamp: no pull");
});

test("sync: encryption on and off works unchanged through the Drive provider", async () => {
  const storage = memStorage();
  const keyring = createKeyring({ storage });
  const { file, dek } = await createKeyFile({ pin: "1234", iterations: 1000 });
  keyring.adopt(dek, file);
  const drive = fakeDrive();
  for (let i = 0; i < 4; i++) drive.put(ROOT, `pages/p${i}.json`, json(page(`p${i}`, `Secret ${i}`, 10 + i)));
  const one = await device(drive);
  const cache = createMemoryAdapter();
  const fs = createFolderAdapter(cache, { storage, keyring, registry: createLocationRegistry({ storage, handles: one.handles }), mergeOnFocus: false });
  await fs.connect(one.p);
  const res = await fs.setEncryption(true);
  assert.equal(res[0].error, undefined);
  assert.equal(res[0].changed, 4);
  const tree = drive.tree(ROOT);
  assert.ok(tree["keys.json"]);
  assert.equal(JSON.parse(tree["denotation.json"]).encrypted, true);
  assert.ok(Object.entries(tree).filter(([k]) => k.startsWith("pages/")).every(([, v]) => isEnvelope(JSON.parse(v))));
  assert.ok(!JSON.stringify(tree).includes("Secret 2"));
  // a second browser with the same key reads it
  const two = await device(drive);
  const cache2 = createMemoryAdapter();
  const fs2 = createFolderAdapter(cache2, { storage, keyring, registry: createLocationRegistry({ storage: memStorage(), handles: two.handles }), mergeOnFocus: false });
  await fs2.connect(two.p);
  assert.equal((await cache2.get("pages", "p2")).title, "Secret 2");
  const off = await fs.setEncryption(false);
  assert.equal(off[0].error, undefined);
  const plain = drive.tree(ROOT);
  assert.equal(plain["keys.json"], undefined, "keys.json removed last");
  assert.equal(JSON.parse(plain["pages/p1.json"]).title, "Secret 1");
});

test("sync: a backup on Google Drive receives copies; init rebuilds it from the stored descriptor", async () => {
  const drive = fakeDrive();
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: "" });
  const storage = memStorage();
  const registry = createLocationRegistry({ storage, handles });
  registry.save([{ id: "loc-g1", type: "gdrive", name: "Google Drive: Denotation", role: "backup" }]);
  await handles.put("loc:loc-g1", { cloud: "gdrive", v: 1, tokenKey: TK, folder: ROOT, space: "drive" });
  const cache = createMemoryAdapter();
  await cache.set("pages", "p", page("p", "Backed up", 5));
  // the registry builds providers with the default fetch: route it to the fake for this test
  const prevFetch = globalThis.fetch;
  globalThis.fetch = makeFetch(drive);
  try {
    const fs = createFolderAdapter(cache, { storage, registry, mergeOnFocus: false });
    const r = await fs.init();
    assert.deepEqual(r.needsPermission, []);
    await fs.backupNow();
    assert.equal(JSON.parse(drive.read(ROOT, "pages/p.json")).title, "Backed up");
    assert.equal(fs.status().locations[0].state, "synced");
    await fs.removeLocation("loc-g1");
    assert.equal(await handles.get(TK), null, "the token goes with the location");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// ---------- full access (scope drive), confined to the workspace folder ----------
const FULL = "https://www.googleapis.com/auth/drive";
const FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

test("full access: handle, name, scope; drive and drive.file never stand in for each other", () => {
  assert.equal(sanitizeGdriveHandle({ cloud: "gdrive", tokenKey: TK, folder: "W", space: "full" }).space, "full");
  assert.equal(sanitizeGdriveHandle({ cloud: "gdrive", tokenKey: TK, folder: "W", space: "appdata" }).space, "appdata");
  assert.equal(gdriveName({ folder: "W", space: "full" }), "Google Drive (full access): W");
  assert.equal(gdriveName({ folder: "W", space: "drive" }), "Google Drive: W");
  assert.equal(gdriveScope("full"), FULL);
  assert.equal(gdriveScope("drive"), FILE_SCOPE);
  assert.equal(gdriveScope("appdata"), "https://www.googleapis.com/auth/drive.appdata");
  assert.equal(gdriveScope("weird"), FILE_SCOPE);
  const res = (scope) => ({ access_token: "t", token_type: "Bearer", expires_in: "3599", scope });
  assert.throws(() => tokenRecord("google", res(FILE_SCOPE), { wantScope: FULL }), /wasn't granted/);
  assert.throws(() => tokenRecord("google", res(FULL), { wantScope: FILE_SCOPE }), /wasn't granted/);
  assert.equal(tokenRecord("google", res(`openid ${FULL}`), { wantScope: FULL }).scope, `openid ${FULL}`);
  // the same My Drive folder whether reached with drive.file or full access; the app folder is a different place
  const loc = (space, id = "perm-1") => ({ cloud: "gdrive", folder: "Notes", space, account: { id } });
  assert.equal(sameCloudFolder(loc("full"), loc("drive")), true);
  assert.equal(sameCloudFolder(loc("full"), loc("appdata")), false);
  assert.equal(sameCloudFolder(loc("full"), loc("full", "perm-2")), false);
});

test("full access: sign-in asks Google for the full drive scope", async () => {
  const win = {
    location: { href: "https://example.test/app/", origin: "https://example.test", pathname: "/app/", search: "", hash: "", assign(u) { win.assigned = u; } },
    document: { body: {} },
    addEventListener() {}
  };
  const handles = memoryHandles();
  connectGdrive({ folder: "Notes", space: "full", mode: "redirect", win, handles }).catch(() => {}); // never resolves: the page would leave
  for (let i = 0; i < 100 && !win.assigned; i++) await new Promise((r) => setTimeout(r, 0));
  assert.ok(win.assigned, "the page was sent to Google");
  const u = new URL(win.assigned);
  assert.equal(u.origin, "https://accounts.google.com");
  assert.equal(u.searchParams.get("scope"), FULL);
  assert.equal(u.searchParams.get("include_granted_scopes"), "false");
});

test("full access: files already in the folder are read; Google Docs and files elsewhere are left alone", async () => {
  const drive = fakeDrive();
  // made before linking (Drive for desktop, by hand): not created by this app
  drive.put(ROOT, "denotation.json", '{"rev":4}');
  drive.put(ROOT, "pages/old.json", json(page("old", "From before", 7)));
  drive.put(ROOT, "notes.txt", "keep me");
  const rootId = drive.folderId(ROOT);
  const t = "2026-01-01T00:00:00Z";
  drive.files.set("gdoc", { id: "gdoc", name: "Plan", mimeType: "application/vnd.google-apps.document", parents: [rootId], content: "", createdTime: t, modifiedTime: t, trashed: false });
  drive.files.set("toplevel", { id: "toplevel", name: "denotation.json", mimeType: "application/json", parents: ["root"], content: "not this one", createdTime: t, modifiedTime: t, trashed: false });
  const { p, fetch } = await device(drive, { space: "full" });
  assert.equal(p.name, "Google Drive (full access): Denotation");
  assert.equal(await p.readText("denotation.json"), '{"rev":4}');
  assert.deepEqual((await p.list("pages")).map((e) => e.name), ["old.json"]);
  assert.equal(JSON.parse(await p.readText("pages/old.json")).title, "From before");
  const top = (await p.list("")).map((e) => e.name).sort();
  assert.deepEqual(top, ["denotation.json", "notes.txt", "pages"], "the Google Doc isn't listed");
  await p.writeText("pages/old.json", json(page("old", "Edited", 8)));
  assert.equal(drive.all(ROOT, "pages/old.json").length, 1, "updated in place");
  await p.remove("pages/old.json");
  assert.equal(drive.stats.trash, 1, "full access deletes go to the trash");
  assert.equal(drive.files.get("toplevel").content, "not this one");
  assert.equal(drive.read(ROOT, "notes.txt"), "keep me");
  assert.ok(!fetch.calls.some((c) => /\/files\/(gdoc|toplevel)\b/.test(c.url)), "nothing outside the folder (or native) is fetched by id");
  assert.ok(fetch.calls.some((c) => c.url.includes("spaces=drive")));
});

test("full access: a search result outside the workspace folder is never used by id", async () => {
  const drive = fakeDrive();
  const t = "2026-01-01T00:00:00Z";
  // a real file elsewhere in the Drive, that a by-id request would happily read, overwrite or trash
  drive.files.set("outside", { id: "outside", name: "evil.json", mimeType: "application/json", parents: ["elsewhere"], content: "theirs", createdTime: t, modifiedTime: "2030-01-01T00:00:00Z", trashed: false });
  const base = makeFetch(drive);
  let pagesId = null;
  const calls = [];
  // a misbehaving search: answers questions about pages/ with that outside file too
  const fetch = async (u, init = {}) => {
    calls.push({ url: String(u), method: init.method ?? "GET" });
    const res = await base(u, init);
    const url = new URL(u);
    if (!pagesId || url.pathname !== "/drive/v3/files" || (init.method ?? "GET") !== "GET" || !(url.searchParams.get("q") ?? "").includes(`'${pagesId}' in parents`)) return res;
    const b = await res.json();
    const f = drive.files.get("outside");
    b.files = [...(b.files ?? []), { id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents, createdTime: f.createdTime, modifiedTime: f.modifiedTime, trashed: false }];
    return new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: FULL, account: { id: "perm-1", hint: "" } });
  const p = gdriveProvider({ cloud: "gdrive", v: 1, tokenKey: TK, folder: ROOT, space: "full", account: { id: "perm-1", hint: "" } }, { fetch, handles, sleep: async () => {}, silent: false });
  await p.writeText("pages/seed.json", "{}");
  pagesId = drive.folderId(ROOT, "pages", false);
  assert.ok(pagesId);
  assert.deepEqual((await p.list("pages")).map((e) => e.name), ["seed.json"], "not listed");
  assert.equal(await p.readText("pages/evil.json"), null, "not read");
  await p.writeText("pages/evil.json", "{}"); // a new file in pages/, not an overwrite of theirs
  await p.remove("pages/evil.json");
  const f = drive.files.get("outside");
  assert.equal(f.content, "theirs");
  assert.equal(f.trashed, false);
  assert.ok(!calls.some((c) => c.url.includes("/files/outside")), "no request ever names the outside id");
});

// ---------- full access with a folder picked anywhere in My Drive (folderId) ----------
const FOLDER = "application/vnd.google-apps.folder";
const T0 = "2026-01-01T00:00:00Z";
/** My Drive/Work/Notes/folder_a (plus readme.txt in Notes and a decoy "Denotation" at the top) -> ids. */
function nested(drive) {
  const mkf = (id, name, parent, mimeType = FOLDER, content = "") => drive.files.set(id, { id, name, mimeType, parents: [parent], content, createdTime: T0, modifiedTime: T0, trashed: false });
  mkf("workfolder01", "Work", "root");
  mkf("notesfolder1", "Notes", "workfolder01");
  mkf("folderaaaaa1", "folder_a", "notesfolder1");
  mkf("readmefile01", "readme.txt", "notesfolder1", "text/plain", "not a folder");
  mkf("decoyroot001", ROOT, "root");
  return { work: "workfolder01", notes: "notesfolder1", a: "folderaaaaa1" };
}
async function pickedDevice(drive, folderId, { wrap } = {}) {
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: FULL, account: { id: "perm-1", hint: "" } });
  const base = makeFetch(drive);
  const fetch = wrap ? wrap(base) : base;
  const p = gdriveProvider({ cloud: "gdrive", v: 1, tokenKey: TK, folder: "folder_a", folderId, path: "Work/Notes/folder_a", space: "full", account: { id: "perm-1", hint: "" } }, { fetch, handles, sleep: async () => {}, silent: false });
  return { p, handles, fetch: base };
}
const qOf = (c) => new URL(c.url).searchParams.get("q") ?? "";

test("picked folder: handle keeps folderId and path only for full access; any Drive folder name is allowed", () => {
  const base = { cloud: "gdrive", tokenKey: TK, folder: "a:b #1", folderId: "folderaaaaa1", path: "Work/Notes/a:b #1", space: "full" };
  const h = sanitizeGdriveHandle(base);
  assert.equal(h.folderId, "folderaaaaa1");
  assert.equal(h.folder, "a:b #1");
  assert.equal(h.path, "Work/Notes/a:b #1");
  assert.equal(gdriveName(h), "Google Drive (full access): Work/Notes/a:b #1");
  // not full access: folderId is dropped and the typed-name rules apply again
  assert.equal(sanitizeGdriveHandle({ ...base, space: "drive" }), null);
  const d = sanitizeGdriveHandle({ ...base, folder: "Notes", space: "drive" });
  assert.equal(d.folderId, undefined);
  assert.equal(d.path, undefined);
  assert.equal(sanitizeGdriveHandle({ ...base, folder: "Notes", space: "appdata" }).folderId, undefined);
  // bad ids are dropped (and then the folder name must be a valid typed name)
  for (const folderId of ["short", "../../etc/x", "a b c d e f g h", "x".repeat(201), 42]) {
    const x = sanitizeGdriveHandle({ ...base, folder: "Notes", folderId });
    assert.equal(x.folderId, undefined, String(folderId));
    assert.equal(x.path, undefined);
  }
  assert.equal(sanitizeGdriveHandle({ ...base, folderId: "short" }), null);
  // display text: control characters stripped, path capped at 300, a missing path falls back to the name
  const long = sanitizeGdriveHandle({ ...base, folder: "x\u0000y\n", path: `${"p".repeat(150)}/${"q".repeat(150)}/${"r".repeat(150)}` });
  assert.equal(long.folder, "xy");
  assert.ok(long.path.length <= 300);
  assert.ok(long.path.endsWith("r".repeat(150)));
  assert.equal(sanitizeGdriveHandle({ ...base, path: undefined }).path, "a:b #1");
  assert.equal(sanitizeGdriveHandle({ ...base, folder: "", path: "" }).folder, "Folder");
  assert.equal(pathSegment("a/b"), "a∕b", "a slash in a name never reads as a level");
  assert.equal(gdrivePickedHandle({ tokenKey: TK, account: null, folderId: "folderaaaaa1", name: "folder_a", path: "Work/folder_a" }).space, "full");
});

test("picked folder: the provider uses the id, never searches by name at the top, never creates the workspace folder", async () => {
  const drive = fakeDrive();
  const ids = nested(drive);
  const { p, fetch } = await pickedDevice(drive, ids.a);
  assert.equal(p.name, "Google Drive (full access): Work/Notes/folder_a");
  assert.equal(await p.readText("denotation.json"), null);
  await p.writeText("denotation.json", '{"rev":1}');
  await p.writeText("pages/a.json", json(page("a", "A", 1)));
  assert.equal(JSON.parse(await p.readText("pages/a.json")).title, "A");
  assert.deepEqual((await p.list("")).map((e) => e.name).sort(), ["denotation.json", "pages"]);
  // everything landed inside folder_a
  const kids = (parent) => [...drive.files.values()].filter((f) => !f.trashed && f.parents.includes(parent));
  assert.deepEqual(kids(ids.a).map((f) => f.name).sort(), ["denotation.json", "pages"]);
  const pages = kids(ids.a).find((f) => f.name === "pages");
  assert.deepEqual(kids(pages.id).map((f) => f.name), ["a.json"]);
  assert.equal(kids("decoyroot001").length, 0, "the top-level folder of the same name is untouched");
  assert.equal(kids("root").length, 2, "nothing new at the top of My Drive");
  // no name lookup pinned to My Drive's top, no folder created there
  assert.ok(!fetch.calls.some((c) => c.method === "GET" && qOf(c).includes("'root' in parents")), "never searches the top of My Drive");
  const posts = fetch.calls.filter((c) => c.method === "POST" && c.url.startsWith("https://www.googleapis.com/drive/v3/files"));
  assert.equal(posts.length, 1, "only pages/ was created");
  // the only by-id request on the picked folder is the metadata check
  const byId = fetch.calls.filter((c) => c.url.includes(`/files/${ids.a}`));
  assert.equal(byId.length, 1);
  assert.equal(byId[0].method, "GET");
  assert.equal(new URL(byId[0].url).searchParams.get("fields"), "id,name,mimeType,trashed");
  await p.remove("pages/a.json");
  assert.equal(drive.stats.trash, 1);
});

test("picked folder: refused when it is gone, in the trash or not a folder; nothing is written", async () => {
  const gone = /deleted or moved to the trash\. Remove the location and add it again\./;
  {
    const drive = fakeDrive();
    nested(drive);
    const { p } = await pickedDevice(drive, "missingfold1");
    await assert.rejects(p.readText("denotation.json"), gone);
    await assert.rejects(p.writeText("denotation.json", "{}"), gone);
  }
  {
    const drive = fakeDrive();
    const ids = nested(drive);
    drive.files.get(ids.a).trashed = true;
    const { p, fetch } = await pickedDevice(drive, ids.a);
    await assert.rejects(p.writeText("denotation.json", "{}"), gone);
    await assert.rejects(p.list(""), gone);
    assert.ok(!fetch.calls.some((c) => c.method !== "GET"), "nothing created or changed");
  }
  {
    const drive = fakeDrive();
    nested(drive);
    const { p, fetch } = await pickedDevice(drive, "readmefile01");
    await assert.rejects(p.readText("denotation.json"), /isn't a folder/);
    await assert.rejects(p.writeText("denotation.json", "{}"), /isn't a folder/);
    assert.ok(!fetch.calls.some((c) => c.url.includes("alt=media") || c.method !== "GET"), "the file is never read or changed");
    assert.equal(drive.files.get("readmefile01").content, "not a folder");
  }
});

test("picked folder: a search result outside the picked folder is still never used by id", async () => {
  const drive = fakeDrive();
  const ids = nested(drive);
  drive.files.set("outsidefile1", { id: "outsidefile1", name: "evil.json", mimeType: "application/json", parents: [ids.notes], content: "theirs", createdTime: T0, modifiedTime: "2030-01-01T00:00:00Z", trashed: false });
  const calls = [];
  const { p } = await pickedDevice(drive, ids.a, {
    wrap: (base) => async (u, init = {}) => {
      calls.push(String(u));
      const res = await base(u, init);
      const url = new URL(u);
      if (url.pathname !== "/drive/v3/files" || (init.method ?? "GET") !== "GET" || !(url.searchParams.get("q") ?? "").includes("in parents")) return res;
      const b = await res.json();
      const f = drive.files.get("outsidefile1");
      b.files = [...(b.files ?? []), { id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents, createdTime: f.createdTime, modifiedTime: f.modifiedTime, trashed: false }];
      return new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  assert.equal(await p.readText("evil.json"), null);
  await p.writeText("evil.json", "{}");
  await p.remove("evil.json");
  assert.equal(drive.files.get("outsidefile1").content, "theirs");
  assert.equal(drive.files.get("outsidefile1").trashed, false);
  assert.ok(!calls.some((u) => u.includes("/files/outsidefile1")));
});

test("folder browser: lists only folders (by name, paginated), creates folders, never touches file contents", async () => {
  const drive = fakeDrive();
  const ids = nested(drive);
  drive.files.set("topfile00001", { id: "topfile00001", name: "budget.json", mimeType: "application/json", parents: ["root"], content: "secret", createdTime: T0, modifiedTime: T0, trashed: false });
  drive.files.set("trashedfold1", { id: "trashedfold1", name: "Old", mimeType: FOLDER, parents: ["root"], content: "", createdTime: T0, modifiedTime: T0, trashed: true });
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: FULL, account: { id: "perm-1", hint: "" } });
  const fetch = makeFetch(drive);
  const b = gdriveFolderBrowser(TK, { fetch, handles, sleep: async () => {} });
  const top = await b.list("root");
  assert.deepEqual(top.folders.map((f) => f.name).sort(), [ROOT, "Work"], "no files, nothing trashed");
  assert.deepEqual((await b.list(ids.work)).folders, [{ id: ids.notes, name: "Notes" }]);
  assert.deepEqual((await b.list(ids.notes)).folders.map((f) => f.name), ["folder_a"], "readme.txt isn't listed");
  const q0 = qOf(fetch.calls.find((c) => qOf(c).includes(`'${ids.notes}' in parents`)));
  assert.match(q0, /mimeType = 'application\/vnd\.google-apps\.folder'/);
  assert.match(q0, /trashed = false/);
  assert.ok(fetch.calls.filter((c) => c.method === "GET" && c.url.includes("/files?")).every((c) => new URL(c.url).searchParams.get("orderBy") === "name"));
  // pagination
  drive.pageSize = 1;
  const first = await b.list("root");
  assert.equal(first.folders.length, 1);
  assert.ok(first.next);
  const second = await b.list("root", first.next);
  assert.equal(second.folders.length, 1);
  assert.notEqual(second.folders[0].id, first.folders[0].id);
  drive.pageSize = undefined;
  // create in the folder being browsed, with the typed-name rules
  const made = await b.create("Denotation", ids.notes);
  assert.deepEqual(drive.files.get(made.id).parents, [ids.notes]);
  assert.equal(drive.files.get(made.id).mimeType, FOLDER);
  await assert.rejects(b.create("a/b", ids.notes), /folder name/);
  await assert.rejects(b.create("ok", "../x"), /Unknown/);
  await assert.rejects(b.list("bad id!"), /Unknown/);
  // meta: folders only
  assert.deepEqual(await b.meta(ids.a), { id: ids.a, name: "folder_a" });
  assert.equal(await b.meta("readmefile01"), null);
  assert.equal(await b.meta("missingfold1"), null);
  assert.equal(await b.meta("bad"), null);
  // never downloads, uploads, patches or deletes
  assert.ok(!fetch.calls.some((c) => c.url.includes("alt=media") || c.url.includes("/upload/") || c.method === "PATCH" || c.method === "DELETE"));
  assert.equal(drive.files.get("topfile00001").content, "secret");
  // an expired sign-in is a permission error (no quiet renewal)
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() - 1, scope: FULL });
  await assert.rejects(b.list("root"), (e) => e.name === "NotAllowedError");
  assert.throws(() => gdriveFolderBrowser("tok:microsoft:0123456789abcdef0123"), /damaged/);
});

test("picked folder: sameCloudFolder compares ids; a nested pick never matches a top-level name", () => {
  const pick = (folderId, path, id = "perm-1") => ({ cloud: "gdrive", folder: path.split("/").pop(), folderId, path, space: "full", account: { id } });
  const named = (folder, space = "drive", id = "perm-1") => ({ cloud: "gdrive", folder, space, account: { id } });
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Work/Notes/folder_a"), pick("folderaaaaa1", "Elsewhere/renamed")), true, "same id");
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Work/x"), pick("folderbbbbb1", "Work/x")), false, "same path, other id");
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Work/x"), pick("folderaaaaa1", "Work/x", "perm-2")), false, "other account");
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Notes"), named("notes")), true, "top-level pick vs typed name");
  assert.equal(sameCloudFolder(named("Notes", "full"), pick("folderaaaaa1", "Notes")), true);
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Work/Notes"), named("Notes")), false, "nested pick vs top-level name");
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Notes"), named("Notes", "appdata")), false, "the app folder stays distinct");
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Notes"), named("Notes", "drive", "perm-2")), false);
  assert.equal(sameCloudFolder(pick("folderaaaaa1", "Notes"), named("Other")), false);
  assert.equal(sameCloudFolder({ ...pick("folderaaaaa1", "Notes"), path: undefined }, named("Notes")), true, "no path: treated as top level");
});

test("picked folder: a redirect sign-in stores the token and hands the pick to the UI once", async () => {
  const drive = fakeDrive({ tokens: ["gat-1"] });
  const fetch = makeFetch(drive);
  const hs = memoryHandles();
  const mkWin = (u) => {
    const w = { history: { state: null, replaceState(_s, _t, url) { w.location = loc(new URL(url, w.location.href).href); } }, addEventListener() {}, document: { body: {} } };
    const loc = (x) => {
      const p = new URL(x);
      return { href: p.href, origin: p.origin, pathname: p.pathname, search: p.search, hash: p.hash, assign(v) { w.assigned = v; } };
    };
    w.parent = w;
    w.location = loc(u);
    return w;
  };
  const win = mkWin("https://example.test/app/#page-1");
  signInGdrivePick({ role: "main", mode: "redirect", win, handles: hs }).catch(() => {}); // the page would leave
  for (let i = 0; i < 200 && !win.assigned; i++) await new Promise((r) => setTimeout(r, 5));
  const auth = new URL(win.assigned);
  assert.equal(auth.searchParams.get("scope"), FULL);
  const state = auth.searchParams.get("state");
  const back = mkWin(`https://example.test/app/#access_token=gat-1&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(FULL)}&state=${state}`);
  const r = await handleRedirect({ win: back, handles: hs, fetch });
  assert.equal(r.handled, true);
  const notice = takeRedirectNotice();
  assert.equal(notice.text, "Signed in to Google Drive. Choose the workspace folder.", JSON.stringify(notice));
  const pick = takePendingGdrivePick();
  assert.equal(pick.role, "main");
  assert.equal(pick.account.id, "perm-1");
  assert.equal((await tokenStore(hs).get(pick.tokenKey)).accessToken, "gat-1");
  assert.equal(takePendingGdrivePick(), null, "only once");
  assert.ok(!back.location.href.includes("access_token"), "the token left the address bar");
});

test("picked folder: survives the stored descriptor and the next boot; the same folder can't be added twice", async () => {
  const drive = fakeDrive();
  const ids = nested(drive);
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: FULL, account: { id: "perm-1", hint: "" } });
  const storage = memStorage();
  const handle = gdrivePickedHandle({ tokenKey: TK, account: { id: "perm-1", hint: "" }, folderId: ids.a, name: "folder_a", path: "Work/Notes/folder_a" });
  const cache = createMemoryAdapter();
  await cache.set("pages", "p", page("p", "Picked", 5));
  const prevFetch = globalThis.fetch;
  const fetch = makeFetch(drive);
  globalThis.fetch = fetch;
  const kids = (parent) => [...drive.files.values()].filter((f) => !f.trashed && f.parents.includes(parent));
  try {
    const registry = createLocationRegistry({ storage, handles });
    const fs = createFolderAdapter(cache, { storage, registry, mergeOnFocus: false });
    await fs.init();
    const added = await fs.addLocation(gdriveProvider(handle, { handles }), { role: "backup" });
    await fs.backupNow();
    assert.ok(kids(ids.a).some((f) => f.name === "pages"), "copied into the picked folder");
    const stored = await handles.get(`loc:${added.id}`);
    assert.equal(stored.folderId, ids.a, "the stored descriptor keeps the id");
    assert.equal(stored.path, "Work/Notes/folder_a");
    assert.equal(fs.status().locations[0].name, "Google Drive (full access): Work/Notes/folder_a");
    // the same folder again (even under another path) is refused
    const again = gdrivePickedHandle({ tokenKey: "tok:google:00000000000000000000aaaa", account: { id: "perm-1", hint: "" }, folderId: ids.a, name: "folder_a", path: "Moved/folder_a" });
    await assert.rejects(fs.addLocation(gdriveProvider(again, { handles }), { role: "backup" }), /already connected/);
    // next boot: a fresh adapter rebuilds the provider from the stored descriptor
    fetch.calls.length = 0;
    await cache.set("pages", "q", page("q", "After boot", 6));
    const fs2 = createFolderAdapter(cache, { storage, registry: createLocationRegistry({ storage, handles }), mergeOnFocus: false });
    const r = await fs2.init();
    assert.deepEqual(r.needsPermission, []);
    await fs2.backupNow();
    const pages = kids(ids.a).find((f) => f.name === "pages");
    assert.ok(kids(pages.id).some((f) => f.name === "q.json"), "still the picked folder after the reboot");
    assert.ok(!fetch.calls.some((c) => c.method === "GET" && qOf(c).includes("'root' in parents")), "never looked up by name");
    assert.equal(kids("root").length, 2, "nothing created at the top of My Drive");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// ---------- "Change folder…": point an existing location at another folder ----------
const ACCT = { id: "perm-1", hint: "" };
const TK2 = "tok:google:fedcba9876543210fedc";
/** Every file inside a Drive folder (recursively): id -> snapshot of the file. */
function subtree(drive, rootId) {
  const out = new Map();
  const walk = (id) => {
    for (const f of drive.files.values()) {
      if (!f.parents.includes(id)) continue;
      out.set(f.id, JSON.stringify(f));
      if (f.mimeType === FOLDER) walk(f.id);
    }
  };
  walk(rootId);
  return out;
}
async function changeSetup({ tokens = [[TK, FULL]] } = {}) {
  const drive = fakeDrive();
  const ids = nested(drive);
  drive.files.set("folderbbbbb1", { id: "folderbbbbb1", name: "folder_b", mimeType: FOLDER, parents: [ids.work], content: "", createdTime: T0, modifiedTime: T0, trashed: false });
  const handles = memoryHandles();
  for (const [key, scope] of tokens) await handles.put(key, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope, account: ACCT });
  const fetch = makeFetch(drive);
  const storage = memStorage();
  const registry = createLocationRegistry({ storage, handles });
  const cache = createMemoryAdapter();
  const fs = createFolderAdapter(cache, { storage, registry, mergeOnFocus: false });
  const prov = (h) => gdriveProvider(h, { handles, fetch, sleep: async () => {}, silent: false });
  const picked = (folderId, name, path, tokenKey = TK) => gdrivePickedHandle({ tokenKey, account: ACCT, folderId, name, path });
  return { drive, ids, handles, fetch, storage, registry, cache, fs, prov, picked, B: "folderbbbbb1" };
}
const kidsOf = (drive, parent) => [...drive.files.values()].filter((f) => !f.trashed && f.parents.includes(parent));
const readIn = (drive, folderId, path) => {
  const [dir, name] = path.includes("/") ? path.split("/") : ["", path];
  const d = dir ? kidsOf(drive, folderId).find((f) => f.name === dir && f.mimeType === FOLDER) : { id: folderId };
  return d ? kidsOf(drive, d.id).find((f) => f.name === name)?.content : undefined;
};

test("change folder: a full-access main moves to another folder in place; role, mode and interval stay; the old folder is untouched", async () => {
  const { drive, ids, handles, cache, fs, prov, picked, B, storage } = await changeSetup();
  await cache.set("pages", "a", page("a", "A local", 100));
  await cache.set("pages", "b", page("b", "B local", 100));
  const added = await fs.addLocation(prov(picked(ids.a, "folder_a", "Work/Notes/folder_a")), { role: "main" });
  fs.setPushMinutes(15);
  assert.ok(readIn(drive, ids.a, "pages/a.json"), "synced with the first folder");
  // the new folder already holds a remote-only page and an older copy of "a"
  drive.files.set("pagesbbbbbb1", { id: "pagesbbbbbb1", name: "pages", mimeType: FOLDER, parents: [B], content: "", createdTime: T0, modifiedTime: T0, trashed: false });
  for (const [id, title, at] of [["r", "Remote only", 50], ["a", "A old in B", 10]]) drive.files.set(`file${id}bbbbbbb1`, { id: `file${id}bbbbbbb1`, name: `${id}.json`, mimeType: "application/json", parents: ["pagesbbbbbb1"], content: json(page(id, title, at)), createdTime: T0, modifiedTime: T0, trashed: false });
  // queued local work, not pushed yet: an edit and a delete
  await fs.set("pages", "c", page("c", "C new", 200));
  await fs.remove("pages", "b");
  const oldTree = subtree(drive, ids.a);
  const r = await fs.changeLocation(added.id, prov(picked(B, "folder_b", "Work/folder_b")));
  assert.ok(r.counts, "the first sync ran (a merge, like adding a main)");
  const [loc] = fs.status().locations;
  assert.equal(loc.id, added.id);
  assert.equal(loc.role, "main");
  assert.equal(loc.state, "synced");
  assert.equal(loc.name, "Google Drive (full access): Work/folder_b");
  assert.ok(loc.lastSyncAt > 0);
  assert.equal(fs.mode, "auto");
  assert.equal(fs.pushMinutes, 15);
  assert.equal(JSON.parse(storage.getItem("denotion:folder-sync")).pushMinutes, 15);
  // merged both ways; nothing local was lost because the new folder lacked it
  assert.equal((await cache.get("pages", "a")).title, "A local");
  assert.equal((await cache.get("pages", "c")).title, "C new");
  assert.equal((await cache.get("pages", "r")).title, "Remote only");
  assert.equal(await cache.get("pages", "b"), null, "the queued delete stays deleted");
  assert.equal(JSON.parse(readIn(drive, B, "pages/a.json")).title, "A local");
  assert.equal(JSON.parse(readIn(drive, B, "pages/c.json")).title, "C new");
  assert.equal(JSON.parse(readIn(drive, B, "tombstones/b.json")).collection, "pages");
  assert.ok(readIn(drive, B, "denotation.json"));
  // the old folder: not one file written, trashed or deleted
  assert.deepEqual(subtree(drive, ids.a), oldTree);
  // stored in place, same sign-in
  const stored = await handles.get(`loc:${added.id}`);
  assert.equal(stored.folderId, B);
  assert.equal(stored.path, "Work/folder_b");
  assert.equal(stored.tokenKey, TK);
  assert.ok(await handles.get(TK), "the location's own sign-in is kept");
  // later edits go to the new folder only
  await fs.set("pages", "d", page("d", "D", 300));
  await fs.flush();
  assert.ok(readIn(drive, B, "pages/d.json"));
  assert.deepEqual(subtree(drive, ids.a), oldTree);
});

test("change folder: a drive.file backup converts to full access under a new token; the old token is deleted; copies go to the new folder", async () => {
  const { drive, handles, cache, fs, prov, picked, B, registry } = await changeSetup({ tokens: [[TK, FILE_SCOPE], [TK2, FULL]] });
  await cache.set("pages", "p", page("p", "Backed up", 5));
  await cache.set("rows", "w", { id: "w", dbId: "db", values: {}, createdAt: 1, updatedAt: 2 });
  await cache.set("pages", "q", page("q", "Deleted later", 5));
  const added = await fs.addLocation(prov({ cloud: "gdrive", v: 1, tokenKey: TK, folder: ROOT, space: "drive", account: ACCT }), { role: "backup" });
  await fs.remove("pages", "q");
  await fs.backupNow();
  const rootId = drive.folderId(ROOT, "", false);
  assert.ok(readIn(drive, rootId, "pages/p.json"));
  assert.ok(readIn(drive, rootId, "tombstones/q.json"));
  const oldTree = subtree(drive, rootId);
  const r = await fs.changeLocation(added.id, prov(picked(B, "folder_b", "Work/folder_b", TK2)));
  assert.equal(r.unchanged, undefined);
  const [loc] = fs.status().locations;
  assert.equal(loc.id, added.id);
  assert.equal(loc.role, "backup");
  assert.equal(loc.name, "Google Drive (full access): Work/folder_b");
  // a full copy in the new folder, rebuilt from scratch (not "already there" from the old folder's listing)
  assert.equal(JSON.parse(readIn(drive, B, "pages/p.json")).title, "Backed up");
  assert.ok(readIn(drive, B, "rows/w.json"));
  assert.ok(readIn(drive, B, "denotation.json"), "the manifest is written to the new backup");
  assert.equal(JSON.parse(readIn(drive, B, "tombstones/q.json")).collection, "pages", "the old folder's listing isn't reused");  assert.deepEqual(subtree(drive, rootId), oldTree, "nothing touched in the old folder");
  const stored = await handles.get(`loc:${added.id}`);
  assert.equal(stored.space, "full");
  assert.equal(stored.tokenKey, TK2);
  assert.equal(await handles.get(TK), null, "the drive.file sign-in is deleted");
  assert.ok(await handles.get(TK2));
  assert.deepEqual(registry.list().map((l) => [l.id, l.role]), [[added.id, "backup"]]);
});

test("change folder: cancel and the same folder change nothing; another location's folder is refused", async () => {
  const { drive, ids, handles, cache, fs, prov, picked, B, registry } = await changeSetup({ tokens: [[TK, FULL], [TK2, FULL]] });
  await cache.set("pages", "p", page("p", "P", 5));
  const main = await fs.addLocation(prov(picked(ids.a, "folder_a", "Work/Notes/folder_a")), { role: "main" });
  const backup = await fs.addLocation(prov(picked(B, "folder_b", "Work/folder_b", TK2)), { role: "backup" });
  const snap = async () => JSON.stringify({ locs: registry.list(), status: fs.status().locations, h1: await handles.get(`loc:${main.id}`), h2: await handles.get(`loc:${backup.id}`), t1: await handles.get(TK), t2: await handles.get(TK2), files: [...drive.files.values()] });
  const before = await snap();
  // another location's folder: refused before anything changes (the browser keeps its dialog open)
  await assert.rejects(fs.checkLocationChange(main.id, prov(picked(B, "folder_b", "Elsewhere/folder_b"))), /already uses that folder/);
  await assert.rejects(fs.changeLocation(main.id, prov(picked(B, "folder_b", "Work/folder_b"))), /already uses that folder/);
  // the same folder: a no-op
  assert.deepEqual(await fs.checkLocationChange(main.id, prov(picked(ids.a, "folder_a", "Work/Notes/folder_a"))), { unchanged: true });
  assert.deepEqual(await fs.changeLocation(main.id, prov(picked(ids.a, "folder_a", "Moved/folder_a"))), { id: main.id, unchanged: true });
  // cancel after a fresh full-access sign-in: the UI deletes only that new token and never calls changeLocation
  const fresh = "tok:google:00000000000000000000cccc";
  await tokenStore(handles).put(fresh, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: FULL, account: ACCT });
  await tokenStore(handles).delete(fresh);
  assert.equal(await handles.get(fresh), null);
  assert.equal(await snap(), before, "locations, handles, tokens and Drive exactly as before");
  await assert.rejects(fs.changeLocation("loc-missing", prov(picked(B, "folder_b", "Work/folder_b"))), /That storage location no longer exists/);
});

test("change folder: a drive.file location moving to full access on the same-named folder is a real change", async () => {
  const { fs, prov, picked, cache } = await changeSetup({ tokens: [[TK, FILE_SCOPE], [TK2, FULL]] });
  await cache.set("pages", "p", page("p", "P", 5));
  const added = await fs.addLocation(prov({ cloud: "gdrive", v: 1, tokenKey: TK, folder: ROOT, space: "drive", account: ACCT }), { role: "backup" });
  // the top-level "Denotation" folder picked with full access: sameCloudFolder calls it the same, but access changes
  const top = picked("decoyroot001", ROOT, ROOT, TK2);
  assert.equal(sameCloudFolder(top, { cloud: "gdrive", folder: ROOT, space: "drive" }), true);
  assert.deepEqual(await fs.checkLocationChange(added.id, prov(top)), { unchanged: false });
});

test("change folder: with encryption on, the new folder is treated as a freshly connected main (it gets encrypted)", async () => {
  const { drive, ids, handles, fetch, storage, cache, picked, B } = await changeSetup();
  const keyring = createKeyring({ storage });
  const { file, dek } = await createKeyFile({ pin: "1234", iterations: 1000 });
  keyring.adopt(dek, file);
  const registry = createLocationRegistry({ storage, handles });
  const fs = createFolderAdapter(cache, { storage, keyring, registry, mergeOnFocus: false });
  const prov = (h) => gdriveProvider(h, { handles, fetch, sleep: async () => {}, silent: false });
  await cache.set("pages", "s", page("s", "Secret", 5));
  const added = await fs.addLocation(prov(picked(ids.a, "folder_a", "Work/Notes/folder_a")), { role: "main" });
  assert.equal((await fs.setEncryption(true))[0].error, undefined);
  // the new folder already has a plain manifest from some other use
  drive.files.set("manifestbbb1", { id: "manifestbbb1", name: "denotation.json", mimeType: "application/json", parents: [B], content: JSON.stringify({ app: "denotation", format: "json", version: 1, rev: 3, writer: "w-otherdevice1", updatedAt: 1 }), createdTime: T0, modifiedTime: T0, trashed: false });
  await fs.changeLocation(added.id, prov(picked(B, "folder_b", "Work/folder_b")));
  assert.equal(fs.status().locations[0].state, "synced", fs.status().locations[0].error);
  assert.equal(keyring.settings().files, true, "this device's setting is kept, not switched off to follow the new folder");
  assert.equal(JSON.parse(readIn(drive, B, "denotation.json")).encrypted, true);
  assert.ok(isEnvelope(JSON.parse(readIn(drive, B, "pages/s.json"))));
});

test("change folder: a redirect sign-in carries the location id back to the UI", async () => {
  const drive = fakeDrive({ tokens: ["gat-2"] });
  const fetch = makeFetch(drive);
  const hs = memoryHandles();
  const mkWin = (u) => {
    const w = { history: { state: null, replaceState(_s, _t, url) { w.location = loc(new URL(url, w.location.href).href); } }, addEventListener() {}, document: { body: {} } };
    const loc = (x) => {
      const p = new URL(x);
      return { href: p.href, origin: p.origin, pathname: p.pathname, search: p.search, hash: p.hash, assign(v) { w.assigned = v; } };
    };
    w.parent = w;
    w.location = loc(u);
    return w;
  };
  const win = mkWin("https://example.test/app/#page-1");
  signInGdrivePick({ role: "backup", mode: "redirect", locId: "loc-abc-123", loginHint: "someone@example.test", win, handles: hs }).catch(() => {});
  for (let i = 0; i < 200 && !win.assigned; i++) await new Promise((r) => setTimeout(r, 5));
  const auth = new URL(win.assigned);
  assert.equal(auth.searchParams.get("scope"), FULL);
  const back = mkWin(`https://example.test/app/#access_token=gat-2&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(FULL)}&state=${auth.searchParams.get("state")}`);
  assert.equal((await handleRedirect({ win: back, handles: hs, fetch })).handled, true);
  assert.equal(takeRedirectNotice().text, "Signed in to Google Drive. Choose the new workspace folder.");
  const pick = takePendingGdrivePick();
  assert.equal(pick.locId, "loc-abc-123");
  assert.equal(pick.role, "backup");
  assert.equal((await tokenStore(hs).get(pick.tokenKey)).accessToken, "gat-2");
});

test("change folder: ensureSignedIn keeps a fresh token and asks for a sign-in when it can't renew quietly", async () => {
  const drive = fakeDrive();
  const handles = memoryHandles();
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 3600_000, scope: FULL, account: ACCT });
  const p = gdriveProvider(gdrivePickedHandle({ tokenKey: TK, account: ACCT, folderId: "folderaaaaa1", name: "a", path: "a" }), { handles, fetch: makeFetch(drive), silent: false });
  await p.ensureSignedIn(10 * 60_000);
  await handles.put(TK, { provider: "google", accessToken: "gtoken", expiresAt: Date.now() + 5 * 60_000, scope: FULL, account: ACCT });
  await assert.rejects(p.ensureSignedIn(10 * 60_000), (e) => e.name === "NotAllowedError");
});
