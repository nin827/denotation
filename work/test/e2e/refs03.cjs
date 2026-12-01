// Group D e2e: `!@` page picker, pasted references, term domains, level sort, @Name in definitions, @#column / @#page, #self.
// usage: PORT=8091 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/refs03.cjs [shotPath.png]
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const { seedIdb, readRecord } = require("./seed-idb.cjs");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8091;
if (PORT === 8080) throw new Error("port 8080 is the owner's data");
const SHOT = process.argv[2] || "";
const server = require("./serve.cjs")(root, PORT);
const URL = `http://127.0.0.1:${PORT}/source/app/index.html`;
const errs = [];
const check = (ok, msg) => { if (!ok) errs.push(msg); };

const now = Date.now();
const blk = (id, text, extra = {}) => ({ id, type: "p", text, ...extra });
const repo = { id: "repo1", type: "repo", title: "Repo", parentId: null, createdAt: now, updatedAt: now, terms: [
  { id: "tA", text: "Block", domain: "stat", definition: "A statistical block." },
  { id: "tB", text: "Block", domain: "ui", definition: "A layout block on the page." },
  { id: "tC", text: "Block", definition: "Plain block." },
  { id: "tD", text: "Alpha", level: 2 },
  { id: "tE", text: "Beta", level: 1 },
  { id: "tF", text: "Cee" },
  { id: "tG", text: "Credit", level: 4 },
  { id: "tH", text: "Credit Limit", level: 4 }
] };
const db = { id: "db1", type: "database", title: "Items", parentId: "repo1", createdAt: now + 3, updatedAt: now, blocks: [], views: [], columns: [
  { id: "c1", name: "price", label: "Unit price", type: "number", description: "Price in euro" },
  { id: "c2", name: "title", type: "text", primary: true }
] };
const pageA = { id: "pgA", type: "doc", title: "Alpha page", parentId: "repo1", createdAt: now + 1, updatedAt: now, props: [{ id: "pr1", name: "status", label: "Status", type: "text", value: "Draft" }, { id: "pr2", name: "status_note", label: "Status note", type: "text", value: "Waiting" }], blocks: [
  blk("a1", "Domain: @#term.stat:Block.description | @#term.ui:Block.name | @#term.Block.description", {}),
  blk("a2", "Column: @#column.Items.price.description / @#column.Items.price.name / @#column.Items.price.label / @#column.Items.nothing.name", {}),
  blk("a3", "Page: @#page.#self.Status / @#page.#self.Missing", {}),
  blk("a4", "Self: @@#self.top and old @@.top", { }),
  blk("top", "Anchor", { alias: "top" })
] };
const pageB = { id: "pgB", type: "doc", title: "Beta page", parentId: "repo1", createdAt: now + 2, updatedAt: now, blocks: [blk("b1", "Beta note", { alias: "note" })] };

