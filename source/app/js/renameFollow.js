// Rename follow-ups (ticket 031): things that name a column or a Select / Choice option by TEXT follow a rename.
// Pure (no DOM, no storage). The workspace asks the column editor's confirmed renames ("Was X renamed to Y?") and calls
// followTextRenames; everything here only applies a rename that is already decided.
//
// Covered: formula string literals compared directly with the column ([Status] = "Done", "Done" <> [Status],
// EXACT([Status], "Done")), automatic-callout rules (database, its row templates, its rows), graph style rules of the
// database's repository, custom views stored in view blocks (filters), and inline {{= value("db", "key", "col")}} text.
import { remapFilterValues } from "./dbviews.js";
import { followNamePaths } from "./formula.js";
import { findDbByRef } from "./dbNames.js";

const lower = (s) => String(s ?? "").trim().toLowerCase();
const quote = (s) => `"${String(s).replace(/"/g, '""')}"`;
const unq = (s) => s.replace(/""/g, '"');

/** The new text for `text` under a rename Map(old -> new): exact match first, then ignoring case and outer spaces. */
export function mapped(map, text, keep = null) {
  if (!(map instanceof Map) || typeof text !== "string") return null;
  if (map.has(text)) return map.get(text);
  if (keep?.has(text)) return null; // an option with exactly this text still exists: the text is about that option
  const key = lower(text);
  for (const [from, to] of map) if (lower(from) === key) return to;
  return null;
}
/** Lower-case names a column answers to (name and label, before and after an edit). */
export function columnNameSet(...cols) {
  const out = new Set();
  for (const c of cols) {
    if (!c) continue;
    for (const k of ["name", "label"]) if (typeof c[k] === "string" && c[k].trim()) out.add(lower(c[k]));
  }
  return out;
}

// ---------- formula string literals ----------
const ARITH = new Set(["&", "+", "-", "*", "/", "^", "%", "."]);
function scan(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < src.length && !(src[j] === '"' && src[j + 1] !== '"')) j += src[j] === '"' ? 2 : 1;
      if (j >= src.length) return null; // unterminated: leave the formula alone
      toks.push({ k: "str", s: i, e: j + 1, v: unq(src.slice(i + 1, j)) });
      i = j + 1;
      continue;
    }
    if (ch === "[") {
      const j = src.indexOf("]", i);
      if (j < 0) return null;
      toks.push({ k: "ref", s: i, e: j + 1, v: src.slice(i + 1, j).trim() });
      i = j + 1;
      continue;
    }
    if (ch === "#") {
      const m = /^#self\.(?:\[([^\]]*)\]|([A-Za-z_][A-Za-z0-9_]*))/i.exec(src.slice(i));
      if (m) {
        toks.push({ k: "ref", s: i, e: i + m[0].length, v: (m[1] ?? m[2]).trim() });
        i += m[0].length;
        continue;
      }
    }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (id) {
      toks.push({ k: "id", s: i, e: i + id[0].length, v: id[0] });
      i += id[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<>" || two === "!=" || two === "<=" || two === ">=") {
      toks.push({ k: "op", s: i, e: i + 2, v: two === "!=" ? "<>" : two });
      i += 2;
      continue;
    }
    toks.push({ k: "op", s: i, e: i + 1, v: ch === ";" ? "," : ch });
    i++;
  }
  // PROP("x") is one reference
  const out = [];
  for (let n = 0; n < toks.length; n++) {
    const t = toks[n];
    if (t.k === "id" && t.v.toUpperCase() === "PROP" && toks[n + 1]?.v === "(" && toks[n + 2]?.k === "str" && toks[n + 3]?.v === ")") {
      out.push({ k: "ref", s: t.s, e: toks[n + 3].e, v: toks[n + 2].v.trim() });
      n += 3;
    } else out.push(t);
  }
  return out;
}
const isArith = (t) => t?.k === "op" && ARITH.has(t.v);
/**
 * A formula with the string literals compared directly with column `isCol` renamed (Map old -> new): `[Col] = "A"`,
 * `"A" <> [Col]` and EXACT([Col], "A") either way round. Literals anywhere else, and comparisons that are only part of a
 * longer & / arithmetic operand, are kept as written.
 */
