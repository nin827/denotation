// Benchmark of the pure paths for a large database. Usage: node work/tools/bench-large-db.mjs [rows=5000] [targetRows=2000]
// Nothing here touches the DOM; it times what opening and editing a big database does before and after rendering.
import { createWorkspace } from "../../source/app/js/workspace.js";
import { createStore } from "../../source/app/js/store.js";
import { visibleRows, groupRows, calculate } from "../../source/app/js/dbviews.js";
import { applyFormulas } from "../../source/app/js/formula.js";
import { applyRollups, loadRelated, indexRows, noteRow, rowTitle } from "../../source/app/js/relations.js";
import { clearTitles, titleEntry, relationTitles } from "../../source/app/js/relationIndex.js";
import { toText } from "../../source/app/js/dbviews.js";

const N = Number(process.argv[2] ?? 5000);
const M = Number(process.argv[3] ?? 2000);
const t = async (label, fn, reps = 1) => {
  const t0 = performance.now();
  let r;
  for (let i = 0; i < reps; i++) r = await fn();
  console.log(`${label.padEnd(46)} ${((performance.now() - t0) / reps).toFixed(1).padStart(9)} ms`);
  return r;
};
const ws = createWorkspace(await createStore({ adapter: "memory" }));
const tags = await ws.createPage({ type: "database", title: "Tags" });
const big = await ws.createPage({ type: "database", title: "Big" });
const tname = tags.columns[0].id;
const bname = big.columns[0].id;
const cols = [
  { id: "txt", name: "txt", type: "text", config: {} },
  { id: "n1", name: "n1", type: "number", config: {} },
  { id: "n2", name: "n2", type: "number", config: {} },
  { id: "sel", name: "sel", type: "select", config: { options: ["a", "b", "c", "d", "e"] } },
  { id: "dt", name: "dt", type: "date", config: {} },
  { id: "ck", name: "ck", type: "checkbox", config: {} },
  { id: "rel", name: "rel", type: "relation", config: { target: tags.id } },
  { id: "ru", name: "ru", type: "rollup", config: { relation: "rel", target: tname, fn: "count" } },
  { id: "f1", name: "f1", type: "formula", config: { expr: "[n1] * 2 + [n2]" } },
  { id: "f2", name: "f2", type: "formula", config: { expr: "IF([n1] > 500, \"hi\", \"lo\")" } }
];
big.columns.push(...cols);
await ws.savePage(big);
const rnd = (() => { let s = 7; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; })();
const tagRows = await ws.createRows(tags, Array.from({ length: M }, (_, i) => ({ [tname]: `Tag ${i}` })));
await t(`create ${N} rows (memory)`, () => ws.createRows(big, Array.from({ length: N }, (_, i) => ({
  [bname]: `Row ${i} ${Math.floor(rnd() * 1e6)}`, txt: "lorem ipsum ".repeat(3) + i, n1: Math.floor(rnd() * 1000), n2: Math.floor(rnd() * 50),
  sel: "abcde"[Math.floor(rnd() * 5)], dt: `2024-0${1 + (i % 9)}-1${i % 9}`, ck: rnd() < 0.5,
  rel: [tagRows[Math.floor(rnd() * M)].id, tagRows[Math.floor(rnd() * M)].id]
}))));
clearTitles();
const pages = await ws.listPages();
const db = (await ws.getPage(big.id));
const rows = await t("listRows (memory adapter, parse+sort)", () => ws.listRows(big.id));
const related = await t("loadRelated (target " + M + " rows)", () => loadRelated(ws, db.columns, { pages, self: { db, rows } }));
await t("applyRollups", () => applyRollups(db.columns, rows, related));
await t("applyFormulas", () => applyFormulas(db.columns, rows, { db, databases: [], title: (r) => rowTitle(db, r) }));
await t("applyFormulas again (steady state)", () => applyFormulas(db.columns, rows, { db, databases: [], title: (r) => rowTitle(db, r) }));
await t("indexRows (title index)", () => indexRows(tags, tagRows));
const view = { filter: { op: "and", rules: [{ col: "txt", op: "contains", value: "99" }] }, sorts: [{ col: "n1", dir: "desc" }] };
await t("visibleRows filter+sort", () => visibleRows(db, view, rows), 3);
await t("visibleRows sort by relation", () => visibleRows(db, { sorts: [{ col: "rel", dir: "asc" }] }, rows), 3);
await t("visibleRows sort by formula", () => visibleRows(db, { sorts: [{ col: "f1", dir: "asc" }] }, rows), 3);
await t("visibleRows filter select", () => visibleRows(db, { filter: { op: "and", rules: [{ col: "sel", op: "is", value: "a" }] } }, rows), 3);
await t("groupRows by select", () => groupRows(rows, db.columns, "sel"), 3);
await t("groupRows by relation", () => groupRows(rows, db.columns, "rel"), 3);
await t("calculate sum", () => calculate(db.columns.find((c) => c.id === "n1"), rows, "sum"), 3);
const rc = db.columns.find((c) => c.id === "rel");
await t("toText relation cell x all rows", () => { for (const r of rows) toText(rc, r.values.rel); });
await t("noteRow x1000 (save path)", () => { for (let i = 0; i < 1000; i++) noteRow(tagRows[i]); });
await t("saveRow one row (memory)", () => ws.saveRow(rows[0]), 20);
const big2 = [...rows].sort(() => 0);
await t("full settle: rollups+formulas, 1 row edited", () => { rows[5].values.n1 = 3; applyRollups(db.columns, rows, related); applyFormulas(db.columns, rows, { db, databases: [], title: (r) => rowTitle(db, r) }); }, 3);
await t("visibleRows sort by text (collator)", () => visibleRows(db, { sorts: [{ col: "txt", dir: "asc" }] }, rows), 3);
await t("visibleRows sort by title text", () => visibleRows(db, { sorts: [{ col: bname, dir: "asc" }] }, rows), 3);
await t("visibleRows sort by select", () => visibleRows(db, { sorts: [{ col: "sel", dir: "asc" }] }, rows), 3);
await t("visibleRows sort by rollup", () => visibleRows(db, { sorts: [{ col: "ru", dir: "asc" }] }, rows), 3);
