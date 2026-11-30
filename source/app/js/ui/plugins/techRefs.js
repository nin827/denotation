// Plug-in module (technical references): `@#term.[<domain>:]<Term name>.description` / `.name`, stored as {{tref:<termId>|field}}
// (`@#column.…` -> {{cref:<dbId>|<colId>|field}}, `@#page.<Page>.<property>` -> {{pref:<pageId>|<propId>}}; all show the current value)
// (see js/links.js). Renders the term's current value as plain text (a description never expands other descriptions) and
// registers the term-by-name lookup that parseWikiSyntax uses while typing. Imported once by app.js.
import { h } from "../dom.js";
import { ico } from "../../icons/index.js";
import { registerChipKind } from "../inlineChips.js";
import { tokenFallback } from "../../blocks/inline.js";
import { setTermLookup, trefValue, crefValue, prefValue } from "../../links.js";
import { findRepo } from "../../constants.js";
import { termsOf, termById, termDisplayOf, termLabel, findTermByRef } from "../../terms.js";
import { repoOf, repaintOnTerms } from "../termsUi.js";

// the term as a chip would show it: `text` is its label in the repository's display mode
const getter = (repo) => (id) => {
  const t = termById(repo, id);
  return t ? { ...t, text: termLabel(t, termDisplayOf(repo)) } : null;
};

function render(n, ctx) {
  const el = h("span", { class: "ichip-wrap" });
  const field = n.args[1];
  repaintOnTerms(el, () => {
    const repo = repoOf(ctx);
    const v = repo ? trefValue(getter(repo), n.args[0], field) : null;
    if (v === null) return el.replaceChildren(h("span", { class: "ichip ichip-miss", title: "Term not found (deleted, or this page is in a repository without it)" }, ico("info"), h("span", {}, "Not found")));
    el.replaceChildren(h("span", { class: `tref tref-${field}`, "data-tref": n.args[0], title: field === "name" ? "Term name" : "Term description" }, v));
  });
  return el;
}
function text(n, ctx) {
  const repo = repoOf(ctx);
  return (repo && trefValue(getter(repo), n.args[0], n.args[1])) ?? tokenFallback(n);
}
registerChipKind("tref", { render, text });

// ---------- columns and page properties ----------
// one id -> page map per render pass (every chip painted in the same task shares it); a repaint later builds a fresh one
let passCache = null;
const pageGetOf = (ctx) => {
  if (!passCache || passCache.ctx !== ctx) {
    const map = new Map();
    for (const p of ctx.livePages?.() ?? []) map.set(p.id, p);
    passCache = { ctx, map };
    setTimeout(() => {
      passCache = null;
    }, 0);
  }
  const { map } = passCache;
  return (id) => map.get(id);
};
const titleGetOf = (ctx) => {
  const get = pageGetOf(ctx);
  return (id) => get(id)?.title || "Untitled";
};
const missChip = (title) => h("span", { class: "ichip ichip-miss", title }, ico("info"), h("span", {}, "Not found"));
const valueSpan = (cls, title, v) => (v === "" ? h("span", { class: `tref ${cls} tref-empty`, title }, "(empty)") : h("span", { class: `tref ${cls}`, title }, v));
function renderCref(n, ctx) {
  const el = h("span", { class: "ichip-wrap" });
  repaintOnTerms(el, () => {
    const v = crefValue(pageGetOf(ctx), n.args[0], n.args[1], n.args[2]);
    el.replaceChildren(v === null ? missChip("Column not found (deleted, or its database is gone)") : valueSpan(`tref-col-${n.args[2]}`, n.args[2] === "description" ? "Column description" : n.args[2] === "label" ? "Column label" : "Column name", v));
  });
  return el;
}
function renderPref(n, ctx) {
  const el = h("span", { class: "ichip-wrap" });
  repaintOnTerms(el, () => {
    const v = prefValue(pageGetOf(ctx), n.args[0], n.args[1], titleGetOf(ctx));
    el.replaceChildren(v === null ? missChip("Page property not found (deleted, or its page is gone)") : valueSpan("tref-prop", "Page property", v));
  });
  return el;
}
registerChipKind("cref", { render: renderCref, text: (n, ctx) => crefValue(pageGetOf(ctx), n.args[0], n.args[1], n.args[2]) ?? tokenFallback(n) });
registerChipKind("pref", { render: renderPref, text: (n, ctx) => prefValue(pageGetOf(ctx), n.args[0], n.args[1], titleGetOf(ctx)) ?? tokenFallback(n) });

// `@#term.<name>.…` typed in the editor: the term is looked up (case-insensitive) in the repository that owns the page.
setTermLookup((name, opts) => {
  const list = Array.isArray(opts?.pages) ? opts.pages : [];
  return findTermByRef(termsOf(findRepo(list, opts?.self?.id)), name);
});
