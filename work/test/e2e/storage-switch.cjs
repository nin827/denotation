// Browser test for switching storage roles with no real accounts: a local folder (fake showDirectoryPicker over OPFS) is
// the main location and Google Drive (faked with page.route, fakes in work/test/fixtures/cloud-fakes.js) the backup.
// Checks the backup copy, Back Up Now (toasts, no uploads when nothing changed, "Copying…" + disabled button while it
// runs), Make Main both ways, and the Pull/Push menu entries during the post-sync cooldown. With Drive unreachable
// (aborted requests): Back Up Now keeps its progress toast, says Retrying… and ends with Try Again; Make Main changes nothing.
// usage: PORT=8093 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/storage-switch.cjs   (Playwright, dev-only)
const { chromium } = require("playwright");
const fs = require("fs");
const { seedIdb } = require("./seed-idb.cjs");
const path = require("path");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8093;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const APP = `${ORIGIN}/source/app/`;
const LATENCY = 200; // ms added to every Drive request
const server = require("./serve.cjs")(root, PORT);

const CORS = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match, If-None-Match", "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS", "Access-Control-Expose-Headers": "ETag, Retry-After" };

function patchedApp() {
  let src = fs.readFileSync(path.join(root, "source/app/js/app.js"), "utf8");
  if (!src.includes("handleRedirect")) {
    src = src.replace(/^/, 'import { handleRedirect, cloudConfigured } from "./adapters/oauth.js";\n');
    src = src.replace("async function main() {", "async function main() {\n  if ((await handleRedirect()).stop) return;");
    src = src.replace("if (folderSupported() && store.name", "if ((folderSupported() || cloudConfigured()) && store.name");
  }
  return src;
}
function patchedConfig() {
  const src = fs.readFileSync(path.join(root, "source/app/js/config.js"), "utf8");
  return src.replace(/google: \{ clientId: "[^"]*" \}/, 'google: { clientId: "e2e-google-client.apps.googleusercontent.com" }');
}
async function toFulfill(res) {
  const headers = { ...CORS };
  res.headers.forEach((v, k) => (headers[k] = v));
  return { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) };
}

