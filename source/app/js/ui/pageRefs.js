// Page ID dialog: the page's ID, Copy ID / Copy reference, and its alias. Plain pages keep `page.alias`; repositories and
// databases already have an identifier `name`, which is shown as the alias and edited with their own Rename dialog.
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";
import { openRepoRename } from "./repoRename.js";
import { openDbRename } from "./dbRename.js";
import { pageAliasProblem } from "../workspace.js";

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
    toast(`Could not copy automatically. It is: ${text}`, "error");
  }
}

function aliasDialog(env, p) {
  const note = h("span", { class: "field-note", role: "status", "aria-live": "polite" });
  const input = h("input", { type: "text", value: p.alias ?? "", maxlength: 32, placeholder: "For example: intro", "aria-label": "Page alias", style: "font-size:16px", autocomplete: "off", autocapitalize: "off", spellcheck: false });
  const problem = () => {
    const v = input.value.trim();
    return v ? pageAliasProblem(v, env.pages(), p.id) : null;
  };
  const check = () => {
    const bad = problem();
    note.classList.toggle("bad", !!bad);
    note.replaceChildren(...(bad ? [ico("triangle-exclamation-point"), ` ${bad}.`] : [ico("circle-check"), " A letter first, then letters, digits, - or _ (up to 32). Unique among pages."]));
    const btn = document.querySelector(".modal-actions button.page-alias-ok");
    if (btn) btn.disabled = !!bad;
  };
  input.addEventListener("input", check);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      document.querySelector(".modal-actions button.page-alias-ok")?.click();
    }
  });
  const save = async (value) => {
    await env.persistence.flush();
    await env.ws.setPageAlias(p.id, value);
    await env.refresh();
    env.rerender();
  };
  openModal({
    title: "Page alias",
    content: h(
      "div",
      {},
      h("p", { class: "hint" }, "A short name for this page. Type @@alias to link to it, @@alias.block to point at one of its blocks, or !@@alias to embed it. It also shows in the sidebar under Show: File ID."),
      h("label", {}, "Alias", input, note)
    ),
    actions: [
      { label: "Cancel" },
      ...(p.alias ? [{ label: "Remove alias", run: () => save("") }] : []),
      { label: "Save", class: "primary page-alias-ok", run: async () => {
        const bad = problem();
        if (bad) throw new Error(`${bad}.`);
        await save(input.value);
      } }
    ]
  });
  check();
  input.focus();
  input.select();
}

/** Open the ID dialog for page `p` (not a database row). `env` = the app environment (pages, ws, persistence, refresh, rerender). */
export function openPageId(env, p) {
  const named = hasNameIdent(p);
  const alias = aliasOf(p);
  const box = (label, value) => h("label", {}, label, h("input", { type: "text", readonly: true, value, style: "font-size:16px;font-family:var(--font-mono, monospace)", onFocus: (e) => e.target.select() }));
  const changeAlias = () => setTimeout(() => (p.type === "repo" ? openRepoRename(env, p) : named ? openDbRename(env, p) : aliasDialog(env, p)), 0);
  openModal({
    title: "Page ID",
    content: h(
      "div",
      {},
      box("ID", p.id),
      alias ? box(named ? "Alias (name)" : "Alias", alias) : h("p", { class: "hint" }, "No alias yet. An alias is a short name you can use instead of the ID."),
      box("Reference", pageRef(p))
    ),
    actions: [
      { label: "Close" },
      { label: alias ? "Change alias…" : "Set alias…", run: changeAlias },
      ...(alias && !named ? [{ label: "Remove alias", run: async () => {
        await env.persistence.flush();
        await env.ws.setPageAlias(p.id, "");
        await env.refresh();
        env.rerender();
      } }] : []),
      { label: "Copy reference", run: () => copyText(pageRef(p), "Reference copied.") },
      { label: "Copy ID", class: "primary", run: () => copyText(p.id, "ID copied.") }
    ]
  });
}

/** Menu item for page `p`: shows its alias or a short ID; opens the ID dialog. Rows (database records) have none. */
export function pageIdItem(env, p) {
  const alias = aliasOf(p);
  return { label: "ID", icon: ico("at-sign"), hint: alias || String(p.id).slice(0, 8), onSelect: () => openPageId(env, p) };
}
