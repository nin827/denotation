import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeOptions, fileName, inkFor, printCss, sanitizeStore, withPreset, withoutPreset, loadStore, saveStore, DEFAULTS, PAPER } from "../../source/app/js/exportOpts.js";

test("sanitizeOptions: defaults for junk, clamps margins, keeps valid values", () => {
  assert.deepEqual(sanitizeOptions(null), { ...DEFAULTS, margin: { ...DEFAULTS.margin }, md: { ...DEFAULTS.md }, csv: { ...DEFAULTS.csv }, custom: { pages: "md", dbs: ["csv"] }, png: { ...DEFAULTS.png } });
  const o = sanitizeOptions({ format: "csv", paper: "Letter", orientation: "landscape", paperColor: "#FFF8E1", margin: { top: -5, right: 999, bottom: "12.34", left: "x" }, md: { frontMatter: true }, csv: { delimiter: ";", bom: false, structured: "raw", ids: true }, evil: 1 });
  assert.deepEqual(o, { format: "csv", name: "{title}", paper: "Letter", orientation: "landscape", paperColor: "#fff8e1", margin: { top: 0, right: 60, bottom: 12.3, left: 20, unit: "mm" }, md: { frontMatter: true }, custom: { pages: "md", dbs: ["csv"] }, png: { scale: 2, jpeg: false, quality: 85 }, csv: { delimiter: ";", bom: false, structured: "raw", ids: true } });
  assert.equal(sanitizeOptions({ paper: "Nope", format: "exe", paperColor: "red", csv: { delimiter: "|" } }).paper, "A4");
  assert.equal(sanitizeOptions({ paperColor: "url(x)" }).paperColor, "#ffffff");
});
test("fileName: template tokens, unsafe characters, reserved names, extension", () => {
  const d = new Date(2026, 10, 29, 9, 5);
  assert.equal(fileName({ format: "pdf", name: "{title}" }, "My: Notes/1", d), "My Notes 1.pdf");
  assert.equal(fileName({ format: "md", name: "{date} {title}" }, "A", d), "2026-11-29 A.md");
  assert.equal(fileName({ format: "csv", name: "{title}-{time}" }, "Sales", d), "Sales-0905.csv");
  assert.equal(fileName({ format: "pdf", name: "CON" }, "x", d), "_CON.pdf");
  assert.equal(fileName({ format: "pdf", name: "{title}" }, "", d), "Untitled.pdf");
  assert.equal(fileName({ format: "pdf", name: "..." }, "x", d), "_Untitled.pdf");
});
test("printCss and inkFor", () => {
  assert.equal(inkFor("#ffffff"), "#1f2530");
  assert.equal(inkFor("#101418"), "#e6e9ee");
  const css = printCss({ paper: "A5", orientation: "landscape", paperColor: "#101418", margin: { top: 5, right: 6, bottom: 7, left: 8 } });
  assert.match(css, /size: A5 landscape; margin: 5mm 6mm 7mm 8mm/);
  assert.match(css, /--text: #e6e9ee/);
});
test("presets: add, replace by name, remove, persist, corrupt storage", () => {
  let s = sanitizeStore(null);
  s = withPreset(s, "  Letter dark ", { paper: "Letter", paperColor: "#101418" }, { unlink: true });
  s = withPreset(s, "Plain", {});
  s = withPreset(s, "letter DARK", { paper: "A3" }, { unlink: true });
  assert.deepEqual(s.presets.map((p) => [p.name, p.options.paper]), [["Plain", "A4"], ["letter DARK", "A3"]]);
  assert.equal(withPreset(s, "   ", {}), s);
  assert.equal(withoutPreset(s, s.presets[0].id).presets.length, 1);
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(saveStore({ ...s, last: { format: "md", name: "{date}" } }, storage), true);
  const back = loadStore(storage);
  assert.equal(back.last.format, "md");
  assert.equal(back.presets.length, 2);
  mem.set("denotion:export", "{not json");
  assert.deepEqual(loadStore(storage).presets, []);
  assert.deepEqual(sanitizeStore({ presets: [1, { name: "" }, { name: "ok", options: "x", id: "../bad" }] }).presets.map((p) => p.name), ["ok"]);
  assert.equal(saveStore(s, { setItem() { throw new Error("full"); } }), false);
});

test("margins: units convert, clean and print as given", async () => {
  const { toMm, fromMm, parseMargin, convertMargin, sanitizeMargin, marginMm } = await import("../../source/app/js/exportOpts.js");
  assert.equal(toMm(1, "in"), 25.4);
  assert.ok(Math.abs(toMm(96, "px") - 25.4) < 1e-9);
  assert.equal(fromMm(25.4, "in"), 1);
  assert.equal(fromMm(20, "px"), 76);
  assert.equal(fromMm(12.34, "mm"), 12.3);
  assert.equal(parseMargin("0.5in", "mm"), 12.7);
  assert.equal(parseMargin("12px", "mm"), 3.2);
  assert.equal(parseMargin("7", "in"), 7);
  assert.equal(parseMargin("1,5 mm", "in"), 0.06);
  assert.equal(parseMargin("abc", "mm"), null);
  assert.deepEqual(convertMargin({ top: 25.4, right: 20, bottom: 0, left: 10, unit: "mm" }, "in"), { top: 1, right: 0.79, bottom: 0, left: 0.39, unit: "in" });
  assert.deepEqual(convertMargin({ top: 1, right: 1, bottom: 1, left: 1, unit: "in" }, "px"), { top: 96, right: 96, bottom: 96, left: 96, unit: "px" });
  assert.deepEqual(sanitizeMargin({ top: 5 }), { top: 5, right: 20, bottom: 20, left: 20, unit: "mm" }); // no unit: millimetres
  assert.deepEqual(sanitizeMargin({ top: 99, right: "0.5in", unit: "in", bottom: -1 }), { top: 2.36, right: 0.5, bottom: 0, left: 0.79, unit: "in" });
  assert.equal(sanitizeMargin({ unit: "furlong" }).unit, "mm");
  assert.ok(Math.abs(marginMm({ top: 1, right: 1, bottom: 1, left: 1, unit: "in" }).left - 25.4) < 1e-9);
  assert.match(printCss({ margin: { top: 1, right: 2, bottom: 2.3, left: 0, unit: "in" } }), /margin: 1in 2in 2.3in 0in;/);
  assert.match(printCss({ margin: { top: 10, right: 10, bottom: 10, left: 10, unit: "px" } }), /margin: 10px 10px 10px 10px;/);
});
