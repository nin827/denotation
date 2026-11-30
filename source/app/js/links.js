// Page links, block references, embeds and term references: pure core (no DOM, no storage). Node imports this, so keep it that way.
//
// STORAGE FORMAT (inside a block's `text`, or a table cell), by id so links survive renames and moves:
//   {{link:<pageId>}}                          a link; shown text follows the page's current title
//   {{xlink:<pageId>}}                         the same link, hidden: draws no graph edge
//   {{bref:<pageId>|<blockId>}}                a reference to one block (shown as "@" + its alias or text); {{xbref:...}} = hidden
//   {{embed:<pageId>|p|}}                      a whole page, shown inline (read-only)
//   {{embed:<pageId>|h|<headingBlockId>}}      a heading section of that page
//   {{embed:<pageId>|b|<blockId>,<blockId>}}   chosen blocks (1..EMBED_MAX_BLOCKS, order kept as chosen)
//   {{xembed:...}}                             any embed above, hidden from the graph
//   {{tref:<termId>|description}} or |name     a technical reference: the Term's current description / name as plain text
//   {{cref:<dbId>|<colId>|description}} or |name or |label   a technical reference to a database column: its description, its
//                                              identifier name, or its label (the name when it has none)
//   {{pref:<pageId>|<propId>}}                 a technical reference to one page property: its current value as text
// They are ordinary inline tokens (blocks/inline.js grammar, ids match [A-Za-z0-9_-]{1,64}, so UUIDs fit), and
// they coexist with the older forms: `[text](#page-<id>)` markdown links, `@<pageId>.<blockId or alias>` plain block
// references (blocks/inline.js) and `{{page:<id>}}` chips still render as before and count as links in `extractLinks`.
//
// Why tokens and not `[Title](#page-id)`: that form stores the title, which goes stale on rename, and has no room
// for the hidden flag or for embed targets. Reusing the token grammar gives escaping, code-span and `\` handling,
// validation and `replaceNthToken` for free, and `{{` can't collide with markdown.
//
// TYPED SYNTAX (what the user types; converted to tokens by parseWikiSyntax, back by toWikiSyntax):
//   [[Title]]  x[[Title]]                       link / hidden link
//   [[Page#box]]                                a link to a flowchart box (a markdown link, only when no page has that whole title)
//   ![[Title]]                                  a plain link too (the `!` is dropped)
//   ![[Title][Heading text]]  ![[Title](blockId, blockId)]   embed of a heading section / of chosen blocks
//   @@page  x@@page                             a link / hidden link to a page (alias, id or title with spaces as _ or -; unknown stays text)
//   @@page.alias  @@page.alias.child  x@@...    block reference ({{bref}} / {{xbref}}); page = id or title with spaces as _ or -;
//                                               each further .name steps into a block inside the previous one; `@@#self.alias` = this
//                                               page (the older `@@.alias` still reads the same)
//   !@@page  !@@page.alias[.child]  x!@@...     embed of the whole page ({{embed:<pageId>|p|}}) or of one block; `x` = {{xembed:...}}
//   @#term.<Term name>.description  (or .name)  technical reference ({{tref:<termId>|description}}); `<domain>:<name>` picks the
//                                               Term of that domain (`@#term.stat:Block.description`)
//   @#column.<Column>.description  (or .name / .label)   a column of this page's database, or `@#column.<Database>.<Column>.…` / `#self`
//   @#page.<Page>.<property>                    a page property (`@#page.#self.Status`); other `@#xxx.` prefixes stay literal text
// Rules: titles and heading text may not contain  [ ] { } ` \  or a newline (use the picker for those; a stored
// token never has this limit). Matching is case-insensitive, trimmed, inner whitespace collapsed. The `x` must be
// at a word boundary (`box[[A]]` is the word "box" plus a normal link). Typed syntax is ignored in code spans, after
// a backslash (`\[[A]]`) and inside existing tokens. Only call these on inline text (not on code blocks).
import { scanTokens, readToken, buildToken, parseInline, stripInline, isTokenId, replaceTokens, tokenFallback, EMBED_MAX_BLOCKS } from "./blocks/inline.js";
import { isTexty, find, plainText } from "./blocks/model.js";
import { blocksToMarkdown } from "./blocks/markdown.js";
import { findColumnLoose, colLabel } from "./columnNames.js";
import { propText } from "./pageProps.js";

export { EMBED_MAX_BLOCKS };

// ---------- small helpers ----------
const isObj = (v) => v !== null && typeof v === "object";
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const HEADING = /^h([1-4])$/;
/** Case-insensitive, trimmed, inner whitespace collapsed: how titles and heading texts are compared. */
export const normTitle = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
/** Accepts a function id -> page, a Map, an array of pages or a plain object keyed by id. Returns a getter. */
export function pageGetter(pages) {
  if (typeof pages === "function") return pages;
  if (pages instanceof Map) return (id) => pages.get(id);
  if (Array.isArray(pages)) {
    const idx = new Map();
    for (const p of pages) if (isObj(p) && typeof p.id === "string") idx.set(p.id, p);
    return (id) => idx.get(id);
  }
  if (isObj(pages)) return (id) => (Object.hasOwn(pages, id) ? pages[id] : undefined);
  return () => undefined;
}
/** Null-safe depth-first walk over a block list (document order). fn(block, parentList). */
function eachBlock(blocks, fn) {
  if (!Array.isArray(blocks)) return;
  for (const b of blocks) {
    if (!isObj(b)) continue;
    fn(b, blocks);
    eachBlock(b.children, fn);
  }
}
/** Inline strings of one block (its own, not its children's): text of text-like blocks and table cells. */
function blockTexts(b) {
  if (isTexty(b)) return typeof b.text === "string" ? [b.text] : [];
  if (b.type === "table" && Array.isArray(b.cells)) return b.cells.flat().filter((c) => typeof c === "string");
  return [];
}
/** The pages `resolveTitle(title)` offers (one, several or none), keeping only objects with a valid token id. */
const candidates = (resolveTitle, title) => asList(resolveTitle?.(title)).filter((c) => isObj(c) && isTokenId(c.id));
const pageBlocks = (p) => (Array.isArray(p?.blocks) ? p.blocks : []);

