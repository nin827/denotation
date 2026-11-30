// Type trees with stable internal ids for Custom (JSON) columns (ticket 025; pure, no DOM).
//
// A tree is a typespec spec in which every struct field and enum choice carries an id:
//   scalars   { kind: "string" | "bool" | "any" | "dict" } { kind: "int" | "float", min?, max? }
//   enum      { kind: "enum" | "enumlist", choices: [{ id, label }] }
//   array/map { kind: "array" | "map", of: node }
//   struct    { kind: "struct", fields: [{ id, key, spec: node }] }
//   union     { kind: "union", alts: [node] }
//   ref       { kind: "ref", type: <library type id> }       (the library is [{ id, name, schema }], see typeLibrary.js)
// Cell values store ids: struct = { <field id>: value }, enum = <choice id> (enumlist = [<choice id>]). Names live only in the tree,
// so renaming or reordering never touches a value. Text, CSV, Markdown, MCP, formulas and dotted paths use names:
// valueToNames / valueToIds translate, and the "names spec" (treeToSpec) is an ordinary typespec spec for validate, clamp,
// summary, specAt, leafPaths and the form editor.
//
// Entries a type does not know (a key or word the type text never listed) are kept as they are ("extras"): a struct key that is
// not a known name / id passes through unchanged in both directions, an unknown enum word too. Nothing is ever dropped
// except by dropIds, which only runs after an explicit, confirmed removal.
import { parseType, formatType, shapeIndex } from "./typespec.js";

const ANY = Object.freeze({ kind: "any" });
export const FIELD_PREFIX = "f_";
export const CHOICE_PREFIX = "c_";
const MAX_REF_DEPTH = 32;
/** Deepest type text accepted (textToTree refuses more) and deepest stored tree accepted (sanitizeTree; inlining may stack trees). */
export const TEXT_DEPTH = 40;
export const STORE_DEPTH = 100;
const MAX_TREE_DEPTH = STORE_DEPTH;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => Object.hasOwn(o, k);
/** Set an own property even for "__proto__" (JSON.parse creates such keys; plain assignment would change the prototype). */
function put(o, k, v) {
  if (k === "__proto__") Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  else o[k] = v;
}

// ---------- ids ----------

const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";
function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function fnv(str) {
  let x = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    x ^= str.charCodeAt(i);
    x = Math.imul(x, 0x01000193) >>> 0;
  }
  return x >>> 0;
}
const b36 = (n, len) => {
  let s = "";
  for (let i = 0; i < len; i++) {
    s = B36[n % 36] + s;
    n = Math.floor(n / 36);
  }
  return s;
};
/**
 * Random id generator `(prefix, used, hint?) => id`, never returning anything in `used` (which it adds the id to).
 * With a `seed` the sequence is deterministic (tests).
 */
export function idGen({ seed } = {}) {
  const rnd = seed === undefined
    ? () => globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296 : Math.random()
    : mulberry32(Number(seed) >>> 0);
  return (prefix, used) => {
    for (;;) {
      let s = "";
      for (let i = 0; i < 7; i++) s += B36[Math.floor(rnd() * 36)];
      const id = prefix + s;
      if (!used.has(id)) {
        used.add(id);
        return id;
      }
    }
  };
}
/**
 * Content-derived ids: the same hint (where in the tree, which key / word) always gives the same id, so converting the same
 * type text twice gives the same tree (migration can be re-run safely). A clash inside one tree gets a counter.
 */
export function contentIdGen(seed = "") {
  return (prefix, used, hint = "") => {
    for (let n = 0; ; n++) {
      const id = prefix + b36(fnv(`${seed}\u0000${prefix}\u0000${hint}\u0000${n}`), 7);
      if (!used.has(id)) {
        used.add(id);
        return id;
      }
    }
  };
}

// ---------- tree walking ----------

