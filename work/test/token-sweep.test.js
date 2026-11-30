// Boot sweep of left-over sign-in tokens (locations.js sweepOrphanTokens + tokenLock.js claims / dropOrphans).
import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../../source/app/js/config.js";
import { sweepOrphanTokens, memoryHandles, idbHandles } from "../../source/app/js/adapters/locations.js";
import { tokenLockFor, isTokenEnvelope, CLAIM_PREFIX } from "../../source/app/js/adapters/tokenLock.js";
import { tokenStore, handleRedirect, finishDeferredRedirect, takeRedirectNotice } from "../../source/app/js/adapters/oauth.js";
import { signInGdrivePick, takePendingGdrivePick } from "../../source/app/js/adapters/gdrive.js";
import { makeFetch, fakeDrive } from "./fixtures/cloud-fakes.js";
import { createFakeIndexedDB } from "./fixtures/fake-idb.js";

config.oauth.google.clientId = "google-client-id-123.apps.googleusercontent.com";
const FULL = "https://www.googleapis.com/auth/drive";
const G1 = "tok:google:aaaaaaaaaaaaaaaaaaaaaaaa";
const G2 = "tok:google:bbbbbbbbbbbbbbbbbbbbbbbb";
const G3 = "tok:google:cccccccccccccccccccccccc";
const M1 = "tok:microsoft:dddddddddddddddddddddddd";
const M2 = "tok:microsoft:eeeeeeeeeeeeeeeeeeeeeeee";
const rec = (provider = "google", accessToken = "at") => ({ provider, accessToken, expiresAt: Date.now() + 3600_000, scope: "", obtainedAt: Date.now() });

/** Web Locks stand-in shared by several "tabs"; closing a tab drops its locks, like the browser does. */
function lockManager() {
  const held = [];
  const forTab = (tab) => ({
    request(name, opts, cb) {
      const e = { name, mode: opts?.mode ?? "exclusive", tab };
      held.push(e);
      return Promise.resolve().then(() => cb({ name })).finally(() => {
        const i = held.indexOf(e);
        if (i >= 0) held.splice(i, 1);
      });
    },
    query: async () => ({ held: held.map(({ name, mode }) => ({ name, mode })), pending: [] })
  });
  const close = (tab) => {
    for (let i = held.length - 1; i >= 0; i--) if (held[i].tab === tab) held.splice(i, 1);
  };
  return { forTab, close, held };
}
/** Another tab on the same IndexedDB store: a new handle-store object (so its own token lock) over the same data. */
const tabView = (hs) => ({ get: hs.get, put: hs.put, delete: hs.delete, keys: hs.keys, ...(hs.strictGet ? { strictGet: hs.strictGet } : {}) });

test("orphan tokens are removed; tokens a location names are kept (Google and Microsoft)", async () => {
  const hs = memoryHandles({
    [G1]: rec(), [G2]: rec(), [M1]: rec("microsoft"), [M2]: rec("microsoft"),
    "loc:loc-a-1": { cloud: "gdrive", v: 1, tokenKey: G1, folder: "Denotation", space: "drive" },
    "loc:loc-b-1": { cloud: "onedrive", v: 1, tokenKey: M1, folder: "Denotation" },
    "loc:loc-c-1": { kind: "directory", name: "Notes" },
    tokvault: { v: 1 },
    "tok:google:SHOUTY": rec(), // not a well-formed token key: never touched
    other: 1
  });
  const locks = lockManager().forTab("t1");
  const r = await sweepOrphanTokens({ handles: hs, locks });
  assert.deepEqual(r.removed.sort(), [G2, M2].sort());
  assert.deepEqual([...hs.map.keys()].sort(), [G1, M1, "loc:loc-a-1", "loc:loc-b-1", "loc:loc-c-1", "tokvault", "tok:google:SHOUTY", "other"].sort());
  assert.deepEqual((await sweepOrphanTokens({ handles: hs, locks })).removed, [], "nothing more the second time");
});

