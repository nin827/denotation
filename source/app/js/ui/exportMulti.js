// The item list and the multi-file output of the Export window: pick pages and databases (a view per database), build one
// file per item with the existing CSV / Markdown code, and write them to a remembered folder or a ZIP download.
import { h } from "./dom.js";
import { ico, pageIcon } from "../icons/index.js";
import { toast } from "./dialogs.js";
import { createZip } from "../zip.js";
import { saveBinaryFile } from "./files.js";
import { databaseToCsv } from "../csv.js";
import { resolveSource } from "../sources.js";
import { isHidden } from "../workspace.js";
import { rankPages } from "../links.js";
import { fileName } from "../exportOpts.js";
import { SELF, ITEMS_MAX, uniqueFileNames, viewOf, selectView } from "../exportSets.js";
import { folderSupported } from "../adapters/folder.js";
import { sharedHandles } from "../adapters/locations.js";

const titleOf = (p) => p?.title || "Untitled";
const aborted = (e) => e?.name === "AbortError";
export const handleKey = (presetId) => `export:${presetId}`;

/** What an item points at, for the list: { label, page, host, data, state: "ok" | "missing" | "self" }. */
export function describeItem(src, item) {
  if (item.pageId === SELF) return { label: titleOf({ title: src.title }), state: "self", host: null, data: null, page: null };
  const pages = src.pages();
  const page = pages.find((p) => p.id === item.pageId);
  if (!page || page.type === "sync" || isHidden(pages, page)) return { label: page ? titleOf(page) : "Missing page", state: "missing", page, host: null, data: null };
  if (page.type !== "database") return { label: titleOf(page), state: "ok", page, host: null, data: null };
  const r = resolveSource(pages, page.id);
  return r.state === "ok" ? { label: titleOf(page), state: "ok", page, host: r.host, data: r.data } : { label: titleOf(page), state: "missing", page, host: null, data: null };
}

/**
 * The items editor: one row per item (icon, title, view select for databases, remove) and a searchable "Add" panel.
 * `state.items` is edited in place; `onChange()` redraws the dialog.
 */
export function itemsEditor(src, state, onChange) {
  const rows = state.items.map((item, i) => {
    const d = describeItem(src, item);
    const view = d.host && Array.isArray(d.host.views) && d.host.views.length
      ? h("select", { "aria-label": `View for ${d.label}`, onChange: (e) => {
        item.viewId = e.target.value || null;
        onChange();
      } },
      h("option", { value: "" }, "(All rows and columns)"),
      d.host.views.map((v) => h("option", { value: v.id, selected: item.viewId === v.id }, v.name || "View")))
      : d.host ? h("span", { class: "hint" }, "All rows and columns") : null;
    return h("li", { class: "ex-item" },
      h("span", { class: "ex-item-name" }, d.page ? pageIcon(d.page) : ico("file-text"), " ", d.label,
        d.state === "missing" ? h("span", { class: "hint" }, " – missing, will be skipped") : null),
      view,
      h("button", { type: "button", class: "icon", title: `Remove ${d.label}`, "aria-label": `Remove ${d.label}`, onClick: () => {
        state.items.splice(i, 1);
        onChange();
      } }, ico("x")));
  });
  const search = h("input", { type: "search", placeholder: "Search pages and databases", "aria-label": "Search pages and databases", autocomplete: "off", spellcheck: "false" });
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
    } }, pageIcon(p), " ", titleOf(p), h("span", { class: "hint" }, taken.has(p.id) ? " added (add again for another view)" : p.type === "database" ? " database" : "")))) : [h("li", { class: "hint" }, "No results")]);
  };
  search.addEventListener("input", fill);
  const panel = state.adding ? h("div", { class: "ex-add-panel" }, search, results) : null;
  if (panel) {
    fill();
    setTimeout(() => search.focus(), 0);
  }
  return h("div", { class: "ex-items-box" },
    h("div", { class: "ex-items-head" }, h("strong", {}, "Items"), h("button", { type: "button", "aria-expanded": String(!!state.adding), onClick: () => {
      state.adding = !state.adding;
      onChange();
    } }, ico("plus"), " Add")),
    state.items.length ? h("ul", { class: "ex-items", role: "list" }, rows) : h("p", { class: "hint" }, "Nothing selected yet. Use Add to choose pages and databases."),
    panel);
}

