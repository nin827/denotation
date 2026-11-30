// Print mode: a print-friendly reading view (CSS keyed on <html data-print>, see css/print.css).
// A floating "Exit print mode" button and Esc turn it off again.
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { printCss, cleanPrintSetup } from "../exportOpts.js";

// The repository's print setup (page size, margins, paper colour) for printing in print mode. The CSS goes in through a
// constructable stylesheet (the CSP blocks inline <style> elements). Pass null to remove it.
let sheet = null;
let sheetKey = "";
export function setPrintSetup(setup) {
  const key = setup ? JSON.stringify(cleanPrintSetup(setup)) : "";
  if (key === sheetKey) return sheet;
  sheetKey = key;
  if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  sheet = null;
  if (key) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(printCss(JSON.parse(key)));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  return sheet;
}

let btn = null;
let onExitCb = null;
const onKey = (e) => {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if (document.querySelector(".menu, .modal")) return; // Esc closes those first
  onExitCb?.();
};
export function setPrintMode(on, onExit) {
  const root = document.documentElement;
  onExitCb = onExit ?? null;
  if (on) {
    root.dataset.print = "1";
    if (!btn) {
      btn = h("button", { type: "button", class: "print-exit", title: "Exit print mode (Esc)", onClick: () => onExitCb?.() }, ico("printer"), h("span", {}, "Exit print mode"));
      document.body.append(btn);
      document.addEventListener("keydown", onKey);
    }
  } else {
    delete root.dataset.print;
    setPrintSetup(null);
    btn?.remove();
    btn = null;
    document.removeEventListener("keydown", onKey);
  }
}
