// Page properties panel (under the title) and the property dialog. Data rules live in ../pageProps.js.
import { h } from "./dom.js";
import { ico, colorIcon } from "../icons/index.js";
import { pickEmoji } from "./emoji.js";
import { iconColorSelect } from "./iconColor.js";
import { openMenu } from "./popover.js";
import { openModal } from "./modal.js";
import { confirmDialog } from "./dialogs.js";
import { bindContextMenu } from "./contextMenu.js";
import { editorCell } from "./cellEditors.js";
import { PROP_TYPES, typeLabel, hasOptions, newProp, convertProp, cleanProp, cleanValue, safeUrl, PROPS_MAX, remapPropOptions, duplicatePropIds, propLabel } from "../pageProps.js";
import { diffOptions, optionEdit } from "../choice.js";
import { askChoice, confirmRenames } from "./columnEditor.js";
import { toast } from "./dialogs.js";
import { LABEL_MAX, uniqueName } from "../columnNames.js";
import { PROP_NAME_MAX, PROP_NAME_RULE, propNameProblem, toPropName, followPropRenames } from "../propNames.js";
import { pickPages } from "./propsShare.js";
import { effectiveProps, repoDefs, setDefs, setValue, markRepoWide, unmarkRepoWide, editDef, removeDef, moveDef, adoptLocals, cleanOwn, appliesTo, linkedCount, copyPropTo } from "../repoProps.js";

// Where the repository record comes from (set once by app.js; a panel's own `repo` / `saveRepo` options win).
let host = { repoOf: () => null, saveRepo: () => {} };
export const setPropsHost = (h) => {
  host = { ...host, ...h };
};

const typeIcon = (type) => PROP_TYPES.find((t) => t.id === type)?.icon ?? "text-initial";
/** A property's own icon (with its colour), else its type icon. */
export const propIconNode = (p) => (p?.icon ? colorIcon(p.icon, p.iconColor, typeIcon(p.type)) : ico(typeIcon(p?.type)));

/**
 * Add or edit a property. `onSave(prop, { scope })` gets the cleaned property and where it lives: "page" (only this page, the
 * default), "linked" (shared by the pages it is linked to) or "repo" (every page). Return false to keep the dialog open.
 * `prop` null = new. `scopes` shows the "Shared with" choice (needs a repository); it starts at `prop.scope` when `prop.repoWide`.
 */
