// Browser test for the sidebar footer sync status: a local folder (fake showDirectoryPicker over OPFS) is the main
// location and Google Drive (faked with page.route) the backup. Checks the "saved" state after the first sync, the
// "waiting" state after an edit, "saved" again after Push, the backups line, and that the status opens Storage.
// usage: PORT=8091 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/sync-status.cjs   (Playwright, dev-only)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8091;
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

    const status = () => page.locator(".side-footer .sync-state").first();
    const statusText = async () => ((await status().textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    const backupsText = async () => ((await page.locator(".side-footer .sync-backups").first().textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    const waitText = (loc, re, timeout = 15000) => page.waitForFunction(([sel, src]) => new RegExp(src).test(document.querySelector(sel)?.textContent || ""), [loc, re.source], { timeout }).then(() => true, () => false);

    check(/saved in this browser only/i.test(await page.locator(".side-footer").textContent()), "no main location: footer says pages are saved in this browser only");

    await page.locator(".act-more").click();
    await page.locator(".menu-item", { hasText: /^Settings/ }).click();
    await page.locator(".set-nav-item[data-tab=storage]").click();
    await page.locator(".settings .set-link", { hasText: "Storage" }).click();
    await page.waitForSelector(".storage-dialog");
    await page.locator(".modal-actions .loc-add").click();
    await page.locator(".menu-item", { hasText: "Folder as main" }).click();
    check(await waitText(".side-footer .sync-state", /All changes saved to vault/), `footer shows the saved state after the first sync (${await statusText()})`);
    check(/just now|\d+ min ago/.test(await statusText()), "saved state shows when it was saved");

    await page.locator(".modal-actions .loc-add").click();
    await page.locator(".menu-item", { hasText: "Google Drive as backup" }).click();
    await page.waitForSelector(".cloud-add");
    const popupP = context.waitForEvent("page");
    await page.locator(".cloud-signin").click();
    const popup = await popupP;
    await popup.waitForEvent("close", { timeout: 8000 }).catch(() => errs.push("Google sign-in popup did not close"));
    await page.waitForSelector(".loc-row", { hasText: "Google Drive" });
    check(await waitText(".side-footer .sync-backups", /Backups: 1 up to date/, 20000), `backups line reads "Backups: 1 up to date" (${await backupsText()})`);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".modal", { state: "detached" }).catch(() => {});

    // an edit: the status moves to "waiting"
    await page.locator(".side-item", { hasText: "Welcome" }).first().click();
    await page.waitForSelector(".blk-row");
    await page.locator(".blk-row").last().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" edited");
    check(await waitText(".side-footer .sync-state", /1 change waiting · next push in \d+ min/, 10000), `footer shows waiting changes after an edit (${await statusText()})`);

    // Push: wait out the cooldown, then push from the menu
    let pushed = false;
    for (let i = 0; i < 45 && !pushed; i++) {
      await page.locator(".act-more").click();
      const push = page.locator(".menu-item", { hasText: /^Push/ }).first();
      const t = ((await push.textContent()) || "");
      if (/wait \d+s/.test(t)) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(1000);
        continue;
      }
      await push.click();
      pushed = true;
    }
    check(pushed, "Push became available after the cooldown");
    check(await waitText(".side-footer .sync-state", /All changes saved to vault/, 15000), `footer shows the saved state again after Push (${await statusText()})`);

    // clicking the status opens Storage
    await page.locator(".side-footer .sync-state").click();
    check(await page.locator(".storage-dialog").waitFor({ timeout: 5000 }).then(() => true, () => false), "clicking the status opens Storage");
    check(/last synced/.test(await rowText(folderRow())) && /last copied/.test(await rowText(driveRow())), "Storage rows show last synced / last copied");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".modal", { state: "detached" }).catch(() => {});

    if (process.env.SHOT) {
      await page.setViewportSize({ width: 360, height: 700 });
      await page.waitForTimeout(300);
      if (!(await page.locator(".side-footer").isVisible())) await page.locator("#side-open").click();
      await page.waitForTimeout(500);
      await page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.remove())); // toasts would cover the footer
      await page.locator(".side-footer").screenshot({ path: process.env.SHOT });
      const over = await page.evaluate(() => { const f = document.querySelector(".side-footer"); return f.scrollWidth > f.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth; });
      check(!over, "footer fits at 360px with no horizontal overflow");
    }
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
  console.log(`${errs.length ? "FAIL" : "ok  "} sync status footer (folder main + Google Drive backup, faked)${errs.length ? `\n  ${errs.join("\n  ")}` : ""}`);
  process.exit(errs.length ? 1 : 0);
})();
