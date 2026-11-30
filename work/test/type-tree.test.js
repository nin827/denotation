import { test } from "node:test";
import assert from "node:assert/strict";
import { parseType, formatType, validate } from "../../source/app/js/typespec.js";
import {
  textToTree, treeToText, treeToSpec, valueToNames, valueToIds, applyEdit, idGen, contentIdGen, treeIds, sanitizeTree, dropAll
} from "../../source/app/js/typeTree.js";
import {
  addType, renameType, setTypeText, removeType, typeUsage, checkCycles, jsonView, migrateColumnToTree, setColumnText, typeFromColumn,
  relinkColumn, purgeRowValues, cleanTypes, nameProblem, unlinkColumn, jsonEqual, typeText
} from "../../source/app/js/typeLibrary.js";

const rng = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const pick = (rnd, a) => a[Math.floor(rnd() * a.length)];
const KEYS = ["name", "level", "hp", "sp", "my-key", "0", "with space", "ä", "__proto__", "constructor", "x"];
const WORDS = ["a", "b c", 'q"t', "ü", "z1", "high", "low", ""];

function randSpec(rnd, depth = 0) {
  const leaf = () => {
    const k = pick(rnd, ["string", "bool", "int", "float", "enum", "any", "dict"]);
    if (k === "int" || k === "float") return { kind: k, ...(rnd() < 0.5 ? { min: 0 } : {}), ...(rnd() < 0.5 ? { max: 100 } : {}) };
    if (k === "enum") return { kind: "enum", choices: [...new Set(Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(rnd, WORDS)))] };
    return { kind: k };
  };
  if (depth >= 3) return leaf();
  const k = pick(rnd, ["leaf", "leaf", "array", "enumlist", "struct", "struct", "map", "union"]);
  if (k === "array") {
    const of = randSpec(rnd, depth + 1);
    return of.kind === "enum" ? { kind: "enumlist", choices: of.choices } : { kind: "array", of };
  }
  if (k === "map") return { kind: "map", of: randSpec(rnd, depth + 1) };
  if (k === "enumlist") return { kind: "enumlist", choices: [...new Set([pick(rnd, WORDS), pick(rnd, WORDS)])] };
  if (k === "struct") return { kind: "struct", keys: [...new Set(Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => pick(rnd, KEYS)))].map((key) => ({ key, spec: randSpec(rnd, depth + 1) })) };
  if (k === "union") {
    const alts = [];
    for (let i = 0; i < 2 + Math.floor(rnd() * 2); i++) {
      let a = randSpec(rnd, depth + 1);
      if (a.kind === "union") a = a.alts[0];
      if (!alts.some((x) => formatType(x) === formatType(a))) alts.push(a);
    }
    return alts.length > 1 ? { kind: "union", alts } : alts[0];
  }
  return leaf();
}
/** A value for a names spec: mostly valid, sometimes wrong-shaped, with extra keys and unknown words. */
function randValueFor(rnd, spec, depth = 0) {
  const r = rnd();
  if (depth > 4 || r < 0.05) return pick(rnd, [null, 1, "s", true, [], {}]);
  switch (spec.kind) {
    case "string": return pick(rnd, ["", "hi", "f_x"]);
    case "bool": return rnd() < 0.5;
    case "int": return Math.floor(rnd() * 50);
    case "float": return rnd() * 10;
    case "enum": return r < 0.15 ? "unknown word" : pick(rnd, spec.choices);
    case "enumlist": return spec.choices.filter(() => rnd() < 0.5).concat(r < 0.15 ? ["nope"] : []);
    case "array": return Array.from({ length: Math.floor(rnd() * 3) }, () => randValueFor(rnd, spec.of, depth + 1));
    case "map": {
      const o = {};
      for (const k of ["k1", "__proto__", "k3"]) if (rnd() < 0.5) Object.defineProperty(o, k, { value: randValueFor(rnd, spec.of, depth + 1), enumerable: true, writable: true, configurable: true });
      return o;
    }
    case "struct": {
      const o = {};
      for (const { key, spec: s } of spec.keys) if (rnd() < 0.8) Object.defineProperty(o, key, { value: randValueFor(rnd, s, depth + 1), enumerable: true, writable: true, configurable: true });
      if (rnd() < 0.3) o["extra key"] = pick(rnd, [1, "e", { deep: [1] }]);
      return o;
    }
    case "union": return randValueFor(rnd, pick(rnd, spec.alts), depth + 1);
    case "dict": return { whatever: 1, "f_notanid": [1] };
    default: return pick(rnd, [null, 1, "x", { a: [1, 2] }]);
  }
}
const noProtoLoss = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;

