// Group C polish: rollup live preview, relation picker "+ New row", toolbar shortcuts and remembered label state.
// Playwright, dev-only. usage: PORT=8090 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/dbpolish.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const { seedIdb } = require("./seed-idb.cjs");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })).newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE", m.text()); });
  const bodyRows = () => page.evaluate(() => [...document.querySelectorAll(".db-table tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => (td.querySelector("input,textarea")?.value ?? td.textContent).trim().replace(/\s+/g, " "))));
  const open = async (title) => {
    await page.locator(".side-item", { hasText: title }).first().click();
    await page.waitForSelector(".db-table");
    await page.waitForTimeout(400);
  };
  await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
  await page.waitForSelector(".side-item");
  const T = Date.now() - 1e6;
  const pages = [
    { id: "repo1", type: "repo", title: "My repository", parentId: null, createdAt: T, updatedAt: T },
    { id: "dbp", type: "database", title: "Projects", parentId: "repo1", createdAt: T + 1, updatedAt: T + 1, rowPages: false,
      columns: [{ id: "p-name", name: "name", type: "text", config: {} }, { id: "p-cost", name: "cost", type: "number", config: {} }] },
    { id: "dbt", type: "database", title: "Tasks", parentId: "repo1", createdAt: T + 2, updatedAt: T + 2, rowPages: false,
      columns: [{ id: "t-name", name: "name", type: "text", config: {} }, { id: "t-proj", name: "project", type: "relation", config: { target: "dbp" } }, { id: "t-own", name: "owner", type: "relation", config: { target: "dbp", limit: 1 } }] }
  ];
  const rows = [
    { id: "p1", dbId: "dbp", createdAt: T + 3, updatedAt: T + 3, values: { "p-name": "Alpha", "p-cost": 10 } },
    { id: "p2", dbId: "dbp", createdAt: T + 4, updatedAt: T + 4, values: { "p-name": "Beta", "p-cost": 5 } },
    { id: "t1", dbId: "dbt", createdAt: T + 6, updatedAt: T + 6, values: { "t-name": "Write", "t-proj": ["p1"], "t-own": [] } },
    { id: "t2", dbId: "dbt", createdAt: T + 7, updatedAt: T + 7, values: { "t-name": "Test", "t-proj": ["p1", "p2"], "t-own": [] } },
    { id: "t3", dbId: "dbt", createdAt: T + 8, updatedAt: T + 8, values: { "t-name": "Ship", "t-proj": [], "t-own": [] } }
  ];
  await seedIdb(page, { pages, rows });
  await page.reload();
  await page.waitForSelector(".side-item");
  await open("Tasks");

  // 1. rollup live preview
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal select.col-type").selectOption("rollup");
  await page.locator(".modal input.col-name").fill("total").catch(() => {});
  await page.locator(".modal select").filter({ hasText: "Choose a relation column" }).selectOption({ label: "project" });
  await page.locator(".modal select").filter({ hasText: "Choose a column" }).selectOption({ label: "cost (Number)" });
  await page.locator(".modal select").filter({ hasText: "(none)" }).selectOption("sum");
  await page.waitForFunction(() => /Write\s*→\s*10/.test(document.querySelector(".rollup-preview")?.textContent || ""), null, { timeout: 4000 }).catch(() => fails.push(`preview sum: ${"" }`));
  let prev = await page.locator(".rollup-preview").textContent();
  if (!/Write\s*→\s*10/.test(prev) || !/Test\s*→\s*15/.test(prev) || !/Ship\s*→\s*(0|—)/.test(prev)) fails.push(`preview sum: ${prev}`);
  await page.locator("textarea[aria-label='Rollup formula']").fill("#self * 2");
  await page.waitForFunction(() => /Test\s*→\s*30/.test(document.querySelector(".rollup-preview")?.textContent || ""), null, { timeout: 4000 }).catch(() => fails.push("preview did not follow the formula"));
  await page.locator(".rollup-preview").scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "/tmp/claude-0/s/rollup-preview.png" });
  await page.locator(".modal-actions button", { hasText: "Cancel" }).click();
  await page.waitForSelector(".modal", { state: "detached" });

  // 2. relation picker "+ New row"
  const cellOf = (r, c) => page.locator(".db-table tbody tr").nth(r).locator("td").nth(c);
  await cellOf(2, 1).locator("button, .cell-btn").first().click();
  await page.waitForSelector(".pick-search");
  await page.locator(".pick-search").fill("Zeta");
  await page.locator(".pick-new").waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "/tmp/claude-0/s/relation-newrow.png" });
  await page.locator(".pick-new").click();
  await page.waitForSelector(".pick-sel");
  if (!/Zeta/.test(await page.locator(".pick-chosen").textContent())) fails.push("new row not chosen");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  await page.waitForTimeout(300);
  if (!/Zeta/.test((await bodyRows())[2][1])) fails.push(`cell after new row: ${(await bodyRows())[2][1]}`);
  // limit 1: Enter creates (keyboard), replacing the chosen one
  await page.waitForTimeout(300);
  await cellOf(2, 2).locator("button, .cell-btn").first().click();
  await page.waitForSelector(".pick-search");
  await page.locator(".pick-search").fill("Alpha");
  await page.keyboard.press("Enter");
  await page.locator(".pick-search").fill("Omega");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".pick-sel").length === 1 && /Omega/.test(document.querySelector(".pick-chosen").textContent));
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  await open("Projects");
  const names = (await bodyRows()).map((r) => r[0]);
  if (!names.includes("Zeta") || !names.includes("Omega")) fails.push(`new rows in Projects: ${names.join("|")}`);

  // a row made in the picker disappears again when the picker is cancelled
  await open("Tasks");
  await cellOf(0, 1).locator("button, .cell-btn").first().click();
  await page.waitForSelector(".pick-search");
  await page.locator(".pick-search").fill("Ghost");
  await page.locator(".pick-new").click();
  await page.waitForSelector(".pick-sel");
  await page.locator(".modal-actions button", { hasText: "Cancel" }).click();
  await page.waitForSelector(".modal", { state: "detached" });
  await page.waitForTimeout(300);
  await open("Projects");
  if ((await bodyRows()).some((r) => r[0] === "Ghost")) fails.push("cancelled picker left its new row behind");

  // 3. shortcuts + labels
  await open("Tasks");
  await page.locator(".db-table tbody tr").first().locator("td").first().click();
  await page.keyboard.press("Alt+Shift+F");
  await page.waitForSelector(".modal", { timeout: 2000 }).catch(() => fails.push("Alt+Shift+F did not open Filter"));
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal", { state: "detached" }).catch(() => {});
  await page.locator(".db-table tbody tr").first().locator("td").first().click();
  await page.keyboard.press("Alt+Shift+S");
  await page.waitForSelector(".modal", { timeout: 2000 }).catch(() => fails.push("Alt+Shift+S did not open Sort"));
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal", { state: "detached" }).catch(() => {});
  if (!/Alt\+Shift\+F/.test((await page.locator(".tool-filter").getAttribute("title")) || "")) fails.push("tooltip lacks the shortcut");
  if (await page.locator(".tool-text").count()) fails.push("labels on by default");
  await page.locator(".tool-more").click();
  await page.getByRole("menuitem", { name: /Show toolbar labels/ }).click();
  if (!(await page.locator(".tool-filter .tool-text").count())) fails.push("labels not shown");
  await page.reload();
  await page.waitForSelector(".side-item");
  await open("Tasks");
  if (!(await page.locator(".tool-filter .tool-text").count())) fails.push("labels not remembered");

  await browser.close();
  server.kill();
  if (fails.length) {
    console.error("FAIL:\n" + fails.join("\n"));
    process.exit(1);
  }
  console.log("dbpolish OK");
})().catch((e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
