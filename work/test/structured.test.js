import test from "node:test";
import assert from "node:assert/strict";
import { cleanConfig, configProblem, splitItems, parseText, fromText, textOf, validateStructured, skeleton, addLine, summaryStructured, segments, setTermProvider } from "../../source/app/js/structured.js";

const cfg = { lines: [
  { id: "thing", header: "Thing", required: true, sep: "|", item: { type: "text" }, unique: true, maxItems: 4 },
  { id: "size", header: "Size", repeat: true, sep: ",", item: { type: "int", min: 1, max: 99 } },
  { id: "tag", header: "Tag", sep: "|", commaInItem: false, item: { type: "choice", options: ["red", "blue"] } },
  { id: "who", header: "Who", sep: ";", item: { type: "term", category: "People" } }
] };

test("cleanConfig fills defaults and drops junk; configProblem names the first problem", () => {
  const c = cleanConfig({ lines: [{ header: " A:b ", sep: "ab\\", item: { type: "nope" } }, "x", { header: "B", item: { type: "number", min: "1" } }], extra: 1 });
  assert.deepEqual(c.lines.map((l) => [l.id, l.header, l.sep, l.item.type, l.required, l.repeat, l.commaInItem]), [["l1", "A:b", "|", "text", false, false, true], ["l2", "B", "|", "number", false, false, true]]);
  assert.equal(c.extra, false);
  assert.match(configProblem({ lines: [] }), /at least one/);
  assert.match(configProblem({ lines: [{ header: "" }] }), /header/);
  assert.match(configProblem({ lines: [{ header: "A" }, { header: "a" }] }), /twice/);
  assert.match(configProblem({ lines: [{ header: "A", item: { type: "choice" } }] }), /choices/);
  assert.match(configProblem({ lines: [{ header: "A", item: { type: "int", min: 5, max: 1 } }] }), /minimum/);
  assert.equal(configProblem(cfg), null);
});
test("splitItems: separators, escapes, tokens", () => {
  assert.deepEqual(splitItems("Apple. | Bee. | Cow.", "|"), ["Apple.", "Bee.", "Cow."]);
  assert.deepEqual(splitItems("a\\| b | c", "|"), ["a| b", "c"]);
  assert.deepEqual(splitItems("{{term:t1}} | x", "|"), ["{{term:t1}}", "x"]);
  assert.deepEqual(splitItems("1, 2,3", ","), ["1", "2", "3"]);
  assert.deepEqual(splitItems("", "|"), [""]);
});
test("parseText: headers, bold headers, header ends, required, repeat, unique, limits, items", () => {
  const ok = parseText("Thing: Apple. | Bee. | Cow.\nSize: 3, 10\nSize: 7", cfg);
  assert.deepEqual(ok.issues, []);
  assert.deepEqual(ok.lines.map((l) => [l.header, l.items.length]), [["Thing", 3], ["Size", 2], ["Size", 1]]);
  assert.deepEqual(parseText("**Thing**: a\n**Size:** 1\n  size : 2", cfg).issues.map((i) => i.message), []);
  const msgs = (t, o) => parseText(t, cfg, o).issues.map((i) => `${i.line}:${i.message}`);
  assert.deepEqual(msgs("Size: 3"), ["0:the line \"Thing:\" is required"]);
  assert.match(msgs("Thing: a\nThing: b")[0], /only appear once/);
  assert.match(msgs("Thing: a | A")[0], /appears twice/);
  assert.match(msgs("Thing: a | b | c | d | e")[0], /at most 4/);
  assert.match(msgs("Thing: a\nSize: 0, x, 2.5")[0], /below 1/);
  assert.match(msgs("Thing: a\nSize: x")[0], /not a number/);
  assert.match(msgs("Thing: a\nSize: 2.5")[0], /not a whole number/);
  assert.match(msgs("Thing: a\nTag: green")[0], /not one of/);
  assert.match(msgs("Thing: a\nOther: x")[0], /not a header/);
  assert.match(msgs("Thing: a\nno header")[0], /header and/);
  assert.match(msgs("Thing: a |  | b")[0], /empty item/);
  assert.equal(parseText("Thing: a\nOther: x", { ...cfg, extra: true }).issues.length, 0);
  // another header end
  const eq = { lines: [{ id: "a", header: "Target", hsep: "=", item: { type: "text" } }] };
  assert.deepEqual(parseText("Target = x | y\n**Target**= z", { ...eq, lines: [{ ...eq.lines[0], repeat: true }] }).issues, []);
  assert.match(parseText("Target: x", eq).issues[0].message, /not a header/);
});
test("values are stored by line id and term id, shown as text", () => {
  const terms = { t1: "Quartz", t2: "Opal" };
  setTermProvider({ text: (id) => terms[id] ?? null, find: (name) => Object.entries(terms).find(([, t]) => t.toLowerCase() === name.toLowerCase())?.[0] ?? null });
  const r = fromText("**Thing**: Apple. | Bee.\nSize: 3, 10\nWho: Quartz ; {{term:t2}}", cfg);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.value, [{ line: "thing", items: ["Apple.", "Bee."] }, { line: "size", items: [3, 10] }, { line: "who", items: ["t1", "t2"] }]);
  // text out: names for display, tokens for editing, bold or plain headers
  assert.equal(textOf(r.value, cfg), "**Thing**: Apple. | Bee.\n**Size**: 3, 10\n**Who**: Quartz; Opal");
  assert.equal(textOf(r.value, cfg, { bold: false }), "Thing: Apple. | Bee.\nSize: 3, 10\nWho: Quartz; Opal");
  assert.equal(textOf(r.value, cfg, { tokens: true, bold: false }).split("\n")[2], "Who: {{term:t1}}; {{term:t2}}");
  // renaming a header or a term leaves the data alone
  const renamed = { ...cfg, lines: cfg.lines.map((l) => (l.id === "thing" ? { ...l, header: "Item" } : l)) };
  assert.equal(textOf(r.value, renamed, { bold: false }).split("\n")[0], "Item: Apple. | Bee.");
  terms.t1 = "Rose quartz";
  assert.equal(textOf(r.value, cfg, { bold: false }).split("\n")[2], "Who: Rose quartz; Opal");
  // removing a line from the set-up flags the data instead of dropping it
  const gone = { ...cfg, lines: cfg.lines.filter((l) => l.id !== "size") };
  assert.equal(validateStructured(r.value, gone).ok, false);
  assert.equal(textOf(r.value, gone, { bold: false }).split("\n")[1], "?: 3 | 10");
  // validate: string (legacy, CSV) and array both give the stored form
  assert.deepEqual(validateStructured("thing: a|b", cfg), { ok: true, value: [{ line: "thing", items: ["a", "b"] }] });
  assert.deepEqual(validateStructured(r.value, cfg), { ok: true, value: r.value });
  assert.deepEqual(validateStructured("", cfg), { ok: true, value: [] });
  assert.deepEqual(validateStructured([], cfg), { ok: true, value: [] });
  assert.equal(validateStructured(5, cfg).ok, false);
  assert.equal(validateStructured([{ nope: 1 }], cfg).ok, false);
  assert.equal(validateStructured("Thing: a\nWho: Unknown name", cfg).ok, false);
  assert.match(validateStructured(r.value, cfg, { terms: [{ id: "t1", category: "People" }] }).error, /does not exist/);
  assert.match(validateStructured([{ line: "thing", items: ["a"] }, { line: "who", items: ["t2"] }], cfg, { terms: [{ id: "t2", category: "Places" }] }).error, /category "People"/);
});
test("text round trip keeps separators inside items", () => {
  const v = [{ line: "thing", items: ["a | b", "c"] }];
  const text = textOf(v, cfg, { tokens: true });
  assert.equal(text, "**Thing**: a \\| b | c");
  assert.deepEqual(fromText(text, cfg).value, v);
});
test("skeleton, addLine, summary, segments", () => {
  assert.equal(skeleton(cfg), "**Thing**: ");
  assert.equal(skeleton({ ...cfg, bold: false }), "Thing: ");
  assert.equal(addLine("**Thing**: a", cfg, "size"), "**Thing**: a\n**Size**: ");
  assert.equal(addLine("", { ...cfg, bold: false }, "size"), "Size: ");
  const v = [{ line: "thing", items: ["Apple.", "Bee."] }, { line: "size", items: [3] }];
  assert.equal(summaryStructured(v, cfg), "Thing: Apple. | Bee.; Size: 3");
  assert.deepEqual(segments(v, cfg, { max: 99 }).filter((s) => s.bold).map((s) => s.text), ["Thing:", "Size:"]);
  assert.deepEqual(segments(v, { ...cfg, bold: false }, { max: 99 }).filter((s) => s.bold), []);
  assert.equal(summaryStructured(v, cfg, 10), "Thing: Ap\u2026");
  assert.equal(summaryStructured("legacy text", cfg), "legacy text");
});
test("parseText never throws on random text", () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const alphabet = ["Thing", "Size", ":", "|", ",", ";", "\n", "\\", "{{term:t1}}", "{{", " ", "1", "x", "**", "="];
  for (let n = 0; n < 500; n++) {
    const s = Array.from({ length: 1 + Math.floor(rnd() * 25) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join("");
    const r = fromText(s, cfg, { terms: [] });
    assert.ok(Array.isArray(r.value) && Array.isArray(r.issues));
    textOf(r.value, cfg, { tokens: true });
    summaryStructured(r.value, cfg);
    validateStructured(s, cfg);
  }
});

import { rawOf } from "../../source/app/js/structured.js";
import { databaseToCsv } from "../../source/app/js/csv.js";
test("raw export: stored form with ids, or natural names; CSV option", () => {
  setTermProvider({ text: (id) => ({ t1: "Quartz" })[id] ?? null, find: () => null });
  const v = [{ line: "thing", items: ["Apple."] }, { line: "who", items: ["t1"] }];
  assert.equal(rawOf(v, cfg, { ids: true }), JSON.stringify(v));
  assert.equal(rawOf(v, cfg), JSON.stringify([{ line: "Thing", items: ["Apple."] }, { line: "Who", items: ["Quartz"] }]));
  assert.equal(rawOf([], cfg), "");
  assert.equal(rawOf("legacy", cfg), '"legacy"');
  const col = { id: "s", name: "S", type: "structured", config: cfg };
  const rows = [{ id: "r", values: { s: v } }];
  assert.match(databaseToCsv([col], rows), /Thing: Apple\./);
  assert.match(databaseToCsv([col], rows, ",", { structuredRaw: true }), /"\[\{""line"":""Thing""/);
  assert.match(databaseToCsv([col], rows, ",", { structuredRaw: true, structuredIds: true }), /""line"":""thing""/);
});

import { blockView } from "../../source/app/js/structured.js";
const bcfg = {
  fields: [
    { id: "x", name: "X", item: { type: "text" }, required: true },
    { id: "cust", name: "Customer", item: { type: "term", category: "People" } },
    { id: "y", name: "Y", item: { type: "int", min: 1, max: 9 } }
  ],
  lines: [
    { id: "issue", header: "Issue", fields: ["x", "cust", "y"], extend: true, sep: "|" },
    { id: "bug", header: "Bug", fields: ["y", "x"], sep: "|" } // shares X and Y with Issue; the line lists them in library order
  ]
};
test("block lines: shared fields, positions, (Extend), required", () => {
  setTermProvider({ text: (id) => ({ t1: "Ann" })[id] ?? null, find: (n) => (n.toLowerCase() === "ann" ? "t1" : null) });
  const c = cleanConfig(bcfg);
  assert.deepEqual(c.lines[1].fields, ["x", "y"]); // library order, shared with the first line
  assert.equal(c.lines[1].extend, false);
  const r = fromText("Issue: Login fails | Ann | 3 | note a | note b\nBug: Crash | 2", bcfg);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.value, [
    { line: "issue", fields: { x: "Login fails", cust: "t1", y: 3 }, extra: ["note a", "note b"] },
    { line: "bug", fields: { x: "Crash", y: 2 }, extra: [] }
  ]);
  const msgs = (t) => parseText(t, bcfg).issues.map((i) => i.message);
  assert.match(msgs("Issue: | Ann")[0], /"X" is required/);
  assert.match(msgs("Issue: a | Nobody")[0], /Customer: .*not a Term/);
  assert.match(msgs("Issue: a | | 12")[0], /Y: .*above 9/);
  assert.match(msgs("Bug: a | 1 | extra")[0], /only 2 fields; turn on \(Extend\)/);
  assert.deepEqual(msgs("Issue: a"), []);                    // later fields may be left out
  assert.deepEqual(msgs("Issue: a | | 4"), []);              // an empty middle field is fine unless required
  assert.match(msgs("Issue: a | | 4 | ")[0], /empty item/);  // an empty (Extend) item is not
  // text out: fields in order, empty slots kept only when something follows
  assert.equal(textOf(r.value, bcfg, { bold: false }), "Issue: Login fails | Ann | 3 | note a | note b\nBug: Crash | 2");
  assert.equal(textOf([{ line: "issue", fields: { x: "a", y: 4 }, extra: [] }], bcfg, { bold: false }), "Issue: a |  | 4");
  assert.equal(textOf([{ line: "issue", fields: { x: "a" }, extra: [] }], bcfg, { bold: false }), "Issue: a");
  // field renames and reordering in the library keep the data (values are keyed by field id)
  const renamed = { ...bcfg, fields: [bcfg.fields[2], bcfg.fields[0], { ...bcfg.fields[1], name: "Client" }] };
  assert.deepEqual(cleanConfig(renamed).lines[0].fields, ["y", "x", "cust"].filter((id) => cleanConfig(renamed).fields.some((f) => f.id === id)).sort((a, b) => cleanConfig(renamed).fields.findIndex((f) => f.id === a) - cleanConfig(renamed).fields.findIndex((f) => f.id === b)));
  assert.equal(textOf(r.value, renamed, { bold: false }).split("\n")[0], "Issue: 3 | Login fails | Ann | note a | note b");
  // validate: stored form round-trips, text form is read into it
  assert.deepEqual(validateStructured(r.value, bcfg), { ok: true, value: r.value });
  assert.deepEqual(validateStructured("Issue: Crash | Ann", bcfg).value, [{ line: "issue", fields: { x: "Crash", cust: "t1" }, extra: [] }]);
  // views and exports
  assert.deepEqual(blockView(r.value, bcfg).map((b) => [b.header, b.fields.map((f) => `${f.name}=${f.text}`), b.extra]), [
    ["Issue", ["X=Login fails", "Customer=Ann", "Y=3"], ["note a", "note b"]],
    ["Bug", ["X=Crash", "Y=2"], []]
  ]);
  assert.equal(rawOf(r.value, bcfg, { ids: true }), JSON.stringify(r.value));
  assert.deepEqual(JSON.parse(rawOf(r.value, bcfg))[0], { line: "Issue", fields: { X: "Login fails", Customer: "Ann", Y: 3 }, extra: ["note a", "note b"] });
  assert.equal(summaryStructured(r.value, bcfg, 99), "Issue: Login fails | Ann | 3 | note a | note b; Bug: Crash | 2");
  // config checks
  assert.match(configProblem({ ...bcfg, fields: [{ id: "x", name: "" }] }), /needs a name/);
  assert.match(configProblem({ ...bcfg, fields: [{ id: "x", name: "A" }, { id: "y", name: "a" }] }), /used twice/);
  // a line that stops using fields keeps its stored data readable (positional)
  const plain = { lines: [{ id: "issue", header: "Issue", sep: "|" }] };
  assert.equal(textOf(r.value.slice(0, 1), plain, { bold: false }), "Issue: Login fails | t1 | 3 | note a | note b");
});

test('textOf tokens "auto": a Term by name when the name is unambiguous, else its token', () => {
  const names = { t1: "Ann", t2: "Dup", t3: "Dup" };
  setTermProvider({ text: (id) => names[id] ?? null, find: (n) => Object.entries(names).find(([, t]) => t === n)?.[0] ?? null });
  const v = [{ line: "who", items: ["t1", "t2", "t3"] }];
  assert.equal(textOf(v, cfg, { tokens: "auto", bold: false }), "Who: Ann; Dup; {{term:t3}}"); // the name "Dup" finds t2 first, so only t3 needs its token
  assert.equal(textOf(v, cfg, { tokens: true, bold: false }), "Who: {{term:t1}}; {{term:t2}}; {{term:t3}}");
});

test("Term items report their ids in summaries and previews; render defaults to formatted", () => {
  setTermProvider({ text: (id) => ({ t1: "Ann" })[id] ?? null, find: () => null });
  assert.equal(cleanConfig(bcfg).render, "formatted");
  assert.equal(cleanConfig({ ...bcfg, render: "plain" }).render, "plain");
  assert.equal(cleanConfig({ ...bcfg, render: "weird" }).render, "formatted");
  const v = [{ line: "issue", fields: { x: "Login", cust: "t1", y: 3 }, extra: ["more"] }];
  const parts = segments(v, bcfg, { max: 99 });
  assert.deepEqual(parts.filter((p) => p.term), [{ bold: false, text: "Ann", term: "t1" }]);
  assert.equal(parts.map((p) => p.text).join(""), "Issue: Login | Ann | 3 | more");
  const view = blockView(v, bcfg);
  assert.deepEqual(view[0].fields.map((f) => [f.name, f.text, f.term]), [["X", "Login", null], ["Customer", "Ann", "t1"], ["Y", "3", null]]);
});

test("unknown lines keep separators unescaped: text -> value -> text is stable", async () => {
  const { fromText, textOf } = await import("../../source/app/js/structured.js");
  const cfg = { extra: true, lines: [{ id: "req", header: "Require" }] };
  const src = "Target Ally/Self (Range 6.0D): A | B | C\nRequire: Cast 4.0s";
  let v = fromText(src, cfg).value;
  for (let i = 0; i < 3; i++) {
    const t = textOf(v, cfg, { tokens: true });
    assert.ok(!t.includes("\\|"), "no escape added on an unknown line");
    v = fromText(t, cfg).value;
  }
  assert.deepEqual(v[0], { line: null, header: "Target Ally/Self (Range 6.0D)", items: ["A | B | C"] });
});

// ---------- terms by abbreviation ----------
import { findTermByName } from "../../source/app/js/terms.js";
test("a term in text is recognised by its full name or abbreviation", () => {
  const list = [{ id: "t1", text: "Stun", abbr: "STN" }, { id: "t2", text: "Opal" }];
  const labels = { t1: "STN", t2: "Opal" };
  setTermProvider({ text: (id) => labels[id] ?? null, find: (name, category) => findTermByName(list, name, category) });
  const c = cleanConfig({ lines: [{ id: "who", header: "Who", item: { type: "term" } }] });
  for (const word of ["Stun", "stn", "STN", "opal"]) {
    const r = fromText(`Who: ${word}`, c);
    assert.deepEqual(r.issues, [], word);
    assert.equal(r.value[0].items[0], /^(opal)$/i.test(word) ? "t2" : "t1");
  }
  // shown with the repository's label, and written back by name when that name is unambiguous
  const v = [{ line: "who", items: ["t1", "t2"] }];
  assert.equal(textOf(v, c, { bold: false }), "Who: STN | Opal");
  assert.equal(textOf(v, c, { bold: false, tokens: "auto" }), "Who: STN | Opal");
});
