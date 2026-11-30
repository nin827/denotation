// The Terms tab of the repository dialog: terms grouped by category and subcategory (branches indented under their base
// term), search, create / edit / delete, "Add branch", and per-category default colour and icon.
// Rules and data live in ../terms.js. repoSettings.js owns the dialog and hands in `persist` (serialised saves).
import { h, debounce } from "./dom.js";
import { ico } from "../icons/index.js";
import { openMenu } from "./popover.js";
import { openModal } from "./modal.js";
import { confirmDialog, toast } from "./dialogs.js";
import { pickEmoji } from "./emoji.js";
import { HUES } from "../blocks/model.js";
import {
  MAX_TERMS, MAX_TERM_TEXT, MAX_TERM_ABBR, MAX_TERM_DEF, MAX_TERM_CAT, termDisplayOf, cleanTermDisplay, cleanTerms, cleanCategories, cleanIcon, termsOf, categoriesOf, newTerm, canBranch,
  resolveTerm, groupTerms, filterTerms, categoryNames, subcategoryNames, countTermUsers, deleteTerm, renameCategory, childrenOf,
  isGroup, canAddMember, memberTerms, groupsOf, filterByKind, MAX_LEVEL, MAX_TERM_DOMAIN, cleanDomain, termNameTaken, convertDefinitionMentions, byLevelName
} from "../terms.js";
import { buildToken } from "../blocks/inline.js";
import { termChipNode, termIcon, definitionNodes, groupBadgeText } from "./termsUi.js";
import { rollOverflowing } from "./marquee.js";

let uid = 0;
const fid = (p) => `${p}${++uid}`;
const clone = (list) => list.map((x) => ({ ...x }));
const hueName = (hue) => HUES.find(([d]) => d === hue)?.[1] ?? "";
const field = (label, control, cls = "") => h("label", { class: `ip-field rs-field ${cls}` }, h("span", {}, label), control);
const TREE_DEPTH = 6;

/** Ask what to do with the branches of a term being deleted: "delete", "keep" or null (cancel). */
function askBranches(term, count, kids) {
  return new Promise((resolve) => {
    const names = kids.slice(0, 5).map((k) => k.text).join(", ") + (kids.length > 5 ? "…" : "");
    openModal({
      title: "Delete term",
      content: h("div", {},
        h("p", {}, `Delete the term “${term.text}”? It has ${kids.length} branch${kids.length === 1 ? "" : "es"} (${names}).`),
        h("p", { class: "hint" }, count === 0 ? "No chips on pages use them." : `${count} chip${count === 1 ? "" : "s"} use${count === 1 ? "s" : ""} it and its branches. They show “Not found” once deleted.`),
        h("p", { class: "hint" }, "Keep the branches as plain terms, or delete them as well?")),
      actions: [
        { label: "Cancel" },
        { label: "Keep Branches", run: () => resolve("keep") },
        { label: "Delete Branches Too", class: "danger", run: () => resolve("delete") }
      ],
      onClose: () => resolve(null)
    });
  });
}

/**
 * Build the panel. `current()` returns the live repository page; `persist(patch)` saves fields of it (null removes one);
 * `countLists()` resolves every block list in the workspace (pages and rows) for usage counts.
 */