export function openPropDialog(prop, onSave, { locals = [], defs = [], scopes = false } = {}) {
  // Name: an identifier (propNames.js), unique among the page's own properties (Only this page) or among the repository's
  // shared ones (Linked / Global), lower-cased and checked as it is typed. Label: free text the page shows (optional).
  // For a new property, typing a label first suggests the name until the name is edited by hand (like the column editor).
  let nameTouched = !!prop;
  const name = h("input", { type: "text", class: "prop-name-in", value: prop?.name ?? "", maxlength: PROP_NAME_MAX, placeholder: "due_date", spellcheck: false, autocapitalize: "off", autocomplete: "off", "aria-label": "Property name" });
  const labelIn = h("input", { type: "text", class: "prop-label-in", value: prop?.label ?? "", maxlength: LABEL_MAX, placeholder: prop?.name || "Shown on the page; empty shows the name", "aria-label": "Property label" });
  const nameNote = h("span", { class: "field-note prop-name-note", role: "status", "aria-live": "polite" });
  const others = () => ((scope?.value ?? "page") === "page" ? locals : defs);
  const problem = () => propNameProblem(name.value.trim(), others(), prop?.id ?? null);
  const checkName = () => {
    const n = name.value.trim();
    const bad = n ? problem() : null;
    nameNote.classList.toggle("bad", !!bad);
    nameNote.replaceChildren(...(bad ? [ico("triangle-exclamation-point"), ` ${bad}.`] : n ? [ico("circle-check"), ` Rules and references use ${n}. ${PROP_NAME_RULE}.`] : [`${PROP_NAME_RULE}. Rules and references use the name, e.g. due_date.`]));
  };
  name.addEventListener("input", () => {
    nameTouched = true;
    const at = name.selectionStart;
    const low = name.value.toLowerCase();
    if (low !== name.value) {
      name.value = low;
      try {
        name.setSelectionRange(at, at);
      } catch {}
    }
    labelIn.placeholder = name.value.trim() || "Shown on the page; empty shows the name";
    checkName();
  });
  labelIn.addEventListener("input", () => {
    if (nameTouched) return;
    const taken = new Set(others().filter((p) => p && p.id !== prop?.id).map((p) => String(p.name ?? "").toLowerCase()));
    name.value = labelIn.value.trim() ? uniqueName(toPropName(labelIn.value, others().length), taken) : "";
    checkName();
  });
  const type = h("select", { class: "prop-type-in", value: prop?.type ?? "text", "aria-label": "Property type" }, PROP_TYPES.map((t) => h("option", { value: t.id }, t.label)));
  type.value = prop?.type ?? "text";
  const options = h("textarea", { class: "prop-options-in", rows: 4, placeholder: "One option per line", "aria-label": "Options, one per line" });
  options.value = (prop?.options ?? []).join("\n");
  const optWrap = h("label", { class: "prop-opts" }, "Options (one per line)", options);
  const sync = () => {
    optWrap.hidden = !hasOptions(type.value);
  };
  type.addEventListener("change", sync);
  sync();
  const scope = scopes ? h("select", { class: "prop-scope-in", "aria-label": "Shared with" }, [["page", "Only this page"], ["linked", "Linked (shared by some pages)"], ["repo", "Global (every page in this repository)"]].map(([v, l]) => h("option", { value: v }, l))) : null;
  if (scope) scope.value = prop?.repoWide ? prop.scope : "page";
  scope?.addEventListener("change", checkName); // names are unique among page properties, or among shared ones
  checkName();
  const scopeWrap = scope ? h("label", { class: "prop-scope" }, "Shared with", scope) : null;
  // Icon: none = the type's icon. Same picker and colours as column icons (Lucide, custom repository icons, emoji).
  const look = { icon: prop?.icon ?? null, iconColor: prop?.iconColor ?? null };
  const face = h("span", { class: "col-icon-face" });
  const pickBtn = h("button", { type: "button", class: "prop-icon-pick", onClick: () => pickEmoji(pickBtn, (v, ic) => {
    look.icon = v || null;
    if (ic !== undefined) {
      look.iconColor = ic ?? null;
      colorSel.value = ic == null ? "" : String(ic);
    }
    paintIcon();
  }, { custom: true, icon: look.icon, color: look.iconColor }) });
  const colorSel = iconColorSelect({ value: look.iconColor, onChange: (c) => {
    look.iconColor = c;
    paintIcon();
  } });
  const clearBtn = h("button", { type: "button", class: "icon", title: "Use the type icon", "aria-label": "Remove the icon", onClick: () => {
    look.icon = null;
    look.iconColor = null;
    colorSel.value = "";
    paintIcon();
  } }, ico("x"));
  const paintIcon = () => {
    face.replaceChildren(look.icon ? colorIcon(look.icon, look.iconColor) : ico(typeIcon(type.value)));
    pickBtn.replaceChildren(ico("shapes"), look.icon ? " Change" : " Choose an Icon");
    colorSel.hidden = !look.icon;
    clearBtn.hidden = !look.icon;
  };
  type.addEventListener("change", paintIcon);
  paintIcon();
  const iconRow = h("div", { class: "col-icon-field" }, h("span", { class: "col-icon-label" }, "Icon"), h("div", { class: "col-icon-row" }, face, pickBtn, colorSel, clearBtn));
  const withLook = (p) => {
    const out = { ...p };
    const l = labelIn.value.trim();
    if (l) out.label = l;
    else delete out.label;
    if (look.icon) {
      out.icon = look.icon;
      if (look.iconColor != null && look.iconColor !== "") out.iconColor = look.iconColor;
      else delete out.iconColor;
    } else {
      delete out.icon;
      delete out.iconColor;
    }
    return cleanProp(out);
  };
  openModal({
    title: prop ? "Edit property" : "Add a property",
    content: h("div", { class: "prop-dialog" }, h("label", {}, "Name", name, nameNote), h("label", {}, "Label (optional)", labelIn, h("span", { class: "field-note" }, "Shown on the page instead of the name. References, automatic callouts and templates use the name.")), h("label", {}, "Type", type), iconRow, optWrap, scopeWrap),
    actions: [{ label: "Cancel" }, { label: prop ? "Save" : "Add", class: "primary prop-save", run: async () => {
      const n = name.value.trim();
      if (!n) throw new Error("Give the property a name.");
      const bad = problem();
      if (bad) throw new Error(`${bad}.`);
      const opts = options.value.split("\n").map((s) => s.trim()).filter(Boolean);
      // options are stored as text: a renamed option carries the value with it, a removed one in use is kept or cleared on request
      let edit = null;
      if (prop && hasOptions(prop.type) && hasOptions(type.value)) {
        const r = await confirmRenames(diffOptions(prop.options, opts));
        if (!r) return false;
        const vals = Array.isArray(prop.value) ? prop.value : prop.value == null || prop.value === "" ? [] : [prop.value];
        const used = r.removed.filter((o) => vals.includes(o));
        let clear = [];
        if (used.length) {
          const ans = await askChoice({
            title: "Option in use",
            message: `This page uses ${used.map((o) => `"${o}"`).join(", ")}, which is no longer in the options. Keep it (it stays an option) or clear it from this page?`,
            choices: [{ label: "Cancel", value: null }, { label: "Clear", value: "clear", class: "danger" }, { label: "Keep", value: "keep", class: "primary" }]
          });
          if (!ans) return false;
          if (ans === "clear") clear = used;
        }
        edit = optionEdit(r.renames, clear);
      }
      let next;
      if (!prop) next = newProp(n, type.value, opts);
      else {
        next = prop.type === type.value ? { ...prop } : convertProp(prop, type.value);
        if (edit) next = remapPropOptions(next, edit);
        next.name = n;
        if (hasOptions(type.value)) next.options = [...new Set([...opts])];
        next = cleanProp(next);
      }
      next = withLook(next);
      if (await onSave(next, { scope: scope?.value ?? "page" }) === false) return false;
    } }]
  });
  name.focus();
  for (const el of [name, labelIn]) el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.querySelector(".modal-actions .prop-save")?.click();
  });
}

