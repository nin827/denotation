// A JSON text editor with syntax highlighting, built on a plain <textarea> (so .value, input events and the keyboard all
// work as usual): the coloured copy of the text sits behind a textarea whose own text is transparent. No libraries.
import { h } from "./dom.js";
import { tokenizeJson, tokenizeType, formatJson, HIGHLIGHT_MAX } from "../jsonSyntax.js";

/**
 * Wrap `area` (a <textarea> that already exists) into a highlighted editor and return the wrapper element to put in the page.
 * Tab inserts two spaces (Shift+Tab removes them; Escape then Tab leaves the field); `area.value` stays the source of truth.
 * The returned element has `.format()`: pretty-print the text (returns false when it is not valid JSON).
 * `{ language: "type" }` colours type text (Dictionary{…}, @Name) instead of JSON.
 */
export function codeArea(area, { language = "json" } = {}) {
  const tokenize = language === "type" ? tokenizeType : tokenizeJson;
  const code = h("code", {});
  const pre = h("pre", { class: "jc-hl", "aria-hidden": "true" }, code);
  area.classList.add("jc-input");
  area.setAttribute("spellcheck", "false");
  area.setAttribute("autocapitalize", "off");
  area.setAttribute("autocomplete", "off");
  const wrap = h("div", { class: "jc" }, pre, area);
  const paint = () => {
    const text = area.value;
    if (text.length > HIGHLIGHT_MAX) {
      code.replaceChildren(text + "\n");
      return;
    }
    code.replaceChildren(...tokenize(text).map((t) => (t.t === "ws" ? t.v : h("span", { class: `jc-${t.t}${t.t === "ref" ? " jc-num" : ""}` }, t.v))), "\n");
  };
  const sync = () => {
    pre.scrollTop = area.scrollTop;
    pre.scrollLeft = area.scrollLeft;
  };
  let escapeArmed = false;
  area.addEventListener("input", paint);
  area.addEventListener("scroll", sync);
  area.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      escapeArmed = true;
      return;
    }
    if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) {
      escapeArmed = false;
      return;
    }
    if (escapeArmed) {
      escapeArmed = false;
      return; // Escape, then Tab: move focus on as usual
    }
    e.preventDefault();
    const { selectionStart: a, selectionEnd: b, value } = area;
    if (e.shiftKey) {
      const lineStart = value.lastIndexOf("\n", a - 1) + 1;
      const m = /^ {1,2}/.exec(value.slice(lineStart));
      if (!m) return;
      area.setRangeText("", lineStart, lineStart + m[0].length, "preserve");
      area.setSelectionRange(Math.max(lineStart, a - m[0].length), Math.max(lineStart, b - m[0].length));
    } else {
      area.setRangeText("  ", a, b, "end");
    }
    paint();
  });
  // programmatic changes to .value (a Format button, a reset) repaint too
  const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  Object.defineProperty(area, "value", {
    get() {
      return desc.get.call(this);
    },
    set(v) {
      desc.set.call(this, v);
      paint();
    }
  });
  wrap.format = () => {
    const f = formatJson(area.value);
    if (f === null) return false;
    area.value = f;
    area.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  };
  paint();
  return wrap;
}
