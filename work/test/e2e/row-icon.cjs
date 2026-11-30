// Row icon in the title column of table / sheet views: set from the placeholder, see it in the table and on the row page (Playwright, dev-only).
// usage: PORT=8098 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/row-icon.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
  try {
    await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
    await page.waitForSelector(".side-item");
    await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
    await page.waitForSelector(".db-table");
    const first = () => page.locator(".db-table tbody tr").first().locator(".row-icon-btn").first();
    if ((await first().getAttribute("aria-label")) !== "Add icon") fails.push("placeholder button missing / wrong label");
    if (!(await first().locator(".row-icon-ph").count())) fails.push("no placeholder glyph");
    const h0 = await page.locator(".db-table tbody tr").first().evaluate((e) => e.getBoundingClientRect().height);
    await first().click();
    await page.waitForSelector(".modal .icon-grid");
    if (await page.locator(".page-title").count() && !(await page.locator(".db-table").count())) fails.push("row opened by icon click");
    await page.locator(".modal input[type=search]").fill("rocket");
    await page.locator(".modal .icon-grid button[aria-label='rocket']").click();
    await page.waitForSelector(".modal", { state: "detached" });
    await page.waitForSelector(".db-table tbody tr .row-icon-btn:not(.empty)");
    if ((await first().getAttribute("aria-label")) !== "Change icon") fails.push("label not Change icon");
    const h1 = await page.locator(".db-table tbody tr").first().evaluate((e) => e.getBoundingClientRect().height);
    if (Math.abs(h1 - h0) > 1) fails.push(`row height changed ${h0} -> ${h1}`);
    await page.screenshot({ path: "/tmp/claude-0/s/row-icon.png" });
    // keyboard: Enter opens the picker, Escape closes
    await first().focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector(".modal .icon-grid");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".modal", { state: "detached" });
    // on the row page
    await page.locator(".db-table tbody tr").first().locator(".row-open").click();
    await page.waitForSelector(".page-icon .icon-svg");
    // back, sheet view not required; remove through the context menu
    await page.goBack();
    await page.waitForSelector(".db-table");
    await page.locator(".db-table tbody tr").first().locator(".row-icon-btn").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Remove icon" }).click();
    await page.waitForSelector(".db-table tbody tr .row-icon-btn.empty");
    // sheet view: the icon button sits in the title cell and does not start editing
    await page.locator(".add-view").click();
    await page.getByRole("menuitem", { name: "Sheet" }).click();
    await page.waitForSelector(".sheet-table .row-icon-btn");
    await page.locator(".sheet-table .row-icon-btn").first().click();
    await page.waitForSelector(".modal .icon-grid");
    if (await page.locator(".sheet-table input, .sheet-table textarea").count()) fails.push("sheet: icon click started editing");
    await page.locator(".modal input[type=search]").fill("star");
    await page.locator(".modal .icon-grid button[aria-label='star']").click();
    await page.waitForSelector(".modal", { state: "detached" });
    await page.waitForSelector(".sheet-table .row-icon-btn:not(.empty)");
  } catch (e) { fails.push(e.message); }
  await browser.close(); server.kill();
  console.log(fails.length ? `row-icon e2e FAILED:\n${fails.join("\n")}` : "row-icon e2e: ok");
  process.exit(fails.length ? 1 : 0);
})();