export function rewriteOptionLiterals(expr, isCol, map, { keep = null } = {}) {
  const src = String(expr ?? "");
  if (!(map instanceof Map) || !map.size || !src.includes('"')) return src;
  const toks = scan(src);
  if (!toks) return src;
  const hits = new Map(); // token index -> new text
  const consider = (ref, lit, exact = false) => {
    if (ref?.k !== "ref" || lit?.k !== "str" || !isCol(ref.v)) return;
    const to = exact ? (map.has(lit.v) ? map.get(lit.v) : null) : mapped(map, lit.v, keep); // EXACT() is case-sensitive
    if (to != null && to !== lit.v) hits.set(lit, to);
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k === "op" && (t.v === "=" || t.v === "<>")) {
      const a = toks[i - 1];
      const b = toks[i + 1];
      if (a?.k === "ref" && b?.k === "str" && !isArith(toks[i - 2]) && !isArith(toks[i + 2])) consider(a, b);
      else if (a?.k === "str" && b?.k === "ref" && !isArith(toks[i - 2]) && !isArith(toks[i + 2])) consider(b, a);
    } else if (t.k === "id" && t.v.toUpperCase() === "EXACT" && toks[i + 1]?.v === "(" && toks[i + 3]?.v === "," && toks[i + 5]?.v === ")") {
      consider(toks[i + 2], toks[i + 4], true);
      consider(toks[i + 4], toks[i + 2], true);
    }
  }
  if (!hits.size) return src;
  let out = "";
  let at = 0;
  for (const lit of [...hits.keys()].sort((x, y) => x.s - y.s)) {
    out += src.slice(at, lit.s) + quote(hits.get(lit));
    at = lit.e;
  }
  return out + src.slice(at);
}
/**
 * Formula and rollup formulas of a column list follow option renames. `edits` = Map(colId -> { map }); `before` = Map(colId -> old
 * column). Changes `columns` in place (a fresh column object where an expression changed); returns how many changed.
 */
export function followOwnFormulas(columns, before, edits) {
  const watched = [];
  for (const [id, e] of edits ?? []) {
    if (!e?.map?.size) continue;
    const col = columns.find((c) => c?.id === id);
    if (col && ["select", "multiSelect"].includes(col.type)) watched.push({ names: columnNameSet(col, before?.get(id)), map: e.map, keep: new Set(Array.isArray(col.config?.options) ? col.config.options : []) });
  }
  if (!watched.length) return 0;
  let n = 0;
  columns.forEach((c, i) => {
    const expr = c?.config?.expr;
    if (typeof expr !== "string" || !["formula", "rollup"].includes(c.type)) return;
    let next = expr;
    for (const w of watched) next = rewriteOptionLiterals(next, (ref) => w.names.has(lower(ref)), w.map, { keep: w.keep });
    if (next !== expr) {
      columns[i] = { ...c, config: { ...c.config, expr: next } };
      n++;
    }
  });
  return n;
}

// ---------- rules ----------
const RULE_VALUE_OPS = new Set(["is", "is not", "contains"]);
const GRAPH_VALUE_OPS = new Set(["is", "isNot", "contains", "notContains", "eq", "neq", "=", "!="]);
/**
 * Automatic-callout rules (`{ when: { prop, op, value } }`) after renames; null when nothing changed. Options: `names` (lower-case
 * names the edited column answers to) with `valueMap` (+ `keep`: options that still exist as written) rename values; `propRenames`
 * (Map old -> new, matched ignoring case, a single lookup per rule so swaps and chains are safe) and `labelRenames` (exact) rename properties.
 */
export function followCalloutRules(rules, { names = null, valueMap = null, keep = null, propRenames = null, labelRenames = null } = {}) {
  if (!Array.isArray(rules)) return null;
  let changed = false;
  const out = rules.map((r) => {
    const w = r?.when;
    if (!w || typeof w !== "object" || typeof w.prop !== "string") return r;
    const next = { ...w };
    if (names?.has(lower(w.prop)) && valueMap?.size && RULE_VALUE_OPS.has(w.op) && typeof w.value === "string") {
      const to = mapped(valueMap, w.value, keep);
      if (to != null && to !== w.value) next.value = to;
    }
    const pr = labelRenames?.has(w.prop) ? labelRenames.get(w.prop) : propRenames ? mapped(propRenames, w.prop) : null;
    if (pr != null && pr !== w.prop) next.prop = pr;
    if (next.value === w.value && next.prop === w.prop) return r;
    changed = true;
    return { ...r, when: next };
  });
  return changed ? out : null;
}
/**
 * What a repository's pages call things, so a graph rule (which applies to the WHOLE repository) is only rewritten when no other
 * property still uses the old text. Map(exact property name -> { open, vals }): from page properties (their options and values) and from
 * the columns (name and label) of every database page, except those `skip(dbId, column)` says are being renamed.
 * `open` = values unknown (not a Select / Choice column).
 */