test("a damaged location handle still protects its token (when in doubt, keep)", async () => {
  const hs = memoryHandles({ [G1]: rec(), "loc:loc-x-1": { cloud: "gdrive", tokenKey: G1 /* no folder: fails sanitize */ } });
  const r = await sweepOrphanTokens({ handles: hs, locks: lockManager().forTab("t") });
  assert.deepEqual(r.removed, []);
  assert.ok(hs.map.has(G1));
});

test("a pending redirect sign-in keeps its token; a stale one is dropped with its record", async () => {
  const now = Date.now();
  const hs = memoryHandles({
    [G1]: rec(), [G2]: rec(), [G3]: rec(),
    "oauth:freshstateaaaaaaaaaaaaaaaa": { mode: "redirect", provider: "google", createdAt: now - 60_000, purpose: { kind: "pick-gdrive", tokenKey: G1 } },
    "oauth:stalestateaaaaaaaaaaaaaaaa": { mode: "redirect", provider: "google", createdAt: now - 11 * 60_000, purpose: { kind: "pick-gdrive", tokenKey: G2 } },
    "oauth:popupstateaaaaaaaaaaaaaaaa": { mode: "popup", provider: "google", createdAt: now - 30_000 }
  });
  const r = await sweepOrphanTokens({ handles: hs, locks: lockManager().forTab("t"), now });
  assert.deepEqual(r.removed.sort(), [G2, G3].sort());
  assert.equal(r.stale, 1);
  assert.ok(hs.map.has(G1), "in-flight redirect token kept");
  assert.ok(hs.map.has("oauth:freshstateaaaaaaaaaaaaaaaa") && hs.map.has("oauth:popupstateaaaaaaaaaaaaaaaa"), "fresh pending sign-ins kept");
  assert.ok(!hs.map.has("oauth:stalestateaaaaaaaaaaaaaaaa"));
});

test("keep[] protects a token (the pick of a redirect finished on this load)", async () => {
  const hs = memoryHandles({ [G1]: rec(), [G2]: rec() });
  const r = await sweepOrphanTokens({ handles: hs, keep: [G1], locks: lockManager().forTab("t") });
  assert.deepEqual(r.removed, [G2]);
});

test("a token another open tab claims survives until that tab closes; this tab's own writes are claimed", async () => {
  const lm = lockManager();
  const store = memoryHandles();
  const tabA = tabView(store);
  const tabB = tabView(store);
  tokenLockFor(tabA, { locks: lm.forTab("A") });
  tokenLockFor(tabB, { locks: lm.forTab("B") });
  await tokenStore(tabA).put(G1, rec()); // tab A: folder browser open with its pick token
  assert.ok(lm.held.some((l) => l.name === `${CLAIM_PREFIX}${G1}` && l.mode === "shared"), "a shared Web Lock names the token");
  await tokenStore(tabB).put(G2, rec()); // tab B: a sign-in of its own, in progress
  await store.put(G3, rec()); // left by a tab closed earlier
  let r = await sweepOrphanTokens({ handles: tabB });
  assert.deepEqual(r.removed, [G3]);
  assert.ok(store.map.has(G1) && store.map.has(G2));
  // A cancels: the token is deleted and its claim released.
  await tokenStore(tabA).put(M1, rec("microsoft"));
  await tokenStore(tabA).delete(M1);
  assert.ok(!lm.held.some((l) => l.name.endsWith(M1)), "removing a token releases its claim");
  // A is closed or reloaded with the browser still open: the browser drops its locks; B's next boot sweeps G1.
  lm.close("A");
  r = await sweepOrphanTokens({ handles: tabB });
  assert.deepEqual(r.removed, [G1]);
  assert.ok(store.map.has(G2), "B's own token is still claimed in memory and by its lock");
});

test("without Web Locks, other tabs can't be asked: nothing is deleted", async () => {
  const hs = memoryHandles({ [G1]: rec() });
  tokenLockFor(hs, { locks: {} });
  const r = await sweepOrphanTokens({ handles: hs });
  assert.deepEqual(r.removed, []);
  assert.ok(hs.map.has(G1));
});

