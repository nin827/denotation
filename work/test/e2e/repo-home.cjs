// Repository home page: editable blocks, Contents (cards / list / hidden, above / below), Rename (label + name).
// usage: PORT=8093 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/repo-home.cjs   (SHOT_DIR=/tmp/claude-0/s for screenshots)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8093;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
const shot = (page, name) => process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : null;
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") fails.push(`console: ${m.text()}`); });
  const ok = (cond, msg) => { if (!cond) fails.push(msg); };
  const stored = (id) => page.evaluate(async (i) => {
    const { createStore } = await import("./js/store.js");
    const { config } = await import("./js/config.js");
    return (await createStore(config)).get("pages", i);
  }, id);
  const menu = async (...labels) => {
    await page.getByLabel("Page options").click();
    for (const l of labels) await page.locator(".menu-item", { hasText: l }).first().click();
  };
  try {
    const base = `http://127.0.0.1:${PORT}/source/app/index.html`;
    await page.goto(base);
    await page.waitForSelector(".side-item");
    // a second repository (name "other") to test duplicate names; the seeded one gets its name from the migration
    const repoId = await page.evaluate(async () => {
      const { createStore } = await import("./js/store.js");
      const { createWorkspace } = await import("./js/workspace.js");
      const { config } = await import("./js/config.js");
      const ws = createWorkspace(await createStore(config));
      await ws.createPage({ type: "repo", title: "Other" });
      return (await ws.listPages()).find((p) => p.type === "repo").id;
    });
    await page.goto(`${base}#page-${repoId}`);
    await page.reload();
    await page.waitForSelector(".repo-contents .repo-card");
    ok(await page.locator(".repo-contents .repo-actions .act-new-page").count() === 1, "no New page button in Contents");
    ok(await page.locator(".page-head .fav").count() === 0, "favourite star shown on a repository");
    const name0 = (await stored(repoId)).name;
    ok(name0 === "my_repository", `migrated name: ${name0}`);
    ok((await page.locator(".repo-name").textContent()) === name0, "name not shown under the title");
    // blocks on top, contents below
    const order = () => page.evaluate(() => [...document.querySelector("#main").children].map((e) => e.classList.contains("repo-contents") ? "contents" : e.classList.contains("doc-body") ? "blocks" : null).filter(Boolean).join(","));
    ok(await order() === "blocks,contents", `default order: ${await order()}`);

    // type blocks, reload, still there
    await page.locator("#main .doc-body .doc-tail").click();
    await page.waitForFunction(() => document.activeElement?.classList.contains("blk-ta"));
    await page.keyboard.type("# Welcome home");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Notes about this repository live here.");
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForSelector(".repo-contents .repo-card");
    const texts = await page.locator("#main .doc-body .blk-ta").evaluateAll((els) => els.map((e) => e.value));
    ok(texts.includes("Welcome home") && texts.includes("Notes about this repository live here."), `blocks not kept: ${JSON.stringify(texts)}`);
    const rec = await stored(repoId);
    ok(rec.blocks?.[0]?.type === "h1", `first block not a heading: ${rec.blocks?.[0]?.type}`);
    await page.mouse.move(0, 0);
    await shot(page, "repo-home");

    // Contents: List
    await menu("Contents:", "List");
    await page.waitForSelector(".repo-list .repo-line");
    ok(await page.locator(".repo-card").count() === 0, "cards still shown with List");
    ok(await page.locator(".repo-line").first().evaluate((e) => e.tagName === "A" && !!e.getAttribute("href")), "list rows are not links");
    await page.locator(".repo-line").first().focus();
    ok(await page.evaluate(() => document.activeElement?.classList.contains("repo-line")), "list row not focusable");
    ok((await stored(repoId)).home?.contents === "list", "home.contents not saved");
    // checked state in the submenu
    await page.getByLabel("Page options").click();
    await page.locator(".menu-item", { hasText: "Contents:" }).click();
    ok(await page.locator(".menu-item[role=menuitemcheckbox][aria-checked=true]", { hasText: "List" }).count() === 1, "List not checked");
    await page.keyboard.press("Escape");
    // Hidden
    await menu("Contents:", "Hidden");
    await page.waitForFunction(() => !document.querySelector(".repo-contents"));
    // Cards, Above
    await menu("Contents:", "Cards");
    await page.waitForSelector(".repo-card");
    await menu("Contents:", "Above the page text");
    await page.waitForFunction(() => document.querySelector("#main > .repo-contents + .doc-body"));
    ok(await order() === "contents,blocks", `above order: ${await order()}`);
    ok(JSON.stringify((await stored(repoId)).home) === JSON.stringify({ position: "above" }), `home: ${JSON.stringify((await stored(repoId)).home)}`);
    await menu("Contents:", "Below the page text");
    await page.waitForFunction(() => document.querySelector("#main > .doc-body + .repo-contents"));
    ok(!("home" in (await stored(repoId))), "home not removed at the defaults");

    // Rename: label + name
    await menu("Rename");
    await page.waitForSelector(".modal .repo-name-input");
    ok(await page.locator(".modal .repo-label-input").inputValue() === "My repository", "label field not filled");
    ok(await page.locator(".modal .repo-name-input").inputValue() === name0, "name field not filled");
    await page.fill(".modal .repo-label-input", "Home base");
    await page.fill(".modal .repo-name-input", "home base");
    ok(/not a valid name/i.test(await page.locator(".repo-name-note").textContent()), "invalid name not reported");
    ok(await page.locator(".repo-rename-ok").isDisabled(), "Rename enabled for an invalid name");
    await page.fill(".modal .repo-name-input", "OTHER");
    ok(/already named/.test(await page.locator(".repo-name-note").textContent()), "duplicate name not reported");
    ok(await page.locator(".repo-rename-ok").isDisabled(), "Rename enabled for a duplicate name");
    await page.keyboard.press("Enter");
    ok(await page.locator(".modal").count() === 1, "Enter closed the dialog with a duplicate name");
    await page.fill(".modal .repo-name-input", "home_base");
    ok(!(await page.locator(".repo-rename-ok").isDisabled()), "Rename disabled for a valid name");
    await shot(page, "repo-rename");
    await page.locator(".repo-rename-ok").click();
    await page.waitForSelector(".modal", { state: "detached" });
    await page.waitForFunction(() => document.querySelector(".repo-name")?.textContent === "home_base");
    ok(await page.locator(".page-title").inputValue() === "Home base", "label not shown as the title");
    const after = await stored(repoId);
    ok(after.title === "Home base" && after.name === "home_base", `stored: ${after.title} / ${after.name}`);
    // the title field edits the label only
    await page.fill(".page-title", "Home base 2");
    await page.waitForTimeout(700);
    const after2 = await stored(repoId);
    ok(after2.title === "Home base 2" && after2.name === "home_base", `title edit: ${after2.title} / ${after2.name}`);
    // the sidebar workspace menu Rename opens the same dialog
    await page.locator(".act-more").click();
    await page.locator(".menu-item", { hasText: "Repository:" }).click();
    await page.locator(".menu-item", { hasText: "Rename" }).click();
    await page.waitForSelector(".modal .repo-name-input");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".modal", { state: "detached" });

    // phone width: no horizontal scroll
    const phone = await (await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
    phone.on("pageerror", (e) => fails.push(`phone pageerror: ${e.message}`));
    await phone.goto(`${base}#page-${repoId}`);
    await phone.waitForSelector(".repo-contents .repo-card");
    const over = await phone.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, document.querySelector("#main").scrollWidth, document.querySelector("#main").clientWidth]);
    ok(over[0] <= over[1] && over[2] <= over[3], `horizontal scroll at 360px: ${over}`);
    if (process.env.SHOT_DIR) await phone.screenshot({ path: `${process.env.SHOT_DIR}/repo-home-360.png` });
  } catch (e) {
    fails.push(`error: ${e.message}`);
  }
  await browser.close();
  server.kill();
  if (fails.length) { console.log("FAIL\n" + fails.join("\n")); process.exit(1); }
  console.log("repo-home e2e OK");
})();
