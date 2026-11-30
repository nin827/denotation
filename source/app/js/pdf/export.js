// PDF and image export of pages, row pages and databases, built in house (layout.js -> writer.js / raster.js).
//
//   pdfForPage(ws, pageId, opts)                 -> Uint8Array   doc page: title + blocks; row page: title + properties + body
//   pdfForDatabase(ws, dbId, viewId, opts)       -> Uint8Array   title + a table of the rows (the view's filter, sort, columns)
//   imagesForPage / imagesForDatabase(..., opts) -> Blob[]       one PNG (or JPEG) per page of the same layout (browser only)
//
// opts: { paper: "A4"|"A3"|"A5"|"Letter"|"Legal", orientation: "portrait"|"landscape"|"auto", margins (or margin): mm or
// { top, right, bottom, left }, paperColor: hex or null, fileTitle, compress (default true), notes: [] (filled with
// limitations met, e.g. characters replaced), scale: 1|2|3 (images: 96 / 192 / 288 dpi), jpeg: boolean, quality: 0.5..1 }.
// Inline chips resolve to the same plain text as the Markdown export (ui/inlineChips.js inlineResolver + links.js exportCtx).
import { Layout, normOptions, pageSize } from "./layout.js";
import { buildPdf, PT_PER_MM } from "./writer.js";
import { renderPages } from "./raster.js";
import { isHidden, valueText } from "../workspace.js";
import { resolveSource, isTableSourceId } from "../sources.js";
import { viewOf, selectView } from "../exportSets.js";
import { colLabel } from "../columnNames.js";
import { toText, isNumeric } from "../dbviews.js";
import { orderColumns } from "../columns.js";
import { hydrateRelated } from "../relations.js";
import { exportCtx } from "../links.js";
import { inlineResolver, blockTexts } from "../ui/inlineChips.js";
import { find as findBlock, walk } from "../blocks/model.js";
import { previewLine } from "../preview.js";

const VIEW_ROWS_MAX = 300;
const pageStateOf = (pages, p) => (isHidden(pages, p) ? "trashed" : "ok");

async function rowsFor(ws, data) {
  if (isTableSourceId(data.id)) return Array.isArray(data.rows) ? data.rows : [];
  const rows = await ws.listRows(data.id);
  try {
    await hydrateRelated(ws, data.columns ?? [], rows);
  } catch {
    // relation titles fall back to ids
  }
  return rows;
}
/** The labels, text cells and alignment a database (or linked view) shows through `view` (null = all). */
async function tableOf(ws, pages, dbId, viewOrId) {
  const r = resolveSource(pages, dbId);
  if (r.state !== "ok" || !r.data) return null;
  const view = typeof viewOrId === "string" ? viewOf(r.host, viewOrId) : viewOrId ?? null;
  const { columns, rows } = selectView({ ...r.data, columns: r.data.columns ?? [] }, view, await rowsFor(ws, r.data));
  return {
    host: r.host,
    view,
    columns: columns.map((c) => colLabel(c)),
    rows: rows.map((row) => columns.map((c) => toText(c, row.values?.[c.id]))),
    align: columns.map((c) => (isNumeric(c) ? "right" : "left"))
  };
}

/** Everything blocks need to read like the Markdown export: token text, synced blocks, view tables. */
async function blockContext(ws, pages, ownerId, blocks) {
  const live = pages.filter((p) => p.type !== "sync" && !isHidden(pages, p));
  const lookup = {
    ws,
    pageId: ownerId,
    livePages: () => live,
    pageInfo: (id) => {
      const p = pages.find((x) => x.id === id);
      return p ? { id, title: p.title, state: pageStateOf(pages, p) } : { id, state: "missing" };
    }
  };
  const all = [];
  walk(blocks ?? [], (b) => {
    all.push(b);
    if (b.type === "synced") walk(pages.find((p) => p.id === b.ref)?.blocks ?? [], (x) => all.push(x));
  });
  let resolve = () => null;
  try {
    resolve = await inlineResolver(lookup, blockTexts(all));
  } catch {
    // chips show their fallback text
  }
  const titleOf = (id) => pages.find((p) => p.id === id)?.title || "Untitled";
  const ctx = exportCtx(live, {
    pageTitle: titleOf,
    pageLink: (id) => titleOf(id).replace(/[[\]]/g, ""),
    syncBlocks: () => [],
    inline: (n) => {
      if (n.kind !== "bref" && n.kind !== "xbref") return resolve(n);
      const hit = findBlock(pages.find((p) => p.id === n.args[0])?.blocks ?? [], n.args[1])?.block;
      const t = hit ? hit.alias || String(hit.text ?? "").replace(/\s+/g, " ").trim().slice(0, 32) : "";
      return t ? `@${t}` : "(missing block)";
    }
  });
  // database view blocks: their tables, loaded before layout (layout is synchronous)
  const views = new Map();
  for (const b of all) {
    if (b.type !== "dbview" || !b.sourceId || views.has(b.id)) continue;
    try {
      const host = resolveSource(pages, b.sourceId).host;
      const t = await tableOf(ws, pages, b.sourceId, b.view ?? viewOf(host, b.viewId));
      if (!t) {
        views.set(b.id, null);
        continue;
      }
      const more = t.rows.length > VIEW_ROWS_MAX ? `\u2026 and ${t.rows.length - VIEW_ROWS_MAX} more rows (export the database for all of them)` : "";
      views.set(b.id, { title: `${t.host?.title || "Database"}${t.view?.name ? ` \u00b7 ${t.view.name}` : ""}`, columns: t.columns, rows: t.rows.slice(0, VIEW_ROWS_MAX), align: t.align, more });
    } catch {
      views.set(b.id, null);
    }
  }
  return {
    resolve: (n) => ctx.inline(n),
    pageTitle: titleOf,
    syncBlocks: (ref) => pages.find((p) => p.id === ref)?.blocks ?? [],
    viewTable: (b) => views.get(b.id) ?? null,
    previewText: (b) => previewLine(titleOf(b.dbId), b.keys),
    allBlocks: blocks
  };
}

