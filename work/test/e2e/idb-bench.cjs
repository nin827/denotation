// Benchmark for the rows-by-database index (IDB version 2): list("rows", { dbId }) with and without the index in real
// Chromium, on a seeded workspace (default 50 000 rows over 50 databases). usage: PORT=8096 node work/test/e2e/idb-bench.cjs [rows]
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8096;
const ROWS = Number(process.argv[2]) || 50000;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", root], { stdio: "ignore" });
(async () => {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/CLAUDE.md`);
  const out = await page.evaluate(async ({ ROWS }) => {
    const { openIndexedDbAdapter } = await import("/source/app/js/adapters/indexeddb.js");
    const name = `bench-${Date.now()}`;
    const mk = (useIndex) => openIndexedDbAdapter({ name, storage: null, Channel: null, locks: null, useIndex });
    const a = await mk(true);
    const dbs = 50;
    const t0 = performance.now();
    for (let i = 0; i < ROWS; i += 5000) {
      const batch = [];
      for (let j = i; j < Math.min(ROWS, i + 5000); j++) batch.push({ id: `r${j}`, dbId: `db${j % dbs}`, createdAt: j, updatedAt: j, values: { c1: `Row ${j}`, c2: j, c3: "lorem ipsum dolor sit amet ".repeat(8) } });
      await a.setMany("rows", batch);
    }
    const seed = performance.now() - t0;
    a.close();
    const median = (xs) => xs.sort((x, y) => x - y)[Math.floor(xs.length / 2)];
    const res = {};
    for (const [label, useIndex] of [["scan (before)", false], ["index (after)", true]]) {
      const ad = await mk(useIndex);
      const cold = [];
      const warm = [];
      for (let i = 0; i < 7; i++) {
        ad.dropCache?.();
        let t = performance.now();
        const got = await ad.list("rows", { dbId: `db${(i * 7) % dbs}` });
        cold.push(performance.now() - t);
        if (got.length !== ROWS / dbs) throw new Error(`wrong count ${got.length}`);
        t = performance.now();
        await ad.list("rows", { dbId: `db${(i * 7) % dbs}` });
        warm.push(performance.now() - t);
      }
      res[label] = { coldMs: +median(cold).toFixed(1), warmMs: +median(warm).toFixed(1) };
      ad.close();
    }
    // opening an upgraded v1 database is covered by unit tests; here: how long the one-time fill takes on this size
    indexedDB.deleteDatabase(name);
    return { rows: ROWS, databases: dbs, seedMs: Math.round(seed), ...res };
  }, { ROWS });
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  server.kill();
})().catch((e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