export function createTermsPanel({ current, persist, countLists }) {
  const panel = h("div", { class: "rs-panel tm", role: "tabpanel" });
  let terms = clone(cleanTerms(termsOf(current())));
  let cats = cleanCategories(clone(categoriesOf(current())));
  let query = "";
  let kind = "all"; // list filter: all | groups | L<n>
  const collapsed = new Set(); // group ids whose contents are folded
  const foldedCats = new Set(); // category names whose terms are folded away (kept while the panel is open)
  let editing = null;
  let focusNext = null;
  let focusPick = false;

  let mode = termDisplayOf(current()); // how the repository shows terms: full | abbr | both
  const save = () => persist({
    terms: cleanTerms(terms).length ? cleanTerms(terms) : null,
    termCategories: cleanCategories(cats).length ? cleanCategories(cats) : null,
    termDisplay: mode === "full" && current()?.termDisplay === undefined ? null : mode
  });
  const saveSoon = debounce(save, 300);
  const resOf = (t) => resolveTerm(terms, cats, t.id, mode);
  const hasQuery = (t, q) => t.text.toLowerCase().includes(q) || (!!t.abbr && t.abbr.toLowerCase().includes(q));
  const startsQuery = (t, q) => t.text.toLowerCase().startsWith(q) || (!!t.abbr && t.abbr.toLowerCase().startsWith(q));
  const catOf = (name) => cats.find((c) => c.name.toLowerCase() === name.toLowerCase());
  const setCatDefault = (name, key, value) => {
    let c = catOf(name);
    if (!c) cats.push(c = { name });
    if (value == null) delete c[key];
    else c[key] = value;
    if (c.hue === undefined && !c.icon) cats = cats.filter((x) => x !== c);
  };

  // ---------- pickers ----------
  const hueSelect = (value, inheritedLabel, onChange, label) => {
    const sel = h("select", { "aria-label": label, style: "font-size:16px" },
      h("option", { value: "" }, inheritedLabel),
      ...HUES.map(([deg, nm]) => h("option", { value: deg, selected: value === deg }, nm)));
    sel.addEventListener("change", () => onChange(sel.value === "" ? null : Number(sel.value)));
    return sel;
  };
  const iconControl = (value, inherited, onChange, label) => {
    const shown = value ?? inherited;
    const btn = h("button", { type: "button", class: "tm-icon-btn", "aria-label": `${label}: ${shown ? "change" : "choose"}`, title: label },
      shown ? termIcon(shown) : ico("plus"), h("span", {}, shown ? (value ? "" : " inherited") : " none"));
    btn.addEventListener("click", () => pickEmoji(btn, (v) => onChange(v ? cleanIcon(v) : null), { removable: !!value }));
    const emoji = h("input", { type: "text", maxlength: 8, placeholder: "Emoji", "aria-label": `${label} (emoji)`, value: value && !value.startsWith("icon:") ? value : "", style: "font-size:16px;width:5.5em" });
    emoji.addEventListener("change", () => {
      const v = emoji.value.trim();
      if (!v) return onChange(null);
      const ok = cleanIcon(v);
      if (!ok || ok.startsWith("icon:")) {
        toast("Use an emoji or choose an icon.", "error");
        emoji.value = "";
        return;
      }
      onChange(ok);
    });
    const clear = value ? h("button", { type: "button", class: "icon", title: `Remove ${label.toLowerCase()}`, "aria-label": `Remove ${label.toLowerCase()}`, onClick: () => onChange(null) }, ico("x")) : null;
    return h("div", { class: "tm-icon-row" }, btn, emoji, clear);
  };

  // ---------- group members ----------
  /** The "Members" area of the editor: member chips with remove buttons and an "Add member…" search. */
  function membersArea(t, showErr) {
    const box = h("div", { class: "ip-field rs-field tm-members", "data-members": t.text });
    if (!isGroup(t)) {
      box.append(h("span", {}, "Group"), h("button", { type: "button", class: "tm-make-group", onClick: () => {
        t.members = [];
        save();
        draw();
      } }, ico("layers"), " Make This a Group"), h("p", { class: "hint" }, "A group holds other terms and groups as members."));
      return box;
    }
    const mem = memberTerms(terms, t.id);
    const chips = h("div", { class: "tm-chips" }, ...mem.length ? mem.map((m) => h("span", { class: "tm-member" },
      termChipNode(resOf(m) ?? { text: m.text }, { tag: "span" }),
      isGroup(m) ? h("span", { class: "tm-badge is-group" }, "group") : null,
      h("button", { type: "button", class: "icon", title: `Remove ${m.text} from this group`, "aria-label": `Remove ${m.text}`, onClick: () => {
        t.members = t.members.filter((x) => x !== m.id);
        save();
        draw();
      } }, ico("x")))) : [h("span", { class: "hint" }, "No members yet.")]);
    const input = h("input", { type: "search", class: "tm-pick-in", placeholder: "Add member…", "aria-label": "Add member", autocomplete: "off", style: "font-size:16px" });
    const results = h("div", { class: "tm-pick-list", role: "listbox", "aria-label": "Terms to add" });
    const drawResults = () => {
      const q = input.value.trim().toLowerCase();
      const have = new Set(t.members);
      const found = terms.filter((x) => x.id !== t.id && !have.has(x.id) && (!q || hasQuery(x, q)))
        .sort(byLevelName).slice(0, 8);
      results.replaceChildren(...found.map((x) => {
        const ok = canAddMember(terms, t.id, x.id);
        return h("button", { type: "button", role: "option", class: `tm-pick-item${ok ? "" : " is-blocked"}`, "aria-disabled": ok ? null : "true", "data-pick": x.text,
          onClick: () => {
            if (!canAddMember(terms, t.id, x.id)) return showErr(`Can't add “${x.text}”: it already contains “${t.text}” (that would make a loop).`);
            showErr("");
            t.members = [...t.members, x.id];
            focusPick = true;
            save();
            draw();
          } }, termChipNode(resOf(x) ?? { text: x.text }, { tag: "span" }), x.domain ? h("span", { class: "tm-domain", title: "Domain" }, x.domain) : null, ok ? null : h("span", { class: "hint" }, "Would create a loop"));
      }));
    };
    input.addEventListener("input", drawResults);
    input.addEventListener("focus", drawResults);
    box.append(h("span", {}, `Members (${mem.length})`), chips, input, results);
    if (!mem.length) box.append(h("button", { type: "button", class: "tm-ungroup", onClick: () => {
      delete t.members;
      save();
      draw();
    } }, "Not a group"));
    const inside = groupsOf(terms, t.id);
    if (inside.length) box.append(h("p", { class: "hint" }, `Inside: ${inside.map((g) => g.text).join(", ")}`));
    return box;
  }
  /** Nested list of a group's members (sub-groups indented), cycle-safe and depth-limited. */
  function tree(g, path = new Set([g.id]), depth = 1) {
    const ul = h("ul", { class: "tm-tree-list" });
    for (const m of memberTerms(terms, g.id)) {
      const sub = isGroup(m);
      const li = h("li", { "data-tree": m.text }, termChipNode(resOf(m) ?? { text: m.text }, { tag: "span" }),
        sub ? h("span", { class: "tm-badge is-group" }, groupBadgeText(resOf(m) ?? {})) : null);
      if (sub && !path.has(m.id) && depth < TREE_DEPTH) li.append(tree(m, new Set([...path, m.id]), depth + 1));
      else if (sub && depth >= TREE_DEPTH) li.append(h("span", { class: "hint" }, " …"));
      ul.append(li);
    }
    return ul;
  }

  // ---------- editor ----------
  function editor(t) {
    const err = h("div", { class: "rp-error rs-err", role: "alert" });
    const showErr = (m) => err.replaceChildren(...m ? [ico("info"), ` ${m}`] : []);
    const text = h("input", { type: "text", maxlength: MAX_TERM_TEXT, value: t.text, autocomplete: "off", style: "font-size:16px", "aria-label": "Term text" });
    text.addEventListener("input", () => {
      if (!text.value.trim()) return showErr("Enter the term text.");
      if (termNameTaken(terms, text.value, t.domain ?? "", t.id)) return showErr(t.domain ? `Another term in the domain “${t.domain}” already has that name.` : "Another term without a domain already has that name. Give one of them a domain.");
      showErr("");
      t.text = text.value;
      saveSoon();
    });
    text.addEventListener("change", () => {
      if (!text.value.trim()) text.value = t.text;
      showErr("");
      draw();
    });
    const dlDom = fid("tmd");
    const domIn = h("input", { type: "text", maxlength: MAX_TERM_DOMAIN, value: t.domain ?? "", list: dlDom, autocomplete: "off", placeholder: "Optional, for example stat", style: "font-size:16px", "aria-label": "Domain" });
    domIn.addEventListener("change", () => {
      const raw = domIn.value.trim();
      const v = cleanDomain(raw);
      if (raw && !v) return showErr("A domain uses letters, digits, _ and - only.");
      if (termNameTaken(terms, t.text, v, t.id)) return showErr(`Another term named “${t.text}” is already in ${v ? `the domain “${v}”` : "no domain"}.`);
      showErr("");
      if (v) t.domain = v;
      else delete t.domain;
      save();
      draw();
    });
    const abbrIn = h("input", { type: "text", maxlength: MAX_TERM_ABBR, value: t.abbr ?? "", autocomplete: "off", placeholder: "Optional, for example STN", style: "font-size:16px", "aria-label": "Abbreviation" });
    abbrIn.addEventListener("input", () => {
      const v = abbrIn.value.replace(/\s+/g, " ").trim();
      if (v) t.abbr = v;
      else delete t.abbr;
      saveSoon();
    });
    abbrIn.addEventListener("change", () => {
      abbrIn.value = t.abbr ?? "";
      draw();
    });
    const def = h("textarea", { rows: 3, maxlength: MAX_TERM_DEF, "aria-label": "Definition", placeholder: "Shown on hover, focus or tap. Type @ to mention a term.", style: "font-size:16px" });
    def.value = t.definition ?? "";
    const defPrev = h("div", { class: "tm-def-prev" });
    const preview = () => defPrev.replaceChildren(...t.definition && t.definition.includes("{{term:") ? [h("span", { class: "hint" }, "Shown as "), ...definitionNodes(resOf(t)?.definitionParts)] : []);
    preview();
    // @ suggestions: typing @ and letters lists matching terms; choosing one inserts its {{term:id}} token
    const sugg = h("div", { class: "tm-sugg", role: "listbox", "aria-label": "Mention a term", hidden: true });
    let mention = null;
    let suggList = [];
    let suggActive = 0;
    const closeSugg = () => {
      sugg.hidden = true;
      mention = null;
    };
    const changed = () => {
      if (def.value.trim()) t.definition = def.value;
      else delete t.definition;
      preview();
      saveSoon();
    };
    const choose = (x) => {
      const token = buildToken("term", [x.id]);
      if (!token || !mention) return closeSugg();
      const next = `${def.value.slice(0, mention.start)}${token}${def.value.slice(mention.end)}`;
      if (next.length > MAX_TERM_DEF) {
        closeSugg();
        return toast(`A definition holds up to ${MAX_TERM_DEF} characters.`, "error");
      }
      const caret = mention.start + token.length;
      def.value = next;
      def.setSelectionRange(caret, caret);
      closeSugg();
      def.focus();
      changed();
    };
    const drawSugg = () => {
      sugg.replaceChildren(...suggList.map((x, i) => h("button", {
        type: "button", role: "option", class: `tm-sugg-item${i === suggActive ? " active" : ""}`, "aria-selected": String(i === suggActive),
        onMousedown: (e) => e.preventDefault(), onClick: () => choose(x)
      }, termChipNode(resolveTerm(terms, cats, x.id, mode) ?? { text: x.text }, { tag: "span" }), x.domain ? h("span", { class: "tm-domain", title: "Domain" }, x.domain) : null)));
    };
    const updateSugg = () => {
      const pos = def.selectionStart ?? 0;
      const m = /(^|[\s(])@([^\s@{}]{0,40})$/.exec(def.value.slice(0, pos));
      if (!m) return closeSugg();
      const q = m[2].toLowerCase();
      suggList = terms.filter((x) => x.id !== t.id && (!q || hasQuery(x, q)))
        .sort((a, b) => Number(startsQuery(b, q)) - Number(startsQuery(a, q)) || byLevelName(a, b))
        .slice(0, 6);
      if (!suggList.length) return closeSugg();
      mention = { start: pos - m[2].length - 1, end: pos };
      suggActive = Math.min(suggActive, suggList.length - 1);
      sugg.hidden = false;
      drawSugg();
    };
    // a typed @Name (a term's name, abbreviation or domain:name) followed by a space or punctuation becomes a term chip
    const convertTyped = (atEnd) => {
      if (def.value.includes("@") === false) return;
      const pos = def.selectionStart ?? def.value.length;
      const all = convertDefinitionMentions(def.value, terms, { atEnd, selfId: t.id });
      if (!all.count || all.text.length > MAX_TERM_DEF) return;
      const caret = convertDefinitionMentions(def.value.slice(0, pos), terms, { atEnd: false, selfId: t.id }).text.length;
      def.value = all.text;
      def.setSelectionRange(caret, caret);
      closeSugg();
      changed();
    };
    def.addEventListener("input", () => {
      changed();
      convertTyped(false);
      updateSugg();
    });
    def.addEventListener("change", () => convertTyped(true));
    def.addEventListener("click", updateSugg);
    def.addEventListener("keydown", (e) => {
      if (sugg.hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        suggActive = (suggActive + (e.key === "ArrowDown" ? 1 : -1) + suggList.length) % suggList.length;
        drawSugg();
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        choose(suggList[suggActive]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeSugg();
      }
    });
    def.addEventListener("blur", () => setTimeout(closeSugg, 120));
    const isBranch = !!t.parentId;
    const r = resOf(t);
    const dlCat = fid("tmc");
    const dlSub = fid("tms");
    const catIn = h("input", { type: "text", maxlength: MAX_TERM_CAT, value: t.category ?? "", list: dlCat, autocomplete: "off", style: "font-size:16px", placeholder: isBranch && r?.category ? `Inherited: ${r.category}` : "Optional", "aria-label": "Category" });
    const subIn = h("input", { type: "text", maxlength: MAX_TERM_CAT, value: t.subcategory ?? "", list: dlSub, autocomplete: "off", style: "font-size:16px", placeholder: isBranch && r?.subcategory ? `Inherited: ${r.subcategory}` : "Optional", "aria-label": "Subcategory", disabled: !t.category && !isBranch });
    catIn.addEventListener("change", () => {
      const v = catIn.value.trim().slice(0, MAX_TERM_CAT);
      if (v) t.category = v;
      else {
        delete t.category;
        delete t.subcategory;
      }
      save();
      draw();
    });
    subIn.addEventListener("change", () => {
      const v = subIn.value.trim().slice(0, MAX_TERM_CAT);
      if (v && (t.category || isBranch)) t.subcategory = v;
      else delete t.subcategory;
      save();
      draw();
    });
    const noOwn = { ...t };
    delete noOwn.hue;
    delete noOwn.icon;
    const inh = resolveTerm(terms.map((x) => x.id === t.id ? noOwn : x), cats, t.id, mode);
    const hue = hueSelect(t.hue ?? null, inh?.hue != null ? `Inherit (${hueName(inh.hue)})` : "None", (v) => {
      if (v === null) delete t.hue;
      else t.hue = v;
      save();
      draw();
    }, "Colour");
    const icon = iconControl(t.icon ?? null, inh?.icon ?? null, (v) => {
      if (v) t.icon = v;
      else delete t.icon;
      save();
      draw();
    }, "Icon");
    let parent = null;
    if (childrenOf(terms, t.id).length) parent = h("p", { class: "hint" }, `Base term with ${childrenOf(terms, t.id).length} branch${childrenOf(terms, t.id).length === 1 ? "" : "es"}.`);
    else {
      const bases = terms.filter((x) => canBranch(terms, t.id, x.id)).sort((a, b) => a.text.localeCompare(b.text));
      // a type-to-filter box (term names are unique): empty = a base term
      const listId = `tm-bases-${t.id}`;
      const cur = bases.find((b) => b.id === t.parentId);
      const sel = h("input", { type: "search", "aria-label": "Branch of", list: listId, placeholder: "None (a base term). Type to search", value: cur?.text ?? "", autocomplete: "off", style: "font-size:16px" });
      const opts = h("datalist", { id: listId }, ...bases.map((b) => h("option", { value: b.text })));
      sel.addEventListener("change", () => {
        const v = sel.value.trim().toLowerCase();
        const hit = v ? bases.find((b) => b.text.toLowerCase() === v) : null;
        if (v && !hit) {
          toast(`No base term named "${sel.value.trim()}".`, "error");
          sel.value = cur?.text ?? "";
          return;
        }
        if (hit) t.parentId = hit.id;
        else delete t.parentId;
        save();
        draw();
      });
      parent = field("Branch of", h("div", {}, sel, opts));
    }
    const lvl = h("select", { "aria-label": "Level", style: "font-size:16px" },
      ...Array.from({ length: MAX_LEVEL + 1 }, (_, n) => h("option", { value: n, selected: (t.level ?? 0) === n }, n === 0 ? "0 (default)" : String(n))));
    lvl.addEventListener("change", () => {
      if (Number(lvl.value) > 0) t.level = Number(lvl.value);
      else delete t.level;
      save();
      draw();
    });
    const sample = h("div", { class: "tm-sample" }, h("span", { class: "hint" }, "Preview "), termChipNode(r ?? { text: t.text }, { tag: "span" }));
    const done = h("button", { type: "button", class: "tm-done", onClick: () => {
      editing = null;
      draw();
    } }, ico("check"), " Done");
    const del = h("button", { type: "button", class: "danger rs-del", onClick: () => remove(t) }, ico("trash"), " Delete");
    const box = h("div", { class: "rs-item tm-editor", "data-editing": t.text },
      h("div", { class: "rs-grid tm-grid-2" }, field("Text (full name)", text), field("Abbreviation", abbrIn)),
      field("Domain", domIn),
      h("datalist", { id: dlDom }, ...[...new Set(terms.map((x) => x.domain).filter(Boolean))].sort().map((d) => h("option", { value: d }))),
      parent,
      field("Definition", def), sugg, defPrev,
      h("div", { class: "rs-grid tm-grid-2" }, field("Category", catIn), field("Subcategory", subIn)),
      h("datalist", { id: dlCat }, ...categoryNames(terms).map((c) => h("option", { value: c }))),
      h("datalist", { id: dlSub }, ...subcategoryNames(terms, t.category ?? r?.category ?? "").map((c) => h("option", { value: c }))),
      h("div", { class: "rs-grid tm-grid-2" }, field("Colour", hue), h("div", { class: "ip-field rs-field" }, h("span", {}, "Icon (right of the text)"), icon)),
      field("Level", lvl), membersArea(t, showErr),
      err, sample, h("div", { class: "rs-actions" }, del, done));
    return box;
  }

  // ---------- actions ----------
  async function remove(t) {
    const kids = childrenOf(terms, t.id);
    const lists = await countLists();
    const own = countTermUsers(lists, terms, t.id, false);
    const all = countTermUsers(lists, terms, t.id, true);
    let mode = "keep";
    if (kids.length) {
      mode = await askBranches(t, all, kids);
      if (!mode) return;
    } else {
      const used = own === 0 ? "No chips use it." : `${own} chip${own === 1 ? "" : "s"} on pages use it and will show “Not found”.`;
      if (!await confirmDialog(`Delete the term “${t.text}”? ${used}`, { title: "Delete term", confirmLabel: "Delete" })) return;
    }
    const res = deleteTerm(terms, t.id, mode, cats);
    terms = clone(res.terms);
    if (res.removed.includes(editing)) editing = null;
    draw();
    await save();
    toast("Term deleted.");
  }
  function add(parentId = null) {
    if (terms.length >= MAX_TERMS) return toast(`A repository can hold up to ${MAX_TERMS} terms. Delete one first.`, "error");
    let name = parentId ? "New branch" : "New term";
    let n = 1;
    while (terms.some((x) => x.text.toLowerCase() === name.toLowerCase())) name = `${parentId ? "New branch" : "New term"} ${++n}`;
    const t = newTerm(name, parentId ? { parentId } : {});
    if (!t) return;
    terms.push(t);
    query = "";
    kind = "all";
    editing = t.id;
    focusNext = t.id;
    draw();
    save();
  }
  function menuFor(t, anchor) {
    const items = [
      { label: "Edit", icon: ico("pencil"), onSelect: () => {
        editing = editing === t.id ? null : t.id;
        focusNext = editing;
        draw();
      } },
      !t.parentId ? { label: "Add branch", icon: ico("git-branch-plus"), onSelect: () => add(t.id) } : null,
      { separator: true },
      { label: "Delete…", icon: ico("trash"), danger: true, onSelect: () => remove(t) }
    ].filter(Boolean);
    openMenu(anchor, items, { width: 200 });
  }

  // ---------- list ----------
  function row(t, depth) {
    const r = resOf(t);
    const more = h("button", { type: "button", class: "icon tm-more", title: "Term menu", "aria-label": `Menu for ${t.text}`, "aria-haspopup": "menu" }, ico("ellipsis"));
    more.addEventListener("click", () => menuFor(t, more));
    const edit = h("button", { type: "button", class: "icon", title: "Edit term", "aria-label": `Edit ${t.text}`, "aria-expanded": String(editing === t.id) }, ico("pencil"));
    edit.addEventListener("click", () => {
      editing = editing === t.id ? null : t.id;
      focusNext = editing;
      draw();
    });
    const branch = t.parentId && r.parent ? `Branch of ${r.parent.text}` : null;
    // always its own line under the name; wraps or rolls as Settings > Long titles says (CSS + rollMeta)
    const metaText = [branch, branch && r.definition ? " · " : null, ...r.definition ? definitionNodes(r.definitionParts) : []].filter(Boolean);
    const meta = metaText.length ? h("div", { class: "tm-meta", title: [branch, r.definition].filter(Boolean).join(" · ") }, h("span", { class: "tm-meta-text" }, ...metaText)) : null;
    const kids = childrenOf(terms, t.id).length;
    const badge = r.isGroup || r.level
      ? h("span", { class: `tm-badge${r.isGroup ? " is-group" : ""}`, title: r.isGroup ? `Group of ${t.members.length}` : "Level" }, r.isGroup ? ico("layers") : null, ` ${groupBadgeText(r)}`)
      : null;
    return h("div", { class: `tm-row${depth ? " is-branch" : ""}`, "data-term": t.text, role: "listitem" },
      h("div", { class: "tm-main" }, termChipNode(r, { tag: "span" }), t.domain ? h("span", { class: "tm-domain", title: "Domain" }, t.domain) : null, badge, kids ? h("span", { class: "tm-count", title: `${kids} branch${kids === 1 ? "" : "es"}` }, ico("git-branch"), ` ${kids}`) : null,
        meta),
      h("div", { class: "tm-acts" }, edit, more));
  }
  function defaults(names) {
    if (!names.length) return null;
    return h("details", { class: "tm-defaults", open: cats.length > 0 },
      h("summary", {}, ico("palette"), " Category colour and icon"),
      h("p", { class: "hint" }, "Terms in a category use its colour and icon unless they set their own. Branches follow their base term."),
      ...names.map((name) => {
        const c = catOf(name) ?? {};
        const nm = h("input", { type: "text", maxlength: MAX_TERM_CAT, value: name, "aria-label": `Rename category ${name}`, style: "font-size:16px" });
        nm.addEventListener("change", () => {
          const v = nm.value.trim();
          if (!v || v === name) return void (nm.value = name);
          const res = renameCategory(terms, cats, name, v);
          terms = clone(res.terms);
          cats = clone(res.categories);
          draw();
          save();
        });
        const hue = hueSelect(c.hue ?? null, "None", (v) => {
          setCatDefault(name, "hue", v);
          save();
          draw();
        }, `Colour for ${name}`);
        const icon = iconControl(c.icon ?? null, null, (v) => {
          setCatDefault(name, "icon", v || null);
          save();
          draw();
        }, `Icon for ${name}`);
        return h("div", { class: "tm-def-row", "data-category": name }, field("Category", nm), field("Colour", hue), h("div", { class: "ip-field rs-field" }, h("span", {}, "Icon"), icon));
      }));
  }
  function draw() {
    const kindIds = new Set(filterByKind(terms, kind).map((x) => x.id));
    const keep = new Set([...filterTerms(terms, query, mode)].filter((id) => kindIds.has(id)));
    const groups = groupTerms(terms, keep);
    const search = h("input", { type: "search", class: "ip-search tm-search", placeholder: "Search terms…", "aria-label": "Search terms", value: query, autocomplete: "off", style: "font-size:16px" });
    search.addEventListener("input", () => {
      query = search.value;
      const pos = search.selectionStart;
      draw();
      const s = panel.querySelector(".tm-search");
      s?.focus();
      s?.setSelectionRange(pos, pos);
    });
    const kindSel = h("select", { class: "tm-kind", "aria-label": "Show", style: "font-size:16px" },
      h("option", { value: "all" }, "All terms"), h("option", { value: "groups" }, "Groups only"),
      ...Array.from({ length: MAX_LEVEL + 1 }, (_, n) => h("option", { value: `L${n}` }, `Level ${n}`)));
    kindSel.value = kind;
    kindSel.addEventListener("change", () => {
      kind = kindSel.value;
      draw();
    });
    const showSel = h("select", { class: "tm-show", "aria-label": "Show terms as", style: "font-size:16px" },
      h("option", { value: "full" }, "Full name"), h("option", { value: "abbr" }, "Abbreviation"), h("option", { value: "both" }, "Both: Full name (ABBR)"));
    showSel.value = mode;
    showSel.addEventListener("change", () => {
      mode = cleanTermDisplay(showSel.value);
      draw();
      save();
    });
    const names = categoryNames(terms);
    const body = [];
    for (const g of groups) {
      // each category folds open / closed from its heading (a search shows every match)
      const catKey = g.category || "";
      const inner = [];
      const cat = h("details", { class: "tm-catgroup", open: !!query.trim() || !foldedCats.has(catKey) },
        h("summary", { class: "tm-cat" }, g.category ? [ico("tags"), ` ${g.category}`] : "No category",
          h("span", { class: "tm-cat-count" }, `(${g.subs.reduce((n, x) => n + x.items.length, 0)})`)));
      cat.addEventListener("toggle", () => {
        if (query.trim()) return;
        if (cat.open) foldedCats.delete(catKey);
        else foldedCats.add(catKey);
      });
      body.push(cat);
      const push = (...els) => inner.push(...els);
      for (const s of g.subs) {
        if (s.sub) push(h("h5", { class: "tm-sub" }, s.sub));
        for (const { term, depth } of s.items) {
          push(row(term, depth));
          if (isGroup(term) && term.members.length) {
            const det = h("details", { class: "tm-tree", open: !collapsed.has(term.id), "data-tree-of": term.text },
              h("summary", {}, `${term.members.length} member${term.members.length === 1 ? "" : "s"}`), tree(term));
            det.addEventListener("toggle", () => {
              if (det.open) collapsed.delete(term.id);
              else collapsed.add(term.id);
            });
            push(det);
          }
          if (editing === term.id) push(editor(term));
        }
      }
      cat.append(...inner);
    }
    panel.replaceChildren(...[
      h("p", { class: "hint rs-help" }, "Name a word once, use it anywhere in this repository. Type ", h("code", {}, "@name"), " or ", h("code", {}, "/Term"), " in text for a bold chip. Edit it here and every chip updates."),
      h("div", { class: "tm-bar" }, search, kindSel, h("label", { class: "tm-showas" }, h("span", { class: "hint" }, "Show terms as "), showSel), h("button", { type: "button", class: "rs-add-term", onClick: () => add() }, ico("plus"), " Add Term")),
      defaults(names),
      h("div", { class: "tm-list", role: "list", "aria-label": "Terms" }, ...body.length ? body : [h("div", { class: "ip-empty" }, terms.length ? "No terms match." : "No terms yet.")])
    ].filter(Boolean));
    requestAnimationFrame(() => panel.isConnected && rollOverflowing(panel.querySelectorAll(".tm-meta")));
    if (focusPick) {
      focusPick = false;
      panel.querySelector(".tm-pick-in")?.focus();
    }
    if (focusNext) {
      const id = focusNext;
      focusNext = null;
      const el = panel.querySelector(".tm-editor input");
      if (editing === id && el) {
        el.focus();
        el.select();
        el.scrollIntoView({ block: "nearest" });
      }
    }
  }
  draw();
  return { el: panel, redraw: draw };
}
