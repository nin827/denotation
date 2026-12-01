import { config } from "./config.js";
import { createStore } from "./store.js";
import { registerFlushHook } from "./adapters/indexeddb.js";
import { newBlock } from "./blocks/model.js";
import { batchLabel, skippedNote } from "./pageSelect.js";
import { isTrashed, isHidden, isArchived, inTemplate, createWorkspace } from "./workspace.js";
import { h } from "./ui/dom.js";
import { ico } from "./icons/index.js";
import { renderSidebar, activeRepo } from "./ui/sidebar.js";
import { createLayout } from "./ui/layout.js";
import { openModal } from "./ui/modal.js";
import { setPrintMode, setPrintSetup } from "./ui/printMode.js";
import { setRowCreator } from "./ui/relationEditors.js";
import { loadPrefs, applyPrefs, savePrefs, openSettings } from "./ui/appearance.js";
import { toast, errorToast, confirmDialog } from "./ui/dialogs.js";
import { pickCsv } from "./ui/csvFile.js";
import { createVaultUi } from "./ui/vaultUi.js";
import { createFolderAdapter, folderSupported } from "./adapters/folder.js";
import { handleRedirect, cloudConfigured, defaultTokenLock, finishDeferredRedirect } from "./adapters/oauth.js";
import { renderDatabase } from "./ui/dbView.js";
import { loadRelated, hasRelations, applyRollups } from "./relations.js";
import { duplicateWithProps } from "./ui/propsShare.js";
import { setPropsHost } from "./ui/propsPanel.js";
import { makePersistence, renderRowPage, renderHeader, renderDocPage, archiveWithConfirm, openExportWindow } from "./ui/pageView.js";
import { renderTrash, renderArchive, openQuickFind } from "./ui/workspaceViews.js";
import { openRepoRename } from "./ui/repoRename.js";
import { openPageId } from "./ui/pageRefs.js";
import { openDbRename } from "./ui/dbRename.js";
import { openFeedback } from "./ui/feedback.js";
import { openAiAccess, openPageAiAccess } from "./ui/aiAccess.js";
import { openRepoSettings, installFormulaConstants } from "./ui/repoSettings.js";
import { openRepoTypes } from "./ui/repoTypes.js";
import { setTypesProvider, cleanTypes } from "./typeLibrary.js";
import { hasPin, onUnlock } from "./lock.js";
import { lockSync, reaction } from "./lockSync.js";
import { createLockScreen } from "./ui/lock.js";
import { securitySection, openResetDialog, followReset, finishPendingReset, openUnlockKeyDialog, runBrowserJob } from "./ui/security.js";
import { createKeyring } from "./crypto.js";
import { closePopovers } from "./ui/popover.js";
import { setDataSource } from "./sources.js";
import { registerServiceWorker, requestPersistence, withTimeout } from "./pwa.js";
import { renderGraphPage, followLocalGraph, closeLocalGraph } from "./ui/graphView.js";
// Feature plug-ins: each registers its chip kinds, slash entries and block types on import.
import "./ui/plugins/links.js";
import "./ui/plugins/images.js";
import "./ui/plugins/terms.js";
import "./ui/plugins/techRefs.js";
import { setStructuredEnv } from "./ui/structuredEditor.js";
import { setCustomIconSource } from "./iconRegistry.js";
import { openIconsPanel } from "./ui/iconsPanel.js";
import { setTermProvider } from "./structured.js";
import { setRefProvider } from "./choice.js";
import { findRepo } from "./constants.js";
import { effectiveProps } from "./repoProps.js";
import { printSetupOf } from "./exportOpts.js";
import { termsOf, resolveIn, termDisplayOf, termLabel, findTermByName, findTermByRef } from "./terms.js";
import { refsChanged } from "./ui/termsUi.js";
import "./ui/plugins/flowchart.js";
import "./ui/plugins/math.js";
import "./ui/plugins/plot.js";
import "./ui/plugins/chart.js";
import { focusBlock } from "./ui/blockRefs.js";
import { focusFlowBox } from "./ui/flowBlock.js";
import { createTabs } from "./ui/tabs.js";

