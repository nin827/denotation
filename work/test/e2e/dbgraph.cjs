// Database Graph layout: edges drawn from relation columns, Link mode (drag an arrow onto a node, tap-tap), remove link,
// empty drop does nothing, sources + ring nodes. usage: PORT=8096 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/dbgraph.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const { seedIdb, readRecord } = require("./seed-idb.cjs");

const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8096;
const SHOTS = process.env.SHOTS || "/tmp/claude-0/s";
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });

const T = Date.now() - 1e6;
const col = (id, name, type, config = {}) => ({ id, name, type, config });
const view = (id, type, extra = {}) => ({ id, name: type, type, filter: { op: "and", rules: [] }, sorts: [], groupBy: null, hidden: [], ...extra });
const pages = [
  { id: "repo1", type: "repo", title: "Repo", parentId: null, createdAt: T, updatedAt: T },
  { id: "tasks", type: "database", title: "Tasks", parentId: "repo1", createdAt: T + 1, updatedAt: T + 1, rowPages: true,
    columns: [col("name", "name", "text"), col("status", "status", "select", { options: ["Todo", "Doing", "Done"] }), col("effort", "effort", "number"),
      col("next", "next", "relation", { target: "tasks" }), col("owner", "owner", "relation", { target: "people" }), col("lead", "lead", "relation", { target: "people" })],
    views: [view("v1", "table"), view("vg", "graph", { name: "Graph", graph: { edges: ["next", "owner"], colorBy: "status", sizeBy: "effort", sources: [] } })] },
  { id: "people", type: "database", title: "People", parentId: "repo1", createdAt: T + 2, updatedAt: T + 2, rowPages: true,
    columns: [col("pname", "pname", "text"), col("owned", "owned", "backlink", { target: "tasks", relation: "lead" })], views: [view("pv", "table"), view("pg", "graph", { name: "Graph", graph: { edges: ["owned"], sources: [{ db: "tasks", edges: [] }] } })] },
  { id: "projects", type: "database", title: "Projects", parentId: "repo1", createdAt: T + 3, updatedAt: T + 3, rowPages: true,
    columns: [col("prname", "prname", "text"), col("has", "has", "relation", { target: "tasks" })], views: [view("prv", "table")] }
];
const statuses = ["Todo", "Doing", "Done"];
const rows = [];
for (let i = 0; i < 8; i++) rows.push({ id: `t${i}`, dbId: "tasks", createdAt: T + 10 + i, updatedAt: T + 10, values: { name: `Task ${i}`, status: statuses[i % 3], effort: i + 1, next: i < 7 ? [`t${i + 1}`] : [], owner: i % 2 ? ["p1"] : ["p0"], lead: i % 3 === 0 ? ["p0"] : [] } });
rows.push({ id: "p0", dbId: "people", createdAt: T + 30, updatedAt: T + 30, values: { pname: "Alex" } });
rows.push({ id: "p1", dbId: "people", createdAt: T + 31, updatedAt: T + 31, values: { pname: "Sam" } });
rows.push({ id: "pr0", dbId: "projects", createdAt: T + 32, updatedAt: T + 32, values: { prname: "Apollo", has: ["t0", "t1"] } });

