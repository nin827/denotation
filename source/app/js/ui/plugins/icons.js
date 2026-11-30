// Plug-in module (icons): the inline icon chip {{icon:<icon>|<color>}} (registerChipKind in ../inlineChips.js), the `icon`
// block (registerBlockType in ../blockTypes.js) and the /Inline icon and /Block icon slash entries (CATALOG in
// ../../blocks/catalog.js). Imported once by ui/blockEditor.js. Token grammar and helpers: blocks/iconTok.js.
// The icon comes from the shared picker (ui/emoji.js: Lucide icons, the repository's custom icons, colour).
import { registerChipKind } from "../inlineChips.js";
import { registerBlockType } from "../blockTypes.js";
import { setBlockMenu } from "../blockExtras.js";
import { h } from "../dom.js";
import { ico, colorIcon } from "../../icons/index.js";
import { pickEmoji } from "../emoji.js";
import { CATALOG } from "../../blocks/catalog.js";
import { newBlock, IMAGE_ALIGNS, ICON_BLOCK_SIZE } from "../../blocks/model.js";
import { buildToken } from "../../blocks/inline.js";
import { iconArgOf, iconValueOf, iconFallback, cleanIconColorArg, isEmojiArg } from "../../blocks/iconTok.js";
import { ICON_COLORS, cleanIconColor } from "../../iconColor.js";

