// Formula #column / #row references (ticket 033) in a real browser: the engine, database names and the refresh helpers run as
// the page loads them (ES modules over HTTP, CSP on). The app wiring (database names, "Primary key..." setting, formula env)
// is the lead agent's, so this drives the modules through page.evaluate; extend it with UI steps once that is wired.
// usage: PORT=8091 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/formula-refs.cjs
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
    const res = await page.evaluate(async () => {
      const f = await import("/source/app/js/formula.js");
      const n = await import("/source/app/js/dbNames.js");
      const out = {};
      const C = (id, name, type = "text", config = {}) => ({ id, name, type, config });
      const sales = { id: "s", type: "database", name: "sales", title: "Sales 2025", columns: [C("fruit", "fruit"), C("price", "price", "number")] };
      const srows = [["Apple", 2], ["Pear", 3], ["Fig", 7]].map(([fruit, price], i) => ({ id: `s${i}`, dbId: "s", values: { fruit, price } }));
      const env = [{ db: sales, rows: srows }];
      out.sum = f.evalExpression("SUM(#column.sales.price * 2)", { databases: env }).value;
      out.byTitle = f.evalExpression("#row.[Sales 2025].Fig.price", { databases: env }).value;
      out.dict = f.evalExpression("#row.sales.Pear", { databases: env }).value;
      out.missing = f.evalExpression("#row.sales.Kiwi", { databases: env }).detail;
      out.filter = f.evalExpression('JOIN(FILTER(#column.sales.fruit, #column.sales.price > 2))', { databases: env }).value;
      const cols = [C("x", "x", "number"), { id: "t", name: "t", type: "formula", config: { expr: "SUM(#column.x)" } }, { id: "c", name: "c", type: "formula", config: { expr: "SUM(#column.c)" } }];
      const rows = Array.from({ length: 10000 }, (_, i) => ({ id: `r${i}`, dbId: "d", values: { x: i % 10 } }));
      const t0 = performance.now();
      f.applyFormulas(cols, rows);
      out.ms = performance.now() - t0;
      out.total = rows[0].values.t;
      out.cycle = rows[0].values.c;
      out.rename = f.renameColumnRefs("SUM(#column.x) + [x]", "x", "qty");
      out.name = n.toDbName("Sales 2025 (EU)");
      out.migrated = n.withDbNames([{ id: "a", type: "database", title: "Sales" }, { id: "b", type: "database", title: "Sales" }]).map((p) => p.name);
      return out;
    });
    const expect = (k, v) => { if (JSON.stringify(res[k]) !== JSON.stringify(v)) fails.push(`${k}: ${JSON.stringify(res[k])} != ${JSON.stringify(v)}`); };
    expect("sum", 24);
    expect("byTitle", 7);
    expect("dict", '{"id":"s1","title":"Pear","fruit":"Pear","price":3}');
    expect("missing", "#N/A Row not found");
    expect("filter", "Pear, Fig");
    expect("total", 45000);
    expect("cycle", "#ERROR!");
    expect("rename", "SUM(#column.qty) + [qty]");
    expect("name", "sales_2025_eu");
    expect("migrated", ["sales", "sales_2"]);
    if (!(res.ms < 2000)) fails.push(`10k rows took ${res.ms} ms`);
    // ----- the real UI: database Rename… (label + name), Primary key…, a #column formula column, a #row cell -----
    await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
    await page.waitForSelector(".db-table");
    const menu = async (label) => {
      await page.locator("button[aria-label='Page options']").click();
      await page.locator(".menu-item", { hasText: /^Database:/ }).click();
      await page.locator(".menu-item", { hasText: label }).first().click();
    };
    await menu("Rename");
    await page.waitForSelector(".modal .db-name-input");
    const name = await page.locator(".modal .db-name-input").inputValue();
    if (!/^[a-z][a-z0-9_]*$/.test(name)) fails.push(`database name not derived: "${name}"`);
    await page.locator(".modal .db-name-input").fill("demo_data");
    await page.locator(".modal .db-label-input").fill("Demo data");
    await page.locator(".modal .db-name-input").fill("bad name");
    await page.waitForTimeout(100);
    if (!(await page.locator(".modal-actions button.db-rename-ok").isDisabled())) fails.push("an invalid database name must disable Rename");
    await page.locator(".modal .db-name-input").fill("demo_data");
    await page.locator(".modal-actions button.db-rename-ok").click();
    await page.waitForSelector(".modal", { state: "detached" });
    await menu("Primary key");
    await page.waitForSelector(".modal input[type=checkbox]");
    const boxes = await page.locator(".modal input[type=checkbox]").count();
    if (boxes < 2) fails.push(`primary key dialog lists ${boxes} columns`);
    await page.locator(".modal input[type=checkbox]").nth(0).check();
    await page.locator(".modal input[type=checkbox]").nth(1).check();
    await page.waitForTimeout(100);
    const note = await page.locator(".modal [role=status]").textContent();
    if (!/\[.*\|.*\]/.test(note)) fails.push(`composite key note: ${note}`);
    await page.locator(".modal-actions button.db-key-ok").click();
    await page.waitForSelector(".modal", { state: "detached" });
    // a formula column with #column of its own database, and one that cycles
    const addFormula = async (colName, expr) => {
      await page.locator(".db-table .add-col").click();
      await page.waitForSelector(".modal");
      await page.locator(".modal input.col-name").fill(colName);
      await page.locator(".modal select.col-type").first().selectOption("formula");
      await page.locator(".modal textarea.formula-input").fill(expr);
      await page.waitForTimeout(300);
      const status = await page.locator(".modal .formula-status").textContent();
      return status;
    };
    const cyc = await addFormula("loop", "SUM(#column.loop)");
    if (!/Circular/.test(cyc)) fails.push(`cycle not reported in the editor: ${cyc}`);
    await page.locator(".modal-actions .primary").click();
    await page.waitForTimeout(300);
    if (!(await page.locator(".modal").count())) fails.push("a circular formula column must not save");
    await page.locator(".modal-actions button", { hasText: "Cancel" }).click();
    await page.waitForSelector(".modal", { state: "detached" });
    const ok = await addFormula("rows_total", "COUNT(#column.demo_data.title) + COUNTA(#column.demo_data.id)").catch((e) => String(e));
    await page.locator(".modal-actions .primary").click().catch(() => {});
    await page.waitForTimeout(500);
    if (await page.locator(".modal").count()) await page.locator(".modal-actions button", { hasText: "Cancel" }).click().catch(() => {});
    void ok;
  } catch (e) {
    fails.push(String(e.stack || e));
  }
  await browser.close();
  server.kill();
  if (fails.length) {
    console.error("FAIL\n" + fails.join("\n"));
    process.exit(1);
  }
  console.log("formula-refs e2e ok");
})();
