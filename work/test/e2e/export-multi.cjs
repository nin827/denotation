// Export window with several items: workspace menu entry, a view per database, ZIP download with the right CSVs, preset
// round trip (headless Chromium has no folder picker, so the ZIP path runs). Playwright, dev-only.
// usage: PORT=8095 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/export-multi.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const SHOTS = process.env.SHOTS || "/tmp/claude-0/s";
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
const url = `http://127.0.0.1:${PORT}/source/app/index.html`;

/** Minimal ZIP reader (stored or deflate) for the test. */
function unzip(buf, raw = false) {
  const out = {};
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let p = buf.readUInt32LE(eocd + 16);
  const n = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString("utf8");
    const dstart = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    const body = buf.slice(dstart, dstart + csize);
    const bytes = method === 8 ? zlib.inflateRawSync(body) : body;
    out[name] = raw ? bytes : bytes.toString("utf8");
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await ctx.newPage();
  const fails = [];
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  const check = (ok, label) => ok || fails.push(label);
  // the item's file name: Rename button opens a small prompt (field + Confirm / Cancel)
  const nameItem = async (pg, title, value) => {
    await pg.locator(`button[aria-label^='Rename ${title}']`).click();
    await pg.fill(`input[aria-label^='File name for ${title}']`, value);
    await pg.locator(".aed .modal-actions button, .modal-overlay .modal-actions button", { hasText: /^Confirm$/ }).last().click();
  };
  await page.goto(url);
  await page.waitForSelector(".side-item");
  // a second view of the demo database that hides three properties
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-toolbar");
  await page.locator("button[aria-label='Add a view']").click();
  await page.locator(".menu-item", { hasText: /^Table/ }).first().click();
  await page.locator("button[aria-label='Properties']").click();
  for (const n of ["Tags", "Scores (3)", "Contact"]) await page.locator(".opt-check", { hasText: n }).locator("input").uncheck();
  await page.locator(".modal-actions .primary").click();
  // the window from the workspace menu starts empty
  await page.locator("button[aria-label='Workspace menu']").click();
  await page.locator(".menu-item", { hasText: /^Manage/ }).click();
  check(await page.locator(".menu-item", { hasText: /^Export…/ }).count() === 1, "Manage > Export… missing");
  check(await page.locator(".menu-item", { hasText: /Export sets/ }).count() === 0, "separate Export sets entry exists");
  await page.locator(".menu-item", { hasText: /^Export…/ }).click();
  await page.waitForSelector(".export-dialog");
  check(await page.locator(".ex-item").count() === 0, "window should start empty from the menu");
  check(!(await page.locator(".ex-formats button", { hasText: "PDF" }).isDisabled()), "PDF should be available for any items");
  const add = async (title) => {
    await page.locator(".ex-items-head button", { hasText: "Add" }).click();
    await page.fill("input[aria-label='Search pages and databases']", title);
    await page.locator(".ex-pick", { hasText: title }).first().click();
  };
  await add("Column type demo");
  await page.selectOption("select[aria-label='View for Column type demo']", { label: "Table 2" });
  await add("Column type demo"); // the same database again, all rows and columns
  check(await page.locator(".ex-item").count() === 2, "the same database could not be added twice");
  await page.locator(".ex-formats button", { hasText: "CSV" }).click();
  await page.fill("input[aria-label='File name']", "{title} {view}");
  await page.locator(".ex-output button", { hasText: "ZIP" }).click();
  await page.screenshot({ path: `${SHOTS}/export-sets-editor.png` });
  // a preset keeps the item list and views
  await page.fill("input[aria-label='New preset name']", "Demo set");
  await page.locator(".ex-save button").click();
  await page.waitForFunction(() => [...document.querySelectorAll("select[aria-label='Export preset'] option")].some((o) => /Demo set \(2 items\)/.test(o.textContent)), null, { timeout: 3000 }).catch(() => fails.push("preset with items not listed"));
  // run it: one ZIP with two CSVs
  let [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".modal-actions .primary").click()]);
  let files = unzip(fs.readFileSync(await dl.path()));
  let names = Object.keys(files);
  check(names.length === 2 && names.every((n) => /^Column type demo .*\.csv$/.test(n)), `zip files: ${names}`);
  const view = names.find((n) => /Table 2/.test(n));
  const all = names.find((n) => /All/.test(n));
  check(!!view && !!all, `view and all names: ${names}`);
  const clean = (t) => t.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  check(view && clean(files[view])[0] === "Name,Extra", `view headers: ${view && clean(files[view])[0]}`);
  check(all && clean(files[all])[0] === "Name,Tags,Scores (3),Contact,Extra", `all headers: ${all && clean(files[all])[0]}`);
  check(view && /^Ada Lovelace,/.test(clean(files[view])[1] ?? ""), "view row");
  // the preset restores in a new session of the window
  await page.locator("button[aria-label='Workspace menu']").click();
  await page.locator(".menu-item", { hasText: /^Manage/ }).click();
  await page.locator(".menu-item", { hasText: /^Export\u2026/ }).click();
  await page.waitForSelector(".export-dialog");
  await page.selectOption("select[aria-label='Export preset']", { label: "Demo set (2 items)" });
  await page.waitForFunction(() => document.querySelectorAll(".ex-item").length === 2).catch(() => {});
  check(await page.locator(".ex-item").count() === 2, "preset did not restore its items");
  await page.setViewportSize({ width: 360, height: 740 });
  const box = await page.locator(".export-dialog").boundingBox();
  check(box.x >= 0 && box.x + box.width <= 361, "dialog wider than 360px");
  await page.keyboard.press("Escape");
  await page.close();
  const p2 = await ctx.newPage();
  p2.on("pageerror", (e) => errs.push(e.message));
  await p2.goto(url);
  await p2.waitForSelector(".side-item");
  // the export from the page menu: starts with this database
  await p2.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await p2.waitForSelector(".db-toolbar");
  await p2.locator("button[aria-label='Page options']").click();
  await p2.locator(".menu-item", { hasText: /^Export/ }).click();
  await p2.waitForSelector(".export-dialog");
  check(await p2.locator(".ex-item").count() === 1, "page export should start with its own item");
  await p2.locator(".ex-formats button", { hasText: "CSV" }).click();
  // several items: the other database page (Welcome has no table database); use the Welcome doc to test skipping
  await p2.locator(".ex-items-head button", { hasText: "Add" }).click();
  await p2.fill("input[aria-label='Search pages and databases']", "Welcome");
  await p2.locator(".ex-pick", { hasText: "Welcome" }).first().click();
  await p2.fill("input[aria-label='File name']", "{title}");
  // a database plus a page: Custom replaces the three format buttons
  check(await p2.locator(".ex-custom").count() === 1, "Custom section missing for mixed items");
  check(await p2.locator(".export-dialog .ex-formats button", { hasText: "MD" }).count() === 0, "format buttons should be hidden in Custom mode");
  check(await p2.locator("input[name='ex-custom-pages']").count() === 3, "Pages as: PDF / MD / PNG radios");
  check(await p2.locator(".ex-custom input[name='ex-custom-dbs']").count() === 4 && await p2.locator(".ex-custom input[type=checkbox]").count() === 0, "Databases as: four radios, no checkboxes");
  check(await p2.locator("input[name='ex-custom-dbs']:checked").count() === 1 && await p2.locator("input[aria-label='Databases as CSV']").isChecked(), "Databases as: CSV selected by default");
  check(await p2.locator(".ex-group").count() === 2 && await p2.locator(".ex-csv").count() === 1 && await p2.locator(".ex-md").count() === 1, "only CSV and MD groups for csv + md output");
  check(await p2.locator(".ex-pdf, .ex-png").count() === 0, "no paper or image group without PDF/PNG");
  await p2.locator("input[aria-label='Databases as MD']").check();
  check(!(await p2.locator("input[aria-label='Databases as CSV']").isChecked()) && await p2.locator("input[name='ex-custom-dbs']:checked").count() === 1, "selecting MD replaces CSV (single choice)");
  await p2.locator("input[aria-label='Databases as CSV']").check();
  const preview = await p2.locator(".ex-file").textContent();
  check(/Column type demo\.csv/.test(preview) && /Welcome.*\.md/.test(preview), `files preview: ${preview}`);
  // fixed widths: the selects and the Rename button keep their size when the option or label changes
  const widths = () => p2.evaluate(() => [...document.querySelectorAll(".ex-item")].map((r) => ["select.ex-item-view", "select.ex-item-fmt", ".ex-item-rename"].map((q) => r.querySelector(q)?.getBoundingClientRect().width ?? null)));
  const lefts = () => p2.evaluate(() => [...document.querySelectorAll(".ex-item")].map((r) => [".ex-item-fmt", ".ex-item-rename", ".ex-item-x"].map((q) => Math.round(r.querySelector(q).getBoundingClientRect().left))));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const fixedCheck = async (tag) => {
    const w0 = await widths();
    const l0 = await lefts();
    const sel = p2.locator("select.ex-item-view").first();
    const opts = await sel.locator("option").allTextContents();
    await sel.selectOption({ index: opts.length - 1 });
    await p2.locator("select.ex-item-fmt").first().selectOption("md");
    check(same(w0, await widths()), `${tag}: widths unchanged after changing view/format (${JSON.stringify(w0)} vs ${JSON.stringify(await widths())})`);
    check(same(l0, await lefts()), `${tag}: columns stay aligned`);
    check(l0.every((r) => r[0] === l0[0][0] && r[1] === l0[0][1] && r[2] === l0[0][2]), `${tag}: columns line up across rows`);
    await sel.selectOption({ index: 0 });
    await p2.locator("select.ex-item-fmt").first().selectOption("");
  };
  await fixedCheck("desktop");
  const wBefore = await widths();
  await nameItem(p2, "Welcome", "Intro {date}");
  check(same(wBefore, await widths()), "desktop: Rename -> Renamed keeps the button width");
  await nameItem(p2, "Welcome", "Intro");
  await p2.setViewportSize({ width: 360, height: 740 });
  await fixedCheck("phone");
  const fs16 = await p2.evaluate(() => [...document.querySelectorAll(".ex-item select")].every((e) => parseFloat(getComputedStyle(e).fontSize) >= 16));
  check(fs16, "phone: selects use at least 16px font");
  check(await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "phone: no horizontal scroll");
  await p2.setViewportSize({ width: 1280, height: 800 });
  await nameItem(p2, "Welcome", "Intro {date}");
  await nameItem(p2, "Welcome", "Intro {date}");
  check(await p2.locator("button[aria-label^='Rename Welcome'][aria-pressed='true'].primary").count() === 1 && /Renamed/.test(await p2.locator("button[aria-label^='Rename Welcome']").textContent()), "Rename button turns accent + aria-pressed + Renamed label");
  check(/Intro/.test(await p2.locator("button[aria-label^='Rename Welcome']").getAttribute("title")), "tooltip shows the custom name");
  check(await p2.locator("button[aria-label^='Rename Column type demo'][aria-pressed='false']:not(.primary)").count() === 1, "unrenamed item keeps the normal style");
  check(await p2.locator("input[aria-label^='File name for']").count() === 0 && await p2.locator(".ex-item-file-face").count() === 0, "no inline file-name field in the rows");
  const rowH = await p2.locator(".ex-item").first().evaluate((e) => e.getBoundingClientRect().height);
  check(rowH <= 36, `row stays compact: ${rowH}`);
  await p2.locator("button[aria-label^='Rename Welcome']").click();
  check(await p2.locator("input[aria-label^='File name for Welcome']").inputValue() === "Intro {date}", "prompt is prefilled with the custom name");
  const ph = await p2.locator("input[aria-label^='File name for Welcome']").getAttribute("placeholder");
  check(/^Welcome.*_\{date\}$/.test(ph), `placeholder shows an example without the extension: ${ph}`);
  check(await p2.locator(".aed .hint, .modal .ex-rename .hint").count() === 0, "no hint line in the rename prompt");
  check(await p2.locator("input[aria-label^='File name for Welcome']").evaluate((e) => getComputedStyle(e, "::placeholder").color !== getComputedStyle(e).color), "placeholder is grey");
  await p2.fill("input[aria-label^='File name for Welcome']", "");
  await p2.keyboard.press("Enter");
  check(/Welcome[^/]*\.md/.test(await p2.locator(".ex-file").textContent()) && await p2.locator("button[aria-label^='Rename Welcome'][aria-pressed='false']").count() === 1, "empty Confirm (Enter) reverts to the pattern");
  await nameItem(p2, "Welcome", "Intro {date}.MD");
  await p2.locator("button[aria-label^='Rename Welcome']").click();
  check(await p2.locator("input[aria-label^='File name for Welcome']").inputValue() === "Intro {date}", "a typed name ending in the extension is not doubled");
  await p2.keyboard.type("zzz");
  await p2.waitForTimeout(400);
  await p2.screenshot({ path: `${SHOTS}/export-rename.png` });
  await p2.keyboard.press("Escape");
  check(await p2.locator(".aed").count() === 0, "Esc closes only the prompt");
  // phone: the prompt is a bottom sheet, Esc closes only it
  await p2.setViewportSize({ width: 360, height: 740 });
  await p2.locator("button[aria-label^='Rename Welcome']").click();
  check(await p2.locator(".modal input[aria-label^='File name for Welcome']").count() === 1, "phone: prompt is a bottom sheet");
  await p2.waitForTimeout(400);
  await p2.screenshot({ path: `${SHOTS}/export-rename-phone.png` });
  await p2.keyboard.press("Escape");
  check(await p2.locator(".modal input[aria-label^='File name for Welcome']").count() === 0 && await p2.locator(".export-dialog").count() === 1, "phone: Esc closes only the prompt");
  await p2.setViewportSize({ width: 1280, height: 800 });
  check(/Intro \d{4}-\d{2}-\d{2}\.md/.test(await p2.locator(".ex-file").textContent()) && await p2.locator(".export-dialog").count() === 1, "Esc cancels the edit and keeps the window");
  check(/Intro \d{4}-\d{2}-\d{2}\.md/.test(await p2.locator(".ex-file").textContent()), "per-item name in preview");
  await p2.screenshot({ path: `${SHOTS}/export-custom.png` });
  check(await p2.locator(".ex-output").count() === 1, "output controls missing");
  await p2.locator(".ex-output button", { hasText: "ZIP" }).click();
  await p2.screenshot({ path: `${SHOTS}/export-sets-dialog.png` });
  [dl] = await Promise.all([p2.waitForEvent("download"), p2.locator(".modal-actions .primary").click()]);
  check(/\.zip$/.test(dl.suggestedFilename()), `zip name ${dl.suggestedFilename()}`);
  files = unzip(fs.readFileSync(await dl.path()));
  names = Object.keys(files);
  check(names.some((n) => /^Column type demo/.test(n) && n.endsWith(".csv")), `zip files: ${names}`);
  check(names.includes("Column type demo.csv") && !names.includes("Column type demo.md"), `custom db files: ${names}`);
  check(names.some((n) => /^Intro \d{4}-\d{2}-\d{2}\.md$/.test(n)), `per-item name: ${names}`);
  check(names.length === 2, `2 files expected: ${names}`);
  const demo = files["Column type demo.csv"] ?? "";
  check(/Name/.test(demo) && /Tags/.test(demo) && /Ada Lovelace/.test(demo), "csv content (all columns)");
  const openMixed = async () => {
    await p2.keyboard.press("Escape");
    await p2.locator("button[aria-label='Page options']").click();
    await p2.locator(".menu-item", { hasText: /^Export/ }).click();
    await p2.waitForSelector(".export-dialog");
    await p2.locator(".ex-items-head button", { hasText: "Add" }).click();
    await p2.fill("input[aria-label='Search pages and databases']", "Welcome");
    await p2.locator(".ex-pick", { hasText: "Welcome" }).first().click();
    await p2.locator(".ex-output button", { hasText: "ZIP" }).click();
  };
  await openMixed();
  // per-item format overrides Custom: the database as MD only
  await p2.selectOption("select[aria-label='Format for Column type demo']", "md");
  await nameItem(p2, "Column type demo", "Demo data");
  await p2.screenshot({ path: `${SHOTS}/export-peritem.png` });
  [dl] = await Promise.all([p2.waitForEvent("download"), p2.locator(".modal-actions .primary").click()]);
  names = Object.keys(unzip(fs.readFileSync(await dl.path())));
  check(names.includes("Demo data.md") && !names.some((n) => /\.csv$/.test(n)) && names.length === 2, `per-item format: ${names}`);
  // PDF: a .pdf entry when the writer exists, else a clear error (the window stays open)
  await openMixed();
  await p2.selectOption("select[aria-label='Format for Column type demo']", "pdf");
  check(await p2.locator(".ex-pdf").count() === 1, "PDF options should show when an item makes a PDF");
  const outcome = await Promise.race([
    p2.waitForEvent("download", { timeout: 15000 }).then((d) => ({ dl: d })),
    p2.waitForSelector(".toast.error", { timeout: 15000 }).then(() => ({ err: true })),
    p2.locator(".modal-actions .primary").click().then(() => new Promise(() => {}))
  ]).catch(() => ({}));
  if (outcome.dl) check(Object.keys(unzip(fs.readFileSync(await outcome.dl.path()))).some((n) => /\.pdf$/.test(n)), "zip lacks a .pdf entry");
  else if (!outcome.err) check(false, `PDF: ${await p2.locator(".modal-error").textContent().catch(() => "?")}`);
  else check(outcome.err && /PDF/.test(await p2.locator(".toast.error").first().textContent()), "PDF neither produced a file nor showed the error");
  errs.splice(0, errs.length, ...errs.filter((e) => !/pdf\/export|404|Failed to load/.test(e)));
  // PNG: image options, Compression disabled until Save as JPG is ticked; renders or shows the clear error
  await openMixed();
  await p2.locator("input[name='ex-custom-pages'][value='png']").check();
  check(await p2.locator(".ex-png").count() === 1 && await p2.locator(".ex-pdf").count() === 1, "PNG shows the Image and Paper groups");
  check(await p2.locator("select[aria-label='Image size']").inputValue() === "2", "image size default 2x");
  check(await p2.locator("select[aria-label='Compression']").isDisabled(), "Compression should be disabled until Save as JPG");
  await p2.locator("input[aria-label='Save as JPG']").check();
  check(!(await p2.locator("select[aria-label='Compression']").isDisabled()), "Compression should enable with Save as JPG");
  check(/Welcome.*\.jpg/.test(await p2.locator(".ex-file").textContent()), "JPG names in the preview");
  await p2.locator("input[aria-label='Save as JPG']").uncheck();
  await p2.screenshot({ path: `${SHOTS}/export-png.png` });
  const pngOut = await Promise.race([
    p2.waitForEvent("download", { timeout: 15000 }).then((d) => ({ dl: d })),
    p2.waitForSelector(".toast.error", { timeout: 15000 }).then(() => ({ err: true })),
    p2.locator(".modal-actions .primary").click().then(() => new Promise(() => {}))
  ]).catch(() => ({}));
  if (pngOut.dl) check(Object.keys(unzip(fs.readFileSync(await pngOut.dl.path()))).some((n) => /\.png$/.test(n)), "zip lacks a .png entry");
  else check(pngOut.err, `PNG: ${await p2.locator(".modal-error").textContent().catch(() => "?")}`);
  errs.splice(0, errs.length, ...errs.filter((e) => !/pdf\/export|404|Failed to load/.test(e)));
  // Individually: separate downloads, one per file; disabled for one file; a preset keeps it
  await p2.reload();
  await p2.waitForSelector(".side-item");
  await p2.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await p2.waitForSelector(".db-toolbar");
  const openExport = async () => {
    await p2.locator("button[aria-label='Page options']").click();
    await p2.locator(".menu-item", { hasText: /^Export/ }).click();
    await p2.waitForSelector(".export-dialog");
  };
  await openExport();
  await p2.locator(".ex-items-head button", { hasText: "Add" }).click();
  await p2.fill("input[aria-label='Search pages and databases']", "Welcome");
  await p2.locator(".ex-pick", { hasText: "Welcome" }).first().click();
  const ind = p2.locator(".ex-output button", { hasText: "Individually" });
  check(await ind.count() === 1 && !(await ind.isDisabled()) && /each file downloads separately/.test((await ind.getAttribute("title")) ?? ""), "Individually enabled with 2 files");
  await ind.click();
  check((await ind.getAttribute("aria-pressed")) === "true", "Individually pressed");
  await p2.fill("input[aria-label='New preset name']", "Separate");
  await p2.locator(".ex-save button").click();
  await p2.waitForFunction(() => [...document.querySelectorAll("select[aria-label='Export preset'] option")].some((o) => /Separate/.test(o.textContent)), null, { timeout: 3000 }).catch(() => fails.push("Separate preset not listed"));
  const got = [];
  p2.on("download", (d) => got.push(d.suggestedFilename()));
  await p2.locator(".modal-actions .primary").click();
  await p2.waitForTimeout(1500);
  check(got.length >= 2 && got.every((n) => !/\.zip$/.test(n)) && got.some((n) => /^Column type demo.*\.(md|csv)$/.test(n)) && got.some((n) => /^Welcome.*\.(md|png|pdf)$/.test(n)), `individual downloads: ${got}`);
  await p2.screenshot({ path: `${SHOTS}/export-individual-done.png` });
  // the preset restores the choice
  await p2.reload();
  await p2.waitForSelector(".side-item");
  await p2.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await p2.waitForSelector(".db-toolbar");
  await openExport();
  await p2.selectOption("select[aria-label='Export preset']", { label: "Separate (2 items)" });
  await p2.waitForFunction(() => document.querySelectorAll(".ex-item").length === 2).catch(() => {});
  check((await p2.locator(".ex-output button", { hasText: "Individually" }).getAttribute("aria-pressed")) === "true", "preset did not restore Individually");
  await p2.locator(".ex-output").screenshot({ path: `${SHOTS}/export-individual.png` });
  // one file: the button is disabled and an Individually choice falls back to normal output
  const one = await p2.evaluate(async () => {
    const { outputControls } = await import("/source/app/js/ui/exportMulti.js");
    const el = outputControls({ output: { kind: "individual" } }, () => {}, 1);
    const b = [...el.querySelectorAll("button")].find((x) => /Individually/.test(x.textContent));
    return { disabled: b.disabled, title: b.title, pressed: b.getAttribute("aria-pressed") };
  });
  check(one.disabled && one.title === "Needs more than one file" && one.pressed === "false", `single file: ${JSON.stringify(one)}`);
  // only pages: CSV is greyed out (button and per-item choice), not hidden
  await p2.reload();
  await p2.waitForSelector(".side-item");
  await p2.locator(".side-item", { hasText: "Welcome" }).first().click();
  await p2.waitForSelector(".page-title");
  await p2.locator("button[aria-label='Page options']").click();
  await p2.locator(".menu-item", { hasText: /^Export/ }).click();
  await p2.waitForSelector(".export-dialog");
  check(await p2.locator(".ex-custom").count() === 0 && await p2.locator(".ex-formats button").count() === 4, "pages only: PDF, MD, CSV, PNG buttons");
  check(await p2.locator(".ex-formats button", { hasText: "CSV" }).isDisabled(), "pages only: CSV should be disabled");
  check(/CSV needs a database/.test((await p2.locator(".export-dialog .ex-formats button", { hasText: "CSV" }).getAttribute("aria-description")) ?? ""), "pages only: CSV button explains itself");
  check(await p2.locator("select[aria-label^='Format for Welcome'] option[value=csv]").isDisabled(), "per-item CSV should be disabled on a page");
  check(await p2.locator(".ex-print").count() === 1, "Print button for the open page");
  // an uploaded picture: Markdown ZIP carries the ORIGINAL bytes as attachments/<original name>, linked from the page
  const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const PNG = Buffer.from(PNG_B64, "base64");
  await p2.reload();
  await p2.waitForSelector(".side-item");
  await p2.setInputFiles(".side-footer input[type=file]", { name: "gallery.md", mimeType: "text/markdown", buffer: Buffer.from(`# Gallery\n\n![Pixel](data:image/png;base64,${PNG_B64})\n`) });
  await p2.waitForSelector(".side-item:has-text('Gallery')", { timeout: 8000 });
  await p2.locator(".side-item", { hasText: "Gallery" }).first().click();
  await p2.waitForSelector(".img-box img.img");
  await p2.setInputFiles(".img-wrap input[type=file]", { name: "Holiday photo.png", mimeType: "image/png", buffer: PNG });
  await p2.waitForTimeout(800);
  await p2.locator("button[aria-label='Page options']").click();
  await p2.locator(".menu-item", { hasText: /^Export/ }).click();
  await p2.waitForSelector(".export-dialog");
  await p2.locator(".ex-formats button", { hasText: "MD" }).click();
  const [dlImg] = await Promise.all([p2.waitForEvent("download"), p2.locator(".modal-actions .primary").click()]);
  const zf = unzip(fs.readFileSync(await dlImg.path()), true);
  const mdName = Object.keys(zf).find((n) => /\.md$/.test(n));
  check(!!mdName, `image export: no .md in ${Object.keys(zf)}`);
  const att = zf["attachments/Holiday photo.png"];
  check(!!att && Buffer.compare(att, PNG) === 0, `image export: attachments/Holiday photo.png missing or not the original (${Object.keys(zf)})`);
  check(mdName && /!\[Pixel\]\(attachments\/Holiday%20photo\.png\)/.test(zf[mdName].toString("utf8")), `image export: link missing: ${mdName && zf[mdName].toString("utf8")}`);
  // Reset deletes the files database too
  check((await p2.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).includes("denotation-files"), "files database should exist after an upload");
  await Promise.all([p2.waitForNavigation().catch(() => {}), p2.evaluate(async () => (await import("/source/app/js/ui/security.js")).resetBrowser())]);
  await p2.waitForSelector(".side-item", { timeout: 10000 }).catch(() => {});
  const dbs = await p2.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  check(!dbs.includes("denotation-files") || !(await p2.evaluate(async () => (await (await import("/source/app/js/fileStore.js")).defaultFiles().list?.())?.length)), `reset left the files database: ${dbs}`);
  // single-item downloads still work
  if (errs.length) fails.push(...errs.map((e) => `console: ${e}`));
  console.log(fails.length ? `FAIL export-multi e2e\n  ${fails.join("\n  ")}` : "export-multi e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