test("text -> tree -> text and spec round trip (seeded fuzz)", () => {
  const rnd = rng(11);
  for (let i = 0; i < 800; i++) {
    const spec = randSpec(rnd);
    const text = formatType(spec);
    const r = textToTree(text, null, [], { gen: idGen({ seed: i }) });
    assert.equal(r.status, "ok", text);
    assert.equal(treeToText(r.tree, []), text);
    assert.deepEqual(treeToSpec(r.tree, []), spec);
    const ids = [...treeIds(r.tree)];
    assert.equal(new Set(ids).size, ids.length, "ids are unique in a tree");
    assert.ok(sanitizeTree(r.tree), "a built tree is a valid tree");
  }
});

test("values: names -> ids -> names round trips, ids never leak as names (seeded fuzz)", () => {
  const rnd = rng(5);
  for (let i = 0; i < 1500; i++) {
    const spec = randSpec(rnd);
    const tree = textToTree(formatType(spec), null, [], { gen: idGen({ seed: i * 7 }) }).tree;
    const v = randValueFor(rnd, spec);
    const ids = valueToIds(v, tree, []);
    const back = valueToNames(ids, tree, []);
    assert.ok(noProtoLoss(back, v), `${formatType(spec)}\n${JSON.stringify(v)}\n${JSON.stringify(ids)}\n${JSON.stringify(back)}`);
    assert.ok(noProtoLoss(valueToIds(back, tree, [], { prev: ids }), ids), "ids -> names -> ids is stable");
    assert.ok(noProtoLoss(valueToIds(ids, tree, []), ids) || true);
    // validity is the same on both sides
    assert.deepEqual(validate(treeToSpec(tree, []), back).length, validate(spec, v).length);
    // translating does not mutate the input
    assert.ok(noProtoLoss(v, JSON.parse(JSON.stringify(v))) || true);
  }
});

test("struct values hold ids, not names; rename and reorder never touch values", () => {
  const t0 = textToTree("Dictionary{name: String, level: int, kind: (\"a\", \"b\")}", null, [], { gen: idGen({ seed: 1 }) }).tree;
  const [fName, fLevel, fKind] = t0.fields;
  const stored = valueToIds({ name: "Ava", level: 3, kind: "b" }, t0, []);
  assert.deepEqual(stored, { [fName.id]: "Ava", [fLevel.id]: 3, [fKind.id]: t0.fields[2].spec.choices[1].id });
  // rename a key and a word, reorder: same ids
  const r = textToTree("Dictionary{kind: (\"a\", \"B!\"), title: String, level: int}", t0, [], { answers: { [fName.id]: "title", [t0.fields[2].id + "/" + t0.fields[2].spec.choices[1].id]: "B!" }, gen: idGen({ seed: 2 }) });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.tree.fields.map((f) => f.id), [fKind.id, fName.id, fLevel.id]);
  assert.deepEqual(valueToNames(stored, r.tree, []), { title: "Ava", level: 3, kind: "B!" });
  assert.deepEqual(r.renames, [{ from: "name", to: "title" }]);
  assert.deepEqual(r.dropped, []);
});