const familyOf = (k) => k === "int" || k === "float" ? "num" : k === "enum" || k === "enumlist" ? "enum" : k;
/** Every id of the tree (fields and choices; refs are not followed). */
export function treeIds(node, out = new Set(), depth = 0) {
  if (!node || depth > MAX_TREE_DEPTH) return out;
  switch (node.kind) {
    case "enum":
    case "enumlist":
      for (const c of node.choices ?? []) out.add(c.id);
      break;
    case "array":
    case "map":
      treeIds(node.of, out, depth + 1);
      break;
    case "struct":
      for (const f of node.fields ?? []) {
        out.add(f.id);
        treeIds(f.spec, out, depth + 1);
      }
      break;
    case "union":
      for (const a of node.alts ?? []) treeIds(a, out, depth + 1);
      break;
    default:
  }
  return out;
}
/** Ids of the library types a tree refers to directly. */
export function treeRefs(node, out = new Set(), depth = 0) {
  if (!node || depth > MAX_TREE_DEPTH) return out;
  switch (node.kind) {
    case "ref": out.add(node.type); break;
    case "array":
    case "map": treeRefs(node.of, out, depth + 1); break;
    case "struct": for (const f of node.fields ?? []) treeRefs(f.spec, out, depth + 1); break;
    case "union": for (const a of node.alts ?? []) treeRefs(a, out, depth + 1); break;
    default:
  }
  return out;
}
/** A copy of the tree with every ref to `typeId` replaced by `schema` (a tree; cloned per use). */
export function inlineRef(node, typeId, schema, depth = 0) {
  if (!node || depth > MAX_TREE_DEPTH) return node;
  switch (node.kind) {
    case "ref": return node.type === typeId ? cloneTree(schema) : { ...node };
    case "array":
    case "map": return { ...node, of: inlineRef(node.of, typeId, schema, depth + 1) };
    case "struct": return { ...node, fields: node.fields.map((f) => ({ ...f, spec: inlineRef(f.spec, typeId, schema, depth + 1) })) };
    case "union": return { ...node, alts: node.alts.map((a) => inlineRef(a, typeId, schema, depth + 1)) };
    case "enum":
    case "enumlist": return { ...node, choices: node.choices.map((c) => ({ ...c })) };
    default: return { ...node };
  }
}
export const cloneTree = (t) => t == null ? t : JSON.parse(JSON.stringify(t));
/** Freeze a tree and everything in it (trees are immutable: specs and id indexes are cached per node). Returns the tree. */
export function deepFreeze(node) {
  if (node && typeof node === "object" && !Object.isFrozen(node)) {
    Object.freeze(node);
    for (const v of Object.values(node)) deepFreeze(v);
  }
  return node;
}
/** Depth of a tree (a scalar is 0; each array / map / struct field / union alternative adds 1). Refs are not followed. */
export function treeDepth(node, d = 0) {
  if (!node || d > STORE_DEPTH + 1) return d;
  switch (node.kind) {
    case "array":
    case "map": return treeDepth(node.of, d + 1);
    case "struct": return (node.fields ?? []).reduce((m, f) => Math.max(m, treeDepth(f.spec, d + 1)), d);
    case "union": return (node.alts ?? []).reduce((m, a) => Math.max(m, treeDepth(a, d + 1)), d);
    default: return d;
  }
}

const libById = (lib, id) => (Array.isArray(lib) ? lib.find((t) => t?.id === id) : null) ?? null;

// ---------- tree -> spec / text ----------

const specCache = new WeakMap(); // tree -> { lib, names, ids }
/**
 * The spec of a tree. mode "names": field keys and choice labels (refs inlined; a missing or cyclic ref is `any`) for validate,
 * clamp, summary, the form editor and dotted paths. mode "ids": the same shape with ids as keys / words, to recognise the
 * shape of a stored value. mode "text": names, with refs kept as { kind: "ref", name } for formatType.
 */
