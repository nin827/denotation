// Term groups e2e: make groups with nested members, levels, cycle refusal, @ mentions in definitions, and the structured
// "Import Terms…" menu. usage: PORT=8094 node work/test/e2e/termgroups.cjs [shotPath]   (Playwright + Chromium, dev-only)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8094;
if (PORT === 8080) throw new Error("port 8080 is the owner's data");
const SHOT = process.argv[2] || "";
const server = require("./serve.cjs")(root, PORT);
const URL = `http://127.0.0.1:${PORT}/source/app/index.html`;
const errs = [];
const check = (ok, msg) => { if (!ok) errs.push(msg); };

async function openTerms(page) {
  await page.evaluate(() => document.querySelector(".act-more").click());
  await page.locator(".menu-item", { hasText: /^Repository/ }).click();
    await page.locator(".menu-item", { hasText: "Other:" }).click();
  await page.locator(".menu-item", { hasText: "Terms" }).first().click();
  await page.waitForSelector(".tm");
}
async function addTerm(page, text, def = "") {
  await page.locator(".rs-add-term").click();
  const box = page.locator(".tm-editor");
  await box.locator('input[aria-label="Term text"]').fill(text);
  await box.locator('input[aria-label="Term text"]').blur();
  if (def) await box.locator("textarea").fill(def);
  await page.locator(".tm-done").click();
}
async function editTerm(page, text) {
  await page.locator(`.tm-row[data-term="${text}"] button[aria-label="Edit ${text}"]`).click();
  await page.waitForSelector(".tm-editor");
}
async function addMember(page, group, member) {
  await editTerm(page, group);
  if (await page.locator(".tm-make-group").count()) await page.locator(".tm-make-group").click();
  await page.locator(".tm-pick-in").fill(member);
  await page.locator(`.tm-pick-item[data-pick="${member}"]`).click();
  await page.locator(".tm-done").click();
}

(async () => {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => !/reading 'waiting'/.test(e.message) && errs.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errs.push(`console: ${m.text()}`));
  await page.goto(URL);
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table");

  await openTerms(page);
  for (const n of ["All", "Group1", "Group2", "Group3", "Term1A", "Term1B", "Term2A"]) await addTerm(page, n);
  await addMember(page, "Group1", "Term1A");
  await addMember(page, "Group1", "Term1B");
  await addMember(page, "Group2", "Term2A");
  await addMember(page, "All", "Group1");
  await addMember(page, "All", "Group2");
  await addMember(page, "Group3", "Group2");
  await addMember(page, "Group3", "Term1A");

  // cycle refusal: All cannot join Group1
  await editTerm(page, "Group1");
  await page.locator(".tm-pick-in").fill("All");
  check(await page.locator('.tm-pick-item[data-pick="All"].is-blocked').count() === 1, "cycle candidate marked");
  await page.locator('.tm-pick-item[data-pick="All"]').click({ force: true });
  check((await page.locator(".tm-editor .rs-err").innerText()).includes("loop"), "cycle refusal message");
  // level
  await page.locator('.tm-editor select[aria-label="Level"]').selectOption("2");
  await page.locator(".tm-done").click();
  check((await page.locator('.tm-row[data-term="Group1"] .tm-badge').innerText()).includes("Group · L2"), "badge text: " + await page.locator('.tm-row[data-term="Group1"] .tm-badge').innerText());
  check(await page.locator('.tm-row[data-term="Term1A"]').count() === 1, "term row exists");

  // tree under All is nested
  const tree = page.locator('.tm-tree[data-tree-of="All"]');
  check(await tree.locator("li[data-tree='Group1'] li[data-tree='Term1A']").count() === 1, "nested tree shows Term1A under Group1 under All");
  // filters
  await page.locator(".tm-kind").selectOption("groups");
  // the starter repository already has one group (Core team) and one level-2 term (Epic)
  check(await page.locator(".tm-row").count() === 5, "groups filter shows 5, got " + await page.locator(".tm-row").count());
  await page.locator(".tm-kind").selectOption("L2");
  check(await page.locator(".tm-row").count() === 2, "level filter");
  await page.locator(".tm-kind").selectOption("all");

  // @ mention in a definition
  await editTerm(page, "Term2A");
  const def = page.locator(".tm-editor textarea");
  await def.click();
  await def.type("Used with @Term1");
  await page.waitForSelector(".tm-sugg:not([hidden])");
  await page.locator(".tm-sugg-item").first().click();
  await def.type(" ok");
  check((await def.inputValue()).startsWith("Used with {{term:"), "token inserted: " + await def.inputValue());
  check(await page.locator(".tm-def-prev .ichip-term").count() === 1, "preview chip");
  await page.locator(".tm-done").click();
  check(await page.locator('.tm-row[data-term="Term2A"] .tm-meta .ichip-term').count() === 1, "row shows chip in definition");
  check(!(await page.locator('.tm-row[data-term="Term2A"] .tm-meta').innerText()).includes("{{"), "no raw token shown");
  await page.waitForTimeout(500);
  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(300);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no horizontal scroll at 420px");
  if (SHOT) {
    fs.mkdirSync(path.dirname(SHOT), { recursive: true });
    await page.screenshot({ path: SHOT });
  }
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal", { state: "detached" });

  // structured import menu
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-name").fill("Pick");
  await page.locator(".modal label:has-text('Type') select").first().selectOption("structured");
  await page.waitForSelector(".st-line");
  await page.locator(".st-line").first().locator("select").nth(1).selectOption("choice");
  await page.locator(".st-import").click();
  await page.waitForSelector(".menu");
  const labels = () => page.locator(".menu .menu-item").allTextContents();
  let l = (await labels()).map((s) => s.trim());
  check(l.some((s) => s.startsWith("All (")), "group entry All: " + l.join("|"));
  check(l.some((s) => s.startsWith("Group3 (")), "group entry Group3");
  await page.locator(".menu .menu-item", { hasText: /^All \(/ }).click();
  l = (await labels()).map((s) => s.trim());
  check(l.some((s) => s === 'Add "All" as one choice'), "one choice: " + l.join("|"));
  check(l.some((s) => s === "Add its 2 members"), "direct members");
  check(l.some((s) => s === "Add all 3 terms inside"), "deep terms");
  check(l.some((s) => s.startsWith("Group1 (")), "sub-group submenu");
  await page.locator(".menu .menu-item", { hasText: "Add all 3 terms inside" }).click();
  const box = await page.locator(".st-line textarea").first().inputValue();
  check(box.split("\n").sort().join(",") === "Term1A,Term1B,Term2A", "choices added: " + box);

  await browser.close();
  server.kill();
  if (errs.length) { console.log("FAIL\n" + errs.join("\n")); process.exit(1); }
  console.log("termgroups e2e OK");
})().catch((e) => { console.log("ERROR", e); server.kill(); process.exit(1); });