// ---------- typed syntax <-> tokens ----------
const T = "[^\\[\\]\\n\\r{}`\\\\]+"; // a title / heading text
const LINK_RE = new RegExp(`\\[\\[(${T})\\]\\]`, "y");
const EMBED_H_RE = new RegExp(`!\\[\\[(${T})\\]\\[(${T})\\]\\]`, "y");
const EMBED_B_RE = new RegExp(`!\\[\\[(${T})\\]\\(([A-Za-z0-9_-]+(?: *, *[A-Za-z0-9_-]+)*)\\)\\]`, "y");
// typed block references: @@page.alias or @@page.alias.child (x@@... = hidden, no graph edge), no spaces. The page is an id or
// a title (spaces written as _ or -); a bare @@.alias means the page being edited. Each further .name steps into a block
// inside the previous one (a block id or alias).
const BREF_RE = /@@([^\s@[\]{}`\\.]*)((?:\.[\p{L}\p{N}_-]{1,64})+)(?![\p{L}\p{N}_-])/uy;
// !@@Page (whole page): the page is an id or a title with spaces written as _ or -; not followed by .name (that is a block embed)
const EPAGE_RE = /@@([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}_-])/uy;
// @#term.<name>.description | .name  (name: up to 80 characters, the shortest that is followed by .description / .name)
const TREF_RE = /@#term\.([^\n\r{}`\\[\]]{1,80}?)\.(description|name)(?![\p{L}\p{N}_])/uy;
/** Lookup of a term by name for `@#term.` references: (name, parseOpts) => termId | null. Registered by ui/plugins/techRefs.js. */
let termLookup = null;
export const setTermLookup = (fn) => {
  termLookup = typeof fn === "function" ? fn : null;
};
const SELF_REF = "#self";
const isSelfRef = (t) => normTitle(t) === SELF_REF;
const listOf = (opts) => (Array.isArray(opts.pages) ? opts.pages : opts.pages instanceof Map ? [...opts.pages.values()] : []);
/** The database the page being edited stands for: itself, the source of a linked view, or null. */
function contextDb(opts) {
  const id = opts.self?.id;
  const p = (id && opts.pageGet?.(id)) || null;
  const src = isObj(p) && p.sourceId ? opts.pageGet?.(p.sourceId) : null;
  if (isObj(src) && src.type === "database") return src;
  return isObj(p) && p.type === "database" ? p : null;
}
/** The one database a name means (a linked view counts as its source), or null when unknown or ambiguous. */
function dbByName(name, opts) {
  if (isSelfRef(name)) return contextDb(opts);
  const want = normTitle(name);
  if (!want) return null;
  const hits = new Map();
  for (const p of listOf(opts)) {
    if (!isObj(p) || normTitle(p.title) !== want) continue;
    const d = p.type === "database" ? p : p.sourceId ? opts.pageGet?.(p.sourceId) : null;
    if (isObj(d) && d.type === "database") hits.set(d.id, d);
  }
  return hits.size === 1 ? [...hits.values()][0] : null;
}
/** [dbId, columnId] for the core of `@#column.<core>.<field>`, or null. */
function resolveColumnRef(core, opts) {
  const self = contextDb(opts);
  const inDb = (db, ref) => {
    const c = isObj(db) && ref.trim() ? findColumnLoose(db.columns, ref.trim()) : null;
    return c && isTokenId(c.id) && isTokenId(db.id) ? [db.id, c.id] : null;
  };
  const t = core.trim();
  const lead = /^#self\.(.+)$/i.exec(t);
  if (lead) return inDb(self, lead[1]);
  // a core with a dot is Database.Column: do not let the loose match ("Orders.price" -> orders_price) read it as a column here
  const whole = t.includes(".") ? null : inDb(self, t);
  if (whole) return whole;
  for (let i = t.indexOf("."); i > 0; i = t.indexOf(".", i + 1)) {
    const r = inDb(dbByName(t.slice(0, i), opts), t.slice(i + 1));
    if (r) return r;
  }
  return null;
}
/**
 * `@#column.<core>.<field>` at s[i], field = description | name | label. The core is the longest text before a `.field` that
 * names a known column (a column may itself be called name or description). Returns { end, ids, field }, { miss: true }
 * when the shape is there but nothing resolves, or null.
 */
