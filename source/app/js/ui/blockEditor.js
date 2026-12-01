import { detectShortcut, detectFenceEnter, toggleMarker, scanTokens, replaceNthToken, buildToken } from "../blocks/inline.js";
import { findRepo, constantsOf, formatConstant } from "../constants.js";
import {
  isTexty,
  normColor,
  normBg,
  normalizeBlocks,
  isFoldable,
  numbering,
  newBlock,
  find,
  convert,
  hasChildren,
  canConvert,
  insertAfter,
  outdent,
  indent,
  remove,
  walk,
  cloneBlock,
  moveUp,
  moveDown,
  columnsSetCount,
  unwrapColumns,
  besideRoom,
  placeBeside,
  move
} from "../blocks/model.js";
import { markdownToBlocks, blocksToMarkdown } from "../blocks/markdown.js";
import { h } from "./dom.js";
import { ico, iconNode, pageIcon, colorIcon } from "../icons/index.js";
import { openMenu } from "./popover.js";
import { toast, errorToast } from "./dialogs.js";
import { parseArgs, filterCatalog, labelFor, CATALOG, presetEntries } from "../blocks/catalog.js";
import { listChipPresets } from "../preview.js";
import { renderInline } from "./inlineView.js";
import { specialBody, shrink } from "./blockTypes.js";
import { openBlockMenu } from "./blockMenu.js";
import { setBlockMenu } from "./blockExtras.js";
import { pickEmoji } from "./emoji.js";
import "./plugins/icons.js";
import { openInlinePicker, inlineResolver, blockTexts, chipAction } from "./inlineChips.js";
import { calloutLook, calloutIconColor, applyPreset, setLook, resetToPreset, hasOverride, DEFAULT_ICON } from "../blocks/callout.js";
import { CALLOUT_PRESETS } from "../blocks/callout-presets.js";
import { wikiTrigger, brefTrigger, parseWikiSyntax, makeTitleResolver } from "../links.js";
import { pageMenuItems, embedTargetMenu } from "./linkPicker.js";
import { termMentionItems } from "./termsUi.js";

