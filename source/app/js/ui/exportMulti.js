// The item list and the multi-file output of the Export window: pick pages and databases (a view per database), build one
// file per item with the existing CSV / Markdown code, and write them to a remembered folder or a ZIP download.
import { h } from "./dom.js";
import { ico, pageIcon } from "../icons/index.js";
import { toast, errorToast } from "./dialogs.js";
import { watchMarquee } from "./cellEditors.js";
import { openAnchoredEditor } from "./anchoredEditor.js";
import { createZip } from "../zip.js";
import { createAttachments } from "../vault.js";
import { saveBinaryFile, saveTextFile } from "./files.js";
import { databaseToCsv } from "../csv.js";
import { resolveSource } from "../sources.js";
import { isHidden } from "../workspace.js";
import { rankPages } from "../links.js";
import { planFiles, marginMm, FORMAT_LABEL, FORMATS } from "../exportOpts.js";
import { SELF, ITEMS_MAX, viewOf, selectView, formatsFor, isMixed } from "../exportSets.js";
import { folderSupported } from "../adapters/folder.js";
import { sharedHandles } from "../adapters/locations.js";

const titleOf = (p) => p?.title || "Untitled";
const aborted = (e) => e?.name === "AbortError";
export const handleKey = (presetId) => `export:${presetId}`;

/** What an item points at, for the list: { label, page, host, data, state: "ok" | "missing" | "self" }. */
function describeItem(src, item) {
  if (item.pageId === SELF) return { label: titleOf({ title: src.title }), state: "self", host: null, data: null, page: null };
  const pages = src.pages();
  const page = pages.find((p) => p.id === item.pageId);
  if (!page || page.type === "sync" || isHidden(pages, page)) return { label: page ? titleOf(page) : "Missing page", state: "missing", page, host: null, data: null };
  if (page.type !== "database") return { label: titleOf(page), state: "ok", page, host: null, data: null };
  const r = resolveSource(pages, page.id);
  return r.state === "ok" ? { label: titleOf(page), state: "ok", page, host: r.host, data: r.data } : { label: titleOf(page), state: "missing", page, host: null, data: null };
}

/** The plan entries for `items`: [{ item, kind: "database" | "page" | "self" | "missing", title, viewName, d }]. */
function entriesOf(src, items) {
  return items.map((item) => {
    const d = describeItem(src, item);
    const kind = d.state === "missing" ? "missing" : d.state === "self" ? "self" : d.data ? "database" : "page";
    return { item, kind, title: d.label, viewName: viewOf(d.host, item.viewId)?.name || "", d };
  });
}
/** The files the export would make (names and formats) and whether the items are mixed (databases and pages). */
export function planOf(src, items, opts, now = new Date()) {
  const entries = entriesOf(src, items);
  return { entries, plan: planFiles(entries, opts, now), mixed: isMixed(entries.filter((e) => e.kind !== "missing").map((e) => e.kind)) };
}

/**
 * The per-item "Rename" button. Plain when the item follows the File name pattern; accent (primary) with a check icon, the
 * label "Renamed", aria-pressed and a tooltip with the name when it has its own. Click opens a small anchored prompt (a
 * bottom sheet on phones): Enter confirms, Esc cancels (and keeps the Export window), an empty Confirm clears the name.
 */
