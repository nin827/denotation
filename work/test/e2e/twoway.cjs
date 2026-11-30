// Two-way relations (ticket 023): the Two-way switch of a relation column adds a read-only computed back column to the
// related database (links, filter, sort, read-only cell, rename, off) and a removed source shows "Source removed".
// Playwright, dev-only. usage: PORT=8090 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/twoway.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const { seedIdb, readRecord } = require("./seed-idb.cjs");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })).newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
  const heads = () => page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head .th-name")].map((x) => x.textContent.trim()));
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
      columns: [{ id: "p-name", name: "name", type: "text", config: {} }] },
    { id: "dbt", type: "database", title: "Tasks", parentId: "repo1", createdAt: T + 2, updatedAt: T + 2, rowPages: false,
      columns: [{ id: "t-name", name: "name", type: "text", config: {} }, { id: "t-proj", name: "project", type: "relation", config: { target: "dbp" } }] }
  ];
  const rows = [
    { id: "p1", dbId: "dbp", createdAt: T + 3, updatedAt: T + 3, values: { "p-name": "Alpha" } },
    { id: "p2", dbId: "dbp", createdAt: T + 4, updatedAt: T + 4, values: { "p-name": "Beta" } },
    { id: "p3", dbId: "dbp", createdAt: T + 5, updatedAt: T + 5, values: { "p-name": "Gamma" } },
    { id: "t1", dbId: "dbt", createdAt: T + 6, updatedAt: T + 6, values: { "t-name": "Write", "t-proj": ["p1"] } },
    { id: "t2", dbId: "dbt", createdAt: T + 7, updatedAt: T + 7, values: { "t-name": "Test", "t-proj": ["p1", "p2"] } },
    { id: "t3", dbId: "dbt", createdAt: T + 8, updatedAt: T + 8, values: { "t-name": "Ship", "t-proj": [] } }
  ];
  await seedIdb(page, { pages, rows });
  await page.reload();
  await page.waitForSelector(".side-item");

  // one-way by default: Projects shows nothing from Tasks
  await open("Projects");
  if ((await heads()).join("|") !== "name") fails.push(`one-way headers: ${(await heads()).join("|")}`);

  // Tasks: edit the relation column, turn Two-way on
  await open("Tasks");
  await page.locator(".db-table th.col-head", { hasText: "project" }).click();
  await page.waitForSelector(".modal");
  const sw = page.getByLabel("Two-way", { exact: true });
  await sw.waitFor();
  if (await sw.isChecked()) fails.push("Two-way starts on");
  await sw.check();
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });

  // Projects: the back column lists the linked tasks
  await open("Projects");
  const h1 = await heads();
  if (h1.join("|") !== "name|Tasks (project)") fails.push(`back headers: ${h1.join("|")}`);
  const stored = await readRecord(page, "pages", "dbp");
  const back = stored?.columns?.find((c) => c.type === "backlink");
  if (!back || back.config.target !== "dbt" || back.config.relation !== "t-proj") fails.push(`stored back column: ${JSON.stringify(back)}`);
  const stRows = await readRecord(page, "rows", "p1");
  if (JSON.stringify(stRows.values).includes("t1")) fails.push(`back ids stored in the row: ${JSON.stringify(stRows.values)}`);
  let body = await bodyRows();
  if (process.env.DBG) console.log("BODY", JSON.stringify(body));
  const cell = (n) => body[n]?.[1] ?? "";
  if (!/Write/.test(cell(0)) || !/Test/.test(cell(0))) fails.push(`Alpha back cell: ${cell(0)}`);
  if (cell(1) !== "Test") fails.push(`Beta back cell: ${cell(1)}`);
  if (!/empty/.test(cell(2))) fails.push(`Gamma back cell: ${cell(2)}`);
  const chip = page.locator(".db-table tbody tr").first().locator("a.rel-chip", { hasText: "Write" });
  if (!/^#row-t1$/.test((await chip.getAttribute("href")) || "")) fails.push("back chip is not a link to the task row");

  // read-only: no edit button, a click explains
  if (await page.locator(".db-table tbody tr").first().locator("td").nth(1).locator("button.chip-edit").count()) fails.push("back cell has an edit button");
  await page.locator(".db-table tbody tr").nth(2).locator("td").nth(1).locator(".back-cell").click();
  await page.waitForSelector(".toast", { timeout: 3000 }).catch(() => fails.push("no explanation on click"));
  const note = (await page.locator(".toast").first().textContent().catch(() => "")) || "";
  if (!/Tasks/.test(note) || !/cannot be edited/.test(note)) fails.push(`explanation: ${note}`);

  // filter on the back column
  await page.locator(".tool-filter").click();
  await page.locator(".add-rule").click();
  await page.locator("select[aria-label='Property']").last().selectOption({ label: "Tasks (project)" });
  await page.locator("select[aria-label='Condition']").last().selectOption("contains");
  await page.locator("input[aria-label='Value']").last().fill("write");
  await page.waitForTimeout(250);
  await page.keyboard.press("Escape");
  const filtered = (await bodyRows()).map((r) => r[0]);
  if (process.env.DBG) console.log(JSON.stringify(await bodyRows()));
  if (filtered.join("|") !== "Alpha") fails.push(`filtered: ${filtered.join("|")}`);
  await page.screenshot({ path: "/tmp/claude-0/s/twoway.png" });
  await page.locator(".tool-filter").click();
  await page.locator("button[aria-label='Remove filter']").first().click();
  await page.keyboard.press("Escape");

  // sort by the back column (header menu)
  await page.locator(".db-table th.col-head", { hasText: "Tasks (project)" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Sort descending/ }).click();
  await page.waitForTimeout(200);
  const sorted = (await bodyRows()).map((r) => r[0]);
  if (sorted[0] !== "Alpha" || sorted.at(-1) !== "Gamma") fails.push(`sorted desc: ${sorted.join("|")}`);

  // the label is renamable; the name stays
  await page.locator(".db-table th.col-head", { hasText: "Tasks (project)" }).click();
  await page.waitForSelector(".modal");
  if (!(await page.locator(".modal select.col-type").isDisabled())) fails.push("back column type is changeable");
  await page.locator(".modal input.col-label").fill("Work");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  if (!(await heads()).includes("Work")) fails.push(`renamed header: ${(await heads()).join("|")}`);

  // a self-relation works too: Projects.parent -> Projects
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-name").fill("parent");
  await page.locator(".modal select.col-type").first().selectOption("relation");
  await page.locator(".modal label:has-text('Related database') select").selectOption({ label: "Projects (this database)" });
  await page.getByLabel("Two-way", { exact: true }).check();
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  const hs = await heads();
  if (hs.length !== 4 || !hs.includes("Projects (parent)")) fails.push(`self headers: ${hs.join("|")}`);

  // Tasks: turn Two-way off (asks first); the back column disappears; cancelling keeps it
  await open("Tasks");
  await page.locator(".db-table th.col-head", { hasText: "project" }).click();
  await page.waitForSelector(".modal");
  const sw2 = page.getByLabel("Two-way", { exact: true });
  await sw2.waitFor();
  await page.waitForFunction(() => document.querySelector(".modal input[aria-label='Two-way']")?.checked === true);
  await sw2.uncheck();
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal-actions button:has-text('Remove column')");
  await page.locator(".modal-actions button", { hasText: "Remove column" }).click();
  await page.waitForTimeout(400);
  await open("Projects");
  const h3 = await heads();
  if (h3.includes("Work") || h3.length !== 3) fails.push(`after off: ${h3.join("|")}`);
  const after = await readRecord(page, "pages", "dbp");
  if (after.columns.some((c) => c.type === "backlink" && c.config.target === "dbt")) fails.push("back column still stored after turning off");

  // source removed: a back column whose relation column is gone shows the muted state
  const dbp = await readRecord(page, "pages", "dbp");
  dbp.columns.push({ id: "ghost", name: "ghost", type: "backlink", config: { target: "dbt", relation: "gone" } });
  await seedIdb(page, { pages: [dbp, ...(await Promise.all(["repo1", "dbt"].map((id) => readRecord(page, "pages", id))))], rows: await Promise.all(["p1", "p2", "p3", "t1", "t2", "t3"].map((id) => readRecord(page, "rows", id))) });
  await page.reload();
  await page.waitForSelector(".side-item");
  await open("Projects");
  if (!(await page.locator(".db-table .back-removed", { hasText: "Source removed" }).count())) fails.push("no Source removed state");

  await browser.close();
  server.kill();
  if (fails.length) {
    console.error(fails.join("\n"));
    process.exit(1);
  }
  console.log("twoway e2e: ok");
})().catch((e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