let drag = null;
const clip = { mode: null, block: null, list: null };
const fit = (el) => {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
};
// Many blocks drawn at once are fitted in one pass (all writes, one layout read, all writes) instead of one forced layout each.
const fitQueue = new Set();
let fitFrame = 0;
const fitLater = (el) => {
  fitQueue.add(el);
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    const els = [...fitQueue];
    fitQueue.clear();
    for (const e of els) e.style.height = "auto";
    const heights = els.map((e) => e.scrollHeight);
    els.forEach((e, i) => {
      e.style.height = `${heights[i]}px`;
    });
  });
};
let touchOnly = null;
const handleTitle = () => (touchOnly ??= matchMedia("(hover: none)").matches) ? "Tap for options (move, copy, delete...)" : "Drag to move, click for options";
const listLike = (b) => ["bullet", "numbered", "todo"].includes(b.type);
const focusable = (b) => isTexty(b) || b.type === "code";
const colorOf = (b) => {
  const look = b.type === "callout" ? calloutLook(b) : null;
  const c = look ? look.color : normColor(b.color);
  const bg = look ? look.bg : normBg(b.bg);
  return { cls: `${c !== null ? " has-color" : ""}${bg !== null ? " has-bg" : ""}${bg === "grey" ? " bg-grey" : ""}`, c, bg };
};
const applyHues = (el, { c, bg }) => {
  if (c !== null) el.style.setProperty("--blk-h", c);
  if (typeof bg === "number") el.style.setProperty("--blk-bg-h", bg);
};
const PLACEHOLDER = { h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", h4: "Heading 4", quote: "Quote", callout: "Type something\u2026", code: "Code", bullet: "List", numbered: "List", todo: "To-do", toggle: "Toggle" };
// the check shows instead of the \u2261 while the block is part of a multi-selection (see .msel in style.css)
const handleIcon = () => h("span", { class: "handle-icon" }, h("span", { class: "hi-menu" }, ico("menu")), h("span", { class: "hi-check" }, ico("square-check")));
let undoSlot = null; // the last delete / cut: { owner: editor instance, u }
export function createBlockEditor(container, ctx) {
  container.blocks = normalizeBlocks(container.blocks);
  const root = h("div", { class: "blocks" });
  const inst = { container, ctx, root, redraw, focusBlock, save, api: null };
  let slash = null;
  // The "selected line": the block with the caret, or the one last tapped or clicked. Only it shows its \u2261 handle (besides a
  // hovered one with a mouse), so a page is not covered in handles on a phone.
  let selId = null;
  function setSel(id) {
    if (selId === id) return;
    if (selId) root.querySelector(`.blk-wrap[data-id="${selId}"] > .blk-row`)?.classList.remove("sel");
    selId = id;
    if (id) root.querySelector(`.blk-wrap[data-id="${id}"] > .blk-row`)?.classList.add("sel");
  }
  // Multi-selection: ids of the picked blocks, the range anchor, "selection mode" (taps toggle; started from the block menu) and
  // the "N selected" bar. Top-level and nested blocks of this editor only; a block inside a selected block is acted on with it.
  const multi = new Set();
  let anchorId = null;
  let lastLine = null;
  let selMode = false;
  let bar = null;
  let barWatch = 0;
  const selectedList = () => {
    const out = [];
    const pick = (list) => {
      for (const b of list) {
        if (multi.has(b.id)) out.push(b);
        else if (b.children?.length) pick(b.children);
      }
    };
    pick(container.blocks);
    return out;
  };
  const dropBar = () => {
    bar?.remove();
    bar = null;
    clearInterval(barWatch);
  };
  function paintSel() {
    if (!root.isConnected && bar) return dropBar();
    for (const id of [...multi]) if (!find(container.blocks, id)) multi.delete(id);
    if (!multi.size) {
      selMode = false;
      anchorId = null;
    }
    root.querySelectorAll(".blk-row.msel").forEach((r) => r.classList.remove("msel"));
    for (const id of multi) root.querySelector(`.blk-wrap[data-id="${id}"] > .blk-row`)?.classList.add("msel");
    if (!multi.size) return dropBar();
    const n = selectedList().length;
    if (!bar) {
      const btn = (label, icon, run, cls = "") => h("button", { type: "button", class: `sb-btn${cls}`, onClick: run }, ico(icon), h("span", {}, label));
      bar = h("div", { class: "blk-selbar", role: "toolbar", "aria-label": "Selected blocks" },
        h("span", { class: "sb-n", "aria-live": "polite" }),
        btn("Delete", "trash", () => actions.removeMany(selectedList()), " danger"),
        btn("Duplicate", "copy", () => actions.duplicateMany(selectedList())),
        btn("Copy", "clipboard", () => actions.copyMany(selectedList())),
        btn("Cut", "scissors", () => actions.copyMany(selectedList(), true)),
        btn("Clear", "x", () => clearSel()));
      document.body.append(bar);
      barWatch = setInterval(() => {
        if (!root.isConnected) {
          multi.clear();
          dropBar();
        }
      }, 500);
    }
    bar.querySelector(".sb-n").textContent = `${n} selected`;
  }
  function clearSel() {
    if (!multi.size) return;
    multi.clear();
    paintSel();
  }
  function addSel(b) {
    if (!b || b.type === "column") return;
    multi.add(b.id);
  }
  /** Shift+click: every block from the anchor (the line you were on) to `b` in reading order. */
  function extendSel(b) {
    const o = order();
    const from = o.findIndex((x) => x.id === (multi.size ? anchorId : null) || x.id === (multi.size ? null : lastLine));
    const to = o.indexOf(b);
    if (from < 0 || to < 0) {
      multi.clear();
      addSel(b);
      anchorId = b.id;
    } else {
      multi.clear();
      for (const x of o.slice(Math.min(from, to), Math.max(from, to) + 1)) addSel(x);
    }
    paintSel();
  }
  function toggleSel(b) {
    if (multi.has(b.id)) multi.delete(b.id);
    else {
      addSel(b);
      anchorId = b.id;
    }
    paintSel();
  }
  function save() {
    ctx.persist(container);
    ctx.changed();
  }
  // Undo for deleted / cut blocks: each removed block remembers its parent and index. Undo puts it back there (and
  // un-trashes its sub-pages) without touching any other edit. Ctrl/Cmd+Z does the same until you type again.
  function captureRemoval(list, verb) {
    const entries = list.map((b) => {
      const r = find(container.blocks, b.id);
      return r ? { block: JSON.parse(JSON.stringify(b)), parentId: r.parent?.id ?? null, index: r.index } : null;
    }).filter(Boolean);
    return { entries, verb, used: false };
  }
  async function undoRemoval(u) {
    if (u.used) return;
    u.used = true;
    if (undoSlot?.u === u) undoSlot = null;
    const back = [];
    for (const e of u.entries) {
      const parent = e.parentId ? find(container.blocks, e.parentId)?.block : null;
      const list = parent ? (parent.children ?? (parent.children = [])) : container.blocks;
      const idx = Math.min(e.index, list.length);
      const lone = list.length === 1 && list[0].type === "p" && !list[0].text && !list[0].children?.length;
      if (lone && idx === 0) list.splice(0, 1, e.block);
      else list.splice(idx, 0, e.block);
      back.push(e.block);
    }
    for (const b of back) for (const pb of subtreeRefs(b)) await ctx.restoreRef(pb.ref);
    save();
    redraw();
  }
  function offerUndo(u) {
    if (!u.entries.length) return;
    undoSlot = { owner: inst, u };
    const n = u.entries.length;
    toast(n === 1 ? `Block ${u.verb}.` : `${n} blocks ${u.verb}.`, "info", { action: { label: "Undo", run: () => undoRemoval(u) }, sticky: false });
  }
  /** The block menu; on a selected block of a multi-selection it acts on all the selected blocks. */
  function openMenuFor(anchor, b, extra = {}) {
    const list = multi.size > 1 && multi.has(b.id) ? selectedList() : null;
    return openBlockMenu(anchor, b, inst, actions, { ...extra, multi: list });
  }
  function redraw(focus) {
    closeSlash();
    root.replaceChildren(...renderList(container.blocks, null));
    if (focus) focusBlock(focus.id, focus.pos);
  }
  function focusBlock(id, pos = 0) {
    const ta = root.querySelector(`textarea[data-id="${id}"]`);
    if (!ta) return;
    ta.closest(".blk-content")?.classList.add("editing");
    ta.focus();
    const p = pos === "end" ? ta.value.length : Math.min(pos, ta.value.length);
    ta.setSelectionRange(p, p);
  }
  const order = () => {
    const out = [];
    const walkVisible = (list) => {
      for (const b of list) {
        out.push(b);
        if (b.children?.length && (!isFoldable(b) || b.open)) walkVisible(b.children);
      }
    };
    walkVisible(container.blocks);
    return out;
  };
  const neighbor = (b, dir) => {
    const o = order();
    for (let i = o.indexOf(b) + dir; i >= 0 && i < o.length; i += dir) if (focusable(o[i])) return o[i];
    return null;
  };
  function renderList(list, parent) {
    const nums = numbering(list);
    return list.map((b) => blockEl(b, parent, nums));
  }
  inst.renderList = renderList;
  function blockEl(b, parent, nums) {
    const wrap = h("div", { class: "blk-wrap", "data-id": b.id, "data-alias": b.alias || null });
    const col = colorOf(b);
    const row = h("div", { class: `blk-row t-${b.type}${col.cls}${b.id === selId ? " sel" : ""}${multi.has(b.id) ? " msel" : ""}` });
    applyHues(row, col);
    if (!ctx.locked) {
      const handle = h("div", {
        class: "gutter",
        role: "button",
        tabindex: 0,
        draggable: "true",
        title: handleTitle(),
        "aria-label": "Block options",
        onClick: () => openMenuFor(handle, b),
        onKeydown: (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openMenuFor(handle, b);
          }
        },
        onDragstart: (e) => {
          drag = { id: b.id, inst, ids: multi.has(b.id) && multi.size > 1 ? selectedList().map((x) => x.id) : null };
          e.dataTransfer.setData("text/plain", b.id);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setDragImage?.(row, 0, 0);
        },
        onDragend: () => {
          drag = null;
          clearDrop();
        }
      }, handleIcon());
      row.append(handle);
      wireDrop(row, b);
    }
    row.append(bodyFor(b, parent, nums));
    wrap.append(row);
    const showKids = b.children?.length && b.type !== "columns" && b.type !== "column" && (!isFoldable(b) || b.open);
    if (showKids) wrap.append(h("div", { class: "blk-children" }, renderList(b.children, b)));
    else if (isFoldable(b) && b.open && !b.children?.length && !ctx.locked) {
      wrap.append(h("div", { class: "blk-children" }, h("button", {
        class: "empty-toggle",
        onClick: () => {
          const nb = newBlock("p");
          (b.children ?? (b.children = [])).push(nb);
          save();
          redraw({ id: nb.id });
        }
      }, "Empty. Click to add a block inside.")));
    }
    return wrap;
  }
  function bodyFor(b, parent, nums) {
    if (isTexty(b) || b.type === "code") return textBody(b, parent, nums);
    return specialBody(b, inst, actions) ?? h("div", {}, "");
  }
  function textBody(b, parent, nums) {
    const isCode = b.type === "code";
    const content = h("div", { class: `blk-content${isCode ? " editing" : ""}` });
    const view = h("div", { class: "rendered" });
    const ta = h("textarea", {
      class: "blk-ta",
      rows: 1,
      "data-id": b.id,
      value: b.text ?? "",
      placeholder: PLACEHOLDER[b.type] ?? "Type '/' for commands",
      spellcheck: isCode ? "false" : null,
      readonly: ctx.locked,
      "aria-label": "Block text",
      onInput: (e) => onInput(e, b, ta),
      onKeydown: (e) => onKeydown(e, b, ta),
      onPaste: (e) => onPaste(e, b, ta),
      onFocus: () => {
        content.classList.add("editing");
        fit(ta);
      },
      onBlur: () => {
        closeSlash();
        if (!isCode && !ctx.locked && hasTyped(ta.value)) {
          const before = b.text;
          convertTyped(b, ta);
          if (b.text !== before) save();
        }
        if (!isCode) {
          content.classList.remove("editing");
          view.replaceChildren(...renderInline(b.text, ctx));
        }
      }
    });
    if (!isCode) {
      view.replaceChildren(...renderInline(b.text, ctx));
      view.tabIndex = 0;
      view.addEventListener("focus", () => {
        content.classList.add("editing");
        ta.focus();
      });
      view.addEventListener("mousedown", (e) => {
        const a = e.target.closest("a, .ichip-btn");
        if (a) return;
        e.preventDefault();
        if (e.button !== 0) return; // right-click: no focus, no edit mode, so the block menu can open
        content.classList.add("editing");
        fit(ta);
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
      view.addEventListener("click", (e) => {
        const tok = e.target.closest("[data-tok]");
        if (tok && view.contains(tok)) {
          e.preventDefault();
          if (!ctx.locked) tokenClick(b, ta, view, tok);
          return;
        }
        const chip = e.target.closest("a.ichip");
        if (chip) {
          e.preventDefault();
          Promise.resolve(ctx.flush?.()).finally(() => {
            location.hash = chip.getAttribute("href");
          });
          return;
        }
        const a = e.target.closest("a.mention");
        if (a) {
          e.preventDefault();
          ctx.openPage(a.getAttribute("href").replace(/^#(page|row)-/, ""));
        }
      });
      content.append(view);
    }
    content.append(ta);
    fitLater(ta);
    const main = h("div", { class: "blk-main" }, marker(b, nums, ta), content);
    if (isCode) return codeBox(b, main, ta);
    return main;
  }
  // A click on a checkbox or status chip rewrites that token in the block text and saves like typing would.
  function tokenClick(b, ta, view, el) {
    const kind = el.dataset.tok;
    // tokens drawn inside an embed belong to another page: they are not counted (nor clickable) here
    const own = () => [...view.querySelectorAll(`[data-tok="${kind}"]`)].filter((x) => !x.closest(".embed"));
    const index = own().indexOf(el);
    if (index < 0) return;
    chipAction(el, ctx, (token) => {
      const next = replaceNthToken(b.text ?? "", kind, index, token);
      if (next === null) return;
      b.text = next;
      ta.value = next;
      view.replaceChildren(...renderInline(next, ctx));
      save();
      own()[index]?.focus();
    });
  }
  function marker(b, nums, ta) {
    if (b.type === "bullet") return h("span", { class: "marker" }, "\u2022");
    if (b.type === "numbered") return h("span", { class: "marker" }, `${nums.get(b.id)}.`);
    if (b.type === "todo") {
      // the label is the touch target (at least 40px on phones); the box itself stays small
      return h("label", { class: "marker check-hit" }, h("input", {
        type: "checkbox",
        class: "check",
        checked: b.checked,
        disabled: ctx.locked,
        "aria-label": "Done",
        onChange: (e) => {
          b.checked = e.target.checked;
          ta.closest(".blk-row").classList.toggle("done", b.checked);
          save();
        }
      }));
    }
    if (isFoldable(b)) {
      return h("button", {
        class: `caret${b.open ? " open" : ""}`,
        "aria-label": b.open ? "Collapse" : "Expand",
        "aria-expanded": String(!!b.open),
        onClick: () => {
          b.open = !b.open;
          save();
          redraw();
        }
      }, ico("chevron-right"));
    }
    if (b.type === "callout") {
      const look = calloutLook(b);
      return h("button", {
        class: "callout-icon",
        "aria-label": look.preset ? `Callout style: ${look.preset.label}. Change style or icon` : "Change callout style or icon",
        "aria-haspopup": "menu",
        title: look.preset ? `${look.preset.label}${hasOverride(b) ? " (customised)" : ""}` : "Callout style",
        disabled: ctx.locked,
        onClick: (e) => openCalloutPicker(e.currentTarget, b)
      }, colorIcon(look.icon, calloutIconColor(b), DEFAULT_ICON));
    }
    return null;
  }
  // Presets first, then a custom icon (emoji / icon picker) and, for a customised preset callout, Reset to preset.
  function openCalloutPicker(anchor, b) {
    const look = calloutLook(b);
    openMenu(anchor, [
      { header: true, label: "Presets" },
      ...CALLOUT_PRESETS.map((p) => ({
        label: p.label,
        icon: iconNode(p.icon, DEFAULT_ICON),
        hint: look.preset?.id === p.id ? "\u2713 current" : null,
        onSelect: () => {
          applyPreset(b, p.id);
          save();
          redraw();
        }
      })),
      { separator: true },
      { label: "Custom icon and colour\u2026", icon: ico("shapes"), onSelect: () => pickEmoji(anchor.isConnected ? anchor : root, (em, color) => {
        if (!em) return;
        setLook(b, "icon", em);
        if (color != null || calloutIconColor(b) != null) setLook(b, "iconColor", color ?? null);
        save();
        redraw();
      }, { removable: false, custom: true, color: calloutIconColor(b), icon: look.icon }) },
      b.preset && hasOverride(b) ? { label: "Reset to preset", icon: ico("rotate-ccw"), onSelect: () => {
        resetToPreset(b);
        save();
        redraw();
      } } : null
    ].filter(Boolean), { width: 220 });
  }
  function codeBox(b, main, ta) {
    const langs = ["plain", "js", "ts", "python", "json", "html", "css", "bash", "sql", "java", "c", "go", "rust", "markdown"];
    if (b.lang && !langs.includes(b.lang)) langs.push(b.lang);
    // language and copy are in the block menu (the \u2261 handle, right-click or long-press); the corner only names the language
    const badge = h("span", { class: "code-badge" });
    const paint = () => {
      const lang = b.lang && b.lang !== "plain" ? b.lang : "";
      badge.textContent = lang;
      badge.hidden = !lang;
      ta.setAttribute("aria-label", lang ? `Code, ${lang}` : "Block text");
    };
    paint();
    const copyCode = async () => {
      try {
        await navigator.clipboard.writeText(b.text);
        toast("Copied.");
      } catch {
        ta.select();
        toast("Press Ctrl/Cmd+C to copy.", "info");
      }
    };
    setBlockMenu(b, () => [
      { header: true, label: "Code" },
      ctx.locked ? null : { label: "Language:", icon: ico("code"), hint: b.lang || "plain", items: langs.map((l) => ({
        label: l,
        hint: (b.lang || "plain") === l ? "\u2713 current" : null,
        onSelect: () => {
          b.lang = l;
          save();
          paint();
        }
      })) },
      { label: "Copy code", icon: ico("copy"), viewOnly: true, onSelect: copyCode }
    ].filter(Boolean));
    return h("div", { class: "code-box" }, badge, main);
  }
  function onInput(e, b, ta) {
    if (b.type !== "code" && !e.isComposing && (ta.value.includes("[[") && e.data?.includes("]") || (ta.value.includes("@@") || ta.value.includes("@#")) && /^\s$/.test(e.data ?? "") || /^insertFrom(Paste|Drop)/.test(e.inputType ?? ""))) convertTyped(b, ta, !/^insertFrom(Paste|Drop)/.test(e.inputType ?? ""));
    b.text = ta.value;
    fit(ta);
    if (b.type === "p" && !e.isComposing) {
      const s = detectShortcut(b.text);
      if (s) {
        applyShortcut(b, s);
        return;
      }
    }
    updateTrigger(b, ta);
    save();
  }
  function applyShortcut(b, s) {
    if (s.type === "divider") {
      const r = find(container.blocks, b.id);
      const div = newBlock("divider");
      r.list.splice(r.index, 1, div);
      let next = r.list[r.index + 1];
      if (!next || !focusable(next)) {
        next = newBlock("p");
        r.list.splice(r.index + 1, 0, next);
      }
      save();
      redraw({ id: next.id });
      return;
    }
    convert(b, s.type, s.props);
    b.text = s.rest;
    save();
    redraw({ id: b.id, pos: "end" });
  }
  function closeSlash() {
    const s = slash;
    slash = null;
    s?.menu.close();
  }
  // Typed or pasted [[Title]], x[[Title]], ![[Title][Heading]], ![[Title](ids)], @@page.alias, !@@page and @#term.Name.description
  // become id tokens (js/links.js). Text before
  // and after the caret convert separately, so the caret stays where it was relative to the text around it.
  // `typing`: converting while the user types (not paste or leaving the block): a name another one continues waits
  const typedConverter = (typing = false) => {
    const pages = ctx.livePages();
    const resolve = makeTitleResolver(pages);
    const opts = { self: { id: ctx.pageId, blocks: container.blocks }, pages, typing, selfIsRow: !!container.dbId }; // a row's ctx.pageId is its database
    return (text) => parseWikiSyntax(text, resolve, opts);
  };
  const hasTyped = (t) => t.includes("[[") || t.includes("@@") || t.includes("@#");
  function convertTyped(b, ta, typing = false) {
    const caret = ta.selectionStart;
    const convert = typedConverter(typing);
    const a = convert(ta.value.slice(0, caret));
    const c = convert(ta.value.slice(caret));
    const amb = [...a.ambiguous, ...c.ambiguous];
    if (amb.length && amb[0].what === "page") toast(`More than one page is called "${amb[0].title}". Type @ and pick one from the list.`, "info");
    if (!a.replaced && !c.replaced) return;
    ta.value = a.text + c.text;
    b.text = ta.value;
    ta.setSelectionRange(a.text.length, a.text.length);
  }
  // Replace b.text[start, end) with `text` (a token or typed syntax), put the caret after it and save.
  function putText(b, start, end, text) {
    const cur = b.text ?? "";
    b.text = cur.slice(0, start) + text + cur.slice(end);
    const el = root.querySelector(`textarea[data-id="${b.id}"]`);
    if (el) {
      el.value = b.text;
      el.closest(".blk-content")?.classList.add("editing");
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
      fit(el);
    }
    save();
  }
  // The page list shared by [[ and @@: updates the open one for this block, else opens a new menu under the textarea.
  function showPageMenu(b, ta, items) {
    if (slash && slash.kind === "wiki" && slash.blockId === b.id) {
      slash.menu.update(items);
      return;
    }
    closeSlash();
    const menu = openMenu(ta, items, { width: 280, empty: "No page with that title", onClose: () => {
      if (slash?.menu === menu) slash = null;
    } });
    slash = { menu, kind: "wiki", blockId: b.id };
  }
  // [[, x[[ and ![[ open a page list; picking a page puts the link (or, for ![[, an embed or link) in place of the typed text.
  function openWikiMenu(b, ta, w, caret) {
    const end = caret + (ta.value.slice(caret).startsWith("]]") ? 2 : 0);
    const put = (token) => putText(b, w.start, end, token);
    const back = () => root.querySelector(`textarea[data-id="${b.id}"]`)?.focus();
    showPageMenu(b, ta, pageMenuItems(ctx, w.query, (page) => {
      if (w.form !== "embed") return put(buildToken(w.form, [page.id]));
      embedTargetMenu(ta.isConnected ? ta : root, page, { onPick: put, onCancel: back });
    }));
  }
  // @@name, x@@name and !@@name: a page search; picking a page writes @@<pageId> and keeps the x / ! (so !@@ stays an embed).
  // Type .alias after it to name a block.
  function openBrefMenu(b, ta, w, caret) {
    const items = pageMenuItems(ctx, w.query, (page) => putText(b, w.start, caret, `${w.hidden ? "x" : ""}${w.embed ? "!" : ""}@@${page.id}`));
    if (!items.length) return closeSlash();
    showPageMenu(b, ta, items);
  }
  // `{{` opens the database-value picker only after a short pause: typing on (`{{= 1+2}}`, `{{date:2026-12-01}}`) writes a text token.
  let braceTimer = 0;
  const VALUE_PICKER_DELAY = 450;
  function updateTrigger(b, ta) {
    const caret = ta.selectionStart;
    const before = ta.value.slice(0, caret);
    clearTimeout(braceTimer);
    if (b.type !== "code" && before.endsWith("{{")) {
      closeSlash();
      braceTimer = setTimeout(() => {
        const el = root.querySelector(`textarea[data-id="${b.id}"]`);
        if (!el || document.activeElement !== el || el.selectionStart !== caret || !el.value.slice(0, caret).endsWith("{{")) return;
        openPicker(b, el, "value", caret - 2, caret);
      }, VALUE_PICKER_DELAY);
      return;
    }
    const wiki = b.type !== "code" && before.includes("[[") ? wikiTrigger(before) : null;
    if (wiki) return openWikiMenu(b, ta, wiki, caret);
    const bref = b.type !== "code" && before.includes("@@") ? brefTrigger(before) : null;
    if (bref) return openBrefMenu(b, ta, bref, caret);
    let m = /(?:^|\s)\/([^\n/]{0,24})$/.exec(before);
    if (m && b.type !== "code") return openSlashMenu(b, ta, m, caret, "slash");
    // `!@` opens the page list like `@`; picking embeds the page (the same as typing !@@page); Esc leaves the text as typed
    m = before.includes("!@") ? /(?:^|\s)!@([^\n@]{0,24})$/.exec(before) : null;
    if (m && b.type !== "code") return openSlashMenu(b, ta, m, caret, "embedat");
    m = /(?:^|\s)@([^\n@]{0,24})$/.exec(before);
    if (m && b.type !== "code") return openSlashMenu(b, ta, m, caret, "mention");
    closeSlash();
  }
  function slashItems(b, ta, q, start, kind) {
    const caret = ta.selectionStart;
    if (kind === "embedat") {
      const query = q.trim().toLowerCase();
      return ctx.livePages().filter((p) => p.id !== ctx.pageId && (!query || (p.title || "Untitled").toLowerCase().includes(query))).slice(0, 8).map((p) => ({
        label: p.title || "Untitled",
        icon: pageIcon(p),
        hint: "embed",
        onSelect: () => putText(b, start, caret, buildToken("embed", [p.id, "p", ""]))
      }));
    }
    if (kind === "mention") {
      const query = q.trim().toLowerCase();
      const put = (text) => {
        b.text = ta.value.slice(0, start) + text + ta.value.slice(caret);
        ta.value = b.text;
        const pos = start + text.length;
        ta.focus();
        ta.setSelectionRange(pos, pos);
        fit(ta);
        save();
      };
      // repository constants first ("foundedyear = 2029"), then pages as links, then the best pages as chips
      const consts = constantsOf(findRepo(ctx.livePages(), ctx.pageId)).filter((c) => !query || c.name.toLowerCase().includes(query))
        .sort((a, b2) => Number(b2.name.toLowerCase().startsWith(query)) - Number(a.name.toLowerCase().startsWith(query))).slice(0, 5).map((c) => ({
          label: `${c.name} = ${formatConstant(c) || "(empty)"}`,
          icon: ico("variable"),
          hint: "constant",
          onSelect: () => put(`${buildToken("const", [c.id])} `)
        }));
      const matches = ctx.livePages().filter((p) => !query || (p.title || "Untitled").toLowerCase().includes(query));
      const links = matches.slice(0, 6).map((p) => ({
        label: p.title || "Untitled",
        icon: pageIcon(p),
        onSelect: () => put(`[${p.title || "Untitled"}](#page-${p.id}) `)
      }));
      const chips = matches.slice(0, 3).map((p) => ({
        label: `${p.title || "Untitled"} as chip`,
        icon: ico("file-symlink"),
        hint: "chip",
        onSelect: () => put(`${buildToken("page", [p.id])} `)
      }));
      return [...consts, ...termMentionItems(ctx, query, (tok) => put(`${tok} `)), ...links, ...chips];
    }
    const args = parseArgs(q);
    const entries = [...CATALOG, ...presetEntries(listChipPresets(ctx.livePages()))];
    let found = filterCatalog(q, entries).filter((e) => !(e.inline && b.type === "code"));
    // with nothing typed, list by group under headers (a group's entries are gathered even when plugins registered them later);
    // once the user types, the list is a flat ranked result with the group as a hint, so every block stays findable
    const grouped = !q.trim();
    if (grouped) {
      const order = [...new Set(found.map((e) => e.group))];
      found = order.flatMap((g) => found.filter((e) => e.group === g));
    }
    const out = [];
    let lastGroup = null;
    for (const entry of found) {
      if (grouped && entry.group !== lastGroup) {
        lastGroup = entry.group;
        out.push({ header: true, label: entry.group });
      }
      const hint = grouped ? null : entry.group;
      out.push(entry.inline ? {
        label: entry.label,
        icon: ico(entry.icon),
        hint,
        onSelect: () => openPicker(b, ta, entry.inline, start, caret, entry.presetId, true)
      } : {
        label: labelFor(entry, args),
        icon: ico(entry.icon),
        hint,
        onSelect: () => insertEntry(b, ta, entry, args, start, caret)
      });
    }
    return out;
  }
  // Open the inline picker and put the chosen token in place of text[start, end).
  // `dropTyped`: opened from the slash menu, so cancelling removes the typed "/query" it started from.
  function openPicker(b, ta, kind, start, end, presetId, dropTyped = false) {
    const id = b.id;
    const refocus = (pos) => {
      const el = root.querySelector(`textarea[data-id="${id}"]`);
      if (!el) return;
      el.closest(".blk-content")?.classList.add("editing");
      el.focus();
      el.setSelectionRange(pos, pos);
      fit(el);
    };
    openInlinePicker(kind, ctx, {
      presetId,
      onPick: (token) => {
        const cur = b.text ?? "";
        b.text = cur.slice(0, start) + token + cur.slice(end);
        const el = root.querySelector(`textarea[data-id="${id}"]`);
        if (el) el.value = b.text;
        save();
        refocus(start + token.length);
      },
      onCancel: () => {
        if (dropTyped) {
          const cur = b.text ?? "";
          if (cur.slice(start, end).startsWith("/")) {
            b.text = cur.slice(0, start) + cur.slice(end);
            const el = root.querySelector(`textarea[data-id="${id}"]`);
            if (el) el.value = b.text;
            save();
          }
          return refocus(Math.min(start, (b.text ?? "").length));
        }
        refocus(Math.min(end, (b.text ?? "").length));
      }
    });
  }
  function openSlashMenu(b, ta, m, caret, kind) {
    const start = caret - m[0].replace(/^\s/, "").length;
    const items = slashItems(b, ta, m[1], start, kind);
    if (!items.length) {
      if (m[1].length > 1) closeSlash();
      else if (slash) slash.menu.update([]);
      return;
    }
    if (slash && slash.kind === kind && slash.blockId === b.id) {
      slash.menu.update(items);
      return;
    }
    closeSlash();
    const menu = openMenu(ta, items, { width: 260, onClose: () => {
      if (slash?.menu === menu) slash = null;
    } });
    slash = { menu, kind, blockId: b.id };
  }
  async function insertEntry(b, ta, entry, args, start, caret) {
    const rest = ta.value.slice(0, start) + ta.value.slice(caret);
    const empty = rest.trim() === "" && !hasChildren(b);
    let nb = entry.make(args);
    if (entry.needs === "sync") nb.ref = (await ctx.createSync()).page.id;
    if (entry.needs === "page") {
      const page = await ctx.createChildPage(entry.pageType);
      nb.ref = page.id;
    }
    b.text = rest;
    const r = find(container.blocks, b.id);
    const canConvert2 = empty && canConvert(b, nb.type) && isTexty(nb);
    if (canConvert2) {
      convert(b, nb.type, { ...entry.props || {}, ...nb.fold ? { fold: true } : {} });
      b.text = "";
      nb = b;
    } else if (empty) {
      r.list.splice(r.index, 1, nb);
    } else {
      r.list.splice(r.index + 1, 0, nb);
    }
    const after = find(container.blocks, nb.id);
    let focus = nb;
    if (!focusable(nb)) {
      focus = after.list[after.index + 1];
      if (!focus || !focusable(focus)) {
        focus = newBlock("p");
        after.list.splice(after.index + 1, 0, focus);
      }
    }
    save();
    redraw({ id: focus.id });
    if (entry.needs === "page") {
      await ctx.flush();
      ctx.openPage(nb.ref);
    }
  }
  function setText(b, ta, { text, start: start, end }) {
    ta.value = text;
    b.text = text;
    ta.setSelectionRange(start, end);
    fit(ta);
    save();
  }
  function onKeydown(e, b, ta) {
    if (e.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    const collapsed = ta.selectionStart === ta.selectionEnd;
    const isCode = b.type === "code";
    const key = e.key.toLowerCase();
    if (mod && !e.shiftKey && !isCode && (key === "b" || key === "i" || key === "e")) {
      e.preventDefault();
      return setText(b, ta, toggleMarker(ta.value, ta.selectionStart, ta.selectionEnd, { b: "**", i: "*", e: "`" }[key]));
    }
    if (mod && !e.shiftKey && !isCode && key === "k") {
      e.preventDefault();
      const s = ta.selectionStart;
      const en = ta.selectionEnd;
      const label = ta.value.slice(s, en) || "link";
      const text = `${ta.value.slice(0, s)}[${label}](url)${ta.value.slice(en)}`;
      const urlStart = s + label.length + 3;
      return setText(b, ta, { text, start: urlStart, end: urlStart + 3 });
    }
    if (mod && key === "d") {
      e.preventDefault();
      return actions.duplicate(b);
    }
    if (mod && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      return actions.move(b, e.key === "ArrowUp" ? -1 : 1);
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      if (b.type === "todo") {
        b.checked = !b.checked;
        save();
        return redraw({ id: b.id, pos: ta.selectionStart });
      }
      if (isFoldable(b)) {
        b.open = !b.open;
        save();
        return redraw({ id: b.id, pos: ta.selectionStart });
      }
      if (isCode) {
        const nb = newBlock("p");
        insertAfter(container.blocks, b.id, nb);
        save();
        return redraw({ id: nb.id });
      }
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      if (isCode) {
        if (!e.shiftKey) setText(b, ta, { text: `${ta.value.slice(0, ta.selectionStart)}  ${ta.value.slice(ta.selectionEnd)}`, start: ta.selectionStart + 2, end: ta.selectionStart + 2 });
        return;
      }
      const pos = ta.selectionStart;
      const ok = e.shiftKey ? outdent(container.blocks, b.id) : indent(container.blocks, b.id);
      if (ok) {
        save();
        redraw({ id: b.id, pos });
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !isCode) {
      e.preventDefault();
      // ```js then Enter: a code block in that language (Space does the same, see detectShortcut)
      const fence = b.type === "p" && collapsed && ta.selectionStart === ta.value.length && !hasChildren(b) ? detectFenceEnter(ta.value) : null;
      if (fence) return applyShortcut(b, fence);
      return split(b, ta);
    }
    if ((e.key === "Backspace" || e.key === "Delete") && collapsed && !isCode && ta.value.includes("{{")) {
      const pos = ta.selectionStart;
      const t = scanTokens(ta.value).find((x) => e.key === "Backspace" ? x.end === pos : x.start === pos);
      if (t) {
        e.preventDefault();
        return setText(b, ta, { text: ta.value.slice(0, t.start) + ta.value.slice(t.end), start: t.start, end: t.start });
      }
    }
    if (e.key === "Backspace" && collapsed && ta.selectionStart === 0) return backspace(e, b, ta);
    if (e.key === "Delete" && collapsed && ta.selectionStart === ta.value.length && !isCode) {
      const next = neighbor(b, 1);
      if (next && isTexty(next) && !hasChildren(next) && isTexty(b)) {
        e.preventDefault();
        const pos = b.text.length;
        b.text += next.text;
        remove(container.blocks, next.id);
        save();
        redraw({ id: b.id, pos });
      }
      return;
    }
    if (e.key === "ArrowUp" && collapsed && ta.selectionStart === 0 && !mod) {
      const p = neighbor(b, -1);
      if (p) {
        e.preventDefault();
        focusBlock(p.id, "end");
      }
    } else if (e.key === "ArrowDown" && collapsed && ta.selectionStart === ta.value.length && !mod) {
      const n = neighbor(b, 1);
      if (n) {
        e.preventDefault();
        focusBlock(n.id, 0);
      }
    }
  }
  function split(b, ta) {
    const text = ta.value;
    const pos = ta.selectionStart;
    if (text === "" && listLike(b)) {
      const r = find(container.blocks, b.id);
      if (r.parent && r.parent.type !== "column") outdent(container.blocks, b.id);
      else convert(b, "p");
      save();
      return redraw({ id: b.id });
    }
    const before = text.slice(0, pos);
    const after = text.slice(ta.selectionEnd);
    b.text = before;
    const type = listLike(b) ? b.type : "p";
    const nb = newBlock(type, { text: after });
    if (isFoldable(b) && b.open) (b.children ?? (b.children = [])).unshift(nb);
    else insertAfter(container.blocks, b.id, nb);
    save();
    redraw({ id: nb.id });
  }
  function backspace(e, b, ta) {
    if (b.type === "code") {
      if (b.text === "") {
        e.preventDefault();
        convert(b, "p");
        save();
        redraw({ id: b.id });
      }
      return;
    }
    if (b.type !== "p") {
      e.preventDefault();
      convert(b, "p");
      save();
      return redraw({ id: b.id });
    }
    if (hasChildren(b)) return;
    const o = order();
    const i = o.indexOf(b);
    const prev = o[i - 1];
    if (!prev) return;
    e.preventDefault();
    if (!isTexty(prev)) {
      if (prev.type === "column" || prev.type === "columns") return;
      if (b.text === "" || prev.type === "divider") {
        remove(container.blocks, prev.id);
        save();
        redraw({ id: b.id });
      } else focusableBefore(b, o, i);
      return;
    }
    const pos = prev.text.length;
    prev.text += b.text;
    remove(container.blocks, b.id);
    save();
    redraw({ id: prev.id, pos });
  }
  function focusableBefore(b, o, i) {
    for (let j = i - 1; j >= 0; j--) if (focusable(o[j])) return focusBlock(o[j].id, "end");
  }
  async function pasteImage(file, b, ta) {
    try {
      const src = await shrink(file);
      const blk = newBlock("image", { src });
      const r = find(container.blocks, b.id);
      const empty = ta.value === "" && b.type === "p" && !hasChildren(b);
      if (empty) r.list.splice(r.index, 1, blk);
      else r.list.splice(r.index + 1, 0, blk);
      save();
      redraw();
    } catch (err) {
      errorToast("Could not insert the block.", err, "Try again.");
    }
  }
  function onPaste(e, b, ta) {
    if (b.type === "code" || ctx.locked) return;
    const img = [...e.clipboardData?.files ?? []].find((f) => f.type.startsWith("image/"));
    if (img) {
      e.preventDefault();
      pasteImage(img, b, ta);
      return;
    }
    const t = e.clipboardData?.getData("text/plain") ?? "";
    if (!t.trim().includes("\n")) return;
    e.preventDefault();
    const blocks = markdownToBlocks(t);
    if (hasTyped(t)) {
      const convert = typedConverter();
      walk(blocks, (x) => {
        if (isTexty(x) && typeof x.text === "string" && hasTyped(x.text)) x.text = convert(x.text).text;
      });
    }
    const text = ta.value.slice(0, ta.selectionStart) + ta.value.slice(ta.selectionEnd);
    const r = find(container.blocks, b.id);
    if (text === "" && b.type === "p" && !hasChildren(b)) r.list.splice(r.index, 1, ...blocks);
    else {
      b.text = text;
      r.list.splice(r.index + 1, 0, ...blocks);
    }
    save();
    redraw({ id: blocks[blocks.length - 1].id, pos: "end" });
  }
  const mdCtx = { pageTitle: (id) => ctx.pageInfo(id).title, syncBlocks: () => [] };
  const subtreeRefs = (b) => {
    const refs = [];
    walk([b], (x) => {
      if (x.type === "page" && x.ref) refs.push(x);
    });
    return refs;
  };
  const applyColor = (b, key, value) => {
    if (b.type === "callout" && b.preset) setLook(b, key, value === "default" ? null : value);
    else if (value === "default") delete b[key];
    else b[key] = value;
  };
  const actions = {
    save,
    redraw,
    turnInto(b, entry) {
      if (!convert(b, entry.type || entry.id, entry.props || {})) return toast("That block can't be converted.", "error");
      save();
      redraw({ id: b.id, pos: "end" });
    },
    setColor(b, key, value) {
      applyColor(b, key, value);
      save();
      redraw();
    },
    turnIntoMany(list, entry) {
      let n = 0;
      for (const b of list) if ((isTexty(b) || b.type === "code") && convert(b, entry.type || entry.id, entry.props || {})) n++;
      if (!n) return toast("Those blocks can't be converted.", "error");
      save();
      redraw();
    },
    setColorMany(list, key, value) {
      for (const b of list) if (isTexty(b)) applyColor(b, key, value);
      save();
      redraw();
    },
    /** Selection mode: tap blocks to pick them (for touch, where there is no Shift or Ctrl). */
    select(b) {
      selMode = true;
      multi.clear();
      addSel(b);
      anchorId = b.id;
      document.activeElement?.blur?.();
      paintSel();
    },
    clearSelect: clearSel,
    async removeMany(list, verb = "deleted") {
      if (!list.length) return;
      const o = order();
      const first = o.indexOf(list[0]);
      const undo = captureRemoval(list, verb);
      for (const b of list) {
        for (const pb of subtreeRefs(b)) await ctx.trashRef(pb.ref);
        remove(container.blocks, b.id);
      }
      multi.clear();
      save();
      const prev = o.slice(0, first).reverse().find((x) => find(container.blocks, x.id) && focusable(x));
      redraw(prev ? { id: prev.id, pos: "end" } : null);
      paintSel();
      offerUndo(undo);
    },
    async duplicateMany(list) {
      const copies = [];
      for (const b of list) {
        const copy = cloneBlock(b);
        for (const pb of subtreeRefs(copy)) pb.ref = (await ctx.duplicateRef(pb.ref))?.id ?? pb.ref;
        insertAfter(container.blocks, b.id, copy);
        copies.push(copy);
      }
      multi.clear();
      for (const c of copies) addSel(c);
      anchorId = copies[0]?.id ?? null;
      save();
      redraw();
      paintSel();
    },
    async copyMany(list, cut = false) {
      if (!list.length) return;
      clip.mode = cut ? "cut" : "copy";
      clip.list = JSON.parse(JSON.stringify(list));
      clip.block = clip.list[0];
      try {
        const inline = await inlineResolver(ctx, blockTexts(list));
        // synced blocks copy as the text of their content: load it first (the Markdown writer reads it synchronously)
        const synced = new Map();
        const refs = [];
        walk(list, (x) => {
          if (x.type === "synced" && x.ref) refs.push(x.ref);
        });
        for (const ref of new Set(refs)) synced.set(ref, (await Promise.resolve(ctx.getSync?.(ref)).catch(() => null))?.page?.blocks ?? []);
        const syncBlocks = (ref) => (synced.get(ref) ?? []).filter((x) => x.type !== "synced");
        await navigator.clipboard.writeText(blocksToMarkdown(list, { ...mdCtx, inline, syncBlocks }));
      } catch {
      }
      if (cut) {
        if (list.length === 1) await actions.remove(list[0], "cut");
        else await actions.removeMany(list, "cut");
      } else toast(list.length === 1 ? "Block copied." : `${list.length} blocks copied.`);
    },
    async duplicate(b) {
      const copy = cloneBlock(b);
      for (const pb of subtreeRefs(copy)) pb.ref = (await ctx.duplicateRef(pb.ref))?.id ?? pb.ref;
      insertAfter(container.blocks, b.id, copy);
      save();
      redraw({ id: copy.id, pos: "end" });
    },
    move(b, delta) {
      if (!(delta < 0 ? moveUp(container.blocks, b.id) : moveDown(container.blocks, b.id))) return;
      save();
      redraw({ id: b.id, pos: "end" });
    },
    async remove(b, verb = "deleted") {
      const undo = captureRemoval([b], verb);
      for (const pb of subtreeRefs(b)) await ctx.trashRef(pb.ref);
      const o = order();
      const prev = o[o.indexOf(b) - 1] ?? o[o.indexOf(b) + 1];
      remove(container.blocks, b.id);
      save();
      redraw(prev && prev.id !== b.id ? { id: prev.id, pos: "end" } : null);
      offerUndo(undo);
    },
    copy(b, cut = false) {
      return actions.copyMany([b], cut);
    },
    async paste(b) {
      if (!clip.block) return toast("Nothing copied yet. Use Copy or Cut on a block first.");
      const made = [];
      for (const src of clip.list ?? [clip.block]) {
        const nb = cloneBlock(src);
        for (const pb of subtreeRefs(nb)) {
          if (clip.mode === "cut") await ctx.restoreRef(pb.ref);
          else pb.ref = (await ctx.duplicateRef(pb.ref))?.id ?? pb.ref;
        }
        made.push(nb);
      }
      if (clip.mode === "cut") clip.block = clip.list = null;
      let at = b.id;
      for (const nb of made) {
        insertAfter(container.blocks, at, nb);
        at = nb.id;
      }
      save();
      redraw({ id: focusable(made[0]) ? made[0].id : b.id });
    },
    async moveToPage(b, pageId) {
      const target = await ctx.ws.getPage(pageId);
      if (!target) return toast("That page no longer exists.", "error");
      target.blocks = normalizeBlocks(target.blocks);
      const moved = remove(container.blocks, b.id);
      const last = target.blocks[target.blocks.length - 1];
      if (last && last.type === "p" && !last.text && target.blocks.length === 1) target.blocks.splice(0, 1, moved);
      else target.blocks.push(moved);
      await ctx.ws.savePage(target);
      for (const pb of subtreeRefs(moved)) await ctx.ws.movePage(pb.ref, target.id);
      save();
      redraw();
      toast(`Moved to "${target.title || "Untitled"}".`);
    },
    async copyLink(b) {
      const text = b.type === "page" && b.ref ? `[${ctx.pageInfo(b.ref).title}](#page-${b.ref})` : `[${ctx.pageInfo(ctx.pageId).title}](#page-${ctx.pageId})`;
      try {
        await navigator.clipboard.writeText(text);
        toast("Link copied.");
      } catch {
        toast(text);
      }
    },
    async makeSynced(b) {
      const rec = await ctx.createSync([cloneBlock(b)]);
      const sb = newBlock("synced", { ref: rec.page.id });
      const r = find(container.blocks, b.id);
      r.list.splice(r.index, 1, sb);
      save();
      redraw();
    },
    async unsync(b) {
      const rec = await ctx.getSync(b.ref);
      const copies = (rec?.page.blocks || []).map(cloneBlock);
      const r = find(container.blocks, b.id);
      r.list.splice(r.index, 1, ...copies.length ? copies : [newBlock("p")]);
      save();
      redraw();
    },
    setColumns(b, n) {
      columnsSetCount(b, n);
      save();
      redraw();
    },
    unwrapColumns(b) {
      if (!unwrapColumns(container.blocks, b.id)) return;
      save();
      redraw();
    },
    /** Columns shown in a random order (shuffled once per session; the saved order stays). */
    setShuffle(b, on) {
      if (on) b.shuffle = true;
      else delete b.shuffle;
      save();
      redraw();
    },
    setFold(b, on) {
      if (on) {
        b.fold = true;
        b.open = true;
      } else {
        delete b.fold;
        delete b.open;
      }
      save();
      redraw();
    }
  };
  const DROP_CLASSES = ["drop-before", "drop-after", "drop-left", "drop-right", "drop-into"];
  const clearDrop = () => document.querySelectorAll(DROP_CLASSES.map((c) => "." + c).join(", ")).forEach((n) => n.classList.remove(...DROP_CLASSES));
  /** Where a drag over `row` lands: the left / right edge makes columns (when there is room), otherwise above / below. */
  function dropPos(e, row, b) {
    const r = row.getBoundingClientRect();
    const gut = row.querySelector(":scope > .gutter")?.getBoundingClientRect().right ?? r.left;
    const zone = Math.min(56, (r.right - gut) * 0.25);
    const side = e.clientX > r.right - zone ? "right" : e.clientX < gut + zone ? "left" : null;
    if (side && b.type !== "column" && besideRoom(container.blocks, b.id)) return side;
    return e.clientY < r.top + r.height / 2 ? "before" : "after";
  }
  function wireDrop(row, b) {
    // Columns: a drag over a column's empty space (below its last block) lands at the end of that column.
    const colAt = (e) => {
      if (b.type !== "columns") return null;
      const el = e.target.closest?.(".col");
      return el && row.contains(el) && el.closest(".blk-row") === row ? el : null;
    };
    row.addEventListener("dragover", (e) => {
      if (!drag || drag.id === b.id || drag.ids?.includes(b.id)) return;
      e.preventDefault();
      e.stopPropagation();
      const col = colAt(e);
      clearDrop();
      if (col) col.classList.add("drop-into");
      else row.classList.add(`drop-${dropPos(e, row, b)}`);
    });
    row.addEventListener("drop", (e) => {
      if (!drag) return;
      e.preventDefault();
      e.stopPropagation();
      const into = row.querySelector(":scope .col.drop-into");
      const pos = DROP_CLASSES.find((c) => row.classList.contains(c))?.slice(5) ?? "after";
      const from = drag;
      drag = null;
      clearDrop();
      const colBlock = into?.dataset.id ? find(container.blocks, into.dataset.id)?.block : null;
      if (colBlock?.type === "column") dropBlock(from, colBlock, "inside");
      else if (pos === "left" || pos === "right") dropBeside(from, b, pos);
      else dropBlock(from, b, pos);
    });
  }
  /** Drop at a block's side: the two sit in columns (or the block gets a new column next to the one it is in). */
  function dropBeside(from, target, side) {
    if (from.ids?.length > 1) return dropBlock(from, target, side === "left" ? "before" : "after");
    const srcList = from.inst.container.blocks;
    const src = find(srcList, from.id);
    if (!src || src.block.type === "column" || src.block.id === target.id) return;
    if (src.block.children && find(src.block.children, target.id)) return;
    if (src.block.type === "synced" && src.block.ref === container.id) return toast("A synced block can't contain itself.", "error");
    remove(srcList, from.id);
    if (!placeBeside(container.blocks, src.block, target.id, side)) {
      // no room after all: put it back below the target instead of losing it
      const r = find(container.blocks, target.id);
      if (r) r.list.splice(r.index + 1, 0, src.block);
      else srcList.push(src.block);
    }
    if (from.inst !== inst) {
      from.inst.save();
      from.inst.redraw();
    }
    save();
    redraw();
  }
  /** Move the selected blocks together (kept in their order) to `pos` of `target`. */
  function moveMany(ids, target, pos) {
    const blocks = ids.map((id) => find(container.blocks, id)?.block).filter(Boolean);
    if (!blocks.length || blocks.some((x) => x.id === target.id || x.children && find(x.children, target.id))) return;
    let at = target.id;
    let n = 0;
    for (const x of blocks) {
      if (!move(container.blocks, x.id, at, pos)) continue;
      n++;
      if (pos === "after") at = x.id;
    }
    if (!n) return;
    save();
    redraw();
    paintSel();
  }
  function dropBlock(from, target, pos) {
    if (from.inst === inst && from.ids?.length > 1) return moveMany(from.ids, target, pos);
    if (from.inst === inst) {
      if (move(container.blocks, from.id, target.id, pos)) {
        save();
        redraw();
      }
      return;
    }
    const src = find(from.inst.container.blocks, from.id);
    if (!src) return;
    if (src.block.type === "synced" && src.block.ref === container.id) return toast("A synced block can't contain itself.", "error");
    if (src.block.type === "column") return;
    remove(from.inst.container.blocks, from.id);
    const r = find(container.blocks, target.id);
    if (pos === "inside") (r.block.children ??= []).push(src.block);
    else r.list.splice(r.index + (pos === "after" ? 1 : 0), 0, src.block);
    from.inst.save();
    from.inst.redraw();
    save();
    redraw();
  }
  wireMulti();
  wireSelection();
  wireBlockContextMenu();
  /** The row of this editor that holds `t` (a block inside a synced block belongs to the synced block's own editor). */
  function ownRow(t) {
    let row = t?.closest?.(".blk-row");
    while (row && row.closest(".blocks") !== root) row = row.parentElement?.closest(".blk-row") ?? null;
    return row;
  }
  function blockOfRow(row) {
    const id = row?.closest(".blk-wrap")?.dataset.id;
    return id ? find(container.blocks, id)?.block ?? null : null;
  }
  /**
   * Multi-select input. Shift+click extends from the current line, Ctrl/Cmd+click toggles one block, and in selection mode (from
   * the block menu's Select, for touch) a plain tap toggles. Text being edited keeps its own Shift / Ctrl behaviour. Delete,
   * Ctrl+C / X / D and Esc work while blocks are selected and no field has focus.
   */
  function wireMulti() {
    const NATIVE = "textarea,input,select,[contenteditable],a[href]";
    const hit = (e) => {
      if (ctx.locked || e.button > 0 || e.target.closest?.(".blocks") !== root) return null;
      const row = ownRow(e.target);
      const b = blockOfRow(row);
      if (!b || b.type === "column") return null;
      const gut = !!e.target.closest(".gutter");
      const mod = e.shiftKey || e.ctrlKey || e.metaKey;
      if (!mod && !selMode) return null;
      if (!gut && !selMode && e.target.closest(NATIVE)) return null;
      return { b, gut, mod };
    };
    root.addEventListener("pointerdown", () => {
      lastLine = selId;
    }, true);
    root.addEventListener("mousedown", (e) => {
      const t = hit(e);
      if (!t || t.gut && !t.mod) return; // a plain press on a handle may start a drag
      e.preventDefault();
      e.stopPropagation();
    }, true);
    root.addEventListener("click", (e) => {
      const t = hit(e);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      window.getSelection?.()?.removeAllRanges();
      document.activeElement?.blur?.();
      if (e.shiftKey) extendSel(t.b);
      else toggleSel(t.b);
    }, true);
    const onKey = (e) => {
      if (!root.isConnected) return document.removeEventListener("keydown", onKey, true);
      if (!multi.size || e.defaultPrevented || e.isComposing) return;
      if (e.target.closest?.("textarea,input,select,[contenteditable]") || document.querySelector(".menu, .modal-overlay, .color-pop")) return;
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const run = (fn) => {
        e.preventDefault();
        e.stopPropagation();
        fn(selectedList());
      };
      if (key === "escape") run(clearSel);
      else if (key === "delete" || key === "backspace") run(actions.removeMany);
      else if (mod && key === "d") run(actions.duplicateMany);
      else if (mod && (key === "c" || key === "x")) {
        if (key === "c" && window.getSelection?.()?.toString()) return;
        run((l) => actions.copyMany(l, key === "x"));
      }
    };
    document.addEventListener("keydown", onKey, true);
  }
  /** Track the selected line: focus or a press inside a block selects it; a press outside the editor (and its menus) clears it. */
  function wireSelection() {
    const pick = (e) => setSel(e.target.closest?.(".blocks") === root ? blockOfRow(ownRow(e.target))?.id ?? null : null);
    root.addEventListener("focusin", pick);
    root.addEventListener("pointerdown", pick, true);
    root.addEventListener("focusout", (e) => {
      const to = e.relatedTarget;
      if (to && !root.contains(to) && !to.closest?.(".menu, .color-pop, .modal-overlay")) setSel(null);
    });
    const outside = (e) => {
      if (!root.isConnected) return document.removeEventListener("pointerdown", outside, true);
      if (selId && !root.contains(e.target) && !e.target.closest?.(".menu, .color-pop, .modal-overlay, .toast")) setSel(null);
    };
    document.addEventListener("pointerdown", outside, true);
  }
  /**
   * Right-click, long-press and Shift+F10 / ContextMenu key open the block menu, the same one as the handle's, wherever the
   * block is pressed (the handle is only visible on the selected line). Local on purpose: ui/contextMenu.js
   * (bindContextMenu) can replace this later, keeping the same native-menu rules.
   * The browser's own menu stays on text being edited, links inside text and selected text. Table cells, a bookmark card and
   * a code block that did not already have focus are not text being edited: they open the block menu.
   */
  function wireBlockContextMenu() {
    const NATIVE = "input,textarea,select,[contenteditable],a[href]";
    const LONG_MS = 520;
    const rowOf = ownRow;
    const blockOf = blockOfRow;
    const selected = () => {
      try {
        return !!window.getSelection?.()?.toString().trim();
      } catch {
        return false;
      }
    };
    const inputSelected = (t) => {
      try {
        return t.selectionStart !== t.selectionEnd && t.selectionStart !== null;
      } catch {
        return false;
      }
    };
    // pressed while it did not have focus: a code block's textarea is always in edit mode, but not "being edited" until then
    let idleAtDown = false;
    const forced = (t) => !!t.closest?.(".tbl-cell, .bm-card, .page-link, nav.toc, nav.crumbs, input.caption") || !!t.closest?.(".t-code") && t.matches?.("textarea.blk-ta") && idleAtDown;
    const open = (row, anchor, target = null) => {
      const b = blockOf(row);
      if (!b) return false;
      return !!openMenuFor(anchor, b, { target });
    };
    // native menu stays on text fields, edit mode, links and selected text (the handle always gets the block menu)
    const native = (t, touch) => {
      if (t.closest(".gutter")) return false;
      // a long-press selects a word by itself; that selection is not a reason to keep the native menu
      if (forced(t)) return !touch && t.matches?.("input,textarea") && inputSelected(t);
      return !!t.closest(NATIVE) || !!t.closest(".blk-content.editing") || !touch && selected();
    };
    let press = null;
    let swallow = 0;
    const cancel = () => {
      clearTimeout(press?.timer);
      press = null;
    };
    root.addEventListener("contextmenu", (e) => {
      if (e.defaultPrevented) return;
      const longTouch = press !== null; // the browser's own long-press menu beat our timer
      cancel();
      if (longTouch) swallow = Date.now() + 700;
      if (e.target.closest?.(".blocks") !== root) return; // inside a synced block: its own editor decides
      const row = rowOf(e.target);
      if (!row || native(e.target, longTouch) || !open(row, { x: e.clientX, y: e.clientY }, e.target)) return;
      if (longTouch) window.getSelection?.()?.removeAllRanges();
      e.preventDefault();
      e.stopPropagation();
    });
    root.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || !(e.key === "ContextMenu" || e.key === "F10" && e.shiftKey)) return;
      const t = e.target;
      if (t.closest?.(".blocks") !== root) return;
      const cell = !!t.closest?.(".tbl-cell");
      if (!cell && (t.closest?.("input,select,[contenteditable]") || t.closest?.("textarea:not(.blk-ta)"))) return;
      const row = rowOf(t);
      if (!row) return;
      const r = row.getBoundingClientRect();
      const anchor = cell ? t : { x: r.left + 24, y: Math.min(r.bottom, r.top + 28) };
      if (open(row, anchor, cell ? t : null)) {
        e.preventDefault();
        e.stopPropagation();
      }
    });
    root.addEventListener("pointerdown", (e) => {
      cancel();
      if (e.target.closest?.(".blocks") !== root) return;
      idleAtDown = e.target !== document.activeElement;
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const row = rowOf(e.target);
      const t = e.target;
      if (!row || !forced(t) && (t.closest(NATIVE) || t.closest(".blk-content.editing"))) return;
      if (forced(t) && t.closest(".gutter")) return;
      const start = { x: e.clientX, y: e.clientY };
      press = {
        start,
        timer: setTimeout(() => {
          press = null;
          swallow = Date.now() + 700;
          if (open(row, start, t)) {
            window.getSelection?.()?.removeAllRanges();
            // cancelling touchend stops the emulated mousedown/click that would close the menu again
            document.addEventListener("touchend", (ev) => ev.cancelable && ev.preventDefault(), { once: true, capture: true });
          }
        }, LONG_MS)
      };
    }, true);
    root.addEventListener("pointermove", (e) => {
      if (press && Math.hypot(e.clientX - press.start.x, e.clientY - press.start.y) > 8) cancel();
    });
    for (const t of ["pointerup", "pointercancel", "scroll"]) root.addEventListener(t, cancel, true);
    // the click / mousedown that follows a long-press must not start editing
    for (const t of ["mousedown", "click"]) {
      root.addEventListener(t, (e) => {
        if (Date.now() < swallow) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
    }
  }
  root.addEventListener("input", () => {
    if (undoSlot?.owner === inst) undoSlot = null;
  }, true);
  const onUndoKey = (e) => {
    if (!root.isConnected) return document.removeEventListener("keydown", onUndoKey, true);
    if (undoSlot?.owner !== inst || e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey) return;
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
    const t = e.target;
    if (t.closest?.("textarea,input,select,[contenteditable]") && !root.contains(t)) return;
    if (document.querySelector(".menu, .modal-overlay, .color-pop")) return;
    e.preventDefault();
    e.stopPropagation();
    undoRemoval(undoSlot.u);
  };
  document.addEventListener("keydown", onUndoKey, true);
  redraw();
  return { el: root, root, redraw, focusBlock, container, inst };
}
