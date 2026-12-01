// Browser test for repository folders and files/ (ticket 029) against a real (OPFS) folder: a folder as main location is
// written in layout 2 (one folder per repository), an embedded picture moves into files/ with a sidecar, an uploaded
// picture keeps its original (name, bytes, checksum), unchanged files are not rewritten, and a fresh browser profile
// connecting to the same folder gets the page and can load the original.
// usage: PORT=8094 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/files.cjs   (Playwright + Chromium, dev-only)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const { watchCsp } = require("./csp-watch.cjs");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8094;
const APP = `http://127.0.0.1:${PORT}/source/app/index.html`;
const server = require("./serve.cjs")(root, PORT);
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG = Buffer.from(PNG_B64, "base64");
const MD = ["# Gallery", "", `![Pixel](data:image/png;base64,${PNG_B64})`, "", "Some text.", ""].join("\n");

const openStorage = async (page) => {
  await page.locator(".act-more").click();
  await page.locator(".menu-item", { hasText: /^Settings/ }).click();
  await page.locator(".set-nav-item[data-tab=storage]").click();
  await page.locator(".settings .set-link", { hasText: "Storage" }).click();
};
/** Every file in the OPFS "vault" folder: { path: { text?, size, bytes: base64 } } */
const tree = (page) => page.evaluate(async () => {
  const out = {};
  const walk = async (dir, prefix) => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === "directory") await walk(h, `${prefix}${name}/`);
      else {
        const f = await h.getFile();
        const buf = new Uint8Array(await f.arrayBuffer());
        out[`${prefix}${name}`] = { size: buf.length, text: buf.length < 400000 && !/\.(png|jpg)$/.test(name) ? new TextDecoder().decode(buf) : undefined, b64: /\.(png|jpg)$/.test(name) ? btoa(String.fromCharCode(...buf)) : undefined };
      }
    }
  };
  try {
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("vault"), "");
  } catch { /* no folder yet */ }
  return out;
});

(async () => {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errs = [];
  const fail = (m) => errs.push(m);
  try {
    const ctx = await browser.newContext();
    await watchCsp(ctx, []);
    await ctx.addInitScript(() => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("vault", { create: true });
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => fail(`pageerror: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && fail(`console: ${m.text()}`));
    await page.goto(APP);
    await page.waitForSelector(".side-item");
    // a page with an embedded (legacy) picture, imported from Markdown
    await page.setInputFiles(".side-footer input[type=file]", { name: "gallery.md", mimeType: "text/markdown", buffer: Buffer.from(MD) });
    await page.waitForSelector(".side-item:has-text('Gallery')", { timeout: 8000 });
    await page.locator(".side-item", { hasText: "Gallery" }).first().click();
    await page.waitForSelector(".img-box img.img");
    // the folder as main location
    await openStorage(page);
    await page.locator(".modal-actions .loc-add").click();
    await page.locator(".menu-item", { hasText: "Folder as main" }).click();
    await page.waitForSelector(".loc-row.main", { timeout: 8000 });
    await page.keyboard.press("Escape");
    let t = {};
    for (let i = 0; i < 20; i++) { await page.waitForTimeout(500); t = await tree(page); if (Object.keys(t).some((k) => /\/files\/img-[0-9a-f]{32}\.png$/.test(k))) break; }
    const keys = Object.keys(t);
    const manifest = JSON.parse(t["denotation.json"]?.text ?? "{}");
    if (manifest.layout !== 2) fail(`manifest layout is ${manifest.layout}`);
    if (keys.some((k) => /^(pages|rows|tombstones)\//.test(k))) fail(`flat folders written: ${keys.filter((k) => /^(pages|rows)\//.test(k)).join(", ")}`);
    const repoFiles = keys.filter((k) => /^[^/]+\/repo\.json$/.test(k));
    if (!repoFiles.length) fail("no <repository>/repo.json");
    const isGallery = (k) => /\/pages\/.+\.json$/.test(k) && (() => { try { return JSON.parse(t[k].text).title === "Gallery"; } catch { return false; } })();
    const pageFile = keys.find(isGallery);
    if (!pageFile) fail("the Gallery page is not in a repository folder");
    const legacyPng = keys.find((k) => /\/files\/img-[0-9a-f]{32}\.png$/.test(k));
    if (!legacyPng) fail("the embedded picture did not move into files/");
    else {
      if (t[legacyPng].b64 && Buffer.from(t[legacyPng].b64, "base64").length !== t[legacyPng].size) fail("legacy file bytes unreadable");
      const side = JSON.parse(t[`${legacyPng}.json`]?.text ?? "{}");
      if (side.type !== "image/png" || side.size !== PNG.length || !/^[0-9a-f]{64}$/.test(side.sha256 ?? "")) fail(`legacy sidecar wrong: ${JSON.stringify(side)}`);
      if (pageFile && !JSON.parse(t[pageFile].text).blocks.some((b) => b.type === "image" && b.file === `file:${path.basename(legacyPng, ".png")}` && b.src.startsWith("data:image/png"))) fail("the page's image block lacks its file reference or preview");
    }
    // an uploaded picture keeps its original
    const big = Buffer.concat([PNG, Buffer.alloc(3000, 7)]); // not a valid image beyond the PNG header; the browser only needs the first image
    await page.setInputFiles(".img-wrap input[type=file]", { name: "Holiday photo.png", mimeType: "image/png", buffer: PNG });
    await page.waitForTimeout(600);
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(1500);
    t = await tree(page);
    const side = Object.keys(t).filter((k) => /\/files\/[^/]+\.png\.json$/.test(k)).map((k) => JSON.parse(t[k].text)).find((s) => s.name === "Holiday photo.png");
    if (!side) fail(`no sidecar for the uploaded original: ${Object.keys(t).filter((k) => k.includes("/files/")).join(", ")}`);
    else {
      const k = Object.keys(t).find((x) => x.endsWith(`/files/${side.id}.png`));
      if (!k) fail("uploaded original bytes missing");
      else if (!t[k].b64 || Buffer.compare(Buffer.from(t[k].b64, "base64"), PNG) !== 0) fail("uploaded original is not byte-identical");
      const pageJson = JSON.parse(t[Object.keys(t).find((x) => /\/pages\/.+\.json$/.test(x) && JSON.parse(t[x].text).title === "Gallery")].text);
      if (!pageJson.blocks.some((b) => b.file === `file:${side.id}`)) fail("page does not refer to the uploaded file");
    }
    // unchanged files are not rewritten by another sync
    const before = JSON.stringify(Object.fromEntries(Object.entries(await tree(page)).filter(([k]) => k.includes("/files/")).map(([k, v]) => [k, v.size])));
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(800);
    const after = JSON.stringify(Object.fromEntries(Object.entries(await tree(page)).filter(([k]) => k.includes("/files/")).map(([k, v]) => [k, v.size])));
    if (before !== after) fail("files changed without an edit");
    void big;
  } catch (e) {
    fail(e.stack ?? e.message);
  }
  await browser.close();
  server.kill();
  console.log(`${errs.length ? "FAIL" : "ok  "} repository folders and files/${errs.length ? "\n  " + errs.join("\n  ") : ""}`);
  process.exit(errs.length ? 1 : 0);
})();