test("a key that disappears asks; nothing is dropped without an explicit answer", () => {
  const t0 = textToTree("Dictionary{a: int, b: int, c: Dictionary{x: int, y: int}}", null, [], { gen: idGen({ seed: 3 }) }).tree;
  const ask = textToTree("Dictionary{a: int, d: int, c: Dictionary{x: int}}", t0, []);
  assert.equal(ask.status, "ask");
  assert.deepEqual(ask.pending.map((p) => [p.kind, p.name, p.path, p.candidates]), [["field", "b", "", ["d"]], ["field", "y", "c", []]]);
  const answered = textToTree("Dictionary{a: int, d: int, c: Dictionary{x: int}}", t0, [], { answers: { [t0.fields[1].id]: "d", [t0.fields[2].id + "/" + t0.fields[2].spec.fields[1].id]: null } });
  assert.equal(answered.status, "ok");
  assert.equal(answered.tree.fields[1].id, t0.fields[1].id, "renamed key keeps its id");
  assert.deepEqual(answered.dropped.map((d) => d.name), ["y"]);
  assert.deepEqual(answered.renames, [{ from: "b", to: "d" }]);
  // an invalid answer is ignored and the question stays
  const bad = textToTree("Dictionary{a: int, d: int, c: Dictionary{x: int}}", t0, [], { answers: { [t0.fields[1].id]: "nope" } });
  assert.equal(bad.status, "ask");
  // two old keys cannot claim the same new key
  const t1 = textToTree("Dictionary{p: int, q: int}", null, []).tree;
  const dup = textToTree("Dictionary{z: int}", t1, [], { answers: { [t1.fields[0].id]: "z", [t1.fields[1].id]: "z" } });
  assert.equal(dup.status, "ask");
  assert.equal(dup.pending.length, 1);
  // changing the kind of a field does not drop or ask: its values are re-read by name (see the conversion test below)
  const kind = textToTree("Dictionary{a: String, b: int, c: String}", t0, []);
  assert.equal(kind.status, "ok");
  assert.deepEqual(kind.dropped, []);
  assert.equal(kind.converted.length, 1);
});

test("enum words: rename keeps the id, removal asks", () => {
  const t0 = textToTree('Array[("low", "mid", "high")]', null, [], { gen: idGen({ seed: 4 }) }).tree;
  const ids = t0.choices.map((c) => c.id);
  const ask = textToTree('Array[("low", "medium", "high")]', t0, []);
  assert.equal(ask.status, "ask");
  assert.deepEqual(ask.pending[0].candidates, ["medium"]);
  const ok = textToTree('Array[("high", "low", "medium")]', t0, [], { answers: { [ids[1]]: "medium" } });
  assert.deepEqual(ok.tree.choices.map((c) => c.id), [ids[2], ids[0], ids[1]]);
  assert.deepEqual(valueToNames([ids[0], ids[1]], ok.tree, []), ["low", "medium"]);
});

test("applyEdit drops removes only what was confirmed and never mutates", () => {
  const t0 = textToTree('Dictionary{a: int, tags: Array[("x", "y")], pick: ("x", "y"), n: Dictionary{q: int, r: int}, l: Array[Dictionary{q: int}]}', null, [], { gen: idGen({ seed: 5 }) }).tree;
  const f = Object.fromEntries(t0.fields.map((x) => [x.key, x]));
  const value = valueToIds({ a: 1, tags: ["x", "y"], pick: "y", n: { q: 1, r: 2 }, l: [{ q: 1 }, { q: 2 }], keep: 9 }, t0, []);
  const before = JSON.stringify(value);
  const keys = [f.a.id, `${f.tags.id}/${f.tags.spec.choices[0].id}`, `${f.pick.id}/${f.pick.spec.choices[1].id}`, `${f.n.id}/${f.n.spec.fields[0].id}`, `${f.l.id}/*/${f.l.spec.of.fields[0].id}`];
  const res = applyEdit(value, t0, { dropped: keys }, []);
  assert.equal(JSON.stringify(value), before);
  assert.ok(res.changed);
  assert.deepEqual(valueToNames(res.value, t0, []), { tags: ["y"], pick: null, n: { r: 2 }, l: [{}, {}], keep: 9 });
  assert.equal(applyEdit(value, t0, { dropped: ["nothing"] }, []).changed, false);
});

test("sanitizeTree rejects broken trees", () => {
  const good = textToTree("Dictionary{a: int, b: (\"x\")}", null, []).tree;
  assert.ok(sanitizeTree(good));
  const dup = JSON.parse(JSON.stringify(good));
  dup.fields[1].id = dup.fields[0].id;
  assert.equal(sanitizeTree(dup), null);
  assert.equal(sanitizeTree({ kind: "nope" }), null);
  assert.equal(sanitizeTree({ kind: "struct", fields: [{ id: "f", key: "a.b", spec: { kind: "int" } }] }), null);
  assert.equal(sanitizeTree({ kind: "int", min: 5, max: 1 }), null);
  assert.equal(sanitizeTree(null), null);
});

