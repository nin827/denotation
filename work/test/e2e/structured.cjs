// Structured column: set up the lines in the column editor, edit a cell (rules enforced, Terms inserted), see the summary.
// usage: PORT=8090 node work/test/e2e/structured.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = require("./serve.cjs")(root, PORT);
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const fails = [];
  page.on("pageerror", (e) => { fails.push(`pageerror: ${e.message}`); console.log("PAGEERROR", e.stack.split("\n").slice(0,4).join(" / ")); });
  await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table");
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-name").fill("inventory");
  await page.locator(".modal input.col-label").fill("Inventory");
  await page.locator(".modal select.col-type").first().selectOption("structured");
  await page.waitForSelector(".st-line");
  await page.locator(".st-line input[placeholder='Thing']").fill("Thing");
  await page.locator(".st-line label:has-text('Required') input").check();
  await page.locator(".st-line").getByRole("button", { name: "Add a Line" }).count();
  await page.locator(".modal").getByRole("button", { name: "Add a Line" }).click();
  const second = page.locator(".st-line").nth(1);
  await second.locator("input[type=text]").first().fill("Size");
  await second.locator("select").nth(1).selectOption("int");
  await second.locator("select").first().selectOption(",");
  await page.locator(".modal").getByRole("button", { name: "Add a Line" }).click();
  const third = page.locator(".st-line").nth(2);
  await third.locator("input[type=text]").first().fill("Who");
  await third.locator("select").nth(1).selectOption("term");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached", timeout: 4000 }).catch(async () => { console.log("modal error:", await page.locator(".modal-error").innerText()); });
  await page.waitForSelector("th:has-text('Inventory')");
  const idx = await page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head")].findIndex((th) => th.textContent.includes("Inventory")));
  const cell = () => page.locator(".db-table tbody tr").first().locator("td").nth(idx).locator(".st-cell");
  // the form: the required line is already there, items are filled one by one, numbers have number boxes
  await cell().click();
  await page.waitForSelector(".sl-line");
  if (!(await page.locator(".sl-line", { hasText: "Thing" }).count())) fails.push("required line not pre-filled");
  const thing = page.locator(".sl-line", { hasText: "Thing" }).first();
  await thing.locator(".sf-in").first().fill("Apple.");
  await thing.getByRole("button", { name: /add an item/ }).click();
  await thing.locator(".sf-in").nth(1).fill("Bee.");
  await thing.getByRole("button", { name: /add an item/ }).click();
  await thing.locator(".sf-in").nth(2).fill("Cow.");
  // a line that may appear once cannot be added twice; Size is a whole-number list
  await page.locator(".st-tools button", { hasText: "Size" }).click();
  if (!(await page.locator(".st-tools button", { hasText: "Size" }).isDisabled())) fails.push("a once-only line can be added twice");
  if (!(await page.locator(".st-tools button", { hasText: "Thing" }).isDisabled())) fails.push("Thing can be added twice");
  const size = page.locator(".sl-line", { hasText: "Size" }).first();
  if ((await size.locator("input.sl-num").count()) !== 1) fails.push("Size items are not number blanks");
  await size.locator("input.sl-num").first().fill("3");
  await size.getByRole("button", { name: /add an item/ }).click();
  await size.locator("input.sl-num").nth(1).fill("2.5");
  await page.waitForTimeout(150);
  if (!(await page.locator(".sf-issues .je-flag").count())) fails.push("a non-whole number is not flagged");
  await page.locator(".modal-actions .primary").click();
  if (!(await page.locator(".modal-error").innerText()).toLowerCase().includes("whole number")) fails.push("save was not refused for a non-whole number");
  await size.locator("input.sl-num").nth(1).fill("10");
  await page.waitForTimeout(150);
  if (!(await page.locator(".st-status .je-ok").count())) fails.push("good value not accepted");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  if ((await cell().locator("strong.st-hl").count()) < 1) fails.push("header is not highlighted in the cell");
  let text = await cell().innerText();
  if (!text.includes("Thing: Apple. | Bee. | Cow.")) fails.push(`summary: ${text}`);
  // a Term line: pick (create) a Term and see its chip
  await cell().click();
  await page.waitForSelector(".sl-line");
  await page.locator(".st-tools button", { hasText: "Who" }).click();
  await page.locator(".sl-line", { hasText: "Who" }).getByRole("button", { name: /choose a Term/i }).first().click();
  await page.waitForSelector(".term-pick");
  await page.locator(".term-new summary").click();
  await page.fill("input[aria-label='New term text']", "Quartz");
  await page.locator(".term-new .primary").click();
  await page.waitForSelector(".sl-line .ichip-term");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  text = await cell().getAttribute("title");
  if (!text.includes("Who: Quartz")) fails.push(`term name not shown in the cell: ${text}`);
  // the text form of the same value, and back
  await cell().click();
  await page.waitForSelector(".sl-line");
  await page.locator(".sf-totext").click();
  await page.waitForSelector(".st-area");
  const asText = await page.inputValue(".st-area");
  if (!asText.includes("Thing**: Apple. | Bee. | Cow.") || !asText.includes("Quartz")) fails.push(`text form: ${asText}`);
  await page.getByRole("button", { name: "Edit as a Form" }).click();
  await page.waitForSelector(".sl-line");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table");
  // rows render after the table shell: wait for the cell instead of counting at once
  const kept = await page.locator(".st-cell", { hasText: "Thing: Apple." }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  if (!kept) fails.push("value lost after reload");
  // stored as data (lines by id, the Term by id), not as text
  const stored = await page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open("denotation-data");
    req.onerror = () => resolve("");
    req.onsuccess = () => {
      const all = req.result.transaction("records").objectStore("records").getAll();
      all.onsuccess = () => {
        for (const v of all.result.map(String)) {
          const i = v.indexOf('"line":"l1"');
          if (i >= 0) return resolve(v.slice(Math.max(0, i - 40), i + 160));
        }
        resolve("");
      };
      all.onerror = () => resolve("");
    };
  }));
  if (!stored.includes('"line":"l1"')) fails.push("value is not stored as lines by id");
  // block lines: shared fields, (Extend), labelled preview
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-name").fill("issues");
  await page.locator(".modal input.col-label").fill("Issues");
  await page.locator(".modal select.col-type").first().selectOption("structured");
  await page.waitForSelector(".st-line");
  const modal = page.locator(".modal");
  await modal.getByRole("button", { name: "Add a Field" }).click();
  await modal.getByRole("button", { name: "Add a Field" }).click();
  await page.locator(".st-fieldbox").nth(0).locator("input[type=text]").fill("X");
  await page.locator(".st-fieldbox").nth(0).locator("label", { hasText: "Required" }).locator("input").check();
  await page.locator(".st-fieldbox").nth(1).locator("input[type=text]").fill("Y");
  await page.locator(".st-fieldbox").nth(1).locator("select").selectOption("int");
  await page.locator(".st-fieldbox").nth(1).locator("input[type=number]").nth(0).fill("1");
  await page.locator(".st-fieldbox").nth(1).locator("input[type=number]").nth(1).fill("5");
  const line1 = page.locator(".st-line:not(.st-fieldbox)").first();
  await line1.locator("input[placeholder='Thing']").fill("Issue");
  await line1.locator(".st-uses label").filter({ hasText: /^\s*X\s*$/ }).locator("input").check();
  await line1.locator(".st-uses label").filter({ hasText: /^\s*Y\s*$/ }).locator("input").check();
  await line1.locator(".st-uses label:has-text('(Extend)') input").check();
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  const bidx = await page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head")].findIndex((th) => th.textContent.includes("Issues")));
  const bcell = () => page.locator(".db-table tbody tr").first().locator("td").nth(bidx).locator(".st-cell");
  await bcell().click();
  await page.waitForSelector(".st-tools");
  await page.locator(".st-tools button", { hasText: "Issue" }).click();
  await page.waitForSelector(".sl-line");
  const issue = page.locator(".sl-line", { hasText: "Issue" }).first();
  // the line's fields are labelled boxes: X (required), Y (number), then (Extend) items
  if (!(await issue.locator("input[placeholder='X']").count()) || !(await issue.locator("select.sf-in option", { hasText: "Y" }).count())) fails.push("field names are not shown in the blanks");
  await issue.locator(".sf-in").nth(0).fill("Login fails");
  // a whole number with a short range is a list to pick from: nothing outside it can be entered
  if ((await issue.locator("select.sf-in").count()) !== 1) fails.push("Y (1 to 5) is not a pick list");
  await issue.locator("select.sf-in").selectOption("3");
  await issue.getByRole("button", { name: /Extend/ }).click();
  await issue.locator("input[placeholder='(Extend)']").first().fill("note a");
  await issue.getByRole("button", { name: /Extend/ }).click();
  await issue.locator("input[placeholder='(Extend)']").nth(1).fill("note b");
  await page.waitForTimeout(150);
  if (!(await page.locator(".st-status .je-ok").count())) fails.push(`block value not accepted: ${await page.locator(".st-status").innerText()}`);
  await issue.locator("select.sf-in").selectOption("");
  await issue.locator(".sf-in").nth(0).fill("");
  await page.waitForTimeout(150);
  await issue.locator("select.sf-in").selectOption("4");
  await page.waitForTimeout(150);
  if (!(await page.locator(".sf-issues .je-flag, .st-status .je-flag").count())) fails.push(`required field X left empty is not flagged: ${await page.locator(".st-dialog").innerText()}`);
  await issue.locator(".sf-in").nth(0).fill("Login fails");
  await issue.locator("select.sf-in").selectOption("3");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  if (!(await bcell().getAttribute("title")).includes("Issue: Login fails | 3 | note a | note b")) fails.push("block value not shown in the cell");
  console.log(fails.length ? `FAIL structured e2e\n  ${fails.join("\n  ")}` : "structured e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.kill(); process.exit(1); });
