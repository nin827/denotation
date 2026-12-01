// Type library panel + id-based JSON editing, driven directly (the repository menu entry is wired by the lead). Playwright, dev-only.
// usage: PORT=8097 node -r ./work/test/e2e/csp-watch.cjs work/test/e2e/types.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const root = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT) || 8099;
const server = require("./serve.cjs")(root, PORT);
(async () => {
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 2 })).newPage();
  const fails = [];
  const check = (ok, msg) => { if (!ok) fails.push(msg); };
  page.on("pageerror", (e) => fails.push(`pageerror: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/source/app/index.html`);
  await page.waitForSelector(".side-item", { state: "attached" });
  // an in-page fake repository: types + two json columns + the changes the panel asks to save
  await page.evaluate(async () => {
    const lib = await import("/source/app/js/typeLibrary.js");
    const panel = await import("/source/app/js/ui/typesPanel.js");
    const st = { types: [], saved: [], cols: [] };
    const a = lib.addType([], "Stats", "Dictionary{hp: int, sp: int}");
    const b = lib.addType(a.types, "Hero", "Dictionary{name: String, stats: @Stats, rank: (\"low\", \"high\")}");
    st.types = b.types;
    st.cols = [
      { dbId: "d1", dbTitle: "Heroes", column: { id: "c1", name: "hero", label: "Hero", type: "json", typeRef: b.type.id } },
      { dbId: "d1", dbTitle: "Heroes", column: { id: "c2", name: "st", type: "json", typeRef: a.type.id } }
    ];
    window.__ty = { st, lib };
    panel.openTypesDialog({ getTypes: () => st.types, getColumns: () => st.cols, save: async (change) => { st.saved.push(change); st.types = change.types; } });
  });
  await page.waitForSelector(".ty-card");
  check((await page.locator(".ty-card").count()) === 2, "two types listed");
  check(/Used by 2 columns/.test(await page.locator(".ty-card").first().innerText()), "usage shown for Stats (2 columns: direct + through Hero)");
  // open Hero and look at its coloured text
  await page.locator(".ty-card[data-type='Hero'] .ty-head button").first().click();
  await page.waitForSelector(".ty-card[data-type='Hero'] .jc-key");
  const ta = page.locator(".ty-card[data-type='Hero'] textarea");
  check((await ta.inputValue()).includes("@Stats"), "type text shows the reference");
  check((await page.locator(".ty-card[data-type='Hero'] .jc-lit").count()) > 0 && (await page.locator(".ty-card[data-type='Hero'] .jc-err").count()) === 0, "type words coloured, no false errors");
  // rename a key through the question
  await ta.fill('Dictionary{title: String, stats: @Stats, rank: ("low", "high")}');
  await page.locator(".ty-card[data-type='Hero'] button.primary").click();
  await page.waitForSelector(".modal select");
  check(/Renamed to .title./.test(await page.locator(".modal select").first().innerText()), "rename offered");
  await page.locator(".modal-actions button", { hasText: "Apply" }).click();
  await page.waitForFunction(() => window.__ty.st.saved.length === 1);
  const r1 = await page.evaluate(() => { const c = window.__ty.st.saved[0]; return { drop: c.purge.change.dropped.length, text: window.__ty.lib.typeText(c.types, c.types[1].id) }; });
  check(r1.drop === 0 && r1.text.startsWith("Dictionary{title: String"), `rename keeps values (${JSON.stringify(r1)})`);
  // a bad reference is refused with a message
  await page.locator(".ty-card[data-type='Hero'] textarea").fill("Dictionary{x: @Nope}");
  await page.locator(".ty-card[data-type='Hero'] button.primary").click();
  await page.waitForSelector(".ty-card[data-type='Hero'] .je-raw-err:not(:empty)");
  check(/Unknown type/.test(await page.locator(".ty-card[data-type='Hero'] .je-raw-err").last().innerText()), "unknown type message");
  // a real removal drops values only after the question
  await page.locator(".ty-card[data-type='Hero'] textarea").fill("Dictionary{title: String}");
  await page.locator(".ty-card[data-type='Hero'] button.primary").click();
  await page.waitForSelector(".modal select");
  check((await page.locator(".modal select").count()) === 2, "two removed entries asked");
  await page.locator(".modal-actions button", { hasText: "Apply" }).click();
  check(/Choose/.test(await page.locator(".modal-error").last().innerText()), "no preselected answer when it is not a 1:1 pairing");
  for (const sel of await page.locator(".modal select").all()) await sel.selectOption("");
  await page.locator(".modal-actions button", { hasText: "Apply" }).click();
  await page.waitForFunction(() => window.__ty.st.saved.length === 2);
  check(await page.evaluate(() => window.__ty.st.saved[1].purge.change.dropped.length === 2 && window.__ty.st.saved[1].purge.columns.length === 1), "removal purges ids of the linked column");
  // add a type
  await page.fill(".ty-add input", "Note");
  await page.locator(".ty-add button").click();
  await page.waitForSelector(".ty-card[data-type='Note']");
  // delete Stats: copied into the columns
  await page.locator(".ty-card[data-type='Stats'] .ty-head button").first().click();
  await page.locator(".ty-card[data-type='Stats'] button.danger").click();
  await page.locator(".modal-actions button.danger").click();
  await page.waitForFunction(() => window.__ty.st.saved.length === 4);
  check(await page.evaluate(() => { const c = window.__ty.st.saved[3]; return c.columns.length === 1 && c.columns[0].after.schema && !c.columns[0].after.typeRef; }), "deleting copies the tree into the linked column");
  await page.screenshot({ path: "/tmp/claude-0/s/types-panel.png" });
  await page.keyboard.press("Escape");
  // the JSON editor works on names and stores ids
  const out = await page.evaluate(async () => {
    const { jsonEditor } = await import("/source/app/js/ui/valueEditors.js");
    const { jsonView, addType } = window.__ty.lib ? { ...window.__ty.lib } : {};
    const t = addType([], "T", "Dictionary{name: String, n: int}").types;
    const col = { id: "c", type: "json", typeRef: t[0].id };
    const view = jsonView(col, t);
    let emitted;
    const ed = jsonEditor({ view, value: view.toIds({ name: "A", n: 1 }), onChange: (v) => { emitted = v; } });
    document.body.append(ed.el);
    const input = ed.el.querySelector("input[type=text]");
    input.value = "Bee";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const names = view.toNames(emitted);
    return { names, keys: Object.keys(emitted), idKeys: t[0].schema.fields.map((f) => f.id), formText: ed.el.querySelector(".je-form").innerText };
  });
  check(out.names.name === "Bee" && out.names.n === 1, `editor edits by name (${JSON.stringify(out.names)})`);
  check(out.keys.every((k) => out.idKeys.includes(k)), "editor stores ids");
  check(/name/.test(out.formText) && !out.idKeys.some((k) => out.formText.includes(k)), "the form shows names, never ids");
  // ---- the real wiring: sidebar menu -> Types dialog, column editor type source, cell editing, rename keeps values ----
  await page.reload();
  await page.waitForSelector(".side-item", { state: "attached" });
  const openSide = async () => { if (await page.locator("#side-open").isVisible().catch(() => false)) await page.locator("#side-open").click(); };
  const openTypes = async () => {
    await openSide();
    await page.locator(".act-more").click();
    await page.locator(".menu-item", { hasText: "Repository:" }).click();
    await page.locator(".menu-item", { hasText: "Other:" }).click();
    const entry = page.locator(".menu-item", { hasText: "Types" });
    if (!(await entry.count())) return false;
    await entry.first().click();
    return true;
  };
  const opened = await openTypes();
  check(opened, "the repository menu has Types…");
  await page.waitForSelector(".ty-add input");
  await page.fill(".ty-add input", "Unit");
  await page.locator(".ty-add button").click();
  await page.waitForSelector(".ty-card[data-type='Unit'] textarea", { timeout: 8000 }).catch(async () => { await page.screenshot({ path: "/tmp/claude-0/s/types-debug.png" }); console.log(await page.evaluate(() => document.querySelector(".ty-dialog")?.innerText)); throw new Error("Unit card did not open"); });
  await page.locator(".ty-card[data-type='Unit'] textarea").fill("Dictionary{name: String, level: int(1..99)}");
  await page.locator(".ty-card[data-type='Unit'] button.primary").click();
  await page.waitForSelector(".toast");
  await page.locator(".modal-actions button", { hasText: "Close" }).click();
  await openSide();
  await page.locator(".side-item", { hasText: "Column type demo" }).first().click();
  await page.waitForSelector(".db-table", { timeout: 8000 }).catch(async () => { await page.screenshot({ path: "/tmp/claude-0/s/types-debug.png" }); throw new Error("database did not open"); });
  await page.locator(".db-table .add-col").click();
  await page.waitForSelector(".modal");
  await page.locator(".modal input.col-name").fill("stats"); // column names are lowercase identifiers now
  await page.locator(".modal select.col-type").first().selectOption("json");
  await page.waitForSelector(".modal select.col-type-source");
  check(await page.locator(".modal select.col-type-source option", { hasText: "Linked: Unit" }).count() === 1, "the column editor lists the library type");
  await page.locator(".modal select.col-type-source").selectOption({ label: "Linked: Unit" });
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  const idx = await page.evaluate(() => [...document.querySelectorAll(".db-table th.col-head")].findIndex((th) => th.textContent.startsWith("stats")));
  const cell = () => page.locator(".db-table tbody tr").first().locator("td").nth(idx);
  await cell().click();
  await cell().locator("button").first().click().catch(() => {});
  await page.waitForSelector(".je-modal .je-form");
  const inputs = page.locator(".je-modal .je-form input[type=text]");
  await inputs.first().fill("Ava");
  await page.locator(".je-modal .je-form input[type=number]").first().fill("7");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  const shown = await cell().innerText();
  check(/name: Ava/.test(shown) && /level: 7/.test(shown) && !/f_[a-z0-9]{7}/.test(shown), `cell shows names (${shown})`);
  // rename a key in the library: the value stays
  await openTypes();
  await page.waitForSelector(".ty-card[data-type='Unit']");
  await page.locator(".ty-card[data-type='Unit'] .ty-head button").first().click();
  await page.locator(".ty-card[data-type='Unit'] textarea").fill("Dictionary{title: String, level: int(1..99)}");
  await page.locator(".ty-card[data-type='Unit'] button.primary").click();
  await page.waitForSelector(".modal select");
  await page.locator(".modal-actions button", { hasText: "Apply" }).click();
  await page.waitForSelector(".modal select", { state: "detached" });
  await page.locator(".modal-actions button", { hasText: "Close" }).click();
  await page.waitForFunction(() => /title: Ava/.test(document.querySelector(".db-table")?.innerText ?? ""), null, { timeout: 5000 }).catch(() => {});
  const live = await page.locator(".db-table").innerText();
  check(/title: Ava/.test(live), `the open table follows the rename without a reload (${live.slice(-80)})`);
  // unlink: the column keeps its own copy of the type, values unchanged
  await page.locator(".db-table th.col-head", { hasText: /^stats/ }).click({ button: "right" });
  await page.locator(".menu-item", { hasText: "Edit column\u2026" }).click();
  await page.waitForSelector(".modal select.col-type-source");
  await page.locator(".modal select.col-type-source").selectOption("own");
  check(/title: String/.test(await page.locator(".modal .jc-input").inputValue()), "the type text is copied into the column");
  await page.locator(".modal-actions .primary").click();
  await page.waitForSelector(".modal", { state: "detached" });
  check(/title: Ava/.test(await page.locator(".db-table").innerText()), "values unchanged after unlinking");
  await page.reload();
  await page.waitForSelector(".db-table");
  const after = await page.locator(".db-table").innerText();
  check(/title: Ava/.test(after) && /level: 7/.test(after), `rename kept the value (${after.slice(0, 200)})`);
  console.log(fails.length ? `FAIL types e2e\n  ${fails.join("\n  ")}` : "types e2e OK");
  await browser.close();
  server.kill();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); server.kill(); process.exit(1); });
