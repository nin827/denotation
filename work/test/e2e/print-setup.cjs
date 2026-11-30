// Print setup shared by a repository: Paper group loads/saves on the repository, Temporarily Unlink, presets, Print… and Print Mode.
// usage: PORT=8096 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/print-setup.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const SHOTS = process.env.SHOTS || "/tmp/claude-0/s";
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
const url = `http://127.0.0.1:${PORT}/source/app/index.html`;

(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const fails = [];
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  const check = (ok, label) => ok || fails.push(label);
  await page.goto(url);
  await page.waitForSelector(".side-item");
  const go = async (name) => {
    await page.locator(".side-item", { hasText: name }).first().click();
    await page.waitForSelector(".page-title, .db-table, .db-wrap");
  };
  const openExport = async () => {
    await page.locator("button[aria-label='Page options']").click();
    await page.locator(".menu-item", { hasText: /^Export/ }).click();
    await page.waitForSelector(".export-dialog");
    await page.locator(".ex-formats button", { hasText: "PDF" }).click();
  };
  const paper = () => page.locator(".ex-pdf select >> nth=0").inputValue();
  const unlinkBox = page.locator("input[aria-label='Temporarily Unlink Print Setup']");
  const cancel = () => page.locator(".modal-actions button", { hasText: "Cancel" }).click();

  // 1. a change saves on close and shows on another page of the repository
  await go("Welcome");
  await openExport();
  check(await unlinkBox.count() === 1 && !(await unlinkBox.isChecked()), "unlink checkbox missing or ticked by default");
  check(await paper() === "A4", "default paper is not A4");
  await page.selectOption(".ex-pdf select >> nth=0", "Letter");
  await page.selectOption(".ex-pdf select >> nth=1", "landscape");
  await page.locator(".ex-margins input").first().fill("7");
  await page.locator(".ex-margins input").first().fill("0.5in");
  await page.locator(".ex-margins input").first().blur();
  check(await page.locator(".ex-margins input").first().inputValue() === "12.7", "unit suffix converts into the selected unit");
  await page.selectOption("select[aria-label='Margin unit']", "in");
  check(await page.locator(".ex-margins input").first().inputValue() === "0.5", "switching to in converts the numbers");
  await page.selectOption("select[aria-label='Margin unit']", "mm");
  await page.locator(".ex-margins input").first().fill("7");
  await page.locator(".ex-margins input").first().blur();
  await page.locator(".ex-pdf input[type=color]").evaluate((el) => { el.value = "#fff8e1"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.screenshot({ path: `${SHOTS}/print-setup.png` });
  await cancel();
  await go("Column type demo");
  await openExport();
  check(await paper() === "Letter", `other page shows ${await paper()} instead of Letter`);
  check(await page.locator(".ex-pdf select >> nth=1").inputValue() === "landscape", "orientation not shared");
  check(await page.locator(".ex-margins input").first().inputValue() === "7", "margin not shared");
  check(await page.locator(".ex-pdf input[type=color]").inputValue() === "#fff8e1", "paper colour not shared");

  // 2. unlinked changes are not saved
  await unlinkBox.check();
  await page.selectOption(".ex-pdf select >> nth=0", "A3");
  check(await paper() === "A3", "unlinked change did not apply");
  await page.keyboard.press("Escape");
  await go("Welcome");
  await openExport();
  check(await paper() === "Letter", `unlinked change leaked: ${await paper()}`);
  check(!(await unlinkBox.isChecked()), "unlink should reset on every open");

  // 3. Print… uses the window's paper as @page
  await page.evaluate(() => { window.__printed = null; window.print = () => { window.__printed = [...document.adoptedStyleSheets].map((s) => [...s.cssRules].map((r) => r.cssText).join(" ")).join(" "); }; });
  await page.locator(".ex-print").click();
  await page.waitForFunction(() => window.__printed !== null, null, { timeout: 3000 }).catch(() => fails.push("print was not called"));
  const css = await page.evaluate(() => window.__printed || "");
  check(/size: letter landscape/i.test(css) && /margin: 7mm 20mm 20mm/.test(css) && /#fff8e1/.test(css), `print css: ${css.slice(0, 160)}`);

  // 4. presets: a linked preset leaves the setup alone; one saved unlinked ticks Unlink when applied
  await go("Column type demo");
  await openExport();
  await unlinkBox.check();
  await page.selectOption(".ex-pdf select >> nth=0", "A5");
  await page.fill("input[aria-label='New preset name']", "Small own");
  await page.locator(".ex-save button").click();
  await unlinkBox.uncheck(); // re-linked: A5 becomes the setup saved on exit
  await page.fill("input[aria-label='New preset name']", "Linked");
  await page.locator(".ex-save button").click();
  await page.selectOption(".ex-pdf select >> nth=0", "Letter");
  await page.selectOption("select[aria-label='Export preset']", { label: "Small own" });
  check(await unlinkBox.isChecked() && await paper() === "A5", "unlinked preset did not tick Unlink and apply its paper");
  await page.selectOption("select[aria-label='Export preset']", { label: "Linked" });
  check(await unlinkBox.isChecked() && await paper() === "A5", "linked preset changed the paper or the link");
  await unlinkBox.uncheck();
  await page.selectOption(".ex-pdf select >> nth=0", "Letter");
  await page.selectOption("select[aria-label='Export preset']", { label: "Linked" });
  check(!(await unlinkBox.isChecked()) && await paper() === "Letter", "a linked preset must keep the repository paper");
  await cancel();

  // 5. the setup is stored on the repository page and survives a reload
  await page.reload();
  await page.waitForSelector(".side-item");
  await go("Welcome");
  await openExport();
  check(await paper() === "Letter", "setup lost after reload");
  await cancel();

  // 6. Print Mode prints with the repository's page size and paper colour
  await page.locator(".act-more").click();
  await page.locator(".menu-item", { hasText: "Show:" }).hover();
  await page.locator(".menu-item", { hasText: "Print Mode" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.print === "1");
  const sheets = await page.evaluate(() => [...document.adoptedStyleSheets].map((s) => [...s.cssRules].map((r) => r.cssText).join(" ")).join(" "));
  check(/size: letter landscape/i.test(sheets) && /#fff8e1/.test(sheets), `print mode sheet: ${sheets.slice(0, 120)}`);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.documentElement.dataset.print);
  check(await page.evaluate(() => document.adoptedStyleSheets.length) === 0, "print mode sheet not removed");

  if (errs.length) fails.push(...errs.map((e) => `console: ${e}`));
  console.log(fails.length ? `FAIL print-setup e2e\n  ${fails.join("\n  ")}` : "print-setup e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
