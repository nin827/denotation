import { colLabel } from "../columnNames.js";
// "Export…" dialog for one page, row or database: PDF (the browser's print-to-PDF with the chosen paper), Markdown (regular
// Markdown) and CSV. The last options and named presets persist (js/exportOpts.js). Everything is set with h() / textContent.
import { h } from "./dom.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { saveTextFile } from "./files.js";
import { ico } from "../icons/index.js";
import { toCsv, csvSafeCell } from "../csv.js";
import { toText } from "../dbviews.js";
import {
  FORMATS, FORMAT_LABEL, PAPER, sanitizeOptions, fileName, printCss, loadStore, saveStore, withPreset, withoutPreset
} from "../exportOpts.js";
import { cleanItems, cleanOutput, SELF } from "../exportSets.js";
import { folderSupported } from "../adapters/folder.js";
import { sharedHandles } from "../adapters/locations.js";
import { itemsEditor, outputControls, buildFiles, deliver, handleKey, pickExportFolder } from "./exportMulti.js";

/**
 * Print the open page to PDF with the given paper: sets @page + colours, names the document after the file, then prints.
 * The CSS goes in through a constructable stylesheet: the app's Content-Security-Policy blocks inline <style> elements.
 */
export function printToPdf(opts, title) {
  const o = sanitizeOptions(opts);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(printCss(o));
  const before = document.adoptedStyleSheets;
  document.adoptedStyleSheets = [...before, sheet];
  const oldTitle = document.title;
  document.title = fileName(o, title, new Date(), "pdf").replace(/\.pdf$/, ""); // browsers propose the title as the file name
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    document.title = oldTitle;
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  setTimeout(() => window.print(), 50); // let the dialog close and the styles apply first
  setTimeout(done, 120000); // browsers without afterprint
  return sheet;
}
/** A database as a Markdown table (columns as the header, cells as shown). */
export function databaseToMarkdown(title, columns, rows) {
  const esc = (v) => String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  const line = (cells) => `| ${cells.map(esc).join(" | ")} |`;
  return `# ${title || "Untitled"}\n\n${line(columns.map((c) => colLabel(c)))}\n${line(columns.map(() => "---"))}\n${rows.map((r) => line(columns.map((c) => toText(c, r.values?.[c.id])))).join("\n")}\n`;
}
/** The cells of a doc page's first table block as CSV text, or null. */
export function firstTableCsv(blocks, delimiter = ",") {
  const find = (list) => {
    for (const b of list ?? []) {
      if (b?.type === "table" && Array.isArray(b.cells)) return b;
      const hit = find(b?.children);
      if (hit) return hit;
    }
    return null;
  };
  const t = find(blocks);
  return t ? toCsv(t.cells.map((r) => r.map((c) => csvSafeCell(c))), delimiter) : null;
}

/**
 * Open the Export window. `src` = {
 *   title, pageId,                                   // the opening page (null from the workspace menu)
 *   items,                                           // the starting items [{ pageId, viewId }] (SELF = the opening row)
 *   pages(), getPage(id), listRows(dbId),            // the workspace, for the item list and the files
 *   markdownOf(page, opts) -> Promise<string>,       // regular Markdown of a page
 *   markdown(options) -> Promise<string>             // regular Markdown of the opening row (SELF)
 * }
 * Several items are written as one file each, to a folder or a ZIP; one item downloads as one file.
 */