function renameButton(item, placeholder, label, exts, onChange) {
  const named = !!item.name;
  const input = h("input", { type: "text", class: "ex-rename-input", value: item.name || "", maxlength: 120, spellcheck: "false", autocomplete: "off", placeholder, "aria-label": `File name for ${label}` });
  const btn = h("button", {
    type: "button", class: `ex-item-rename${named ? " primary is-set" : ""}`, "aria-pressed": String(named), "aria-label": `Rename ${label}`,
    title: named ? `Custom file name: ${item.name}` : "Rename: give this item its own file name (otherwise the File name pattern is used)",
    onClick: () => {
      input.value = item.name || "";
      let ed;
      const confirm = () => {
        let v = input.value.trim();
        for (const x of exts) if (v.length > x.length + 1 && v.toLowerCase().endsWith(`.${x}`)) v = v.slice(0, -(x.length + 1)).trim(); // the app adds the extension itself
        if (v) item.name = v;
        else delete item.name;
        onChange();
      };
      ed = openAnchoredEditor({
        anchor: btn, title: `File name for ${label}`, width: 320,
        content: h("div", { class: "ex-rename" }, input),
        actions: [{ label: "Cancel" }, { label: "Confirm", class: "primary", run: confirm }]
      });
      const keys = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          ed.close();
        } else if (e.key === "Enter" && e.target === input) {
          e.preventDefault();
          e.stopPropagation();
          confirm();
          ed.close();
        }
      };
      ed.el?.addEventListener("keydown", keys);
      if (!ed.el) input.addEventListener("keydown", keys);
      setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
    }
  }, ico(named ? "check" : "pencil"), h("span", { class: "ex-rename-label" }, named ? "Renamed" : "Rename"));
  return btn;
}

/**
 * The items editor: one row per item (icon, title, view select for databases, remove) and a searchable "Add" panel.
 * `state.items` is edited in place; `onChange()` redraws the dialog.
 */
export function itemsEditor(src, state, onChange, opts, onPreview = () => {}) {
  const now = new Date();
  const { entries, mixed } = planOf(src, state.items, opts, now);
  const rows = state.items.map((item, i) => {
    const { d, kind } = entries[i];
    const view = d.host && Array.isArray(d.host.views) && d.host.views.length
      ? h("select", { class: "ex-item-view", title: "View of this database to export", "aria-label": `View for ${d.label}`, onChange: (e) => {
        item.viewId = e.target.value || null;
        onChange();
      } },
      h("option", { value: "", title: "All rows and columns" }, "All"),
      d.host.views.map((v) => h("option", { value: v.id, selected: item.viewId === v.id }, v.name || "View")))
      : d.host ? h("span", { class: "hint ex-item-view ex-item-view-fixed", title: "All rows and columns" }, "All") : h("span", { class: "ex-item-view ex-item-view-empty", "aria-hidden": "true" });
    const fmts = kind === "missing" ? null : formatsFor(kind, { ...item, name: "" }, opts, mixed);
    const extOf = (f) => (f === "png" && opts.png?.jpeg ? "jpg" : f);
    const exts = fmts ? fmts.map(extOf) : [];
    const placeholder = fmts ? `${d.label}_{date}` : "";
    const nameField = fmts ? renameButton(item, placeholder, d.label, exts, onChange) : null;
    const fmtSel = fmts ? h("select", { class: "ex-item-fmt", title: "Format of this item's file", "aria-label": `Format for ${d.label}`, onChange: (e) => {
      if (e.target.value) item.format = e.target.value;
      else delete item.format;
      onChange();
    } },
    h("option", { value: "" }, "Default"),
    FORMATS.map((f) => h("option", { value: f, selected: item.format === f, disabled: f === "csv" && kind !== "database" }, f === "csv" && kind !== "database" ? "CSV (needs a database)" : FORMAT_LABEL[f]))) : null;
    const titleText = d.state === "missing" ? `${d.label} \u2013 missing, will be skipped` : d.label;
    return h("li", { class: "ex-item" },
      h("span", { class: "ex-item-name", title: titleText }, d.page ? pageIcon(d.page) : ico("file-text"),
        watchMarquee(h("span", { class: "ex-item-title" }, h("span", { class: "mq-text" }, titleText)))),
      view, fmtSel, nameField,
      h("button", { type: "button", class: "icon ex-item-x", title: `Remove ${d.label}`, "aria-label": `Remove ${d.label}`, onClick: () => {
        state.items.splice(i, 1);
        onChange();
      } }, ico("x")));
  });
  const search = h("input", { type: "search", placeholder: "Search pages and databases…", "aria-label": "Search pages and databases", autocomplete: "off", spellcheck: "false" });
  const results = h("ul", { class: "ex-results", role: "list" });
  const live = () => src.pages().filter((p) => p.type !== "sync" && p.type !== "repo" && !isHidden(src.pages(), p));
  const fill = () => {
    const taken = new Set(state.items.map((i) => i.pageId));
    const list = rankPages(live(), search.value, 8);
    results.replaceChildren(...list.length ? list.map((p) => h("li", {}, h("button", { type: "button", class: "ex-pick", onClick: () => {
      if (state.items.length >= ITEMS_MAX) return;
      state.items.push({ pageId: p.id, viewId: null });
      state.adding = false;
      onChange();
    } }, pageIcon(p), " ", titleOf(p), h("span", { class: "hint" }, taken.has(p.id) ? " added (add again for another view)" : p.type === "database" ? " database" : "")))) : [h("li", { class: "hint" }, "No results.")]);
  };
  search.addEventListener("input", fill);
  const panel = state.adding ? h("div", { class: "ex-add-panel" }, search, results) : null;
  if (panel) {
    fill();
    setTimeout(() => search.focus(), 0);
  }
  const box = h("div", { class: "ex-items-box" },
    h("div", { class: "ex-items-head" }, h("strong", {}, "Items"), h("button", { type: "button", "aria-expanded": String(!!state.adding), onClick: () => {
      state.adding = !state.adding;
      onChange();
    } }, ico("plus"), " Add")),
    state.items.length ? h("ul", { class: "ex-items", role: "list" }, rows) : h("p", { class: "hint ex-empty", role: "status" }, "Nothing selected yet. Use Add to choose a page or database to export."),
    panel);
  // The window's Export button belongs to the caller: with nothing to export it is disabled and says why.
  setTimeout(() => {
    const go = box.closest(".modal")?.querySelector(".modal-actions button.primary");
    if (!go || !/^Export/.test(go.textContent)) return;
    const none = !state.items.length;
    go.disabled = none;
    if (none) go.title = "Add a page or database first";
    else go.removeAttribute("title");
  }, 0);
  return box;
}

