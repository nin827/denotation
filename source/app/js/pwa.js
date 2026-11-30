// PWA glue: service worker registration, the "update available" signal, install prompt state and persistent storage.
// Everything is relative to the page, so it works under /<repo>/. The state helpers are pure so Node can test them.

/** What the Settings install row should show: "installed" | "prompt" (browser can install now) | "ios" | "none". */
export function installMode({ standalone = false, iOS = false, hasPrompt = false } = {}) {
  if (standalone) return "installed";
  if (hasPrompt) return "prompt";
  return iOS ? "ios" : "none";
}
export const isStandalone = (win = globalThis) => {
  try {
    return !!(win.matchMedia?.("(display-mode: standalone)").matches || win.navigator?.standalone);
  } catch {
    return false;
  }
};
export const isIOS = (win = globalThis) => {
  const n = win.navigator ?? {};
  return /iphone|ipad|ipod/i.test(n.userAgent ?? "") || (n.platform === "MacIntel" && (n.maxTouchPoints ?? 0) > 1);
};

let deferred = null; // the browser's install prompt (Chromium), captured as early as possible
let installed = false;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    notify();
  });
}
export const currentInstallMode = () => installMode({ standalone: installed || isStandalone(), iOS: isIOS(), hasPrompt: !!deferred });
/** Re-draw callback for when the install state changes; returns an unsubscribe function. */
export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** Shows the browser's install dialog. Resolves "accepted" | "dismissed" | "unavailable". */
export async function promptInstall() {
  const ev = deferred;
  if (!ev) return "unavailable";
  deferred = null;
  notify();
  try {
    await ev.prompt();
    const { outcome } = await ev.userChoice;
    return outcome;
  } catch {
    return "unavailable";
  }
}

const DEV_OFF_KEY = "denotion:sw"; // set to "off" in localStorage to skip the service worker (and drop an existing one) while developing
const devOff = () => {
  try {
    return localStorage.getItem(DEV_OFF_KEY) === "off";
  } catch {
    return false;
  }
};
let active = null; // { reg, apply } once registerServiceWorker has succeeded

/** Waits until a new worker has finished installing (true) or fails / times out (false). */
function whenInstalled(worker, timeoutMs) {
  if (worker.state === "redundant") return Promise.resolve(false);
  if (worker.state !== "installing" && worker.state !== "parsed") return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok) => {
      clearTimeout(timer);
      worker.removeEventListener?.("statechange", onState);
      resolve(ok);
    };
    const onState = () => {
      if (worker.state === "redundant") done(false);
      else if (worker.state !== "installing") done(true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    worker.addEventListener("statechange", onState);
  });
}
/** Resolves with `promise`'s value, or `fallback` after `ms` (the timer is always cleared). */
export function withTimeout(promise, ms, fallback) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    })
  ]);
}
const TIMED_OUT = Symbol("timed out");
/**
 * Checks the server for a new version now and, if there is one, applies it through the same path as the
 * "Update available" toast (beforeApply flush, SKIP_WAITING, reload on controllerchange). Resolves
 * "updated" (applying; the page reloads), "latest", "offline" (the check failed or took longer than `updateTimeoutMs`),
 * "failed" (the new version did not install within `timeoutMs`; a late install still raises the normal update toast)
 * or "unavailable" (no service worker: unsupported, turned off for development, or not registered).
 * `onStatus(step)` reports "checking" | "downloading" | "saving" | "restarting"; each replaces the previous one.
 * `reg` / `apply` default to the registration made by registerServiceWorker; tests pass fakes.
 */
export async function checkForUpdate({ reg = active?.reg, apply = active?.apply, timeoutMs = 120000, updateTimeoutMs = 15000, onStatus } = {}) {
  if (!reg || !apply) return "unavailable";
  const say = (step) => {
    try {
      onStatus?.(step);
    } catch {}
  };
  say("checking");
  if (!reg.waiting) {
    try {
      if ((await withTimeout(reg.update(), updateTimeoutMs, TIMED_OUT)) === TIMED_OUT) return "offline";
    } catch {
      return "offline";
    }
    const worker = reg.installing ?? reg.waiting;
    if (!worker) return "latest";
    say("downloading");
    if (!(await whenInstalled(worker, timeoutMs)) || !reg.waiting) return "failed";
  }
  await apply({ onStatus: say });
  return "updated";
}

/**
 * Registers sw.js (relative to the page). `onUpdate(apply)` is called when a new version is installed and waiting;
 * `apply()` activates it and reloads once the new worker has taken over. Returns the registration or null.
 */
export async function registerServiceWorker({ onUpdate, beforeApply, reloadFallbackMs = 8000 } = {}) {
  if (!("serviceWorker" in navigator)) return null;
  if (devOff()) {
    (await navigator.serviceWorker.getRegistrations().catch(() => [])).forEach((r) => r.unregister());
    return null;
  }
  let reg;
  try {
    // updateViaCache "none": update checks bypass the HTTP cache for sw.js *and* sw-files.js (which carries the version),
    // so a new deploy is seen at once instead of after the host's cache lifetime.
    reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
  } catch (e) {
    console.warn("Service worker not registered:", e.message);
    return null;
  }
  if (!reg) return null; // some browsers (or blocked service workers) resolve without a registration
  const hadController = !!navigator.serviceWorker.controller; // first install is not an "update"
  let reloading = false;
  let applying = false; // an update the user asked for reloads even if the page started without a controller
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading || !(hadController || applying)) return;
    reloading = true;
    location.reload();
  });
  const apply = async (opts) => {
    const say = typeof opts?.onStatus === "function" ? opts.onStatus : () => {};
    applying = true;
    say("saving");
    try {
      await beforeApply?.();
    } catch (e) {
      console.error(e);
    }
    say("restarting");
    (reg.waiting ?? reg.installing)?.postMessage({ type: "SKIP_WAITING" });
    // If controllerchange never arrives, reload anyway (the new worker has most likely taken over by then).
    setTimeout(() => {
      if (reloading) return;
      reloading = true;
      location.reload();
    }, reloadFallbackMs);
  };
  active = { reg, apply };
  const announce = () => {
    if (reg.waiting && navigator.serviceWorker.controller) onUpdate?.(apply);
  };
  announce();
  reg.addEventListener("updatefound", () => {
    const w = reg.installing;
    w?.addEventListener("statechange", () => w.state === "installed" && announce());
  });
  // Look for a new version when the app comes back to the foreground (long-lived installed apps).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reg.update().catch(() => {});
  });
  return reg;
}
/** Asks the browser not to evict this origin's data. Safe to call more than once; resolves true / false / null (unsupported). */
export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted?.()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}
