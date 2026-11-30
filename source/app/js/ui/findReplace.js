// "Find and replace…" for a folder or a group (logic: ../findReplace.js; data: ws.findReplace).
import { h, debounce } from "./dom.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { undoToast } from "./massProps.js";

const MISSING = "This version cannot find and replace yet (the workspace method is missing).";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : /(s|x|z|ch|sh)$/.test(word) ? "es" : "s"}`;

/** Opens the dialog for the pages `pages` (their ids go to the workspace); `title` = the dialog title. */
export function openFindReplace(env, { pages, title = "Find and replace" }) {
  const { ws } = env;
  const targets = pages.filter((p) => p.type === "doc" || p.type === "database");
  const st = { query: "", replacement: "", matchCase: false, wholeWord: false, titles: true, text: true, props: true };
  const titleOf = (id) => env.pages().find((p) => p.id === id)?.title || "Untitled";
  const opts = () => ({ matchCase: st.matchCase, wholeWord: st.wholeWord, titles: st.titles, text: st.text, props: st.props });
  const summary = h("p", { class: "mp-summary", role: "status", "aria-live": "polite" }, "Type the text to find.");
  const list = h("div", { class: "fr-list" });
  let token = 0;
  const preview = debounce(async () => {
    const mine = ++token;
    list.replaceChildren();
    if (!st.query) {
      summary.textContent = "Type the text to find.";
      return;
    }
    if (!st.titles && !st.text && !st.props) {
      summary.textContent = "Choose where to search.";
      return;
    }
    if (typeof ws.findReplace !== "function") {
      summary.textContent = MISSING;
      return;
    }
    const r = await ws.findReplace(targets.map((p) => p.id), st.query, st.replacement, opts(), { dryRun: true });
    if (mine !== token) return;
    const found = r.found ?? [];
    const live = found.filter((f) => !f.locked);
    const locked = found.filter((f) => f.locked);
    const total = live.reduce((n, f) => n + f.count, 0);
    summary.textContent = found.length
      ? `${plural(total, "match")} on ${plural(live.length, "page")}.${locked.length ? ` ${plural(locked.length, "locked page")} will be skipped.` : ""}`
      : "No matches.";
    list.replaceChildren(...found.slice(0, 40).map((f) => h("div", { class: "fr-page" },
      h("div", { class: "fr-head" }, h("strong", {}, titleOf(f.pageId)), h("span", { class: "hint" }, ` ${plural(f.count, "match")}${f.locked ? " · locked, skipped" : ""}`)),
      ...f.snippets.map((s) => h("div", { class: "fr-snip" },
        h("span", { class: "hint" }, `${s.field}: `), s.before, h("mark", {}, s.match),
        h("span", { class: "fr-arrow", "aria-hidden": "true" }, " → "), h("ins", {}, st.replacement), s.after)))),
    ...(found.length > 40 ? [h("p", { class: "hint" }, `…and ${found.length - 40} more pages.`)] : []));
  }, 150);
  const field = (label, key, extra = {}) => h("label", {}, label, h("input", { type: "text", maxlength: 500, value: st[key], spellcheck: false, ...extra, onInput: (e) => {
    st[key] = e.target.value;
    preview();
  } }));
  const check = (label, key) => h("label", { class: "mp-radio" }, h("input", { type: "checkbox", checked: st[key], onChange: (e) => {
    st[key] = e.target.checked;
    preview();
  } }), h("span", {}, label));
  const finder = field("Find", "query", { "aria-label": "Find" });
  openModal({
    title,
    content: h("div", { class: "mass-props find-replace" },
      h("p", { class: "hint" }, `${plural(targets.length, "page")}. Links, icons, terms, code and formulas inside text are never changed. Locked pages are skipped.`),
      finder,
      field("Replace with", "replacement", { "aria-label": "Replace with" }),
      h("div", { class: "mp-choice" }, check("Match case", "matchCase"), check("Whole word", "wholeWord")),
      h("fieldset", { class: "mp-choice fr-scope" }, h("legend", { class: "hint" }, "Search in"), check("Titles", "titles"), check("Page text", "text"), check("Property values", "props")),
      summary, list),
    actions: [{ label: "Cancel" }, { label: "Replace All", class: "primary fr-apply", run: async () => {
      if (!st.query) throw new Error("Type the text to find.");
      if (typeof ws.findReplace !== "function") throw new Error(MISSING);
      if (!st.titles && !st.text && !st.props) throw new Error("Choose where to search.");
      await env.persistence?.flush?.();
      const r = await ws.findReplace(targets.map((p) => p.id), st.query, st.replacement, opts());
      await env.refresh();
      env.rerender?.();
      if (!r.changed) return void toast(`Nothing replaced.${r.locked?.length ? ` ${plural(r.locked.length, "locked page")} skipped.` : ""}`);
      await undoToast(env, `Replaced ${plural(r.matches, "match")} on ${plural(r.changed, "page")}.${r.locked?.length ? ` ${plural(r.locked.length, "locked page")} skipped.` : ""}`, r.before);
    } }]
  });
  finder.querySelector("input")?.focus();
}