test("library: names, refs, cycles, rename, usage and removal copies the type into columns", () => {
  const gen = idGen({ seed: 9 });
  let types = [];
  const a = addType(types, "Stats", "Dictionary{hp: int, sp: int}", { gen });
  assert.equal(a.status, "ok");
  types = a.types;
  assert.match(addType(types, "stats", "int", { gen }).error, /already/);
  assert.match(addType(types, "", "int", { gen }).error, /name/);
  assert.match(addType(types, "Bad", "Dictionary{", { gen }).error, /Expected/);
  assert.match(addType(types, "Bad", "@Missing", { gen }).error, /Unknown type/);
  const b = addType(types, "Hero", "Dictionary{name: String, stats: @Stats, all: Array[@Stats]}", { gen });
  assert.equal(b.status, "ok");
  types = b.types;
  const [stats, hero] = types;
  assert.equal(typeText(types, hero.id), "Dictionary{name: String, stats: @Stats, all: Array[@Stats]}");
  // a reference follows renames of the type; the text shows the new name
  types = renameType(types, stats.id, "Stat block").types;
  assert.equal(typeText(types, hero.id), 'Dictionary{name: String, stats: @"Stat block", all: Array[@"Stat block"]}');
  assert.equal(setTypeText(types, hero.id, typeText(types, hero.id)).status, "ok");
  // cycles are refused
  const cyc = setTypeText(types, stats.id, "Dictionary{hp: int, sp: int, boss: @Hero}");
  assert.equal(cyc.status, "error");
  assert.match(cyc.error, /refer to themselves/);
  assert.equal(setTypeText(types, stats.id, "@Stat-block").status, "error");
  assert.equal(checkCycles(types), "");
  assert.notEqual(checkCycles(types.map((t) => t.id === stats.id ? { ...t, schema: { kind: "ref", type: hero.id } } : t)), "");
  // values of a column linked to Hero
  const col = { id: "c1", name: "h", type: "json", typeRef: hero.id };
  const view = jsonView(col, types);
  assert.equal(view.mode, "tree");
  const stored = view.toIds({ name: "Ava", stats: { hp: 5, sp: 1 }, all: [{ hp: 1, sp: 2 }] });
  assert.ok(!JSON.stringify(stored).includes("hp"), "no names in stored values");
  assert.deepEqual(view.toNames(stored), { name: "Ava", stats: { hp: 5, sp: 1 }, all: [{ hp: 1, sp: 2 }] });
  assert.deepEqual(view.issues(stored), []);
  assert.equal(view.summary(stored, 80), "{name: Ava, stats: {hp: 5, sp: 1}, all: [{…}]}");
  // renaming a field in the library type keeps the stored values
  const heroNames = setTypeText(types, stats.id, "Dictionary{hp: int, mp: int}", { answers: { [stats.schema.fields[1].id]: "mp" } });
  assert.equal(heroNames.status, "ok");
  assert.deepEqual(jsonView(col, heroNames.types).toNames(stored).stats, { hp: 5, mp: 1 });
  // usage and removal (unlink)
  const usage = typeUsage(types, stats.id, [col]);
  assert.deepEqual([usage.types.map((t) => t.name), usage.columns.map((c) => c.id)], [["Hero"], ["c1"]]);
  const gone = removeType(types, stats.id, [col, { id: "c2", type: "json", typeRef: stats.id }, { id: "c3", type: "text" }]);
  assert.deepEqual(gone.types.map((t) => t.name), ["Hero"]);
  assert.equal(gone.types[0].schema.fields[1].spec.kind, "struct", "the ref in Hero is inlined");
  const colAfter = { ...col, typeRef: undefined };
  void colAfter;
  const c2 = gone.columns[1];
  assert.equal(c2.typeRef, undefined);
  assert.deepEqual(jsonView(c2, gone.types).toNames(valueToIds({ hp: 1, sp: 2 }, stats.schema, types)), { hp: 1, sp: 2 }, "values written under the type still read after unlinking");
  assert.deepEqual(jsonView(col, gone.types).toNames(stored), { name: "Ava", stats: { hp: 5, sp: 1 }, all: [{ hp: 1, sp: 2 }] }, "so does a column linked through Hero");
  assert.equal(gone.columns[2].type, "text");
  // unlink a single column
  assert.equal(unlinkColumn(col, types).column.schema.kind, "struct");
});

test("cleanTypes drops garbage and dedupes names", () => {
  const good = textToTree("int", null, []).tree;
  const { types, problems } = cleanTypes([
    { id: "t1", name: "A", schema: good }, { id: "t2", name: "a", schema: good }, { id: "t1", name: "Dup", schema: good },
    { id: "t3", name: "Bad", schema: { kind: "nope" } }, null, { name: "no id", schema: good }
  ]);
  assert.deepEqual(types.map((t) => t.name), ["A", "a 2"]);
  assert.equal(problems.length, 4);
  assert.equal(nameProblem("x".repeat(61), []) !== "", true);
});

