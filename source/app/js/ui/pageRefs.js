// Page ID dialog: the page's ID and reference (copy-only), and its alias (edited in place). Plain pages keep `page.alias`;
// repositories and databases already have an identifier `name`, which is shown and edited as the alias. Both are lowercase.
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { NAME_MAX, REPO_NAME_RULE, repoNameProblem } from "../repoNames.js";
import { DB_NAME_RULE, dbNameProblem } from "../dbNames.js";
import { lowerAscii } from "../columnNames.js";
import { pageAliasProblem } from "../workspace.js";
/** Names and aliases are lowercase: capital letters typed (or pasted) into a name field become lowercase at once, keeping the caret. */
const lowerAsTyped = (e) => {
  const el = e.target;
  if (e.isComposing || !/[A-Z]/.test(el.value)) return;
  const a = el.selectionStart;
  const b = el.selectionEnd;
  el.value = lowerAscii(el.value);
  try {
    el.setSelectionRange(a, b);
  } catch {}
};

/** Repositories and databases (not linked views) are named by their `name`, not by `alias`. */
export const hasNameIdent = (p) => p.type === "repo" || (p.type === "database" && !p.sourceId);
/** The alias a page shows: its name (repository, database) or its alias, else "". */
export const aliasOf = (p) => (hasNameIdent(p) ? p.name : p.alias) || "";
/** Typed reference to a page: `@@<alias or id>` (`@@alias` links the page, `@@alias.block` a block, `!@@alias` embeds it). */
export const pageRef = (p) => `@@${aliasOf(p) || p.id}`;

async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast(`Could not copy it. Select and copy it yourself: ${text}`, "error");
  }
}

/** A copy-only field: selectable, not editable, styled apart from editable inputs. */
const copyOnly = (value, label) => h("input", {
  type: "text", class: "copy-only", readonly: true, value, "aria-label": label, spellcheck: false,
  onFocus: (e) => e.target.select(), onClick: (e) => e.target.select()
});

/** Open the ID dialog for page `p` (not a database row). `env` = the app environment (pages, ws, persistence, refresh, rerender).
 * Repositories and databases edit their identifier `name` here, with the same rules as their Rename dialog. */
export function openPageId(env, p) {
  const named = hasNameIdent(p);
  const isRepo = p.type === "repo";
  const refBox = copyOnly(pageRef(p), "Reference");
  const note = h("span", { class: "field-note", role: "status", "aria-live": "polite" });
  const input = h("input", {
    type: "text", class: "page-alias-input", value: aliasOf(p), maxlength: named ? NAME_MAX : 32, placeholder: named ? "" : "None (for example: intro)",
    "aria-label": named ? "Alias (name)" : "Alias", style: "font-size:16px", autocomplete: "off", autocapitalize: "off", spellcheck: false
  });
  // repository and database names and plain page aliases are lowercase
  const value = () => lowerAscii(input.value.trim());
  const problem = () => {
    const v = value();
    if (isRepo) return repoNameProblem(v, env.pages(), p.id);
    if (named) return dbNameProblem(v, env.pages(), p.id);
    return v ? pageAliasProblem(v, env.pages(), p.id) : null;
  };
  const rule = isRepo ? `${REPO_NAME_RULE}. Unique among repositories.`
    : named ? `${DB_NAME_RULE}. Unique among databases.`
    : "Optional. Lowercase: a letter first, then letters, digits, - or _ (up to 32). Unique among pages.";
  const check = () => {
    const bad = problem();
    note.classList.toggle("bad", !!bad);
    note.replaceChildren(...(bad ? [ico("triangle-exclamation-point"), ` ${bad}.`] : [ico("circle-check"), ` ${rule}`]));
    refBox.value = `@@${value() || p.id}`;
    const btn = document.querySelector(".modal-actions button.page-id-save");
    if (btn) btn.disabled = !!bad;
  };
  input.addEventListener("input", (e) => {
    lowerAsTyped(e);
    check();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      document.querySelector(".modal-actions button.page-id-save")?.click();
    }
  });
  const save = async () => {
    const bad = problem();
    if (bad) throw new Error(`${bad}.`);
    const v = value();
    if (v === aliasOf(p)) return;
    await env.persistence.flush();
    if (isRepo) await env.ws.renameRepo(p.id, { label: p.title || "", name: v });
    else if (named) await env.ws.renameDatabase(p.id, { label: p.title || "", name: v });
    else await env.ws.setPageAlias(p.id, v);
    await env.refresh();
    env.rerender();
  };
  openModal({
    title: "Page ID",
    content: h(
      "div",
      { class: "page-id" },
      h("label", {}, "ID", copyOnly(p.id, "ID")),
      h("label", {}, named ? "Alias (name)" : "Alias", input, note),
      h("label", {}, "Reference", refBox),
      h("p", { class: "hint" }, "Type the reference to link to it, add .block to point at one of its blocks, or put ! in front to embed it. ",
        isRepo ? "" : named ? "Formulas that use the old name follow the change." : "Leave the alias empty to remove it.")
    ),
    actions: [
      { label: "Copy ID", class: "page-id-copy", run: () => (copyText(p.id, "ID copied."), false) },
      { label: "Cancel" },
      { label: "Save", class: "primary page-id-save", run: save }
    ]
  });
  check();
  input.focus();
  input.select();
}

/** Menu item for page `p`: shows its alias or a short ID; opens the ID dialog. Rows (database records) have none. */
export function pageIdItem(env, p) {
  const alias = aliasOf(p);
  return { label: "ID", icon: ico("at-sign"), hint: alias || String(p.id).slice(0, 8), onSelect: () => openPageId(env, p) };
}
