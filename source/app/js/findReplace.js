// Find and replace in a set of pages (a group or a folder). Pure: nothing is mutated; changed copies are returned.
//
// What is searched (opts.titles / opts.text / opts.props, all on by default):
//   titles : page.title (databases too: their rows are not members, only the title is covered).
//   text   : the text of paragraphs, headings, bulleted / numbered / to-do / toggle lists, quotes and callouts, table cells,
//            image captions and bookmark titles, at any depth (toggles, columns, nested lists).
//            NOT searched: code, math, plots, charts, flows, embeds, pivots, previews, database views, graphs, synced
//            blocks, image sources and bookmark URLs.
//   props  : the values of text and URL properties (a page's own and the value entries of Global / Linked ones).
// Inside text only plain runs are matched: inline tokens ({{link:…}}, {{icon:…}}, {{term:…}}, {{pref:…}}, formulas …),
// code spans, markdown link targets ](…) and block references (@<page>.<alias>) are never touched. A query is literal
// text (no regular expressions). Locked pages are found (flagged `locked`) but never replaced.
import { repoDefs } from "./repoProps.js";

const TEXT_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "bullet", "numbered", "todo", "toggle", "quote", "callout"]);
const PROTECTED = /\{\{(?:\\[\s\S]|[^}\\])*\}\}|`[^`\n]+`|\]\([^)\s]*\)|@[A-Za-z0-9-]{1,64}\.[A-Za-z0-9_-]{1,64}/g;
const PROP_TEXT_MAX = 5000;
const SNIPPETS = 3;
const CONTEXT = 32;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The matcher regex for a query (literal; flags g + u, and i unless matchCase). Null for an empty query. */
function matcher(query, { matchCase = false, wholeWord = false } = {}) {
  const q = String(query ?? "");
  if (!q) return null;
  const body = escapeRe(q);
  const src = wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body;
  return new RegExp(src, matchCase ? "gu" : "giu");
}
/** A replacement made safe for stored text: it can never open an inline token. */
const safeReplacement = (r) => String(r ?? "").replace(/\{\{/g, "{\\{");

/** Splits stored text into [{ text, plain }] runs; only plain runs are searched. */
function runs(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(PROTECTED)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), plain: true });
    out.push({ text: m[0], plain: false });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), plain: true });
  return out;
}
/** Counts matches in `text` (and collects snippets). `plainOnly`: skip tokens, code and link targets (block text). */
function scan(text, re, plainOnly, onHit) {
  let n = 0;
  for (const run of plainOnly ? runs(text) : [{ text, plain: true }]) {
    if (!run.plain) continue;
    for (const m of run.text.matchAll(re)) {
      n++;
      onHit?.(run.text, m.index, m[0]);
    }
  }
  return n;
}
/** `text` with every match replaced (plain runs only when `plainOnly`). Returns { text, count }. */
function replaceText(text, re, replacement, plainOnly) {
  let count = 0;
  const swap = (s) => s.replace(re, () => {
    count++;
    return replacement;
  });
  const out = plainOnly ? runs(text).map((r) => (r.plain ? swap(r.text) : r.text)).join("") : swap(text);
  return { text: out, count };
}

/** The text fields of a page as { label, get(), set(v), plain, max? } (works on a clone for replacing). */
function fields(page, opts, repo) {
  const out = [];
  const o = { titles: true, text: true, props: true, ...opts };
  if (o.titles && typeof page.title === "string") out.push({ label: "Title", plain: false, get: () => page.title, set: (v) => { page.title = v; } });
  if (o.text && Array.isArray(page.blocks)) {
    const visit = (list, depth) => {
      if (depth > 100) return;
      for (const b of list) {
        if (!b || typeof b !== "object") continue;
        if (TEXT_BLOCKS.has(b.type) && typeof b.text === "string") out.push({ label: "Text", plain: true, get: () => b.text, set: (v) => { b.text = v; } });
        else if (b.type === "table" && Array.isArray(b.cells)) {
          for (const row of b.cells) {
            if (!Array.isArray(row)) continue;
            row.forEach((c, i) => {
              if (typeof c === "string") out.push({ label: "Table", plain: true, get: () => row[i], set: (v) => { row[i] = v; } });
            });
          }
        } else if (b.type === "image" && typeof b.caption === "string") out.push({ label: "Caption", plain: true, get: () => b.caption, set: (v) => { b.caption = v; } });
        else if (b.type === "bookmark" && typeof b.title === "string") out.push({ label: "Bookmark", plain: true, get: () => b.title, set: (v) => { b.title = v; } });
        if (Array.isArray(b.children)) visit(b.children, depth + 1);
      }
    };
    visit(page.blocks, 0);
  }
  if (o.props && Array.isArray(page.props)) {
    const defType = new Map(repoDefs(repo).map((d) => [d.id, d.type]));
    for (const e of page.props) {
      if (!e || typeof e !== "object" || typeof e.value !== "string") continue;
      const type = e.repo ? defType.get(e.id) : e.type;
      if (type === "text" || type === "url") out.push({ label: String(e.name ?? "Property"), plain: false, max: PROP_TEXT_MAX, get: () => e.value, set: (v) => { e.value = v; } });
    }
  }
  return out;
}
const searchable = (p) => !!p && typeof p === "object" && p.type !== "repo" && p.type !== "sync" && !p.dbId;

/**
 * Finds `query` in the pages. Returns [{ pageId, count, snippets: [{ field, before, match, after }], locked }] for the
 * pages that hold at least one match (up to 3 snippets each). opts: { matchCase, wholeWord, titles, text, props, repo }.
 * `opts.repo` (the repository page) tells which Global / Linked properties are text.
 */
export function findInPages(pages, query, opts = {}) {
  const re = matcher(query, opts);
  if (!re) return [];
  const out = [];
  for (const p of pages ?? []) {
    if (!searchable(p)) continue;
    let count = 0;
    const snippets = [];
    for (const f of fields(p, opts, opts.repo)) {
      count += scan(String(f.get() ?? ""), re, f.plain, (text, i, match) => {
        if (snippets.length >= SNIPPETS) return;
        snippets.push({ field: f.label, before: (i > CONTEXT ? "…" : "") + text.slice(Math.max(0, i - CONTEXT), i), match, after: text.slice(i + match.length, i + match.length + CONTEXT) + (i + match.length + CONTEXT < text.length ? "…" : "") });
      });
    }
    if (count) out.push({ pageId: p.id, count, snippets, locked: !!p.locked });
  }
  return out;
}

/**
 * Replaces every match in the pages. Returns { changed: [page copies], skipped: { locked: [ids] }, counts: { pages, matches } };
 * pages without a change are not returned (their updatedAt stays as it is), locked pages are listed in `skipped.locked`.
 * A property value that would grow past the length limit is left as it was.
 */
export function replaceInPages(pages, query, replacement, opts = {}) {
  const re = matcher(query, opts);
  const out = { changed: [], skipped: { locked: [] }, counts: { pages: 0, matches: 0 } };
  if (!re) return out;
  const rep = safeReplacement(replacement);
  for (const p of pages ?? []) {
    if (!searchable(p)) continue;
    if (!findInPages([p], query, opts).length) continue;
    if (p.locked) {
      out.skipped.locked.push(p.id);
      continue;
    }
    const copy = structuredClone(p);
    let n = 0;
    for (const f of fields(copy, opts, opts.repo)) {
      const cur = String(f.get() ?? "");
      const r = replaceText(cur, re, f.plain ? rep : String(replacement ?? ""), f.plain);
      if (!r.count || r.text === cur) continue;
      if (f.max && r.text.length > f.max) continue;
      f.set(r.text);
      n += r.count;
    }
    if (!n) continue;
    out.changed.push(copy);
    out.counts.pages++;
    out.counts.matches += n;
  }
  return out;
}
