// In-house PDF export: writer (structure, strings, WinAnsi, links), layout (wrapping, page breaks, tables), export.js
// against a memory workspace, raster.js without a canvas, and a seeded fuzz of random block trees.
import test from "node:test";
import assert from "node:assert/strict";
import { rng, seedFor, RUNS } from "./fixtures/fuzz.js";
import { buildPdf, mapText, pdfString, pdfTextString, textWidth, winAnsiBytes, safeUri, parseJpeg, parsePng } from "../../source/app/js/pdf/writer.js";
import { Layout, normOptions, pageSize } from "../../source/app/js/pdf/layout.js";
import { pdfForPage, pdfForDatabase, layoutPage, layoutDatabase, imagesForPage } from "../../source/app/js/pdf/export.js";
import { renderPages, rasterAvailable } from "../../source/app/js/pdf/raster.js";
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createMemoryAdapter } from "../../source/app/js/adapters/memory.js";
import { newBlock } from "../../source/app/js/blocks/model.js";

const latin1 = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");
/** Check the file structure: header, every xref offset points at its "n 0 obj", trailer, startxref, %%EOF. */
function checkPdf(bytes) {
  assert.ok(bytes instanceof Uint8Array);
  const s = latin1(bytes);
  assert.ok(s.startsWith("%PDF-1.4\n"), "header");
  assert.ok(s.endsWith("%%EOF\n"), "EOF");
  const sx = /startxref\n(\d+)\n%%EOF\n$/.exec(s);
  assert.ok(sx, "startxref");
  const xref = Number(sx[1]);
  assert.equal(s.slice(xref, xref + 5), "xref\n");
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(xref));
  const n = Number(head[1]);
  let p = xref + head[0].length;
  assert.equal(s.slice(p, p + 20), "0000000000 65535 f \n");
  for (let i = 1; i < n; i++) {
    p += 20;
    const e = s.slice(p, p + 20);
    assert.match(e, /^\d{10} 00000 n \n$/);
    const off = Number(e.slice(0, 10));
    assert.equal(s.slice(off, off + `${i} 0 obj\n`.length), `${i} 0 obj\n`, `object ${i} offset`);
  }
  const trailer = s.slice(p + 20);
  assert.match(trailer, new RegExp(`^trailer\\n<< /Size ${n} /Root \\d+ 0 R /Info \\d+ 0 R >>`));
  // stream lengths match
  for (const m of s.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    assert.equal(s.slice(start + Number(m[1]), start + Number(m[1]) + 10), "\nendstream", "stream length");
  }
  const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(s)[1]);
  return { s, objects: n - 1, pages };
}

test("writer: a minimal document is a valid PDF with correct xref offsets", async () => {
  const doc = { title: "Tést “doc”", pages: [{ width: 300, height: 400, ops: [{ t: "text", x: 10, y: 380, font: "bold", size: 12, color: [0, 0, 0], text: "Hello (world) \\" }, { t: "rect", x: 5, y: 5, w: 50, h: 20, fill: [1, 0, 0], stroke: [0, 0, 0] }, { t: "line", x1: 0, y1: 0, x2: 10, y2: 10, color: [0, 0, 1] }, { t: "poly", pts: [[1, 1], [5, 9], [9, 1]], fill: [0, 1, 0] }], links: [] }] };
  for (const compress of [false, true]) {
    const { s, pages } = checkPdf(await buildPdf(doc, { compress }));
    assert.equal(pages, 1);
    assert.match(s, /\/BaseFont \/Helvetica-Bold \/Encoding \/WinAnsiEncoding/);
    assert.ok(!s.includes("/BaseFont /Courier"), "only used fonts");
    if (!compress) assert.ok(s.includes("(Hello \\(world\\) \\\\) Tj"));
    assert.ok(s.includes(`/Title ${pdfTextString("Tést “doc”")}`));
  }
  // an empty document still has one page
  assert.equal(checkPdf(await buildPdf({ pages: [] })).pages, 1);
});