export function treeToSpec(tree, lib, mode = "names") {
  if (!tree) return ANY;
  if (mode !== "text" && typeof tree === "object") {
    const hit = specCache.get(tree);
    if (hit && hit.lib === lib && hit[mode]) return hit[mode];
    const spec = build(tree, lib, mode, [], 0);
    const entry = hit && hit.lib === lib ? hit : { lib };
    entry[mode] = spec;
    specCache.set(tree, entry);
    return spec;
  }
  return build(tree, lib, mode, [], 0);
}
function build(node, lib, mode, stack, depth) {
  if (!node || depth > 400) return ANY;
  const rec = (n) => build(n, lib, mode, stack, depth + 1);
  switch (node.kind) {
    case "string":
    case "bool":
    case "dict": return { kind: node.kind };
    case "int":
    case "float": {
      const s = { kind: node.kind };
      if (node.min !== undefined) s.min = node.min;
      if (node.max !== undefined) s.max = node.max;
      return s;
    }
    case "enum":
    case "enumlist": return { kind: node.kind, choices: node.choices.map((c) => mode === "ids" ? c.id : c.label) };
    case "array": return { kind: "array", of: rec(node.of) };
    case "map": return { kind: "map", of: rec(node.of) };
    case "struct": return { kind: "struct", keys: node.fields.map((f) => ({ key: mode === "ids" ? f.id : f.key, spec: rec(f.spec) })) };
    case "union": return { kind: "union", alts: node.alts.map(rec) };
    case "ref": {
      const t = libById(lib, node.type);
      if (!t) return ANY;
      if (mode === "text") return { kind: "ref", name: t.name };
      if (stack.includes(node.type) || stack.length >= MAX_REF_DEPTH) return ANY;
      return build(t.schema, lib, mode, [...stack, node.type], depth + 1);
    }
    default: return ANY;
  }
}
/** The authoring text of a tree (refs written as @Name). */
export const treeToText = (tree, lib) => formatType(treeToSpec(tree, lib, "text"));

// ---------- text -> tree (diff by key) ----------
//
// Every vanished entry (a key or word that is no longer in the text) has a `key`: the ids on the way from the edited tree's root
// to it ("f_a/f_x"; array / map elements add "*", union alternatives "|<index>"). Ids are only unique among siblings (inlining a
// type twice copies its ids), so removals, answers and purges are addressed by key, never by id alone.

