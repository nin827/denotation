// Dragging blocks into columns: onto a block inside a column, and into a column's empty space below its last block.
// usage: node work/test/e2e/columns-drop.cjs   (Playwright + Chromium, dev-only; port 8094)
const { chromium } = require("playwright");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8094;
const server = require("./serve.cjs")(root, PORT);
const { seedIdb, readRecord } = require("./seed-idb.cjs");
const T = 1_700_000_000_000;
const p = (id, text) => ({ id, type: "p", text });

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
    const blocks = [p("a", "Alpha"), { id: "cs", type: "columns", children: [{ id: "c1", type: "column", children: [p("l1", "Left one")] }, { id: "c2", type: "column", children: [p("r1", "Right one"), p("r2", "Right two"), p("r3", "Right three")] }] }, p("b", "Bravo"), p("c", "Charlie")];
    await seedIdb(page, { pages: [{ id: "repo1", type: "repo", title: "R", name: "r", parentId: null, createdAt: T, updatedAt: T, blocks: [] }, { id: "doc1", type: "doc", title: "Doc", parentId: "repo1", createdAt: T, updatedAt: T, blocks }] });
    await page.goto(APP + "#page-doc1");
    await page.reload();
    await page.waitForSelector(".blk-row");
    const shape = async () => {
      await page.waitForTimeout(700);
      const s = (bs) => bs.map((b) => (b.children ? `${b.type}[${s(b.children)}]` : b.text)).join(", ");
      return s((await readRecord(page, "pages", "doc1")).blocks);
    };
    const drag = async (fromText, to) => {
      const row = page.locator(".blk-row", { hasText: fromText }).last();
      await row.locator(".rendered, textarea").first().click();
      const hb = await row.locator(":scope > .gutter").boundingBox();
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
      await page.mouse.down();
      await page.mouse.move(hb.x + 20, hb.y + 20, { steps: 5 });
      await page.mouse.move(to.x, to.y, { steps: 10 });
      await page.mouse.up();
    };
    // the empty space under the short left column
    const c1 = await page.locator(".col[data-id=c1]").boundingBox();
    const r3 = await page.locator(".blk-row", { hasText: "Right three" }).last().boundingBox();
    await drag("Bravo", { x: c1.x + c1.width / 2, y: r3.y + r3.height / 2 });
    let got = await shape();
    check(got === "Alpha, columns[column[Left one, Bravo], column[Right one, Right two, Right three]], Charlie", `gap drop: ${got}`);
    // onto a block inside a column (lower half = after it)
    const r1 = await page.locator(".blk-row", { hasText: "Right one" }).last().boundingBox();
    await drag("Charlie", { x: r1.x + r1.width / 2, y: r1.y + r1.height * 0.75 });
    got = await shape();
    check(got === "Alpha, columns[column[Left one, Bravo], column[Right one, Charlie, Right two, Right three]]", `block drop: ${got}`);
  } catch (e) {
    errs.push(e.stack || String(e));
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(`${errs.length ? "FAIL" : "ok  "} drag blocks into columns${errs.length ? `\n  ${errs.join("\n  ")}` : ""}`);
  process.exit(errs.length ? 1 : 0);
})();
