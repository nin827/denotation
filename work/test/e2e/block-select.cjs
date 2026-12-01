// Multi-select blocks (Shift+click range, bar Delete / Duplicate, Esc, drag of a selection) and the Columns block
// (slash entry, Remove columns with confirm / cancel).
// usage: PORT=8096 node work/test/e2e/block-select.cjs   (Playwright + Chromium, dev-only)
const { chromium } = require("playwright");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8096;
const server = require("./serve.cjs")(root, PORT);
const { seedIdb, readRecord } = require("./seed-idb.cjs");
const T = 1_700_000_000_000;
const p = (id, text) => ({ id, type: "p", text });
const five = () => ["A", "B", "C", "D", "E"].map((t) => p(t.toLowerCase(), t));

(async () => {
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const errs = [];
  const check = (ok, msg) => ok || errs.push(msg);
  try {
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
    page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
    const APP = `http://127.0.0.1:${PORT}/source/app/`;
    await page.goto(APP);
    await page.waitForSelector(".side-item");
    const load = async (blocks) => {
      await seedIdb(page, { pages: [{ id: "repo1", type: "repo", title: "R", name: "r", parentId: null, createdAt: T, updatedAt: T, blocks: [] }, { id: "doc1", type: "doc", title: "Doc", parentId: "repo1", createdAt: T, updatedAt: T, blocks }] });
      await page.goto(APP + "#page-doc1");
      await page.reload();
      await page.waitForSelector(".blk-row");
    };
    const texts = async () => {
      await page.waitForTimeout(700);
      const s = (bs) => bs.map((b) => (b.children ? `${b.type}[${s(b.children)}]` : b.text)).join(",");
      return s((await readRecord(page, "pages", "doc1")).blocks);
    };
    const row = (t) => page.locator(".blk-row", { hasText: new RegExp(`^${t}$`) }).last();
    const bar = page.locator(".blk-selbar");
    const rangeSelect = async (from, to) => {
      await row(from).locator(".rendered").click();
      await row(to).locator(".rendered").click({ modifiers: ["Shift"] });
    };

    // shift-click range, mark, bar, Esc
    await load(five());
    await rangeSelect("B", "D");
    check((await page.locator(".blk-row.msel").count()) === 3, "range selects 3 rows");
    check(/3 selected/.test(await bar.innerText()), "bar says 3 selected");
    check(await page.locator(".blk-row.msel > .gutter .hi-check").first().isVisible(), "check icon visible on selected row");
    await page.keyboard.press("Escape");
    check((await page.locator(".blk-row.msel").count()) === 0 && (await bar.count()) === 0, "Esc clears selection and bar");

    // ctrl-click toggles
    await row("A").locator(".rendered").click();
    await row("C").locator(".rendered").click({ modifiers: ["Control"] });
    await row("E").locator(".rendered").click({ modifiers: ["Control"] });
    check((await page.locator(".blk-row.msel").count()) === 2, "ctrl-click toggles single blocks (A is the line, C and E picked)");
    await row("E").locator(".rendered").click({ modifiers: ["Control"] });
    check((await page.locator(".blk-row.msel").count()) === 1, "ctrl-click again unpicks");
    await page.keyboard.press("Escape");

    // bar Duplicate
    await rangeSelect("B", "C");
    await bar.getByRole("button", { name: "Duplicate" }).click();
    let got = await texts();
    check(got === "A,B,C,B,C,D,E" || got === "A,B,B,C,C,D,E", `duplicate: ${got}`);
    check(/2 selected/.test(await bar.innerText()), "selection moves to the copies");

    // bar Delete
    await load(five());
    await rangeSelect("B", "D");
    await bar.getByRole("button", { name: "Delete" }).click();
    got = await texts();
    check(got === "A,E", `bar delete: ${got}`);
    check((await bar.count()) === 0, "bar gone after delete");
    check(/3 blocks deleted/.test(await page.locator(".toast").innerText()), "delete shows a toast");
    await page.locator(".toast button", { hasText: "Undo" }).click();
    got = await texts();
    check(got === "A,B,C,D,E", `toast Undo restores in place: ${got}`);

    // keyboard delete
    await load(five());
    await rangeSelect("A", "B");
    await page.keyboard.press("Delete");
    got = await texts();
    check(got === "C,D,E", `Delete key: ${got}`);
    await page.keyboard.press("Control+z");
    got = await texts();
    check(got === "A,B,C,D,E", `Ctrl+Z restores after Delete key: ${got}`);

    // drag a 2-block selection below E
    await load(five());
    await rangeSelect("A", "B");
    const hb = await page.locator(".blk-row.msel").first().locator(":scope > .gutter").boundingBox();
    const e = await row("E").boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + 20, hb.y + 30, { steps: 5 });
    await page.mouse.move(e.x + e.width / 2, e.y + e.height * 0.8, { steps: 10 });
    await page.mouse.up();
    got = await texts();
    check(got === "C,D,E,A,B", `drag selection: ${got}`);

    // block menu on a selected block acts on all
    await load(five());
    await rangeSelect("B", "C");
    await row("B").hover();
    await row("B").locator(":scope > .gutter").click();
    const mt = await page.locator(".menu").innerText();
    check(/2 blocks selected/i.test(mt), `menu shows multi header: ${mt.slice(0, 60)}`);
    await page.locator(".menu-item", { hasText: "Delete" }).click();
    got = await texts();
    check(got === "A,D,E", `menu delete: ${got}`);
    await page.locator(".toast button", { hasText: "Undo" }).click();
    got = await texts();
    check(got === "A,B,C,D,E", `menu delete Undo: ${got}`);

    // single block: menu Delete, then Ctrl+Z from inside a text field, and typing drops the shortcut
    await load(five());
    await row("C").locator(":scope > .gutter").click({ force: true });
    await page.locator(".menu-item", { hasText: /^Delete/ }).click();
    check(/Block deleted/.test(await page.locator(".toast").innerText()), "single delete toast");
    await page.keyboard.press("Control+z");
    got = await texts();
    check(got === "A,B,C,D,E", `Ctrl+Z restores a single block: ${got}`);

    // the Select menu item starts selection mode; taps toggle
    await load(five());
    await row("B").locator(".rendered").click();
    await row("B").locator(":scope > .gutter").click();
    await page.locator(".menu-item", { hasText: /^Select/ }).click();
    await row("D").locator(".rendered").click();
    check((await page.locator(".blk-row.msel").count()) === 2, "selection mode: tap adds a block");
    await bar.getByRole("button", { name: "Clear" }).click();
    check((await page.locator(".blk-row.msel").count()) === 0, "Clear button clears");

    // Columns slash entry
    await load(five());
    await row("B").locator(".rendered").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/columns");
    const items = await page.locator(".menu-item").allInnerTexts();
    check(items.filter((t) => /column/i.test(t)).length === 1, `one Columns entry: ${JSON.stringify(items)}`);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".col");
    check((await page.locator(".col").count()) === 2, "Columns inserts 2 columns");
    const cb = await page.locator(".col").first().boundingBox();
    check(cb.height > 20 && cb.width > 50, "empty column has a visible size");
    check((await page.locator(".col").first().evaluate((el) => getComputedStyle(el).outlineStyle)) === "dashed", "empty column has a dashed outline");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(900); // let the page save before it is replaced

    // Remove columns: cancel keeps, confirm flattens
    await load([p("a", "A"), { id: "cs", type: "columns", children: [{ id: "c1", type: "column", children: [p("l", "L")] }, { id: "c2", type: "column", children: [p("r", "R")] }] }, p("z", "Z")]);
    const openColsMenu = async () => {
      const r = page.locator(".blk-row.t-columns").first();
      await r.hover({ position: { x: 5, y: 5 } });
      await r.locator(":scope > .gutter").click();
    };
    await openColsMenu();
    check(!(await page.locator(".menu").innerText()).includes("back to regular blocks"), "old 1-column entry is gone");
    await page.locator(".menu-item", { hasText: "Remove columns" }).click();
    check(/reading order/.test(await page.locator(".modal-overlay").innerText()), "confirm explains reading order");
    await page.getByRole("button", { name: "Cancel" }).click();
    got = await texts();
    check(got === "A,columns[column[L],column[R]],Z", `cancel keeps columns: ${got}`);
    await openColsMenu();
    await page.locator(".menu-item", { hasText: "Remove columns" }).click();
    await page.getByRole("button", { name: "Remove Columns" }).click();
    got = await texts();
    check(got === "A,L,R,Z", `confirm flattens: ${got}`);
  } catch (e) {
    errs.push(e.stack || String(e));
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(`${errs.length ? "FAIL" : "ok  "} block multi-select and columns${errs.length ? `\n  ${errs.join("\n  ")}` : ""}`);
  process.exit(errs.length ? 1 : 0);
})();