const hasIds = (node, depth = 0) => {
  if (!node || depth > STORE_DEPTH) return false;
  switch (node.kind) {
    case "struct": return true;
    case "enum":
    case "enumlist": return node.choices.length > 0;
    case "array":
    case "map": return hasIds(node.of, depth + 1);
    case "union": return node.alts.some((a) => hasIds(a, depth + 1));
    default: return false;
  }
};
/** Every field / choice id under a node (not through refs) as vanished-entry records with their keys. */
function entriesUnder(node, ptr, names, out, depth = 0) {
  if (!node || depth > STORE_DEPTH) return out;
  switch (node.kind) {
    case "enum":
    case "enumlist":
      for (const c of node.choices) out.push({ kind: "choice", id: c.id, key: [...ptr, c.id].join("/"), name: c.label, path: names.join(".") });
      break;
    case "array":
    case "map": entriesUnder(node.of, [...ptr, "*"], [...names, "*"], out, depth + 1); break;
    case "struct":
      for (const f of node.fields) {
        out.push({ kind: "field", id: f.id, key: [...ptr, f.id].join("/"), name: f.key, path: names.join(".") });
        entriesUnder(f.spec, [...ptr, f.id], [...names, f.key], out, depth + 1);
      }
      break;
    case "union": node.alts.forEach((a, i) => entriesUnder(a, [...ptr, `|${i}`], names, out, depth + 1)); break;
    default:
  }
  return out;
}
function pickPrev(alts, used, spec) {
  const fam = familyOf(spec.kind);
  const cands = alts.filter((a) => !used.has(a) && familyOf(a.node.kind) === fam);
  if (!cands.length) return null;
  if (spec.kind !== "struct" || cands.length === 1) return cands[0];
  const keys = new Set(spec.keys.map((k) => k.key));
  let best = cands[0];
  let bestScore = -1;
  for (const c of cands) {
    const score = c.node.fields.filter((f) => keys.has(f.key)).length;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}
const dotted = (segs) => segs.join(".");
/** A ref in the old tree where the text now spells the type out: continue from the referenced tree so ids are kept by key. */
function adopt(prev, spec, ctx) {
  let p = prev;
  for (let n = 0; p && p.kind === "ref" && spec.kind !== "ref" && n < MAX_REF_DEPTH; n++) p = libById(ctx.lib, p.type)?.schema ?? null;
  return p && p.kind === "ref" && spec.kind !== "ref" ? null : p;
}
/** The node at this position changed kind in a way that has no id-by-key match: its values are re-read by name instead of asked about. */
function convert(p, to, ctx) {
  if (p.node.kind === "ref" ? to.kind === "ref" && to.type === p.node.type : !hasIds(p.node)) return;
  ctx.conv.push({ key: p.ptr.join("/"), from: p.node, to });
}

function diffNode(prev0, spec, ctx, op, np, hp, pp) {
  if (ctx.error) return ANY;
  const prev = adopt(prev0, spec, ctx);
  const prevAlts = prev ? (prev.kind === "union" ? prev.alts.map((node, j) => ({ node, ptr: [...pp, `|${j}`] })) : [{ node: prev, ptr: pp }]) : [];
  const single = prev && prev.kind !== "union";
  if (spec.kind === "ref") {
    const id = ctx.refId(spec.name);
    if (!id) {
      ctx.error = ctx.refLib ? `Unknown type @${spec.name}: add it to the Types list first` : `@${spec.name}: types can only be referenced where the repository's type list is known`;
      return ANY;
    }
    const node = { kind: "ref", type: id };
    if (single) convert(prevAlts[0], node, ctx);
    else for (const p of prevAlts) vanish(p, ctx, op);
    return node;
  }
  if (spec.kind === "union") {
    const used = new Set();
    const alts = spec.alts.map((a, i) => {
      const m = pickPrev(prevAlts.filter((p) => p.node.kind !== "ref"), used, a);
      if (m) used.add(m);
      return diffNode(m?.node, a, ctx, op, np, `${hp}|${i}`, m ? m.ptr : pp);
    });
    const node = { kind: "union", alts };
    if (single && !used.size) convert(prevAlts[0], node, ctx);
    else for (const p of prevAlts) if (!used.has(p)) vanish(p, ctx, op);
    return node;
  }
  const m = pickPrev(prevAlts, new Set(), spec);
  let node;
  switch (spec.kind) {
    case "int":
    case "float": {
      node = { kind: spec.kind };
      if (spec.min !== undefined) node.min = spec.min;
      if (spec.max !== undefined) node.max = spec.max;
      break;
    }
    case "enum":
    case "enumlist": node = { kind: spec.kind, choices: diffChoices(m, spec, ctx, np, hp) }; break;
    case "array":
    case "map": node = { kind: spec.kind, of: diffNode(m?.node.of, spec.of, ctx, [...op, "*"], [...np, "*"], `${hp}/*`, m ? [...m.ptr, "*"] : pp) }; break;
    case "struct": node = { kind: "struct", fields: diffFields(m, spec, ctx, op, np, hp) }; break;
    default: node = { kind: spec.kind };
  }
  if (!m && single) convert(prevAlts[0], node, ctx);
  else for (const p of prevAlts) if (p !== m) vanish(p, ctx, op);
  return node;
}
/** A node (or part of one) with no counterpart in the new text: each id under it needs an explicit answer. */
function vanish(p, ctx, op) {
  for (const e of entriesUnder(p.node, p.ptr, op, [])) settle(e, ctx, []);
}
/** Resolve one vanished entry: an explicit `null` answer drops it; a valid rename claims a new name; anything else leaves a question. */
function settle(entry, ctx, candidates) {
  const ans = ctx.answers && own(ctx.answers, entry.key) ? ctx.answers[entry.key] : undefined;
  if (ans === null) {
    ctx.dropped.push(entry);
    return { dropped: true };
  }
  if (typeof ans === "string" && candidates.includes(ans)) return { rename: ans };
  ctx.pending.push({ ...entry, candidates: [...candidates] });
  return { pending: true };
}
function diffChoices(m, spec, ctx, np, hp) {
  const old = m?.node.choices ?? [];
  const byLabel = new Map(old.map((c) => [c.label, c]));
  const next = new Set(spec.choices);
  const unmatchedNew = spec.choices.filter((l) => !byLabel.has(l));
  const claims = new Map();
  for (const c of old) {
    if (next.has(c.label)) continue;
    const r = settle({ kind: "choice", id: c.id, key: [...m.ptr, c.id].join("/"), name: c.label, path: dotted(np) }, ctx, unmatchedNew.filter((l) => !claims.has(l)));
    if (r.rename) claims.set(r.rename, c);
  }
  return spec.choices.map((label) => {
    const prevC = byLabel.get(label) ?? claims.get(label);
    return { id: prevC ? prevC.id : ctx.gen(CHOICE_PREFIX, ctx.used, `${hp}#${label}`), label };
  });
}
function diffFields(m, spec, ctx, op, np, hp) {
  const old = m?.node.fields ?? [];
  const byKey = new Map(old.map((f) => [f.key, f]));
  const next = new Set(spec.keys.map((k) => k.key));
  const unmatchedNew = spec.keys.filter((k) => !byKey.has(k.key)).map((k) => k.key);
  const claims = new Map();
  for (const f of old) {
    if (next.has(f.key)) continue;
    const r = settle({ kind: "field", id: f.id, key: [...m.ptr, f.id].join("/"), name: f.key, path: dotted(np) }, ctx, unmatchedNew.filter((l) => !claims.has(l)));
    if (r.rename) claims.set(r.rename, f);
  }
  return spec.keys.map((k) => {
    const prevF = byKey.get(k.key) ?? claims.get(k.key);
    const id = prevF ? prevF.id : ctx.gen(FIELD_PREFIX, ctx.used, `${hp}/${k.key}`);
    if (prevF) ctx.moved.push({ id, from: dotted([...op, prevF.key]), to: dotted([...np, k.key]) });
    return { id, key: k.key, spec: diffNode(prevF?.spec, k.spec, ctx, [...op, prevF ? prevF.key : k.key], [...np, k.key], `${hp}/${k.key}`, prevF ? [...m.ptr, prevF.id] : []) };
  });
}

/**
 * Text -> tree, keeping ids by key. `prev` is the current tree (null for a new type). `lib` finds types by id (any list that
 * holds them, e.g. all repositories). `opts.refLib` is THIS repository's type list: `@Name` is resolved against it only (without it
 * a reference is an error). Other opts: `answers` { [entry.key]: "<new key / word>" (renamed to it) | null (removed, values
 * dropped) }, `seed` (string: ids of new keys are derived from it and their place in the tree, so the same edit on two devices
 * gives the same ids; use the type id / column id), `gen` (id generator, tests).
 * Results:
 *   { status: "ok", tree (frozen), dropped: [{ kind, id, key, name, path }], converted: [{ key, from, to }], renames: [{ from, to }] }
 *   { status: "ask", pending: [{ kind: "field" | "choice", id, key, name, path, candidates: [new names] }] }  (answer each, call again)
 *   { status: "error", error }
 * `dropped` and `converted` are what rows must still go through (applyEdit / typeLibrary.purgeRowValues): removed entries lose
 * their values; a position whose kind changed (a struct became a Dictionary, a @Ref, a String...) has its values re-read by name,
 * so nothing is lost and no id leaks into a free-form value.
 * Nothing is dropped unless `answers` says null for that key.
 */
export function textToTree(text, prev, lib, opts = {}) {
  const r = parseType(text);
  if (!r.ok) return { status: "error", error: r.error };
  const ctx = {
    gen: opts.gen ?? contentIdGen(opts.seed ?? ""),
    used: prev ? treeIds(prev) : new Set(),
    answers: opts.answers ?? null,
    lib,
    refLib: Array.isArray(opts.refLib) ? opts.refLib : null,
    pending: [],
    dropped: [],
    conv: [],
    moved: [],
    error: "",
    refId: (name) => {
      const low = String(name).trim().toLowerCase();
      return (ctx.refLib ?? []).find((t) => String(t.name).trim().toLowerCase() === low)?.id ?? null;
    }
  };
  const tree = diffNode(prev ?? null, r.spec, ctx, [], [], "", []);
  if (ctx.error) return { status: "error", error: ctx.error };
  if (treeDepth(tree) > TEXT_DEPTH) return { status: "error", error: `The type is nested too deeply (at most ${TEXT_DEPTH} levels)` };
  if (ctx.pending.length) return { status: "ask", pending: ctx.pending };
  const renames = ctx.moved.filter((x) => x.from !== x.to && !x.from.includes("*") && !x.to.includes("*")).map(({ from, to }) => ({ from, to }));
  return { status: "ok", tree: deepFreeze(tree), dropped: ctx.dropped, converted: ctx.conv, renames };
}
/** Answers that remove every pending entry (the user confirmed "removed" for all). */
export const dropAll = (pending) => Object.fromEntries(pending.map((p) => [p.key, null]));

// ---------- value translation ----------

const idxCache = new WeakMap();
function idx(node) {
  let x = idxCache.get(node);
  if (!x) {
    if (node.kind === "struct") x = { byKey: new Map(node.fields.map((f) => [f.key, f])), byId: new Map(node.fields.map((f) => [f.id, f])) };
    else x = { byLabel: new Map(node.choices.map((c) => [c.label, c.id])), byId: new Map(node.choices.map((c) => [c.id, c.label])) };
    idxCache.set(node, x);
  }
  return x;
}
function deref(node, c) {
  let n = node;
  for (let d = 0; n && n.kind === "ref"; d++) {
    if (d > MAX_REF_DEPTH) return null;
    n = libById(c.lib, n.type)?.schema ?? null;
  }
  return n;
}
function conv(node, v, c, prev, depth) {
  if (v === null || v === undefined || depth > 200) return v;
  const n = deref(node, c);
  if (!n) return v;
  switch (n.kind) {
    case "struct": return convStruct(n, v, c, prev, depth);
    case "enum":
    case "enumlist": return Array.isArray(v) ? v.map((x) => convWord(n, x, c)) : convWord(n, v, c); // either shape: no id may leak when a type changes between the two
    case "array": return Array.isArray(v) ? v.map((x, i) => conv(n.of, x, c, Array.isArray(prev) ? prev[i] : undefined, depth + 1)) : v;
    case "map": {
      if (!isObj(v)) return v;
      const out = {};
      for (const k of Object.keys(v)) put(out, k, conv(n.of, v[k], c, isObj(prev) && own(prev, k) ? prev[k] : undefined, depth + 1));
      return out;
    }
    case "union": {
      const spec = treeToSpec(n, c.lib, c.toIds ? "names" : "ids");
      const at = shapeIndex(spec, v);
      return at < 0 ? v : conv(n.alts[at], v, c, prev, depth + 1);
    }
    default: return v;
  }
}
function convWord(n, v, c) {
  if (typeof v !== "string") return v;
  const x = idx(n);
  return c.toIds ? x.byLabel.get(v) ?? v : x.byId.get(v) ?? v;
}
function convStruct(n, v, c, prev, depth) {
  if (!isObj(v)) return v;
  const { byKey, byId } = idx(n);
  const out = {};
  if (c.toIds) {
    for (const f of n.fields) if (own(v, f.key)) put(out, f.id, conv(f.spec, v[f.key], c, isObj(prev) && own(prev, f.id) ? prev[f.id] : undefined, depth + 1));
    // anything else stays as written: an extra, or a key that already is an id (so converting a half-converted value is harmless)
    for (const k of Object.keys(v)) if (!byKey.has(k)) put(out, k, v[k]);
    // an extra that a field name hid in the names view (the stored value held both): keep it from the stored copy
    if (isObj(prev)) for (const k of Object.keys(prev)) if (!byId.has(k) && byKey.has(k) && own(prev, byKey.get(k).id) && !own(out, k)) put(out, k, prev[k]);
  } else {
    // a value written with names (an older device, a backup, an import) reads as well: a field with no id entry takes the entry under its name
    const adopted = new Set();
    for (const f of n.fields) {
      if (own(v, f.id)) put(out, f.key, conv(f.spec, v[f.id], c, undefined, depth + 1));
      else if (own(v, f.key) && !byId.has(f.key)) {
        adopted.add(f.key);
        put(out, f.key, conv(f.spec, v[f.key], c, undefined, depth + 1));
      }
    }
    for (const k of Object.keys(v)) {
      if (byId.has(k) || adopted.has(k) || byKey.has(k)) continue; // known id, adopted name, or an extra hidden behind a field of the same name
      put(out, k, v[k]);
    }
  }
  return out;
}
const ctxOf = (lib, toIds) => ({ lib, toIds });
/** A stored value (ids) as names: for display, editing, CSV, Markdown, MCP, formulas, filters. Unknown keys / words pass through. */
export function valueToNames(value, tree, lib) {
  return tree ? conv(tree, value, ctxOf(lib, false), undefined, 0) : value;
}
/**
 * A value in names as stored (ids). `opts.prev` is the stored value being replaced (keeps extras that a field name shadows).
 * Keys and words the tree does not know pass through, so converting a value that already holds ids (a re-run of a migration)
 * changes nothing in it.
 */
export function valueToIds(value, tree, lib, opts = {}) {
  return tree ? conv(tree, value, ctxOf(lib, true), opts.prev, 0) : value;
}

/**
 * Apply a confirmed type edit to a stored value: remove the entries in `edit.dropped` (struct entries and enum words) and re-read the
 * positions in `edit.converted` by name (old tree -> names -> new tree). `edit` is the ok-result of textToTree / setTypeText /
 * setColumnText (or any { dropped: [{key}|key], converted: [{key, from, to}] }). Keys are relative to the edited tree's root:
 * `opts.start` says the tree passed here IS that root, `opts.rootId` is the library type that was edited (a reference to it
 * starts the keys again); `lib` is the library before the edit, `opts.libNew` after it. Returns { value, changed }; the input is
 * never mutated.
 */
export function applyEdit(value, tree, edit, lib, opts = {}) {
  const e = {
    lib,
    libNew: opts.libNew ?? lib,
    rootId: opts.rootId ?? null,
    drop: new Set((edit?.dropped ?? []).map((d) => typeof d === "string" ? d : d.key)),
    conv: new Map((edit?.converted ?? []).map((x) => [x.key, x])),
    changed: false
  };
  const out = editWalk(tree, value, e, opts.start === false ? null : [], 0);
  return { value: out, changed: e.changed };
}
function editWalk(node, v, e, ptr, depth) {
  if (v === null || v === undefined || depth > 200 || !node) return v;
  if (ptr) {
    const cv = e.conv.get(ptr.join("/"));
    if (cv) {
      const out = valueToIds(valueToNames(v, cv.from, e.lib), cv.to, e.libNew);
      if (JSON.stringify(out) !== JSON.stringify(v)) e.changed = true;
      return out;
    }
  }
  let n = node;
  let p = ptr;
  for (let d = 0; n && n.kind === "ref"; d++) {
    if (d > MAX_REF_DEPTH) return v;
    if (e.rootId !== null && n.type === e.rootId) p = [];
    n = libById(e.lib, n.type)?.schema ?? null;
  }
  if (!n) return v;
  const keyOf = (id) => p ? [...p, id].join("/") : null;
  switch (n.kind) {
    case "struct": {
      if (!isObj(v)) return v;
      const out = {};
      const byId = idx(n).byId;
      for (const k of Object.keys(v)) {
        const f = byId.get(k);
        if (!f) {
          put(out, k, v[k]);
        } else if (p && e.drop.has(keyOf(k))) e.changed = true;
        else put(out, k, editWalk(f.spec, v[k], e, p ? [...p, k] : null, depth + 1));
      }
      return out;
    }
    case "enum":
    case "enumlist": {
      const ids = idx(n).byId;
      const gone = (x) => p && typeof x === "string" && ids.has(x) && e.drop.has(keyOf(x));
      if (Array.isArray(v)) {
        const out = v.filter((x) => !gone(x));
        if (out.length !== v.length) e.changed = true;
        return out;
      }
      if (gone(v)) {
        e.changed = true;
        return null;
      }
      return v;
    }
    case "array": return Array.isArray(v) ? v.map((x) => editWalk(n.of, x, e, p ? [...p, "*"] : null, depth + 1)) : v;
    case "map": {
      if (!isObj(v)) return v;
      const out = {};
      for (const k of Object.keys(v)) put(out, k, editWalk(n.of, v[k], e, p ? [...p, "*"] : null, depth + 1));
      return out;
    }
    case "union": {
      const at = shapeIndex(treeToSpec(n, e.lib, "ids"), v);
      return at < 0 ? v : editWalk(n.alts[at], v, e, p ? [...p, `|${at}`] : null, depth + 1);
    }
    default: return v;
  }
}

// ---------- validating a stored tree (data from files and sync is never trusted) ----------

/**
 * A clean, frozen copy of a tree, or null when it is not a usable tree (unknown kind, ids repeated among siblings, repeated
 * keys / words, ids outside [A-Za-z0-9_-], bad ranges, deeper than STORE_DEPTH).
 */
export function sanitizeTree(node) {
  const t = sanitize(node, 0);
  return t ? deepFreeze(t) : null;
}
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function sanitize(node, depth) {
  if (!isObj(node) || depth > STORE_DEPTH) return null;
  switch (node.kind) {
    case "string":
    case "bool":
    case "any":
    case "dict": return { kind: node.kind };
    case "int":
    case "float": {
      const s = { kind: node.kind };
      for (const k of ["min", "max"]) {
        if (node[k] === undefined) continue;
        if (typeof node[k] !== "number" || !Number.isFinite(node[k]) || (node.kind === "int" && !Number.isInteger(node[k]))) return null;
        s[k] = node[k];
      }
      if (s.min !== undefined && s.max !== undefined && s.min > s.max) return null;
      return s;
    }
    case "enum":
    case "enumlist": {
      if (!Array.isArray(node.choices)) return null;
      const labels = new Set();
      const ids = new Set(); // ids only have to be unique among siblings: inlining a type twice copies its ids
      const choices = [];
      for (const c of node.choices) {
        if (!isObj(c) || typeof c.label !== "string" || labels.has(c.label) || typeof c.id !== "string" || !ID_RE.test(c.id) || ids.has(c.id)) return null;
        labels.add(c.label);
        ids.add(c.id);
        choices.push({ id: c.id, label: c.label });
      }
      return { kind: node.kind, choices };
    }
    case "array":
    case "map": {
      const of = sanitize(node.of, depth + 1);
      return of ? { kind: node.kind, of } : null;
    }
    case "struct": {
      if (!Array.isArray(node.fields) || !node.fields.length) return null;
      const keys = new Set();
      const ids = new Set();
      const fields = [];
      for (const f of node.fields) {
        if (!isObj(f) || typeof f.key !== "string" || f.key === "" || f.key.includes(".") || keys.has(f.key)) return null;
        if (typeof f.id !== "string" || !ID_RE.test(f.id) || ids.has(f.id)) return null;
        keys.add(f.key);
        ids.add(f.id);
        const spec = sanitize(f.spec, depth + 1);
        if (!spec) return null;
        fields.push({ id: f.id, key: f.key, spec });
      }
      return { kind: "struct", fields };
    }
    case "union": {
      if (!Array.isArray(node.alts) || node.alts.length < 2) return null;
      const alts = node.alts.map((a) => sanitize(a, depth + 1));
      return alts.some((a) => !a || a.kind === "union") ? null : { kind: "union", alts };
    }
    case "ref": return typeof node.type === "string" && node.type ? { kind: "ref", type: node.type } : null;
    default: return null;
  }
}
