// Settings grouped into sections (desktop nav, phone drill-in) and sidebar drag / Move up / Move down (Playwright, dev-only).
// usage: PORT=8095 node work/test/e2e/settings-sidebar.cjs   (SHOT_DIR=/tmp/claude-0/s for screenshots)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
if (PORT === 8080) throw new Error("port 8080 is the owner's data");
const server = require("./serve.cjs")(root, PORT);
const APP = `http://127.0.0.1:${PORT}/source/app/index.html`;
const shot = (page, name) => process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : null;
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const fails = [];
  const ok = (c, m) => { if (!c) fails.push(m); };
  try {
    // ---- desktop settings
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
    await page.goto(APP);
    await page.waitForSelector(".side-item");
    const openSettings = async (p = page) => { await p.locator(".act-more").click(); await p.locator(".menu-item", { hasText: /^Settings/ }).click(); await p.waitForSelector(".set-nav"); };
    await openSettings();
    const tabs = await page.locator(".set-nav-item").allTextContents();
    ok(tabs.map((t) => t.trim()).join("|") === "Appearance|Privacy|Storage & sync|AI|About", `nav items: ${tabs}`);
    ok(await page.locator(".set-nav-item[aria-current=page]").getAttribute("data-tab") === "appearance", "appearance not current by default");
    ok(await page.locator(".swatch-grid").isVisible() && !(await page.locator(".pin-set, .pin-state").first().isVisible().catch(() => false)), "appearance pane wrong");
    await page.waitForTimeout(500);
    await shot(page, "settings-groups");
    // keyboard: arrows move focus, Enter selects
    await page.locator(".set-nav-item[data-tab=appearance]").focus();
    await page.keyboard.press("ArrowDown");
    ok(await page.evaluate(() => document.activeElement?.dataset.tab) === "privacy", "ArrowDown did not focus Privacy");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".pin-state");
    ok(await page.locator(".set-nav-item[aria-current=page]").getAttribute("data-tab") === "privacy", "Enter did not select Privacy");
    ok(await page.evaluate(() => document.activeElement?.dataset.tab) === "privacy", "focus lost from the nav");
    ok(await page.locator("#set-remote-images").isVisible() && await page.locator(".reset-open").isVisible(), "privacy pane lacks linked images / reset");
    await page.locator(".set-nav-item[data-tab=storage]").click();
    ok(await page.locator(".set-link", { hasText: "Storage" }).count() === 1, "storage link missing");
    await page.locator(".set-nav-item[data-tab=ai]").click();
    ok(await page.locator(".set-link", { hasText: "AI Access" }).count() === 1, "AI link missing");
    await page.locator(".set-nav-item[data-tab=about]").click();
    ok(await page.locator(".app-version").isVisible(), "about: no version");
    ok(await page.getByRole("button", { name: /Check for Updates/ }).isVisible(), "about: no update check");
    // remembered: close, reopen (prefs are saved after a short debounce)
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await openSettings();
    ok(await page.locator(".set-nav-item[aria-current=page]").getAttribute("data-tab") === "about", "last section not remembered");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400); // prefs are saved after a short debounce
    await page.reload();
    await page.waitForSelector(".side-item");
    await openSettings();
    ok(await page.locator(".set-nav-item[aria-current=page]").getAttribute("data-tab") === "about", "last section not remembered after reload");
    await page.keyboard.press("Escape");

    // ---- phone settings
    const pctx = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const ph = await pctx.newPage();
    ph.on("pageerror", (e) => fails.push(`phone pageerror: ${e.message}`));
    await ph.goto(APP);
    await ph.waitForSelector(".side-item", { state: "attached" });
    if (await ph.locator("#side-open").isVisible()) await ph.locator("#side-open").tap();
    await ph.locator("#sidebar").waitFor({ state: "visible" });
    await ph.locator(".act-more").tap();
    await ph.locator(".menu-item", { hasText: /^Settings/ }).tap();
    await ph.waitForSelector(".set-nav");
    ok(await ph.locator(".set-nav").isVisible() && !(await ph.locator(".set-pane").isVisible()), "phone: should open on the list of sections");
    await ph.waitForTimeout(500);
    await shot(ph, "settings-groups-phone");
    await ph.locator(".set-nav-item[data-tab=privacy]").tap();
    ok(await ph.locator(".set-pane").isVisible() && !(await ph.locator(".set-nav").isVisible()) && await ph.locator(".set-back").isVisible(), "phone: Privacy did not drill in");
    ok(await ph.locator(".pin-state").isVisible(), "phone: privacy content missing");
    const w = await ph.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.querySelector(".modal").scrollWidth, document.querySelector(".modal").clientWidth]);
    ok(w[0] <= w[1] && w[2] <= w[3], `phone: horizontal overflow ${w}`);
    await shot(ph, "settings-groups-phone-privacy");
    await ph.locator(".set-back").tap();
    ok(await ph.locator(".set-nav").isVisible() && !(await ph.locator(".set-pane").isVisible()), "phone: Back did not return to the list");
    await pctx.close();

    // ---- sidebar reorder (desktop, mouse)
    const roots = () => page.evaluate(() => [...document.querySelectorAll(".side-list > .side-item")].filter((r) => r.style.paddingLeft === "6px").map((r) => r.dataset.id));
    const titles = () => page.evaluate(() => []);
    const before = await roots();
    ok(before.length >= 2, `need 2 root pages, got ${before.length}`);
    // Move down via the menu (keyboard/touch path)
    const first = page.locator(`.side-list > .side-item[data-id="${before[0]}"]`);
    await first.click({ button: "right" });
    await page.locator(".menu-item", { hasText: "Move:" }).click();
    ok(await page.locator(".menu-item", { hasText: "Move up" }).count() === 0, "first page offers Move up");
    await page.locator(".menu-item", { hasText: "Move down" }).click();
    await page.waitForFunction((id) => [...document.querySelectorAll(".side-list > .side-item")].filter((r) => r.style.paddingLeft === "6px")[1]?.dataset.id === id, before[0]);
    let now = await roots();
    ok(now[0] === before[1] && now[1] === before[0], `Move down order wrong: ${now.slice(0, 3)}`);
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForSelector(".side-item");
    ok((await roots()).slice(0, 2).join() === [before[1], before[0]].join(), "order not kept after reload");
    // Move up from the second
    await page.locator(`.side-list > .side-item[data-id="${before[0]}"]`).click({ button: "right" });
    await page.locator(".menu-item", { hasText: "Move:" }).click();
    await page.locator(".menu-item", { hasText: "Move up" }).click();
    await page.waitForFunction((id) => [...document.querySelectorAll(".side-list > .side-item")].filter((r) => r.style.paddingLeft === "6px")[0]?.dataset.id === id, before[0]);
    // Drag the second row above the first
    now = await roots();
    const src = page.locator(`.side-list > .side-item[data-id="${now[1]}"]`);
    const dst = page.locator(`.side-list > .side-item[data-id="${now[0]}"]`);
    await src.dragTo(dst, { targetPosition: { x: 40, y: 3 } });
    await page.waitForFunction((id) => [...document.querySelectorAll(".side-list > .side-item")].filter((r) => r.style.paddingLeft === "6px")[0]?.dataset.id === id, now[1], { timeout: 4000 }).catch(() => fails.push("drag before did not reorder"));
    const afterDrag = await roots();
    ok(afterDrag[0] === now[1] && afterDrag[1] === now[0], `drag order wrong: ${afterDrag.slice(0, 3)}`);
    // Drop in the middle of a page nests it
    await page.locator(`.side-list > .side-item[data-id="${afterDrag[0]}"]`).dragTo(page.locator(`.side-list > .side-item[data-id="${afterDrag[1]}"]`));
    await page.waitForFunction((id) => document.querySelector(`.side-item[data-id="${id}"]`)?.style.paddingLeft !== "6px", afterDrag[0], { timeout: 4000 }).catch(() => fails.push("drop on a page did not nest it"));
    await page.locator(".side-list").hover();
    // mid-drag indicator screenshot
    await page.evaluate(() => {
      const rows = document.querySelectorAll(".side-list > .side-item");
      rows[1].classList.add("drop-after");
      rows[2]?.classList.add("drop-before");
    });
    await shot(page, "sidebar-reorder");
  } catch (e) {
    fails.push(`exception: ${e.stack || e}`);
  }
  await browser.close();
  server.kill();
  console.log(fails.length ? `FAIL\n  ${fails.join("\n  ")}` : "ok  settings sections, sidebar reorder");
  process.exit(fails.length ? 1 : 0);
})();
