// duplicatePropIds (pageProps.js): page properties clash with each other, shared ones with each other, never across.
import { test } from "node:test";
import assert from "node:assert/strict";
import { duplicatePropIds, cleanProp } from "../../source/app/js/pageProps.js";

const P = (id, name, wide = false) => ({ id, name, type: "text", ...(wide ? { repoWide: true } : {}) });

test("two or more page properties with the same name (any case, spaces trimmed) are all flagged", () => {
  assert.deepEqual([...duplicatePropIds([P("a", "Date"), P("b", " date "), P("c", "DATE"), P("d", "User")])].sort(), ["a", "b", "c"]);
});
test("a page property named like a shared one is not flagged; two shared ones are", () => {
  assert.deepEqual([...duplicatePropIds([P("a", "date", true), P("b", "Date")])], []);
  assert.deepEqual([...duplicatePropIds([P("a", "date", true), P("b", "Date", true), P("c", "date")])].sort(), ["a", "b"]);
});
test("bad input gives an empty set", () => {
  assert.equal(duplicatePropIds(null).size, 0);
  assert.equal(duplicatePropIds([null, 5, "x"]).size, 0);
});
test("property icons: kept with a clean colour; junk dropped", () => {
  const c = cleanProp({ name: "Mood", type: "text", icon: "smile", iconColor: 240 });
  assert.equal(c.icon, "smile");
  assert.equal(c.iconColor, 240);
  const d = cleanProp({ name: "Mood", type: "text", icon: 5, iconColor: 240 });
  assert.equal(d.icon, undefined);
  assert.equal(d.iconColor, undefined);
  assert.equal(cleanProp({ name: "M", type: "text", icon: "x", iconColor: "nope" }).iconColor, undefined);
});

test("property labels: trimmed, kept when different from the name, shown by propLabel", async () => {
  const { propLabel } = await import("../../source/app/js/pageProps.js");
  const a = cleanProp({ name: "due", label: "  Due date ", type: "date" });
  assert.equal(a.label, "Due date");
  assert.equal(propLabel(a), "Due date");
  const b = cleanProp({ name: "due", label: "due", type: "date" });
  assert.equal(b.label, undefined);
  assert.equal(propLabel(b), "due");
  assert.equal(cleanProp({ name: "x", label: 7, type: "text" }).label, undefined);
});
