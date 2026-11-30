import { colLabel } from "../columnNames.js";
// "Export…" dialog for one page, row or database: PDF (the browser's print-to-PDF with the chosen paper), Markdown (regular
// Markdown) and CSV. The last options and named presets persist (js/exportOpts.js). Everything is set with h() / textContent.
import { h } from "./dom.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { saveTextFile } from "./files.js";
import { ico } from "../icons/index.js";
import { databaseToCsv, toCsv, csvSafeCell } from "../csv.js";
import { toText } from "../dbviews.js";
import {
  FORMATS, FORMAT_LABEL, PAPER, sanitizeOptions, fileName, printCss, loadStore, saveStore, withPreset, withoutPreset
} from "../exportOpts.js";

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
 * Open the export dialog. `src` = {
 *   title, isDatabase,
 *   markdown(options) -> Promise<string>,        // regular Markdown of a page / row
 *   data() -> Promise<{ columns, rows } | null>, // a database's columns and rows (null for pages)
 *   blocks                                       // a page's blocks (for a table as CSV)
 * }
 */
export function openExportDialog(src, { format = null } = {}) {
  let store = loadStore();
  let opts = sanitizeOptions(store.last);
  if (format && FORMATS.includes(format)) opts.format = format;
  const csvTable = !src.isDatabase && firstTableCsv(src.blocks) !== null;
  const formats = FORMATS.filter((f) => f !== "csv" || src.isDatabase || csvTable);
  if (!formats.includes(opts.format)) opts.format = "pdf";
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
  const draw = () => {
    const preview = h("p", { class: "hint ex-file" });
    const refresh = () => {
      preview.textContent = `File: ${fileName(opts, src.title)}`;
    };
    const presetSel = h("select", { "aria-label": "Export preset", onChange: (e) => {
      const p = store.presets.find((x) => x.id === e.target.value);
      if (p) {
        const keep = opts.format;
        opts = sanitizeOptions({ ...p.options, format: formats.includes(p.options.format) ? p.options.format : keep });
        draw();
      }
    } },
    h("option", { value: "" }, store.presets.length ? "Choose a preset…" : "No presets yet"),
    store.presets.map((p) => h("option", { value: p.id }, p.name)));
    const presetName = h("input", { type: "text", maxlength: 40, placeholder: "Preset name", "aria-label": "New preset name", autocomplete: "off" });
    body.replaceChildren(...[
      h("div", { class: "ex-presets" },
        h("label", {}, "Preset", presetSel),
        h("button", { type: "button", title: "Delete the chosen preset", "aria-label": "Delete the chosen preset", onClick: () => {
          if (!presetSel.value) return;
          store = withoutPreset(store, presetSel.value);
          saveStore({ ...store, last: opts });
          draw();
        } }, ico("trash"))),
      h("div", { class: "ex-formats", role: "group", "aria-label": "Format" }, formats.map((f) => h("button", {
        type: "button", class: opts.format === f ? "primary" : "", "aria-pressed": String(opts.format === f), onClick: () => {
          opts.format = f;
          draw();
        }
      }, FORMAT_LABEL[f]))),
      h("label", {}, "File name", h("input", { type: "text", value: opts.name, maxlength: 120, spellcheck: "false", "aria-label": "File name", onInput: (e) => {
        opts.name = e.target.value;
        refresh();
      } })),
      h("p", { class: "hint" }, "Use {title}, {date} and {time}. The extension is added for you."),
      preview,
      opts.format === "pdf" ? h("div", { class: "ex-pdf" },
        h("div", { class: "ex-row" },
          h("label", {}, "Paper size", h("select", { onChange: (e) => {
            opts.paper = e.target.value;
          } }, Object.entries(PAPER).map(([k, [w, hh]]) => h("option", { value: k, selected: opts.paper === k }, `${k} (${w} × ${hh} mm)`)))),
          h("label", {}, "Orientation", h("select", { onChange: (e) => {
            opts.orientation = e.target.value;
          } }, [["portrait", "Portrait"], ["landscape", "Landscape"]].map(([v, l]) => h("option", { value: v, selected: opts.orientation === v }, l)))),
          h("label", {}, "Paper colour", h("input", { type: "color", value: opts.paperColor, onInput: (e) => {
            opts.paperColor = e.target.value;
          } }))),
        h("fieldset", { class: "ex-margins" }, h("legend", {}, "Margins (mm)"), num("top", "Top"), num("right", "Right"), num("bottom", "Bottom"), num("left", "Left")),
        h("p", { class: "hint" }, "Opens your browser's print dialog: choose “Save as PDF” as the destination. Turn on “Background graphics” there if your browser does not apply the paper colour by itself.")) : null,
      opts.format === "md" && !src.isDatabase ? h("label", { class: "set-check" },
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
      opts.format === "csv" && src.hasStructured ? h("div", { class: "ex-row" },
        h("label", {}, "Structured columns", h("select", { "aria-label": "Structured columns", onChange: (e) => {
          opts.csv.structured = e.target.value;
          draw();
        } }, [["string", "As text (default)"], ["raw", "As raw JSON"]].map(([v, l]) => h("option", { value: v, selected: opts.csv.structured === v }, l)))),
        opts.csv.structured === "raw" ? h("label", { class: "set-check" }, h("input", { type: "checkbox", checked: opts.csv.ids, onChange: (e) => {
          opts.csv.ids = e.target.checked;
        } }), " Include internal IDs (for backups and re-import; without them lines and Terms are named)") : null) : null,
      h("div", { class: "ex-save" }, presetName, h("button", { type: "button", onClick: () => {
        if (!presetName.value.trim()) {
          presetName.focus();
          return;
        }
        store = withPreset(store, presetName.value, opts);
        saveStore({ ...store, last: opts });
        draw();
        toast(`Preset “${presetName.value.trim()}” saved.`);
      } }, ico("save"), " Save as preset"))
    ].filter(Boolean)); // replaceChildren writes a null as the word "null"
    refresh();
  };
  draw();
  openModal({
    title: `Export “${src.title || "Untitled"}”`,
    content: body,
    actions: [{ label: "Cancel" }, { label: "Export", class: "primary", run: async () => {
      opts = sanitizeOptions(opts);
      persist();
      if (opts.format === "pdf") return void printToPdf(opts, src.title);
      let text;
      let mime = "text/plain;charset=utf-8";
      if (opts.format === "md") {
        text = src.isDatabase ? await (async () => {
          const d = await src.data();
          return databaseToMarkdown(src.title, d?.columns ?? [], d?.rows ?? []);
        })() : await src.markdown(opts);
        mime = "text/markdown;charset=utf-8";
      } else if (src.isDatabase) {
        const d = await src.data();
        text = databaseToCsv(d?.columns ?? [], d?.rows ?? [], opts.csv.delimiter, { structuredRaw: opts.csv.structured === "raw", structuredIds: opts.csv.ids });
        mime = "text/csv;charset=utf-8";
      } else {
        text = firstTableCsv(src.blocks, opts.csv.delimiter) ?? "";
        mime = "text/csv;charset=utf-8";
      }
      if (opts.format === "csv" && opts.csv.bom) text = `﻿${text}`;
      const how = await saveTextFile(fileName(opts, src.title), text, mime);
      toast(how === "copied" ? "Downloads are unavailable here, so it was copied to your clipboard." : `Exported ${fileName(opts, src.title)}`);
    } }]
  });
}
