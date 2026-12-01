// Settings reset (Appearance tab only, with Undo), phone Settings list, empty Export disabled, bad JSON import message
// (Playwright, dev-only). usage: PORT=8095 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/settings-export.cjs
const { chromium } = require("playwright");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
if (PORT === 8080) throw new Error("port 8080 is the owner's data");
const server = require("./serve.cjs")(root, PORT);
const APP = `http://127.0.0.1:${PORT}/source/app/index.html`;
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const fails = [];
  const ok = (c, m) => { if (!c) fails.push(m); };
  try {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 }, acceptDownloads: true });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
    await page.goto(APP);
    await page.waitForSelector(".side-item");
    const openSettings = async (p = page) => { await p.locator(".act-more").click(); await p.locator(".menu-item", { hasText: /^Settings/ }).click(); await p.waitForSelector(".set-nav"); };
    const mode = () => page.evaluate(() => document.documentElement.dataset.mode);
    await openSettings();
    ok(await page.getByRole("button", { name: "Reset All" }).count() === 0, "Reset All still in the footer");
    await page.locator(".seg button", { hasText: /^Dark$/ }).click();
    ok(await mode() === "dark", "dark not applied");
    await page.locator(".set-reset-appearance").click();
    ok(await mode() === "neutral", `reset did not restore the mode: ${await mode()}`);
    const t = page.locator(".toast", { hasText: "Appearance reset" });
    ok(await t.count() === 1, "no reset toast");
    await t.getByRole("button", { name: "Undo" }).click();
    ok(await mode() === "dark", "Undo did not bring Dark back");
    await page.locator(".set-nav-item[data-tab=privacy]").click();
    ok(await page.locator(".set-reset-appearance").count() === 0, "reset button shown on Privacy");
    await page.locator(".set-nav-item[data-tab=about]").click();
    ok(await page.locator(".set-reset-appearance").count() === 0, "reset button shown on About");
    await page.keyboard.press("Escape");

    // phone: the list has no pre-selected row
    const pctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    const ph = await pctx.newPage();
    await ph.goto(APP);
    await ph.waitForSelector(".side-item", { state: "attached" });
    if (await ph.locator("#side-open").isVisible()) await ph.locator("#side-open").tap();
    await ph.locator(".act-more").tap();
    await ph.locator(".menu-item", { hasText: /^Settings/ }).tap();
    await ph.waitForSelector(".set-nav");
    ok(await ph.locator(".set-nav-item[aria-current=page]").count() === 0, "phone list shows a current row");
    await ph.locator(".set-nav-item[data-tab=privacy]").tap();
    ok(await ph.locator(".set-nav-item[aria-current=page]").count() === 1, "phone: no current row once drilled in");
    await pctx.close();

    // export with nothing selected
    await page.locator("button[aria-label='Workspace menu']").click();
    await page.locator(".menu-item", { hasText: /^Manage/ }).click();
    await page.locator(".menu-item", { hasText: /^Export…/ }).click();
    await page.waitForSelector(".export-dialog");
    const go = page.locator(".modal-actions .primary", { hasText: /^Export/ });
    await page.waitForFunction(() => document.querySelector(".modal-actions .primary")?.disabled);
    ok(await go.isDisabled() && /Add a page or database/.test(await go.getAttribute("title")), "Export not disabled with a reason when empty");
    ok(/Nothing selected/.test(await page.locator(".ex-empty").innerText()), "no empty hint");
    await page.locator(".ex-items-head button", { hasText: "Add" }).click();
    await page.locator(".ex-pick").first().click();
    await page.waitForFunction(() => !document.querySelector(".modal-actions .primary")?.disabled);
    ok(await go.isEnabled(), "Export stays disabled after adding an item");
    await page.locator(".ex-item-x").first().click();
    await page.waitForFunction(() => document.querySelector(".modal-actions .primary")?.disabled);
    await page.keyboard.press("Escape");

    // importing a broken .json
    const msg = await page.evaluate(async () => {
      const { importFiles } = await import("./js/vault.js");
      try {
        await importFiles({}, [{ path: "x.json", data: new TextEncoder().encode("{not json") }]);
        return "no error";
      } catch (e) { return e.message; }
    });
    ok(/isn't a Denotation backup \(it isn't valid JSON\)/.test(msg), `bad json message: ${msg}`);
  } catch (e) {
    fails.push(String(e.stack || e));
  }
  console.log(fails.length ? `FAIL settings-export e2e\n  ${fails.join("\n  ")}` : "settings-export e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})();