export function graphUsage(pages, repoId, skip = () => false) {
  const byId = new Map((pages ?? []).map((p) => [p?.id, p]));
  const inRepo = (p) => {
    for (let q = byId.get(p.parentId), n = 0; q && n < 100; q = byId.get(q.parentId), n++) {
      if (q.id === repoId) return true;
    }
    return false;
  };
  const use = new Map();
  const add = (name, vals) => {
    if (typeof name !== "string" || !name.trim()) return;
    const key = name.trim();
    const u = use.get(key) ?? use.set(key, { open: false, vals: new Set() }).get(key);
    if (vals === null) u.open = true;
    else for (const v of vals) u.vals.add(lower(v));
  };
  for (const p of pages ?? []) {
    if (!p || p.template || p.id === repoId || !inRepo(p)) continue;
    for (const prop of Array.isArray(p.props) ? p.props : []) {
      const vals = [...(Array.isArray(prop?.options) ? prop.options : []), ...(Array.isArray(prop?.value) ? prop.value : [prop?.value])].filter((v) => typeof v === "string");
      add(prop?.name, vals);
    }
    if (p.type === "database" && !p.sourceId) {
      for (const c of Array.isArray(p.columns) ? p.columns : []) {
        if (!c || skip(p.id, c)) continue;
        const vals = ["select", "multiSelect"].includes(c.type) && Array.isArray(c.config?.options) ? c.config.options.filter((o) => typeof o === "string") : null;
        add(c.name, vals);
        if (typeof c.label === "string") add(c.label, vals);
      }
    }
  }
  return use;
}
/**
 * Graph style rules (`{ when: [{ prop, op, value }] }`) after renames; null when nothing changed. A property is renamed only on an
 * exact match (graph rules match property names exactly) and option values follow for properties that answer to `names`. `usage`
 * (graphUsage) keeps a rule as it is while another property of the repository still uses the old name or option.
 */
export function followGraphRules(rules, { names = null, valueMap = null, keep = null, propRenames = null, usage = null } = {}) {
  if (!Array.isArray(rules)) return null;
  let changed = false;
  const one = (c) => {
    if (!c || typeof c !== "object" || typeof c.prop !== "string") return c;
    const next = { ...c };
    const used = usage?.get(c.prop.trim());
    if (names?.has(lower(c.prop)) && valueMap?.size && GRAPH_VALUE_OPS.has(c.op ?? "is") && typeof c.value === "string") {
      const to = mapped(valueMap, c.value, keep);
      if (to != null && to !== c.value && !(used && (used.open || used.vals.has(lower(c.value))))) next.value = to;
    }
    if (propRenames?.has(c.prop) && propRenames.get(c.prop) !== c.prop && !used) next.prop = propRenames.get(c.prop);
    if (next.value === c.value && next.prop === c.prop) return c;
    changed = true;
    return next;
  };
  const out = rules.map((r) => {
    if (!r || typeof r !== "object" || r.when == null) return r;
    const before = r.when;
    const when = Array.isArray(before) ? before.map(one) : one(before);
    return when === before || (Array.isArray(when) && when.every((x, i) => x === before[i])) ? r : { ...r, when };
  });
  return changed ? out : null;
}

// ---------- inline {{= value("db", "key", "col")}} ----------
const FORMULA_RE = /\{\{=([\s\S]*?)\}\}/g;
const VALUE_RE = /\b(value\s*\(\s*)("(?:[^"]|"")*")(\s*[,;]\s*"(?:[^"]|"")*"\s*[,;]\s*)("(?:[^"]|"")*")(\s*\))/gi;
/**
 * Text with the column argument of inline value() lookups renamed in ONE pass: `renames` = Map(lower-case old name -> new name), so a
 * swap or a chain never applies twice. Only lookups whose database argument is one of `dbRefs` (lower-case ids and titles) change.
 * Returns the same string when unchanged.
 */
export function renameValueColumn(text, dbRefs, renames) {
  if (typeof text !== "string" || !text.includes("{{=")) return text;
  return text.replace(FORMULA_RE, (whole, inner) => {
    const next = inner.replace(VALUE_RE, (m, a, db, mid, col, end) => {
      const to = dbRefs.has(lower(unq(db.slice(1, -1)))) ? renames.get(lower(unq(col.slice(1, -1)))) : null;
      return to != null ? `${a}${db}${mid}${quote(to)}${end}` : m;
    });
    return next === inner ? whole : `{{=${next}}}`;
  });
}