export function openExportDialog(src, { format = null } = {}) {
  let store = loadStore();
  let opts = sanitizeOptions(store.last);
  if (format && FORMATS.includes(format)) opts.format = format;
  const state = { items: cleanItems(src.items, { self: true }), adding: false, output: cleanOutput({ kind: folderSupported() ? "folder" : "zip" }), dir: null };
  const hasStructured = () => state.items.some((i) => src.pages().find((p) => p.id === (src.pages().find((x) => x.id === i.pageId)?.sourceId ?? i.pageId))?.columns?.some((c) => c.type === "structured"));
  /** PDF prints the open page, so it needs exactly that page (or row) as the only item. */
  const pdfOk = () => state.items.length === 1 && (state.items[0].pageId === SELF || !!src.pageId && state.items[0].pageId === src.pageId);
  const fixFormat = () => {
    if (opts.format === "pdf" && !pdfOk()) opts.format = "md";
  };
  fixFormat();
  const body = h("div", { class: "export-dialog" });
  const persist = () => {
    store = { ...store, last: opts };
    saveStore(store);
  };
  const num = (key, label) => h("label", { class: "ex-margin" }, label, h("input", {
    type: "number", min: 0, max: 60, step: 0.5, value: String(opts.margin[key]), "aria-label": `${label} margin in millimetres`,
    onInput: (e) => {
      opts.margin[key] = Number(e.target.value);
    }
  }));
  const firstTitle = () => (state.items.length === 1 ? (state.items[0].pageId === SELF ? src.title : src.pages().find((p) => p.id === state.items[0].pageId)?.title) : "") || src.title || "Untitled";
  const draw = () => {
    fixFormat();
    const preview = h("p", { class: "hint ex-file" });
    const refresh = () => {
      preview.textContent = state.items.length > 1 ? `Files: ${fileName(opts, "{title}", new Date(), opts.format === "csv" ? "csv" : "md").replace("{title}", "<title>")}` : `File: ${fileName(opts, firstTitle())}`;
    };
    const presetSel = h("select", { "aria-label": "Export preset", onChange: async (e) => {
      const p = store.presets.find((x) => x.id === e.target.value);
      if (!p) return;
      opts = sanitizeOptions(p.options);
      if (p.items) {
        state.items = cleanItems(p.items);
        state.output = cleanOutput(p.output);
        state.dir = (await sharedHandles().get(handleKey(p.id)).catch(() => null)) || null;
      }
      draw();
    } },
    h("option", { value: "" }, store.presets.length ? "Choose a preset\u2026" : "No presets yet"),
    store.presets.map((p) => h("option", { value: p.id }, p.items ? `${p.name} (${p.items.length} item${p.items.length === 1 ? "" : "s"})` : p.name)));
    const presetName = h("input", { type: "text", maxlength: 40, placeholder: "Preset name", "aria-label": "New preset name", autocomplete: "off" });
    const multi = state.items.length > 1;
    body.replaceChildren(...[
      itemsEditor(src, state, draw),
      h("div", { class: "ex-presets" },
        h("label", {}, "Preset", presetSel),
        h("button", { type: "button", title: "Delete the chosen preset", "aria-label": "Delete the chosen preset", onClick: () => {
          if (!presetSel.value) return;
          sharedHandles().delete(handleKey(presetSel.value));
          store = withoutPreset(store, presetSel.value);
          saveStore({ ...store, last: opts });
          draw();
        } }, ico("trash"))),
      h("div", { class: "ex-formats", role: "group", "aria-label": "Format" }, FORMATS.map((f) => h("button", {
        type: "button", class: opts.format === f ? "primary" : "", "aria-pressed": String(opts.format === f), disabled: f === "pdf" && !pdfOk(),
        title: f === "pdf" && !pdfOk() ? "PDF prints the open page: keep only that item." : "", onClick: () => {
          opts.format = f;
          draw();
        }
      }, FORMAT_LABEL[f]))),
      !pdfOk() ? h("p", { class: "hint" }, "PDF prints the open page, so it is available when that page is the only item.") : null,
      opts.format === "csv" ? h("p", { class: "hint" }, "CSV: one file per database. Pages are skipped unless they have a table.") : null,
      h("label", {}, "File name", h("input", { type: "text", value: opts.name, maxlength: 120, spellcheck: "false", "aria-label": "File name", onInput: (e) => {
        opts.name = e.target.value;
        refresh();
      } })),
      h("p", { class: "hint" }, "Use {title}, {view}, {date} and {time}. The extension is added for you; names that repeat get (2), (3)\u2026"),
      preview,
      opts.format === "pdf" ? h("div", { class: "ex-pdf" },
        h("div", { class: "ex-row" },
          h("label", {}, "Paper size", h("select", { onChange: (e) => {
            opts.paper = e.target.value;
          } }, Object.entries(PAPER).map(([k, [w, hh]]) => h("option", { value: k, selected: opts.paper === k }, `${k} (${w} \u00d7 ${hh} mm)`)))),
          h("label", {}, "Orientation", h("select", { onChange: (e) => {
            opts.orientation = e.target.value;
          } }, [["portrait", "Portrait"], ["landscape", "Landscape"]].map(([v, l]) => h("option", { value: v, selected: opts.orientation === v }, l)))),
          h("label", {}, "Paper colour", h("input", { type: "color", value: opts.paperColor, onInput: (e) => {
            opts.paperColor = e.target.value;
          } }))),
        h("fieldset", { class: "ex-margins" }, h("legend", {}, "Margins (mm)"), num("top", "Top"), num("right", "Right"), num("bottom", "Bottom"), num("left", "Left")),
        h("p", { class: "hint" }, "Opens your browser's print dialog: choose \u201cSave as PDF\u201d as the destination. Turn on \u201cBackground graphics\u201d there if your browser does not apply the paper colour by itself.")) : null,
      opts.format === "md" ? h("label", { class: "set-check" },
        h("input", { type: "checkbox", checked: opts.md.frontMatter, onChange: (e) => {
          opts.md.frontMatter = e.target.checked;
        } }), " Include the page properties as front matter") : null,
      opts.format === "csv" ? h("div", { class: "ex-row" },
        h("label", {}, "Separator", h("select", { onChange: (e) => {
          opts.csv.delimiter = e.target.value;
        } }, [[",", "Comma"], [";", "Semicolon"], ["\t", "Tab"]].map(([v, l]) => h("option", { value: v, selected: opts.csv.delimiter === v }, l)))),
        h("label", { class: "set-check" }, h("input", { type: "checkbox", checked: opts.csv.bom, onChange: (e) => {
          opts.csv.bom = e.target.checked;
        } }), " Excel-friendly (UTF-8 byte order mark)")) : null,
      opts.format === "csv" && hasStructured() ? h("div", { class: "ex-row" },
        h("label", {}, "Structured columns", h("select", { "aria-label": "Structured columns", onChange: (e) => {
          opts.csv.structured = e.target.value;
          draw();
        } }, [["string", "As text (default)"], ["raw", "As raw JSON"]].map(([v, l]) => h("option", { value: v, selected: opts.csv.structured === v }, l)))),
        opts.csv.structured === "raw" ? h("label", { class: "set-check" }, h("input", { type: "checkbox", checked: opts.csv.ids, onChange: (e) => {
          opts.csv.ids = e.target.checked;
        } }), " Include internal IDs (for backups and re-import; without them lines and Terms are named)") : null) : null,
      multi && opts.format !== "pdf" ? outputControls(state, draw) : null,
      h("div", { class: "ex-save" }, presetName, h("button", { type: "button", onClick: () => {
        if (!presetName.value.trim()) {
          presetName.focus();
          return;
        }
        // the opening page alone is not a set: such a preset keeps only the options, so it applies on any page
        const own = state.items.length === 1 && (state.items[0].pageId === SELF || state.items[0].pageId === src.pageId) && !state.items[0].viewId;
        const items = own ? [] : cleanItems(state.items);
        store = withPreset(store, presetName.value, opts, { items, output: state.output });
        const saved = store.presets.find((p) => p.name.toLowerCase() === presetName.value.trim().toLowerCase());
        if (saved?.items && state.dir) sharedHandles().put(handleKey(saved.id), state.dir).catch(() => {});
        else if (saved) sharedHandles().delete(handleKey(saved.id));
        saveStore({ ...store, last: opts });
        draw();
        toast(`Preset \u201c${presetName.value.trim()}\u201d saved.`);
      } }, ico("save"), " Save as preset"))
    ].filter(Boolean)); // replaceChildren writes a null as the word "null"
    refresh();
  };
  draw();
  openModal({
    title: src.title ? `Export \u201c${src.title}\u201d` : "Export",
    content: body,
    actions: [{ label: "Cancel" }, { label: "Export", class: "primary", run: async () => {
      opts = sanitizeOptions(opts);
      persist();
      if (!state.items.length) throw new Error("Add at least one page or database to export.");
      if (opts.format === "pdf") {
        if (!pdfOk()) throw new Error("PDF needs the open page as the only item.");
        return void printToPdf(opts, src.title);
      }
      const multi = state.items.length > 1;
      if (multi && state.output.kind === "folder" && folderSupported() && !state.dir) {
        try {
          state.dir = await pickExportFolder();
        } catch (e) {
          if (e?.name !== "AbortError") throw e;
          return false; // cancelled: stay in the window
        }
      }
      const { files, notes } = await buildFiles(src, state.items, opts, { databaseToMarkdown, firstTableCsv });
      if (!files.length) throw new Error(notes.length ? `Nothing to export: ${notes.join("; ")}.` : "Nothing to export.");
      const note = notes.length ? ` Skipped: ${notes.join("; ")}.` : "";
      if (!multi) {
        const f = files[0];
        const how = await saveTextFile(f.name, f.text, opts.format === "csv" ? "text/csv;charset=utf-8" : "text/markdown;charset=utf-8");
        toast(how === "copied" ? "Downloads are unavailable here, so it was copied to your clipboard." : `Exported ${f.name}${note}`);
        return;
      }
      const day = new Date().toISOString().slice(0, 10);
      const msg = await deliver(files, state, `denotation-export-${day}.zip`);
      toast(msg + note);
    } }]
  });
}
