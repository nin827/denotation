// Read helpers for the Denotation MCP tools: Markdown with chips resolved to readable text (or the stored tokens),
// repository reference data (constants, statuses, Terms), links / backlinks and formula evaluation.
// Everything works on a snapshot `s` from tools.mjs and only ever resolves what the assistant may read: a chip that
// points at something unreadable reads "(no access)" and never shows that thing's title or value.
import { blocksToMarkdown } from "../app/js/blocks/markdown.js";
import { buildToken, tokenFallback, replaceTokens, stripInline } from "../app/js/blocks/inline.js";
import { find as findBlock, walk } from "../app/js/blocks/model.js";
import { exportInline, trefValue, crefValue, prefValue, extractLinks, uniqueEdges, headingList } from "../app/js/links.js";
import { findRepo, constantById, formatConstant, constantsOf, constantValue, constantResolver, statusById, statusList } from "../app/js/constants.js";
import { termsOf, categoriesOf, termById, termLabel, termDisplayOf, definitionText, isGroup } from "../app/js/terms.js";
import { evalExpression, lookupError, formatResult, formulaShown, check, applyFormulas, isErrorValue, formulaDbRefs } from "../app/js/formula.js";
import { findDbByRef } from "../app/js/dbNames.js";
import { resolveValue, matchKeys, listChipPresets, findChipPreset, resolvePreset, presetKey, previewMarkdown, previewLine } from "../app/js/preview.js";
import { findColumnLoose } from "../app/js/columnNames.js";
import { rowTitle as relRowTitle } from "../app/js/relations.js";

export const NO_ACCESS = "(no access)";
const norm = (x) => String(x ?? "").trim().toLowerCase();
const linkText = (t) => String(t || "Untitled").replace(/[[\]]/g, "");

/** The repository that owns a page or row (the app's rule: parent chain, else the first live repository), if readable. */
export function repoFor(s, x) {
  const at = s.pageMap.has(x) ? x : s.rowMap.get(x)?.dbId ?? null;
  const repo = at ? findRepo(s.pages, at) : null;
  return repo && s.readable(repo.id) ? repo : null;
}

/**
 * { databases } for an expression that names databases (#column.<db>.<col>, #row.<db>.<row>): the readable ones it refers to, with
 * readable rows only (a database the assistant cannot read is "not found"). {} when it names none.
 */
export function formulaDatabases(s, expr) {
  const dbs = s.readablePages.filter((p) => p.type === "database" && !p.sourceId);
  const out = [];
  for (const ref of formulaDbRefs(expr)) {
    const hit = findDbByRef(dbs, ref.v, { bracket: ref.br }).db;
    if (hit && !out.some((x) => x.db.id === hit.id)) out.push({ db: hit, rows: s.safeRows(hit.id), title: (r) => relRowTitle(hit, r) });
  }
  return out.length ? { databases: out } : {};
}

/** Formula environment for expressions without a row ({{= expr}}, evaluate_formula): readable databases only. */
export function formulaEnv(s, repo) {
  const dbs = s.readablePages.filter((p) => p.type === "database");
  const dbOf = (ref) => {
    const p = dbs.find((x) => x.id === ref) ?? dbs.find((x) => norm(x.title) === norm(ref));
    const d = p?.sourceId ? s.pageMap.get(p.sourceId) : p;
    return d && d.type === "database" && s.readable(d.id) ? d : null;
  };
  const cell = (db, row, key, colRef) => {
    const col = (db.columns ?? []).find((c) => c.id === colRef) ?? findColumnLoose(db.columns, colRef, { labels: false });
    if (!col) throw lookupError("#REF!", `no column "${colRef}" in ${db.title || "Untitled"}`);
    const v = row.values?.[col.id];
    if (v === undefined || v === null || v === "") return null;
    return typeof v === "object" ? resolveValue(db, [row], key, col.id).text : v;
  };
  const rowFor = (db, key) => {
    const hit = matchKeys(db, s.safeRows(db.id), [key])[0]?.rows[0];
    if (!hit) throw lookupError("#N/A", `no row with key "${key}" in ${db.title || "Untitled"}`);
    return hit;
  };
  const presets = listChipPresets(dbs).filter((x) => s.readable(x.db.id));
  return {
    constant: repo ? constantResolver(repo) : () => undefined,
    value: (dbRef, key, colRef) => {
      const db = dbOf(dbRef);
      if (!db) throw lookupError("#REF!", `database "${dbRef}" not found`);
      return cell(db, rowFor(db, key), key, colRef);
    },
    preset: (name, key) => {
      const hit = presets.find((x) => norm(x.preset.name) === norm(name));
      if (!hit) throw lookupError("#REF!", `preset "${name}" not found`);
      const k = key ?? hit.preset.key;
      if (!k) throw lookupError("#N/A", `preset "${name}" needs a key`);
      return cell(hit.db, rowFor(hit.db, k), k, hit.preset.colId);
    }
  };
}