let FAILS = [];
(async () => {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const fails = FAILS;
  const fail = (m) => { fails.push(m); console.error("FAIL:", m); };
  page.on("pageerror", (e) => fails.push("pageerror: " + e.message + " " + String(e.stack).split("\n").slice(1, 3).join(" ")));
  page.on("console", (m) => m.type() === "error" && fails.push("console: " + m.text()));
  await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
  await page.waitForSelector(".side-item");
  await seedIdb(page, { pages, rows });
  await page.reload();
  await page.waitForSelector(".side-item");
  await page.locator(".side-item", { hasText: "Tasks" }).first().click();
  await page.waitForSelector(".view-tab");
  await page.locator(".view-tab .vt-main", { hasText: "Graph" }).click();
  await page.waitForSelector('.dbg-stage[data-state="ready"]', { timeout: 20000 }).catch(async (e) => { throw new Error(e.message.split("\n")[0] + " | " + (await page.evaluate(() => { const d = document.querySelector(".dbg"); return d ? d.dataset.nodes + "/" + d.dataset.edges + " " + document.querySelector(".dbg-stage").dataset.state : "none"; }))); });
  const counts = () => page.evaluate(() => ({ n: +document.querySelector(".dbg").dataset.nodes, e: +document.querySelector(".dbg").dataset.edges }));
  let c = await counts();
  // 8 tasks + 2 ring people; edges: 7 next + 8 owner
  if (c.n !== 10 || c.e !== 15) fail(`graph size ${JSON.stringify(c)}`);
  if (!(await page.locator(".dbg-legend .dbg-leg").count())) fail("no legend");
  const pos = (id) => page.evaluate((id) => { const inst = document.querySelector(".dbg").__inst; const g = inst.graph; const i = g.index.get(id); const r = inst.renderer.toScreen(i); const b = document.querySelector(".dbg-canvas").getBoundingClientRect(); return { x: b.left + r.x, y: b.top + r.y }; }, id);
  await page.screenshot({ path: `${SHOTS}/dbgraph.png` });

  // clicking a node outside Link mode opens the row
  const p3 = await pos("t3");
  await page.mouse.click(p3.x, p3.y);
  await page.waitForTimeout(400);
  if (!/#row-t3/.test(page.url())) fail(`click did not open the row: ${page.url()}`);
  await page.goBack();
  await page.waitForSelector('.dbg-stage[data-state="ready"]', { timeout: 20000 });
  if (!(await page.locator(".view-tab.on .vt-main", { hasText: "Graph" }).count())) await page.locator(".view-tab .vt-main", { hasText: "Graph" }).click();
  await page.waitForSelector('.dbg-stage[data-state="ready"]');

  // Link mode: the relation toggle shows which column is active (two one-way columns)
  if (await page.locator(".dbg-which button").count() !== 2) fail("relation switch missing");
  await page.locator(".tool-linkmode").click();
  if ((await page.locator(".tool-linkmode").getAttribute("aria-pressed")) !== "true") fail("link mode not on");
  await page.locator(".dbg-which button", { hasText: "next" }).click();
  const drag = async (from, to, { shot = "", release = true } = {}) => {
    const a = await pos(from);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    const b = to ? await pos(to) : { x: a.x + 10, y: a.y - 200 };
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.waitForTimeout(120);
    if (shot) await page.screenshot({ path: shot });
    if (release) await page.mouse.up();
  };
  const before = await pos("t0");
  // empty drop: nothing
  await drag("t0", null);
  await page.waitForTimeout(300);
  c = await counts();
  if (c.e !== 15) fail(`empty drop changed edges: ${c.e}`);
  // t0 -> t5 via next (t0 already has [t1]): adds t5
  await drag("t0", "t5", { shot: `${SHOTS}/dbgraph-link.png`, release: false });
  await page.mouse.up();
  await page.waitForTimeout(500);
  c = await counts();
  if (c.e !== 16) fail(`link not drawn: ${c.e}`);
  const after = await pos("t0");
  if (Math.abs(before.x - after.x) + Math.abs(before.y - after.y) > 1) fail("node moved in link mode");
  const rec = (await readRecord(page, "rows", "t0"));
  if (JSON.stringify(rec.values.next) !== JSON.stringify(["t1", "t5"])) fail(`stored relation: ${JSON.stringify(rec.values.next)}`);
  // wrong target database: a task onto a person through "next" is refused
  await drag("t2", "p0");
  await page.waitForTimeout(300);
  if ((await readRecord(page, "rows", "t2")).values.next.join() !== "t3") fail("a wrong-database link was written");
  if (!(await page.locator(".toast", { hasText: "links to Tasks" }).count())) fail("no refusal toast");
  // tap an edge (midpoint t0-t5) -> Remove link
  const m0 = await pos("t0"), m5 = await pos("t5");
  await page.mouse.click((m0.x + m5.x) / 2, (m0.y + m5.y) / 2);
  await page.waitForSelector(".menu-item", { timeout: 3000 }).catch(() => fail("edge menu did not open"));
  await page.locator(".menu-item", { hasText: "Remove link" }).click().catch(() => {});
  await page.waitForTimeout(500);
  c = await counts();
  if (c.e !== 15) fail(`remove link: ${c.e}`);
  if (JSON.stringify((await readRecord(page, "rows", "t0")).values.next) !== JSON.stringify(["t1"])) fail("relation after removal");
  // switch to owner and tap-tap on touch-style: tap source then target
  await page.locator(".dbg-which button", { hasText: "owner" }).click();
  const a2 = await pos("t4"), b2 = await pos("p0");
  await page.mouse.click(a2.x, a2.y);
  if (!/choose another node/i.test(await page.locator(".dbg-status").textContent())) fail("armed status missing");
  await page.mouse.click(b2.x, b2.y);
  await page.waitForTimeout(500);
  if ((await readRecord(page, "rows", "t4")).values.owner.join() !== "p0") fail(`tap-tap link (owner is a one-row replace? ${JSON.stringify((await readRecord(page, "rows", "t4")).values.owner)})`);

  // keyboard path: in Link mode the list picks a source, then a target; Undo applies the inverse to the current value
  await page.locator(".dbg-which button", { hasText: "next" }).click();
  await page.locator(".dbg-list > summary").click();
  await page.locator(".graph-list-open", { hasText: "Task 2" }).click();
  if (!/choose another node/i.test(await page.locator(".dbg-status").textContent())) fail("list pick did not arm");
  await page.locator(".graph-list-open", { hasText: "Task 6" }).click();
  await page.waitForTimeout(500);
  if (JSON.stringify((await readRecord(page, "rows", "t2")).values.next) !== JSON.stringify(["t3", "t6"])) fail(`list link: ${JSON.stringify((await readRecord(page, "rows", "t2")).values.next)}`);
  await page.locator(".toast button", { hasText: "Undo" }).click();
  await page.waitForTimeout(500);
  if (JSON.stringify((await readRecord(page, "rows", "t2")).values.next) !== JSON.stringify(["t3"])) fail("undo did not restore the link list");
  // list: Remove link buttons per neighbour (Link mode only)
  const item = page.locator(".graph-list-item", { has: page.locator(".graph-list-open", { hasText: "Task 2" }) });
  await item.locator(".graph-list-toggle").click();
  if (!(await item.locator(".graph-list-rm:visible").count())) fail("no Remove link buttons in the list");
  await item.locator(".graph-list-rm:visible").first().click();
  await page.waitForTimeout(500);
  c = await counts();
  if (c.e !== 14 && c.e !== 15) fail(`list remove: ${c.e}`);
  if ((await page.locator(".toast button", { hasText: "Undo" }).count()) > 1) fail("Undo toasts pile up");

  // Sources: compare Projects in the same graph (+ settings dialog rules)
  await page.locator(".tool-linkmode").click();
  await page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.remove())); // sticky Undo toasts sit over the dialog buttons
  await page.locator(".tool-graph").click();
  await page.waitForSelector(".dbg-settings");
  await page.locator(".dbg-add-source").selectOption({ label: "Projects" });
  await page.locator(".dbg-source .dbg-check", { hasText: "has" }).locator("input").check();
  // two one-way picked: a two-way/third relation is blocked in the main list
  await page.locator(".modal-actions .primary").click();
  await page.waitForFunction(() => document.querySelector(".dbg")?.dataset.nodes === "11" && document.querySelector('.dbg-stage[data-state="ready"]'), null, { timeout: 20000 }).catch(() => {});
  c = await counts();
  if (c.n !== 11) fail(`with a source: ${JSON.stringify(c)}`);
  if (!(await page.locator(".dbg-legend .dbg-leg", { hasText: "Projects" }).count())) fail("source legend");
  const saved = await readRecord(page, "pages", "tasks");
  if (saved.views.find((v) => v.id === "vg").graph.sources.length !== 1) fail("sources not saved in the view");

  // Two-way: a backlink column (read-only side) draws edges from the owner's rows; a link is written on the owning relation
  await page.locator(".side-item", { hasText: "People" }).first().click();
  await page.waitForSelector(".view-tab");
  await page.locator(".view-tab .vt-main", { hasText: "Graph" }).click();
  await page.waitForSelector('.dbg-stage[data-state="ready"]', { timeout: 20000 });
  await page.waitForTimeout(300);
  c = await counts();
  if (c.e < 3) fail(`backlink edges: ${JSON.stringify(c)}`);
  await page.locator(".tool-linkmode").click();
  const pa = await pos("p1"), pb = await pos("t6");
  await page.mouse.move(pa.x, pa.y);
  await page.mouse.down();
  await page.mouse.move((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, { steps: 4 });
  await page.mouse.move(pb.x, pb.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const owner6 = (await readRecord(page, "rows", "t6")).values.lead;
  if (owner6.join() !== "p0,p1") fail(`two-way link written on the owner: ${JSON.stringify(owner6)}`);
  if (JSON.stringify((await readRecord(page, "rows", "p1")).values.owned ?? null) !== "null") fail("the read-only backlink value was stored");

  // 360px phone width: no horizontal scroll
  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForTimeout(500);
  const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (ov > 1) fail(`horizontal overflow at 360px: ${ov}`);
  await page.screenshot({ path: `${SHOTS}/dbgraph-phone.png` });

  await browser.close();
  server.kill();
  if (fails.length) { console.error(fails.join("\n")); process.exit(1); }
  console.log("dbgraph e2e: ok");
})().catch((e) => { console.error(e); if (FAILS.length) console.error("collected:\n" + FAILS.join("\n")); server.kill(); process.exit(1); });