const appEl = document.getElementById("app");
const loginEl = document.getElementById("login");
const sidebarEl = document.getElementById("sidebar");
const mainEl = document.getElementById("main");
let store = null;
let ws = null;
let user = null;
let pages = [];
let currentId = null;
let shownPage = null; // the page record the open view renders (and edits)
let view = null;
let persistence = null;
// another tab upgrades the browser database: save the pending edits before this tab reloads
registerFlushHook(() => persistence?.flush());
let env = null;
let vaultUi = null;
let prefs = loadPrefs();
// Encryption: the data key is opened with the PIN at each unlock and dropped when the app locks.
const keyring = createKeyring();
onUnlock((pin) => keyring.unlock(pin));
// Cloud sign-in tokens: encrypted with a key the PIN opens; cloud sync pauses while locked.
const tokenLock = defaultTokenLock();
onUnlock(async (pin) => {
  try {
    await (await tokenLock).open(pin);
  } catch (e) {
    console.error(e);
  }
});
applyPrefs(prefs);
const setPrefs = (patch) => {
  prefs = { ...prefs, ...loadPrefs(), ...patch }; // re-read: other modules (toolbar labels) save prefs too
  savePrefs(prefs);
};
const togglePrint = (on = !prefs.printMode) => {
  setPrefs({ printMode: on });
  setPrintMode(on, () => togglePrint(false));
  if (ws) syncPrintSetup();
};
if (prefs.printMode) setPrintMode(true, () => togglePrint(false));
const layout = createLayout({ appEl, getLocked: () => prefs.sidebarLocked, onChange: () => {
  if (ws) drawSidebar();
}, onPin: () => {
  setPrefs({ sidebarLocked: true });
  layout.apply();
} });
// Structured columns find Terms through their database's repository
const repoOfDb = (dbId) => (dbId ? findRepo(pages, dbId) : null);
// custom repository icons (icon:custom/<name>): looked up in the open page's repository first
setCustomIconSource(() => pages, () => (shownPage?.type === "repo" ? shownPage.id : findRepo(pages, shownPage?.id)?.id ?? null));
setStructuredEnv({
  terms: (dbId) => {
    const repo = repoOfDb(dbId);
    return repo ? termsOf(repo) : null;
  },
  termDisplay: (dbId) => {
    const repo = repoOfDb(dbId);
    return repo ? termDisplayOf(repo) : "full";
  },
  term: (dbId, id) => {
    const repo = repoOfDb(dbId);
    return repo ? resolveIn(repo, id) : null;
  },
  ctx: (dbId) => (dbId && ws ? { ws, pageId: dbId, livePages: () => pages.filter((p) => p.type !== "sync" && !isHidden(pages, p)) } : null)
});
// Terms by id or by name across every repository (structured values store ids; text is shown and read by name)
let termIndexFor = null;
let termIndex = new Map(); // id -> { term, label } (label = the name its repository shows)
let termList = [];
const termsEverywhere = () => {
  if (termIndexFor !== pages) {
    termIndexFor = pages;
    termIndex = new Map();
    for (const p of pages) if (p.type === "repo" && !p.trashedAt) for (const t of termsOf(p)) termIndex.set(t.id, { term: t, label: termLabel(t, termDisplayOf(p)) });
    termList = [...termIndex.values()].map((x) => x.term);
  }
  return termIndex;
};
setTermProvider({
  text: (id) => termsEverywhere().get(id)?.label ?? null,
  find: (name, category) => {
    termsEverywhere();
    return category ? findTermByName(termList, name, category) : findTermByRef(termList, name); // a bare name: no-domain term first, else the only one
  }
});
// Choice columns: @ / @@ references to pages show a chosen property of the page (default Title)
const refPages = () => pages.filter((p) => (p.type === "doc" || p.type === "database") && !p.sourceId && !isHidden(pages, p) && !inTemplate(pages, p));
const propText = (v) => (Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : v == null ? "" : String(v));
setRefProvider({
  label: (id, show) => {
    const p = pages.find((x) => x.id === id && x.type !== "repo" && x.type !== "sync" && !x.trashedAt);
    if (!p) return null;
    const title = p.title || "Untitled";
    const key = String(show ?? "").trim().toLowerCase();
    if (!key || key === "title") return title;
    const prop = effectiveProps(p, findRepo(pages, p.id)).find((q) => String(q?.name).toLowerCase() === key);
    return propText(prop?.value).trim() || title;
  },
  find: (query, limit = 8) => {
    const q = String(query ?? "").trim().toLowerCase();
    return refPages().filter((p) => !q || (p.title || "Untitled").toLowerCase().includes(q)).slice(0, limit).map((p) => ({ id: p.id, title: p.title || "Untitled" }));
  },
  exact: (title) => {
    const q = String(title ?? "").trim().toLowerCase();
    const hits = refPages().filter((p) => (p.title || "Untitled").toLowerCase() === q);
    return hits.length === 1 ? hits[0].id : null;
  }
});
const hashFor = (id) => `#page-${id}`;
const parseHash = () => {
  const m = location.hash.match(/^#(page|row)-([A-Za-z0-9-]+)(?:~([\p{L}\p{N}_-]{1,64}))?$/u);
  if (m) return { kind: m[1], id: m[2], box: m[1] === "page" ? m[3] ?? null : null }; // `#page-<id>~<flow node id>` jumps to a flowchart box
  const g = location.hash.match(/^#graph(?:-([A-Za-z0-9-]+))?$/);
  // bare #graph = the current repository (when there is one); #graph-all = the whole workspace on purpose
  if (g) return { kind: "graph", id: g[1] === "all" ? null : g[1] ?? activeRepoId() };
  return location.hash === "#trash" ? { kind: "trash" } : location.hash === "#archive" ? { kind: "archive" } : null;
};
const firstLive = () => pages.find((p) => p.type !== "sync" && !isHidden(pages, p) && !inTemplate(pages, p));
const activeRepoId = () => activeRepo(pages, currentId)?.id ?? null;
/** Go to a hash, or re-render when it is already the current one (setting the same hash fires no hashchange). */
const goTo = (hash) => {
  if (location.hash === hash) route();
  else location.hash = hash;
};
// Installed app: no browser tabs, so the top bar shows built-in ones (ui/tabs.js). Nothing happens in a normal browser tab.
let routedRow = null; // { hash, title } while a database row is open
const tabTitleOf = (hash) => {
  const m = hash.match(/^#page-([A-Za-z0-9-]+)/);
  if (m) return pages.find((p) => p.id === m[1] && p.type !== "sync")?.title || (pages.some((p) => p.id === m[1]) ? "Untitled" : null);
  return hash.startsWith("#graph") ? "Graph" : hash === "#trash" ? "Trash" : hash === "#archive" ? "Archive" : null;
};
const tabs = createTabs({
  appEl,
  sidebarEl,
  getTabs: () => loadPrefs().tabs,
  saveTabs: (t) => setPrefs({ tabs: t }),
  hashFor,
  titleOf: tabTitleOf,
  exists: (hash) => (/^#page-/.test(hash) ? tabTitleOf(hash) !== null : true),
  homeHash: () => {
    const id = activeRepoId() ?? firstLive()?.id;
    return id ? hashFor(id) : "#graph";
  },
  go: (hash) => goTo(hash)
});
/** After a route: tell the tab strip which page the active tab now shows. */
function announceTab(startHash) {
  if (!tabs.enabled() || location.hash !== startHash) return;
  if (view) return tabs.routed(location.hash.replace(/~.*$/, ""), tabTitleOf(location.hash) ?? "");
  if (routedRow) return tabs.routed(routedRow.hash, routedRow.title);
  if (currentId) tabs.routed(hashFor(currentId), tabTitleOf(hashFor(currentId)) ?? "");
}
// PIN lock: locking flushes saves and clears the rendered workspace; unlocking renders the current page again.
const resetCtx = () => ({
  getStatus: () => store?.status?.() ?? null,
  onExport: () => vaultUi?.exportJsonFile(),
  prepareReset: async () => {
    persistence?.dispose?.({ drop: true }); // pending edits are discarded with everything else
    persistence = null;
    ws = null;
    setRowCreator(null);
  }
});
const lockUi = createLockScreen({
  onLocking: async () => {
    try {
      await persistence?.flush();
      await store?.flush?.();
    } catch (e) {
      console.error(e);
    }
    if (!lockUi.isLocked()) return;
    keyring.lock();
    (await tokenLock).close();
    closeLocalGraph(); // the panel lives outside #main and would keep showing page titles
    sidebarEl.replaceChildren();
    mainEl.replaceChildren();
  },
  onUnlocked: async () => {
    if (ws) await route();
    if (ws) afterKeyReady();
  },
  onForgot: () => {
    const { getStatus, prepareReset } = resetCtx();
    openResetDialog({ locked: true, getStatus, prepare: prepareReset });
  },
  onLock: () => lockSync().send("lock"), // Lock now / idle lock: every open tab locks
  onActivity: () => {
    if (hasPin()) lockSync().send("active"); // throttled; keeps the other tabs' idle clocks in step
  }
});
const lockNow = () => lockUi.lock("manual");
/** Another tab locked, set, changed or removed the PIN, or reset the browser (see lockSync.js). Locking flushes this tab's saves first; a reset doesn't. */
function onLockSignal(kind) {
  const act = reaction(kind, { locked: lockUi.isLocked(), hasPin: hasPin() });
  if (act === "lock") lockUi.lock("remote");
  else if (act === "redraw") lockUi.redraw();
  else if (act === "active") lockUi.touchRemote();
  else if (act === "reload") location.reload(); // locked and the PIN is gone: start again without one
  else if (act === "refresh" && ws) drawSidebar(); // drops "Lock now"
  else if (act === "reset") {
    // "Reset all" in another tab: drop pending saves (no flush), reload into the wiped browser.
    followReset({ prepare: resetCtx().prepareReset, notify: () => !lockUi.isLocked() && showMessage("Reset in another tab. Reloading\u2026") });
  }
}
async function main() {
  if ((await handleRedirect()).stop) return; // OAuth popup / iframe: the response went to the window that asked
  await finishPendingReset();
  lockSync().onSignal(onLockSignal);
  if (hasPin()) await lockUi.lock("boot"); // nothing is loaded or drawn before the PIN is entered
  else await (await tokenLock).discard().catch(() => {}); // tokens encrypted for a PIN that is gone can't be read
  await finishDeferredRedirect(); // a redirect sign-in that waited for the PIN
  lockUi.watchIdle();
  showMessage("Opening your workspace\u2026");
  // The PIN opened the lock but not this browser's key file (should not happen): the recovery key opens it.
  while (keyring.file() && !keyring.unlocked()) {
    const ok = await openUnlockKeyDialog({ keyFile: keyring.file(), keyring, title: "Open the encryption key", intro: "Your PIN didn't open this browser's encryption key. Enter your recovery key." });
    if (!ok) return showMessage("The encrypted data stays locked. Reload to try again.");
  }
  try {
    store = await createStore({ ...config, keyring });
  } catch (e) {
    return showFatal(e);
  }
  if ((folderSupported() || cloudConfigured()) && store.browserCache) store = createFolderAdapter(store, { keyring });
  if (store.auth) {
    store.auth.onChange((u) => u ? start(u) : showLogin());
  } else {
    start(null);
  }
}
function showMessage(text) {
  appEl.hidden = true;
  loginEl.hidden = false;
  loginEl.replaceChildren(h("h1", {}, "Denotation"), h("p", { class: "hint" }, text));
}
function showFatal(e) {
  appEl.hidden = true;
  loginEl.hidden = false;
  loginEl.replaceChildren(h("h1", {}, "Denotation"), h("pre", {}, e.message));
  console.error(e);
}
function showLogin() {
  ws = null;
  setRowCreator(null);
  user = null;
  appEl.hidden = true;
  loginEl.hidden = false;
  loginEl.replaceChildren(
    h("h1", {}, "Denotation"),
    h("p", {}, "Sign in to open your workspace."),
    ...store.auth.providers.map((p) => h("button", {
      class: "primary",
      onClick: () => store.auth.signIn(p).catch((e) => errorToast("Could not sign in.", e, "Check the connection and try again."))
    }, `Continue with ${p[0].toUpperCase()}${p.slice(1)}`))
  );
}
async function start(u) {
  user = u;
  ws = createWorkspace(store);
  setRowCreator(ws);
  persistence?.dispose?.();
  persistence = makePersistence(ws, { win: window, afterFlush: () => store.flush?.() });
  setPropsHost({ repoOf: (p) => findRepo(pages, p?.id), saveRepo: (r) => persistence.persist(r) }); // repo-wide / linked page properties
  env = {
    importCsv: (parentId) => importCsv(parentId),
    ws,
    persistence,
    pages: () => pages,
    activeRepoId,
    create: (type, parentId, opts) => createPage(type, parentId, opts),
    refresh,
    trashPage: (p, opts) => trashPage(p, opts),
    rerender: () => route(),
    // the page object the open view edits (a repository's settings dialog patches it too, so a later save keeps them)
    shownPage: () => (shownPage && shownPage.id === currentId ? shownPage : null),
    open: async (id) => {
      layout.afterNavigate(); // get an overlay sidebar out of the way on the tap, not after the async flush + hashchange
      await persistence.flush();
      goTo(hashFor(id));
    },
    openRow: async (id) => {
      await persistence.flush();
      location.hash = `#row-${id}`;
    },
    leave: async (goneIds = [], dbId = null) => {
      await refresh();
      const target = dbId ? pages.find((p) => p.id === dbId) : null;
      const next = target && !isHidden(pages, target) ? target : firstLive();
      if (next) goTo(hashFor(next.id));
      else {
        location.hash = "";
        route();
      }
    }
  };
  installFormulaConstants(env);
  // Custom (JSON) columns find their repository's type library through this (types are looked up by id; read-only, never written back)
  let typesMemo = { pages: null, list: [] };
  setTypesProvider(() => {
    if (typesMemo.pages !== pages) typesMemo = { pages, list: pages.filter((p) => p.type === "repo" && Array.isArray(p.types) && p.types.length).flatMap((r) => cleanTypes(r.types).types) };
    return typesMemo.list;
  });
  vaultUi = createVaultUi({
    store,
    ws: () => ws,
    flush: () => persistence.flush(),
    activeRepoId,
    redraw: () => drawSidebar(),
    openExport: () => openExportWindow(env),
    onRemote: async () => {
      ws?.links.invalidateRows(); // rows may have changed in the pull: the link index lists them again when needed
      await refresh();
      await route();
    },
    keyring,
    afterImport: async (r) => {
      await refresh();
      if (r.rootId && r.format === "markdown") env.open(r.rootId);
      else await route();
    }
  });
  loginEl.hidden = true;
  appEl.hidden = false;
  try {
    pages = await ws.listPages();
    try {
      if (!pages.length) await seed();
      else await ws.ensureRepository();
    } catch (e) {
      errorToast("Could not set up the workspace.", e, "Reload the page and try again.");
    }
    pages = await ws.listPages();
    const skipped = ws.skippedJsonColumns?.() ?? [];
    if (skipped.length) toast(`${skipped.length} Custom (JSON) column${skipped.length === 1 ? "" : "s"} could not be converted to the new type format (${skipped.slice(0, 3).map((x) => `${x.dbTitle}.${x.name}: ${x.reason}`).join("; ")}) and stay as they are. Open the column to fix its type.`, "warning");
  } catch (e) {
    return showFatal(e);
  }
  tabs.init();
  await route();
  vaultUi.init().catch((e) => toast(`Folder sync failed. ${e.message}`, "error"));
  runBrowserJob(keyring, { records: browserRecords() });
}
/** Raw records of the browser copy (local or IndexedDB adapter, also under the folder adapter) for the encryption job. */
const browserRecords = () => (store?.cache ?? store)?.records ?? null;
/** After an unlock: finish an interrupted browser-copy job and retry storage that waited for a key. */
function afterKeyReady() {
  if (keyring.unlocked()) runBrowserJob(keyring, { records: browserRecords() });
  store?.retryLocked?.().catch(() => {}); // locations that waited for the data key or the sign-in tokens
  store?.checkNow?.().catch(() => {});
}
async function route() {
  const startHash = location.hash;
  await routeView();
  announceTab(startHash);
}
async function routeView() {
  if (lockUi.isLocked() || !ws) return;
  layout.afterNavigate();
  closePopovers(); // a menu left open must not outlive the page it was opened on
  const target = parseHash();
  const known = target?.kind === "page" && pages.find((p) => p.id === target.id && p.type !== "sync");
  if (known) { // the sidebar is drawn once, after the page list reloads
    mainEl.classList.add("loading");
  }
  await persistence.flush();
  pages = await ws.listPages();
  mainEl.classList.remove("loading");
  if (target?.kind === "trash") {
    view = "trash";
    currentId = null;
    drawSidebar();
    return renderTrash(mainEl, env);
  }
  if (target?.kind === "archive") {
    view = "archive";
    currentId = null;
    drawSidebar();
    return renderArchive(mainEl, env);
  }
  if (target?.kind === "graph") {
    view = "graph";
    currentId = null;
    drawSidebar();
    mainEl.scrollTop = 0;
    return renderGraphPage(mainEl, env, { repoId: target.id });
  }
  view = null;
  routedRow = null;
  if (target?.kind === "row") {
    const row = await ws.getRow(target.id);
    const db = row && pages.find((p) => p.id === row.dbId);
    if (db) {
      currentId = db.id;
      routedRow = { hash: `#row-${row.id}`, title: `${db.title || "Untitled"} (row)` };
      drawSidebar();
      mainEl.scrollTop = 0;
      followLocalGraph(env, db.id);
      // relation titles (read synchronously by the cells) and fresh rollups before the properties render
      if (hasRelations(db.columns)) {
        const related = await loadRelated(ws, db.columns, { pages }).catch(() => null);
        if (related) applyRollups(db.columns, [row], related);
      }
      return renderRowPage(mainEl, env, db, row);
    }
  }
  const page = target?.kind === "page" && pages.find((p) => p.id === target.id && p.type !== "sync") || firstLive();
  if (!page) {
    currentId = null;
    drawSidebar();
    mainEl.replaceChildren(h("p", { class: "empty" }, "Create a page or database from the sidebar."));
    return;
  }
  currentId = page.id;
  drawSidebar();
  mainEl.scrollTop = 0;
  followLocalGraph(env, page.id);
  shownPage = page;
  if (page.type === "database") {
    const header = renderHeader(env, page, { titleValue: page.title, setTitle: (v) => {
      page.title = v;
    } });
    const body = h("div", { class: "db-body" });
    mainEl.classList.remove("doc-wide", "doc-small");
    mainEl.replaceChildren(header, body);
    // an archived (or trashed) database is read-only until restored
    const frozen = isHidden(pages, page);
    await renderDatabase(body, ws, page, { onOpenRow: (id) => env.openRow(id), onOpenPage: (id) => env.open(id), frozen, pageEnv: env });
  } else {
    renderDocPage(mainEl, env, page);
    if (target?.box) showBox(target.box, page.id);
  }
}
/** Scroll to and highlight a flowchart box once the page body is drawn (a few tries: blocks may render a frame late). */
function showBox(nodeId, pageId, tries = 0) {
  if (currentId !== pageId) return;
  if (focusFlowBox(mainEl, nodeId) || focusBlock(mainEl, nodeId)) return;
  if (tries < 10) setTimeout(() => showBox(nodeId, pageId, tries + 1), 80);
  else toast("That box or block no longer exists.");
}
async function refresh() {
  if (!ws) return;
  pages = await ws.listPages();
  drawSidebar();
  refsChanged();
  tabs.refreshTitles();
}
/** Print mode prints with the print setup of the repository being shown (page size, margins, paper colour). */
const syncPrintSetup = () => setPrintSetup(prefs.printMode ? printSetupOf(activeRepo(pages, currentId)) : null);
function drawSidebar() {
  if (lockUi.isLocked() || !ws) return;
  syncPrintSetup();
  renderSidebar(sidebarEl, {
    pages,
    currentId,
    view,
    locked: prefs.sidebarLocked,
    showHidden: prefs.showHidden,
    showFileName: prefs.showFileName,
    showFileId: prefs.showFileId,
    sidebarSort: prefs.sidebarSort,
    printMode: prefs.printMode,
    favOpen: prefs.favOpen,
    tplOpen: prefs.tplOpen,
    env,
    onShowHidden: (on) => {
      setPrefs({ showHidden: on });
      drawSidebar();
    },
    onShowFileParts: (patch) => {
      setPrefs(patch);
      drawSidebar();
    },
    onSidebarSort: (sort) => {
      setPrefs({ sidebarSort: sort });
      drawSidebar();
    },
    onPrintMode: (on) => {
      togglePrint(on);
    },
    onFavOpen: (on) => {
      setPrefs({ favOpen: on });
      drawSidebar();
    },
    onTplOpen: (on) => {
      setPrefs({ tplOpen: on });
      drawSidebar();
    },
    onReorder: async (parentId, ids, movedId) => {
      await persistence?.flush?.();
      await ws.reorderPages(parentId, ids, movedId);
      await refresh();
    },
    onMove: async (id, parentId) => {
      await persistence?.flush?.();
      if (await ws.movePage(id, parentId)) await refresh();
    },
    onHide: async (p) => {
      await ws.setHidden(p.id, !p.hidden);
      await refresh();
      toast(p.hidden ? `"${p.title || "Untitled"}" is shown in the sidebar again.` : `"${p.title || "Untitled"}" is hidden from the sidebar. It still opens by link and search; Show: → Hidden files lists it.`);
    },
    onToggleLock: () => {
      setPrefs({ sidebarLocked: !prefs.sidebarLocked });
      layout.apply();
    },
    onClose: () => layout.close(),
    onSettings: () => openSettings({ prefs: { ...prefs, ...loadPrefs() }, onChange: (p) => {
      const redrawPage = p.remoteImages !== prefs.remoteImages; // linked pictures switch between loaded and placeholder
      prefs = p;
      layout.apply();
      drawSidebar();
      if (redrawPage) route();
    }, links: [
      vaultUi?.openStorage ? { label: "Storage\u2026", icon: "hard-drive", hint: `Where your data lives: ${vaultUi.storageHint()}`, onClick: () => vaultUi.openStorage() } : null,
      { label: "AI access\u2026", icon: "bot", hint: "Let an AI assistant read or edit chosen pages", onClick: () => openAiAccess(env) }
    ].filter(Boolean), extra: securitySection({ ...resetCtx(), keyring, store, onPinChange: drawSidebar, onIdleChange: () => lockUi.touch() }) }),
    onLockNow: hasPin() ? lockNow : null,
    onFeedback: () => openFeedback({ env, onFile: (t) => ws.fileFeedback(t), onOpen: (id) => env.open(id) }),
    onAiAccess: () => openAiAccess(env),
    onPageAiAccess: (p) => openPageAiAccess(env, p),
    onPageId: (p) => openPageId(env, p),
    onDataSource: async (p) => {
      await persistence.flush();
      const fresh = await ws.getPage(p.id) || p;
      setDataSource(fresh, !fresh.dataSource);
      await ws.savePage(fresh);
      await refresh();
      toast(fresh.dataSource ? `"${fresh.title || "Untitled"}" is now a data source.` : `"${fresh.title || "Untitled"}" is no longer a data source.`);
      if (currentId === p.id) route();
    },
    onRepoSettings: (p, tab) => (tab === "types" ? openRepoTypes(env, p) : tab === "icons" ? openIconsPanel(env, p) : openRepoSettings(env, p, tab)),
    vaultItems: () => vaultUi.menuItems(),
    onStorage: () => vaultUi?.openStorage?.(),
    storageHint: () => vaultUi?.storageHint?.() ?? "",
    onOpen: (id) => env.open(id),
    onRedraw: drawSidebar,
    onCreate: createPage,
    onImportCsv: importCsv,
    onTrash: trashPage,
    onRename: renamePage,
    onFavorite: async (p) => {
      await ws.setFavorite(p.id, !p.favorite);
      await refresh();
    },
    onMoveTo: async (p, parentId) => {
      await ws.movePage(p.id, parentId);
      await refresh();
    },
    onOpenNewTab: () => (tabs.enabled() ? (id) => tabs.openNew(hashFor(id)) : null),
    onDuplicate: async (p) => {
      await persistence.flush();
      const c = await duplicateWithProps(ws, pages, p.id);
      if (!c) return;
      await refresh();
      toast("Page duplicated.");
      env.open(c.id);
    },
    onSearch: () => openQuickFind(env),
    onOpenTrash: async () => {
      await persistence.flush();
      goTo("#trash");
    },
    onOpenArchive: async () => {
      await persistence.flush();
      goTo("#archive");
    },
    onOpenGraph: async (repoId = null) => {
      await persistence.flush();
      goTo(repoId ? `#graph-${repoId}` : "#graph-all");
    },
    onArchive: async (p) => {
      await persistence.flush();
      if (!await archiveWithConfirm(env, p)) return;
      if (view) return route();
      if (currentId && isArchived(pages, pages.find((x) => x.id === currentId))) env.leave([p.id]);
    },
    // Batch actions from the sidebar selection: ask once, redraw once, return true when they went through.
    onBatchMove: async (list, parentId) => {
      await persistence.flush();
      let moved = 0;
      for (const p of list) if (await ws.movePage(p.id, parentId)) moved++;
      await refresh();
      toast(moved ? `${moved} page${moved === 1 ? "" : "s"} moved.` : "Nothing was moved.", "info");
      return true;
    },
    onBatchArchive: async (list, info = {}) => {
      const n = list.length;
      if (!await confirmDialog(`Archive ${batchLabel({ list, subs: info.subs })}?${skippedNote(info.repos)} They leave the page tree and search and become read-only. Restore them any time from Archive in the workspace menu.`, { title: "Archive pages", confirmLabel: "Archive", danger: false })) return false;
      await persistence.flush();
      for (const p of list) await ws.archivePage(p.id);
      await refresh();
      toast(`${n} page${n === 1 ? "" : "s"} archived.`, "info", { action: { label: "Undo", run: async () => {
        for (const p of list) await ws.unarchivePage(p.id);
        await refresh();
      } }, sticky: false });
      if (view) route();
      else if (currentId && isArchived(pages, pages.find((x) => x.id === currentId))) env.leave(list.map((p) => p.id));
      return true;
    },
    onBatchTrash: async (list, info = {}) => {
      const what = batchLabel({ list, subs: info.subs });
      if (!await confirmDialog(`Move ${what} to trash?${skippedNote(info.repos)} You can restore them from Trash.`, { title: "Move to trash", confirmLabel: "Move to Trash" })) return false;
      await trashPages(list);
      return true;
    },
    footer: buildFooter()
  });
}
async function createPage(type = "doc", parentId = null, opts = {}) {
  if (type !== "repo" && !parentId) parentId = activeRepoId();
  const source = opts.sourceId ? pages.find((x) => x.id === opts.sourceId) : null;
  await persistence.flush();
  const p = type === "template" ? await ws.createFromTemplate(opts.templateId, parentId) : await ws.createPage({
    type,
    parentId: type === "repo" ? null : parentId,
    ...opts,
    title: source ? `${source.title || "Untitled"} ${opts.viewType === "sheet" ? "(sheet view)" : "(view)"}` : type === "database" ? opts.viewType === "sheet" ? "New sheet" : "New database" : type === "repo" ? "New repository" : "Untitled"
  });
  if (parentId) {
    const parent = await ws.getPage(parentId);
    if (parent?.blocks) {
      const last = parent.blocks[parent.blocks.length - 1];
      const link = newBlock("page", { ref: p.id });
      if (last && last.type === "p" && !last.text && parent.blocks.length === 1) parent.blocks.splice(0, 1, link);
      else parent.blocks.push(link);
      await ws.savePage(parent);
    }
  }
  await refresh();
  env.open(p.id);
}
async function importCsv(parentId) {
  const file = await pickCsv();
  if (!file) return;
  try {
    await persistence.flush();
    const { db, rows } = await ws.importCsv({ text: file.text, title: file.name || "Imported data", parentId });
    await refresh();
    toast(`Imported ${rows} row${rows === 1 ? "" : "s"} into "${db.title}".`);
    env.open(db.id);
  } catch (e) {
    errorToast("Could not import the CSV file.", e, "Check the file and try again.");
  }
}
function renamePage(p) {
  if (p.type === "repo") return openRepoRename(env, p);
  if (p.type === "database" && !p.sourceId) return openDbRename(env, p);
  const input = h("input", { type: "text", value: p.title || "", maxlength: 200, placeholder: "Untitled" });
  openModal({
    title: "Rename",
    content: h("label", {}, "Name", input),
    actions: [{ label: "Cancel" }, { label: "Rename", class: "primary", run: async () => {
      await persistence.flush();
      const fresh = await ws.getPage(p.id) || p;
      fresh.title = input.value.trim();
      await ws.savePage(fresh);
      await refresh();
      if (currentId === p.id) route();
    } }]
  });
  input.focus();
  input.select();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.querySelector(".modal-actions button.primary")?.click();
  });
}
// One path for every "Move to trash": no confirmation for a single page (the toast has Undo), a toast with Undo for several.
async function trashPages(list, { wasArchived = false } = {}) {
  await persistence.flush();
  for (const p of list) await ws.trashPage(p.id);
  await refresh();
  const n = list.length;
  const msg = n === 1 ? `"${list[0].title || "Untitled"}" moved to trash.` : `${n} pages moved to trash.`;
  toast(msg, "info", { action: { label: "Undo", run: async () => {
    for (const p of list) {
      await ws.restorePage(p.id);
      if (wasArchived) await ws.archivePage(p.id);
    }
    await refresh();
    if (view) route();
  } } });
  if (view === "trash") return route();
  if (currentId && isTrashed(pages, pages.find((x) => x.id === currentId))) env.leave(list.map((p) => p.id));
}
const trashPage = (p, opts) => trashPages([p], opts);
/**
 * Refresh button: save pending edits, merge with the main location now (picks up changes the AI connector or another
 * device wrote; no cooldown), then reload the sidebar and the open page.
 */
let refreshing = false;
async function refreshNow() {
  if (refreshing || !ws) return;
  refreshing = true;
  try {
    await persistence.flush();
    const main = store?.status?.().locations?.find((l) => l.role === "main");
    if (store?.syncNow && main && main.state !== "needs-permission" && main.state !== "locked") await store.syncNow();
    ws.links.invalidateRows();
    await refresh();
    await route();
    toast("Refreshed.");
  } catch (e) {
    toast(`Refresh failed. ${e.message}`, "error");
  } finally {
    refreshing = false;
  }
}
function buildFooter() {
  const where = `Storage: ${store.cache?.label ?? store.label ?? store.name}${user ? ` \xB7 ${user.name}` : ""}`;
  const { lines, buttons, input } = vaultUi.footer({ where, user: user?.name });
  const first = lines[0];
  if (first?.classList?.contains("side-store-line")) first.append(h("button", { class: "icon side-refresh", title: "Refresh: read the latest changes from storage", "aria-label": "Refresh", onClick: refreshNow }, ico("refresh-cw")));
  return h(
    "div",
    { class: "side-footer" },
    ...lines,
    store.note ? h("div", { class: "note" }, store.note) : null,
    store.auth ? h("div", { class: "row" }, ...buttons, h("button", { onClick: () => store.auth.signOut() }, ico("log-out"), " Sign Out")) : null,
    input
  );
}
async function seed() {
  const N = newBlock;
  const repo = await ws.createPage({ type: "repo", title: "My repository" });
  const welcome = await ws.createPage({ title: "Welcome to Denotation", parentId: repo.id });
  welcome.icon = "icon:hand";
  const sub = await ws.createPage({ title: "A sub-page", parentId: welcome.id });
  sub.blocks = [N("p", { text: "Sub-pages live inside their parent. Use the breadcrumb above to go back." })];
  await ws.savePage(sub);
  const toggle = N("toggle", { text: "Toggle lists fold away" });
  toggle.children = [N("p", { text: "Press Tab to nest a block under a toggle, Shift+Tab to move it back out." })];
  const fold = N("h3", { text: "Toggle headings fold too", fold: true });
  fold.children = [N("p", { text: "Make any heading foldable from its handle menu." })];
  const table = N("table", { rows: 3, cols: 4 });
  table.cells = [["Name", "Rows", "Columns", "Note"], ["Table", "any", "any", "Type /table 4x5"], ["Columns", "-", "2 to 6", "Type /columns 3"]];
  const cols = N("columns", { count: 2 });
  cols.children[0].children = [N("h4", { text: "Left column" }), N("p", { text: "Drag blocks between columns by their handle." })];
  cols.children[1].children = [N("h4", { text: "Right column" }), N("todo", { text: "Try a to-do" })];
  welcome.blocks = [
    N("h1", { text: "Welcome" }),
    N("p", { text: "Denotation is a small Notion-style workspace you can bend to your needs. Hover a block and use the three-line handle at its left to change type, move, copy, link or delete it. Type `/` for every block type." }),
    N("callout", { text: "Select text and press Ctrl/Cmd+B, I, E or K for bold, italic, code or link. Or just type the markdown.", icon: "icon:lightbulb" }),
    N("toc"),
    N("h2", { text: "Blocks" }),
    toggle,
    fold,
    N("quote", { text: "Quotes and callouts take colours from the handle menu." }),
    N("h2", { text: "Layout" }),
    table,
    cols,
    N("h2", { text: "Pages" }),
    N("page", { ref: sub.id }),
    N("p", { text: "Open **Column type demo** in the sidebar to see Dictionary and Array columns. Click the open icon on a row to open it as a full page. These are example entries; delete them whenever you like." })
  ];
  await ws.savePage(welcome);
  const demo = await ws.createPage({ type: "database", title: "Column type demo", parentId: repo.id });
  // name = the identifier formulas use ([scores]); label = what headers show
  const col = (name, label, type, cfg) => ({ id: crypto.randomUUID?.() ?? `${Date.now()}${Math.random()}`, name, label, type, config: cfg });
  demo.rowPages = true; // the demo row shows its page body
  const [nameCol] = demo.columns;
  const tags = col("tags", "Tags", "array", { itemType: "text", size: null });
  const scores = col("scores", "Scores (3)", "array", { itemType: "number", size: 3 });
  const contact = col("contact", "Contact", "dictionary", {
    mode: "strict",
    fields: [{ key: "email", type: "text" }, { key: "age", type: "number" }]
  });
  const extra = col("extra", "Extra", "dictionary", { mode: "loose" });
  await ws.updateColumns(demo, [nameCol, tags, scores, contact, extra]);
  const row = await ws.createRow(demo);
  Object.assign(row.values, {
    [nameCol.id]: "Ada Lovelace",
    [tags.id]: ["math", "poetry"],
    [scores.id]: [9, 8, 10],
    [contact.id]: { email: "ada@example.com", age: 36 },
    [extra.id]: { born: 1815, famous: true }
  });
  row.blocks = [N("p", { text: "Every database row is also a page. Write notes here." })];
  await ws.saveRow(row);
}
window.addEventListener("unhandledrejection", (e) => {
  toast(e.reason?.message || "Something went wrong, so your last change may not be saved. Reload the page and check it.", "error");
});
window.addEventListener("hashchange", () => {
  if (ws) route();
});
window.addEventListener("keydown", (e) => {
  if (ws && !lockUi.isLocked() && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.shiftKey) {
    if (e.target?.classList?.contains("blk-ta")) return;
    e.preventDefault();
    openQuickFind(env);
  }
});
main();
// Offline shell + install: relative sw.js. A waiting new version shows "Update available" and only swaps on the tap.
registerServiceWorker({
  onUpdate: (apply) => toast("Update available.", "info", { action: { label: "Reload", run: apply } }),
  beforeApply: async () => {
    await persistence?.flush(); // local save: must finish before the reload
    await withTimeout(Promise.resolve(store?.flush?.()).catch(() => {}), 10000, null); // sync push: bounded; it resumes after the reload
  }
});
requestPersistence();
