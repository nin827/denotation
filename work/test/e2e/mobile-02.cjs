// 0.2 mobile check: at 360px wide the column editor (structured set-up), the structured cell editor, the export dialog,
// the Reference dialog and the sidebar have no horizontal scroll and nothing sticks out of its box.
// usage: PORT=8090 node work/test/e2e/mobile-02.cjs   (Playwright + Chromium, dev-only)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
if (PORT === 8080) throw new Error("port 8080 is the owner's data");
const server = require("./serve.cjs")(root, PORT);
const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); };

/** Horizontal overflow of `sel`: its own scroll width, and any visible descendant sticking out past its right edge. */
async function overflow(page, sel, label) {
  await page.waitForTimeout(450); // let the open animation finish
  const r = await page.evaluate((s) => {
    const box = document.querySelector(s);
    if (!box) return { missing: true };
    const b = box.getBoundingClientRect();
    const bad = [];
    for (const el of box.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
      // skip things inside their own scroll boxes
      let p = el.parentElement, scrolled = false;
      while (p && p !== box) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") { scrolled = true; break; } p = p.parentElement; }
      if (scrolled) continue;
      if (r.right > b.right + 1 || r.left < b.left - 1) bad.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} ${Math.round(r.left)}..${Math.round(r.right)} (box ${Math.round(b.left)}..${Math.round(b.right)})`);
    }
    return { doc: document.documentElement.scrollWidth - innerWidth, box: box.scrollWidth - box.clientWidth, bad: bad.slice(0, 5) };
  }, sel);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${label.replace(/\W+/g, "_")}.png` });
  check(!r.missing, `${label}: ${sel} not found`);
  if (r.missing) return;
  check(r.doc <= 0, `${label}: page scrolls sideways by ${r.doc}px`);
  check(r.box <= 1, `${label}: box scrolls sideways by ${r.box}px`);
  check(!r.bad.length, `${label}: sticks out: ${r.bad.join("; ")}`);
}

(async () => {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => !/reading 'waiting'/.test(e.message) && fails.push(`pageerror: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
  await page.waitForSelector(".side-item", { state: "attached" });

  // sidebar (overlay on phones): open it and look at it with a very long title
  const sideOpen = page.locator("#side-open");
  if (await sideOpen.isVisible()) await sideOpen.click();
  await page.waitForSelector("#sidebar", { state: "visible" });
  await overflow(page, "#sidebar", "sidebar");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table");
  if (await page.locator("#sidebar").isVisible() && await sideOpen.count()) await page.locator("#side-scrim").click({ force: true }).catch(() => {});

  // column editor with a structured set-up (two lines, a shared field, a choice item)
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-name").fill("inventory");
  await page.locator(".modal select.col-type").first().selectOption("structured");
  await page.waitForSelector(".st-line");
  await page.locator(".modal").getByRole("button", { name: "Add a Field" }).click();
  await page.locator(".st-fieldbox input[type=text]").first().fill("A field with a rather long name");
  await page.locator(".modal").getByRole("button", { name: "Add a Line" }).click();
  const l2 = page.locator(".st-line:not(.st-fieldbox)").nth(1);
  await page.locator(".st-line:not(.st-fieldbox)").first().locator("input[type=text]").first().fill("Thing");
  await page.locator(".st-line:not(.st-fieldbox)").first().locator("label:has-text('Required') input").check();
  await l2.locator("input[type=text]").first().fill("Pick");
  await l2.locator("select").nth(1).selectOption("choice");
  await l2.locator("textarea").fill("Alpha\nBravo a long option name that goes on and on");
  await overflow(page, ".modal", "column editor");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-col.png` });
  await page.locator(".modal input.col-name").fill("inventory");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached", timeout: 4000 }).catch(async () => { fails.push(`column editor did not close: ${await page.locator(".modal-error").innerText().catch(() => "?")}`); });

  // structured cell editor
  const idx = await page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head")].findIndex((th) => th.textContent.startsWith("inventory")));
  if (idx < 0) { console.log("heads:", await page.evaluate(() => [...document.querySelectorAll(".db-table th")].map((t) => t.textContent.trim()))); }
  await page.locator(".db-table tbody tr").first().locator("td").nth(idx).locator(".st-cell").click();
  await page.waitForSelector(".sl-line");
  await page.locator(".st-tools button", { hasText: "Pick" }).click();
  const first = page.locator(".sl-line").first();
  await first.locator(".sf-in").first().fill("A very long text typed into the first blank of the first line to force wrapping");
  await overflow(page, ".modal", "structured cell editor");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal", { state: "detached" }).catch(() => {});

  // export dialog
  await page.locator(".side-item", { hasText: "Welcome" }).first().click().catch(async () => {
    if (await sideOpen.isVisible()) { await sideOpen.click(); await page.locator(".side-item", { hasText: "Welcome" }).first().click(); }
  });
  await page.waitForSelector(".page-title");
  await page.locator("button[aria-label='Page options']").click();
  await page.locator(".menu-item", { hasText: /^Export/ }).click();
  await page.waitForSelector(".export-dialog");
  await overflow(page, ".modal", "export dialog");
  await page.keyboard.press("Escape");

  // Reference dialog (Constants / Statuses / Terms): a repository page's menu
  if (await page.locator(".act-more").count()) {
    await page.evaluate(() => document.querySelector(".act-more").click());
    const item = page.locator(".menu-item", { hasText: /^Repository/ });
    if (await item.count()) {
      await item.click();
      await page.locator(".menu-item", { hasText: "Other:" }).click();
      for (const tab of ["Constants", "Statuses", "Terms"]) {
        await page.locator(".menu-item", { hasText: tab }).first().click();
        await page.waitForSelector(".modal");
        await overflow(page, ".modal", `Reference ${tab}`);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".modal", { state: "detached" }).catch(() => {});
        if (tab !== "Terms") { await page.evaluate(() => document.querySelector(".act-more").click()); await page.locator(".menu-item", { hasText: /^Repository/ }).click(); await page.locator(".menu-item", { hasText: "Other:" }).click(); }
      }
    } else fails.push("no Repository menu entry on the demo page");
  } else fails.push("no page menu (.act-more)");

  await browser.close();
  server.kill();
  if (fails.length) { console.log("FAIL\n- " + fails.join("\n- ")); process.exit(1); }
  console.log("mobile-02 ok");
})().catch((e) => { console.error(e); server.kill(); process.exit(1); });
