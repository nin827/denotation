import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { emptyTabs, sanitizeTabs, ensureTab, openTab, navigateTab, switchTab, closeTab, cycleTab, dropMissing, retitle, validHash } from "../tabsModel.js";

// Built-in tab strip for the installed app (no browser tabs there). In a normal browser tab it is never created.
// Debug override: open the app with ?tabs=1 (force on) or ?tabs=0 (force off), or set localStorage["denotion:tabs"] = "1".
const DISPLAY_MODES = ["standalone", "window-controls-overlay", "minimal-ui"];

function forced() {
  try {
    const q = new URLSearchParams(location.search).get("tabs");
    if (q === "1" || q === "0") return q === "1";
    return localStorage.getItem("denotion:tabs") === "1" ? true : null;
  } catch {
    return null;
  }
}
/** True when the app runs as an installed PWA (or the debug override says so). */
export function installedMode() {
  const f = forced();
  if (f !== null) return f;
  return DISPLAY_MODES.some((m) => matchMedia(`(display-mode: ${m})`).matches) || navigator.standalone === true;
}

/**
 * opts: { appEl, sidebarEl, getTabs() -> saved state, saveTabs(state), hashFor(id), titleOf(hash) -> string|null,
 *         exists(hash) -> bool, homeHash() -> string, go(hash) }
 */
export function createTabs(opts) {
  const { appEl, sidebarEl } = opts;
  let on = false;
  let state = emptyTabs();
  let bar = null;
  let strip = null;

  const commit = (next, { go = false, save = true } = {}) => {
    const changedActive = next.list[next.active]?.hash !== state.list[state.active]?.hash;
    state = next;
    if (save) opts.saveTabs(state);
    render();
    if (go && changedActive) opts.go(state.list[state.active].hash);
  };
  const openNew = (hash) => {
    if (!validHash(hash)) return;
    commit(openTab(state, hash, opts.titleOf(hash) ?? ""), { go: true });
  };

  function render() {
    if (!bar) return;
    const many = state.list.length > 1;
    const items = state.list.map((t, i) => {
      const active = i === state.active;
      const label = t.title || "Untitled";
      return h("div", { class: `tab${active ? " active" : ""}`, role: "presentation", "data-i": String(i) },
        h("button", { class: "tab-main", type: "button", role: "tab", "aria-selected": active ? "true" : "false", title: label, onClick: () => commit(switchTab(state, i), { go: true }) },
          h("span", { class: "tab-title" }, label)),
        many ? h("button", { class: "tab-close", type: "button", "aria-label": `Close tab ${label}`, title: "Close tab", onClick: (e) => {
          e.stopPropagation();
          commit(closeTab(state, i), { go: true });
        } }, ico("x")) : null);
    });
    strip.replaceChildren(...items);
    const el = strip.children[state.active];
    if (el) { // keep the active tab in view inside the strip (never scrolls the page)
      const l = el.offsetLeft, r = l + el.offsetWidth;
      if (l < strip.scrollLeft) strip.scrollLeft = l;
      else if (r > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = r - strip.clientWidth;
    }
  }

  function build() {
    strip = h("div", { class: "tabs-strip", role: "tablist", "aria-label": "Open pages" });
    // a middle click on a tab closes it
    strip.addEventListener("auxclick", (e) => {
      if (e.button !== 1) return;
      const tab = e.target.closest?.(".tab");
      if (!tab) return;
      e.preventDefault();
      commit(closeTab(state, Number(tab.dataset.i)), { go: true });
    });
    strip.addEventListener("mousedown", (e) => {
      if (e.button === 1) e.preventDefault(); // no autoscroll cursor
    });
    bar = h("div", { id: "tabbar", class: "tabbar" }, strip,
      h("button", { class: "tab-new", type: "button", title: "New tab", "aria-label": "New tab", onClick: () => openNew(opts.homeHash()) }, ico("plus")));
    appEl.insertBefore(bar, document.getElementById("main"));
  }

  function enable() {
    if (on) return;
    on = true;
    if (!bar) build();
    bar.hidden = false;
    appEl.dataset.tabs = "1";
    const first = ensureTab(state, location.hash, opts.titleOf(location.hash) ?? "");
    state = first;
    render();
  }
  function disable() {
    if (!on) return;
    on = false;
    if (bar) bar.hidden = true;
    delete appEl.dataset.tabs;
  }
  const sync = () => (installedMode() ? enable() : disable());

  // Ctrl/Cmd+click or middle-click on a sidebar row or an in-page link opens a new tab; in the browser these keep their default.
  const target = (e) => {
    const a = e.target.closest?.("a[href^='#']");
    if (a) return a.getAttribute("href");
    const row = e.target.closest?.(".side-item[data-id]");
    return row && sidebarEl.contains(row) ? opts.hashFor(row.dataset.id) : null;
  };
  const intercept = (e) => {
    if (!on) return;
    const hash = target(e);
    if (!validHash(hash)) return;
    e.preventDefault();
    e.stopPropagation();
    openNew(hash);
  };
  document.addEventListener("click", (e) => {
    if (e.ctrlKey || e.metaKey) intercept(e);
  }, true);
  document.addEventListener("auxclick", (e) => {
    if (e.button === 1) intercept(e);
  }, true);
  document.addEventListener("mousedown", (e) => {
    if (on && e.button === 1 && target(e)) e.preventDefault();
  }, true);
  window.addEventListener("keydown", (e) => {
    if (!on || !(e.ctrlKey || e.metaKey) || e.altKey || (e.key !== "PageDown" && e.key !== "PageUp")) return;
    e.preventDefault();
    commit(cycleTab(state, e.key === "PageUp" ? -1 : 1), { go: true });
  });
  for (const m of DISPLAY_MODES) matchMedia(`(display-mode: ${m})`).addEventListener("change", sync);

  return {
    enabled: () => on,
    openNew,
    /** After the page list is known and before the first route: restore tabs, then follow the URL (or restore the active tab). */
    init() {
      state = sanitizeTabs(opts.getTabs());
      state = dropMissing(state, opts.exists);
      sync();
      if (on && !location.hash && state.list[state.active]) history.replaceState(null, "", state.list[state.active].hash);
    },
    /** After each navigation: the active tab now shows `hash`. */
    routed(hash, title) {
      if (!on || !validHash(hash)) return;
      const cur = state.list[state.active];
      if (cur && cur.hash === hash && (!title || cur.title === title)) return;
      commit(navigateTab(ensureTab(state, hash, title), hash, title));
    },
    /** Page list changed: titles follow renames. */
    refreshTitles() {
      if (!on) return;
      const next = retitle(state, opts.titleOf);
      if (next !== state) commit(next);
    }
  };
}
