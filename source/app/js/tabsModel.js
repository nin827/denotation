// Pure tab-list operations for the installed-app tab strip (ui/tabs.js). State: { list: [{ hash, title }], active }.
// Every function returns a new state and never mutates its input. No DOM here, so Node tests import it.
export const MAX_TABS = 20;
const MAX_TITLE = 80;
const HASH = /^#(?:(?:page|row)-[A-Za-z0-9-]{1,80}(?:~[\p{L}\p{N}_-]{1,64})?|graph(?:-[A-Za-z0-9-]{1,80})?|trash|archive)$/u;

export const validHash = (h) => typeof h === "string" && h.length <= 200 && HASH.test(h);
const cleanTitle = (t) => (typeof t === "string" ? t.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE) : "");
const clampIdx = (i, n) => (Number.isInteger(i) ? Math.min(Math.max(i, 0), Math.max(0, n - 1)) : 0);

export const emptyTabs = () => ({ list: [], active: 0 });

/** Anything stored or read back becomes a valid state: bad hashes dropped, size and titles capped, active clamped. */
export function sanitizeTabs(raw) {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const list = [];
  for (const t of Array.isArray(r.list) ? r.list : []) {
    if (list.length >= MAX_TABS) break;
    if (t && typeof t === "object" && validHash(t.hash)) list.push({ hash: t.hash, title: cleanTitle(t.title) });
  }
  return { list, active: clampIdx(r.active, list.length) };
}

/** Make sure there is at least one tab, showing `hash`. */
export function ensureTab(state, hash, title = "") {
  if (state.list.length) return state;
  return validHash(hash) ? { list: [{ hash, title: cleanTitle(title) }], active: 0 } : state;
}

/** A new tab next to the active one, which becomes active. At the limit the active tab is replaced instead. */
export function openTab(state, hash, title = "") {
  if (!validHash(hash)) return state;
  const tab = { hash, title: cleanTitle(title) };
  if (!state.list.length) return { list: [tab], active: 0 };
  if (state.list.length >= MAX_TABS) return navigateTab(state, hash, title);
  const at = state.active + 1;
  return { list: [...state.list.slice(0, at), tab, ...state.list.slice(at)], active: at };
}

/** Normal navigation: the active tab shows another page. */
export function navigateTab(state, hash, title = "") {
  if (!validHash(hash)) return state;
  if (!state.list.length) return openTab(state, hash, title);
  const list = state.list.map((t, i) => (i === state.active ? { hash, title: cleanTitle(title) || t.title } : t));
  return { list, active: state.active };
}

export function switchTab(state, i) {
  return Number.isInteger(i) && i >= 0 && i < state.list.length ? { list: state.list, active: i } : state;
}

/** Closing the last tab is not allowed. Closing the active one activates its right neighbour (or the left at the end). */
export function closeTab(state, i) {
  if (state.list.length <= 1 || !Number.isInteger(i) || i < 0 || i >= state.list.length) return state;
  const list = state.list.filter((_, j) => j !== i);
  let active = state.active;
  if (i < active) active -= 1;
  else if (i === active) active = Math.min(i, list.length - 1);
  return { list, active };
}

/** Ctrl+PageDown (+1) / Ctrl+PageUp (-1): wraps around. */
export function cycleTab(state, dir) {
  const n = state.list.length;
  return n < 2 ? state : { list: state.list, active: (state.active + (dir < 0 ? -1 : 1) + n) % n };
}

/** Drop tabs whose page is gone (keeps at least one). `exists(hash)` decides; the active tab follows its page. */
export function dropMissing(state, exists) {
  const keep = state.list.map((t) => !!exists(t.hash));
  if (!keep.some(Boolean)) return state;
  const list = state.list.filter((_, i) => keep[i]);
  const before = keep.slice(0, state.active).filter(Boolean).length;
  const active = keep[state.active] ? before : Math.min(before, list.length - 1);
  return { list, active };
}

/** Follow renamed pages: `titleOf(hash)` returns the current title or null to keep the old one. */
export function retitle(state, titleOf) {
  let changed = false;
  const list = state.list.map((t) => {
    const n = cleanTitle(titleOf(t.hash));
    if (!n || n === t.title) return t;
    changed = true;
    return { ...t, title: n };
  });
  return changed ? { list, active: state.active } : state;
}
