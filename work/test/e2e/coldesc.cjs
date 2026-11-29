// Column descriptions in the real app: set in the column editor, info button in the header, text on the row page.
// usage: PORT=8090 node work/test/e2e/coldesc.cjs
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
  await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table");
  if (await page.locator(".col-desc-btn").count()) fails.push("info button shown before any description");
  await page.locator(".db-table th.col-head").first().click();
  await page.waitForSelector(".modal");
  await page.locator(".modal textarea").first().fill("Pick **one**, see [the guide](https://example.com/guide)");
  // an icon for the column
  await page.locator(".col-icon-row button", { hasText: "Choose an icon" }).click();
  await page.waitForSelector(".icon-grid button");
  await page.locator(".icon-grid button").first().click();
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  await page.waitForSelector(".col-desc-btn");
  if (!(await page.locator("th.col-head .col-icon svg").count())) fails.push("column icon not shown in the header");
  await page.locator(".col-desc-btn").first().click();
  await page.waitForSelector(".col-desc-full a");
  const link = await page.locator(".col-desc-full a").getAttribute("href");
  if (link !== "https://example.com/guide") fails.push(`link href ${link}`);
  if (!(await page.locator(".col-desc-full strong").count())) fails.push("bold not rendered");
  await page.keyboard.press("Escape");
  // persisted across a reload
  await page.reload();
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".col-desc-btn", { timeout: 5000 }).catch(() => fails.push("description lost after reload"));
  console.log(fails.length ? `FAIL coldesc e2e\n  ${fails.join("\n  ")}` : "coldesc e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.kill(); process.exit(1); });