test("writer: string escaping is binary-safe", () => {
  assert.equal(pdfString([0x28, 0x29, 0x5c, 0x41]), "(\\(\\)\\\\A)");
  assert.equal(pdfString([0, 10, 13, 0x93, 0xff]), "(\\000\\012\\015\\223\\377)");
  assert.equal(pdfTextString("Aé"), "<FEFF004100E9>");
  // every byte value round-trips through the escape rules
  const all = Array.from({ length: 256 }, (_, i) => i);
  const str = pdfString(all);
  assert.ok(/^[\x20-\x7e]*$/.test(str), "output is printable ASCII");
  const back = [];
  for (let i = 1; i < str.length - 1; i++) {
    if (str[i] !== "\\") back.push(str.charCodeAt(i));
    else if (/[0-7]/.test(str[i + 1])) {
      back.push(parseInt(str.slice(i + 1, i + 4), 8));
      i += 3;
    } else back.push(str.charCodeAt(++i));
  }
  assert.deepEqual(back, all);
});

test("writer: WinAnsi mapping keeps WinAnsi, maps common characters, replaces the rest", () => {
  assert.deepEqual(mapText("“Hi” ‘x’ – — … • € ™ café"), { text: "“Hi” ‘x’ – — … • € ™ café", replaced: 0 });
  assert.deepEqual(winAnsiBytes("“—•€é"), [0x93, 0x97, 0x95, 0x80, 0xe9]);
  assert.equal(mapText("a → b ≤ c ≠ d").text, "a -> b <= c != d");
  assert.equal(mapText("Łódź Ćwiek Šťastný ő").text, "Lódz Cwiek Šttastný o".replace("tt", "t"));
  assert.deepEqual(mapText("漢字😀x"), { text: "???x", replaced: 3 });
  assert.equal(mapText("a\tb\u200bc\u00adx\r\n").text, "a    bcx\n");
  assert.equal(mapText("e\u0301 q\u0301").text, "\u00e9 q"); // composed where possible, else the mark is dropped
});

test("writer: text widths follow the AFM tables", () => {
  assert.ok(Math.abs(textWidth("Hello", "regular", 10) - 22.78) < 1e-9);
  assert.ok(Math.abs(textWidth("Hello", "bold", 10) - (722 + 556 + 278 + 278 + 611) / 100) < 1e-9);
  assert.equal(textWidth("Hello", "italic", 10), textWidth("Hello", "regular", 10));
  assert.equal(textWidth("abc", "mono", 10), 18);
  assert.equal(textWidth("", "regular", 10), 0);
});

test("writer: link annotations only for http, https and mailto", async () => {
  const links = ["https://example.com/a?b=(c)", "http://x.y", "mailto:a@b.c", "javascript:alert(1)", "file:///etc/passwd", "#page-abc", "data:text/html,x", " JAVASCRIPT:x", "https://ünï.example/ä"]
    .map((uri, i) => ({ x: 10, y: 10 + i * 12, w: 50, h: 10, uri }));
  const { s } = checkPdf(await buildPdf({ pages: [{ width: 200, height: 200, ops: [], links }] }, { compress: false }));
  const uris = [...s.matchAll(/\/URI \((.*?[^\\])\) >>/g)].map((m) => m[1]);
  assert.deepEqual(uris, ["https://example.com/a?b=\\(c\\)", "http://x.y", "mailto:a@b.c", "https://%C3%BCn%C3%AF.example/%C3%A4"]);
  assert.equal(safeUri("javascript:alert(1)"), null);
  assert.equal(safeUri("https://a\nb"), null);
});

test("writer: JPEG and PNG headers", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 20, 0, 30, 3, 1, 0x22, 0, 0, 0, 0]);
  assert.deepEqual(parseJpeg(jpeg), { width: 30, height: 20, components: 3 });
  assert.equal(parseJpeg(new Uint8Array([1, 2, 3])), null);
  assert.equal(parsePng(new Uint8Array(40)), null);
});