function matchColumnRef(s, i, opts) {
  const from = i + 9;
  const m = /^[^\n\r{}`\\[\]]{1,200}/u.exec(s.slice(from, from + 260));
  if (!m) return null;
  const tail = m[0];
  const hits = [];
  for (const f of tail.matchAll(/\.(description|name|label)(?![\p{L}\p{N}_])/gu)) if (f.index > 0) hits.push(f);
  for (let k = hits.length - 1; k >= 0; k--) {
    const ids = resolveColumnRef(tail.slice(0, hits[k].index), opts);
    if (ids) return { end: from + hits[k].index + hits[k][0].length, ids, field: hits[k][1] };
  }
  return hits.length ? { miss: true } : null;
}
/** The one page a name means (`#self`, an id, or a unique title), as the full page (with props), or null. */
function pageForRef(name, resolveTitle, opts) {
  if (isSelfRef(name)) {
    if (opts.selfIsRow) return null; // a row page's id is its database's: `#self` has no page properties there
    const id = opts.self?.id;
    return (id && opts.pageGet?.(id)) || (isObj(opts.self) && Array.isArray(opts.self.props) ? opts.self : null);
  }
  const t = name.trim();
  if (!t) return null;
  const byId = opts.pageGet?.(t);
  if (isObj(byId)) return byId;
  const c = candidates(resolveTitle, t);
  return c.length === 1 ? opts.pageGet?.(c[0].id) ?? c[0] : null;
}
/** What a property answers to in typed references: its name and its label (ignoring case and repeated spaces). */
const propKeys = (p) => [p.name, p.label].filter((x) => typeof x === "string" && x.trim()).map(normTitle);
const propByName = (page, name) => {
  const want = normTitle(name);
  if (!want || !Array.isArray(page?.props)) return null;
  const ok = page.props.filter((p) => isObj(p) && isTokenId(p.id));
  return ok.find((p) => normTitle(p.name) === want) ?? ok.find((p) => propKeys(p).includes(want)) ?? null;
};
/**
 * `@#page.<Page>.<property>` at s[i]: { end, pageId, propId } for the longest text that names a known page and property;
 * { miss: true } when it names none; { defer: true } while typing (`opts.typing`) when a space follows a name that another
 * property of that page continues ("Status" before "Status note"); null when there is no property part.
 */
function matchPageRef(s, i, resolveTitle, opts) {
  const from = i + 7;
  const m = /^[^\n\r{}`\\[\]]{1,160}/u.exec(s.slice(from, from + 200));
  if (!m) return null;
  const tail = m[0];
  for (let e = tail.length; e >= 3; e--) {
    if (/\s/.test(tail[e - 1]) || WORD.test(s[from + e] ?? "")) continue;
    const seg = tail.slice(0, e);
    for (let d = seg.indexOf("."); d > 0; d = seg.indexOf(".", d + 1)) {
      const page = pageForRef(seg.slice(0, d), resolveTitle, opts);
      const prop = page && propByName(page, seg.slice(d + 1));
      if (!prop || !isTokenId(page.id)) continue;
      if (opts.typing && s[from + e] === " ") {
        const typed = normTitle(seg.slice(d + 1));
        const w = `${typed} `;
        if (page.props.some((p) => isObj(p) && propKeys(p).some((k) => k.startsWith(w)))) return { defer: true };
      }
      return { end: from + e, pageId: page.id, propId: prop.id };
    }
  }
  return tail.includes(".") ? { miss: true } : null;
}
const TITLE_OK = new RegExp(`^${T}$`);
const WORD = /[\p{L}\p{N}_]/u;
const prevChar = (s, i) => {
  if (i <= 0) return "";
  const c = s.charCodeAt(i - 1);
  return c >= 0xdc00 && c <= 0xdfff && i >= 2 ? s.slice(i - 2, i) : s[i - 1];
};
const wordBefore = (s, i) => WORD.test(prevChar(s, i));
const blank = (s) => !s.trim();

/** Every typed wiki form in `s` (same skipping rules as scanTokens): [{ start, end, form, title, heading?, refs? }]. */
function scanWiki(s, resolveTitle = null, opts = {}) {
  const out = [];
  let i = 0;
  let m;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const j = s.indexOf("`", i + 1);
      if (j > i + 1) {
        i = j + 1;
        continue;
      }
    }
    if (ch === "{") {
      const t = readToken(s, i);
      if (t) {
        i = t.end;
        continue;
      }
    }
    if (ch === "!" && s[i + 1] === "[" && s[i + 2] === "[") {
      EMBED_H_RE.lastIndex = i;
      if ((m = EMBED_H_RE.exec(s)) && !blank(m[1]) && !blank(m[2])) {
        out.push({ start: i, end: i + m[0].length, form: "embed-h", title: m[1].trim(), heading: m[2].trim() });
        i += m[0].length;
        continue;
      }
      EMBED_B_RE.lastIndex = i;
      if ((m = EMBED_B_RE.exec(s)) && !blank(m[1])) {
        out.push({ start: i, end: i + m[0].length, form: "embed-b", title: m[1].trim(), refs: m[2].split(",").map((x) => x.trim()) });
        i += m[0].length;
        continue;
      }
      LINK_RE.lastIndex = i + 1;
      if ((m = LINK_RE.exec(s)) && !blank(m[1])) {
        out.push({ start: i, end: i + 1 + m[0].length, form: "plain", title: m[1].trim() });
        i += 1 + m[0].length;
        continue;
      }
    } else if ((ch === "!" && s[i + 1] === "@" && s[i + 2] === "@") || (ch === "x" && s[i + 1] === "!" && s[i + 2] === "@" && s[i + 3] === "@" && !wordBefore(s, i))) {
      const hidden = ch === "x";
      const at = i + (hidden ? 2 : 1);
      BREF_RE.lastIndex = at;
      if ((m = BREF_RE.exec(s))) {
        out.push({ start: i, end: at + m[0].length, form: hidden ? "xebref" : "ebref", title: m[1], path: m[2].slice(1).split(".") });
        i = at + m[0].length;
        continue;
      }
      EPAGE_RE.lastIndex = at;
      if ((m = EPAGE_RE.exec(s))) {
        out.push({ start: i, end: at + m[0].length, form: hidden ? "xepage" : "epage", title: m[1], path: [] });
        i = at + m[0].length;
        continue;
      }
    } else if (ch === "@" && s[i + 1] === "#" && !wordBefore(s, i)) {
      TREF_RE.lastIndex = i;
      if ((m = TREF_RE.exec(s)) && m[1].trim()) {
        out.push({ start: i, end: i + m[0].length, form: "tref", title: m[1].trim(), field: m[2] });
        i += m[0].length;
        continue;
      }
      const kind = s.startsWith("@#column.", i) ? "cref" : s.startsWith("@#page.", i) ? "pref" : null;
      const r = kind === "cref" ? matchColumnRef(s, i, opts) : kind === "pref" ? matchPageRef(s, i, resolveTitle, opts) : null;
      if (r?.defer) {
        i += 2;
        continue;
      }
      if (r?.miss) {
        const end = i + (kind === "cref" ? 9 : 7);
        out.push({ start: i, end, form: kind, miss: true });
        i = end;
        continue;
      }
      if (r) {
        out.push({ start: i, end: r.end, form: kind, ids: kind === "cref" ? r.ids : [r.pageId, r.propId], field: r.field });
        i = r.end;
        continue;
      }
    } else if ((ch === "@" && s[i + 1] === "@") || (ch === "x" && s[i + 1] === "@" && s[i + 2] === "@" && !wordBefore(s, i))) {
      const hidden = ch === "x";
      BREF_RE.lastIndex = hidden ? i + 1 : i;
      if ((m = BREF_RE.exec(s))) {
        out.push({ start: i, end: i + (hidden ? 1 : 0) + m[0].length, form: hidden ? "xbref" : "bref", title: m[1], path: m[2].slice(1).split(".") });
        i += (hidden ? 1 : 0) + m[0].length;
        continue;
      }
      // a bare @@page (no .block): a link to the page; not glued to a word (a@@b)
      const at = hidden ? i + 1 : i;
      if (hidden || (!wordBefore(s, i) && s[i - 1] !== "!")) {
        EPAGE_RE.lastIndex = at;
        if ((m = EPAGE_RE.exec(s))) {
          out.push({ start: i, end: at + m[0].length, form: hidden ? "xplink" : "plink", title: m[1], path: [] });
          i = at + m[0].length;
          continue;
        }
      }
    } else if (ch === "x" && s[i + 1] === "[" && s[i + 2] === "[" && !wordBefore(s, i)) {
      LINK_RE.lastIndex = i + 1;
      if ((m = LINK_RE.exec(s)) && !blank(m[1])) {
        out.push({ start: i, end: i + 1 + m[0].length, form: "xlink", title: m[1].trim() });
        i += 1 + m[0].length;
        continue;
      }
    } else if (ch === "[" && s[i + 1] === "[") {
      LINK_RE.lastIndex = i;
      if ((m = LINK_RE.exec(s)) && !blank(m[1])) {
        out.push({ start: i, end: i + m[0].length, form: "link", title: m[1].trim() });
        i += m[0].length;
        continue;
      }
    }
    i++;
  }
  return out;
}
const headingsOf = (blocks, text) => {
  const want = normTitle(text);
  const hits = [];
  eachBlock(blocks, (b) => {
    if (HEADING.test(b.type) && isTokenId(b.id) && normTitle(stripInline(b.text ?? "")) === want) hits.push(b);
  });
  return hits;
};
/**
 * Build a `resolveTitle(title)` from a page list: returns every page whose normalised title matches, as
 * { id, title, blocks } (blocks are only read). Pages without a valid token id are skipped.
 */
export function makeTitleResolver(pages) {
  const byTitle = new Map();
  for (const p of Array.isArray(pages) ? pages : pages instanceof Map ? pages.values() : []) {
    if (!isObj(p) || !isTokenId(p.id)) continue;
    const k = normTitle(p.title);
    if (!k) continue;
    if (!byTitle.has(k)) byTitle.set(k, []);
    byTitle.get(k).push({ id: p.id, title: p.title, blocks: p.blocks });
  }
  return (title) => byTitle.get(normTitle(title)) ?? [];
}
/** The page a typed `@@page` / `!@@page` names (an id, a title, or `self` for an empty name), or null when unknown or ambiguous. */
function resolvePageRef(w, resolveTitle, opts, needBlocks = true) {
  let page = null;
  if (w.title === "" || isSelfRef(w.title)) page = opts.self ?? null;
  else {
    const byId = opts.pageGet?.(w.title);
    if (isObj(byId)) page = byId;
    else {
      const want = w.title.toLowerCase();
      const byAlias = listOf(opts).filter((p) => isObj(p) && !p.trashedAt && typeof p.alias === "string" && p.alias.toLowerCase() === want);
      if (byAlias.length === 1) page = byAlias[0];
    }
    if (!page) {
      for (const t of [w.title, w.title.replace(/[_-]+/g, " ")]) {
        const c = candidates(resolveTitle, t);
        if (c.length === 1) {
          page = c[0];
          break;
        }
      }
    }
  }
  return isObj(page) && isTokenId(page.id) && (!needBlocks || Array.isArray(page.blocks)) ? page : null;
}
/** [pageId, blockId] for a typed block reference, or null (page unknown or ambiguous, a name that matches no block). */
function resolveBref(w, resolveTitle, opts) {
  const page = resolvePageRef(w, resolveTitle, opts);
  if (!page) return null;
  let scope = page.blocks;
  let hit = null;
  for (const name of w.path) {
    hit = null;
    eachBlock(scope, (b) => {
      if (!hit && isTokenId(b.id) && (b.id === name || b.alias === name)) hit = b;
    });
    if (!hit) return null;
    scope = hit.children ?? [];
  }
  return [page.id, hit.id];
}
/**
 * `[[Page title#box-id]]` (no page has that whole title): a markdown link `[Title › id](#page-<pageId>~<id>)` to a flowchart
 * box, when exactly one page has that title and one of its flow blocks has a node with that id. Else null.
 */
function boxLink(title, resolveTitle) {
  const at = title.lastIndexOf("#");
  const anchor = title.slice(at + 1).trim();
  if (!/^[\p{L}\p{N}_]{1,32}$/u.test(anchor)) return null;
  const pages = candidates(resolveTitle, title.slice(0, at).trim());
  if (pages.length !== 1 || !Array.isArray(pages[0].blocks)) return null;
  let found = false;
  eachBlock(pages[0].blocks, (b) => {
    if (b.type === "flow" && Array.isArray(b.nodes) && b.nodes.some((n) => n?.id === anchor)) found = true;
  });
  const name = String(pages[0].title ?? "").replace(/[[\]\\\r\n]+/g, " ").trim() || title.slice(0, at).trim();
  return found ? `[${name} › ${anchor}](#page-${pages[0].id}~${anchor})` : null;
}
/**
 * Convert typed `[[Title]]`, `x[[Title]]`, `![[Title]]`, `![[Title][Heading]]`, `![[Title](blockId,...)]` into stored
 * tokens. `resolveTitle(title)` returns candidate pages ({ id, title, blocks? } or an array of them, or null);
 * embeds need `blocks` to resolve the heading text / check block ids.
 * Anything that does not resolve to exactly one target is left exactly as typed.
 * `opts.choose(entry)` may settle an ambiguity by returning one of `entry.options[].id` (else it stays ambiguous).
 * Returns { text, replaced, ambiguous, unresolved }. Entry positions refer to the returned `text`:
 *   ambiguous: [{ start, end, raw, form, what: "page"|"heading", title, heading?, options: [{ id, title }] }]
 *   unresolved: [{ start, end, raw, form, what: "page"|"heading"|"block" }]
 */
export function parseWikiSyntax(text, resolveTitle, opts = {}) {
  const s = String(text ?? "");
  const res = { text: s, replaced: 0, ambiguous: [], unresolved: [] };
  if (opts.pages && !opts.pageGet) opts = { ...opts, pageGet: pageGetter(opts.pages) };
  if (!s.includes("[[") && !s.includes("@@") && !s.includes("@#")) return res;
  let out = "";
  let last = 0;
  for (const w of scanWiki(s, resolveTitle, opts)) {
    out += s.slice(last, w.start);
    last = w.end;
    const raw = s.slice(w.start, w.end);
    const at = out.length;
    const entry = { start: at, end: at + raw.length, raw, form: w.form };
    if ((w.form === "cref" || w.form === "pref") && w.miss) {
      res.unresolved.push({ ...entry, what: w.form === "cref" ? "column" : "property" });
      out += raw;
      continue;
    }
    if (w.form === "cref" || w.form === "pref") {
      out += w.form === "cref" ? buildToken("cref", [...w.ids, w.field]) : buildToken("pref", w.ids);
      res.replaced++;
      continue;
    }
    if (w.form === "tref") {
      const id = (opts.termByName ?? termLookup)?.(w.title, opts);
      const token = isTokenId(id) ? buildToken("tref", [id, w.field]) : null;
      if (token) {
        out += token;
        res.replaced++;
      } else {
        res.unresolved.push({ ...entry, what: "term" });
        out += raw;
      }
      continue;
    }
    if (w.form === "epage" || w.form === "xepage" || w.form === "ebref" || w.form === "xebref") {
      const kind = w.form[0] === "x" ? "xembed" : "embed";
      let token = null;
      if (w.form.endsWith("page")) {
        const page = resolvePageRef(w, resolveTitle, opts);
        if (page) token = buildToken(kind, [page.id, "p", ""]);
      } else {
        const id = resolveBref(w, resolveTitle, opts);
        if (id) token = buildToken(kind, [id[0], "b", id[1]]);
      }
      if (token) {
        out += token;
        res.replaced++;
      } else {
        res.unresolved.push({ ...entry, what: w.form.endsWith("page") ? "page" : "block" });
        out += raw;
      }
      continue;
    }
    if (w.form === "plink" || w.form === "xplink") {
      const page = resolvePageRef(w, resolveTitle, opts, false);
      if (page) {
        out += buildToken(w.form === "xplink" ? "xlink" : "link", [page.id]);
        res.replaced++;
      } else out += raw; // an unknown name stays plain text
      continue;
    }
    if (w.form === "bref" || w.form === "xbref") {
      const id = resolveBref(w, resolveTitle, opts);
      if (id) {
        out += buildToken(w.form, id);
        res.replaced++;
      } else {
        res.unresolved.push({ ...entry, what: "block" });
        out += raw;
      }
      continue;
    }
    let cands = candidates(resolveTitle, w.title);
    let token = null;
    const ambiguous = (what, options, extra = {}) => {
      const pick = opts.choose?.({ ...entry, what, title: w.title, options, ...extra });
      return options.some((o) => o.id === pick) ? pick : (res.ambiguous.push({ ...entry, what, title: w.title, ...extra, options }), null);
    };
    if (!cands.length && w.form === "link" && w.title.includes("#")) {
      const md = boxLink(w.title, resolveTitle);
      if (md) {
        out += md;
        res.replaced++;
        continue;
      }
    }
    if (cands.length > 1) {
      const pick = ambiguous("page", cands.map((c) => ({ id: c.id, title: c.title ?? "" })), w.heading != null ? { heading: w.heading } : {});
      cands = pick ? cands.filter((c) => c.id === pick).slice(0, 1) : [];
      if (!pick) {
        out += raw;
        continue;
      }
    }
    if (cands.length === 0) {
      res.unresolved.push({ ...entry, what: "page" });
    } else {
      const page = cands[0];
      if (w.form === "link" || w.form === "xlink" || w.form === "plain") {
        token = buildToken(w.form === "xlink" ? "xlink" : "link", [page.id]);
      } else if (w.form === "embed-h") {
        const hits = Array.isArray(page.blocks) ? headingsOf(page.blocks, w.heading) : [];
        let target = hits.length === 1 ? hits[0].id : null;
        if (hits.length > 1) {
          target = ambiguous("heading", hits.map((b) => ({ id: b.id, title: stripInline(b.text ?? "").trim() })), { heading: w.heading });
          if (!target) {
            out += raw;
            continue;
          }
        }
        if (target) token = buildToken("embed", [page.id, "h", target]);
        else res.unresolved.push({ ...entry, what: "heading" });
      } else {
        const have = new Set();
        eachBlock(page.blocks, (b) => have.add(b.id));
        const ids = [...new Set(w.refs)];
        if (ids.length <= EMBED_MAX_BLOCKS && ids.every((id) => have.has(id))) token = buildToken("embed", [page.id, "b", ids.join(",")]);
        else res.unresolved.push({ ...entry, what: "block" });
      }
    }
    if (token) {
      out += token;
      res.replaced++;
    } else out += raw;
  }
  res.text = out + s.slice(last);
  return res;
}
/**
 * Show stored tokens as typed syntax with current titles. `pageInfo` is a function id -> { title, blocks }, a Map,
 * an array of pages or an object keyed by id. A token is left as is when it cannot be written safely: unknown
 * page, a title/heading with forbidden characters, neighbouring text that would change its meaning (`!` or a
 * word-boundary `x` before a plain link, a word character before an x-link), or, when `resolveTitle` is given,
 * a title that does not resolve to exactly that page (or heading). With `resolveTitle` the whole result is also
 * verified: unless `parseWikiSyntax(result)` gives back the input exactly, the input is returned unchanged.
 */
export function toWikiSyntax(text, pageInfo, resolveTitle = null, terms = null) {
  const s = String(text ?? "");
  if (!s.includes("{{")) return s;
  const get = pageGetter(pageInfo);
  const titleOf = (id) => {
    const p = get(id);
    const t = typeof p?.title === "string" ? p.title.trim() : "";
    if (!p || !t || !TITLE_OK.test(t)) return null;
    if (resolveTitle) {
      const c = candidates(resolveTitle, t);
      if (c.length !== 1 || c[0].id !== id) return null;
    }
    return t;
  };
  let out = "";
  let last = 0;
  for (const t of scanTokens(s)) {
    const n = t.node;
    if (n.kind === "tref") {
      const name = terms?.nameOf?.(n.args[0]);
      if (typeof name !== "string" || !name.trim() || !TREF_RE.test(`@#term.${name.trim()}.${n.args[1]}`) || wordBefore(s, t.start)) continue;
      out += s.slice(last, t.start) + `@#term.${name.trim()}.${n.args[1]}`;
      last = t.end;
      continue;
    }
    if (n.kind === "xembed" || (n.kind === "embed" && (n.args[1] === "p" || (n.args[1] === "b" && !n.args[2].includes(","))))) {
      const typed = embedTyped(get, n, resolveTitle);
      if (typed === null || (n.kind === "xembed" && wordBefore(s, t.start))) continue;
      out += s.slice(last, t.start) + typed;
      last = t.end;
      continue;
    }
    if (n.kind !== "link" && n.kind !== "xlink" && n.kind !== "embed") continue;
    const title = titleOf(n.args[0]);
    if (title === null) continue;
    let typed = null;
    if (n.kind === "link") {
      const prev = prevChar(s, t.start);
      const xBoundary = prev === "x" && !wordBefore(s, t.start - 1);
      if (prev !== "!" && !xBoundary) typed = `[[${title}]]`;
    } else if (n.kind === "xlink") {
      if (!wordBefore(s, t.start)) typed = `x[[${title}]]`;
    } else if (n.args[1] === "h") {
      const root = pageBlocks(get(n.args[0]));
      const b = find(root, n.args[2])?.block;
      const ht = b && HEADING.test(b.type) ? stripInline(b.text ?? "").trim() : "";
      if (ht && TITLE_OK.test(ht)) {
        const same = headingsOf(root, ht);
        if (same.length === 1 && same[0].id === b.id) typed = `![[${title}][${ht}]]`;
      }
    } else {
      const blocks = pageBlocks(get(n.args[0]));
      if (n.args[2].split(",").every((id) => find(blocks, id))) typed = `![[${title}](${n.args[2]})]`;
    }
    if (typed === null) continue;
    out += s.slice(last, t.start) + typed;
    last = t.end;
  }
  const result = out + s.slice(last);
  if (resolveTitle && result !== s && parseWikiSyntax(result, resolveTitle, { pages: get, termByName: terms?.byName }).text !== s) return s;
  return result;
}
/**
 * Typed form of a whole-page or single-block embed token (`!@@Title`, `!@@Title.alias`, `x!@@...`), or null when the page
 * or block is unknown or the title cannot be written. The title has its spaces written as _ . With `resolveTitle`, the
 * title must resolve to exactly that page.
 */
export function embedTyped(get, n, resolveTitle = null) {
  const e = parseEmbed(n);
  if (!e || e.mode === "h" || (e.mode === "b" && e.ids.length !== 1)) return null;
  const page = get(e.pageId);
  const t = typeof page?.title === "string" ? page.title.trim().replace(/\s+/g, "_") : "";
  const isThePage = (q) => {
    const c = candidates(resolveTitle, q);
    return c.length === 1 && c[0].id === e.pageId;
  };
  const slug = /^[\p{L}\p{N}_-]+$/u.test(t) && (!resolveTitle || [t, t.replace(/[_-]+/g, " ")].some(isThePage)) ? t : null;
  if (!isObj(page) || (resolveTitle && slug === null)) return null;
  const lead = n.kind === "xembed" || n.hidden ? "x!@@" : "!@@";
  if (e.mode === "p") return slug === null ? `${lead}${e.pageId}` : `${lead}${slug}`;
  const b = find(pageBlocks(page), e.ids[0])?.block;
  if (!b) return null;
  const name = b.alias && /^[\p{L}\p{N}_-]{1,64}$/u.test(b.alias) ? b.alias : e.ids[0];
  return `${lead}${slug ?? e.pageId}.${name}`;
}

// ---------- link extraction (graph feed) ----------
const PAGE_HREF = /^#page-([A-Za-z0-9_-]{1,64})(?:~[\p{L}\p{N}_-]{1,64})?$/u; // ~<flow node id>: a link to a box counts as a link to its page
/**
 * Every page reference in one page, per page (cheap to call on save): [{ from, to, hidden, kind, blockId, via }].
 * kind "link" | "embed"; hidden is true only for `{{xlink:}}`, `{{xbref:}}` and `{{xembed:}}`; via is "link" | "xlink" | "embed" | "xembed" | "chip" | "md".
 * Counts `{{link}}`, `{{xlink}}`, `{{embed}}`, `{{page:id}}` chips and `[text](#page-id)` markdown links, in the text of
 * every block at any depth (children, toggles, callouts, columns) and in table cells. One entry per occurrence; use
 * `uniqueEdges` to collapse. Sub-page blocks (`type: "page"`) and `#row-` links are not included.
 */
export function extractLinks(page) {
  const out = [];
  if (!isObj(page) || typeof page.id !== "string") return out;
  const from = page.id;
  eachBlock(page.blocks, (b) => {
    for (const text of blockTexts(b)) {
      if (!text.includes("{{") && !text.includes("#page-") && !text.includes("@")) continue;
      for (const { node } of scanTokens(text)) {
        const k = node.kind;
        if (k === "link" || k === "xlink") out.push({ from, to: node.args[0], hidden: k === "xlink", kind: "link", blockId: b.id, via: k });
        else if (k === "bref" || k === "xbref") out.push({ from, to: node.args[0], hidden: k === "xbref", kind: "link", blockId: b.id, via: k });
        else if (k === "embed" || k === "xembed") out.push({ from, to: node.args[0], hidden: k === "xembed", kind: "embed", blockId: b.id, via: k });
        else if (k === "page") out.push({ from, to: node.args[0], hidden: false, kind: "link", blockId: b.id, via: "chip" });
      }
      if (text.includes("@") || text.includes("](#page-")) {
        // markdown links to a page and plain `@<pageId>.<block>` references (parseInline marks the latter `ref`)
        const visit = (nodes) => {
          for (const n of nodes) {
            if (n.t === "link") {
              const m = PAGE_HREF.exec(String(n.href).trim());
              if (m) out.push({ from, to: m[1], hidden: false, kind: "link", blockId: b.id, via: n.ref ? "ref" : "md" });
            }
            if (n.children) visit(n.children);
          }
        };
        visit(parseInline(text));
      }
    }
  });
  return out;
}
/** Collapse occurrences to one edge per (from, to, kind): hidden only when every occurrence is hidden. */
export function uniqueEdges(links) {
  const m = new Map();
  for (const l of links) {
    const key = `${l.from}\u0000${l.to}\u0000${l.kind}`;
    const e = m.get(key);
    if (!e) m.set(key, { from: l.from, to: l.to, kind: l.kind, hidden: l.hidden, count: 1 });
    else {
      e.hidden = e.hidden && l.hidden;
      e.count++;
    }
  }
  return [...m.values()];
}

// ---------- embeds ----------
/** Normalise an embed token (inline node, `{ kind, args }`, token string or an already normalised embed) to { pageId, mode, id | ids }, or null. */
export function parseEmbed(token) {
  let n = token;
  if (typeof token === "string") {
    const r = readToken(token.trim(), 0);
    n = r && r.end === token.trim().length ? r.node : null;
  }
  if (isObj(n) && n.kind === undefined && typeof n.pageId === "string") {
    // an already normalised embed ({ pageId, mode, id | ids }, e.g. a unit from embedChain)
    n = { kind: "embed", args: [n.pageId, n.mode, n.mode === "h" ? n.id : Array.isArray(n.ids) ? n.ids.join(",") : ""] };
  }
  if (!isObj(n) || (n.kind !== "embed" && n.kind !== "xembed") || !Array.isArray(n.args) || n.args.length !== 3) return null;
  const [pageId, mode, ref] = n.args;
  if (!isTokenId(pageId) || typeof ref !== "string") return null;
  if (mode === "p") return ref === "" ? { pageId, mode } : null;
  if (mode === "h") return isTokenId(ref) ? { pageId, mode, id: ref } : null;
  if (mode !== "b") return null;
  const ids = ref.split(",");
  return ids.length >= 1 && ids.length <= EMBED_MAX_BLOCKS && ids.every(isTokenId) ? { pageId, mode, ids } : null;
}
/** Nested embeds deeper than this, or more than EMBED_MAX_EXPANSIONS in one export / render, are omitted (an embed fan-out is exponential). */
export const EMBED_MAX_DEPTH = 5;
export const EMBED_MAX_EXPANSIONS = 2000;
/** Stable identity of an embedded unit (what is shown), used for loop detection and as a render-stack key. */
export const embedKey = (e) => (e.mode === "p" ? `${e.pageId}|p|` : e.mode === "h" ? `${e.pageId}|h|${e.id}` : `${e.pageId}|b|${e.ids.join(",")}`);
const err = (code, message, extra = {}) => ({ code, message, ...extra });
function resolveWith(get, e) {
  if (!e) return { ok: false, blocks: [], error: err("bad-token", "Not a valid embed"), mode: null };
  const page = get(e.pageId);
  if (!isObj(page)) return { ok: false, blocks: [], error: err("no-page", "The embedded page no longer exists", { pageId: e.pageId }), mode: e.mode };
  const root = pageBlocks(page);
  if (e.mode === "p") return { ok: true, blocks: root.filter(isObj), error: null, mode: "p" };
  if (e.mode === "h") {
    const r = find(root, e.id);
    if (!r) return { ok: false, blocks: [], error: err("no-heading", "The embedded heading no longer exists", { pageId: e.pageId, blockId: e.id }), mode: "h" };
    const level = HEADING.exec(r.block.type)?.[1];
    if (!level) return { ok: false, blocks: [], error: err("not-heading", "The embedded block is not a heading", { pageId: e.pageId, blockId: e.id }), mode: "h" };
    const blocks = [r.block];
    for (let i = r.index + 1; i < r.list.length; i++) {
      const b = r.list[i];
      const l = isObj(b) ? HEADING.exec(b.type)?.[1] : null;
      if (l && Number(l) <= Number(level)) break;
      if (isObj(b)) blocks.push(b);
    }
    return { ok: true, blocks, error: null, mode: "h" };
  }
  const blocks = [];
  const missing = [];
  for (const id of e.ids) {
    const r = find(root, id);
    if (r) blocks.push(r.block);
    else missing.push(id);
  }
  if (missing.length) return { ok: false, blocks, error: err("no-block", "Some embedded blocks no longer exist", { pageId: e.pageId, missing }), mode: "b" };
  return { ok: true, blocks, error: null, mode: "b" };
}
/**
 * Resolve an embed token to the blocks it shows (the block objects themselves: do not mutate them).
 * Heading section: the heading block (with its own children when it is a toggle heading) plus the following
 * sibling blocks until a heading of the same or a higher level. Chosen blocks: in the order chosen.
 * Returns { ok, blocks, error, mode }. error: null or { code: "bad-token"|"no-page"|"no-heading"|"not-heading"|
 * "no-block", message, pageId?, blockId?, missing? }. With "no-block", `blocks` holds the ones that were found.
 */
export function resolveEmbed(pages, token) {
  return resolveWith(pageGetter(pages), parseEmbed(token));
}
function embedsIn(blocks) {
  const out = [];
  eachBlock(blocks, (b) => {
    for (const text of blockTexts(b)) {
      if (!text.includes("{{embed:") && !text.includes("{{xembed:")) continue;
      for (const { node } of scanTokens(text)) {
        if (node.kind !== "embed" && node.kind !== "xembed") continue;
        const e = parseEmbed(node);
        if (e) out.push({ ...e, key: embedKey(e) });
      }
    }
  });
  return out;
}
const unitOf = (e) => ({ ...e, key: embedKey(e) });
function explore(get, roots, firstOnly) {
  const state = new Map(); // key -> 1 (on the path) | 2 (done)
  const cache = new Map();
  const cycles = [];
  const errors = [];
  const units = [];
  const seenCycle = new Set();
  const kids = (u) => {
    let c = cache.get(u.key);
    if (!c) {
      const r = resolveWith(get, u);
      if (!r.ok) errors.push({ unit: u, error: r.error });
      c = embedsIn(r.blocks);
      cache.set(u.key, c);
    }
    return c;
  };
  for (const root of roots) {
    if (state.has(root.key)) continue;
    state.set(root.key, 1);
    units.push(root);
    const path = [root];
    const stack = [{ i: 0, kids: kids(root), u: root }];
    while (stack.length) {
      const f = stack[stack.length - 1];
      if (f.i >= f.kids.length) {
        state.set(f.u.key, 2);
        stack.pop();
        path.pop();
        continue;
      }
      const c = f.kids[f.i++];
      const st = state.get(c.key);
      if (st === 1) {
        const loop = path.slice(path.findIndex((x) => x.key === c.key));
        const keys = loop.map((x) => x.key);
        const rot = keys.indexOf([...keys].sort()[0]);
        const id = [...keys.slice(rot), ...keys.slice(0, rot)].join(">");
        if (!seenCycle.has(id)) {
          seenCycle.add(id);
          cycles.push([...loop, c]);
          if (firstOnly) return { cycles, errors, units };
        }
      } else if (!st) {
        state.set(c.key, 1);
        units.push(c);
        path.push(c);
        stack.push({ i: 0, kids: kids(c), u: c });
      }
    }
  }
  return { cycles, errors, units };
}
const closeLoop = (cycle) => ({ cycle, pageIds: cycle.map((u) => u.pageId), keys: cycle.map((u) => u.key) });
/**
 * Follow every embed on a page (the whole page is shown) through the embedded content, recursively. Returns
 * { units, cycles, errors }: all distinct embedded units reached, every loop found (each a closed list of units,
 * first == last, with { key, pageId, mode, id|ids }), and targets that could not be resolved. Always terminates:
 * the walk is memoised per unit, so shared (diamond) embeds are expanded once.
 */
export function embedChain(pages, startPageId) {
  const get = pageGetter(pages);
  const page = get(startPageId);
  const r = explore(get, embedsIn(pageBlocks(page)), false);
  return { units: r.units, cycles: r.cycles, errors: r.errors };
}
/** The first embed loop reachable from a page, or null: { cycle, pageIds, keys } (see embedChain). */
export function detectCycle(pages, startPageId) {
  const get = pageGetter(pages);
  const r = explore(get, embedsIn(pageBlocks(get(startPageId))), true);
  return r.cycles.length ? closeLoop(r.cycles[0]) : null;
}
/**
 * Would rendering this embed token recurse into itself? The loop through that embed's own unit, or null.
 * (The renderer can equally keep a stack of `embedKey`s and stop when a key repeats: same answer.)
 */
export function embedCycleFrom(pages, token) {
  const e = parseEmbed(token);
  if (!e) return null;
  const root = unitOf(e);
  const r = explore(pageGetter(pages), [root], false);
  const c = r.cycles.find((x) => x[0].key === root.key);
  return c ? closeLoop(c) : null;
}

// ---------- technical references (@#term...) ----------
/**
 * Plain text of a `{{tref:id|field}}` token. `getTerm(id)` returns { text, definition? } or null (unknown term: null).
 * name -> the term's current text. description -> its current definition (one line per line break kept), where
 * `{{term:id}}` tokens show as that term's name and any other token as its plain-text fallback; a description is never
 * expanded recursively (another term's definition is not pulled in), so no loop is possible.
 */
export function trefValue(getTerm, id, field) {
  const t = getTerm(id);
  if (!isObj(t) || typeof t.text !== "string") return null;
  if (field === "name") return t.text;
  const def = typeof t.definition === "string" ? t.definition : typeof t.description === "string" ? t.description : "";
  return replaceTokens(def, (n) => (n.kind === "term" ? (getTerm(n.args[0])?.text ?? "Term") : tokenFallback(n)));
}

/** Plain text of a `{{cref:db|col|field}}` token: the column's name, its label (the name when none) or its description. `getPage(id)` returns a page; null when the column is gone. */
export function crefValue(getPage, dbId, colId, field) {
  const db = getPage(dbId);
  const col = isObj(db) && Array.isArray(db.columns) ? db.columns.find((c) => isObj(c) && c.id === colId) : null;
  if (!col) return null;
  return field === "name" ? String(col.name ?? "") : field === "label" ? colLabel(col) : typeof col.description === "string" ? col.description : "";
}
/** Plain text of a `{{pref:page|prop}}` token: the property's current value; null when the page or property is gone. */
export function prefValue(getPage, pageId, propId, titleOf = null) {
  const page = getPage(pageId);
  const prop = isObj(page) && Array.isArray(page.props) ? page.props.find((p) => isObj(p) && p.id === propId) : null;
  return prop ? propText(prop, titleOf) : null;
}

// ---------- markdown export ----------
const safeTitle = (t) => String(t ?? "").replace(/[[\]{}`\\\r\n]/g, "").trim() || "Untitled";
/**
 * An `inline(node)` callback for blocksToMarkdown's ctx handling link, xlink and embed tokens (other kinds go to
 * `ctx.inline`, or null for the default fallback).
 *   links: with ctx.pageLink(id) (the vault export's relative-link function) the result is its string; with
 *   opts.style === "wiki", or when ctx has no pageLink, `[[Title]]` (`x[[Title]]` for hidden links, so a round
 *   trip keeps the flag; relative links lose it). A page that no longer exists exports as "(deleted page)".
 *   embeds: the embedded blocks flattened to markdown (headings keep their level; the text is spliced where the
 *   token stood, so put the embed alone in its block for clean output). Embeds that loop, or whose target is gone,
 *   export as a short bracketed note. With opts.embeds === "wiki", a heading embed exports as `![[Title#Heading]]`
 *   (Obsidian style) instead of its text; chosen-block embeds always export as their text.
 */
export function exportInline(pages, ctx = {}, opts = {}) {
  const get = pageGetter(pages);
  let expansions = 0; // shared by every nested level: embeds that fan out (each page embedding the next twice) stay bounded
  const wiki = opts.style === "wiki" || typeof ctx.pageLink !== "function";
  const make = (stack) => (n) => {
    if (n.kind === "link" || n.kind === "xlink") {
      const p = get(n.args[0]);
      if (!isObj(p)) return "(deleted page)";
      if (!wiki) return ctx.pageLink(n.args[0]);
      return `${n.kind === "xlink" ? "x" : ""}[[${safeTitle(p.title)}]]`;
    }
    if (n.kind === "embed" || n.kind === "xembed") {
      const e = parseEmbed(n);
      const r = resolveWith(get, e);
      if (!r.ok && !r.blocks.length) return "(embedded content unavailable)";
      if (opts.embeds === "wiki" && e.mode === "h") {
        const ht = safeTitle(stripInline(r.blocks[0]?.text ?? "")).replace(/#/g, "");
        return `![[${safeTitle(get(e.pageId)?.title).replace(/#/g, "")}#${ht}]]`;
      }
      const key = embedKey(e);
      if (stack.includes(key)) return "(recursive embed omitted)";
      if (stack.length >= EMBED_MAX_DEPTH || ++expansions > EMBED_MAX_EXPANSIONS) return "(embed omitted)";
      return blocksToMarkdown(r.blocks, { ...ctx, inline: make([...stack, key]) });
    }
    return ctx.inline?.(n) ?? null;
  };
  return make([]);
}
/** ctx for blocksToMarkdown with link/embed support merged in: `blocksToMarkdown(blocks, exportCtx(pages, ctx))`. */
export const exportCtx = (pages, ctx = {}, opts = {}) => ({ ...ctx, inline: exportInline(pages, ctx, opts) });
/** Markdown of what an embed token shows (empty string when the target is gone). */
export function embedMarkdown(pages, token, ctx = {}, opts = {}) {
  const e = parseEmbed(token);
  const r = resolveWith(pageGetter(pages), e);
  return r.blocks.length ? blocksToMarkdown(r.blocks, exportCtx(pages, ctx, opts)) : "";
}
/** Plain text of what an embed token shows (search / previews). */
export function embedPlainText(pages, token) {
  return plainText(resolveWith(pageGetter(pages), parseEmbed(token)).blocks);
}
/** The text a link token exports as in wiki style, or null when `token` is not a link: `[[Title]]` / `x[[Title]]`. */
export function linkMarkdown(pages, token, ctx = {}) {
  const r = typeof token === "string" ? readToken(token.trim(), 0) : { node: token };
  const n = r?.node;
  if (!n || (n.kind !== "link" && n.kind !== "xlink")) return null;
  return exportInline(pages, ctx, { style: "wiki" })(n);
}

// ---------- editor helpers ----------
const BREF_TRIGGER_RE = /(x)?(!)?@@([^\s@[\]{}`\\.][^@[\]\n\r{}`\\.]{0,59}|)$/;
/**
 * Is the caret right after `@@`, `x@@`, `!@@` or `x!@@` with a page name being typed (no dot yet)? Returns
 * { start, hidden, embed, query } (start = where the typed syntax begins, x or ! included) or null.
 * Typing a dot (`@@page.`) ends the search: from there the text is a reference to resolve (parseWikiSyntax).
 */
export function brefTrigger(before) {
  const s = String(before ?? "");
  const m = BREF_TRIGGER_RE.exec(s);
  if (!m) return null;
  let start = m.index;
  let hidden = m[1] === "x";
  if (hidden && wordBefore(s, start)) {
    hidden = false;
    start++;
  }
  if (s[start - 1] === "\\") return null;
  let ticks = 0;
  for (let i = 0; i < start; i++) if (s[i] === "`" && s[i - 1] !== "\\") ticks++;
  return ticks % 2 ? null : { start, hidden, embed: m[2] === "!", query: m[3] };
}
const TRIGGER_RE = /(!|x)?\[\[([^[\]\n\r{}`\\]{0,60})$/;
/**
 * Is the caret right after an open `[[`, `x[[` or `![[` (with what was typed since)? `before` = text before the caret.
 * Returns { start, form: "link" | "xlink" | "embed", query } (start = where the typed syntax begins) or null.
 * Like parseWikiSyntax: no trigger inside a code span, after a backslash or inside a token; `x` only at a word start.
 */
export function wikiTrigger(before) {
  const s = String(before ?? "");
  const m = TRIGGER_RE.exec(s);
  if (!m) return null;
  let start = m.index;
  let form = m[1] === "!" ? "embed" : m[1] === "x" ? "xlink" : "link";
  if (form === "xlink" && wordBefore(s, start)) {
    form = "link";
    start++;
  }
  const open = start + (form === "link" ? 0 : 1);
  if (s[open - 1] === "\\") return null;
  // inside a code span: an odd number of backticks before
  let ticks = 0;
  for (let i = 0; i < open; i++) if (s[i] === "`" && s[i - 1] !== "\\") ticks++;
  if (ticks % 2) return null;
  // inside an unfinished token `{{...`
  const lastOpen = s.lastIndexOf("{{", open);
  if (lastOpen >= 0 && s.indexOf("}}", lastOpen) < 0) return null;
  return { start, form, query: m[2] };
}
/**
 * Pages for a link picker, best first: exact title, then title prefix, then word prefix, then substring (case-insensitive,
 * whitespace collapsed). `pages` = [{ id, title }]; the order within a rank is kept. An empty query keeps the first `limit`.
 */
export function rankPages(pages, query, limit = 8) {
  const q = normTitle(query);
  const list = Array.isArray(pages) ? pages : [];
  if (!q) return list.slice(0, limit);
  const ranks = [[], [], [], []];
  for (const p of list) {
    const t = normTitle(p?.title || "Untitled");
    if (t === q) ranks[0].push(p);
    else if (t.startsWith(q)) ranks[1].push(p);
    else if (t.includes(` ${q}`)) ranks[2].push(p);
    else if (t.includes(q)) ranks[3].push(p);
    if (ranks[0].length >= limit) break;
  }
  return ranks.flat().slice(0, limit);
}
/** Headings of a page in document order (any depth) as { id, level, text } for the embed picker. */
export function headingList(blocks) {
  const out = [];
  eachBlock(blocks, (b) => {
    const m = HEADING.exec(b.type);
    if (m && isTokenId(b.id)) out.push({ id: b.id, level: Number(m[1]), text: stripInline(b.text ?? "").trim() });
  });
  return out;
}
/** Blocks a user can pick for a block embed, in document order: { id, type, text, depth } (columns themselves skipped). */
export function blockChoices(blocks, max = 400) {
  const out = [];
  const visit = (list, depth) => {
    if (!Array.isArray(list)) return;
    for (const b of list) {
      if (out.length >= max) return;
      if (!isObj(b)) continue;
      if (b.type !== "column" && isTokenId(b.id)) out.push({ id: b.id, type: b.type, text: typeof b.text === "string" ? stripInline(b.text).trim() : "", depth });
      visit(b.children, b.type === "columns" || b.type === "column" ? depth : depth + 1);
    }
  };
  visit(blocks, 0);
  return out;
}
