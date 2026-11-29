// Structured column: set up the lines in the column editor, edit a cell (rules enforced, Terms inserted), see the summary.
// usage: PORT=8090 node work/test/e2e/structured.cjs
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
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input[placeholder='Column name']").fill("Inventory");
  await page.locator(".modal select").first().selectOption("structured");
  await page.waitForSelector(".st-line");
  await page.locator(".st-line input[placeholder='Thing']").fill("Thing");
  await page.locator(".st-line label:has-text('Required') input").check();
  await page.locator(".st-line").getByRole("button", { name: "Add a line" }).count();
  await page.locator(".modal").getByRole("button", { name: "Add a line" }).click();
  const second = page.locator(".st-line").nth(1);
  await second.locator("input[type=text]").first().fill("Size");
  await second.locator("select").nth(1).selectOption("int");
  await second.locator("select").first().selectOption(",");
  await page.locator(".modal").getByRole("button", { name: "Add a line" }).click();
  const third = page.locator(".st-line").nth(2);
  await third.locator("input[type=text]").first().fill("Who");
  await third.locator("select").nth(1).selectOption("term");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  await page.waitForSelector("th:has-text('Inventory')");
  const idx = await page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head")].findIndex((th) => th.textContent.includes("Inventory")));
  const cell = () => page.locator(".db-table tbody tr").first().locator("td").nth(idx).locator(".st-cell");
  await cell().click();
  await page.waitForSelector(".st-area");
  // the required line starts as a skeleton
  if (!(await page.inputValue(".st-area")).includes("Thing")) fails.push("required line not pre-filled");
  await page.fill(".st-area", "Thing: Apple. | Bee. | Cow.\nSize: 3, x");
  await page.waitForTimeout(150);
  if (!(await page.locator(".st-status .je-flag").count())) fails.push("bad number not flagged");
  await page.locator(".modal-actions .primary").click();
  if (!(await page.locator(".modal-error").innerText()).includes("not a number")) fails.push("save was not refused for a bad number");
  await page.fill(".st-area", "Thing: Apple. | Bee. | Cow.\nSize: 3, 10");
  await page.waitForTimeout(150);
  if (!(await page.locator(".st-status .je-ok").count())) fails.push("good value not accepted");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  if ((await cell().locator("strong.st-hl").count()) < 1) fails.push("header is not highlighted in the cell");
  let text = await cell().innerText();
  if (!text.includes("Thing: Apple. | Bee. | Cow.")) fails.push(`summary: ${text}`);
  // a Term line: pick (create) a Term and see its name in the cell
  await cell().click();
  await page.waitForSelector(".st-area");
  await page.locator(".st-tools button", { hasText: "Who" }).click();
  await page.locator(".st-tools button", { hasText: "Term" }).click();
  await page.waitForSelector(".term-pick");
  await page.locator(".term-new summary").click();
  await page.fill("input[aria-label='New term text']", "Quartz");
  await page.locator(".term-new .primary").click();
  await page.waitForFunction(() => document.querySelector(".st-area")?.value.includes("{{term:"));
  if (!(await page.locator(".st-status .je-ok").count())) fails.push(`term value not accepted: ${await page.locator(".st-status").innerText()}`);
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  text = await cell().getAttribute("title");
  if (!text.includes("Who: Quartz")) fails.push(`term name not shown in the cell: ${text}`);
  await page.reload();
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table");
  if (!(await page.locator(".st-cell", { hasText: "Thing: Apple." }).count())) fails.push("value lost after reload");
  // stored as data (lines by id, the Term by id), not as text
  const stored = await page.evaluate(() => {
    for (const v of Object.values(localStorage)) {
      const i = v.indexOf('"line":"l1"');
      if (i >= 0) return v.slice(Math.max(0, i - 40), i + 160);
    }
    return "";
  });
  if (!stored.includes('"line":"l1"')) fails.push("value is not stored as lines by id");
  console.log(fails.length ? `FAIL structured e2e\n  ${fails.join("\n  ")}` : "structured e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.kill(); process.exit(1); });
