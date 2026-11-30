// Page groups: dialogs and menu items (logic: ../groups.js, data operations: workspace.js addGroup / removeGroup / ...).
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { openModal } from "./modal.js";
import { confirmDialog, toast } from "./dialogs.js";
import { openMassProps } from "./massProps.js";
import { openFindReplace } from "./findReplace.js";
import { openRulesEditor } from "./autoCalloutsUi.js";
import { editRules } from "./dbPageMenu.js";
import { repoGroups, members, folderMembers, isMember, canGroup, colorNames, colorLabel, colorHue } from "../groups.js";
import { propChoices } from "../massProps.js";

const refresh = async (env) => {
  await env.refresh();
  env.rerender?.();
};
export const swatchOf = (color) => (colorHue(color) == null ? null : `oklch(0.68 0.14 ${colorHue(color)})`);
const repoById = (env, id) => env.pages().find((p) => p.id === id && p.type === "repo") ?? null;
const groupById = (env, repoId, id) => repoGroups(repoById(env, repoId)).find((g) => g.id === id) ?? null;

/** A name dialog; `run(name)` does the work (it may throw a readable Error, shown in the dialog). */
function nameDialog({ title, value = "", label = "Name", button, run }) {
  const input = h("input", { type: "text", value, maxlength: 60, placeholder: "Group name", "aria-label": label });
  openModal({
    title,
    content: h("label", {}, label, input),
    actions: [{ label: "Cancel" }, { label: button, class: "primary", run: () => run(input.value) }]
  });
  input.focus();
  input.select();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.querySelector(".modal-actions button.primary")?.click();
  });
}

/** "New group…": asks for a name, creates the group in `repoId`; `addPageId` puts that page in it. */
export function newGroupDialog(env, repoId, { addPageId = null } = {}) {
  nameDialog({ title: "New group", button: "Create", run: async (name) => {
    await env.persistence?.flush?.();
    const g = await env.ws.addGroup(repoId, name);
    if (addPageId) await env.ws.setPageGroup(addPageId, g.id, true);
    await refresh(env);
    toast(`Group "${g.name}" created.`);
  } });
}
export function renameGroupDialog(env, repoId, group) {
  nameDialog({ title: "Rename group", value: group.name, button: "Rename", run: async (name) => {
    await env.persistence?.flush?.();
    await env.ws.renameGroup(repoId, group.id, name);
    await refresh(env);
  } });
}
async function deleteGroupDialog(env, repoId, group) {
  const n = members(env.pages(), repoById(env, repoId), group.id).length;
  if (!await confirmDialog(`Delete the group "${group.name}"? The ${n} page${n === 1 ? "" : "s"} in it stay; only the group goes (its automatic callout rules too).`, { title: "Delete group", confirmLabel: "Delete Group" })) return;
  await env.persistence?.flush?.();
  await env.ws.removeGroup(repoId, group.id);
  await refresh(env);
  toast(`Group "${group.name}" deleted.`);
}

/** Property names found on `pages`, plus "Title", for the rule editor's suggestions. */
const ruleNames = (env, repo, list) => {
  const names = propChoices(list, repo).map((c) => ({ name: c.name, label: c.label ?? "" }));
  for (const db of list) if (db.type === "database") for (const c of (db.sourceId ? env.pages().find((x) => x.id === db.sourceId)?.columns : db.columns) ?? []) names.push({ name: c.name, label: c.label ?? "" });
  const seen = new Set();
  return [...names, { name: "title", label: "Title" }].filter((n) => n.name && !seen.has(n.name.toLowerCase()) && seen.add(n.name.toLowerCase()));
};
export function editGroupRules(env, repoId, group) {
  const repo = repoById(env, repoId);
  const list = members(env.pages(), repo, group.id);
  openRulesEditor({
    rules: group.autoCallouts,
    propNames: ruleNames(env, repo, list),
    where: `These rules apply to the ${list.length} page${list.length === 1 ? "" : "s"} in the group "${group.name}", their sub-pages and the rows of databases in it. They come after the rules of the page itself (or its nearest parent).`,
    onSave: async (rules) => {
      await env.persistence?.flush?.();
      await env.ws.saveGroupRules(repoId, group.id, rules);
      await refresh(env);
      toast(rules.length ? `${rules.length} automatic callout rule${rules.length === 1 ? "" : "s"} saved for "${group.name}".` : "Automatic callouts removed.");
    }
  });
}
export function setGroupProperty(env, repoId, group) {
  const repo = repoById(env, repoId);
  const list = members(env.pages(), repo, group.id);
  if (!list.length) return toast(`"${group.name}" has no pages yet. Add pages from their menu (Groups).`);
  openMassProps(env, { pages: list, repo, title: `Modify properties: ${group.name}` });
}
export function findReplaceGroup(env, repoId, group) {
  const list = members(env.pages(), repoById(env, repoId), group.id);
  if (!list.length) return toast(`"${group.name}" has no pages yet. Add pages from their menu (Groups).`);
  openFindReplace(env, { pages: list, title: `Find and replace: ${group.name}` });
}
export function setFolderProperty(env, page) {
  const all = env.pages();
  const repo = repoOfPage(all, page);
  openMassProps(env, { pages: folderMembers(all, page.id), repo, title: `Modify properties: ${page.title || "Untitled"} and sub-pages` });
}
export function findReplaceFolder(env, page) {
  openFindReplace(env, { pages: folderMembers(env.pages(), page.id), title: `Find and replace: ${page.title || "Untitled"} and sub-pages` });
}
function repoOfPage(all, page) {
  const byId = new Map(all.map((p) => [p.id, p]));
  for (let q = page, n = 0; q && n < 200; q = byId.get(q.parentId), n++) if (q.type === "repo") return q;
  return null;
}