const opts = { paper: "A4", orientation: "portrait", margins: 20 };
const textOps = (doc) => doc.pages.flatMap((p, i) => p.ops.filter((o) => o.t === "text").map((o) => ({ ...o, page: i })));

test("layout: options mirror the export options", () => {
  const o = normOptions({ paper: "Letter", orientation: "auto", margin: { top: 5, right: 100, bottom: "x", left: 0 }, paperColor: "#112233" });
  assert.deepEqual(o.margin, { top: 5, right: 60, bottom: 20, left: 0 });
  assert.equal(o.orientation, "auto");
  assert.equal(normOptions({ paper: "B9", paperColor: "red;" }).paper, "A4");
  assert.equal(normOptions({ paperColor: null }).paperColor, null);
  const a4 = pageSize("A4", false);
  assert.ok(Math.abs(a4.width - 595.28) < 0.01 && Math.abs(a4.height - 841.89) < 0.01);
  assert.equal(pageSize("A4", true).width, a4.height);
});

test("layout: wrapped lines stay within the text width", () => {
  const L = new Layout(opts);
  const runs = L.runs("Some **bold** and *italic* text with `code` and averyveryveryverylongwordthatmustbebrokenbetweencharacterswhenitdoesnotfit ".repeat(5));
  for (const maxW of [30, 80, 200, 450]) {
    const lines = L.wrap(runs, maxW);
    assert.ok(lines.length > 1);
    for (const l of lines) {
      const w = l.frags.reduce((a, f) => Math.max(a, f.x + f.w), 0);
      assert.ok(w <= maxW + 0.01, `line ${w} > ${maxW}`);
    }
    // nothing is lost: every non-space character is drawn
    const drawn = lines.flatMap((l) => l.frags.map((f) => f.text)).join("").replace(/\s+/g, "");
    assert.equal(drawn, runs.map((r) => r.text).join("").replace(/\s+/g, ""));
  }
  assert.deepEqual(L.wrap(L.runs("a\nb"), 100).map((l) => l.frags.map((f) => f.text).join("")), ["a", "b"]);
});

test("layout: many paragraphs break onto pages, all inside the margins, with page numbers", () => {
  const L = new Layout({ ...opts, fileTitle: "Doc" });
  L.title("Doc");
  L.blocks(Array.from({ length: 200 }, (_, i) => newBlock("p", { text: `Paragraph ${i} ${"lorem ipsum ".repeat(12)}` })));
  const { doc } = L.finish();
  assert.ok(doc.pages.length > 5);
  const N = doc.pages.length;
  doc.pages.forEach((p, i) => {
    const ops = p.ops.filter((o) => o.t === "text");
    assert.ok(ops.some((o) => o.text === `${i + 1} / ${N}`), "page number");
    for (const o of ops.filter((o) => /^Paragraph|lorem/.test(o.text))) {
      assert.ok(o.y > L.H - L.bottom - 1 && o.y < L.H - L.top, `text inside the margins (${o.y})`);
      assert.ok(o.x >= L.left - 0.01 && o.x + textWidth(o.text, o.font, o.size) <= L.right + 0.01);
    }
  });
  // every paragraph is there, in order
  const firsts = textOps(doc).filter((o) => /^Paragraph \d+/.test(o.text)).map((o) => Number(/^Paragraph (\d+)/.exec(o.text)[1]));
  assert.deepEqual(firsts, Array.from({ length: 200 }, (_, i) => i));
});