// ---------- blocks ----------
function walkBlocks(blocks, fn) {
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b || typeof b !== "object") continue;
    fn(b);
    if (Array.isArray(b.children)) walkBlocks(b.children, fn);
  }
}
/** Rewrites every inline text field of a block list (text, table cells). Returns true when something changed. */
function mapText(blocks, f) {
  let changed = false;
  walkBlocks(blocks, (b) => {
    if (typeof b.text === "string") {
      const n = f(b.text);
      if (n !== b.text) {
        b.text = n;
        changed = true;
      }
    }
    if (Array.isArray(b.cells)) {
      for (const row of b.cells) {
        if (!Array.isArray(row)) continue;
        row.forEach((c, i) => {
          if (typeof c !== "string") return;
          const n = f(c);
          if (n !== c) {
            row[i] = n;
            changed = true;
          }
        });
      }
    }
  });
  return changed;
}

/**
 * Applies a decided column / option rename to everything that names it by text. Changes the given objects IN PLACE and returns
 * { pages: [changed pages], rows: [changed rows] } for the caller to save.
 *   db           the database page (new columns already set)
 *   pages, rows  every other page / every row of the workspace (rows of `db` included: row rules follow)
 *   oldColumns   db's columns before the edit
 *   edits        Map(colId -> { map: Map(old -> new) }) confirmed option renames
 */
export function followTextRenames({ db, pages = [], rows = [], oldColumns = [], edits = new Map() }) {
  const was = new Map((oldColumns ?? []).map((c) => [c?.id, c]));
  const cols = Array.isArray(db?.columns) ? db.columns : [];
  // name / label renames, by column (one Map each, so every lookup is a single step: swaps and chains are safe)
  const nameRenames = new Map(); // old name -> new name (matched ignoring case by rules, exact by graph rules)
  const labelRenames = new Map(); // old label -> new label (exact)
  const renamedIds = new Set();
  for (const c of cols) {
    const w = was.get(c?.id);
    if (!w) continue;
    if (typeof w.name === "string" && typeof c.name === "string" && w.name !== c.name) {
      nameRenames.set(w.name, c.name);
      renamedIds.add(c.id);
    }
    const lw = typeof w.label === "string" ? w.label.trim() : "";
    const lc = typeof c.label === "string" ? c.label.trim() : "";
    if (lw && lc && lw !== lc) {
      labelRenames.set(lw, lc);
      renamedIds.add(c.id);
    }
  }
  // per option-edited column: the names it answers to and its renames
  const watched = [];
  for (const [id, e] of edits ?? []) {
    const col = cols.find((c) => c?.id === id);
    if (col && ["select", "multiSelect"].includes(col.type) && e?.map?.size) {
      watched.push({ id, names: columnNameSet(col, was.get(id)), map: e.map, edit: e, keep: new Set(Array.isArray(col.config?.options) ? col.config.options : []) });
    }
  }
  if (!nameRenames.size && !labelRenames.size && !watched.length) return { pages: [], rows: [] };

  const changedPages = new Set();
  const changedRows = new Set();
  const valueSteps = (rules, fn) => {
    let any = false;
    for (const w of watched) {
      const next = fn(rules, { names: w.names, valueMap: w.map, keep: w.keep });
      if (next) {
        rules = next;
        any = true;
      }
    }
    return { rules, any };
  };
  /** Callout rules: values always; property names only where `renameProps` (the database and its templates already follow names, see columnNames.followColumnRenames). */
  const calloutRules = (holder, set, { names }) => {
    if (!Array.isArray(holder?.autoCallouts)) return;
    let { rules, any } = valueSteps(holder.autoCallouts, followCalloutRules);
    const next = followCalloutRules(rules, names ? { propRenames: nameRenames, labelRenames } : { labelRenames });
    if (next) {
      rules = next;
      any = true;
    }
    if (any) {
      holder.autoCallouts = rules;
      set.add(holder);
    }
  };
  calloutRules(db, changedPages, { names: false });
  for (const p of pages) if (p?.templateFor === db.id) calloutRules(p, changedPages, { names: false });
  for (const r of rows) if (r?.dbId === db.id) calloutRules(r, changedRows, { names: true });

  // graph style rules of the database's repository: only where no other property of the repository uses the old text
  const byId = new Map(pages.map((p) => [p?.id, p]));
  byId.set(db.id, db);
  let repo = null;
  for (let p = byId.get(db.parentId), n = 0; p && n < 100; p = byId.get(p.parentId), n++) if (p.type === "repo") {
    repo = p;
    break;
  }
  if (repo && Array.isArray(repo.graphRules)) {
    const all = [db, ...pages];
    const usage = graphUsage(all, repo.id, (dbId, c) => dbId === db.id && (renamedIds.has(c.id) || watched.some((w) => w.id === c.id)));
    let rules = repo.graphRules;
    let any = false;
    for (const w of watched) {
      const next = followGraphRules(rules, { names: w.names, valueMap: w.map, keep: w.keep, usage });
      if (next) {
        rules = next;
        any = true;
      }
    }
    const next = followGraphRules(rules, { propRenames: new Map([...nameRenames, ...labelRenames]), usage });
    if (next) {
      rules = next;
      any = true;
    }
    if (any) {
      repo.graphRules = rules;
      changedPages.add(repo);
    }
  }

  // view blocks (custom views) that show this database, and inline value() lookups
  const dbRefs = new Set([lower(db.id)]);
  const views = new Set([db.id]);
  const everyone = [db, ...pages].filter((p) => p?.type === "database").sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  for (const p of pages) if (p?.sourceId === db.id) {
    views.add(p.id);
    dbRefs.add(lower(p.id));
  }
  // a title names this database only when a lookup by that title resolves to it (the first database of that title, or the source of a linked view)
  for (const p of [db, ...pages]) {
    if (p?.type !== "database" || !p.title || (p.id !== db.id && p.sourceId !== db.id)) continue;
    const first = everyone.find((x) => lower(x.title) === lower(p.title));
    if (first && (first.sourceId ?? first.id) === db.id) dbRefs.add(lower(p.title));
  }
  const valueRenames = new Map([...nameRenames].map(([from, to]) => [lower(from), to]));
  const fixBlocks = (holder, set) => {
    if (!Array.isArray(holder?.blocks)) return;
    let did = false;
    if (watched.length) {
      walkBlocks(holder.blocks, (b) => {
        if (b.type !== "dbview" || !b.view || !views.has(b.sourceId)) return;
        for (const w of watched) if (remapFilterValues([b.view], w.id, w.edit)) did = true;
      });
    }
    if (valueRenames.size && mapText(holder.blocks, (t) => renameValueColumn(t, dbRefs, valueRenames))) did = true;
    if (did) set.add(holder);
  };
  for (const p of [db, ...pages]) fixBlocks(p, changedPages);
  for (const r of rows) fixBlocks(r, changedRows);
  return { pages: [...changedPages], rows: [...changedRows] };
}