/** Thrown when the PDF writer module cannot be loaded. */
export class PdfUnavailable extends Error {}
/**
 * The files for `items`: one per item and format (see planFiles), Markdown and CSV as text, PDF as bytes from the in-house
 * writer (loaded on demand). `src` hooks: markdownOf(page, opts, attachments), listRows(dbId), getPage(id), markdown(opts) for the SELF item,
 * `src.ws` (default: src) for the PDF writer. With `attachments` (not for "individual" output) image originals are added as `attachments/<original name>` files linked from the Markdown. Returns { files: [{ name, text } | { name, data }], notes: [string] }.
 */
export async function buildFiles(src, items, opts, { databaseToMarkdown, firstTableCsv, now = new Date(), attachments = true, files: fileStore, loadPdf = () => import("../pdf/export.js") }) {
  const { entries, plan } = planOf(src, items, opts, now);
  const files = [];
  const att = attachments ? createAttachments(fileStore ? { files: fileStore } : {}) : null;
  const notes = entries.filter((e) => e.kind === "missing").map((e) => `“${e.title}” is missing or in the trash`);
  let pdf = null;
  for (const f of plan) {
    const { item, d, title, kind } = entries[f.index];
    const csv = f.format === "csv";
    let text = null;
    if (f.format === "pdf" || f.format === "png") {
      const img = f.format === "png";
      const pageId = kind === "self" ? (src.pageId ?? src.rowId) : d.page.id;
      if (!pageId) {
        notes.push(`“${title}” cannot be a PDF here (use Print\u2026 for this row)`);
        continue;
      }
      try {
        pdf ??= await loadPdf();
      } catch (e) {
        throw new PdfUnavailable(`The PDF writer could not be loaded (${e?.message ?? e}).`);
      }
      const o = { paper: opts.paper, orientation: opts.orientation, margins: marginMm(opts.margin), paperColor: opts.paperColor, fileTitle: title };
      if (img) Object.assign(o, { scale: opts.png.scale, jpeg: opts.png.jpeg, quality: opts.png.quality / 100 });
      const ws = src.ws ?? { getPage: src.getPage, listRows: src.listRows, getRow: src.getRow, listPages: async () => src.pages() };
      const fn = kind === "database" ? (img ? pdf.imagesForDatabase : pdf.pdfForDatabase) : (img ? pdf.imagesForPage : pdf.pdfForPage);
      if (typeof fn !== "function") throw new PdfUnavailable(`The ${img ? "image" : "PDF"} writer is not available yet.`);
      const res = kind === "database" ? await fn(ws, pageId, item.viewId ?? null, o) : await fn(ws, pageId, o);
      if (!img) {
        files.push({ name: f.name, data: res });
        continue;
      }
      const dot = f.name.lastIndexOf(".");
      const stem = f.name.slice(0, dot);
      const ext = f.name.slice(dot);
      for (const [n, blob] of res.entries()) files.push({ name: res.length === 1 ? f.name : `${stem} ${n + 1}${ext}`, data: new Uint8Array(await blob.arrayBuffer()) });
      continue;
    }
    if (kind === "self") {
      if (csv) {
        notes.push(`“${title}” has no table`);
        continue;
      }
      text = await src.markdown(opts, att);
    } else if (kind === "database") {
      const { columns, rows } = selectView(d.data, viewOf(d.host, item.viewId), await src.listRows(d.data.id));
      text = csv
        ? databaseToCsv(columns, rows, opts.csv.delimiter, { structuredRaw: opts.csv.structured === "raw", structuredIds: opts.csv.ids })
        : databaseToMarkdown(title, columns, rows);
    } else {
      const page = (await src.getPage(d.page.id)) ?? d.page;
      text = csv ? firstTableCsv(page.blocks, opts.csv.delimiter) : await src.markdownOf(page, opts, att);
      if (text === null) {
        notes.push(`“${title}” has no table`);
        continue;
      }
    }
    if (csv && opts.csv.bom) text = `\ufeff${text}`;
    files.push({ name: f.name, text });
  }
  for (const a of att?.files ?? []) files.push({ name: a.path, data: a.data });
  return { files, notes };
}

