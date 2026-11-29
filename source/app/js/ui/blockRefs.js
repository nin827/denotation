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
/** Menu items for block `b`: Copy reference, Set alias. `inst` = block editor instance, `a` = its actions. */
export function blockRefItems(b, inst, a) {
  const pageId = inst.ctx.pageId;
  return [
    { label: "Copy reference", icon: ico("at-sign"), hint: b.alias ? `@${b.alias}` : null, onSelect: () => copyText(blockRef(pageId, b), "Reference copied.") },
    { label: b.alias ? "Change alias\u2026" : "Set alias\u2026", icon: ico("tag"), disabled: !!inst.ctx.locked, onSelect: () => aliasDialog(b, inst, a) }
  ];
}
