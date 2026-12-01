// The starter workspace in the real app (Playwright, dev-only): a fresh profile seeds it, every page opens cleanly, the
// maths / graph / chart / flowchart blocks draw, each database view shows its rows, and "Add example pages" adds a second copy.
// usage: PORT=8083 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/starter.cjs        (SHOTS=/some/dir saves screenshots)
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const SHOTS = process.env.SHOTS || "";
const server = require("./serve.cjs")(root, PORT);
const url = `http://127.0.0.1:${PORT}/source/app/index.html`;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const DOCS = ["Welcome", "Try this", "Writing basics", "Links and references", "Maths, graphs and charts", "Using databases"];
const DBS = ["People", "Projects", "Tasks"];

async function flow(browser, { phone = false } = {}) {
  const fails = [];
  const ctx = await browser.newContext(phone ? { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  const tag = phone ? "360" : "1280";
  const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `starter-${name}-${tag}.png`) });
  const check = async (label, fn) => {
    try {
      if ((await fn()) === false) fails.push(label);
    } catch (e) {
      fails.push(`${label}: ${String(e.message || e).split("\n")[0]}`);
    }
  };
  const openSide = async () => {
    if (await page.locator("#side-open").isVisible().catch(() => false)) await page.locator("#side-open").click();
  };
  const openItem = async (title, { nth = 0 } = {}) => {
    await openSide();
    await page.locator(".side-item", { hasText: new RegExp(`^\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) }).nth(nth).click();
    await page.waitForTimeout(500);
  };
  const noErrChips = (label) => check(`${label}: no error chips`, async () => (await page.locator(".ichip-err").count()) === 0);

  await page.goto(url);
  await page.waitForSelector(".side-item", { state: "attached" });
  await check("the sidebar lists the starter pages and databases", async () => {
    await openSide();
    const names = await page.locator(".side-item").allInnerTexts();
    return [...DOCS, ...DBS].every((n) => names.some((t) => t.trim() === n));
  });
  await check("Welcome is open first", async () => {
    await page.waitForSelector(".page-title");
    return (await page.locator(".page-title").first().inputValue()) === "Welcome" || (await page.locator("body").innerText()).includes("Denotation is a workspace");
  });
  await shot("welcome");

  // every page opens cleanly
  for (const title of DOCS) {
    await check(`open ${title}`, async () => {
      await openItem(title);
      await page.waitForFunction((t) => document.querySelector(".page-title")?.value === t, title, { timeout: 5000 });
      return (await page.locator(".blk-row").count()) > 0;
    });
  }
  await check("Welcome has a table of contents and the key table", async () => {
    await openItem("Welcome");
    return (await page.locator(".toc-item").count()) > 3 && (await page.locator("table").count()) >= 1;
  });
  await check("Writing basics: foldable heading, callouts, columns, code", async () => {
    await openItem("Writing basics");
    return (await page.locator(".t-callout").count()) >= 3 && (await page.locator(".code-box").count()) >= 1 && (await page.locator(".t-columns .col").count()) === 2 && (await page.locator(".t-h3 .caret").count()) >= 1;
  });
  await check("Links and references: chips draw with no errors", async () => {
    await openItem("Links and references");
    await page.waitForTimeout(800);
    await noErrChips("Links");
    return (await page.locator(".ichip").count()) >= 8 && (await page.locator(".ichip-math .katex").count()) === 0;
  });
  await check("Links and references: status, term and constant chips resolve", async () => {
    if ((await page.locator(".ichip-miss").count()) !== 0) throw new Error("a chip says Not found");
    if ((await page.locator("[data-tok=status]").count()) !== 4) throw new Error("expected 4 status chips");
    const text = await page.locator(".t-p").allInnerTexts();
    const all = text.join("\n");
    return ["Draft", "In review", "Blocked", "Done", "Sprint", "Epic", "Definition of done"].every((w) => all.includes(w)) || `chip texts missing in: ${all.slice(0, 300)}`;
  });
  const repoSetting = async (label) => {
    await openSide();
    await page.locator(".act-more").click();
    await page.locator(".menu-item", { hasText: /^Repository:/ }).click();
    await page.locator(".menu-item", { hasText: /^Other:/ }).click();
    await page.locator(".menu-item", { hasText: label }).click();
    await page.waitForSelector(".modal");
    await page.waitForTimeout(400);
  };
  await check("the sidebar shows the Groups section with both groups", async () => {
    await openSide();
    const side = await page.locator(".side-list").innerText();
    if (!side.includes("Groups")) throw new Error("no Groups section");
    const sec = page.locator("button.side-groups").first();
    if ((await sec.getAttribute("aria-expanded")) === "false") await sec.click();
    await page.waitForSelector(".side-grp");
    const t = await page.locator(".side-list").innerText();
    return (t.includes("Start here") && t.includes("Reference")) || `side text: ${t.slice(-300)}`;
  });
  await check("New → From template lists the templates and creates a page", async () => {
    await openSide();
    await page.locator(".act-new").click();
    await page.locator(".menu-item", { hasText: /^From template:/ }).click();
    const items = await page.locator(".menu-item").allInnerTexts();
    for (const w of ["Meeting notes", "Weekly review", "Project brief"]) if (!items.some((x) => x.includes(w))) throw new Error(`${w} is not listed`);
    if (items.some((x) => x.includes("Tasks row"))) throw new Error("the row template is listed as a page template");
    await page.locator(".menu-item", { hasText: "Weekly review" }).first().click();
    await page.waitForFunction(() => document.querySelector(".page-title")?.value === "Weekly review", null, { timeout: 8000 });
    return (await page.locator(".t-todo").count()) >= 2 && (await page.locator(".t-callout").count()) >= 1;
  });
  await check("Terms panel lists the sample terms with categories", async () => {
    await repoSetting("Terms…");
    const t = await page.locator(".modal").innerText();
    await shot("terms");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".modal", { state: "detached" });
    return ["Planning", "Quality", "People", "Sprint", "Epic", "Story", "Bug", "Core team"].every((w) => t.includes(w)) || `panel text: ${t.slice(0, 200)}`;
  });
  await check("Statuses panel lists the sample statuses", async () => {
    await repoSetting("Statuses…");
    const t = await page.locator(".modal").innerText();
    const vals = await page.locator(".modal input").evaluateAll((els) => els.map((e) => e.value).join("|"));
    await page.keyboard.press("Escape");
    await page.waitForSelector(".modal", { state: "detached" });
    return ["Draft", "In review", "Blocked", "Done"].every((w) => t.includes(w) || vals.includes(w)) || `panel: ${t.slice(0, 120)} ${vals}`;
  });
  await check("Maths: KaTeX, graphs, charts and the flowchart draw", async () => {
    await openItem("Maths, graphs and charts");
    await page.waitForSelector(".ichip-math .katex", { timeout: 10000 });
    await page.waitForSelector(".math-block .katex-display", { timeout: 10000 });
    const svgs = async (sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.children.length > 0).length);
    const out = {
      plotBlock: await svgs(".plot .plot-svg"),
      plotInline: await svgs(".ichip .plot-svg, .ichip-plot svg"),
      chartBlock: await svgs(".chart-fig svg"),
      chartInline: await svgs(".ichip-chart svg"),
      flow: await svgs(".flow-svg")
    };
    if (!(out.plotBlock >= 1 && out.chartBlock >= 2 && out.chartInline >= 3 && out.flow >= 1)) throw new Error(`empty drawings ${JSON.stringify(out)}`);
    const nodes = await page.locator(".flow-node").count();
    if (nodes < 5) throw new Error(`flowchart has ${nodes} nodes`);
    if ((await page.locator(".icon-block-box svg").count()) < 1) throw new Error("the block icon is missing");
    await noErrChips("Maths");
    return true;
  });
  await shot("maths");
  await check("Using databases: embedded board, pivot and preview", async () => {
    await openItem("Using databases");
    await page.waitForSelector(".board .card", { timeout: 8000 });
    await page.waitForTimeout(600);
    await noErrChips("Databases page");
    return (await page.locator(".board .card").count()) >= 10 && (await page.locator(".t-pivot table, .t-pivot .pivot").count()) >= 1;
  });
  await check("Try this: a checklist of to-dos", async () => {
    await openItem("Try this");
    return (await page.locator(".t-todo").count()) >= 8;
  });

  // each database view
  for (const title of DBS) {
    await openItem(title);
    await page.waitForSelector(".view-tabs");
    const tabs = await page.locator(".view-tab .vt-main").allInnerTexts();
    await check(`${title}: several views`, () => tabs.length >= 5);
    for (let i = 0; i < tabs.length; i++) {
      const name = tabs[i].trim();
      await check(`${title} / ${name} renders`, async () => {
        await page.locator(".view-tab .vt-main").nth(i).click();
        await page.waitForTimeout(350);
        const type = await page.evaluate(() => ({
          table: !!document.querySelector(".db-table"), board: !!document.querySelector(".board"), cal: !!document.querySelector(".cal"),
          gal: !!document.querySelector(".db-gallery"), list: !!document.querySelector(".db-list"), svg: !!document.querySelector(".db-body svg, .db-wrap svg, .graph svg, .chart-fig svg")
        }));
        if (type.table) {
          const rows = await page.locator(".db-table tbody tr:not(.group-row)").count();
          if (name === "Table") return rows === 30 || `${rows} rows`;
          return rows > 0 || "no rows";
        }
        if (type.board) return (await page.locator(".board .card").count()) > 0 || "no cards";
        if (type.cal) return (await page.locator(".cal-chip").count()) > 0 || "no calendar entries";
        if (type.gal) return (await page.locator(".gal-card").count()) === 30 || "gallery is not 30";
        if (type.list) return (await page.locator(".db-list > *").count()) >= 30 || "list is short";
        return type.svg || `nothing drawn for ${name}`;
      }).then(() => {});
    }
    if (title === "Projects") {
      await check("Projects: Board has status columns with cards", async () => {
        await page.locator(".view-tab .vt-main", { hasText: "Board" }).click();
        await page.waitForSelector(".board .card");
        await shot("board");
        return (await page.locator(".board-col").count()) >= 4;
      });
      await check("Projects: the rollup and formula columns show values", async () => {
        await page.locator(".view-tab .vt-main", { hasText: /^Table$/ }).click();
        await page.waitForSelector(".db-table tbody tr");
        await page.waitForTimeout(500);
        const text = await page.locator(".db-table tbody tr").first().innerText();
        return /\d/.test(text) && !/#(ERROR|REF|NAME|VALUE)/.test(text);
      });
    }
  }
  await check("no horizontal page scroll", () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

  // Add example pages on a non-empty workspace
  if (!phone) {
    await check("Add example pages adds a second repository and opens its Welcome page", async () => {
      await page.locator(".act-more").click();
      await page.locator(".menu-item", { hasText: /^Repository:/ }).click();
      const before = await page.locator(".menu-item", { hasText: /^Getting started/ }).count();
      await page.locator(".menu-item", { hasText: "Add example pages" }).click();
      await page.waitForSelector(".toast", { hasText: "Example pages added." });
      await page.waitForFunction(() => document.querySelector(".page-title")?.value === "Welcome");
      await page.locator(".act-more").click();
      await page.locator(".menu-item", { hasText: /^Repository:/ }).click();
      const after = await page.locator(".menu-item", { hasText: /^Getting started/ }).count();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      return after === before + 1 && before >= 1 || `repositories ${before} -> ${after}`;
    });
    await check("the second copy's pages and chips draw", async () => {
      await openItem("Links and references");
      await page.waitForTimeout(800);
      await noErrChips("second copy");
      return (await page.locator(".ichip").count()) >= 8;
    });
  }
  if (errs.length) fails.push(`console errors: ${[...new Set(errs)].slice(0, 6).join(" | ")}`);
  await ctx.close();
  return fails.map((f) => `${tag}: ${f}`);
}

(async () => {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const fails = [];
  try {
    fails.push(...(await flow(browser)));
    fails.push(...(await flow(browser, { phone: true })));
  } catch (e) {
    fails.push(String(e?.stack || e));
  }
  await browser.close();
  server.kill();
  if (fails.length) {
    console.log("FAIL\n  " + fails.join("\n  "));
    process.exit(1);
  }
  console.log("ok   starter e2e");
})();