/** Throws when `dir` is (or lies inside) the folder of a configured storage location: exports must never write sync data. */
async function assertNotStorage(dir, handles = sharedHandles()) {
  let keys = [];
  try {
    keys = await handles.keys();
  } catch {
    return;
  }
  for (const k of keys.filter((x) => String(x).startsWith("loc:") || x === "folder")) {
    const loc = await handles.get(k).catch(() => null);
    if (!loc || typeof loc.isSameEntry !== "function") continue; // cloud descriptors have no folder
    const same = await loc.isSameEntry(dir).catch(() => false);
    const inside = !same && typeof loc.resolve === "function" ? await loc.resolve(dir).catch(() => null) : null;
    if (same || inside) throw new Error("That folder holds your workspace storage. Choose another folder, or use a ZIP download.");
  }
}
/** Ask for a folder (one picker call; throws AbortError when cancelled) and check it is allowed. */
export async function pickExportFolder() {
  const dir = await globalThis.showDirectoryPicker({ id: "denotation-export-set", mode: "readwrite" });
  await assertNotStorage(dir);
  return dir;
}
async function writeFiles(dir, files) {
  const enc = new TextEncoder();
  for (const f of files) {
    const w = await (await dir.getFileHandle(f.name, { create: true })).createWritable();
    try {
      await w.write(f.data ?? enc.encode(f.text));
    } finally {
      await w.close();
    }
  }
}
/** Download one built file ({ name, data } or { name, text }); a text file resolves to saveTextFile's result ("copied" when only the clipboard worked). */
export function saveBuiltFile(f) {
  if (f.data) return saveBinaryFile(f.name, f.data, f.name.endsWith(".pdf") ? "application/pdf" : f.name.endsWith(".png") ? "image/png" : "image/jpeg");
  return saveTextFile(f.name, f.text, f.name.endsWith(".csv") ? "text/csv;charset=utf-8" : "text/markdown;charset=utf-8");
}
const INDIVIDUAL_DELAY_MS = 250; // browsers drop downloads that start back to back
/**
 * Deliver `files`: into `state.dir` (asking for permission again if needed) or, when the browser has no folder access, the
 * folder was refused or the output is ZIP, as one ZIP download. Returns the toast text.
 */
