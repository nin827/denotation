// Number column: range (flag), format and visuals through the column dialog (Playwright, dev-only).
// usage: PORT=8090 node work/test/e2e/number.cjs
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
    await page.locator(".db-table .add-col").click();
    await page.waitForSelector(".modal");
    await page.locator(".modal input[placeholder='Column name']").fill("Score");
    await page.locator(".modal select.col-type").first().selectOption("number");
    await page.waitForSelector(".modal [aria-label='Number settings']");
    await page.getByLabel("Minimum", { exact: true }).fill("0");
    await page.getByLabel("Maximum", { exact: true }).fill("100");
    await page.getByLabel("Suffix").fill("%");
    await page.locator(".modal").getByRole("checkbox", { name: "Ring" }).check();
    await page.locator(".modal").getByRole("checkbox", { name: "Bar", exact: true }).check();
    await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/number-dialog.png` : "/dev/null" }).catch(() => {});
    await page.locator(".modal-actions .primary").click();
    await page.waitForSelector(".modal", { state: "detached" });
    const idx = await page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head")].findIndex((th) => th.querySelector(".th-name")?.textContent.trim() === "Score"));
    if (idx < 0) throw new Error("Score column not added");
    const cell = (r) => page.locator(".db-table tbody tr").nth(r).locator("td").nth(idx);
    const setCell = async (v) => {
      await cell(0).click();
      await page.keyboard.press("Control+a");
      await page.keyboard.type(v);
      await page.keyboard.press("Enter");
      await page.mouse.click(640, 780);
      await page.waitForTimeout(400);
    };
    await setCell("150");
    const b = await cell(0).locator(".nv").getAttribute("aria-label");
    if (!(await cell(0).locator(".nv-flag").count())) fails.push(`150 not flagged: ${b}`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/number-flag.png` });
    await setCell("42");
    const a = await cell(0).locator(".nv").getAttribute("aria-label");
    if (!/42/.test(a ?? "")) fails.push(`42 label: ${a}`);
    if (await cell(0).locator(".nv-flag").count()) fails.push("42 flagged");
    if (!(await cell(0).locator(".nv-bar").count())) fails.push("42: no bar");
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/number-table.png` });
  } catch (e) { fails.push(e.message); }
  await browser.close(); server.kill();
  console.log(fails.length ? `number e2e FAILED:\n${fails.join("\n")}` : "number e2e: ok");
  process.exit(fails.length ? 1 : 0);
})();