test("layout: a table spanning pages repeats its header and splits very tall rows", () => {
  const L = new Layout(opts);
  const rows = Array.from({ length: 150 }, (_, i) => [`Row ${i}`, String(i), "word ".repeat(i === 70 ? 2500 : 3)]);
  L.dataTable({ columns: ["Name", "Number", "Notes"], rows });
  const { doc } = L.finish();
  assert.ok(doc.pages.length >= 4);
  doc.pages.forEach((p) => assert.ok(p.ops.some((o) => o.t === "text" && o.text === "Name"), "header on every page"));
  const names = textOps(doc).filter((o) => /^Row \d+$/.test(o.text)).map((o) => o.text);
  assert.deepEqual(names, rows.map((r) => r[0]));
  // the 2500-word cell is drawn in full across pages
  const words = textOps(doc).filter((o) => /word/.test(o.text)).reduce((a, o) => a + o.text.split(/\s+/).filter(Boolean).length, 0);
  assert.equal(words, 2500 + 149 * 3);
  for (const p of doc.pages) for (const o of p.ops) if (o.t === "text" && /^Row/.test(o.text)) assert.ok(o.y > L.H - L.bottom - 1);
});

test("layout: wide tables shrink the font, never clip", () => {
  const L = new Layout(opts);
  const columns = Array.from({ length: 30 }, (_, i) => `Column number ${i}`);
  L.dataTable({ columns, rows: [columns.map((c) => `${c} value`)] });
  const { doc, notes } = L.finish();
  assert.ok(notes.some((n) => /Small print/.test(n)));
  for (const o of textOps(doc)) assert.ok(o.x + textWidth(o.text, o.font, o.size) <= L.right + 0.01, "inside the right margin");
});

test("layout: links in text become annotations only for safe schemes", () => {
  const L = new Layout(opts);
  L.blocks([newBlock("p", { text: "[ok](https://a.b) [bad](javascript:alert(1)) [mail](mailto:x@y.z) [in](#page-abc) {{date:2024-01-02}}" })]);
  const { doc } = L.finish();
  assert.deepEqual(doc.pages[0].links.map((l) => l.uri), ["https://a.b", "mailto:x@y.z"]);
  assert.ok(textOps(doc).some((o) => o.text.includes("2024-01-02")));
});

test("layout: block types draw their parts", () => {
  const L = new Layout({ ...opts, paperColor: "#202020" });
  const tbl = newBlock("table", { rows: 2, cols: 2 });
  tbl.cells = [["H1", "H2"], ["a", "b"]];
  L.blocks([
    newBlock("todo", { text: "done", checked: true }), newBlock("todo", { text: "open" }),
    newBlock("numbered", { text: "one" }), newBlock("numbered", { text: "two" }),
    newBlock("callout", { text: "note", icon: "!" }), newBlock("code", { text: "a\n  b" }), newBlock("divider"), tbl,
    newBlock("image", { src: "data:image/webp;base64,AAAA", caption: "pic" }), newBlock("math", { text: "x^2" }),
    { id: "c1", type: "chart" }, { id: "g1", type: "graph" }, { id: "t1", type: "toggle", text: "tog", children: [newBlock("p", { text: "kid" })] }
  ]);
  const { doc, notes } = L.finish();
  const texts = textOps(doc).map((o) => o.text);
  for (const t of ["1.", "2.", "!", "note", "a", "  b", "H1", "kid", "x^2"]) assert.ok(texts.includes(t), t);
  assert.ok(texts.some((t) => t.startsWith("Image (WEBP)")));
  assert.ok(texts.some((t) => t.startsWith("Chart")));
  assert.ok(doc.pages[0].ops.some((o) => o.t === "poly"), "checkbox tick / toggle triangle");
  assert.deepEqual(doc.pages[0].ops[0], { t: "rect", x: 0, y: 0, w: L.W, h: L.H, fill: [32 / 255, 32 / 255, 32 / 255] }, "paper colour");
  assert.ok(notes.length >= 2);
});