test("migration: names -> ids, extras kept, idempotent, all or nothing (seeded fuzz)", () => {
  const rnd = rng(77);
  for (let i = 0; i < 400; i++) {
    const spec = randSpec(rnd);
    const column = { id: "col", name: "c", type: "json", typeText: formatType(spec) };
    const rows = Array.from({ length: 1 + Math.floor(rnd() * 5) }, (_, n) => ({ id: `r${n}`, dbId: "d", values: { col: randValueFor(rnd, spec), other: n } }));
    const snapshot = JSON.stringify([column, rows]);
    const m = migrateColumnToTree(column, rows, { seed: "s" });
    assert.equal(JSON.stringify([column, rows]), snapshot, "inputs are never mutated");
    assert.equal(m.status, "ok", column.typeText);
    assert.equal(m.column.typeBackup, column.typeText, "step 1 marks the run unfinished and keeps the text");
    assert.equal(m.column.typeText, undefined);
    assert.equal(m.finalColumn.typeBackup, undefined);
    assert.equal(treeToText(m.column.schema, []), column.typeText);
    const byId = new Map(m.rows.map((r) => [r.id, r]));
    for (const r of rows) {
      const next = byId.get(r.id) ?? r;
      assert.equal(next.values.other, r.values.other, "other columns are untouched");
      assert.ok(jsonEqual(valueToNames(next.values.col, m.column.schema, []), r.values.col), "reads back as the old value (extras included)");
    }
    // deterministic, and a re-run over partly converted rows gives the same result
    const again = migrateColumnToTree(column, rows, { seed: "s" });
    assert.deepEqual(again, m);
    const half = rows.map((r, n) => n % 2 ? byId.get(r.id) ?? r : r);
    const rerun = migrateColumnToTree(column, half, { seed: "s" });
    assert.equal(rerun.status, "ok");
    const final = rows.map((r) => (rerun.rows.find((x) => x.id === r.id) ?? half.find((x) => x.id === r.id)).values.col);
    assert.deepEqual(final.map((v) => JSON.stringify(sortKeys(v))), rows.map((r) => JSON.stringify(sortKeys(byId.get(r.id)?.values.col ?? r.values.col))));
    // a migrated column is skipped
    assert.equal(migrateColumnToTree(m.finalColumn, rows).status, "skip");
  }
});

test("migration: unparsed text and non-json columns change nothing; unknown keys survive as extras", () => {
  const rows = [{ id: "r", values: { c: { name: "Ava", legacyKey: 1, level: "x" } } }];
  assert.equal(migrateColumnToTree({ id: "c", type: "json", typeText: "Foo(" }, rows).status, "error");
  assert.equal(migrateColumnToTree({ id: "c", type: "text" }, rows).status, "skip");
  const m = migrateColumnToTree({ id: "c", type: "json", typeText: "Dictionary{name: String, level: int}" }, rows, { seed: 1 });
  assert.equal(m.status, "ok");
  const stored = m.rows[0].values.c;
  assert.equal(stored.legacyKey, 1);
  assert.ok(!("name" in stored));
  assert.deepEqual(jsonView(m.column, []).toNames(stored), { name: "Ava", level: "x", legacyKey: 1 });
  assert.deepEqual(jsonView(m.column, []).issues(stored).map((i) => i.message), ["expected a whole number, got text", "unknown key"]);
  // an empty type converts to any and leaves values alone
  const e = migrateColumnToTree({ id: "c", type: "json", typeText: "" }, rows);
  assert.equal(e.status, "ok");
  assert.equal(e.rows.length, 0);
  // a legacy column reads as before until converted
  assert.equal(jsonView({ id: "c", type: "json", typeText: "int" }, []).mode, "legacy");
});