/** Choice chooser: a checkbox list plus a field for a new option. */
function openMultiDialog(prop, onSave) {
  const chosen = new Set(prop.value ?? []);
  const list = h("div", { class: "multi-list", role: "group", "aria-label": propLabel(prop) });
  const draw = () => list.replaceChildren(...(prop.options.length ? prop.options.map((o) => h("label", { class: "multi-opt" },
    h("input", { type: "checkbox", checked: chosen.has(o), onChange: (e) => (e.target.checked ? chosen.add(o) : chosen.delete(o)) }),
    h("span", {}, o))) : [h("p", { class: "hint" }, "No options yet. Add one below.")]));
  draw();
  const add = h("input", { type: "text", maxlength: 80, placeholder: "New option", "aria-label": "New option" });
  const addIt = () => {
    const v = add.value.trim();
    if (!v) return;
    if (!prop.options.includes(v)) prop.options.push(v);
    chosen.add(v);
    add.value = "";
    draw();
  };
  add.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addIt();
    }
  });
  openModal({
    title: propLabel(prop),
    content: h("div", { class: "multi-dialog" }, list, h("div", { class: "multi-add" }, add, h("button", { type: "button", onClick: addIt }, ico("plus"), " Add"))),
    actions: [{ label: "Cancel" }, { label: "Done", class: "primary", run: () => onSave(prop.options.filter((o) => chosen.has(o)), prop.options) }]
  });
}

