// Rename a repository: its Label (title, shown everywhere) and its Name (identifier, unique among repositories ignoring
// case; see repoNames.js). The name is checked as it is typed; Rename refuses an invalid or taken name.
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { NAME_MAX, REPO_LABEL_MAX, REPO_NAME_RULE, repoNameProblem } from "../repoNames.js";
import { lowerAscii } from "../columnNames.js";
/** Names are lowercase: capital letters typed (or pasted) into a name field become lowercase at once, keeping the caret. */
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

export function openRepoRename(env, repo) {
  const others = () => env.pages();
  const nameNote = h("span", { class: "field-note repo-name-note", role: "status", "aria-live": "polite" });
  const problem = () => repoNameProblem(lowerAscii(nameInput.value.trim()), others(), repo.id);
  const checkName = () => {
    const bad = problem();
    nameNote.classList.toggle("bad", !!bad);
    nameNote.replaceChildren(...(bad ? [ico("triangle-exclamation-point"), ` ${bad}.`] : [ico("circle-check"), ` ${REPO_NAME_RULE}. Unique among repositories.`]));
    const btn = document.querySelector(".modal-actions button.repo-rename-ok");
    if (btn) btn.disabled = !!bad;
  };
  const labelInput = h("input", { type: "text", class: "repo-label-input", value: repo.title || "", maxlength: REPO_LABEL_MAX, placeholder: "Untitled", "aria-label": "Label" });
  const nameInput = h("input", {
    type: "text", class: "repo-name-input", value: repo.name || "", maxlength: NAME_MAX, spellcheck: false, autocapitalize: "off", autocomplete: "off",
    "aria-label": "Name", onInput: (e) => {
      lowerAsTyped(e);
      checkName();
    }
  });
  const submit = () => document.querySelector(".modal-actions button.repo-rename-ok")?.click();
  for (const el of [labelInput, nameInput]) el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  });
  openModal({
    title: "Rename repository",
    content: h(
      "div",
      { class: "repo-rename" },
      h("label", {}, "Label", labelInput, h("span", { class: "field-note" }, "Shown in the sidebar, the repository picker, cards and the graph.")),
      h("label", {}, "Name", nameInput, nameNote)
    ),
    actions: [{ label: "Cancel" }, { label: "Rename", class: "primary repo-rename-ok", run: async () => {
      const bad = problem();
      if (bad) throw new Error(`${bad}.`);
      await env.persistence.flush();
      await env.ws.renameRepo(repo.id, { label: labelInput.value, name: lowerAscii(nameInput.value.trim()) });
      await env.refresh();
      env.rerender();
    } }]
  });
  checkName();
  labelInput.focus();
  labelInput.select();
}
