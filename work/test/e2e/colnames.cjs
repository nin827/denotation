// Column name + label (ticket 032): the column editor (label suggests the name, the name is checked live), headers show
// labels, and an older database with free-text names is converted on load (formulas keep working). Playwright, dev-only.
// usage: PORT=8099 node work/test/e2e/colnames.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const { seedIdb, readRecord } = require("./seed-idb.cjs");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = require("./serve.cjs")(root, PORT);
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
  const heads = () => page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head .th-name")].map((x) => x.textContent.trim()));
  await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table");
  const demo = await heads();
  if (demo.join("|") !== "Name|Tags|Scores (3)|Contact|Extra") fails.push(`demo headers: ${demo.join("|")}`);
  // new column: a label first suggests the name
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-label").fill("Unit price (€)");
  const suggested = await page.locator(".modal input.col-name").inputValue();
  if (suggested !== "unit_price") fails.push(`suggested name: ${suggested}`);
  await page.locator(".modal select.col-type").first().selectOption("number");
  // a bad name is flagged live and refused on save
  await page.locator(".modal input.col-name").fill("2 bad");
  const note = await page.locator(".modal .col-name-note").textContent();
  if (!/digit/.test(note)) fails.push(`name note: ${note}`);
  await page.locator(".modal-actions .primary").click();
  await page.waitForTimeout(200);
  if (!(await page.locator(".modal").count())) fails.push("a bad name was saved");
  await page.locator(".modal input.col-name").fill("tags");
  if (!/already named/.test(await page.locator(".modal .col-name-note").textContent())) fails.push("duplicate name not flagged");
  // names are lowercase: capital letters become lowercase as they are typed
  await page.locator(".modal input.col-name").fill("");
  await page.locator(".modal input.col-name").type("Unit_Price");
  const typed = await page.locator(".modal input.col-name").inputValue();
  if (typed !== "unit_price") fails.push(`typed name not lowercased: ${typed}`);
  await page.locator(".modal input.col-name").fill("unit_price");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  if (!(await heads()).includes("Unit price (€)")) fails.push(`header after add: ${(await heads()).join("|")}`);
  // a formula refers to the name, not the label
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-name").fill("double");
  await page.locator(".modal select.col-type").first().selectOption("formula");
  await page.locator(".modal textarea.formula-input").fill("[unit_price] * 2");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  const h2 = await heads();
  if (!h2.includes("double")) fails.push(`formula header: ${h2.join("|")}`);

  // an older database (free-text names) is converted on load; formulas keep their values
  const T = Date.now() - 1e6;
  const pages = [
    { id: "repo1", type: "repo", title: "My repository", parentId: null, createdAt: T, updatedAt: T },
    { id: "olddb", type: "database", title: "Old prices", parentId: "repo1", createdAt: T + 1, updatedAt: T + 1, rowPages: false,
      columns: [
        { id: "c-name", name: "Item name", type: "text", config: {} },
        { id: "c-price", name: "Unit price", type: "number", config: {} },
        { id: "c-f", name: "Price × 2", type: "formula", config: { expr: "[Unit price] * 2" } }
      ] }
  ];
  const rows = [{ id: "r1", dbId: "olddb", createdAt: T + 2, updatedAt: T + 2, values: { "c-name": "Apple", "c-price": 3, "c-f": 6 } }];
  await seedIdb(page, { pages, rows });
  await page.reload();
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Old prices" }).first().click();
  await page.waitForSelector(".db-table");
  const old = await heads();
  if (old.join("|") !== "item_name|unit_price|price_2") fails.push(`converted headers: ${old.join("|")}`);
  const cells = await page.locator(".db-table tbody tr").first().locator("td").allTextContents();
  if (!cells.some((t) => t.trim() === "6")) fails.push(`formula value after conversion: ${cells.join("|")}`);
  const rec = await readRecord(page, "pages", "olddb");
  if (rec?.columns?.[2]?.config?.expr !== "[unit_price] * 2") fails.push(`stored formula: ${rec?.columns?.[2]?.config?.expr}`);
  if (rec?.updatedAt !== T + 1) fails.push(`converted page keeps its updatedAt (no LWW win over other devices): ${rec?.updatedAt}`);

  await browser.close();
  server.kill();
  if (fails.length) {
    console.error(fails.join("\n"));
    process.exit(1);
  }
  console.log("colnames e2e: ok");
})().catch((e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
