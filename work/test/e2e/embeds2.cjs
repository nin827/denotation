// !@@ / x!@@ embeds (loops shown raw) and @#term technical references. usage: PORT=8095 node work/test/e2e/embeds2.cjs [shotPath.png]
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8095;
if (PORT === 8080) throw new Error("port 8080 is the owner's data");
const SHOT = process.argv[2] || "";
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
const URL = `http://127.0.0.1:${PORT}/source/app/index.html`;
const errs = [];
const check = (ok, msg) => { if (!ok) errs.push(msg); };

const now = Date.now();
const blk = (id, text, extra = {}) => ({ id, type: "p", text, ...extra });
const repo = { id: "repo1", type: "repo", title: "Repo", parentId: null, createdAt: now, updatedAt: now, terms: [
  { id: "tm1", text: "Credit Limit", definition: "The most a customer may owe, see {{term:tm2}}." },
  { id: "tm2", text: "Exposure", definition: "Never shown inside another description." }
] };
const pageA = { id: "pgA", type: "doc", title: "Alpha", parentId: "repo1", createdAt: now + 1, updatedAt: now, blocks: [
  blk("a1", "Alpha intro", { alias: "intro" }),
  blk("a2", "Embed B block: !@@Beta.note", { }),
  blk("a3", "Self: !@@.selfy", {}),
  blk("a4", "Hidden: x!@@Beta.note", {}),
  blk("a5", "Term: @#term.Credit Limit.description / @#term.credit limit.name / @#term.Nobody.name / @#col.Price.description", {}),
  blk("selfy", "I embed myself !@@.selfy", { alias: "selfy" })
] };
const pageB = { id: "pgB", type: "doc", title: "Beta", parentId: "repo1", createdAt: now + 2, updatedAt: now, blocks: [
  blk("b1", "Beta note, embeds Alpha intro: !@@Alpha.intro and loops back: !@@Alpha", { alias: "note" })
] };

(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errs.push(`console: ${m.text()}`));
  try {
    await page.goto(URL);
    await page.waitForSelector(".side-item", { state: "attached" });
    // the typed forms in the stored text are converted the way the editor does (parseWikiSyntax), then written to storage
    await page.evaluate(async (data) => {
      const { parseWikiSyntax, makeTitleResolver } = await import("./js/links.js");
      const pages = [data.repo, data.pageA, data.pageB];
      const resolve = makeTitleResolver(pages);
      for (const p of [data.pageA, data.pageB]) for (const b of p.blocks) b.text = parseWikiSyntax(b.text, resolve, { self: p, pages }).text;
      for (const k of Object.keys(localStorage)) if (/^denotion:(pages|rows|tombstones):/.test(k)) localStorage.removeItem(k);
      for (const p of pages) localStorage.setItem(`denotion:pages:${p.id}`, JSON.stringify(p));
    }, { repo, pageA, pageB });
    await page.reload();
    await page.waitForSelector(".side-item", { state: "attached" });
    await page.evaluate(() => { location.hash = "#page-pgA"; });
    await page.waitForFunction(() => document.querySelector(".page-title")?.value === "Alpha");
    await page.waitForSelector(".rendered .embed");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("denotion:pages:pgA")).blocks.map((b) => b.text));
    check(stored[1].includes("{{embed:pgB|b|b1}}"), `a2 stored as ${stored[1]}`);
    check(stored[3].includes("{{xembed:pgB|b|b1}}"), `a4 stored as ${stored[3]}`);
    check(stored[4].includes("{{tref:tm1|description}}") && stored[4].includes("{{tref:tm1|name}}") && stored[4].includes("@#term.Nobody.name") && stored[4].includes("@#col.Price.description"), `a5 stored as ${stored[4]}`);
    const rendered = page.locator(".rendered");
    const raws = await rendered.locator(".embed-raw").allTextContents();
    check(raws.some((t) => t === "!@@Alpha"), `loop raw text missing: ${JSON.stringify(raws)}`);
    check(raws.some((t) => t === "!@@Alpha.selfy"), `self raw text missing: ${JSON.stringify(raws)}`);
    check(await rendered.locator(".embed", { hasText: "Alpha intro" }).count() >= 1, "B embeds A.intro (level 2) not drawn");
    const tref = await rendered.locator(".tref-description").first().textContent();
    check(tref === "The most a customer may owe, see Exposure.", `description is ${tref}`);
    check((await rendered.locator(".tref-name").first().textContent()) === "Credit Limit", "name tref");
    check(await rendered.locator("text=@#term.Nobody.name").count() === 1, "unknown term kept literally");
    // typing converts too
    await page.locator(".doc-tail").click();
    await page.waitForFunction(() => document.activeElement?.classList.contains("blk-ta"));
    await page.keyboard.type("Typed @#term.Exposure.description and !@@Beta.note ");
    const raw = await page.evaluate(() => document.activeElement.value);
    check(/\{\{tref:tm2\|description\}\}/.test(raw) && /\{\{embed:pgB\|b\|b1\}\}/.test(raw), `typed text is ${raw}`);
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(600);
    // graph edges: embed counts, xembed hidden
    const edges = await page.evaluate(async () => {
      const { extractLinks, uniqueEdges } = await import("./js/links.js");
      return uniqueEdges(extractLinks(JSON.parse(localStorage.getItem("denotion:pages:pgA")))).map((e) => `${e.to}:${e.kind}:${e.hidden}`);
    });
    check(edges.includes("pgB:embed:false") || edges.includes("pgB:embed:true"), `edges ${edges}`);
    check(edges.includes("pgB:embed:false"), "visible embed edge missing");
    await page.mouse.move(0, 0);
    if (SHOT) {
      await page.evaluate(() => document.querySelector(".rendered")?.scrollIntoView());
      await page.screenshot({ path: SHOT });
    }
  } catch (e) {
    errs.push(String(e.stack || e).split("\n").slice(0, 3).join(" | "));
  }
  await browser.close();
  server.kill();
  if (errs.length) {
    console.error("FAIL\n" + errs.join("\n"));
    process.exit(1);
  }
  console.log("embeds2 e2e: ok");
})();