const colorOf = (arg) => arg === undefined || arg === "" ? null : arg === "grey" ? "grey" : Number(arg);
const colorArg = (c) => cleanIconColorArg(c) ?? "";
const nameOf = (value) => String(value ?? "").replace(/^icon:/, "").replace(/^custom\//, "");

/** The icon as a node: Lucide / custom icons take the colour; an emoji is plain text in its own colours. */
function iconNodeFor(value, color) {
  const n = colorIcon(value, color, "icon:star");
  return n.nodeType === 3 ? h("span", { class: "icon-emoji" }, n.textContent) : n;
}

// ---------- inline chip ----------
function render(n, ctx) {
  const value = iconValueOf(n.args[0]);
  const color = colorOf(n.args[1]);
  const label = `Icon: ${nameOf(value)}`;
  const node = iconNodeFor(value, color);
  if (ctx?.locked) return h("span", { class: "ichip-icon", role: "img", "aria-label": label, title: label }, node);
  return h("button", {
    type: "button", class: "ichip-icon ichip-btn", "data-tok": "icon", "data-icon": n.args[0], "data-color": n.args[1] ?? "",
    "aria-label": `${label} (click to change)`, title: `${label}: click to change or remove`, "aria-haspopup": "dialog"
  }, node);
}

/** Open the picker; done(value, colour) gets the choice (value null = remove). */
function choose(anchor, { value = null, color = null, removable = true } = {}, done) {
  pickEmoji(anchor, (v, c) => done(v, c ?? null), { custom: true, removable, color, icon: value });
}
const tokenFor = (v, c) => {
  const arg = iconArgOf(v);
  return arg ? buildToken("icon", colorArg(c) ? [arg, colorArg(c)] : [arg]) : null;
};

registerChipKind("icon", {
  render,
  /** Search, copy and Markdown export: the emoji, else the icon name in brackets. */
  text: (n) => iconFallback(n.args[0]),
  /** Clicking a rendered icon in edit mode: change it (or remove it); apply(token) rewrites the token in the text. */
  action(el, ctx, apply) {
    choose(el, { value: iconValueOf(el.dataset.icon), color: colorOf(el.dataset.color) }, (v, c) => {
      if (!v) return apply("");
      const t = tokenFor(v, c);
      if (t) apply(t);
    });
  },
  /** Slash menu: the shared picker, then the token goes in at the caret. */
  pick(ctx, { onPick, onCancel } = {}) {
    let picked = false;
    const seen = new Set(document.querySelectorAll(".modal-overlay"));
    choose(null, { removable: false }, (v, c) => {
      const t = tokenFor(v, c);
      if (!t) return;
      picked = true;
      onPick?.(t);
    });
    // the picker has no close callback: when its dialog goes away without a choice, tell the editor (it puts the caret back)
    const dialog = [...document.querySelectorAll(".modal-overlay")].find((o) => !seen.has(o));
    if (!dialog) return null;
    const mo = new MutationObserver(() => {
      if (dialog.isConnected) return;
      mo.disconnect();
      if (!picked) onCancel?.();
    });
    mo.observe(document.body, { childList: true });
    return null;
  }
});

// ---------- icon block ----------
const ALIGN_LABEL = { left: "Left", center: "Centre", right: "Right" };
const ALIGN_ICON = { left: "text-align-start", center: "text-align-center", right: "text-align-end" };
const SIZES = [[16], [24], [32, "Small"], [48], [64, "Medium"], [96, "Large"], [128], [160, "Extra large"], [192], [256]];
const sizeLabel = ([px, name]) => name ? `${name} (${px} px)` : `${px} px`;
const choice = (label, icon, hint, items) => ({ label: `${label}:`, icon: ico(icon), hint, items });

export function iconBody(b, inst, a) {
  const locked = !!inst.ctx.locked;
  const wrap = h("div", { class: "icon-block", "data-align": IMAGE_ALIGNS.includes(b.align) ? b.align : "left" });
  const size = Number.isFinite(b.size) ? Math.min(ICON_BLOCK_SIZE.max, Math.max(ICON_BLOCK_SIZE.min, b.size)) : ICON_BLOCK_SIZE.def;
  const valid = !!b.icon && (/^icon:/.test(b.icon) || isEmojiArg(b.icon));
  const face = iconNodeFor(valid ? b.icon : "icon:star", cleanIconColor(b.iconColor));
  const label = `Icon: ${nameOf(valid ? b.icon : "star")}`;
  const box = locked
    ? h("span", { class: "icon-block-box", role: "img", "aria-label": label }, face)
    : h("button", { type: "button", class: "icon-block-box", "aria-label": `${label} (click to change)`, title: "Click to change the icon", "aria-haspopup": "dialog", onClick: () => change(box) }, face);
  box.style.fontSize = `${size}px`;
  wrap.append(box);
  const apply = (fn) => {
    fn();
    a.save();
    a.redraw();
  };
  function change(anchor) {
    if (locked) return;
    choose(anchor, { value: b.icon, color: cleanIconColor(b.iconColor), removable: false }, (v, c) => {
      if (!v) return;
      apply(() => {
        b.icon = v;
        if (c === null) delete b.iconColor;
        else b.iconColor = c;
      });
    });
  }
  setBlockMenu(b, () => {
    if (locked) return [];
    const cur = IMAGE_ALIGNS.includes(b.align) ? b.align : "left";
    const col = cleanIconColor(b.iconColor);
    return [
      { header: true, label: "Icon" },
      { label: "Change icon…", icon: ico("replace"), onSelect: () => change(box) },
      choice("Colour", "palette", col === null ? "Default" : ICON_COLORS.find(([k]) => k === col)?.[1] ?? null, [
        { label: "Default colour", hint: col === null ? "✓ current" : null, onSelect: () => apply(() => delete b.iconColor) },
        ...ICON_COLORS.map(([k, name]) => ({ label: name, hint: col === k ? "✓ current" : null, onSelect: () => apply(() => { b.iconColor = k; }) }))
      ]),
      choice("Size", "ruler", `${size} px`, SIZES.map((s) => ({ label: sizeLabel(s), hint: s[0] === size ? "✓ current" : null, onSelect: () => apply(() => { b.size = s[0]; }) }))),
      choice("Align", ALIGN_ICON[cur], ALIGN_LABEL[cur], IMAGE_ALIGNS.map((k) => ({
        label: ALIGN_LABEL[k],
        icon: ico(cur === k ? "check" : ALIGN_ICON[k]),
        onSelect: () => apply(() => {
          if (k === "left") delete b.align;
          else b.align = k;
        })
      })))
    ];
  });
  return wrap;
}
registerBlockType("icon", iconBody);

// ---------- slash entries ----------
// "Inline icon" is listed first so /icon puts it on top; the block is "Block icon".
if (!CATALOG.some((e) => e.id === "iicon")) {
  CATALOG.push({ id: "iicon", label: "Inline icon", group: "Inline", keywords: "icon symbol picture emoji colour color custom inline chip glyph", make: () => null, inline: "icon", icon: "shapes" });
}
if (!CATALOG.some((e) => e.id === "icon")) {
  CATALOG.push({ id: "icon", label: "Block icon", group: "Media", keywords: "icon symbol picture emoji big large size align colour color custom block glyph", make: () => newBlock("icon"), icon: "shapes" });
}
