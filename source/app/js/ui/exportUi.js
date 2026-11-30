import { colLabel } from "../columnNames.js";
// "Export…" dialog for one page, row or database: PDF (the browser's print-to-PDF with the chosen paper), Markdown (regular
// Markdown) and CSV. The last options and named presets persist (js/exportOpts.js). Everything is set with h() / textContent.
import { h } from "./dom.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { saveTextFile, saveBinaryFile } from "./files.js";
import { ico } from "../icons/index.js";
import { toCsv, csvSafeCell } from "../csv.js";
import { toText } from "../dbviews.js";
import {
  FORMATS, FORMAT_LABEL, PAPER, sanitizeOptions, fileName, printCss, loadStore, saveStore, withPreset, withoutPreset,
  MARGIN_UNITS, fromMm, marginMm, parseMargin, printSetupOf, cleanPrintSetup, samePrintSetup, repoForItems, applyPreset
} from "../exportOpts.js";
import { cleanItems, cleanOutput, SELF } from "../exportSets.js";
import { folderSupported } from "../adapters/folder.js";
import { sharedHandles } from "../adapters/locations.js";
import { itemsEditor, outputControls, buildFiles, deliver, handleKey, pickExportFolder, planOf, PdfUnavailable } from "./exportMulti.js";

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
  const state = { items: cleanItems(src.items, { self: true }), unlink: false, adding: false, output: cleanOutput({ kind: folderSupported() ? "folder" : "zip" }), dir: null };
  // The print setup (paper, orientation, colour, margins) belongs to the repository of the first item (or the one shown in the
  // sidebar): the Paper group loads from it and saves back when the window closes, unless "Temporarily Unlink Print Setup" is ticked.
  const selfId = src.selfPageId ?? src.pageId;
  const repoId = repoForItems(src.pages(), state.items, { selfId, fallbackId: src.activeRepoId?.() ?? null }).repo?.id ?? null;
  const repoNow = () => (repoId ? src.pages().find((p) => p.id === repoId && !p.trashedAt) ?? null : null);
  if (repoNow()) Object.assign(opts, printSetupOf(repoNow()));
  const spansRepos = () => !!repoId && state.items.some((i) => repoForItems(src.pages(), [i], { selfId }).repo?.id !== repoId);
  const savePrintSetup = async () => {
    const repo = repoNow();
    if (state.unlink || !repo || samePrintSetup(opts, repo.printSetup)) return;
    repo.printSetup = cleanPrintSetup(opts);
    try {
      await src.ws.savePage(repo);
      await src.refresh?.();
    } catch (e) {
      toast(e?.message || "Could not save the print setup.", "error");
    }
  };
  const hasStructured = () => state.items.some((i) => src.pages().find((p) => p.id === (src.pages().find((x) => x.id === i.pageId)?.sourceId ?? i.pageId))?.columns?.some((c) => c.type === "structured"));
  /** The open page (or row) is the only item: the browser's print dialog is offered as well. */
  const printOk = () => state.items.length === 1 && (state.items[0].pageId === SELF || !!src.pageId && state.items[0].pageId === src.pageId);
  const view = () => planOf(src, state.items, opts);
  /** CSV needs a database among the items (when there are items at all). */
  const csvOk = () => !state.items.length || view().entries.some((e) => e.kind === "database");
  const fixFormat = () => {
    if (opts.format === "csv" && !csvOk()) opts.format = "md";
  };
  fixFormat();
  const body = h("div", { class: "export-dialog" });
  let modal = null;
  const persist = () => {
    store = { ...store, last: opts };
    saveStore(store);
  };
  const num = (key, label) => {
    const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", spellcheck: "false", value: String(opts.margin[key]), "aria-label": `${label} margin in ${opts.margin.unit}`, title: "A number, or with a unit such as 0.5in, 12px or 7mm",
      onChange: () => {
        const n = parseMargin(input.value, opts.margin.unit);
        if (n !== null) opts.margin = sanitizeOptions({ margin: { ...opts.margin, [key]: n } }).margin;
        input.value = String(opts.margin[key]);
      } });
    return h("label", { class: "ex-margin" }, label, input);
  };
  let anchor = null;
  const marginUnit = () => h("select", { class: "ex-margin-unit", "aria-label": "Margin unit", onChange: (e) => {
    // switching units and back must not drift: while the numbers are untouched, convert from the exact millimetres
    const mm = anchor && anchor.shown === JSON.stringify(opts.margin) ? anchor.mm : marginMm(opts.margin);
    const unit = e.target.value;
    opts.margin = { top: fromMm(mm.top, unit), right: fromMm(mm.right, unit), bottom: fromMm(mm.bottom, unit), left: fromMm(mm.left, unit), unit };
    anchor = { mm, shown: JSON.stringify(opts.margin) };
    draw();
  } }, MARGIN_UNITS.map((u) => h("option", { value: u, selected: opts.margin.unit === u }, u)));
  /** Mixed items (databases and pages): Custom replaces the three format buttons. */
  const customSection = (redraw) => h("fieldset", { class: "ex-custom" }, h("legend", {}, "Custom"),
    h("div", { class: "ex-custom-row", role: "radiogroup", "aria-label": "Pages as" }, h("span", {}, "Pages as:"),
      [["pdf", "PDF"], ["md", "MD"], ["png", "PNG"]].map(([v, l]) => h("label", { class: "set-check" }, h("input", { type: "radio", name: "ex-custom-pages", value: v, checked: opts.custom.pages === v, onChange: () => {
        opts.custom.pages = v;
        redraw();
      } }), ` ${l}`))),
    h("div", { class: "ex-custom-row", role: "group", "aria-label": "Databases as" }, h("span", {}, "Databases as:"),
      FORMATS.map((f) => h("label", { class: "set-check" }, h("input", { type: "checkbox", value: f, checked: opts.custom.dbs.includes(f), "aria-label": `Databases as ${FORMAT_LABEL[f]}`, onChange: (e) => {
        const set = new Set(opts.custom.dbs);
        if (e.target.checked) set.add(f);
        else set.delete(f);
        if (!set.size) {
          e.target.checked = true; // at least one format stays ticked
          return;
        }
        opts.custom.dbs = FORMATS.filter((x) => set.has(x));
        redraw();
      } }), ` ${FORMAT_LABEL[f]}`))),);
  const draw = () => {
    fixFormat();
    const preview = h("p", { class: "ex-file" }); // the resulting names, for screen readers; the item rows show them
    const refresh = () => {
      const { plan } = view();
      const names = plan.map((f) => f.name);
      preview.textContent = names.length === 1 ? `File: ${names[0]}` : names.length ? `Files: ${names.slice(0, 5).join(", ")}${names.length > 5 ? `, +${names.length - 5} more` : ""}` : "Files: none yet";
    };
    const presetSel = h("select", { "aria-label": "Export preset", onChange: async (e) => {
      const p = store.presets.find((x) => x.id === e.target.value);
      if (!p) return;
      const applied = applyPreset(opts, p); // a preset never overwrites the repository's setup: it unlinks to use its own paper
      opts = applied.options;
      if (applied.unlink) state.unlink = true;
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
    const { plan, mixed } = view();
    const multi = state.items.length > 1 || plan.length > 1;
    const made = new Set(plan.length ? plan.map((f) => f.format) : [opts.format]);
    const anyPdf = made.has("pdf");
    const anyPng = made.has("png");
    const anyCsv = made.has("csv");
    const anyMd = made.has("md");
    const group = (title, cls, ...kids) => h("fieldset", { class: `ex-group ${cls}` }, h("legend", { class: "ex-group-title" }, title), ...kids);
    /** All format settings in one centred panel, one group per format that will be produced. */
    const optionsPanel = () => {
      const groups = [
        anyPdf || anyPng ? group("Paper", "ex-pdf",
          repoNow() ? h("label", { class: "set-check ex-unlink" }, h("input", { type: "checkbox", checked: state.unlink, "aria-label": "Temporarily Unlink Print Setup", onChange: (e) => {
            state.unlink = e.target.checked;
            draw();
          } }), " Temporarily Unlink Print Setup") : null,
          repoNow() && !state.unlink && spansRepos() ? h("p", { class: "hint ex-linked" }, `Print setup of ${repoNow().title || "Untitled"}.`) : null,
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
          h("div", { class: "ex-margins" }, h("span", { class: "ex-margins-title" }, "Margins ", marginUnit()), num("top", "Top"), num("right", "Right"), num("bottom", "Bottom"), num("left", "Left")),) : null,
        anyPng ? group("Image", "ex-png",
          h("div", { class: "ex-row" },
            h("label", {}, "Image size", h("select", { "aria-label": "Image size", onChange: (e) => {
              opts.png.scale = Number(e.target.value);
            } }, [1, 2, 3].map((n) => h("option", { value: String(n), selected: opts.png.scale === n }, `${n}\u00d7`)))),
            h("label", {}, "Compression", h("select", { "aria-label": "Compression", disabled: !opts.png.jpeg, title: opts.png.jpeg ? "" : "Tick Save as JPG to set the JPEG quality.", onChange: (e) => {
              opts.png.quality = Number(e.target.value);
            } }, [50, 60, 70, 75, 80, 85, 90, 95, 100].map((n) => h("option", { value: String(n), selected: opts.png.quality === n }, `${n} %`))))),
          h("label", { class: "set-check" }, h("input", { type: "checkbox", "aria-label": "Save as JPG", checked: opts.png.jpeg, onChange: (e) => {
            opts.png.jpeg = e.target.checked;
            draw();
          } }), " Save as JPG"),) : null,
        anyMd ? group("MD", "ex-md", h("label", { class: "set-check" },
          h("input", { type: "checkbox", checked: opts.md.frontMatter, onChange: (e) => {
            opts.md.frontMatter = e.target.checked;
          } }), " Include the page properties as front matter")) : null,
        anyCsv ? group("CSV", "ex-csv",
          h("div", { class: "ex-row" },
            h("label", {}, "Separator", h("select", { onChange: (e) => {
              opts.csv.delimiter = e.target.value;
            } }, [[",", "Comma"], [";", "Semicolon"], ["\t", "Tab"]].map(([v, l]) => h("option", { value: v, selected: opts.csv.delimiter === v }, l)))),
            h("label", { class: "set-check" }, h("input", { type: "checkbox", checked: opts.csv.bom, onChange: (e) => {
              opts.csv.bom = e.target.checked;
            } }), " Excel-friendly (UTF-8 byte order mark)")),
          hasStructured() ? h("div", { class: "ex-row" },
            h("label", {}, "Structured columns", h("select", { "aria-label": "Structured columns", onChange: (e) => {
              opts.csv.structured = e.target.value;
              draw();
            } }, [["string", "As text (default)"], ["raw", "As raw JSON"]].map(([v, l]) => h("option", { value: v, selected: opts.csv.structured === v }, l)))),
            opts.csv.structured === "raw" ? h("label", { class: "set-check" }, h("input", { type: "checkbox", checked: opts.csv.ids, onChange: (e) => {
              opts.csv.ids = e.target.checked;
            } }), " Include internal IDs (for backups and re-import; without them lines and Terms are named)") : null) : null) : null
      ].filter(Boolean);
      return groups.length ? h("div", { class: "ex-options" }, groups) : null;
    };
    body.replaceChildren(...[
      itemsEditor(src, state, draw, opts, refresh),
      h("div", { class: "ex-presets" },
        h("label", {}, "Preset", presetSel),
        h("button", { type: "button", title: "Delete the chosen preset", "aria-label": "Delete the chosen preset", onClick: () => {
          if (!presetSel.value) return;
          sharedHandles().delete(handleKey(presetSel.value));
          store = withoutPreset(store, presetSel.value);
          saveStore({ ...store, last: opts });
          draw();
        } }, ico("trash"))),
      mixed ? customSection(draw) : h("div", { class: "ex-formats", role: "group", "aria-label": "Format" }, FORMATS.map((f) => h("button", {
        type: "button", class: opts.format === f ? "primary" : "", "aria-pressed": String(opts.format === f), disabled: f === "csv" && !csvOk(),
        title: f === "csv" && !csvOk() ? "CSV needs a database." : "", "aria-description": f === "csv" && !csvOk() ? "CSV needs a database." : null, onClick: () => {
          opts.format = f;
          draw();
        }
      }, FORMAT_LABEL[f]))),
      printOk() ? h("div", { class: "ex-row" }, h("button", { type: "button", class: "ex-print", title: "Uses your browser's print dialog for the open page (best fidelity). Choose \u201cSave as PDF\u201d there.", onClick: () => {
        opts = sanitizeOptions(opts);
        persist();
        printToPdf(opts, src.title);
        modal?.close();
      } }, ico("printer"), " Print\u2026")) : null,
      optionsPanel(),
      h("label", {}, "File name", h("input", { type: "text", value: opts.name, maxlength: 120, spellcheck: "false", "aria-label": "File name", placeholder: "{title} {date}", title: "Tokens: {title}, {view}, {date} and {time}. The extension is added for you; names that repeat get (2), (3)\u2026", onInput: (e) => {
        opts.name = e.target.value;
        refresh();
      } })),
      preview,
      multi ? outputControls(state, draw) : null,
      h("div", { class: "ex-save" }, presetName, h("button", { type: "button", onClick: () => {
        if (!presetName.value.trim()) {
          presetName.focus();
          return;
        }
        // the opening page alone is not a set: such a preset keeps only the options, so it applies on any page
        const own = state.items.length === 1 && (state.items[0].pageId === SELF || state.items[0].pageId === src.pageId) && !state.items[0].viewId && !state.items[0].name && !state.items[0].format;
        const items = own ? [] : cleanItems(state.items);
        store = withPreset(store, presetName.value, opts, { items, output: state.output, unlink: state.unlink });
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
  modal = openModal({
    title: src.title ? `Export \u201c${src.title}\u201d` : "Export",
    content: body,
    onClose: () => {
      opts = sanitizeOptions(opts);
      savePrintSetup();
    },
    actions: [{ label: "Cancel" }, { label: "Export", class: "primary", run: async () => {
      opts = sanitizeOptions(opts);
      persist();
      if (!state.items.length) throw new Error("Add at least one page or database to export.");
      const { plan } = view();
      const multi = state.items.length > 1 || plan.length > 1;
      if (multi && state.output.kind === "folder" && folderSupported() && !state.dir) {
        try {
          state.dir = await pickExportFolder();
        } catch (e) {
          if (e?.name !== "AbortError") throw e;
          return false; // cancelled: stay in the window
        }
      }
      let built;
      try {
        built = await buildFiles(src, state.items, opts, { databaseToMarkdown, firstTableCsv });
      } catch (e) {
        if (!(e instanceof PdfUnavailable)) throw e;
        toast(e.message, "error");
        return false; // stay in the window
      }
      const { files, notes } = built;
      if (!files.length) throw new Error(notes.length ? `Nothing to export: ${notes.join("; ")}.` : "Nothing to export.");
      const note = notes.length ? ` Skipped: ${notes.join("; ")}.` : "";
      if (!multi && files.length === 1) {
        const f = files[0];
        if (f.data) {
          await saveBinaryFile(f.name, f.data, f.name.endsWith(".pdf") ? "application/pdf" : f.name.endsWith(".png") ? "image/png" : "image/jpeg");
          toast(`Exported ${f.name}${note}`);
          return;
        }
        const how = await saveTextFile(f.name, f.text, f.name.endsWith(".csv") ? "text/csv;charset=utf-8" : "text/markdown;charset=utf-8");
        toast(how === "copied" ? "Downloads are unavailable here, so it was copied to your clipboard." : `Exported ${f.name}${note}`);
        return;
      }
      const day = new Date().toISOString().slice(0, 10);
      const msg = await deliver(files, state, `denotation-export-${day}.zip`);
      toast(msg + note);
    } }]
  });
}