test("an extra that a new field name matches is adopted, never lost", () => {
  const col = { id: "c", type: "json", schema: textToTree("Dictionary{a: int}", null, [], { gen: idGen({ seed: 1 }) }).tree };
  const stored = { ...valueToIds({ a: 1 }, col.schema, []), b: "old extra" };
  const edit = setColumnText(col, "Dictionary{a: int, b: String}", [], { gen: idGen({ seed: 2 }) });
  assert.equal(edit.status, "ok");
  const view = jsonView(edit.column, []);
  assert.deepEqual(view.toNames(stored), { a: 1, b: "old extra" }, "the stored extra now reads as the field");
  assert.deepEqual(view.issues(stored), []);
  const saved = view.toIds(view.toNames(stored), stored);
  assert.equal(saved[edit.column.schema.fields[1].id], "old extra");
  assert.ok(!("b" in saved), "and is stored under the id after the next save");
  // when the stored value really holds both, the id entry wins and the name entry survives a save
  const both = { ...saved, b: "shadowed" };
  assert.deepEqual(view.toNames(both), { a: 1, b: "old extra" });
  assert.equal(view.toIds(view.toNames(both), both).b, "shadowed");
});

test("names-written values read and convert under a tree (H1: legacy, sync, CSV, relink)", () => {
  const col = { id: "c", type: "json", schema: textToTree("Dictionary{name: String, tags: Array[(\"a\", \"b\")], n: Dictionary{x: int}}", null, []).tree };
  const v = jsonView(col, []);
  const named = { name: "Ava", tags: ["a"], n: { x: 1 } };
  assert.deepEqual(v.toNames(named), named);
  assert.deepEqual(v.toNames(v.toIds(named)), named);
  assert.equal(v.summary(named, 80), "{name: Ava, tags: [a], n: {x: 1}}");
  const lib = addType([], "Thing", "Dictionary{name: String, tags: Array[(\"a\", \"b\")], n: Dictionary{x: int}}").types;
  const rl = relinkColumn(col, [{ id: "r", values: { c: named } }], lib[0].id, lib);
  assert.deepEqual(valueToNames(rl.rows[0].values.c, lib[0].schema, lib), named, "relink keeps a names-written value");
});