/**
 * One file per item for `format` ("csv" | "md"). `render(entry)` hooks: src.markdownOf(page), src.listRows(dbId),
 * src.getPage(id), src.markdown(opts) for the SELF item. Returns { files: [{ name, text }], notes: [string] }.
 */
export async function buildFiles(src, items, opts, { databaseToMarkdown, firstTableCsv, now = new Date() }) {
  const csv = opts.format === "csv";
  const ext = csv ? "csv" : "md";
  const raw = [];
  const notes = [];
  for (const item of items) {
    const d = describeItem(src, item);
    if (d.state === "missing") {
      notes.push(`“${d.label}” is missing or in the trash`);
      continue;
    }
    let text = null;
    let title = d.label;
    let viewName = "";
    if (d.state === "self") {
      if (csv) {
        notes.push(`“${d.label}” has no table`);
        continue;
      }
      text = await src.markdown(opts);
    } else if (d.data) {
      const view = viewOf(d.host, item.viewId);
      viewName = view?.name || "";
      const { columns, rows } = selectView(d.data, view, await src.listRows(d.data.id));
      text = csv
        ? databaseToCsv(columns, rows, opts.csv.delimiter, { structuredRaw: opts.csv.structured === "raw", structuredIds: opts.csv.ids })
        : databaseToMarkdown(title, columns, rows);
    } else {
      const page = (await src.getPage(d.page.id)) ?? d.page;
      text = csv ? firstTableCsv(page.blocks, opts.csv.delimiter) : await src.markdownOf(page, opts);
      if (text === null) {
        notes.push(`“${title}” has no table`);
        continue;
      }
    }
    if (csv && opts.csv.bom) text = `﻿${text}`;
    raw.push({ name: fileName(opts, title, now, ext, viewName), text });
  }
  const names = uniqueFileNames(raw.map((f) => f.name));
  return { files: raw.map((f, i) => ({ name: names[i], text: f.text })), notes };
}

/** Throws when `dir` is (or lies inside) the folder of a configured storage location: exports must never write sync data. */
export async function assertNotStorage(dir, handles = sharedHandles()) {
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
      await w.write(enc.encode(f.text));
    } finally {
      await w.close();
    }
  }
}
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
      toast("Folder access was refused, so a ZIP is downloaded instead.");
    } catch (e) {
      if (/workspace storage/.test(e?.message)) throw e;
      toast(`Could not write to the folder (${e?.message ?? e}), so a ZIP is downloaded instead.`, "error");
    }
  }
  const bytes = await createZip(files.map((f) => ({ path: f.name, data: new TextEncoder().encode(f.text) })), { compress: true });
  await saveBinaryFile(zipName, bytes);
  return `Exported ${n} as ${zipName}.`;
}

/** The output controls (only with several items): Folder or ZIP, and the folder chosen for this export set. */
export function outputControls(state, onChange) {
  const can = folderSupported();
  const kind = can ? state.output.kind : "zip";
  const btn = (k, label, extra = {}) => h("button", { type: "button", class: kind === k ? "primary" : "", "aria-pressed": String(kind === k), ...extra, onClick: () => {
    state.output = { kind: k };
    onChange();
  } }, label);
  return h("div", { class: "ex-output" },
    h("div", { class: "ex-items-head" }, h("strong", {}, "Output"),
      h("div", { class: "ex-formats", role: "group", "aria-label": "Output" },
        btn("folder", [ico("folder-output"), " Folder"], can ? {} : { disabled: true, title: "Folders need Chrome or Edge on a computer. Use ZIP instead." }),
        btn("zip", [ico("file-archive"), " ZIP download"]))),
    kind === "folder" ? h("div", { class: "ex-row" },
      h("button", { type: "button", onClick: async () => {
        try {
          state.dir = await pickExportFolder();
          onChange();
        } catch (e) {
          if (!aborted(e)) toast(e.message, "error");
        }
      } }, ico("folder"), state.dir ? " Change folder…" : " Choose folder…"),
      h("span", { class: "hint ex-dir" }, state.dir ? `Folder: ${state.dir.name}. Files with the same name are overwritten.` : "No folder yet. You are asked when you export.")) : h("p", { class: "hint" }, "One ZIP file with a CSV or Markdown file per item."));
}
