import { ancestors, isHidden, inTemplate } from "../workspace.js";
import { sortPages, sanitizeSort, rowLabel, SORT_KEYS, SORT_LABELS, MAX_SORTS, sortDirLabel } from "../sidebarSort.js";
import { treePages, hiddenIds, favouritePages, sortSiblings, movedOrder } from "../sidebarTree.js";
import { h } from "./dom.js";
import { ico, pageIcon } from "../icons/index.js";
import { iconFileKey } from "../iconFile.js";
import { openMenu } from "./popover.js";
import { newItems } from "./newMenu.js";
import { toast } from "./dialogs.js";
import { aliasOf } from "./pageRefs.js";
import { moveTargets } from "../moveTargets.js";
import { currentInstallMode, promptInstall } from "../pwa.js";
import { repoGroups, members as groupMembers, colorHue } from "../groups.js";
import { rangeIds, pruneSelection, selectionInfo, commonTargets, pagesLabel } from "../pageSelect.js";
import { groupMenuItems, pageGroupItem, folderItem, newGroupDialog } from "./groupsUi.js";

const collapsed = new Set();
// The Groups section (per repository) and which groups are expanded: remembered on this device.
const GROUPS_KEY = "denotion:groups-open";
const groupsUi = { section: true, open: new Set() };
try {
  const raw = JSON.parse(localStorage.getItem(GROUPS_KEY) || "null");
  if (raw && typeof raw === "object") {
    groupsUi.section = raw.section !== false;
    for (const id of Array.isArray(raw.open) ? raw.open : []) if (typeof id === "string") groupsUi.open.add(id);
  }
} catch {
  // unreadable or private mode: defaults
}
const saveGroupsUi = () => {
  try {
    localStorage.setItem(GROUPS_KEY, JSON.stringify({ section: groupsUi.section, open: [...groupsUi.open].slice(0, 200) }));
  } catch {
    // private mode: lasts until reload
  }
};
const aliasHint = (p) => aliasOf(p) || String(p.id).slice(0, 8);
// The repository the sidebar shows: the one the open page belongs to, else the one picked last in the workspace menu, else the first.
const REPO_KEY = "denotion:repo";
let pickedRepo = null;
try {
  pickedRepo = localStorage.getItem(REPO_KEY);
} catch {
  pickedRepo = null;
}
export function pickRepo(id) {
  pickedRepo = id;
  try {
    localStorage.setItem(REPO_KEY, id);
  } catch {
    // private mode: the pick lasts until reload
  }
}
export function activeRepo(pages, currentId) {
  const chain = ancestors(pages, currentId);
  const repos = pages.filter((p) => p.type === "repo" && !isHidden(pages, p));
  return chain.find((p) => p.type === "repo") ?? repos.find((p) => p.id === pickedRepo) ?? repos[0] ?? null;
}
// Handlers are looked up on the latest props at call time, so a sidebar kept across redraws never calls stale closures.
let P = {};
let dragId = null; // the page being dragged in the tree
const finePointer = () => matchMedia("(pointer: fine)").matches;
const DROP_CLASSES = ["drop-before", "drop-after", "drop-into"];
const clearDrops = () => document.querySelectorAll(".side-item.drop-before, .side-item.drop-after, .side-item.drop-into").forEach((r) => r.classList.remove(...DROP_CLASSES));
const call = (name) => (...args) => P[name](...args);
// Selecting several pages: Ctrl/Cmd+click toggles, Shift+click picks a range, the page menu's "Select" starts it on touch.
// While anything is selected, a plain click toggles too. The state lives here; rows and the bar are repainted in place.
const sel = new Set();
let selAnchor = null;
let selRepo;
let selEl = null;
const selOrder = () => [...new Set([...selEl.querySelectorAll(".side-list .side-item[data-id]")].map((r) => r.dataset.id))];
const selInfo = () => selectionInfo(P.live ?? [], [...sel]);
function clearSel() {
  sel.clear();
  selAnchor = null;
  paintSel();
}
function toggleSel(id) {
  if (sel.has(id)) sel.delete(id);
  else sel.add(id);
  selAnchor = id;
  paintSel();
}
function rangeSel(id) {
  if (selAnchor == null || !sel.size) return toggleSel(id);
  for (const x of rangeIds(selOrder(), selAnchor, id)) sel.add(x);
  paintSel();
}
// Runs a batch action over the actionable pages (not repositories); the selection clears once it went through.
async function batch(name, ...args) {
  const info = selInfo();
  const { list, repos } = info;
  // Trash and archive describe the skipped repositories in their own confirmation; the others say it in a toast.
  const confirms = name === "onBatchTrash" || name === "onBatchArchive";
  if (repos && !confirms) toast(`${pagesLabel(repos)} skipped: repositories can't be moved, archived or trashed.`, "info");
  if (!list.length) return toast("Repositories can't be moved, archived or trashed.", "info");
  if (await P[name](list, ...args, info)) clearSel();
}
const batchMoveItems = () => {
  const list = selInfo().list;
  return commonTargets(list, (p) => moveTargets(P.live, p)).map((t) => ({ label: t.title || "Untitled", icon: pageIcon(t), onSelect: () => batch("onBatchMove", t.id) }));
};
const batchMenu = () => [
  { label: "Move to:", icon: ico("corner-up-right"), items: batchMoveItems() },
  { label: "Archive", icon: ico("archive"), onSelect: () => batch("onBatchArchive") },
  { separator: true },
  { label: "Move to trash", icon: ico("trash"), danger: true, onSelect: () => batch("onBatchTrash") },
  { separator: true },
  { label: "Clear selection", icon: ico("x"), onSelect: clearSel }
];
function paintSel() {
  const el = selEl;
  if (!el) return;
  for (const row of el.querySelectorAll(".side-item[data-id]")) {
    const on = sel.has(row.dataset.id);
    row.classList.toggle("selected", on);
    const mark = row.querySelector(":scope > .side-check");
    if (on && !mark) row.append(h("span", { class: "side-check", role: "img", "aria-label": "Selected" }, ico("check")));
    else if (!on && mark) mark.remove();
  }
  el.querySelector(".side-selbar")?.remove();
  const list = el.querySelector(".side-list");
  if (!sel.size || !list) return;
  const btn = (label, icon, onClick, extra = "") => h("button", { type: "button", class: `side-selbtn${extra}`, onClick }, ico(icon), h("span", {}, label));
  list.before(h("div", { class: "side-selbar", role: "toolbar", "aria-label": "Selected pages" },
    h("span", { class: "side-selcount", role: "status" }, `${sel.size} selected`),
    btn("Move to\u2026", "corner-up-right", (e) => openMenu(e.currentTarget, batchMoveItems(), { width: 230, empty: "No place to move them" }), ""),
    btn("Archive", "archive", () => batch("onBatchArchive")),
    btn("Move to Trash", "trash", () => batch("onBatchTrash"), " danger"),
    btn("Clear", "x", clearSel)));
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !sel.size) return;
  if (document.querySelector(".menu, .modal, dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
  clearSel();
});
let built = null; // { el, sig, list } of the last full build
const sigOf = (live, locked, repoId, showHidden, favOpen, tplOpen, labelSig, sort) => {
  const dates = sort.some((s) => s.key === "created" || s.key === "modified");
  let out = `${labelSig}|${sort.map((s) => s.key + s.dir).join(",")}|${locked ? 1 : 0}|${showHidden ? 1 : 0}|${favOpen ? 1 : 0}|${tplOpen ? 1 : 0}|${repoId ?? ""}|${matchMedia("(max-width: 700px)").matches ? 1 : 0}|${[...collapsed].sort().join(",")}|${groupsUi.section ? 1 : 0}${[...groupsUi.open].sort().join(",")}`;
  for (const p of live) out += `\n${p.id}\u0001${p.title ?? ""}\u0001${p.parentId ?? ""}\u0001${p.type}\u0001${p.icon ?? ""}${p.iconColor ?? ""}${iconFileKey(p.iconFile)}${p.type === "repo" ? `~${(p.icons ?? []).map((i) => `${i?.name}:${String(i?.data ?? "").length}`).join(",")}` : ""}\u0001${p.favorite ? 1 : 0}\u0001${p.sourceId ?? ""}\u0001${p.dataSource ? 1 : 0}\u0001${p.template ? 1 : 0}\u0001${p.templateFor ?? ""}\u0001${p.hidden ? 1 : 0}\u0001${p.order ?? ""}\u0001${p.name ?? ""}\u0001${p.alias ?? ""}\u0001${(p.groups ?? []).join(",")}${p.type === "repo" ? repoGroups(p).map((g) => `\u0002${g.id}${g.name}${g.color ?? ""}`).join("") : ""}${dates ? `\u0001${p.createdAt ?? ""}\u0001${p.updatedAt ?? ""}` : ""}`;
  return out;
};
export function renderSidebar(el, props) {
  P = props;
  const { pages, currentId, view, locked, footer, vaultItems } = props;
  const showHidden = !!props.showHidden;
  const showId = props.showFileId === true;
  const showName = props.showFileName !== false || !showId; // never both off
  const sort = sanitizeSort(props.sidebarSort);
  const sorted = sort.length > 0;
  const favOpen = props.favOpen !== false;
  const tplOpen = props.tplOpen === true;
  const onOpen = call("onOpen");
  const onRedraw = call("onRedraw");
  const onCreate = call("onCreate");
  const onImportCsv = call("onImportCsv");
  const onTrash = call("onTrash");
  const onRename = call("onRename");
  const onFavorite = call("onFavorite");
  const onHide = call("onHide");
  const onDuplicate = call("onDuplicate");
  const onMoveTo = call("onMoveTo");
  const onSearch = call("onSearch");
  const onOpenTrash = call("onOpenTrash");
  const onOpenArchive = call("onOpenArchive");
  const onOpenGraph = call("onOpenGraph");
  const onArchive = call("onArchive");
  const onSettings = call("onSettings");
  const onFeedback = call("onFeedback");
  const onPageAiAccess = call("onPageAiAccess");
  const onPageId = call("onPageId");
  const onDataSource = call("onDataSource");
  const onRepoSettings = call("onRepoSettings");
  const onToggleLock = call("onToggleLock");
  const onClose = call("onClose");
  const live = pages.filter((p) => p.type !== "sync" && !isHidden(pages, p));
  const repos = live.filter((p) => p.type === "repo");
  const here = activeRepo(pages, currentId);
  props.live = live; // read at click time by the menus
  props.here = here;
  selEl = el;
  if (here?.id !== selRepo) {
    selRepo = here?.id;
    sel.clear();
    selAnchor = null;
  }
  const kept = new Set(pruneSelection(sel, live.map((p) => p.id)));
  for (const id of [...sel]) if (!kept.has(id)) sel.delete(id);
  if (here && ancestors(pages, currentId).some((p) => p.id === here.id)) pickRepo(here.id); // remember it for views without a page (graph, trash)
  const sig = sigOf(live, locked, here?.id, showHidden, favOpen, tplOpen, `${showName ? 1 : 0}${showId ? 1 : 0}`, sort);
  if (built && built.el === el && built.sig === sig && el.contains(built.list)) {
    // same tree as the last build: only the highlighted row and the footer change (before any tree maps are built)
    for (const row of el.querySelectorAll(".side-item.active")) row.classList.remove("active");
    if (currentId && !view) for (const row of el.querySelectorAll(`.side-item[data-id="${CSS.escape(currentId)}"]`)) row.classList.add("active");
    if (footer && el.lastElementChild !== footer) el.lastElementChild.replaceWith(footer);
    paintSel();
    return;
  }
  const shown = treePages(live, showHidden); // hidden pages (and their children) leave the tree unless "Show: Hidden files" is on
  const dimmed = showHidden ? hiddenIds(live) : new Set();
  const templated = new Set(shown.filter((p) => inTemplate(pages, p)).map((p) => p.id));
  const templatesOf = new Map();
  for (const p of shown) {
    if (!p.template) continue;
    const repo = ancestors(pages, p.id).find((x) => x.type === "repo");
    const key = repo?.id ?? null;
    if (!templatesOf.has(key)) templatesOf.set(key, []);
    templatesOf.get(key).push(p);
  }
  const known = new Set(shown.map((p) => p.id));
  const children = new Map();
  for (const p of shown) {
    if (p.type === "repo" || templated.has(p.id)) continue;
    const key = p.parentId && known.has(p.parentId) ? p.parentId : null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(p);
  }
  for (const [k, list] of children) children.set(k, sorted ? sortPages(list, sort) : sortSiblings(list));
  const narrowNow = matchMedia("(max-width: 700px)").matches;
  const parentKeyOf = (p) => p.parentId && known.has(p.parentId) ? p.parentId : null;
  const inTree = (p) => (p.parentId ?? null) === parentKeyOf(p); // false when the parent is not in the shown tree (so the real parent is unknown)
  const focusRow = (id) => requestAnimationFrame(() => el.querySelector(`.side-item[data-id="${CSS.escape(id)}"]`)?.focus());
  const reorder = (p, ids, movedId) => Promise.resolve(call("onReorder")(p.parentId ?? null, ids, movedId)).then(() => focusRow(movedId));
  const siblingsOf = (p) => children.get(parentKeyOf(p)) || [];
  // Keyboard / touch alternative to dragging: Move up / Move down among the page's siblings (stored as page.order).
  const moveItems = (p, tree) => {
    if (!tree || sorted || p.type === "repo" || !inTree(p)) return [];
    const ids = siblingsOf(p).map((x) => x.id);
    const i = ids.indexOf(p.id);
    if (ids.length < 2 || i < 0) return [];
    const go = (delta) => () => {
      const next = movedOrder(ids, p.id, { delta });
      if (next) return reorder(p, next, p.id);
    };
    return [
      i > 0 ? { label: "Move up", icon: ico("arrow-up"), stay: true, onSelect: go(-1) } : null,
      i < ids.length - 1 ? { label: "Move down", icon: ico("arrow-down"), stay: true, onSelect: go(1) } : null
    ].filter(Boolean);
  };
  // Drag a page among its siblings to reorder; drop on the middle of a page to nest it there (mouse / pen; touch uses the menu).
  const iconBtn = (name, title, onClick, extra = "") => h("button", { class: `icon ${extra}`, title, "aria-label": title, onClick }, ico(name));
  const item = (p, depth, { tree, fav = false }) => {
    const kids = tree ? children.get(p.id) || [] : [];
    const fold = collapsed.has(p.id);
    const menuAt = (e, anchor) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: rect.left + 24, y: rect.bottom };
      if (sel.size > 1 && sel.has(p.id)) return openMenu(anchor ?? at, stepAside(batchMenu()), { width: 230 });
      const canHold = p.type === "doc" || p.type === "repo";
      // Groups: create / open, frequent edits, move, "Other" (rare or technical), then destructive. No empty groups.
      const repoPage = ancestors(P.live, p.id).find((x) => x.type === "repo");
      const folder = p.type === "doc" ? folderItem(P.env, p, P.live) : null;
      const other = [
        folder,
        { label: "ID", icon: ico("at-sign"), hint: aliasHint(p), onSelect: () => onPageId(p) },
        p.type !== "repo" ? { label: p.hidden ? "Show in sidebar" : "Hide from sidebar", icon: ico(p.hidden ? "eye" : "eye-off"), onSelect: () => onHide(p) } : null,
        p.type !== "repo" ? { label: "Archive", icon: ico("archive"), onSelect: () => onArchive(p) } : null,
        p.type === "database" && !p.sourceId ? { label: p.dataSource ? "Unset data source" : "Set as data source", icon: ico("database-zap"), onSelect: () => onDataSource(p) } : null,
        p.type === "repo" ? { label: "Constants…", icon: ico("variable"), onSelect: () => onRepoSettings(p, "constants") } : null,
        p.type === "repo" ? { label: "Statuses…", icon: ico("circle-dot"), onSelect: () => onRepoSettings(p, "statuses") } : null,
        p.type === "repo" ? { label: "Terms…", icon: ico("book-a"), onSelect: () => onRepoSettings(p, "terms") } : null,
        p.type === "repo" ? { label: "Types…", icon: ico("braces"), onSelect: () => onRepoSettings(p, "types") } : null,
        p.type === "repo" ? { label: "Icons…", icon: ico("shapes"), onSelect: () => onRepoSettings(p, "icons") } : null,
        { label: "AI access…", icon: ico("bot"), onSelect: () => {
          onClose();
          onPageAiAccess(p);
        } }
      ].filter(Boolean);
      const openNewTab = P.onOpenNewTab?.(); // asked now, so the item follows the tab strip being on or off
      const steps = moveItems(p, tree);
      const targets = moveTargets(P.live, p);
      const moveSub = [
        ...steps,
        steps.length && targets.length ? { separator: true } : null,
        targets.length ? { label: "Move to:", icon: ico("corner-up-right"), items: targets.map((t) => ({ label: t.title || "Untitled", icon: pageIcon(t), onSelect: () => onMoveTo(p, t.id) })) } : null
      ].filter(Boolean);
      const groups = [
        [
          canHold ? { label: p.type === "repo" ? "Add page or database:" : "Add sub-page:", icon: ico("plus"), items: newItems({ pages: P.live, parentId: p.id, onCreate, onImportCsv, repoLevel: p.type === "repo" }) } : null,
          p.type === "repo" ? { label: "Graph", icon: ico("waypoints"), onSelect: () => onOpenGraph(p.id) } : null,
          openNewTab ? { label: "Open in new tab", icon: ico("arrow-up-right"), onSelect: () => openNewTab(p.id) } : null
        ],
        [
          { label: "Rename\u2026", icon: ico("pencil"), onSelect: () => onRename(p) },
          { label: "Duplicate", icon: ico("copy"), onSelect: () => onDuplicate(p) },
          p.type !== "repo" ? { label: p.favorite ? "Remove from favourites" : "Add to favourites", icon: ico("star"), onSelect: () => onFavorite(p) } : null,
          pageGroupItem(P.env, p, repoPage),
          { label: sel.has(p.id) ? "Deselect" : "Select", icon: ico("square-check"), stay: true, onSelect: () => toggleSel(p.id) }
        ],
        moveSub.length ? [{ label: "Move:", icon: ico("arrow-up-down"), items: moveSub }] : [],
        [{ label: "Other:", icon: ico("ellipsis"), items: other }],
        [{ label: "Move to trash", icon: ico("trash"), danger: true, onSelect: () => onTrash(p) }]
      ].map((g) => g.filter(Boolean)).filter((g) => g.length);
      openMenu(anchor ?? at, stepAside(groups.flatMap((g, i) => i ? [{ separator: true }, ...g] : g)), { width: 230 });
    };
    // where a dragged page would land on this row: before / after (same parent) or into (nest under a doc), else null
    const dropZone = (e) => {
      if (!tree || fav || p.type === "repo" || !inTree(p) || !dragId || dragId === p.id) return null;
      const d = P.live.find((x) => x.id === dragId);
      if (!d) return null;
      const r = e.currentTarget.getBoundingClientRect();
      const f = r.height ? (e.clientY - r.top) / r.height : 0.5;
      const canNest = p.type === "doc" && parentKeyOf(d) !== p.id && !ancestors(P.live, p.id).some((a) => a.id === d.id);
      if (!inTree(d)) return null;
      if (canNest && f > 0.3 && f < 0.7) return "into";
      return parentKeyOf(d) === parentKeyOf(p) ? (f < 0.5 ? "before" : "after") : null;
    };
    let pointerType = "mouse"; // hybrid devices: a touch must not start a drag (long-press opens the menu)
    const dnd = tree && !fav && p.type !== "repo" && inTree(p) && finePointer() ? {
      draggable: "true",
      onPointerdown: (e) => {
        pointerType = e.pointerType;
      },
      onDragstart: (e) => {
        cancelPress();
        if (pointerType === "touch") return e.preventDefault();
        dragId = p.id;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("application/x-denotation-page", p.id); // private type: nothing pastes into editors
      },
      onDragover: (e) => {
        const z = dropZone(e);
        clearDrops();
        if (!z) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        e.currentTarget.classList.add(`drop-${z}`);
      },
      onDragleave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove(...DROP_CLASSES);
      },
      onDrop: (e) => {
        const z = dropZone(e);
        const id = dragId;
        clearDrops();
        dragId = null;
        if (!z) return;
        e.preventDefault();
        if (z === "into") {
          collapsed.delete(p.id);
          return Promise.resolve(call("onMove")(id, p.id)).then(() => focusRow(id));
        }
        if (sorted) return toast("Clear the sort to reorder by hand.", "info");
        const next = movedOrder(siblingsOf(p).map((x) => x.id), id, { targetId: p.id, after: z === "after" });
        if (next) reorder(p, next, id);
      },
      onDragend: () => {
        dragId = null;
        clearDrops();
      }
    } : {};
    // Ctrl/Cmd toggles, Shift picks a range, a plain click toggles while a selection exists, else it opens the page.
    const pick = (e) => {
      if (e.shiftKey) return rangeSel(p.id);
      if (e.ctrlKey || e.metaKey || sel.size) return toggleSel(p.id);
      onOpen(p.id);
    };
    let press = null;
    let longPressed = false; // a long-press opened the menu: swallow the click that follows the finger lifting
    const cancelPress = () => {
      clearTimeout(press);
      press = null;
    };
    return [
      h(
        "div",
        {
          class: `side-item${p.id === currentId && !view ? " active" : ""}${p.type === "repo" ? " repo" : ""}${!fav && dimmed.has(p.id) ? " dim" : ""}`,
          "data-id": p.id,
          style: `padding-left:${6 + depth * 14}px`,
          ...dnd,
          role: "link",
          tabindex: 0,
          onMousedown: (e) => {
            if (e.shiftKey) e.preventDefault(); // no text selection while picking a range
          },
          onClick: (e) => {
            if (longPressed) {
              longPressed = false;
              return;
            }
            pick(e);
          },
          onKeydown: (e) => {
            if (e.key === "Enter") pick(e);
            else if (e.key === " " && sel.size) {
              e.preventDefault();
              toggleSel(p.id);
            }
          },
          onContextmenu: (e) => {
            if (press !== null) longPressed = true; // the browser's own long-press contextmenu beat our timer
            cancelPress();
            menuAt(e);
          },
          onTouchstart: (e) => {
            cancelPress();
            longPressed = false;
            const t = e.touches[0];
            const el2 = e.currentTarget;
            press = setTimeout(() => {
              press = null;
              longPressed = true;
              menuAt({ preventDefault() {
              }, stopPropagation() {
              }, currentTarget: el2, clientX: t.clientX, clientY: t.clientY });
            }, 520);
          },
          onTouchmove: cancelPress,
          onTouchend: (e) => {
            cancelPress();
            if (longPressed && e.cancelable) e.preventDefault(); // no emulated mouse/click after a long-press (it would close the menu)
          },
          onTouchcancel: cancelPress
        },
        kids.length ? h("button", {
          class: `icon twist${fold ? "" : " open"}`,
          "aria-label": fold ? "Expand" : "Collapse",
          onClick: (e) => {
            e.stopPropagation();
            if (fold) collapsed.delete(p.id);
            else collapsed.add(p.id);
            onRedraw();
          }
        }, ico("chevron-right")) : h("span", { class: "twist-gap" }),
        h("span", { class: "side-icon" }, pageIcon(p)),
        h("span", { class: "side-title" }, h("span", { class: "side-text" }, rowLabel(p, showName, showId))),
        p.dataSource && p.type === "database" ? h("span", { class: "side-badge", title: "Data source", "aria-label": "Data source", role: "img" }, ico("database-zap")) : null,
        !fav && dimmed.has(p.id) ? h("span", { class: "side-badge side-hidden", title: "Hidden from the sidebar", "aria-label": "Hidden", role: "img" }, ico("eye-off")) : null
      ),
      ...fold ? [] : kids.flatMap((c) => item(c, depth + 1, { tree })),
      ...!fold && tree && p.type === "repo" ? templateGroup(p.id, depth + 1) : []
    ];
  };
  const templateGroup = (repoId, depth) => {
    const list = templatesOf.get(repoId) ?? [];
    if (!list.length) return [];
    const open = tplOpen; // one remembered setting (prefs.tplOpen) for every repository's Templates group
    const toggle = () => call("onTplOpen")(!open);
    return [
      h("button", {
        type: "button",
        class: "side-group side-templates",
        "data-repo": repoId ?? "",
        style: `padding-left:${6 + depth * 14}px`,
        "aria-expanded": String(open),
        onClick: toggle
      }, h("span", { class: `icon twist${open ? " open" : ""}`, "aria-hidden": "true" }, ico("chevron-right")), h("span", { class: "side-icon" }, ico("layout-template")), h("span", { class: "side-title" }, h("span", { class: "side-text" }, "Templates")), h("span", { class: "side-count" }, String(list.length))),
      ...open ? list.map((t) => item(t, depth + 1, { tree: false })[0]) : []
    ];
  };
  // Groups of the repository: a folded section, each group a row that expands to its members.
  const groupSection = (repo, depth) => {
    const list = repoGroups(repo);
    if (!list.length) return [];
    const open = groupsUi.section;
    const pad = (d) => `padding-left:${6 + d * 14}px`;
    const rows = list.flatMap((g) => {
      const mem = groupMembers(live, repo, g.id);
      const ordered = sorted ? sortPages(mem, sort) : sortSiblings(mem);
      const isOpen = groupsUi.open.has(g.id);
      const menu = (e, anchor) => {
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 24, y: r.bottom };
        openMenu(anchor ?? at, stepAside(groupMenuItems(P.env, repo.id, g)), { width: 230 });
      };
      const toggle = () => {
        if (isOpen) groupsUi.open.delete(g.id);
        else groupsUi.open.add(g.id);
        saveGroupsUi();
        onRedraw();
      };
      let press = null;
      let held = false;
      const stop = () => {
        clearTimeout(press);
        press = null;
      };
      const hue = colorHue(g.color);
      return [
        h("div", {
          class: "side-item side-grp",
          "data-group": g.id,
          style: pad(depth + 1),
          role: "button",
          tabindex: 0,
          "aria-expanded": String(isOpen),
          "aria-label": `Group ${g.name}, ${mem.length} page${mem.length === 1 ? "" : "s"}`,
          onClick: () => {
            if (held) {
              held = false;
              return;
            }
            toggle();
          },
          onKeydown: (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggle();
            }
          },
          onContextmenu: (e) => {
            if (press !== null) held = true;
            stop();
            menu(e);
          },
          onTouchstart: (e) => {
            stop();
            held = false;
            const t = e.touches[0];
            const el2 = e.currentTarget;
            press = setTimeout(() => {
              press = null;
              held = true;
              menu({ preventDefault() {
              }, stopPropagation() {
              }, currentTarget: el2, clientX: t.clientX, clientY: t.clientY });
            }, 520);
          },
          onTouchmove: stop,
          onTouchend: (e) => {
            stop();
            if (held && e.cancelable) e.preventDefault();
          },
          onTouchcancel: stop
        },
        h("span", { class: `icon twist${isOpen ? " open" : ""}`, "aria-hidden": "true" }, ico("chevron-right")),
        h("span", { class: `grp-dot${hue == null ? " none" : ""}`, style: hue == null ? null : `--blk-h:${hue}`, "aria-hidden": "true" }),
        h("span", { class: "side-icon" }, ico("layers")),
        h("span", { class: "side-title" }, h("span", { class: "side-text" }, g.name)),
        h("span", { class: "side-count" }, String(mem.length))),
        ...isOpen ? (ordered.length ? ordered.map((m) => item(m, depth + 2, { tree: false })[0]) : [h("p", { class: "hint side-empty grp-empty", style: pad(depth + 2) }, "No pages yet. Open a page's menu and choose Groups to add it.")]) : []
      ];
    });
    return [
      h("button", {
        type: "button",
        class: "side-group side-groups",
        "data-repo": repo.id,
        style: pad(depth),
        "aria-expanded": String(open),
        onClick: () => {
          groupsUi.section = !open;
          saveGroupsUi();
          onRedraw();
        }
      }, h("span", { class: `icon twist${open ? " open" : ""}`, "aria-hidden": "true" }, ico("chevron-right")), h("span", { class: "side-icon" }, ico("layers")), h("span", { class: "side-title" }, h("span", { class: "side-text" }, "Groups")), h("span", { class: "side-count" }, String(list.length))),
      ...open ? rows : []
    ];
  };
  const favorites = sorted ? sortPages(favouritePages(live), sort) : favouritePages(live); // explicit shortcuts: hidden pages still show here
  const newMenu = (e) => openMenu(e.currentTarget, stepAside(newItems({ pages: P.live, parentId: P.here?.id, onCreate, onImportCsv })), { width: 230 });
  // An overlay sidebar (phones) would cover the dialog a menu entry opens, so it steps aside first.
  const stepAside = (items) => items.map((it) => it.items ? { ...it, items: stepAside(it.items) } : it.onSelect && !it.keepOpen && !it.stay ? { ...it, onSelect: () => {
    onClose();
    return it.onSelect();
  } } : it);
  // Install: the browser's own dialog where it offers one, otherwise how to do it from the browser menu.
  const installApp = async () => {
    const mode = currentInstallMode();
    if (mode === "prompt") {
      const r = await promptInstall();
      if (r !== "unavailable") return;
    }
    toast(mode === "ios"
      ? "To install on iPhone or iPad: tap Share, then Add to Home Screen."
      : "Install from your browser menu: Install app (Chrome, Edge), Add to Dock (Safari) or Add to Home screen (Android). Firefox on desktop can't install it, but it works in a tab.", "info", { sticky: true });
  };
  // Show: > File Name / File ID. At least one stays on: the only one that is on can't be turned off (the getter re-reads both after each toggle).
  const nameItem = { label: "File name", checked: showName, keepOpen: true, get disabled() {
    return nameItem.checked && !idItem.checked;
  }, onSelect: () => call("onShowFileParts")({ showFileName: nameItem.checked, showFileId: idItem.checked }) };
  const idItem = { label: "File ID", checked: showId, keepOpen: true, get disabled() {
    return idItem.checked && !nameItem.checked;
  }, onSelect: () => call("onShowFileParts")({ showFileName: nameItem.checked, showFileId: idItem.checked }) };
  // Sort: the stack is shown numbered; picking a row flips its direction, "Remove" drops it, "Add" appends a key. Each change closes the menu.
  const setSort = (next) => call("onSidebarSort")(sanitizeSort(next));
  const sortItems = () => [
    ...sort.length ? [{ header: true, label: "Sort order" }] : [],
    ...sort.map((s, i) => ({ label: `${i + 1}. ${SORT_LABELS[s.key]}`, hint: sortDirLabel(s.key, s.dir), icon: ico(s.dir === "desc" ? "arrow-down" : "arrow-up"), stay: true, onSelect: () => setSort(sort.map((x, j) => j === i ? { ...x, dir: x.dir === "desc" ? "asc" : "desc" } : x)) })),
    ...sort.map((s, i) => ({ label: `Remove ${SORT_LABELS[s.key]} from sort`, icon: ico("x"), stay: true, onSelect: () => setSort(sort.filter((_, j) => j !== i)) })),
    ...sort.length ? [{ separator: true }] : [],
    ...sort.length < MAX_SORTS ? [{ header: true, label: sort.length ? "Then by" : "Sort by" }] : [],
    ...sort.length < MAX_SORTS ? SORT_KEYS.filter((k) => !sort.some((s) => s.key === k)).map((k) => ({ label: SORT_LABELS[k], icon: ico("plus"), stay: true, onSelect: () => setSort([...sort, { key: k, dir: "asc" }]) })) : [],
    { separator: true },
    { label: "Clear sort", hint: "Manual", icon: ico(sort.length ? "rotate-ccw" : "check"), disabled: !sort.length, stay: true, onSelect: () => setSort([]) }
  ];
  // Grouped: look (Settings), views of the workspace (Graph, Archive, Trash), data (vault items), tools, then app/session.
  const workspaceMenu = (e) => openMenu(e.currentTarget, stepAside([
    { label: "Repository:", icon: ico("library"), hint: here?.title || "", items: [
      ...repos.map((r) => ({ label: r.title || "Untitled", icon: ico(r.id === here?.id ? "check" : "library"), onSelect: () => {
        pickRepo(r.id);
        onOpen(r.id);
      } })),
      { separator: true },
      here ? { label: `Open "${here.title || "Untitled"}"`, icon: ico("arrow-up-right"), onSelect: () => onOpen(here.id) } : null,
      here ? { label: "Rename\u2026", icon: ico("pencil"), onSelect: () => onRename(here) } : null,
      here ? { label: "Repository graph", icon: ico("waypoints"), onSelect: () => onOpenGraph(here.id) } : null,
      here ? { label: "New group\u2026", icon: ico("layers"), onSelect: () => newGroupDialog(P.env, here.id) } : null,
      // the repository's settings dialogs (rarely opened), as in the row menu's Other:
      here ? { label: "Other:", icon: ico("ellipsis"), items: [
        { label: "Constants\u2026", icon: ico("variable"), onSelect: () => onRepoSettings(here, "constants") },
        { label: "Statuses\u2026", icon: ico("circle-dot"), onSelect: () => onRepoSettings(here, "statuses") },
        { label: "Terms\u2026", icon: ico("book-a"), onSelect: () => onRepoSettings(here, "terms") },
        { label: "Types\u2026", icon: ico("braces"), onSelect: () => onRepoSettings(here, "types") },
        { label: "Icons\u2026", icon: ico("shapes"), onSelect: () => onRepoSettings(here, "icons") },
        { label: "AI access\u2026", icon: ico("bot"), onSelect: () => onPageAiAccess(here) }
      ] } : null,
      here ? { separator: true } : null,
      { label: "New repository\u2026", icon: ico("plus"), onSelect: () => onCreate("repo", null) },
      { label: "Add example pages", icon: ico("sparkles"), onSelect: () => call("onAddExamples")() }
    ].filter(Boolean) },
    { separator: true },
    { label: "Show:", icon: ico("eye"), items: [
      nameItem,
      idItem,
      { label: "Hidden files", checked: showHidden, keepOpen: true, onSelect: (on) => call("onShowHidden")(on) },
      { label: "Print mode", checked: !!props.printMode, onSelect: (on) => call("onPrintMode")(on) }
    ] },
    { label: "Sort:", icon: ico("arrow-up-down"), hint: sort.length ? sort.map((s) => SORT_LABELS[s.key]).join(", ") : "Manual", items: sortItems() },
    { label: "Settings", icon: ico("settings-2"), onSelect: onSettings },
    P.onStorage ? { label: "Storage\u2026", icon: ico("hard-drive"), hint: P.storageHint?.() || "", onSelect: () => P.onStorage() } : null,
    { label: "Graph", icon: ico("waypoints"), onSelect: () => onOpenGraph(here?.id ?? null) },
    { label: "Archive", icon: ico("archive"), onSelect: onOpenArchive },
    { label: "Trash", icon: ico("trash"), onSelect: onOpenTrash },
    { separator: true },
    ...P.vaultItems(),
    { separator: true },
    { label: "Feedback", icon: ico("message-square-text"), onSelect: onFeedback },
    currentInstallMode() !== "installed" ? { label: "Install app", icon: ico("download"), onSelect: installApp } : null,
    P.onLockNow ? { separator: true } : null,
    P.onLockNow ? { label: "Lock now", icon: ico("lock-keyhole"), onSelect: () => P.onLockNow() } : null
  ].filter(Boolean)), { width: 240 });
  el.replaceChildren(
    h(
      "div",
      { class: "brand" },
      h("button", { class: "act-new primary", title: "New page or database", "aria-haspopup": "menu", onClick: newMenu }, ico("plus"), h("span", {}, "New"), ico("chevron-down")),
      h("span", { class: "brand-spacer" }),
      iconBtn("search", "Search (Ctrl/Cmd+K)", () => {
        onClose();
        onSearch();
      }, "act-search"),
      h("button", { class: "icon act-more", title: "Workspace menu", "aria-label": "Workspace menu", "aria-haspopup": "menu", onClick: workspaceMenu }, ico("ellipsis")),
      // wide screens: pin / unpin (the sidebar slides in when the pointer touches the left edge); phones: just close
      narrowNow
        ? iconBtn("panel-left-close", "Close sidebar", onClose)
        : iconBtn(locked ? "panel-left-close" : "pin", locked ? "Hide sidebar (it slides in when you point at the left edge)" : "Keep sidebar open", onToggleLock)
    ),
    h(
      "div",
      { class: "side-list" },
      favorites.length ? h("div", { class: "side-favs", role: "group", "aria-label": "Favourites" },
        h("button", { type: "button", class: "side-section side-fold", "aria-expanded": String(favOpen), onClick: () => call("onFavOpen")(!favOpen) },
          h("span", { class: `icon twist${favOpen ? " open" : ""}`, "aria-hidden": "true" }, ico("chevron-right")), h("span", {}, "Favourites"), h("span", { class: "side-count" }, String(favorites.length))),
        ...favOpen ? favorites.flatMap((p) => item(p, 0, { tree: false, fav: true })) : []) : null,
      // the repository itself is not a row: its pages sit at the root (its settings are in \u22ef \u203a Repository)
      ...here ? [...(collapsed.has(here.id) ? [] : (children.get(here.id) || []).flatMap((c) => item(c, 0, { tree: true }))), ...templateGroup(here.id, 0), ...groupSection(here, 0)] : [h("p", { class: "hint side-empty" }, "No repository yet. Open \u22ef \u2192 Repository \u2192 New repository\u2026")],
      ...(children.get(null) || []).flatMap((p) => item(p, 0, { tree: true }))
    ),
    footer
  );
  built = { el, sig, list: el.querySelector(".side-list") };
  paintSel();
  startMarquees(el);
}
const HOLD_MS = 2e3;
const SPEED = 30;
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const watched = new WeakSet();
let ro = null;
function marqueeTiming(distance) {
  const travel = distance / SPEED * 1e3;
  const total = HOLD_MS * 2 + travel;
  return { total, from: HOLD_MS / total, to: (HOLD_MS + travel) / total };
}
// Marquees are measured in batches (all writes, one layout read, all writes) so 500 titles cost one layout, not 500.
function startMarquees(root) {
  ro ?? (ro = new ResizeObserver((entries) => {
    const live = entries.map((e) => e.target).filter((t) => t.isConnected && !fresh.has(t));
    for (const e of entries) fresh.delete(e.target); // a title's first notification repeats the pass below
    if (live.length) rollTitles(live);
  }));
  if (marqueeFrame) return; // several redraws before one frame share one pass over the latest rows
  marqueeFrame = requestAnimationFrame(() => {
    marqueeFrame = 0;
    const titles = [...root.querySelectorAll(".side-title")];
    rollTitles(titles);
    for (const t of titles) {
      if (!watched.has(t)) {
        watched.add(t);
        fresh.add(t);
        ro.observe(t);
      }
    }
  });
}
const fresh = new WeakSet();
// the long-title setting changed: re-measure every sidebar title (roll or stop rolling)
document.addEventListener("denotion:titles", () => {
  const side = document.querySelector(".side-list");
  if (side) rollTitles([...side.querySelectorAll(".side-title")]);
});
let marqueeFrame = 0;
function rollTitles(titles) {
  for (const title of titles) {
    if (!title.classList.contains("roll")) continue; // nothing is animating on a title that never rolled
    title.firstElementChild.getAnimations?.().forEach((a) => a.cancel());
    title.classList.remove("roll");
  }
  if (document.documentElement.dataset.titles === "wrap") return; // wrapped titles never roll
  const over = titles.filter((title) => title.scrollWidth - title.clientWidth > 1);
  if (!over.length || calm()) return;
  const animated = over.filter((title) => title.firstElementChild.animate);
  for (const title of animated) title.classList.add("roll");
  const dists = animated.map((title) => title.firstElementChild.scrollWidth - title.clientWidth + 12);
  animated.forEach((title, k) => {
    const d = dists[k];
    const t = marqueeTiming(d);
    title.firstElementChild.animate([
      { transform: "translateX(0)", offset: 0 },
      { transform: "translateX(0)", offset: t.from },
      { transform: `translateX(${-d}px)`, offset: t.to },
      { transform: `translateX(${-d}px)`, offset: 1 }
    ], { duration: t.total, iterations: Infinity, easing: "linear" });
  });
}