// ---------- seeded fuzz ----------
const TYPES = ["p", "h1", "h2", "h3", "h4", "bullet", "numbered", "todo", "toggle", "quote", "callout", "code", "divider", "table", "columns", "image", "bookmark", "toc", "breadcrumb", "synced", "page", "pivot", "preview", "dbview", "graph", "flow", "math", "plot", "chart", "bogus"];
const PIECES = ["word", " ", "**b**", "*i*", "`c`", "~~s~~", "[l](https://x.y)", "[j](javascript:x)", "(", ")", "\\", "\n", "\t", "“q”", "é", "漢", "😀", "{{date:2024-02-03}}", "{{link:abc}}", "{{value:x|y|z}}", "{{", "averyveryveryverylongwordwithoutanyspacesatallforwrapping", "\u0000", "\u200b"];
function randomBlocks(r, depth = 0) {
  const n = Math.floor(r() * (depth ? 3 : 12));
  return Array.from({ length: n }, () => {
    const type = TYPES[Math.floor(r() * TYPES.length)];
    const text = Array.from({ length: Math.floor(r() * 30) }, () => PIECES[Math.floor(r() * PIECES.length)]).join("");
    const b = { id: `b${Math.floor(r() * 1e9)}`, type, text, checked: r() < 0.5 };
    if (type === "table") b.cells = Array.from({ length: 1 + Math.floor(r() * 30) }, () => Array.from({ length: 1 + Math.floor(r() * 8) }, () => text.slice(0, Math.floor(r() * text.length))));
    if (type === "image") b.src = r() < 0.5 ? "data:image/jpeg;base64,/9j/AAAA" : "https://x.y/a.png";
    if (type === "bookmark") b.url = r() < 0.5 ? "https://x.y" : "javascript:alert(1)";
    if (r() < 0.3 && depth < 4) b.children = randomBlocks(r, depth + 1);
    if (type === "columns") b.children = [{ id: "col", type: "column", children: randomBlocks(r, depth + 1) }];
    if (r() < 0.05) b.text = null;
    return b;
  });
}
test("fuzz: random block trees lay out and serialise to a valid PDF", async () => {
  const seed = seedFor("pdf-fuzz");
  const r = rng(seed).next;
  for (let c = 0; c < 25 * RUNS; c++) {
    try {
      const L = new Layout({ paper: ["A4", "A5", "Letter", "Legal"][c % 4], orientation: c % 3 ? "portrait" : "landscape", margins: Math.floor(r() * 60), paperColor: r() < 0.5 ? "#ffffff" : "#000000", fileTitle: "F(u)z\\z" });
      L.title(PIECES.join(""));
      L.blocks(randomBlocks(r), { resolve: (n) => (n.kind === "link" ? "Linked (page)" : null) });
      const { doc } = L.finish();
      const bytes = await buildPdf(doc, { compress: c % 2 === 0 });
      checkPdf(bytes);
      for (const p of doc.pages) for (const l of p.links) assert.ok(/^(https?:|mailto:)/.test(l.uri));
    } catch (e) {
      e.message = `[fuzz seed=${seed} case=${c}] ${e.message}`;
      throw e;
    }
  }
});

