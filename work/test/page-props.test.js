import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanProps, cleanProp, cleanValue, convertProp, propText, propsFromRow, valuesFromProps, frontMatter, propsFromFrontMatter, newProp, safeUrl, PROPS_MAX
} from "../../source/app/js/pageProps.js";
import { toPropName } from "../../source/app/js/propNames.js";

test("cleanProps keeps good props, fixes bad ones, never throws", () => {
  const out = cleanProps([
    { id: "a", name: "  Status ", type: "select", options: ["Draft", "Done", "Draft", ""], value: "Draft" },
    { id: "a", name: "", type: "nope", value: { x: 1 } },
    null, 7, "x",
    { id: "n", name: "Count", type: "number", value: "12.5" },
    { id: "d", name: "Due", type: "date", value: "2026-02-30" },
    { id: "m", name: "Tags", type: "multi", options: ["a"], value: ["a", "b", "a"] },
    { id: "u", name: "Link", type: "url", value: "javascript:alert(1)" },
    { id: "p", name: "Ref", type: "page", value: "bad id!" },
    { id: "c", name: "Done", type: "checkbox", value: "true" }
  ]);
  assert.equal(out.length, 8);
  assert.deepEqual(out[0], { id: "a", name: "Status", type: "select", options: ["Draft", "Done"], value: "Draft" });
  assert.equal(out[1].type, "text");
  assert.equal(out[1].name, "property", "an empty name gets a valid fallback");
  assert.notEqual(out[1].id, "a", "duplicate ids get a fresh one");
  assert.equal(out[1].value, '{"x":1}');
  assert.equal(out[2].value, 12.5);
  assert.equal(out[3].value, null, "invalid date dropped");
  assert.deepEqual(out[4].options, ["a", "b"], "a value without an option becomes an option");
  assert.deepEqual(out[4].value, ["a", "b"]);
  assert.equal(out[5].value, "", "unsafe URL scheme dropped");
  assert.equal(out[6].value, null);
  assert.equal(out[7].value, true);
  assert.deepEqual(cleanProps("nope"), []);
  assert.equal(cleanProps(Array.from({ length: 80 }, (_, i) => ({ name: `p${i}` }))).length, PROPS_MAX);
});

test("seeded fuzz: cleanProp always yields a valid property", () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pool = [null, undefined, "", "x", 0, 1, -3.5, true, false, [], ["a"], {}, { a: 1 }, "2026-01-05", "https://x.y", NaN];
  const types = ["text", "number", "date", "select", "multi", "checkbox", "url", "page", "bogus", null];
  for (let i = 0; i < 500; i++) {
    const p = cleanProp({ id: rnd() < 0.5 ? "ok-id" : pool[Math.floor(rnd() * pool.length)], name: pool[Math.floor(rnd() * pool.length)], type: types[Math.floor(rnd() * types.length)], value: pool[Math.floor(rnd() * pool.length)], options: rnd() < 0.5 ? ["a", "x"] : pool[Math.floor(rnd() * pool.length)] });
    assert.ok(p && typeof p.id === "string" && typeof p.name === "string" && p.name.length);
    assert.deepEqual(cleanProp(p), p, "cleaning is idempotent");
  }
});

test("convert, text, safe URLs", () => {
  const t = newProp("Tags", "text");
  t.value = "red, blue";
  const m = convertProp(t, "multi");
  assert.deepEqual(m.value, ["red", "blue"]);
  assert.deepEqual(m.options, ["red", "blue"]);
  assert.equal(propText(m), "red, blue");
  assert.equal(convertProp(m, "text").value, "red, blue");
  assert.equal(convertProp({ ...t, value: "yes" }, "checkbox").value, true);
  assert.equal(propText({ type: "page", value: "abc" }, (id) => `T-${id}`), "T-abc");
  assert.equal(safeUrl("mailto:a@b.c"), "mailto:a@b.c");
  assert.equal(safeUrl("data:text/html,x"), "");
  assert.equal(safeUrl("notes/page.md"), "notes/page.md");
  assert.equal(cleanValue("number", "abc"), null);
});

