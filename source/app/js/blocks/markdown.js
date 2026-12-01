import { previewLine } from "../preview.js";
import { iconFallback, iconArgOf } from "./iconTok.js";
import { replaceTokens, tokenFallback, isSafeHref } from "./inline.js";
import { cleanFlow, parseFlow, serializeFlow } from "../flow/layout.js";
import { serializePlot, parsePlot } from "../plot/plot.js";
import { fenceText, specFromLines } from "../chart/chart.js";
import { blockToMarkdown as mathBlockToMarkdown, parseMathBlock, convertDollars } from "../math/latex.js";
import { numbering, hasChildren, newBlock, normalizeBlocks, flattenBlocks, MAX_DEPTH } from "./model.js";

const indentLines = (s, n) => s.split("\n").map((l) => l ? " ".repeat(n) + l : l).join("\n");
function renderTable(b) {
  const esc = (c) => String(c).replace(/\|/g, "\\|").replace(/\n/g, " ");
  // Markdown needs a header row: the header row when there is one, else an empty one (the importer drops it again)
  const row = (r) => `| ${r.map(esc).join(" | ")} |`;
  const [head, ...body] = b.headerRow || b.header ? b.cells : [b.cells[0].map(() => ""), ...b.cells];
  return [row(head), `| ${head.map(() => "---").join(" | ")} |`, ...body.map(row)].join("\n");
}
/** Escape the characters that end a Markdown link or image text ("[", "]", and the backslash itself). */
const escBrackets = (s) => String(s ?? "").replace(/[\\[\]]/g, "\\$&");
const unescBrackets = (s) => String(s ?? "").replace(/\\([\\[\]])/g, "$1");
/** A link target written into Markdown: spaces and parentheses percent-encoded, so the link can't end early. */
const linkTarget = (url) => String(url).trim().replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
/** An image source that may be written as a Markdown image: http(s) or a relative path (no other scheme). */
const safeImageSrc = (raw) => {
  const src = String(raw ?? "").replace(/[\u0000-\u0020]/g, ""); // as a browser reads a URL: controls and spaces dropped
  return /^https?:\/\//i.test(src) || (!!src && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[\\/]{2}/.test(src));
};
/** A picture whose data can't be written into the Markdown (an embedded data URL): its text stands in. */
const imageText = (alt) => (alt ? `[image: ${String(alt).replace(/[[\]]/g, "")}]` : "[image]");
/** Fenced code: a fence longer than any backtick run in the text, so a ``` line inside never closes it. */
const fenceFor = (text) => "`".repeat(Math.max(3, ...(String(text ?? "").match(/`+/g) ?? []).map((r) => r.length + 1)));
const CALLOUT_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i;
/** Headings of `blocks` (any depth) as a nested list: what a table of contents exports as. */
function tocMarkdown(blocks, inl) {
  const out = [];
  const walk = (list, d) => {
    if (!Array.isArray(list) || d > MAX_DEPTH) return;
    for (const b of list) {
      if (!b || typeof b !== "object") continue;
      if (/^h[1-4]$/.test(b.type) && String(b.text ?? "").trim()) out.push({ level: Number(b.type[1]), text: inl(String(b.text).replace(/\n/g, " ")) });
      if (b.type !== "synced") walk(b.children, d + 1);
    }
  };
  walk(blocks, 0);
  const top = Math.min(...out.map((h) => h.level));
  return out.map((h) => `${"  ".repeat(h.level - top)}- ${h.text}`).join("\n");
}
// depth is internal: past MAX_DEPTH the remaining blocks are written flat, so unnormalised deep data cannot overflow the stack
export function blocksToMarkdown(blocks, ctx = {}, depth = 0) {
  if (depth >= MAX_DEPTH) blocks = flattenBlocks(blocks);
  if (depth === 0 && !ctx.tocBlocks) ctx = { ...ctx, tocBlocks: blocks }; // a table of contents lists the whole page's headings
  const nums = numbering(blocks);
  // an inline image exports as ![alt](src) with its size dropped; an embedded data URL can't be written out, so its text stands in
  const inl = (s) => replaceTokens(s ?? "", (n) => n.kind === "img" ? (n.args[0].startsWith("data:") || !safeImageSrc(n.args[0]) ? imageText(n.args[3]) : `![${(n.args[3] || "").replace(/[\[\]]/g, "")}](${linkTarget(n.args[0])})`) : ctx.inline?.(n) ?? tokenFallback(n));
  const chunks = [];
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    let text;
    let list = false;
    const kids = hasChildren(b) && b.type !== "columns" ? blocksToMarkdown(b.children, ctx, depth + 1) : "";
    const withKids = (head) => kids ? `${head}
${indentLines(kids, 2)}` : head;
    switch (b.type) {
      case "p":
        text = withKids(inl(String(b.text ?? "").split("\n").map(escapeMarker).join("\n")));
        break;
      case "h1":
      case "h2":
      case "h3":
      case "h4":
        // a heading with blocks inside (a toggle heading) is a <details> whose summary is the heading, like a toggle
        text = kids ? `<details><summary><${b.type}>${inl(b.text)}</${b.type}></summary>\n\n${kids}\n\n</details>` : `${"#".repeat(Number(b.type[1]))} ${inl(b.text)}`;
        break;
      case "bullet":
        text = withKids(`- ${escapeTask(inl(b.text))}`);
        list = true;
        break;
      case "numbered":
        text = withKids(`${nums.get(b.id)}. ${escapeTask(inl(b.text))}`);
        list = true;
        break;
      case "todo":
        text = withKids(`- [${b.checked ? "x" : " "}] ${inl(b.text)}`);
        list = true;
        break;
      case "toggle":
        text = `<details><summary>${inl(b.text)}</summary>

${kids}

</details>`;
        break;
      case "quote":
        // a first line like "[!NOTE]" would import as a callout: escaped (the importer removes the backslash)
        text = withKids(inl(b.text).split("\n").map((l, i) => `> ${i === 0 && CALLOUT_RE.test(l) ? "\\" : ""}${l}`).join("\n"));
        break;
      case "callout":
        // a GitHub / Obsidian alert: "> [!NOTE]" then the text; read back as a callout
        text = withKids(["> [!NOTE]", ...inl(b.text).split("\n").map((l) => `> ${l}`)].join("\n"));
        break;
      case "code": {
        const fence = fenceFor(b.text);
        text = `${fence}${b.lang && b.lang !== "plain" ? b.lang : ""}
${b.text}
${fence}`;
        break;
      }
      case "flow": {
        // a fenced "flow" block: a settings comment line, then the quick syntax (read back by markdownToBlocks)
        const f = cleanFlow(b);
        text = `\`\`\`flow\n# ${FLOW_KEYS.map((k) => `${k}: ${f[k]}`).join(", ")}\n${serializeFlow(f)}\n\`\`\``;
        break;
      }
      case "math":
        text = mathBlockToMarkdown(b.text);
        break;
      case "chart":
        text = fenceText(b);
        break;
      case "plot":
        text = `\`\`\`plot\n${serializePlot(b)}\n\`\`\``;
        break;
      case "divider":
        text = "---";
        break;
      case "table":
        text = renderTable(b);
        break;
      case "columns":
        text = b.children.map((c) => blocksToMarkdown(c.children, ctx, depth + 1)).filter(Boolean).join("\n\n");
        break;
      case "image": {
        // the caption's brackets are escaped; an embedded picture without an attachment to point to is written as text
        const src = ctx.imageSrc ? ctx.imageSrc(b) : String(b.src ?? "");
        text = src && !src.startsWith("data:") && (ctx.imageSrc || safeImageSrc(src)) ? `![${escBrackets(b.caption)}](${ctx.imageSrc ? src : linkTarget(src)})` : b.src || src ? imageText(b.caption) : "";
        break;
      }
      case "icon":
        text = b.icon ? iconFallback(iconArgOf(b.icon) ?? "") : "";
        break;
      case "bookmark": {
        // only a safe link (http, https, mailto) is written as a link; anything else (old or imported data) as plain text
        const url = String(b.url ?? "").trim();
        const label = String(b.title || url).replace(/\n/g, " ");
        text = !url ? "" : isSafeHref(url) && !/^#/.test(url) ? `[${escBrackets(label)}](${linkTarget(url)})` : escapeMarker(label);
        break;
      }
      case "toc":
        text = tocMarkdown(ctx.tocBlocks ?? blocks, inl);
        list = true;
        break;
      case "preview":
        text = ctx.recordPreview?.(b) ?? previewLine(ctx.pageTitle?.(b.dbId), b.keys);
        break;
      case "dbview":
        // a live view cannot be exported as data: a link to the source (or its name for a table block)
        text = !b.sourceId ? "" : b.sourceId.startsWith("tbl-") ? "Database view: table data source" : `Database view: ${ctx.pageLink ? ctx.pageLink(b.sourceId) : ctx.pageTitle?.(b.sourceId) || "source"}`;
        break;
      case "synced":
        text = blocksToMarkdown(ctx.syncBlocks?.(b.ref) ?? [], ctx, depth + 1);
        break;
      case "page":
        text = ctx.pageLink ? ctx.pageLink(b.ref) : `\u{1F4C4} ${ctx.pageTitle?.(b.ref) ?? "Untitled"}`;
        break;
      default:
        text = "";
    }
    if (text !== "") chunks.push({ text, list });
  }
  return chunks.map((c, i) => i === 0 ? c.text : `${chunks[i - 1].list && c.list ? "\n" : "\n\n"}${c.text}`).join("");
}
const splitRow = (line) => {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return cells.map((c) => c.trim().replace(/\\\|/g, "|"));
};
// split on "|" and test each cell: the single big regex backtracked quadratically on long whitespace runs
const isTableSep = (line) => {
  let t = String(line ?? "").trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|")) t = t.slice(0, -1);
  return t !== "" && t.split("|").every((c) => /^:?-{3,}:?$/.test(c.trim()));
};
// a line whose text would import as something other than a paragraph; exported with a leading backslash, removed again on import
const startsBlock = (l) => /^(#{1,4}\s|(?:[-*+]|\d{1,3}\.)\s|>|```|(?:---+|\*\*\*+|___+)\s*$|<\/?details[\s>])/i.test(l);
const escapeMarker = (l) => {
  const t = l.trim();
  return startsBlock(t.replace(/^\\+/, "")) && t ? `\\${t}` : l;
};
// a bullet whose text starts like "[x] " would import as a to-do item; escape it, and remove the escape on import
const TASK_RE = /^\[( |x|X)\]\s/;
const escapeTask = (t) => (TASK_RE.test(t) ? `\\${t}` : t);
const unescapeTask = (t) => (/^\\/.test(t) && TASK_RE.test(t.slice(1)) ? t.slice(1) : t);
const FLOW_KEYS = ["layout", "dir", "rotate", "turn", "spacing"];
function flowFromText(lines) {
  const opts = {};
  const first = /^#\s*(.*)$/.exec(lines[0]?.trim() ?? "");
  if (first) for (const part of first[1].split(",")) {
    const [k, v] = part.split(":").map((x) => x.trim());
    if (FLOW_KEYS.includes(k)) opts[k] = v;
  }
  const { nodes, edges } = parseFlow(lines.join("\n"));
  const f = cleanFlow({ ...opts, nodes, edges });
  return newBlock("flow", { layout: f.layout, dir: f.dir, rotate: f.rotate, turn: f.turn, spacing: f.spacing, nodes: f.nodes, edges: f.edges });
}
const unescapeMarker = (t) => /^\\/.test(t) && startsBlock(t.replace(/^\\+/, "")) ? t.slice(1) : t;
// "<details>" (optionally with attributes, e.g. open) and its "<summary>…</summary>" on the same line or the next one
const DETAILS_OPEN = /^<details(?:\s[^>]*)?>\s*(?:<summary>(.*)<\/summary>\s*)?$/i;
const SUMMARY_LINE = /^<summary>(.*)<\/summary>\s*$/i;
const DETAILS_CLOSE = /^<\/details>\s*$/i;
const FENCE_OPEN = /^(`{3,})(\w*)\s*$/;
/**
 * Which <details> line closes which: Map(open line -> close line), one pass with a stack (fenced code is skipped, an
 * unclosed one has no entry). Linear, however many <details> lines there are.
 */
function pairDetails(lines) {
  const pairs = new Map();
  const open = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const f = FENCE_OPEN.exec(t);
    if (f) {
      const close = new RegExp(`^\`{${f[1].length},}\\s*$`);
      while (++i < lines.length && !close.test(lines[i].trim()));
      continue;
    }
    if (DETAILS_OPEN.test(t)) open.push(i);
    else if (DETAILS_CLOSE.test(t) && open.length) pairs.set(open.pop(), i);
  }
  return pairs;
}
export function markdownToBlocks(md) {
  const lines = String(md).replace(/\r\n?/g, "\n").split("\n");
  return normalizeBlocks(convertDollars(parseLines(lines, 0)));
}
// depth: <details> nesting; past MAX_DEPTH a <details> line is read as text, so hostile nesting can't overflow the stack
function parseLines(lines, depth) {
  const pairs = depth < MAX_DEPTH ? pairDetails(lines) : new Map();
  const root = [];
  let stack = [];
  const push = (b) => {
    root.push(b);
    stack = [];
  };
  const addItem = (indent, b) => {
    var _a;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (stack.length) ((_a = stack[stack.length - 1].block).children ?? (_a.children = [])).push(b);
    else root.push(b);
    stack.push({ indent: indent, block: b });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (!line.trim()) continue;
    const mb = parseMathBlock(lines, i);
    if (mb) {
      push(newBlock("math", { text: mb.text }));
      i = mb.end;
      continue;
    }
    if (m = FENCE_OPEN.exec(line.trim())) {
      // the closing fence is at least as long as the opening one (code that holds ``` uses a longer fence)
      const close = new RegExp(`^\`{${m[1].length},}\\s*$`);
      const body = [];
      while (++i < lines.length && !close.test(lines[i].trim())) body.push(lines[i]);
      if (m[2] === "flow") push(flowFromText(body));
      else if (m[2] === "chart") push(newBlock("chart", specFromLines(body)));
      else if (m[2] === "plot") push(newBlock("plot", parsePlot(body.join("\n"))));
      else push(newBlock("code", { text: body.join("\n"), lang: m[2] || "plain" }));
      continue;
    }
    if (pairs.has(i) && (m = DETAILS_OPEN.exec(line.trim()))) {
      // <details><summary>Text</summary> ... </details>: a toggle with the blocks inside as its children;
      // <summary><h2>Text</h2></summary>: a toggle heading
      const end = pairs.get(i);
      let summary = m[1];
      let from = i + 1;
      if (summary == null && from < end && SUMMARY_LINE.test(lines[from].trim())) summary = SUMMARY_LINE.exec(lines[from++].trim())[1];
      const children = parseLines(lines.slice(from, end), depth + 1);
      const hm = /^<(h[1-4])>(.*)<\/\1>$/i.exec(String(summary ?? "").trim());
      push(hm ? newBlock(hm[1].toLowerCase(), { text: hm[2].trim(), fold: true, children }) : newBlock("toggle", { text: String(summary ?? "").trim(), children }));
      i = end;
      continue;
    }
    if (m = /^(#{1,4})\s+([^\n]*)$/.exec(line)) {
      push(newBlock(`h${m[1].length}`, { text: m[2].trim() }));
      continue;
    }
    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      push(newBlock("divider"));
      continue;
    }
    if (line.includes("|") && isTableSep(lines[i + 1])) {
      const rows = [splitRow(line)];
      i += 1;
      while (i + 1 < lines.length && lines[i + 1].includes("|") && lines[i + 1].trim()) rows.push(splitRow(lines[++i]));
      const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
      const t = newBlock("table", { rows: rows.length, cols: width });
      t.cells = rows.map((r) => Array.from({ length: width }, (_, j) => r[j] ?? ""));
      if (t.cells.length > 1 && t.cells[0].every((c) => !c)) {
        t.cells.shift();
        t.headerRow = false;
      }
      push(t);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body = [line.replace(/^>\s?/, "")];
      while (i + 1 < lines.length && /^>\s?/.test(lines[i + 1])) body.push(lines[++i].replace(/^>\s?/, ""));
      const alert = CALLOUT_RE.exec(body[0].trim());
      if (alert) {
        // "> [!NOTE]" (GitHub / Obsidian alert): a callout; text on the marker line comes first
        push(newBlock("callout", { text: [alert[2], ...body.slice(1)].join("\n").trim() }));
        continue;
      }
      if (/^\\\[!/.test(body[0])) body[0] = body[0].slice(1); // an escaped "[!NOTE]" quote line
      push(newBlock("quote", { text: body.join("\n") }));
      continue;
    }
    if (m = /^(\s*)(?:[-*+]|(\d{1,3})\.)\s+([^\n]*)$/.exec(line)) {
      const indent = m[1].replace(/\t/g, "    ").length;
      const body = m[3];
      const todo = /^\[( |x|X)\]\s+(.*)$/.exec(body);
      if (todo) addItem(indent, newBlock("todo", { text: todo[2], checked: /x/i.test(todo[1]) }));
      else addItem(indent, newBlock(m[2] ? "numbered" : "bullet", { text: unescapeTask(body) }));
      continue;
    }
    if (m = /^!\[((?:[^\]\\]|\\.)*)\]\((data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+|https?:\/\/[^\s)]+)\)$/.exec(line.trim())) {
      push(newBlock("image", { caption: unescBrackets(m[1]), src: m[2] }));
      continue;
    }
    push(newBlock("p", { text: unescapeMarker(line.trim()) }));
  }
  return root;
}