(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errs.push(`console: ${m.text()}`));
  try {
    await page.goto(URL);
    await page.waitForSelector(".side-item", { state: "attached" });
    await page.waitForSelector(".page-title");
    await page.evaluate(async (data) => {
      const { parseWikiSyntax, makeTitleResolver } = await import("./js/links.js");
      const { findTermByRef, termsOf } = await import("./js/terms.js");
      const pages = [data.repo, data.db, data.pageA, data.pageB];
      const resolve = makeTitleResolver(pages);
      const termByName = (n) => findTermByRef(data.repo.terms, n);
      for (const p of [data.pageA, data.pageB]) for (const b of p.blocks) b.text = parseWikiSyntax(b.text, resolve, { self: p, pages, termByName }).text;
      return pages;
    }, { repo, db, pageA, pageB }).then((pages) => seedIdb(page, { pages }));
    await page.reload();
    await page.waitForSelector(".side-item", { state: "attached" });
    await page.evaluate(() => { location.hash = "#page-pgA"; });
    await page.waitForFunction(() => document.querySelector(".page-title")?.value === "Alpha page");
    await page.waitForSelector(".rendered .tref");

    // ---- stored forms and rendering (items 5, 6, 7)
    const stored = (await readRecord(page, "pages", "pgA")).blocks.map((b) => b.text);
    check(stored[0].includes("{{tref:tA|description}}") && stored[0].includes("{{tref:tB|name}}") && stored[0].includes("{{tref:tC|description}}"), `a1 stored as ${stored[0]}`);
    check(stored[1].includes("{{cref:db1|c1|description}}") && stored[1].includes("{{cref:db1|c1|name}}") && stored[1].includes("{{cref:db1|c1|label}}") && stored[1].includes("@#column.Items.nothing.name"), `a2 stored as ${stored[1]}`);
    check(stored[2].includes("{{pref:pgA|pr1}}") && stored[2].includes("@#page.#self.Missing"), `a3 stored as ${stored[2]}`);
    check(stored[3].split("{{bref:pgA|top}}").length === 3, `a4 stored as ${stored[3]}`);
    const rendered = page.locator(".rendered");
    const txt = (sel, n = 0) => rendered.locator(sel).nth(n).textContent();
    check((await txt(".tref-description", 0)) === "A statistical block.", "domain description stat");
    check((await txt(".tref-name", 0)) === "Block", "domain name ui");
    check((await txt(".tref-description", 1)) === "Plain block.", "no-domain description");
    check((await txt(".tref-col-description")) === "Price in euro", "column description");
    check((await txt(".tref-col-name")) === "price", "column name");
    check((await txt(".tref-col-label")) === "Unit price", "column label");
    check((await txt(".tref-prop")) === "Draft", "page property");
    check(await rendered.locator("text=@#column.Items.nothing.name").count() === 1, "unknown column stays text");

    // chips follow a property edit without leaving the page
    await page.locator('input[aria-label="status" i]').first().fill("Done");
    await page.locator('input[aria-label="status" i]').first().blur();
    await page.waitForFunction(() => document.querySelector(".rendered .tref-prop")?.textContent === "Done", null, { timeout: 5000 }).catch(() => {});
    check((await txt(".tref-prop")) === "Done", "property chip repaints after the property changes");
    // ---- typing !@ (item 1)
    await page.locator(".doc-tail").click();
    await page.waitForFunction(() => document.activeElement?.classList.contains("blk-ta"));
    await page.keyboard.type("Embed !@Bet");
    await page.waitForSelector(".menu-item", { hasText: "Beta page" });
    check(await page.locator(".menu-item", { hasText: "Beta page" }).count() === 1, "!@ menu lists the page");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    let raw = await page.evaluate(() => document.activeElement.value);
    check(raw === "Embed !@Bet", `Esc leaves plain text, got ${raw}`);
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("Bet");
    await page.waitForSelector(".menu-item", { hasText: "Beta page" });
    await page.locator(".menu-item", { hasText: "Beta page" }).click();
    raw = await page.evaluate(() => document.activeElement.value);
    check(raw === "Embed {{embed:pgB|p|}}", `pick writes an embed, got ${raw}`);
    // ---- pasted text (item 2)
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.classList.contains("blk-ta") && document.activeElement.value === "");
    const pasted = "P1 !@@Beta_page.note P2 x!@@Beta_page P3 @@Beta_page.note P4 @#term.stat:Block.name P5 @#page.#self.Status P6 !@@Nowhere P7 @#column.Items.price.name";
    await page.evaluate((t) => {
      const ta = document.activeElement;
      ta.value = t;
      ta.setSelectionRange(t.length, t.length);
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: null }));
    }, pasted);
    raw = await page.evaluate(() => document.activeElement.value);
    const want = ["{{embed:pgB|b|b1}}", "{{xembed:pgB|p|}}", "{{bref:pgB|b1}}", "{{tref:tA|name}}", "{{pref:pgA|pr1}}", "!@@Nowhere", "{{cref:db1|c1|name}}"];
    for (const w of want) check(raw.includes(w), `pasted text lacks ${w}: ${raw}`);
    // typed one character at a time: "Status" waits while "Status note" exists; the longer name converts
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.classList.contains("blk-ta") && document.activeElement.value === "");
    await page.keyboard.type("A @#page.#self.Status note, ok");
    raw = await page.evaluate(() => document.activeElement.value);
    check(raw === "A {{pref:pgA|pr2}}, ok", `typed Status note gives ${raw}`);
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(500);

    // ---- terms panel: level sort, domain, definition @Name (items 3, 4, 5)
    await page.evaluate(() => document.querySelector(".act-more").click());
    await page.locator(".menu-item", { hasText: /^Repository/ }).click();
    await page.locator(".menu-item", { hasText: "Other:" }).click();
    const terms = page.locator(".menu-item", { hasText: "Terms" });
    if (await terms.count()) await terms.first().click();
    else {
      await page.locator(".menu-item", { hasText: "Constants" }).first().click();
      await page.locator(".rs-tab", { hasText: "Term" }).click();
    }
    await page.waitForSelector(".tm");
    const order = await page.locator(".tm-row").evaluateAll((els) => els.map((e) => e.dataset.term));
    check(order.join(",") === "Block,Block,Block,Cee,Beta,Alpha,Credit,Credit Limit", `level order is ${order}`);
    const doms = await page.locator(".tm-row .tm-domain").allTextContents();
    check(doms.includes("stat") && doms.includes("ui"), `domain badges ${doms}`);
    // a duplicate name in the same domain is refused; a new domain is accepted
    await page.locator('.tm-row[data-term="Cee"] .icon[title="Edit term"]').click();
    const ed = page.locator(".tm-editor");
    await ed.locator('input[aria-label="Term text"]').fill("Block");
    check(await ed.locator(".rs-err").innerText().then((t) => /already has that name/.test(t)), "duplicate name in no domain refused");
    await ed.locator('input[aria-label="Term text"]').fill("Cee");
    await ed.locator('input[aria-label="Domain"]').fill("ui");
    await ed.locator('input[aria-label="Domain"]').blur();
    await page.waitForTimeout(300);
    check((await page.locator(".tm-editor").count()) === 1 && (await page.locator('.tm-row[data-term="Cee"] .tm-domain').textContent()) === "ui", "domain set on Cee");
    await page.locator(".tm-editor textarea").click();
    await page.keyboard.type("See @Alpha and @Beta now");
    let def = await page.locator(".tm-editor textarea").inputValue();
    check(def === "See {{term:tD}} and {{term:tE}} now", `definition is ${def}`);
    await page.keyboard.type(" and @Credit Limit, @Credit");
    def = await page.locator(".tm-editor textarea").inputValue();
    check(def === "See {{term:tD}} and {{term:tE}} now and {{term:tH}}, @Credit", `typed Credit Limit gives ${def}`);
    await page.locator(".tm-editor textarea").blur();
    def = await page.locator(".tm-editor textarea").inputValue();
    check(def.endsWith("{{term:tH}}, {{term:tG}}"), `blur converts the last @Credit: ${def}`);
    await page.waitForTimeout(500);
    await page.locator('.tm-editor input[aria-label="Domain"]').fill("bad domain");
    await page.locator('.tm-editor input[aria-label="Domain"]').blur();
    check(await page.locator(".tm-editor .rs-err").innerText().then((t) => /letters, digits/.test(t)), "invalid domain refused");
    if (SHOT) {
      await page.locator('.tm-editor input[aria-label="Domain"]').fill("ui");
      await page.locator('.tm-editor input[aria-label="Domain"]').blur();
      await page.locator(".tm-done").click();
      await page.screenshot({ path: SHOT.replace(/\.png$/, "-terms.png") });
    }
    const repoRec = await readRecord(page, "pages", "repo1");
    const cee = repoRec.terms.find((t) => t.id === "tF");
    check(cee?.domain === "ui" && cee.definition.startsWith("See {{term:tD}} and {{term:tE}} now"), `stored Cee ${JSON.stringify(cee)}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // ---- screenshot of the page
    await page.goto(URL + "#page-pgA");
    await page.reload();
    await page.waitForSelector(".rendered .tref");
    await page.mouse.move(0, 0);
    if (SHOT) await page.screenshot({ path: SHOT });
  } catch (e) {
    errs.push(String(e.stack || e).split("\n").slice(0, 3).join(" | "));
  }
  await browser.close();
  server.kill();
  if (errs.length) {
    console.error("FAIL\n" + errs.join("\n"));
    process.exit(1);
  }
  console.log("refs03 e2e: ok");
})();