/** blocksToMarkdown context shared by both modes: titles, synced blocks and embedded images, gated by read. */
export const baseCtx = (s) => ({
  pageTitle: (ref) => (s.readable(ref) ? s.titleOf(ref) : NO_ACCESS),
  syncBlocks: (ref) => {
    const p = s.pageMap.get(ref);
    return p && !p.trashedAt && s.allowed(ref, "read") ? (p.blocks ?? []).filter((b) => b.type !== "synced") : [];
  },
  // Embedded images are large data URLs: show a short reference that update_page/update_row map back.
  imageSrc: (b) => (String(b.src ?? "").startsWith("data:") ? `embedded:${b.id}` : b.src || "")
});

/** Raw mode: every token stays exactly as stored ({{const:id}}, {{link:id}}, ...), for lossless rewriting. */
const rawCtx = (s) => ({ ...baseCtx(s), inline: (n) => buildToken(n.kind, n.args) });

/**
 * Rendered mode: chips as the app shows them. Links read [Title](#page-<id>), constants their formatted value,
 * statuses their label, Terms **label**, @#term references the name / description, {{= expr}} its result, @@ block
 * references @alias, value / preset chips the looked-up value, embeds the embedded text.
 */
export function renderCtx(s, pageId) {
  const repo = repoFor(s, pageId);
  let env = null;
  const fenv = () => (env ??= formulaEnv(s, repo));
  const mode = repo ? termDisplayOf(repo) : "full";
  const termGet = (tid) => {
    const t = repo ? termById(repo, tid) : null;
    return t ? { ...t, text: termLabel(t, mode) } : null;
  };
  const pageLink = (x) => (s.readable(x) ? `[${linkText(s.titleOf(x))}](#page-${x})` : s.isLive(x) ? NO_ACCESS : "(deleted page)");
  const dataDb = (dbId) => {
    const p = s.pageMap.get(dbId);
    const d = p?.sourceId ? s.pageMap.get(p.sourceId) : p;
    return p && d && d.type === "database" && s.readable(p.id) && s.readable(d.id) ? d : null;
  };
  let embedFn = null;
  const inline = (n) => {
    const a0 = n.args?.[0];
    switch (n.kind) {
      case "link":
      case "xlink":
        return pageLink(a0);
      case "embed":
      case "xembed":
        return s.readable(a0) ? embedFn(n) : NO_ACCESS;
      case "page":
        return s.readable(a0) ? s.titleOf(a0) : s.isLive(a0) ? NO_ACCESS : "(deleted page)";
      case "const": {
        const c = repo ? constantById(repo, a0) : null;
        return c ? formatConstant(c) : tokenFallback(n);
      }
      case "status":
        return (repo && statusById(repo, a0)?.label) || tokenFallback(n);
      case "term": {
        const t = termGet(a0);
        return t ? `**${t.text.replace(/([*\\])/g, "\\$1")}**` : tokenFallback(n);
      }
      case "tref":
        return (repo && trefValue(termGet, a0, n.args[1])) ?? tokenFallback(n);
      case "cref":
      case "pref": {
        if (!s.readable(a0)) return s.isLive(a0) ? NO_ACCESS : tokenFallback(n);
        const get = (id) => (s.readable(id) ? s.pageMap.get(id) : null);
        const v = n.kind === "cref" ? crefValue(get, a0, n.args[1], n.args[2]) : prefValue(get, a0, n.args[1], (id) => (s.readable(id) ? s.titleOf(id) : NO_ACCESS));
        return v ?? tokenFallback(n);
      }
      case "formula": {
        const r = evalExpression(a0, { ...fenv(), ...formulaDatabases(s, a0) });
        return r.ok ? formatResult(r.value) : r.error;
      }
      case "bref":
      case "xbref": {
        if (!s.readable(a0)) return s.isLive(a0) ? NO_ACCESS : "(missing block)";
        const hit = findBlock(s.pageMap.get(a0)?.blocks ?? [], n.args[1])?.block;
        const t = hit ? hit.alias || stripInline(String(hit.text ?? "")).replace(/\s+/g, " ").trim().slice(0, 32) : "";
        return t ? `@${t}` : "(missing block)";
      }
      case "value": {
        const db = dataDb(a0);
        if (!db) return tokenFallback(n);
        const res = resolveValue(db, s.safeRows(db.id), n.args[1], n.args[2]);
        return res.state === "ok" ? res.text : tokenFallback(n);
      }
      case "preset": {
        const hit = findChipPreset(s.readablePages, a0);
        if (!hit || !s.readable(hit.db.id)) return tokenFallback(n);
        const res = resolvePreset(hit.db, hit.preset, s.safeRows(hit.db.id), n);
        return res.state === "ok" ? res.text : presetKey(n, hit.preset) || hit.preset.name;
      }
      case "plot":
        return "[graph]";
      case "chart":
        return "[chart]";
      default:
        return null; // date, check, math, img: the plain-text fallback
    }
  };
  const ctx = {
    ...baseCtx(s),
    pageLink,
    recordPreview: (b) => {
      const db = dataDb(b.dbId);
      return db ? previewMarkdown(b, db, s.safeRows(db.id)) ?? previewLine(db.title, b.keys) : null;
    },
    inline
  };
  embedFn = exportInline(s.readablePages, ctx);
  return ctx;
}