test("a failed read keeps everything", async () => {
  const hs = memoryHandles({ [G1]: rec(), [G2]: rec(), "loc:loc-a-1": { cloud: "gdrive", tokenKey: G1 } });
  const broken = { ...tabView(hs), strictGet: async (k) => {
    if (k.startsWith("loc:")) throw new Error("IDB read failed");
    return hs.get(k);
  } };
  const r = await sweepOrphanTokens({ handles: broken, locks: lockManager().forTab("t") });
  assert.deepEqual(r.removed, []);
  assert.ok(hs.map.has(G1) && hs.map.has(G2));
});

test("PIN-locked tokens: swept by key name only (no decryption); a deferred redirect pick is kept after unlock", async () => {
  const lm = lockManager();
  const hs = memoryHandles();
  const lock = tokenLockFor(hs, { locks: lm.forTab("T") });
  await lock.open("1234");
  await tokenStore(hs).put(G1, rec());
  await tokenStore(hs).put(G2, rec());
  await hs.put("loc:loc-a-1", { cloud: "gdrive", v: 1, tokenKey: G1, folder: "Denotation", space: "drive" });
  assert.ok(isTokenEnvelope(hs.map.get(G1)) && isTokenEnvelope(hs.map.get(G2)), "stored encrypted");
  // Reload: a fresh tab (no claims) on the same data, PIN not entered yet.
  lm.close("T");
  const tab = tabView(hs);
  const tlock = tokenLockFor(tab, { locks: lm.forTab("T2") });
  assert.equal(await tlock.state(), "locked");
  // A full-page "pick" sign-in comes back while locked: the token waits in memory for the PIN.
  const drive = fakeDrive({ tokens: ["gat-1"] });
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
  signInGdrivePick({ role: "main", mode: "redirect", win, handles: tab }).catch(() => {});
  for (let i = 0; i < 200 && !win.assigned; i++) await new Promise((r) => setTimeout(r, 5));
  const state = new URL(win.assigned).searchParams.get("state");
  const back = mkWin(`https://example.test/app/#access_token=gat-1&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(FULL)}&state=${state}`);
  const red = await handleRedirect({ win: back, handles: tab, fetch: makeFetch(drive) });
  assert.equal(red.deferred, true);
  // A sweep while locked works on key names: the orphan envelope goes, the location's stays.
  let r = await sweepOrphanTokens({ handles: tab });
  assert.deepEqual(r.removed, [G2]);
  assert.ok(isTokenEnvelope(hs.map.get(G1)));
  // Unlock, finish the sign-in, then the boot sweep (vaultUi.init) runs: the pick token is claimed and kept.
  await tlock.open("1234");
  await finishDeferredRedirect();
  assert.match(takeRedirectNotice()?.text ?? "", /Choose the workspace folder/);
  const pick = takePendingGdrivePick();
  assert.ok(pick?.tokenKey && hs.map.has(pick.tokenKey));
  r = await sweepOrphanTokens({ handles: tab, keep: [pick.tokenKey] });
  assert.deepEqual(r.removed, []);
  assert.equal((await tokenStore(tab).get(pick.tokenKey)).accessToken, "gat-1");
  // The tab closes with the folder browser still open: the next boot removes the pick token, not the location's.
  lm.close("T2");
  const next = tabView(hs);
  tokenLockFor(next, { locks: lm.forTab("T3") });
  r = await sweepOrphanTokens({ handles: next });
  assert.deepEqual(r.removed, [pick.tokenKey]);
  assert.ok(hs.map.has(G1));
});

test("works over IndexedDB (fake) through idbHandles", async () => {
  globalThis.indexedDB = createFakeIndexedDB().indexedDB;
  try {
    const hs = idbHandles();
    await hs.put(G1, rec());
    await hs.put(M1, rec("microsoft"));
    await hs.put("loc:loc-a-1", { cloud: "onedrive", v: 1, tokenKey: M1, folder: "Denotation" });
    const r = await sweepOrphanTokens({ handles: hs, locks: lockManager().forTab("t") });
    assert.deepEqual(r.removed, [G1]);
    assert.deepEqual((await hs.keys()).sort(), ["loc:loc-a-1", M1].sort());
  } finally {
    delete globalThis.indexedDB;
  }
});