/** The value editor of one property. `commit(value, patch?)` saves; `patch` may carry new options. */
function valueEditor(prop, { locked, pages, commit, openPage }) {
  const col = { id: prop.id, name: prop.name, label: propLabel(prop), type: prop.type, config: { options: prop.options ?? [] } }; // label: the accessible name of the input
  if (locked) {
    const text = prop.type === "checkbox" ? (prop.value ? "Yes" : "No") : prop.type === "multi" ? (prop.value ?? []).join(", ") : prop.type === "page" ? pages.find((p) => p.id === prop.value)?.title || (prop.value ? "Untitled" : "") : String(prop.value ?? "");
    if (prop.type === "url" && safeUrl(prop.value)) return h("a", { class: "prop-ro", href: safeUrl(prop.value), target: "_blank", rel: "noopener noreferrer" }, prop.value);
    return h("span", { class: "prop-ro" }, text || h("span", { class: "hint" }, "Empty"));
  }
  switch (prop.type) {
    case "text":
    case "number":
    case "date":
    case "checkbox":
    case "select":
      return editorCell(col, prop.value, (v) => commit(v));
    case "multi": {
      const btn = h("button", { type: "button", class: "prop-multi", "aria-label": `${propLabel(prop)}: ${(prop.value ?? []).join(", ") || "empty"}. Choose options`, onClick: () => openMultiDialog({ ...prop, options: [...(prop.options ?? [])] }, (v, options) => commit(v, { options })) },
        ...((prop.value ?? []).length ? prop.value.map((v) => h("span", { class: "prop-tag" }, v)) : [h("span", { class: "hint" }, "Choose…")]));
      return btn;
    }
    case "url": {
      const input = h("input", { type: "url", value: prop.value ?? "", placeholder: "https://…", "aria-label": propLabel(prop), onChange: (e) => {
        const v = e.target.value.trim();
        const ok = !v || !!safeUrl(v);
        input.classList.toggle("invalid", !ok);
        input.title = ok ? "" : "Only http, https, mailto and relative links";
        if (ok) commit(v);
      } });
      const href = safeUrl(prop.value);
      return h("div", { class: "prop-url" }, input, href ? h("a", { class: "icon prop-open", href, target: "_blank", rel: "noopener noreferrer", title: "Open link", "aria-label": "Open link" }, ico("external-link")) : null);
    }
    case "page": {
      const sel = h("select", { "aria-label": propLabel(prop), onChange: (e) => commit(e.target.value || null) },
        h("option", { value: "" }, ""),
        pages.map((p) => h("option", { value: p.id }, p.title || "Untitled")));
      sel.value = prop.value ?? "";
      if (prop.value && !pages.some((p) => p.id === prop.value)) sel.append(h("option", { value: prop.value, selected: true }, "(page not available)"));
      const target = pages.find((p) => p.id === prop.value);
      return h("div", { class: "prop-url" }, sel, target ? h("button", { type: "button", class: "icon prop-open", title: `Open ${target.title || "Untitled"}`, "aria-label": `Open ${target.title || "Untitled"}`, onClick: () => openPage(target.id) }, ico("arrow-up-right")) : null);
    }
    default:
      return h("span", {}, String(prop.value ?? ""));
  }
}

/**
 * The properties panel of a page. `save()` stores the page; `onChange()` runs after any change (automatic callouts).
 * Returns the element; it redraws itself.
 */