/** A block list as Markdown: rendered (default) or with the stored tokens (raw). */
export const toMarkdown = (s, blocks, pageId, { raw = false } = {}) =>
  blocksToMarkdown(Array.isArray(blocks) ? blocks : [], raw ? rawCtx(s) : renderCtx(s, pageId)).trim();

// Token kinds the vault exporter shows only as a generic word ("Constant", "Term"): pre-rendered into the text of
// exported copies so Markdown exports read like the app. Links, embeds, values, presets, dates and images are left to
// the exporter (it turns links into relative file links).
const PRE_KINDS = new Set(["const", "status", "page", "term", "tref", "cref", "pref", "formula", "bref", "xbref", "plot", "chart"]);
/** Copies of `blocks` with those chips replaced by their text (in block text and table cells). */
export function prerenderBlocks(s, blocks, pageId) {
  if (!Array.isArray(blocks)) return blocks;
  let ctx = null; // built only for blocks that hold chips (it indexes the readable pages)
  const fix = (text) => (typeof text === "string" && text.includes("{{")
    ? replaceTokens(text, (n) => (PRE_KINDS.has(n.kind) ? String((ctx ??= renderCtx(s, pageId)).inline(n) ?? tokenFallback(n)).replace(/\{\{/g, "{\\{") : null))
    : text);
  const out = structuredClone(blocks);
  walk(out, (b) => {
    if (typeof b.text === "string") b.text = fix(b.text);
    if (b.type === "table" && Array.isArray(b.cells)) b.cells = b.cells.map((r) => (Array.isArray(r) ? r.map(fix) : r));
  });
  return out;
}

// ---------- reference data ----------
/** Constants, statuses, Terms (with groups, levels, abbreviations) and term categories of one repository. */
export function referenceOf(repo) {
  const mode = termDisplayOf(repo);
  const terms = termsOf(repo);
  const byId = new Map(terms.map((t) => [t.id, t]));
  return {
    id: repo.id,
    title: repo.title || "Untitled",
    name: repo.name ?? null,
    label: repo.title || "Untitled",
    constants: constantsOf(repo).map((c) => ({ id: c.id, name: c.name, type: c.type, value: constantValue(c), text: formatConstant(c), ...(c.format ? { format: c.format } : {}) })),
    statuses: statusList(repo).map((x) => ({ id: x.id, label: x.label, hue: x.hue })),
    termDisplay: mode,
    termCategories: categoriesOf(repo),
    terms: terms.map((t) => {
      const def = t.definition ?? "";
      const text = definitionText(def, byId, mode);
      return {
        id: t.id, text: t.text, label: termLabel(t, mode),
        ...(t.abbr ? { abbr: t.abbr } : {}),
        ...(t.domain ? { domain: t.domain } : {}),
        ...(def ? { definition: text } : {}),
        ...(def && text !== def ? { definitionRaw: def } : {}),
        ...(t.category ? { category: t.category } : {}),
        ...(t.subcategory ? { subcategory: t.subcategory } : {}),
        ...(t.parentId ? { parentId: t.parentId } : {}),
        ...(t.level ? { level: t.level } : {}),
        ...(isGroup(t) ? { group: true, members: t.members } : {}),
        ...(t.hue != null ? { hue: t.hue } : {}),
        ...(t.icon ? { icon: t.icon } : {})
      };
    })
  };
}

// ---------- links ----------
const LINK_MAX = 500;
/** Outgoing links, backlinks, headings and block aliases of a readable page or row. */
export function linksOf(s, target) {
  const rec = s.pageMap.get(target) ?? s.rowMap.get(target);
  const info = (x) => {
    if (s.readable(x)) return { id: x, title: s.titleOf(x), ...(s.rowMap.has(x) && !s.pageMap.has(x) ? { kind: "row" } : { type: s.pageMap.get(x).type }) };
    return s.isLive(x) ? { id: x, access: false } : { id: x, missing: true };
  };
  const outgoing = uniqueEdges(extractLinks(rec)).slice(0, LINK_MAX).map((e) => ({ ...info(e.to), via: e.kind, ...(e.hidden ? { hidden: true } : {}), count: e.count }));
  const subpages = [];
  walk(rec.blocks ?? [], (b) => {
    if (b.type === "page" && typeof b.ref === "string" && subpages.length < LINK_MAX) subpages.push(info(b.ref));
  });
  const backlinks = [];
  const sources = [...s.readablePages, ...s.rows.filter((r) => r.blocks?.length && s.readable(r.id))];
  for (const src of sources) {
    if (backlinks.length >= LINK_MAX || src.id === target) continue;
    const hits = uniqueEdges(extractLinks(src).filter((l) => l.to === target));
    for (const e of hits) backlinks.push({ ...info(src.id), via: e.kind, ...(e.hidden ? { hidden: true } : {}), count: e.count, ...(s.archived(s.pageMap.get(src.id)) ? { archived: true } : {}) });
  }
  const aliases = [];
  walk(rec.blocks ?? [], (b) => {
    if (typeof b.alias === "string" && b.alias && aliases.length < LINK_MAX) aliases.push({ blockId: b.id, alias: b.alias, type: b.type, text: stripInline(String(b.text ?? "")).replace(/\s+/g, " ").trim().slice(0, 80) });
  });
  return { id: target, outgoing, ...(subpages.length ? { subpages } : {}), backlinks, headings: headingList(rec.blocks ?? []), aliases };
}

// ---------- formulas ----------
const EVAL_COL = "__mcp_eval__";
/**
 * Evaluate a formula over a readable database (column formula syntax: [Column], #self.x, ALL(...)): the row at `index`
 * of the readable rows (copies; computed cells that read unreadable rows are blank, relation cells list readable rows
 * only). Returns the raw value; nothing is written.
 */
export function evalOnDatabase(s, db, rows, index, expr) {
  const p = check(expr, { allowRow: true });
  if (!p.ok) return { ok: false, error: "#ERROR!", detail: p.error };
  if (!rows.length) return { ok: true, value: null, shown: "", note: "The database has no readable rows." };
  const list = rows.map((r) => ({ ...r, values: { ...r.values } }));
  // other formula columns keep their cached values (read as plain cells), so only this expression is computed
  const cols = [...db.columns.map((c) => (c.type === "formula" ? { ...c, type: "json" } : c)), { id: EVAL_COL, name: EVAL_COL, type: "formula", config: { expr } }];
  const repo = repoFor(s, db.id);
  applyFormulas(cols, list, {
    db,
    databases: formulaDatabases(s, expr).databases,
    relationTitles: (col, ids) => s.relatedRows(col, ids, true).map((r) => relRowTitle(s.targetDb(col), r)),
    title: (r) => relRowTitle(db, r),
    constants: repo ? constantResolver(repo) : () => undefined
  });
  const v = list[index].values[EVAL_COL] ?? null;
  return isErrorValue(v) ? { ok: false, value: v, error: v, row: list[index].id } : { ok: true, value: v, shown: formulaShown(expr, v), row: list[index].id };
}