// ---------- export.js with a workspace ----------
async function sampleWorkspace() {
  const ws = createWorkspace(createMemoryAdapter());
  const db = await ws.createPage({ type: "database", title: "Tasks" });
  db.columns.push({ id: "st", name: "status", label: "Status", type: "text", config: {} }, { id: "pt", name: "points", label: "Points", type: "number", config: {} });
  db.views = [{ id: "v1", name: "Big", type: "table", hidden: ["st"], filter: { op: "and", rules: [{ col: "pt", op: "gt", value: 10 }] }, sorts: [{ col: "pt", dir: "desc" }] }];
  await ws.savePage(db);
  for (let i = 0; i < 40; i++) await ws.createRow(db, { [db.columns[0].id]: `Task ${i}`, st: i % 2 ? "Done" : "Open", pt: i });
  const doc = await ws.createPage({ type: "doc", title: "Notes (draft)" });
  doc.blocks = [newBlock("h1", { text: "Intro" }), newBlock("p", { text: `See {{link:${db.id}}} and **bold** [site](https://example.com)` }), { id: "dv", type: "dbview", sourceId: db.id, viewId: "v1" }];
  await ws.savePage(doc);
  return { ws, db, doc };
}
test("export: pdfForPage renders a doc page with resolved links and a view table", async () => {
  const { ws, db, doc } = await sampleWorkspace();
  const notes = [];
  const bytes = await pdfForPage(ws, doc.id, { ...opts, compress: false, notes });
  const { s, pages } = checkPdf(bytes);
  assert.ok(pages >= 1);
  assert.ok(s.includes("(Notes \\(draft\\)) Tj"));
  assert.ok(s.includes("(Tasks) Tj"), "page link resolved to its title");
  assert.ok(s.includes("/URI (https://example.com)"));
  const { doc: d } = await layoutPage(ws, doc.id, opts);
  const texts = textOps(d).map((o) => o.text);
  assert.ok(texts.includes("Task 39") && !texts.includes("Task 5") && !texts.includes("Status"), "the view's filter and hidden column");
  assert.ok(checkPdf(await pdfForPage(ws, doc.id, opts)).pages >= 1, "compressed");
  void db;
});
test("export: pdfForPage on a row page shows title, properties and body", async () => {
  const { ws, db } = await sampleWorkspace();
  const row = (await ws.listRows(db.id))[3];
  row.blocks = [newBlock("p", { text: "Row body" })];
  await ws.saveRow(row);
  const { doc } = await layoutPage(ws, row.id, opts);
  const texts = textOps(doc).map((o) => o.text);
  for (const t of ["Task 3", "Status", "Done", "Points", "3", "Row body"]) assert.ok(texts.includes(t), t);
  checkPdf(await pdfForPage(ws, row.id, opts));
  await assert.rejects(pdfForPage(ws, "nope", opts), /not found/);
});
test("export: pdfForDatabase uses the view, column labels and CSV cell text", async () => {
  const { ws, db } = await sampleWorkspace();
  const all = await layoutDatabase(ws, db.id, null, opts);
  const t1 = textOps(all.doc).map((o) => o.text);
  assert.ok(t1.includes("Name") && t1.includes("Status") && t1.includes("40 rows"));
  const v = await layoutDatabase(ws, db.id, "v1", opts);
  const t2 = textOps(v.doc).map((o) => o.text);
  assert.ok(!t2.includes("Status") && t2.includes("View: Big · 29 rows"));
  const order = t2.filter((t) => /^Task \d+$/.test(t));
  assert.deepEqual(order, Array.from({ length: 29 }, (_, i) => `Task ${39 - i}`));
  // auto orientation turns a wide table to landscape
  const wide = await ws.createPage({ type: "database", title: "Wide" });
  for (let i = 0; i < 9; i++) wide.columns.push({ id: `w${i}`, name: `col_${i}`, label: `A rather long column label ${i}`, type: "text", config: {} });
  await ws.savePage(wide);
  await ws.createRow(wide, Object.fromEntries(wide.columns.map((c) => [c.id, "some fairly long cell text here"])));
  const auto = await layoutDatabase(ws, wide.id, null, { ...opts, orientation: "auto" });
  assert.ok(auto.doc.pages[0].width > auto.doc.pages[0].height);
  const port = await layoutDatabase(ws, wide.id, null, opts);
  assert.ok(port.doc.pages[0].width < port.doc.pages[0].height);
  checkPdf(await pdfForDatabase(ws, db.id, "v1", { ...opts, paperColor: "#fdf6e3" }));
  // pdfForPage on a database id exports the database
  checkPdf(await pdfForPage(ws, db.id, opts));
});

test("raster: reports that image export is not available without a canvas", async () => {
  assert.equal(rasterAvailable(), false);
  await assert.rejects(renderPages({ pages: [{ width: 100, height: 100, ops: [] }] }), /isn't available/);
  const { ws, doc } = await sampleWorkspace();
  await assert.rejects(imagesForPage(ws, doc.id, opts), /isn't available/);
});
