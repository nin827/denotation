// Hidden pages, Show: submenu (Hidden Files, Print mode), Favourites on top (Playwright, dev-only).
// usage: PORT=8094 node work/test/e2e/hidden-pages.cjs   (SHOT_DIR=/tmp/claude-0/s for screenshots)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
const shot = (page, name) => process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : null;
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
  const ok = (cond, msg) => { if (!cond) fails.push(msg); };
  const row = (t) => page.locator(".side-list .side-item", { hasText: t });
  try {
    await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
    await page.waitForSelector(".side-item");
    const title = "Column type demo";
    const id = await row(title).first().getAttribute("data-id");
    const total = await row(title).count();

    // favourite another page first: Favourites section sits above the tree
    const favTitle = (await page.locator(".side-list .side-item .side-text").allTextContents()).find((t) => t && t !== title);
    await row(favTitle).first().click({ button: "right" });
    await page.locator(".menu-item", { hasText: "Add to favourites" }).click();
    await page.waitForSelector(".side-favs");
    const firstKid = await page.evaluate(() => document.querySelector(".side-list").firstElementChild.className);
    ok(/side-favs/.test(firstKid), `Favourites not first in the sidebar: ${firstKid}`);
    ok(/Favourites/.test(await page.locator(".side-favs .side-fold").textContent()), "Favourites header missing");
    await page.locator(".side-favs .side-fold").click();
    ok(await page.locator(".side-favs .side-item").count() === 0, "Favourites did not collapse");
    await page.reload();
    await page.waitForSelector(".side-item");
    ok(await page.locator(".side-favs .side-fold[aria-expanded='false']").count() === 1, "Favourites collapse not remembered");
    await page.locator(".side-favs .side-fold").click();
    ok(await page.locator(".side-favs .side-item").count() === 1, "Favourites did not expand again");

    // hide via the sidebar right-click menu
    await row(title).first().click({ button: "right" });
    await page.locator(".menu-item", { hasText: "Hide from sidebar" }).click();
    await page.waitForFunction((t) => ![...document.querySelectorAll(".side-list .side-item .side-text")].some((e) => e.textContent === t), title);
    ok(await row(title).count() === 0, "hidden page still in the sidebar");
    // still opens by hash, with the Hidden badge
    await page.evaluate((i) => { location.hash = `#page-${i}`; }, id);
    await page.waitForSelector(".hidden-badge");
    ok(/Hidden/.test(await page.locator(".hidden-badge").textContent()), "no Hidden badge");
    ok(await page.locator(".page-title").inputValue() === title, "hidden page did not open by URL");
    await shot(page, "hidden-badge");

    // Show: Hidden Files (hover opens it, click works too) shows it dimmed
    await page.locator(".act-more").click();
    const show = page.locator(".menu-item", { hasText: "Show:" });
    await show.hover();
    await page.waitForSelector(".menu-item[role=menuitemcheckbox]", { timeout: 2000 }).catch(() => fails.push("Show: did not open on hover"));
    if (!(await page.locator(".menu-item[role=menuitemcheckbox]").count())) await show.click();
    await page.locator(".menu-item", { hasText: "Hidden Files" }).click();
    ok(await page.locator(".menu-item[aria-checked='true']", { hasText: "Hidden Files" }).count() === 1, "Hidden Files has no checkmark");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".side-list .side-item.dim");
    ok(await row(title).first().evaluate((e) => e.classList.contains("dim") && !!e.querySelector(".side-hidden")), "hidden page not dimmed with the eye-off icon");
    ok(await page.evaluate(() => JSON.parse(localStorage.getItem("denotion:prefs")).showHidden) === true, "showHidden not saved in prefs");
    await shot(page, "sidebar-favourites-hidden");

    // unhide from the page badge
    await page.locator(".hidden-badge button").click();
    await page.waitForFunction(() => !document.querySelector(".hidden-badge"));
    ok(await row(title).first().evaluate((e) => !e.classList.contains("dim")), "unhidden page still dimmed");
    // hide again from the page menu, turn Hidden Files off
    await page.getByLabel("Page options").click();
    await page.locator(".menu-item", { hasText: "Hide from sidebar" }).click();
    await page.waitForSelector(".hidden-badge");
    await page.locator(".act-more").click();
    await page.locator(".menu-item", { hasText: "Show:" }).click();
    await page.locator(".menu-item", { hasText: "Hidden Files" }).click();
    await page.keyboard.press("Escape");
    ok(await row(title).count() === 0, "page back in the sidebar with Hidden Files off");
    // unhide via the badge (page is open)
    await page.locator(".hidden-badge button").click();
    await page.waitForFunction((t) => [...document.querySelectorAll(".side-list .side-item .side-text")].some((e) => e.textContent === t), title);
    ok(await row(title).count() === total, "page not restored after unhide");

    // Print mode on / off
    await page.locator(".act-more").click();
    await page.locator(".menu-item", { hasText: "Show:" }).click();
    await page.locator(".menu-item", { hasText: "Print Mode" }).click();
    await page.waitForSelector(".print-exit");
    ok(await page.evaluate(() => document.documentElement.dataset.print === "1"), "print attribute missing");
    ok(!(await page.locator("#sidebar").isVisible()), "sidebar visible in print mode");
    const colors = await page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]);
    ok(colors[0] === "rgb(255, 255, 255)" && /^rgb\((2\d|\d|1\d)\b/.test(colors[1]), `print colours: ${colors}`);
    await shot(page, "print-mode");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".print-exit"));
    ok(await page.locator("#sidebar").isVisible(), "sidebar not back after Esc");
    await page.locator(".act-more").click();
    await page.locator(".menu-item", { hasText: "Show:" }).click();
    await page.locator(".menu-item", { hasText: "Print Mode" }).click();
    await page.waitForSelector(".print-exit");
    await page.reload();
    await page.waitForSelector(".print-exit");
    await page.locator(".print-exit").click();
    await page.waitForFunction(() => !document.querySelector(".print-exit") && !document.documentElement.dataset.print);
    ok(await page.evaluate(() => JSON.parse(localStorage.getItem("denotion:prefs")).printMode) === false, "printMode not cleared in prefs");
  } catch (e) {
    fails.push(`error: ${e.message}`);
  }
  await browser.close();
  server.kill();
  if (fails.length) { console.log("FAIL\n" + fails.join("\n")); process.exit(1); }
  console.log("hidden-pages e2e OK");
})();