test("row values -> properties, and template properties -> row values", () => {
  const cols = [
    { id: "n", name: "Name", type: "text" },
    { id: "s", name: "Status", type: "select", config: { options: ["Open", "Done"] } },
    { id: "q", name: "Qty", type: "number" },
    { id: "t", name: "Tags", type: "array", config: { itemType: "text" } },
    { id: "f", name: "Twice", type: "formula" }
  ];
  const row = { values: { n: "Milk", s: "Open", q: 2, t: ["a", "b"], f: 4 } };
  const props = propsFromRow(cols, row, (c, v) => (Array.isArray(v) ? v.join("|") : String(v)));
  // names are lower-case identifiers from the column names; what the column shows is the label
  assert.deepEqual(props.map((p) => [p.name, p.type, p.value]), [["status", "select", "Open"], ["qty", "number", 2], ["tags", "text", "a|b"], ["twice", "text", "4"]]);
  assert.deepEqual(props.map((p) => p.label), ["Status", "Qty", "Tags", "Twice"]);
  const labelled = propsFromRow([{ id: "n", name: "name", type: "text" }, { id: "u", name: "unit_price", label: "Unit price", type: "number" }, { id: "x", name: "Unit price", type: "number" }], { values: { u: 3, x: 4 } });
  assert.deepEqual(labelled.map((p) => [p.name, p.label, p.value]), [["unit_price", "Unit price", 3], ["unit_price_2", "Unit price", 4]]);
  const vals = valuesFromProps(cols, [{ name: "status", type: "select", value: "Done" }, { name: "Name", type: "text", value: "Eggs" }, { name: "Twice", type: "number", value: 9 }]);
  assert.deepEqual(vals, { n: "Eggs", s: "Done" });
  // a template property's label also matches a column name or label
  assert.deepEqual(valuesFromProps(cols, [{ name: "qty_2", label: "Qty", type: "number", value: 5 }]), { q: 5 });
});

test("front matter round trip", () => {
  const props = cleanProps([
    { name: "Status", type: "select", options: ["Draft"], value: "Draft" },
    { name: "Due date", type: "date", value: "2026-03-01" },
    { name: "Count", type: "number", value: 3 },
    { name: "Done", type: "checkbox", value: false },
    { name: "Tags", type: "multi", options: ["a b", "c"], value: ["a b", "c"] },
    { name: "Note", type: "text", value: "has: colon" },
    { name: "Site", type: "url", value: "https://example.com/x" },
    { name: "Empty", type: "text", value: "" }
  ]);
  const fm = frontMatter("My page", props);
  assert.match(fm, /^title: "My page"\n/);
  assert.match(fm, /Note: "has: colon"/);
  const back = propsFromFrontMatter(fm);
  // free-text keys become property names (lower-case identifiers) with the key as the label
  assert.deepEqual(back.map((p) => [p.name, p.type, p.value]), [
    ["status", "text", "Draft"], ["due_date", "date", "2026-03-01"], ["count", "number", 3], ["done", "checkbox", false],
    ["tags", "multi", ["a b", "c"]], ["note", "text", "has: colon"], ["site", "url", "https://example.com/x"], ["empty", "text", ""]
  ]);
  assert.deepEqual(back.map((p) => p.label), ["Status", "Due date", "Count", "Done", "Tags", "Note", "Site", "Empty"]);
  // unique within one file; a valid key stays as it is
  const two = propsFromFrontMatter('Due date: 1\ndue_date: 2\n"日付": x\nok_name: 3');
  assert.deepEqual(two.map((p) => [p.name, p.label ?? null]), [["due_date", "Due date"], ["due_date_2", "due_date"], [toPropName("日付"), "日付"], ["ok_name", null]]);
});