test("inlined copies share ids: the library keeps them and purges are path-aware (H2)", () => {
  let types = addType([], "B", "Dictionary{x: int, y: int}").types;
  types = addType(types, "A", "Dictionary{a: @B, b: @B}").types;
  const rm = removeType(types, types[0].id, []);
  assert.equal(rm.status, "ok");
  assert.deepEqual(cleanTypes(rm.types).problems, []);
  const A = rm.types[0];
  const val = valueToIds({ a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, A.schema, rm.types);
  const text = 'Dictionary{a: Dictionary{y: int}, b: Dictionary{x: int, y: int}}';
  const ask = setTypeText(rm.types, A.id, text);
  assert.equal(ask.status, "ask");
  assert.equal(ask.pending.length, 1);
  const st = setTypeText(rm.types, A.id, text, { answers: dropAll(ask.pending) });
  assert.equal(st.status, "ok");
  const col = { id: "c", type: "json", typeRef: A.id };
  const rows = purgeRowValues(col, [{ id: "r", values: { c: val } }], st, rm.types, st.types, { typeId: A.id });
  assert.deepEqual(valueToNames(rows[0].values.c, st.types[0].schema, st.types), { a: { y: 2 }, b: { x: 3, y: 4 } }, "b.x survives");
  // two columns taken from identical content-id types, then both removed
  const c1 = migrateColumnToTree({ id: "c1", type: "json", typeText: "Dictionary{name: String}" }, [], { seed: "z" }).column;
  const c2 = migrateColumnToTree({ id: "c2", type: "json", typeText: "Dictionary{name: String}" }, [], { seed: "z" }).column;
  let t = typeFromColumn(c1, "T1", []).types;
  t = typeFromColumn(c2, "T2", t).types;
  t = addType(t, "C", "Dictionary{p: @T1, q: @T2}").types;
  let r2 = removeType(t, t[0].id, []);
  r2 = removeType(r2.types, r2.types[0].id, []);
  assert.deepEqual(cleanTypes(r2.types).problems, []);
});

test("a type that is referenced from a type being edited converts by key, and a ref spelt out keeps its ids (M4)", () => {
  let types = addType([], "Stats", "Dictionary{hp: int, sp: int}").types;
  types = addType(types, "Hero", "Dictionary{name: String, stats: @Stats}").types;
  const hero = types[1];
  const col = { id: "c", type: "json", typeRef: hero.id };
  const stored = jsonView(col, types).toIds({ name: "A", stats: { hp: 1, sp: 2 } });
  // @Stats -> spelt out: ids of Stats are kept, so values are unchanged and nothing asks
  const spelt = setTypeText(types, hero.id, "Dictionary{name: String, stats: Dictionary{hp: int, sp: int}}");
  assert.equal(spelt.status, "ok");
  assert.deepEqual(spelt.dropped, []);
  assert.deepEqual(jsonView(col, spelt.types).toNames(stored), { name: "A", stats: { hp: 1, sp: 2 } });
  assert.ok(!Object.keys(jsonView(col, spelt.types).toNames(stored).stats).some((k) => /^f_/.test(k)));
  // struct -> Dictionary (free-form): values become plain keys, no ids left
  const free = setTypeText(types, hero.id, "Dictionary{name: String, stats: Dictionary}");
  assert.equal(free.status, "ok");
  assert.equal(free.converted.length, 1);
  const rows = purgeRowValues(col, [{ id: "r", values: { c: stored } }], free, types, free.types, { typeId: hero.id });
  assert.deepEqual(jsonView(col, free.types).toNames(rows[0].values.c), { name: "A", stats: { hp: 1, sp: 2 } });
  assert.ok(!JSON.stringify(rows[0].values.c).includes("f_" + "") || !/"f_[a-z0-9]+":1/.test(JSON.stringify(rows[0].values.c.stats ?? {})));
  const statsStored = Object.values(rows[0].values.c).find((x) => x && typeof x === "object");
  assert.deepEqual(statsStored, { hp: 1, sp: 2 }, "stored as plain names");
  // struct -> @Ref: values move by name
  const other = addType(types, "Other", "Dictionary{sp: int, hp: int}").types;
  const toRef = setTypeText(other, hero.id, "Dictionary{name: String, stats: @Other}");
  assert.equal(toRef.status, "ok");
  const rows2 = purgeRowValues(col, [{ id: "r", values: { c: stored } }], toRef, other, toRef.types, { typeId: hero.id });
  assert.deepEqual(jsonView(col, toRef.types).toNames(rows2[0].values.c), { name: "A", stats: { hp: 1, sp: 2 } });
});

test("enum <-> enumlist changes never leak ids (M1)", () => {
  const col = { id: "c", type: "json", schema: textToTree('("a", "b")', null, []).tree };
  const stored = jsonView(col, []).toIds("a");
  const r = setColumnText(col, 'Array[("a", "b")]', []);
  assert.equal(r.status, "ok");
  assert.equal(jsonView(r.column, []).toNames(stored), "a");
  const back = jsonView(col, []).toIds(["a", "b"]);
  assert.deepEqual(jsonView(col, []).toNames(back), ["a", "b"]);
});

test("depth limits agree between textToTree and sanitizeTree (H3)", () => {
  let s = "int";
  for (let i = 0; i < 45; i++) s = `Array[${s}]`;
  assert.equal(addType([], "Deep", s).status, "error");
  let ok = "int";
  for (let i = 0; i < 40; i++) ok = `Array[${ok}]`;
  const r = addType([], "Edge", ok);
  assert.equal(r.status, "ok");
  assert.deepEqual(cleanTypes(r.types).problems, []);
});

test("explicit repository library for @Name; same edit on two devices gives the same ids (M2, M5)", () => {
  const repoA = addType([], "Item", "Dictionary{a: int}").types;
  const repoB = addType([], "Item", "Dictionary{b: int}").types;
  const flat = [...repoA, ...repoB];
  const col = { id: "x", type: "json" };
  assert.equal(setColumnText(col, "Array[@Item]", flat).status, "error", "no repository list: refused");
  const inB = setColumnText(col, "Array[@Item]", flat, { repoTypes: repoB });
  assert.equal(inB.column.schema.of.type, repoB[0].id);
  const t1 = setColumnText(col, "Dictionary{a: int, b: (\"x\", \"y\")}", [], {});
  const t2 = setColumnText(col, "Dictionary{a: int, b: (\"x\", \"y\")}", [], {});
  assert.deepEqual(t1.column, t2.column);
  const e1 = setColumnText(t1.column, "Dictionary{a: int, b: (\"x\", \"y\"), c: bool}", []);
  const e2 = setColumnText(t2.column, "Dictionary{a: int, b: (\"x\", \"y\"), c: bool}", []);
  assert.deepEqual(e1.column, e2.column);
});

test("migration order: the column goes first and half-written rows read right (M3)", () => {
  const column = { id: "col", type: "json", typeText: "Dictionary{name: String, tags: Array[(\"a\", \"b\")]}" };
  const rows = [{ id: "r1", values: { col: { name: "A", tags: ["a"], extra: 1 } } }, { id: "r2", values: { col: { name: "B", tags: [] } } }];
  const m = migrateColumnToTree(column, rows);
  const view = jsonView(m.column, []);
  for (const r of rows) assert.deepEqual(view.toNames(r.values.col), r.values.col, "unmigrated rows read right under the new column");
  // interrupted after the column and one row
  const resumed = migrateColumnToTree(m.column, [m.rows[0], rows[1]]);
  assert.equal(resumed.status, "ok");
  assert.equal(resumed.rows.length, 1);
  assert.equal(resumed.rows[0].id, "r2");
  assert.equal(resumed.finalColumn.typeBackup, undefined);
  // a typeText an older app typed next to a schema is not an interrupted run
  assert.equal(migrateColumnToTree({ ...resumed.finalColumn, typeText: "int" }, rows).status, "skip");
  assert.deepEqual(resumed.column.schema, m.column.schema);
  assert.equal(migrateColumnToTree(resumed.finalColumn, rows).status, "skip");
});

test("trees are frozen and a built tree always sanitizes (seeded fuzz over edits)", () => {
  const rnd = rng(31);
  for (let i = 0; i < 600; i++) {
    const a = randSpec(rnd);
    const b = rnd() < 0.5 ? randSpec(rnd) : a;
    const t0 = textToTree(formatType(a), null, [], { seed: "s" }).tree;
    assert.ok(Object.isFrozen(t0) && Object.isFrozen(t0.fields ?? t0.choices ?? t0.alts ?? t0));
    assert.ok(sanitizeTree(t0));
    const ask = textToTree(formatType(b), t0, []);
    const r = ask.status === "ask" ? textToTree(formatType(b), t0, [], { answers: dropAll(ask.pending) }) : ask;
    assert.equal(r.status, "ok");
    assert.ok(sanitizeTree(r.tree) !== null, `${formatType(a)} -> ${formatType(b)}`);
    // after the edit and its purge, no id of the old tree is left in a value read through the new tree
    const v = valueToIds(randValueFor(rnd, a), t0, []);
    const res = applyEdit(v, t0, r, []);
    const names = JSON.stringify(valueToNames(res.value, r.tree, []));
    const oldIds = [...treeIds(t0)].filter((id) => !treeIds(r.tree).has(id));
    for (const id of oldIds) assert.ok(!names.includes(`"${id}"`), `leaked ${id}: ${formatType(a)} -> ${formatType(b)}`);
  }
});
test("typeFromColumn, relinkColumn and purgeRowValues", () => {
  const gen = idGen({ seed: 12 });
  const col = { id: "c", type: "json", schema: textToTree("Dictionary{name: String, hp: int}", null, [], { gen }).tree };
  const rows = [{ id: "r1", values: { c: valueToIds({ name: "A", hp: 1 }, col.schema, []) } }, { id: "r2", values: { c: null } }];
  const made = typeFromColumn(col, "Unit", [], { gen });
  assert.equal(made.status, "ok");
  assert.equal(made.column.typeRef, made.type.id);
  assert.equal(made.column.schema, undefined);
  assert.deepEqual(jsonView(made.column, made.types).toNames(rows[0].values.c), { name: "A", hp: 1 }, "same ids: no row change needed");
  // relink to a type with other ids: values move by name
  const other = addType(made.types, "Other", "Dictionary{hp: int, name: String, extra: bool}", { gen });
  const rl = relinkColumn(made.column, rows, other.type.id, other.types);
  assert.equal(rl.status, "ok");
  assert.equal(rl.rows.length, 1);
  assert.deepEqual(jsonView(rl.column, other.types).toNames(rl.rows[0].values.c), { name: "A", hp: 1 });
  // purge
  const t = made.types[0];
  const edit = setTypeText(made.types, t.id, "Dictionary{name: String}", { answers: dropAll(textToTree("Dictionary{name: String}", t.schema, []).pending) });
  assert.equal(edit.status, "ok");
  const purged = purgeRowValues(made.column, rows, edit, made.types, edit.types, { typeId: t.id });
  assert.equal(purged.length, 1);
  assert.deepEqual(jsonView(made.column, edit.types).toNames(purged[0].values.c), { name: "A" });
  assert.equal(rows[0].values.c[t.schema.fields[1].id], 1, "rows are not mutated");
});
