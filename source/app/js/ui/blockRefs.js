// Block references: a block has an id and an optional alias; any text can point at it with @<pageId>.<id or alias>
// (parsed in blocks/inline.js into a link to #page-<pageId>~<ref>). This file: jump to a referenced block, and the menu
// items that set an alias and copy a reference.
import { ALIAS_RE, walk } from "../blocks/model.js";
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { toast } from "./dialogs.js";

const esc = (s) => String(s).replace(/["\\]/g, "\\$&");
/** Scroll to the block with id or alias `ref` inside `root` and highlight it. Returns false when there is no such block. */
export function focusBlock(root, ref) {
  const r = String(ref ?? "");
  if (!r) return false;
  const wrap = root.querySelector(`.blk-wrap[data-id="${esc(r)}"]`) ?? root.querySelector(`.blk-wrap[data-alias="${esc(r)}"]`);
  const el = wrap?.querySelector(":scope > .blk-row") ?? wrap;
  if (!el) return false;
  const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  el.classList.add("blk-hit");
  setTimeout(() => el.classList.remove("blk-hit"), 2600);
  return true;
}
/** The reference text for a block of page `pageId`: @<pageId>.<alias or id>. */
export const blockRef = (pageId, b) => `@${pageId}.${b.alias || b.id}`;

async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast(`Could not copy automatically. The reference is: ${text}`, "error");
  }
}
function aliasDialog(b, inst, a) {
  const taken = new Set();
  walk(inst.container.blocks, (x) => {
    if (x !== b && x.alias) taken.add(x.alias);
  });
  const input = h("input", { type: "text", value: b.alias ?? "", maxlength: 32, placeholder: "For example: intro", "aria-label": "Block alias", style: "font-size:16px", autocomplete: "off", spellcheck: "false" });
  const save = (value) => {
    const v = value.trim();
    if (v && !ALIAS_RE.test(v)) throw new Error("Use a letter first, then letters, digits, - or _ (up to 32).");
    if (v && taken.has(v)) throw new Error(`Another block on this page already uses "${v}".`);
    if (v) b.alias = v;
    else delete b.alias;
    a.save();
    a.redraw();
  };
  openModal({
    title: "Block alias",
    content: h(
      "div",
      {},
      h("p", { class: "hint" }, "A short name for this block. Other blocks can point at it with @pageId.alias, and the reference keeps working if the block moves."),
      h("label", {}, "Alias", input)
    ),
    actions: [{ label: "Cancel" }, ...(b.alias ? [{ label: "Remove alias", run: () => save("") }] : []), { label: "Save", class: "primary", run: () => save(input.value) }]
  });
  input.focus();
}
function idDialog(b, inst, a) {
  const pageId = inst.ctx.pageId;
  const box = (label, value) => h("label", {}, label, h("input", { type: "text", readonly: true, value, style: "font-size:16px", onFocus: (e) => e.target.select() }));
  openModal({
    title: "Block ID",
    content: h(
      "div",
      {},
      box("ID", b.id),
      b.alias ? box("Alias", b.alias) : h("p", { class: "hint" }, "No alias yet. An alias is a short name you can use instead of the ID."),
      box("Reference", blockRef(pageId, b))
    ),
    actions: [
      { label: "Close" },
      { label: b.alias ? "Change alias\u2026" : "Set alias\u2026", run: () => {
        setTimeout(() => aliasDialog(b, inst, a), 0);
      } },
      { label: "Copy ID", class: "primary", run: () => copyText(b.id, "ID copied.") }
    ]
  });
}
/** Menu item for block `b`: shows its alias or ID; opens a dialog to view / copy the ID or set the alias. */
export function blockRefItems(b, inst, a) {
  return [{ label: `ID: ${b.alias || String(b.id).slice(0, 8)}`, icon: ico("at-sign"), hint: b.alias ? "alias" : "view, alias", onSelect: () => idDialog(b, inst, a) }];
}