/** Menu items for one group row in the sidebar (right-click / long-press / Shift+F10). */
export function groupMenuItems(env, repoId, group) {
  const n = group.autoCallouts?.length ?? 0;
  return [
    { label: "Rename…", icon: ico("pencil"), onSelect: () => renameGroupDialog(env, repoId, group) },
    { label: "Colour:", icon: ico("palette"), hint: colorLabel(group.color), items: [
      { label: "None", icon: ico(group.color ? "circle" : "check"), onSelect: async () => {
        await env.ws.recolorGroup(repoId, group.id, null);
        await refresh(env);
      } },
      ...colorNames().map((c) => ({ label: colorLabel(c), swatch: swatchOf(c), icon: ico(group.color === c ? "check" : "circle"), onSelect: async () => {
        await env.ws.recolorGroup(repoId, group.id, c);
        await refresh(env);
      } }))
    ] },
    { separator: true },
    { label: "Modify properties…", icon: ico("list-plus"), onSelect: () => setGroupProperty(env, repoId, group) },
    { label: "Find and replace…", icon: ico("search"), onSelect: () => findReplaceGroup(env, repoId, group) },
    { label: "Automatic callouts…", icon: ico("wand-sparkles"), hint: n ? `${n} rule${n === 1 ? "" : "s"}` : null, onSelect: () => editGroupRules(env, repoId, group) },
    { separator: true },
    { label: "Delete group", icon: ico("trash"), danger: true, onSelect: () => deleteGroupDialog(env, repoId, group) }
  ];
}

/** The "Groups:" submenu of a page menu: one checkable entry per group of its repository, then "New group…". */
export function pageGroupItem(env, page, repo) {
  if (!repo || !canGroup(page)) return null;
  const groups = repoGroups(repo);
  const mine = groups.filter((g) => isMember(page, g.id));
  return { label: "Groups:", icon: ico("layers"), hint: mine.length ? mine.map((g) => g.name).join(", ") : null, items: [
    ...groups.map((g) => ({ label: g.name, swatch: swatchOf(g.color), checked: isMember(page, g.id), keepOpen: true, onSelect: async (on) => {
      await env.persistence?.flush?.();
      await env.ws.setPageGroup(page.id, g.id, on);
      await refresh(env);
    } })),
    groups.length ? { separator: true } : null,
    { label: "New group…", icon: ico("plus"), onSelect: () => newGroupDialog(env, repo.id, { addPageId: page.id }) }
  ].filter(Boolean) };
}

/** The "Folder:" submenu (a page and its sub-pages); null when the page has no sub-pages. */
export function folderItem(env, page, all) {
  const list = folderMembers(all, page.id);
  if (list.length < 2 || page.type === "repo") return null;
  return { label: "Folder:", icon: ico("folder"), hint: `${list.length} pages`, items: [
    { label: "Modify properties…", icon: ico("list-plus"), onSelect: () => setFolderProperty(env, page) },
    { label: "Find and replace…", icon: ico("search"), onSelect: () => findReplaceFolder(env, page) },
    { label: "Automatic callouts…", icon: ico("wand-sparkles"), hint: page.autoCallouts?.length ? `${page.autoCallouts.length} rule${page.autoCallouts.length === 1 ? "" : "s"}` : null, onSelect: async () => {
      editRules(env, await env.ws.getPage(page.id) ?? page);
    } }
  ] };
}