/** Layout of a doc page or row page (a database id goes to layoutDatabase). */
export async function layoutPage(ws, pageId, opts = {}) {
  const pages = await ws.listPages();
  const page = pages.find((p) => p.id === pageId);
  if (page?.type === "database") return layoutDatabase(ws, pageId, null, opts);
  let title;
  let blocks;
  let props = null;
  let owner = pageId;
  if (page) {
    title = page.title || "Untitled";
    blocks = page.blocks ?? [];
  } else {
    const row = await ws.getRow(pageId);
    const db = row && pages.find((p) => p.id === row.dbId);
    if (!row || !db) throw new Error("Page not found.");
    const cols = Array.isArray(db.columns) ? db.columns : [];
    const first = cols[0];
    title = (first ? toText(first, row.values?.[first.id]) : "").trim() || "Untitled";
    blocks = row.blocks ?? [];
    owner = db.id;
    try {
      await hydrateRelated(ws, cols, [row]);
    } catch {
      // relation titles fall back to ids
    }
    props = orderColumns(cols, db.columnGroups).filter((c) => c.id !== first?.id).map((c) => {
      let v = "";
      try {
        v = valueText(c, row.values?.[c.id]);
      } catch {
        v = "";
      }
      return [colLabel(c), String(v ?? "")];
    });
  }
  const o = { ...opts, fileTitle: opts.fileTitle ?? title };
  const ctx = await blockContext(ws, pages, owner, blocks);
  const L = new Layout(o, { landscape: normOptions(o).orientation === "landscape" });
  L.resolve = ctx.resolve;
  L.title(title);
  if (props) L.properties(props);
  L.blocks(blocks, ctx);
  return L.finish();
}

/** Layout of a database (or linked view) as a table; `viewId` picks one of its views (null = every row and column). */
export async function layoutDatabase(ws, dbId, viewId, opts = {}) {
  const pages = await ws.listPages();
  const t = await tableOf(ws, pages, dbId, viewId ?? null);
  if (!t) throw new Error("Database not found.");
  const title = t.host?.title || "Untitled";
  const o = { ...opts, fileTitle: opts.fileTitle ?? title };
  const n = normOptions(o);
  let landscape = n.orientation === "landscape";
  if (n.orientation === "auto") {
    const { width } = pageSize(n.paper, false);
    const w = width - (n.margin.left + n.margin.right) * PT_PER_MM;
    landscape = Layout.tableWants(t.columns, t.rows.slice(0, 500), 9).nat > w;
  }
  const L = new Layout(o, { landscape });
  L.title(title);
  L.subtitle(`${t.view?.name ? `View: ${t.view.name} \u00b7 ` : ""}${t.rows.length} row${t.rows.length === 1 ? "" : "s"}`);
  if (t.columns.length) L.dataTable({ columns: t.columns, rows: t.rows, align: t.align });
  return L.finish();
}

const report = (opts, notes) => {
  if (Array.isArray(opts?.notes)) opts.notes.push(...notes);
};
export async function pdfForPage(ws, pageId, opts = {}) {
  const { doc, notes } = await layoutPage(ws, pageId, opts);
  report(opts, notes);
  return buildPdf(doc, { compress: opts.compress !== false });
}
export async function pdfForDatabase(ws, dbId, viewId, opts = {}) {
  const { doc, notes } = await layoutDatabase(ws, dbId, viewId, opts);
  report(opts, notes);
  return buildPdf(doc, { compress: opts.compress !== false });
}
export async function imagesForPage(ws, pageId, opts = {}) {
  const { doc, notes } = await layoutPage(ws, pageId, opts);
  report(opts, notes);
  return renderPages(doc, opts);
}
export async function imagesForDatabase(ws, dbId, viewId, opts = {}) {
  const { doc, notes } = await layoutDatabase(ws, dbId, viewId, opts);
  report(opts, notes);
  return renderPages(doc, opts);
}
