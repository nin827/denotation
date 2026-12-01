// Selecting several pages in the sidebar: Ctrl+click, Shift+click range, bar actions, Esc, and the menu's Select item.
// usage: PORT=8097 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/sidebar-select.cjs   (Playwright + Chromium, dev-only)
const { chromium } = require("playwright");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8097;
const server = require("./serve.cjs")(root, PORT);
const { seedIdb, readRecord } = require("./seed-idb.cjs");
const T = 1_700_000_000_000;
const doc = (id, title, order) => ({ id, type: "doc", title, parentId: "repo1", order, createdAt: T, updatedAt: T, blocks: [] });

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
    const seed = async () => {
      await seedIdb(page, { pages: [{ id: "repo1", type: "repo", title: "R", name: "r", parentId: null, createdAt: T, updatedAt: T, blocks: [] }, doc("a", "Alpha", 1), doc("b", "Bravo", 2), doc("c", "Charlie", 3), doc("d", "Delta", 4), doc("e", "Echo", 5), doc("dest", "Dest", 6)] });
      await page.goto(APP + "#page-dest");
      await page.reload();
      await page.waitForSelector('.side-item[data-id="a"]');
    };
    await seed();
    const row = (id) => page.locator(`.side-list .side-item[data-id="${id}"]`);
    const selected = async () => (await page.locator(".side-list .side-item.selected").evaluateAll((r) => r.map((x) => x.dataset.id))).join(",");
    const bar = () => page.locator(".side-selbar .side-selcount").textContent().catch(() => "");

    // plain click with nothing selected opens the page
    await row("a").click();
    await page.waitForFunction(() => location.hash === "#page-a");
    check(await selected() === "", "plain click selected something");

    // ctrl-click toggles, with a check icon and a count
    await row("b").click({ modifiers: ["Control"] });
    await row("d").click({ modifiers: ["Control"] });
    check(await selected() === "b,d", `ctrl: ${await selected()}`);
    check(await bar() === "2 selected", `count: ${await bar()}`);
    check(await row("b").locator(".side-check").count() === 1, "no check icon");
    check(await page.evaluate(() => location.hash) === "#page-a", "ctrl-click opened a page");
    await row("d").click({ modifiers: ["Control"] });
    check(await selected() === "b", `ctrl off: ${await selected()}`);

    // shift-click selects the range from the last clicked row
    await row("e").click({ modifiers: ["Shift"] });
    check(await selected() === "b,d,e", `shift: ${await selected()}`); // the anchor is d (last clicked)
    await row("c").click({ modifiers: ["Shift"] });
    check(await selected() === "b,c,d,e", `shift back: ${await selected()}`);

    // Esc clears
    await page.keyboard.press("Escape");
    check(await selected() === "" && await page.locator(".side-selbar").count() === 0, "Esc did not clear");

    // Move to... from the bar
    await row("a").click({ modifiers: ["Control"] });
    await row("b").click({ modifiers: ["Shift"] });
    await page.locator(".side-selbtn", { hasText: "Move to\u2026" }).click();
    await page.locator(".menu-item", { hasText: "Dest" }).click();
    await page.waitForTimeout(700);
    check((await readRecord(page, "pages", "a")).parentId === "dest" && (await readRecord(page, "pages", "b")).parentId === "dest", "Move to did not move both");
    check((await readRecord(page, "pages", "c")).parentId === "repo1", "unselected page moved");
    check(await page.locator(".side-selbar").count() === 0, "selection kept after move");

    // Move to trash from the bar: one confirm
    await row("c").click({ modifiers: ["Control"] });
    await row("d").click({ modifiers: ["Control"] });
    await page.locator(".side-selbtn", { hasText: "Move to Trash" }).click();
    const dlg = page.locator(".modal", { hasText: "Move 2 pages to trash?" });
    check(await dlg.count() === 1, "no confirm dialog");
    await dlg.getByRole("button", { name: "Cancel" }).click();
    check(await selected() === "c,d", "cancel dropped the selection");
    await page.locator(".side-selbtn", { hasText: "Move to Trash" }).click();
    await page.locator(".modal button", { hasText: "Move to Trash" }).click();
    await page.waitForTimeout(700);
    check((await readRecord(page, "pages", "c")).trashedAt && (await readRecord(page, "pages", "d")).trashedAt, "pages not trashed");
    check(!(await readRecord(page, "pages", "e")).trashedAt, "unselected page trashed");
    check(await page.locator(".side-selbar").count() === 0, "selection kept after trash");

    // single trash from the page options: toast with Undo, no confirm
    await row("e").click();
    await page.waitForFunction(() => location.hash === "#page-e");
    await page.locator(".page-options, [aria-label='Page options']").first().click();
    await page.locator(".menu-item", { hasText: "Move to trash" }).click();
    await page.waitForTimeout(500);
    check(await page.locator(".toast", { hasText: '"Echo" moved to trash.' }).count() === 1, "no trash toast from page options");
    check(!!(await readRecord(page, "pages", "e")).trashedAt, "page options did not trash");
    await page.locator(".toast", { hasText: '"Echo" moved to trash.' }).locator("button", { hasText: "Undo" }).click();
    await page.waitForTimeout(500);
    check(!(await readRecord(page, "pages", "e")).trashedAt, "Undo did not restore");

    // the workspace menu opens Storage directly
    await page.locator("[aria-label='Workspace menu']").first().click();
    await page.locator(".menu-item", { hasText: /^Storage/ }).first().click();
    check(await page.locator(".modal", { hasText: /Storage/ }).count() >= 1, "Storage item did not open the dialog");
    await page.keyboard.press("Escape");

    // the menu's Select item starts selection; then a plain click toggles instead of opening
    const hash = await page.evaluate(() => location.hash);
    await row("e").click({ button: "right" });
    await page.locator(".menu-item", { hasText: /^Select$/ }).click();
    check(await selected() === "e", `Select item: ${await selected()}`);
    await row("dest").click();
    check(await selected() === "dest,e" || await selected() === "e,dest", `tap toggles: ${await selected()}`);
    check(await page.evaluate(() => location.hash) === hash, "tap opened a page while selecting");
    // the menu on a selected row acts on the group
    await row("e").click({ button: "right" });
    check(await page.locator(".menu-item", { hasText: "Clear selection" }).count() === 1, "no batch menu");
    await page.keyboard.press("Escape");
    await page.locator(".side-selbtn", { hasText: "Clear" }).click();
    check(await selected() === "", "Clear did not clear");
  } catch (e) {
    errs.push(e.stack || String(e));
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(`${errs.length ? "FAIL" : "ok  "} sidebar multi-select${errs.length ? `\n  ${errs.join("\n  ")}` : ""}`);
  process.exit(errs.length ? 1 : 0);
})();