(async () => {
  const { fakeDrive } = await import("../fixtures/cloud-fakes.js");
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errs = [];
  const check = (ok, msg) => {
    console.log(`${ok ? "ok  " : "FAIL"} ${msg}`);
    if (!ok) errs.push(msg);
    return ok;
  };
  let context = null;
  try {
    const drive = fakeDrive({ tokens: ["gtoken"] });
    const reqs = []; // Drive requests as "METHOD url"
    let latency = 0;
    let offline = false; // true: every Drive request fails like a dropped connection
    context = await browser.newContext();
    await context.route("**/js/config.js", (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: patchedConfig() }));
    await context.route("**/js/app.js", (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: patchedApp() }));
    await context.route("https://accounts.google.com/**", (r) => {
      const p = new URL(r.request().url()).searchParams;
      const back = `${p.get("redirect_uri")}#access_token=gtoken&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(p.get("scope"))}&state=${p.get("state")}`;
      return r.fulfill({ status: 302, headers: { Location: back } });
    });
    await context.route("https://www.googleapis.com/**", async (r) => {
      const req = r.request();
      if (req.method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
      if (offline) return r.abort("internetdisconnected");
      if (latency) await new Promise((res) => setTimeout(res, latency));
      reqs.push(`${req.method()} ${req.url()}`);
      const res = await drive.handle(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
      return r.fulfill(await toFulfill(res));
    });
    await context.addInitScript(() => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("vault", { create: true });
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push(`console: ${m.text()}`));
    await page.goto(APP);
    await page.waitForSelector(".side-item");
    // a small own workspace instead of the ~108-record starter: the first Drive copy then ends within seconds
    const T0 = 1_700_000_000_000;
    await seedIdb(page, { pages: [
      { id: "repo1", type: "repo", title: "Notes", name: "notes", parentId: null, createdAt: T0, updatedAt: T0, blocks: [] },
      { id: "doc1", type: "doc", title: "First", parentId: "repo1", order: 1, createdAt: T0, updatedAt: T0, blocks: [] },
      { id: "doc2", type: "doc", title: "Second", parentId: "repo1", order: 2, createdAt: T0, updatedAt: T0, blocks: [] }
    ] });
    await page.goto(APP + "#page-doc1");
    await page.reload();
    await page.waitForSelector('.side-item[data-id="doc1"]');

    const ensureDialog = async () => {
      if (!(await page.locator(".storage-dialog").count())) {
        await page.locator(".act-more").click();
        await page.locator(".menu-item", { hasText: /^Settings/ }).click();
        await page.locator(".set-nav-item[data-tab=storage]").click();
        await page.locator(".settings .set-link", { hasText: "Storage" }).click();
        await page.waitForSelector(".storage-dialog");
      }
    };
    const toasts = async () => (await page.locator(".toast").allTextContents()).join(" | ");
    const waitToast = (re, timeout = 8000) => page.locator(".toast", { hasText: re }).first().waitFor({ timeout }).then(() => true, () => false);
    const driveRow = () => page.locator(".loc-row", { hasText: "Google Drive" });
    const folderRow = () => page.locator(".loc-row", { hasText: "vault" });
    const rowText = async (row) => ((await row.first().textContent().catch(() => "")) || "").replace(/\s+/g, " ");
    const confirmMakeMain = () => page.locator(".modal-actions button", { hasText: "Make Main" }).click();

    // local folder as main
    await ensureDialog();
    await page.locator(".modal-actions .loc-add").click();
    await page.locator(".menu-item", { hasText: "Folder as main" }).click();
    await folderRow().first().waitFor({ timeout: 8000 });
    await page.waitForFunction(() => /Main/.test(document.querySelector(".loc-row")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    check(/Main/.test(await rowText(folderRow())), "folder is the main location");

    // Google Drive as backup (with latency, so the first copy is observable)
    latency = LATENCY;
    await ensureDialog();
    await page.locator(".modal-actions .loc-add").click();
    await page.locator(".menu-item", { hasText: "Google Drive as backup" }).click();
    await page.waitForSelector(".cloud-add");
    const popupP = context.waitForEvent("page");
    await page.locator(".cloud-signin").click();
    const popup = await popupP;
    await popup.waitForEvent("close", { timeout: 8000 }).catch(() => errs.push("Google sign-in popup did not close"));
    await ensureDialog();
    await driveRow().first().waitFor({ timeout: 8000 });
    let sawCopying = false;
    let sawDisabled = false;
    let sawMainDisabled = false;
    for (let i = 0; i < 40; i++) {
      const t = await rowText(driveRow());
      if (/Copying/.test(t)) {
        sawCopying = true;
        sawDisabled ||= await driveRow().locator("button", { hasText: "Back Up Now" }).isDisabled().catch(() => false);
        sawMainDisabled ||= await driveRow().locator("button", { hasText: "Make Main" }).isDisabled().catch(() => false);
      }
      if (/Copied|Backup|Connected|Synced/i.test(t) && !/Copying/.test(t) && i > 0 && drive && Object.keys(drive.tree("Denotation")).length) break;
      await page.waitForTimeout(100);
    }
    check(sawCopying, 'Drive row shows "Copying…" during the first copy');
    check(sawDisabled, "Back Up Now is disabled while the first copy runs");
    check(sawMainDisabled, "Make Main is disabled while the first copy runs");
    await page.waitForFunction(() => !/Copying/.test([...document.querySelectorAll(".loc-row")].map((r) => r.textContent).join(" ")), null, { timeout: 15000 }).catch(() => {});
    const tree = drive.tree("Denotation");
    check(Object.keys(tree).some((k) => /(^|\/)pages\//.test(k)), "Drive copy has records");

    // Sidebar menu during the cooldown: Push stays enabled, says how long to wait, and a click explains
    await page.keyboard.press("Escape");
    await page.waitForSelector(".modal", { state: "detached" }).catch(() => {});
    await page.locator(".act-more").click();
    const push = page.locator(".menu-item", { hasText: /^Push/ });
    if (check(await push.count() > 0, "Push item is in the workspace menu")) {
      check(!(await push.first().isDisabled().catch(() => false)) && (await push.first().getAttribute("aria-disabled")) !== "true", "Push is enabled during the cooldown");
      check(/wait \d+s/.test((await push.first().textContent()) || ""), `Push hint reads "wait Ns" (${((await push.first().textContent()) || "").trim()})`);
      await push.first().click();
      check(await waitToast(/^Push is available in/, 3000), `clicking Push shows "Push is available in…" (${await toasts()})`);
    }
    await page.keyboard.press("Escape");

    // Back Up Now with nothing changed: toasts, and no uploads to Drive
    latency = 0;
    await ensureDialog();
    await page.waitForTimeout(500);
    const before = reqs.length;
    await driveRow().locator("button", { hasText: "Back Up Now" }).click({ timeout: 5000 });
    check(await waitToast(/^Copying to /), 'Back Up Now shows the "Copying to …" toast');
    check(await waitToast(/^Copied to /), 'Back Up Now shows the "Copied to …" toast');
    check(reqs.slice(before).filter((q) => /^(PATCH|POST) /.test(q)).length === 0, `Back Up Now with nothing changed makes no Drive uploads (${reqs.slice(before).filter((q) => /^(PATCH|POST) /.test(q)).length})`);

    // Drive unreachable: Back Up Now
    offline = true;
    await ensureDialog();
    const t0 = Date.now();
    await driveRow().locator("button", { hasText: "Back Up Now" }).click({ timeout: 5000 });
    check(await waitToast(/^Copying to /, 3000), 'offline Back Up Now shows the "Copying to …" toast');
    let sawRetrying = false;
    let stillCopyingAt5s = false;
    for (let i = 0; i < 300; i++) {
      if (/Retrying/.test(await rowText(driveRow()))) sawRetrying = true;
      const tt = await toasts();
      if (Date.now() - t0 > 5000 && Date.now() - t0 < 6000 && /Copying to /.test(tt)) stillCopyingAt5s = true;
      if (/Could not back up/.test(tt)) break;
      await page.waitForTimeout(100);
    }
    check(sawRetrying, 'offline Back Up Now: the Drive row says "Retrying…"');
    check(stillCopyingAt5s, 'offline Back Up Now: the "Copying to …" toast stays while the copy runs');
    check(/Could not back up/.test(await toasts()), `offline Back Up Now ends with "Could not back up…" (${await toasts()})`);
    check(!/Copying to /.test(await toasts()), "the progress toast is gone once the copy failed");
    check(await driveRow().locator("button", { hasText: "Try Again" }).count() === 1, `the Drive row in error offers Try Again (${await rowText(driveRow())})`);

    // Drive unreachable: Make Main changes nothing
    await driveRow().locator("button", { hasText: "Make Main" }).click({ timeout: 5000 });
    await confirmMakeMain();
    check(await waitToast(/Could not reach "Google Drive[^"]*", so nothing was changed/, 30000), `offline Make Main says nothing was changed (${await toasts()})`);
    await ensureDialog();
    check(/Main/.test(await rowText(folderRow())) && !/Make Main/.test(await rowText(folderRow())), `folder row is still Main (${await rowText(folderRow())})`);
    check(/Make Main/.test(await rowText(driveRow())) && !/last synced/.test(await rowText(driveRow())), `Drive row is still a Backup, with no "last synced" (${await rowText(driveRow())})`);
    check(!/stopped/.test(await page.locator(".sync-state").first().textContent().catch(() => "")), "the footer doesn't say the main sync stopped");

    // Back online: Try Again
    offline = false;
    await driveRow().locator("button", { hasText: "Try Again" }).click({ timeout: 5000 });
    check(await waitToast(/^Copied to /, 15000), `Try Again copies once Drive is back (${await toasts()})`);
    await page.waitForFunction(() => !/Try Again/.test([...document.querySelectorAll(".loc-row")].map((r) => r.textContent).join(" ")), null, { timeout: 5000 }).catch(() => {});
    check(await driveRow().locator("button", { hasText: "Back Up Now" }).count() === 1, `Drive row is back to Back Up Now (${await rowText(driveRow())})`);

    // Make Main on Drive
    await ensureDialog();
    await driveRow().locator("button", { hasText: "Make Main" }).click({ timeout: 5000 });
    await confirmMakeMain();
    check(await waitToast(/Switching the main location|is now the main location|Merged|Everything is in sync/, 10000), `Make Main on Drive shows a toast (${await toasts()})`);
    await page.waitForTimeout(1500);
    await ensureDialog();
    check(/Main/.test(await rowText(driveRow())) && !/Make Main/.test(await rowText(driveRow())), `Drive row is Main (${await rowText(driveRow())})`);
    check(/Backup/i.test(await rowText(folderRow())), `folder row is Backup (${await rowText(folderRow())})`);

    // Make Main back on the folder
    await folderRow().locator("button", { hasText: "Make Main" }).click({ timeout: 5000 });
    await confirmMakeMain();
    await page.waitForTimeout(2000);
    await ensureDialog();
    check(/Main/.test(await rowText(folderRow())) && !/Make Main/.test(await rowText(folderRow())), `folder row is Main again (${await rowText(folderRow())})`);
    check(/Backup/i.test(await rowText(driveRow())), `Drive row is Backup again (${await rowText(driveRow())})`);
  } catch (e) {
    errs.push(e.stack || String(e));
  } finally {
    if (context) {
      await context.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
      await context.close().catch(() => {});
    }
    await browser.close();
    server.kill();
  }
  console.log(`${errs.length ? "FAIL" : "ok  "} storage switch (folder main + Google Drive backup, faked)${errs.length ? `\n  ${errs.join("\n  ")}` : ""}`);
  process.exit(errs.length ? 1 : 0);
})();
