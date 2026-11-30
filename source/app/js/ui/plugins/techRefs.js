// Plug-in module (technical references): `@#term.<Term name>.description` / `.name`, stored as {{tref:<termId>|field}}
// (see js/links.js). Renders the term's current value as plain text (a description never expands other descriptions) and
// registers the term-by-name lookup that parseWikiSyntax uses while typing. Imported once by app.js.
import { h } from "../dom.js";
import { ico } from "../../icons/index.js";
import { registerChipKind } from "../inlineChips.js";
import { tokenFallback } from "../../blocks/inline.js";
import { setTermLookup, trefValue, normTitle } from "../../links.js";
import { findRepo } from "../../constants.js";
import { termsOf, termById, termDisplayOf, termLabel, findTermByName } from "../../terms.js";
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

// `@#term.<name>.…` typed in the editor: the term is looked up (case-insensitive) in the repository that owns the page.
setTermLookup((name, opts) => {
  const list = Array.isArray(opts?.pages) ? opts.pages : [];
  return findTermByName(termsOf(findRepo(list, opts?.self?.id)), normTitle(name));
});