export function propsPanel(page, { locked = false, pages = () => [], save, onChange = () => {}, openPage = () => {}, repo: repoOpt = null, saveRepo: saveRepoOpt = null, savePage = null }) {
  const root = h("section", { class: "page-props", "aria-label": "Properties" });
  const repo = () => (appliesTo(page) ? (repoOpt ? repoOpt() : host.repoOf(page)) : null);
  const saveRepo = (r) => (saveRepoOpt ?? host.saveRepo)(r);
  const canWide = () => !!repo();
  const sameRepo = (p) => (repoOpt ? true : host.repoOf(p)?.id === repo()?.id);
  const members = (id) => linkedCount([page, ...pages().filter((p) => p.id !== page.id)], id);
  const scopeOf = (p) => (p.repoWide ? p.scope : "page");
  // tidy-up on open: local props matching a repo-wide one take its id (value kept); values of removed ones are dropped
  if (!locked && [adoptLocals(page, repo()), cleanOwn(page, repo())].some(Boolean)) save();
  const eff = () => effectiveProps(page, repo());
  const props = () => (page.props ??= []);
  const locals = () => eff().filter((p) => !p.repoWide);
  /** After a rename: rules (callouts, groups, graph) that named the old name follow (propNames.followPropRenames). */
  const followRename = async (from, to, scope) => {
    if (!from || from === to) return;
    const r = repo();
    const all = [page, ...pages().filter((p) => p.id !== page.id), ...(r && !pages().some((p) => p.id === r.id) ? [r] : [])];
    const changedPages = followPropRenames(all, [scope === "page" ? { scope: "page", pageId: page.id, from, to } : { scope: "repo", repoId: r?.id, from, to }]);
    for (const c of changedPages) {
      if (c.id === page.id) {
        if (c.autoCallouts) page.autoCallouts = c.autoCallouts;
        continue;
      }
      if (r && c.id === r.id) {
        for (const k of ["groups", "graphRules", "autoCallouts"]) if (c[k]) r[k] = c[k];
        await saveRepo(r);
        continue;
      }
      // other pages: only their rules are saved (shared-value entries' name copies are ignored while the definition exists)
      const live = pages().find((p) => p.id === c.id);
      if (!live || !savePage || !c.autoCallouts || JSON.stringify(c.autoCallouts) === JSON.stringify(live.autoCallouts)) continue;
      live.autoCallouts = c.autoCallouts;
      await savePage(live);
    }
  };
  const changed = async () => {
    cleanOwn(page, repo());
    await save();
    onChange();
  };
  const defsChanged = (defs) => {
    const r = repo();
    setDefs(r, defs);
    return saveRepo(r);
  };
  const move = async (prop, d) => {
    if (prop.repoWide) {
      const defs = repoDefs(repo());
      const next = moveDef(defs, prop.id, d);
      if (next === defs) return;
      await defsChanged(next);
      onChange();
    } else {
      const locals = eff().filter((p) => !p.repoWide);
      const k = locals.indexOf(prop);
      if (k < 0 || k + d < 0 || k + d >= locals.length) return;
      const list = props();
      const i = list.indexOf(locals[k]);
      const j = list.indexOf(locals[k + d]);
      [list[i], list[j]] = [list[j], list[i]];
      await changed();
    }
    draw();
    root.querySelector(`[data-prop="${prop.id}"] .pp-name`)?.focus();
  };
  const edit = (prop) => openPropDialog(prop, async (next, { scope = "page" } = {}) => {
    const from = scopeOf(prop);
    const defs = repoDefs(repo());
    if (from !== "page" && scope !== "page") {
      await defsChanged(editDef(defs, prop.id, next, scope));
      setValue(page, { ...next, id: prop.id }, next.value, next.options);
    } else if (from !== "page") {
      const who = from === "linked" ? "every other page it is linked with" : "every other page in this repository";
      if (!await confirmDialog(`Make "${propLabel(prop)}" page-only? It is removed from ${who} and their values are lost.`, { title: "Make page-only", confirmLabel: "Make Page-Only" })) return false;
      const d2 = editDef(defs, prop.id, next);
      setValue(page, { ...next, id: prop.id }, next.value, next.options);
      await defsChanged(unmarkRepoWide(page, d2, prop.id));
    } else if (scope !== "page") {
      const i = props().findIndex((p) => p.id === prop.id);
      if (i >= 0) props()[i] = next;
      await defsChanged(markRepoWide(page, defs, { ...next, id: prop.id }, scope));
    } else {
      const i = props().findIndex((p) => p.id === prop.id);
      if (i >= 0) props()[i] = next;
    }
    if (next.name !== prop.name) await followRename(prop.name, next.name, scope === "page" ? "page" : "repo");
    await changed();
    draw();
  }, { locals: locals(), defs: repoDefs(repo()), scopes: canWide() });
  const remove = async (prop, all = false) => {
    if (prop.repoWide && (all || prop.scope === "repo")) {
      const who = prop.scope === "linked" ? "every page it is linked with" : "every page in this repository";
      if (!await confirmDialog(`Delete the ${prop.scope === "linked" ? "Linked" : "Global"} property "${propLabel(prop)}"? It is removed from ${who}, with all their values.`, { title: "Delete shared property", confirmLabel: "Delete From All Pages" })) return;
      await defsChanged(removeDef(repoDefs(repo()), prop.id));
    } else if (prop.repoWide) {
      // linked: only this page leaves; the definition goes when no page holds it any more
      if (!await confirmDialog(`Remove "${propLabel(prop)}" from this page? Other pages linked to it keep it.`, { title: "Remove property", confirmLabel: "Remove" })) return;
      page.props = props().filter((p) => p.id !== prop.id);
      if (!page.props.length) delete page.props;
      if (members(prop.id) === 0) await defsChanged(removeDef(repoDefs(repo()), prop.id));
    } else {
      if (!await confirmDialog(`Delete the property "${propLabel(prop)}" and its value on this page?`, { title: "Delete property", confirmLabel: "Delete Property" })) return;
      page.props = props().filter((p) => p.id !== prop.id);
      if (!page.props.length) delete page.props;
    }
    await changed();
    draw();
  };
  const copyTo = async (prop) => {
    const targets = pages().filter((p) => p.id !== page.id && appliesTo(p) && !p.template && sameRepo(p));
    const pick = await pickPages({ propName: propLabel(prop), pages: targets });
    if (!pick || !pick.ids.length) return;
    let defs = repoDefs(repo());
    const before = defs;
    const done = [];
    const skipped = [];
    for (const t of targets.filter((p) => pick.ids.includes(p.id))) {
      const r = copyPropTo(page, prop, t, repo(), defs, pick.mode);
      if (r.status === "ok") {
        defs = r.defs;
        done.push(t);
      } else skipped.push(`${t.title || "Untitled"} (${{ exists: "already has it", clash: "name clash", full: "too many properties", repo: "every page has it" }[r.status]})`);
    }
    if (done.length) {
      if (defs !== before) await defsChanged(defs);
      for (const t of done) await savePage(t);
      await changed();
      draw();
    }
    toast(`${done.length ? `Copied "${propLabel(prop)}" to ${done.length} page${done.length === 1 ? "" : "s"}.` : "Nothing copied."}${skipped.length ? ` Skipped: ${skipped.join(", ")}.` : ""}`, skipped.length && !done.length ? "error" : "info");
  };
  const menuFor = (prop, list) => {
    const same = list.filter((p) => !!p.repoWide === !!prop.repoWide);
    const k = same.indexOf(prop);
    const linked = prop.repoWide && prop.scope === "linked";
    return [
      { label: "Edit property…", icon: ico("pencil"), onSelect: () => edit(prop) },
      { label: "Move up", icon: ico("arrow-up"), disabled: k === 0, onSelect: () => move(prop, -1) },
      { label: "Move down", icon: ico("arrow-down"), disabled: k === same.length - 1, onSelect: () => move(prop, 1) },
      savePage && canWide() && !(prop.repoWide && prop.scope === "repo") ? { label: "Copy to pages…", icon: ico("copy"), onSelect: () => copyTo(prop) } : null,
      { separator: true },
      linked ? { label: "Remove from this page", icon: ico("trash"), danger: true, onSelect: () => remove(prop) } : null,
      { label: prop.repoWide ? "Delete from all pages" : "Delete property", icon: ico("trash"), danger: true, onSelect: () => remove(prop, true) }
    ].filter(Boolean);
  };
  function draw() {
    const list = eff();
    const open = !page.propsCollapsed;
    root.hidden = !list.length;
    root.classList.toggle("collapsed", !open);
    const live = pages().filter((p) => p.id !== page.id);
    const head = h("button", {
      type: "button",
      class: "pp-toggle",
      "aria-expanded": String(open),
      onClick: async () => {
        if (open) page.propsCollapsed = true;
        else delete page.propsCollapsed;
        draw();
        if (!locked) await save();
      }
    }, h("span", { class: `pp-caret${open ? " open" : ""}` }, ico("chevron-right")), h("span", {}, "Properties"), h("span", { class: "hint" }, ` ${list.length}`));
    const dups = duplicatePropIds(list);
    const rows = open ? list.map((prop) => {
      const wide = !!prop.repoWide;
      const linked = wide && prop.scope === "linked";
      const mark = linked ? `Linked with ${members(prop.id)} page${members(prop.id) === 1 ? "" : "s"}` : "Global";
      const dup = dups.has(prop.id);
      const dupNote = `Another ${wide ? "shared " : ""}property on this page has the same name`;
      const nameBtn = h("button", {
        type: "button",
        class: "pp-name",
        title: `${prop.label ? `${prop.name}: ` : ""}${typeLabel(prop.type)}${wide ? `, ${mark}` : ""}${locked ? "" : ". Click for options"}`,
        "aria-label": `${propLabel(prop)}, ${typeLabel(prop.type)}${wide ? `, ${mark}` : ""}${locked ? "" : ", property options"}`,
        "aria-haspopup": locked ? null : "menu",
        disabled: locked,
        onClick: (e) => openMenu(e.currentTarget, menuFor(prop, list), { width: 210 })
      }, propIconNode(prop), h("span", { class: "pp-name-text" }, propLabel(prop)), wide ? h("span", { class: `pp-wide${linked ? " linked" : ""}`, title: mark, "aria-label": mark }, ico(linked ? "link-2" : "library")) : null,
        dup ? h("span", { class: "pp-dup", title: dupNote, "aria-label": dupNote }, ico("triangle-exclamation-point")) : null);
      if (dup) nameBtn.setAttribute("aria-label", `${nameBtn.getAttribute("aria-label")}. ${dupNote}`);
      if (!locked) bindContextMenu(nameBtn, () => menuFor(prop, list));
      const val = valueEditor(prop, {
        locked,
        pages: live,
        openPage,
        commit: async (v, patch = {}) => {
          if (patch.options) prop.options = patch.options;
          prop.value = cleanValue(prop.type, v, prop.options ?? []);
          if (wide) {
            if (patch.options) await defsChanged(editDef(repoDefs(repo()), prop.id, prop));
            setValue(page, prop, prop.value, prop.options ?? []);
          }
          await changed();
          if (prop.type === "multi" || prop.type === "page" || prop.type === "url") draw();
        }
      });
      return h("div", { class: `pp-row t-${prop.type}${wide ? " repo-wide" : ""}`, "data-prop": prop.id }, nameBtn, h("div", { class: "pp-val" }, val));
    }) : [];
    root.replaceChildren(...[
      head,
      open ? h("div", { class: "pp-list" }, rows) : null,
      open && !locked && list.length < PROPS_MAX ? h("button", { type: "button", class: "pp-add", onClick: () => addProperty() }, ico("plus"), " Add a Property") : null
    ].filter(Boolean));
  }
  function addProperty() {
    openPropDialog(null, async (prop, { scope = "page" } = {}) => {
      if (scope !== "page") await defsChanged(markRepoWide(page, repoDefs(repo()), prop, scope));
      else props().push(prop);
      delete page.propsCollapsed;
      await changed();
      draw();
      root.querySelector(`[data-prop="${prop.id}"] .pp-val input, [data-prop="${prop.id}"] .pp-val select, [data-prop="${prop.id}"] .pp-val button`)?.focus();
    }, { locals: locals(), defs: repoDefs(repo()), scopes: canWide() });
  }
  draw();
  root.addProperty = addProperty;
  return root;
}
