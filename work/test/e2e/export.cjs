// Export dialog: Markdown and CSV downloads, saved file name and options, presets, PDF print setup (Playwright, dev-only).
// usage: PORT=8090 node work/test/e2e/export.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
const url = `http://127.0.0.1:${PORT}/source/app/index.html`;

(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const fails = [];
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  const check = (ok, label) => ok || fails.push(label);
  await page.goto(url);
  await page.waitForSelector(".side-item");
  const openExport = async () => {
    await page.locator("button[aria-label='Page options']").click();
    await page.locator(".menu-item", { hasText: /^Export/ }).click();
    await page.waitForSelector(".export-dialog");
  };
  // a document page: Markdown
  await page.locator(".side-item", { hasText: "Welcome" }).first().click();
  await page.waitForSelector(".page-title");
  await openExport();
  check(await page.locator(".ex-formats button").count() >= 2, "formats missing");
  check(!/null/.test(await page.locator(".export-dialog").innerText()), "the word null is shown in the export dialog");
  const box = await page.locator(".modal").boundingBox();
  const inner = await page.locator(".export-dialog").boundingBox();
  check(inner.x >= box.x && inner.x + inner.width <= box.x + box.width + 1, "the export dialog is wider than its window");
  check(await page.locator(".ex-formats button", { hasText: "PDF" }).getAttribute("aria-pressed") === "true", "PDF is not the default format");
  await page.locator(".ex-formats button", { hasText: "Markdown" }).click();
  await page.fill("input[aria-label='File name']", "notes {date}");
  check(/^File: notes \d{4}-\d{2}-\d{2}\.md$/.test(await page.locator(".ex-file").textContent()), "file name preview");
  let [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".modal-actions .primary").click()]);
  check(/^notes \d{4}-\d{2}-\d{2}\.md$/.test(dl.suggestedFilename()), `download name ${dl.suggestedFilename()}`);
  const md = fs.readFileSync(await dl.path(), "utf8");
  check(md.startsWith("# Welcome") && !md.includes("[[") && !md.includes("{{"), "markdown is not regular markdown");
  // the name and format are remembered
  await openExport();
  check(await page.inputValue("input[aria-label='File name']") === "notes {date}", "file name not saved");
  check(await page.locator(".ex-formats button", { hasText: "Markdown" }).getAttribute("aria-pressed") === "true", "format not saved");
  // PDF options and a preset
  await page.locator(".ex-formats button", { hasText: "PDF" }).click();
  await page.selectOption(".ex-pdf select >> nth=0", "Letter");
  await page.selectOption(".ex-pdf select >> nth=1", "landscape");
  await page.locator(".ex-margins input").first().fill("7");
  await page.fill("input[aria-label='New preset name']", "Letter wide");
  await page.locator(".ex-save button").click();
  check((await page.locator("select[aria-label='Export preset'] option").allTextContents()).includes("Letter wide"), "preset not listed");
  await page.selectOption("select[aria-label='Export preset']", { label: "Letter wide" });
  check(await page.locator(".ex-pdf select >> nth=0").inputValue() === "Letter", "preset did not apply");
  // PDF: the print style carries size, margins and colour (window.print is stubbed)
  await page.evaluate(() => { window.__printed = null; window.print = () => { window.__printed = [...document.adoptedStyleSheets].map((s) => [...s.cssRules].map((r) => r.cssText).join(" ")).join(" "); }; });
  await page.locator(".modal-actions .primary").click();
  await page.waitForFunction(() => window.__printed !== null, null, { timeout: 3000 }).catch(() => fails.push("print was not called"));
  const css = await page.evaluate(() => window.__printed || "");
  check(/letter landscape/i.test(css) && /margin: 7mm 20mm 20mm/.test(css), `print css: ${css.slice(0, 120)}`);
  // reload: presets and options persist
  await page.reload();
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Welcome" }).first().click();
  await page.waitForSelector(".page-title");
  await openExport();
  check((await page.locator("select[aria-label='Export preset'] option").allTextContents()).includes("Letter wide"), "preset lost after reload");
  await page.keyboard.press("Escape");
  // a database: CSV
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table, .db-wrap");
  await openExport();
  await page.locator(".ex-formats button", { hasText: "CSV" }).click();
  await page.fill("input[aria-label='File name']", "{title}");
  [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".modal-actions .primary").click()]);
  check(dl.suggestedFilename() === "Column type demo.csv", `csv name ${dl.suggestedFilename()}`);
  const csv = fs.readFileSync(await dl.path(), "utf8");
  check(csv.charCodeAt(0) === 0xfeff && csv.split(/\r?\n/).length > 1, "csv content");
  if (errs.length) fails.push(...errs.map((e) => `console: ${e}`));
  console.log(fails.length ? `FAIL export e2e\n  ${fails.join("\n  ")}` : "export e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
