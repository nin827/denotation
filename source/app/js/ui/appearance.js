import { h, debounce } from "./dom.js";
import { ico } from "../icons/index.js";
import { config } from "../config.js";
import { openModal } from "./modal.js";
import { currentInstallMode, onInstallChange, promptInstall, checkForUpdate } from "../pwa.js";
import { setRemoteImageMode } from "./remoteImage.js";
import {
  sanitizePrefs,
  sanitizeFamily,
  tokens,
  fontSpec,
  headingSizes,
  resolveMode,
  isDarkMode,
  MODES,
  FONTS,
  LOCAL_FONT,
  FONT_SIZE,
  HEADING_STEP,
  HEADING_INTERCEPT,
  DEFAULTS,
  ACCENT_HUES,
  resolveAccent,
  accentTokens
} from "../prefs.js";

const KEY = "denotion:prefs";
const TOKEN_NAMES = ["--accent-h", "--accent", "--on-accent"];
export function loadPrefs() {
  try {
    return sanitizePrefs(JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return sanitizePrefs(null);
  }
}
export function savePrefs(p) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
  }
}
let randomHue = null;
// The accent actually in use: "random" is drawn once per page load and never gives grey.
export function currentAccent(p) {
  if (p.accent !== "random") return p.accent;
  if (randomHue === null) randomHue = resolveAccent("random");
  return randomHue;
}
// Sets <html data-mode> to the resolved value (neutral | light | dark). "adapt" follows the device's light/dark setting.
let modePref = DEFAULTS.mode;
const darkQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
let modeHooked = false;
export const currentMode = () => document.documentElement.dataset.mode || "neutral";
function applyMode() {
  const root = document.documentElement;
  const m = resolveMode(modePref, !!darkQuery?.matches);
  if (root.dataset.mode !== m) root.dataset.mode = m;
  return m;
}
function watchMode(p) {
  modePref = p.mode;
  if (!modeHooked) {
    modeHooked = true;
    darkQuery?.addEventListener?.("change", applyMode);
  }
}
export function applyPrefs(p) {
  const root = document.documentElement;
  setRemoteImageMode(p.remoteImages);
  watchMode(p);
  applyMode();
  const acc = currentAccent(p);
  const t = tokens(p, acc);
  if (acc === "grey") root.dataset.accent = "grey";
  else delete root.dataset.accent;
  for (const name of TOKEN_NAMES) {
    if (name in t) root.style.setProperty(name, t[name]);
    else root.style.removeProperty(name);
  }
  // sidebar titles: marquee or wrap (CSS reads data-titles / --title-lines); the sidebar re-measures on the event
  if (root.dataset.titles !== p.longTitles || root.style.getPropertyValue("--title-lines") !== String(p.titleLines)) {
    root.dataset.titles = p.longTitles;
    root.style.setProperty("--title-lines", String(p.titleLines));
    document.dispatchEvent(new Event("denotion:titles"));
  }
  const { stack, mono } = fontSpec(p);
  root.style.setProperty("font-family", stack);
  if (mono) root.style.setProperty("--mono", mono);
  else root.style.removeProperty("--mono");
  root.style.setProperty("--font-size", `${p.fontSize}px`);
  const hs = headingSizes(p);
  for (const n of [1, 2, 3, 4]) {
    if (hs) root.style.setProperty(`--h${n}-size`, `${hs[`h${n}`]}px`);
    else root.style.removeProperty(`--h${n}-size`);
  }
}
// Installed fonts (Chromium's Local Font Access). Needs a user gesture and permission; cached for the session.
let localFonts = null;
export const canListLocalFonts = () => typeof window.queryLocalFonts === "function";
async function loadLocalFonts() {
  const all = await window.queryLocalFonts();
  localFonts = [...new Set(all.map((f) => f.family))].map(sanitizeFamily).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).sort((x, y) => x.localeCompare(y));
  return localFonts;
}
const MODE_ICONS = { neutral: ["Neutral", "contrast"], light: ["Light", "sun"], dark: ["Dark", "moon"], adapt: ["Adapt", "sun-moon"] };
/** `links` = [{ label, hint?, icon, onClick }]: buttons for things that open their own dialog (Storage, AI access). */
export function openSettings({ prefs: prefs, onChange, extra = null, links = [] }) {
  let cur = { ...prefs };
  const commit = debounce(() => savePrefs(cur), 200);
  const set = (patch, redraw = true) => {
    cur = sanitizePrefs({ ...cur, ...patch });
    applyPrefs(cur);
    commit();
    onChange(cur);
    if (redraw) draw();
  };
  const body = h("div", { class: "settings" });
  const modeControl = () => h(
    "div",
    { class: "seg", role: "group", "aria-label": "Theme value" },
    MODES.map((m) => h("button", {
      type: "button",
      title: m === "adapt" ? "Adapt: follows your device's light or dark setting" : MODE_ICONS[m][0],
      "aria-pressed": String(cur.mode === m),
      onClick: () => set({ mode: m })
    }, ico(MODE_ICONS[m][1]), MODE_ICONS[m][0]))
  );
  function fontPicker() {
    const opt = (id, label, stack, selected, onClick) => h("button", {
      class: "font-opt", type: "button", "aria-pressed": String(selected), onClick,
      style: `font-family:${stack}`
    }, h("span", { class: "fo-name" }, label), selected ? ico("check") : null);
    const wrap = h("div", { class: "font-pick" });
    const recommended = h("div", { class: "font-groups", role: "group", "aria-label": "Recommended fonts" },
      FONTS.map((f) => opt(f.id, f.label, f.stack, cur.font === f.id, () => set({ font: f.id }))));
    const local = h("div", { class: "font-groups" });
    const drawLocal = (status) => {
      local.replaceChildren();
      if (cur.font === LOCAL_FONT) local.append(h("p", { class: "hint" }, `In use: ${cur.customFont}`));
      if (!canListLocalFonts()) {
        local.append(
          h("div", { class: "set-row" },
            h("label", { for: "set-custom" }, "Font name"),
            h("input", { id: "set-custom", type: "text", value: cur.customFont, placeholder: "e.g. Fira Code", maxlength: 40,
              onChange: (e) => {
                const fam = sanitizeFamily(e.target.value);
                set(fam ? { font: LOCAL_FONT, customFont: fam } : { font: DEFAULTS.font, customFont: "" });
              } })),
          h("p", { class: "hint" }, "Type the name of a font installed on this device. Not recommended: it only works where that font exists.")
        );
        return;
      }
      if (!localFonts) {
        local.append(
          h("button", { type: "button", onClick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await loadLocalFonts();
              drawLocal();
            } catch {
              drawLocal("Permission was not granted, so no fonts are listed.");
            }
          } }, "Show fonts installed on this device"),
          ...[status ? h("p", { class: "hint", role: "status" }, status) : null].filter(Boolean),
          h("p", { class: "hint" }, "Not recommended: your browser asks permission, and the font only works on this device.")
        );
        return;
      }
      const list = h("div", { class: "font-list", role: "group", "aria-label": "Fonts on this device" });
      const fill = (q) => {
        const f = q.trim().toLowerCase();
        const rows = localFonts.filter((n) => !f || n.toLowerCase().includes(f)).slice(0, 300);
        list.replaceChildren(...(rows.length ? rows.map((n) => opt(n, n, `"${n}", sans-serif`, cur.font === LOCAL_FONT && cur.customFont === n, () => set({ font: LOCAL_FONT, customFont: n }))) : [h("p", { class: "hint", style: "padding:4px 8px;margin:0" }, "No matching fonts.")]));
      };
      local.append(
        h("input", { type: "search", "aria-label": "Search installed fonts", placeholder: "Search installed fonts", style: "width:100%;margin-top:6px", onInput: (e) => fill(e.target.value) }),
        list
      );
      fill("");
    };
    drawLocal();
    wrap.append(h("h5", {}, "Recommended"), recommended, h("h5", {}, "On this device"), local);
    return wrap;
  }
  function swatches() {
    const dark = isDarkMode(currentMode());
    const mk = (value, label, extra, child) => h("button", {
      class: `swatch${extra ? " " + extra : ""}`,
      type: "button",
      title: label,
      "aria-label": label,
      "aria-pressed": String(cur.accent === value),
      style: value === "random" ? null : `--sw:${accentTokens(value, dark)["--accent"]};--sw-on:${accentTokens(value, dark)["--on-accent"]}`,
      onClick: () => set({ accent: value })
    }, cur.accent === value ? ico("check") : child ?? null);
    return h(
      "div",
      { class: "swatch-grid", role: "group", "aria-label": "Accent color" },
      mk("random", "Random", "swatch-random"),
      ACCENT_HUES.map((hue) => mk(hue, `Hue ${hue}`)),
      mk("grey", "Grey")
    );
  }
  const stepsPreview = h("p", { class: "hint steps-preview" });
  const drawPreview = () => {
    const hs = headingSizes(cur);
    stepsPreview.textContent = hs ? `H4 to H1: ${[hs.h4, hs.h3, hs.h2, hs.h1].join(" - ")} px (base ${cur.fontSize})` : "Default heading sizes";
  };
  function numRow(id, label, key, lim, help) {
    return h(
      "div",
      { class: "set-row", title: help },
      h("label", { for: id }, label),
      h("input", {
        id,
        type: "number",
        min: lim.min,
        max: lim.max,
        step: 1,
        value: cur[key],
        onInput: (e) => {
          if (e.target.value !== "") {
            cur = sanitizePrefs({ ...cur, [key]: e.target.value });
            applyPrefs(cur);
            commit();
            onChange(cur);
            drawPreview();
          }
        },
        onChange: (e) => {
          e.target.value = cur[key];
        }
      })
    );
  }
  /** "Install app" row: a button where the browser offers one, a how-to on iOS, a note once installed, nothing otherwise. */
  let updateMsg = ""; // survives redraws of the Settings body
  /** Version line plus "Check for updates": checks now and, if a new version is found, applies it and reloads. */
  function versionRow() {
    const status = h("p", { class: "hint", role: "status", "aria-live": "polite" }, updateMsg);
    const btn = h("button", {
      type: "button",
      onClick: async () => {
        btn.disabled = true;
        status.textContent = updateMsg = "Checking…";
        const r = await checkForUpdate().catch(() => "failed");
        updateMsg = {
          updated: "Update found. Updating…",
          latest: `You're on the latest version (${config.version}).`,
          offline: "Couldn't reach the server. Check your connection and try again.",
          failed: "The new version didn't install. Try again later.",
          unavailable: "Updates aren't available here (no service worker: unsupported browser, private mode or development setup). Reload the page to get the latest files."
        }[r] ?? "";
        status.textContent = updateMsg;
        if (r !== "updated") btn.disabled = false;
      }
    }, ico("refresh-cw"), " Check for updates");
    return [h("p", { class: "hint app-version" }, `Version ${config.version}`), btn, status];
  }
  function installSection() {
    const mode = currentInstallMode();
    const version = versionRow();
    if (mode === "none") return h("section", { class: "app-info" }, h("h4", {}, "App"),
      h("p", { class: "hint" }, "To install, use your browser menu: Install app (Chrome, Edge), Add to Dock (Safari on Mac) or Add to Home screen (Android). Firefox on desktop can't install web apps."),
      ...version);
    const text = {
      installed: "Denotation is installed on this device.",
      prompt: "Install Denotation as an app: its own window, a launcher icon and offline use.",
      ios: "On iPhone and iPad: tap Share, then Add to Home Screen."
    }[mode];
    return h(
      "section",
      { class: "install" },
      h("h4", {}, "App"),
      h("p", { class: "hint", role: "status" }, mode === "installed" ? ico("check") : null, mode === "installed" ? " " : null, text),
      mode === "prompt" ? h("button", { type: "button", class: "install-btn", onClick: () => promptInstall() }, ico("download"), " Install app") : null,
      ...version
    );
  }
  const offInstall = onInstallChange(() => {
    if (!body.isConnected) return offInstall();
    draw();
  });
  function draw() {
    drawPreview();
    const sizeLabel = h("label", { for: "set-size" }, `Size: ${cur.fontSize}px`);
    body.replaceChildren(
      h(
        "section",
        {},
        h("h4", {}, "Theme"),
        modeControl(),
        h("h4", {}, "Font"),
        fontPicker(),
        h(
          "div",
          { class: "set-row" },
          sizeLabel,
          h("input", {
            id: "set-size",
            type: "range",
            min: FONT_SIZE.min,
            max: FONT_SIZE.max,
            step: 1,
            value: cur.fontSize,
            onInput: (e) => {
              sizeLabel.textContent = `Size: ${e.target.value}px`;
              set({ fontSize: e.target.value }, false);
              drawPreview();
            }
          })
        ),
        h("p", { class: "set-sample" }, "The quick brown fox jumps over the lazy dog."),
        h("h4", {}, "Heading sizes"),
        numRow("set-step", "Font size steps", "headingStep", HEADING_STEP, "Size added per heading level. 0 keeps the default heading sizes."),
        numRow("set-intercept", "Font size intercept", "headingIntercept", HEADING_INTERCEPT, "Added to every heading. With base 12 and step 4, an intercept of -4 gives H4 to H1 = 12-16-20-24."),
        stepsPreview
      ),
      h(
        "section",
        {},
        h("h4", {}, "Accent"),
        swatches()
      ),
      h(
        "section",
        {},
        h("h4", {}, "Sidebar"),
        h("div", { class: "set-row set-titles" },
          h("span", {}, "Long titles"),
          h("div", { class: "seg", role: "group", "aria-label": "Long titles" },
            h("button", { type: "button", "aria-pressed": String(cur.longTitles === "marquee"), title: "Scroll a long title sideways", onClick: () => set({ longTitles: "marquee" }) }, "Marquee"),
            h("button", { type: "button", "aria-pressed": String(cur.longTitles === "wrap"), title: "Wrap a long title onto more lines", onClick: () => set({ longTitles: "wrap" }) }, "Wrap")),
          cur.longTitles === "wrap" ? h("label", { class: "set-lines" }, "Up to ", h("select", { "aria-label": "Most lines", onChange: (e) => set({ titleLines: e.target.value }) },
            [1, 2, 3, 4].map((n) => h("option", { value: String(n), selected: cur.titleLines === n }, String(n)))), cur.titleLines === 1 ? " line" : " lines") : null),
        h("p", { class: "hint" }, cur.longTitles === "wrap" ? "Text beyond the last line is cut off with \u2026" : "A title too long for one line scrolls sideways (it stays still when reduced motion is on).")
      ),
      h(
        "section",
        { class: "privacy" },
        h("h4", {}, "Privacy"),
        h(
          "div",
          { class: "set-row" },
          h("label", { for: "set-remote-images" }, "Linked images"),
          h("select", { id: "set-remote-images", onChange: (e) => set({ remoteImages: e.target.value }) },
            [["auto", "Load automatically"], ["click", "Click to load"]].map(([v, label]) => h("option", { value: v, selected: cur.remoteImages === v }, label)))
        ),
        h("p", { class: "hint" }, "Pictures linked from other websites tell that site when you open the page. With Click to load, each one shows a Load image button instead. Uploaded pictures always show.")
      ),
      links.length ? h(
        "section",
        {},
        h("h4", {}, "Storage and access"),
        links.map((l) => h("div", { class: "set-row" }, h("button", { type: "button", class: "set-link", onClick: () => {
          modal.close(); // the next dialog opens in its place
          l.onClick();
        } }, ico(l.icon), ` ${l.label}`), l.hint ? h("span", { class: "hint" }, l.hint) : null))
      ) : null,
      ...[installSection(), extra].filter(Boolean)
    );
  }
  draw();
  let modal = null;
  modal = openModal({
    title: "Settings",
    content: body,
    actions: [
      { label: "Reset all", run: () => {
        set({ ...DEFAULTS, sidebarLocked: cur.sidebarLocked });
        return false;
      } },
      { label: "Done", class: "primary" }
    ]
  });
  return modal;
}