/**
 * Load-time name migration (lowercase names, see columnNames.planNames): the #column / #row parts and the VALUE("db", key,
 * "col") strings of every formula and rollup formula that name a renamed database or column. Parts are resolved against
 * the OLD names in `list` (exact name first, then ignoring case; a bracketed part is a database title first), so when
 * Foo becomes foo_2 beside an existing foo, #column.foo keeps naming foo. `colRenames` = Map(dbId -> Map(colId -> { to })),
 * `dbRenames` = Map(dbId -> new name), `current(id)` = the copy of a page already changed by an earlier step (its own
 * [x] references may be rewritten already), or undefined. Pure. Returns Map(id -> changed copy).
 */
export function followNameRenames(list, colRenames = new Map(), dbRenames = new Map(), current = () => undefined) {
  if (!colRenames.size && !dbRenames.size) return new Map();
  const dbs = (Array.isArray(list) ? list : []).filter((p) => p && p.type === "database" && !p.sourceId && Array.isArray(p.columns));
  const cache = new Map();
  const resolveDb = (seg) => {
    const k = (seg.br ? "[" : "") + seg.v;
    if (!cache.has(k)) cache.set(k, findDbByRef(dbs, seg.v, { bracket: seg.br }).db ?? null);
    return cache.get(k);
  };
  const dbTo = (db, seg) => {
    const to = dbRenames.get(db.id);
    if (to == null || typeof db.name !== "string") return null;
    if (seg.br && lower(db.title) === lower(seg.v)) return null; // a title, not the name
    return lower(seg.v) === lower(db.name) ? to : null;
  };
  const colTo = (db, text) => {
    const m = colRenames.get(db.id);
    if (!m) return null;
    const t = String(text ?? "").trim();
    const c = db.columns.find((x) => x?.name === t) ?? db.columns.find((x) => typeof x?.name === "string" && lower(x.name) === lower(t));
    return c ? m.get(c.id)?.to ?? null : null;
  };
  const out = new Map();
  for (const p of dbs) {
    const base = current(p.id) ?? p;
    (base.columns ?? []).forEach((c, i) => {
      const expr = c?.config?.expr;
      if (typeof expr !== "string" || !(c.type === "formula" || c.type === "rollup")) return;
      const next = followNamePaths(expr, { own: p, resolveDb, dbTo, colTo });
      if (next === expr) return;
      if (!out.has(p.id)) out.set(p.id, JSON.parse(JSON.stringify(base)));
      out.get(p.id).columns[i].config.expr = next;
    });
  }
  return out;
}