export async function deliver(files, state, zipName) {
  const n = `${files.length} file${files.length === 1 ? "" : "s"}`;
  if (state.output.kind === "folder" && folderSupported() && state.dir) {
    try {
      let ok = (await state.dir.queryPermission?.({ mode: "readwrite" })) === "granted";
      if (!ok) ok = (await state.dir.requestPermission?.({ mode: "readwrite" })) === "granted";
      if (ok) {
        await assertNotStorage(state.dir);
        await writeFiles(state.dir, files);
        return `Exported ${n} to “${state.dir.name}”.`;
      }
      toast("Folder access was refused, so a ZIP file was downloaded instead.");
    } catch (e) {
      if (/workspace storage/.test(e?.message)) throw e;
      toast(`Could not write to the folder (${e?.message ?? e}), so a ZIP is downloaded instead.`, "error");
    }
  }
  if (state.output.kind === "individual") {
    for (let i = 0; i < files.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, INDIVIDUAL_DELAY_MS));
      await saveBuiltFile(files[i]);
    }
    return files.length === 1 ? `Exported ${files[0].name}.` : `Exported ${n} individually.`;
  }
  const bytes = await createZip(files.map((f) => ({ path: f.name, data: f.data ?? new TextEncoder().encode(f.text) })), { compress: true });
  await saveBinaryFile(zipName, bytes);
  return `Exported ${n} as ${zipName}.`;
}

/** The output controls (only with several items): Folder, ZIP or Individually (`count` = planned files), and the folder chosen for this export set. */
export function outputControls(state, onChange, count = 2) {
  const can = folderSupported();
  const several = count > 1;
  let kind = can ? state.output.kind : state.output.kind === "individual" ? "individual" : "zip";
  if (kind === "individual" && !several) kind = can ? "folder" : "zip"; // one file: exported normally
  const btn = (k, label, extra = {}) => h("button", { type: "button", class: kind === k ? "primary" : "", "aria-pressed": String(kind === k), ...extra, onClick: () => {
    state.output = { kind: k };
    onChange();
  } }, label);
  return h("div", { class: "ex-output" },
    h("div", { class: "ex-items-head" }, h("strong", {}, "Output"),
      h("div", { class: "ex-formats", role: "group", "aria-label": "Output" },
        btn("folder", [ico("folder-output"), " Folder"], can ? {} : { disabled: true, title: "Folders need Chrome or Edge on a computer. Use ZIP instead." }),
        btn("zip", [ico("file-archive"), " ZIP Download"]),
        btn("individual", [ico("files"), " Individually"], several ? { title: "Export Individually: each file downloads separately", "aria-label": "Export Individually: each file downloads separately" } : { disabled: true, title: "Needs more than one file" }))),
    kind === "folder" ? h("div", { class: "ex-row" },
      h("button", { type: "button", onClick: async () => {
        try {
          state.dir = await pickExportFolder();
          onChange();
        } catch (e) {
          if (!aborted(e)) errorToast("Could not choose the folder.", e, "Pick another folder or try again.");
        }
      } }, ico("folder"), state.dir ? " Change Folder…" : " Choose Folder…"),
      h("span", { class: "hint ex-dir" }, state.dir ? `Saving to ${state.dir.name}. Files with the same name are replaced.` : "No folder yet. You are asked when you export.")) : kind === "individual" ? h("p", { class: "hint" }, "Your browser may ask to allow multiple downloads.") : h("p", { class: "hint" }, "One ZIP file with a file per item and format."));
}
