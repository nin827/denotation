import { sanitizeSort } from "./sidebarSort.js";
import { sanitizeTabs } from "./tabsModel.js";
export const MODES = Object.freeze(["neutral", "light", "dark", "adapt"]);
export const DEFAULTS = Object.freeze({ mode: "neutral", font: "system", customFont: "", fontSize: 15, headingStep: 0, headingIntercept: 0, headingSpace: 8, accent: "random", sidebarLocked: true, remoteImages: "auto", longTitles: "marquee", titleLines: 2, showHidden: false, showFileName: true, showFileId: false, sidebarSort: [], printMode: false, favOpen: true, tplOpen: false, settingsTab: "appearance", toolbarLabels: false, tabs: Object.freeze({ list: [], active: 0 }) });
// Sidebar titles too long for one line: roll as a marquee, or wrap onto up to `titleLines` (1-4) lines and cut off after.
// Settings dialog sections, in nav order; prefs.settingsTab remembers the last one opened.
export const SETTINGS_TABS = Object.freeze(["appearance", "privacy", "storage", "ai", "about"]);
const LONG_TITLES = Object.freeze(["marquee", "wrap"]);
const TITLE_LINES = Object.freeze({ min: 1, max: 4 });
// Linked (http/https) pictures in pages: "auto" loads them, "click" shows a placeholder until each one is clicked.
export const REMOTE_IMAGES = Object.freeze(["auto", "click"]);
export const sanitizeRemoteImages = (v) => REMOTE_IMAGES.includes(v) ? v : DEFAULTS.remoteImages;
const SYSTEM = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
// Recommended fonts: system stacks plus the bundled Noto variable fonts (source/app/fonts, @font-face in style.css). "local" uses prefs.customFont.
export const FONTS = [
  { id: "system", label: "System sans", stack: SYSTEM },
  { id: "serif", label: "System serif", stack: 'Georgia, "Times New Roman", Times, serif' },
  { id: "mono", label: "System monospace", stack: MONO },
  { id: "noto-sans", label: "Noto Sans", family: "Noto Sans", stack: `"Noto Sans", ${SYSTEM}` },
  { id: "noto-serif", label: "Noto Serif", family: "Noto Serif", stack: '"Noto Serif", Georgia, "Times New Roman", serif' },
  { id: "noto-mono", label: "Noto Sans Mono", family: "Noto Sans Mono", stack: `"Noto Sans Mono", ${MONO}`, mono: true }
];
export const LOCAL_FONT = "local";
export const FONT_SIZE = Object.freeze({ min: 12, max: 24 });
export const HEADING_STEP = Object.freeze({ min: 0, max: 24 });
export const HEADING_INTERCEPT = Object.freeze({ min: -24, max: 24 });
// Space above and below every heading, in px (Settings → Appearance → Heading sizes).
export const HEADING_SPACE = Object.freeze({ min: 0, max: 48 });
export function headingSizes(p) {
  if (!p || !(p.headingStep > 0)) return null;
  const at = (n) => Math.min(96, Math.max(8, p.fontSize + (p.headingIntercept || 0) + p.headingStep * (5 - n)));
  return { h1: at(1), h2: at(2), h3: at(3), h4: at(4) };
}
const clampInt = (v, lim, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(lim.max, Math.max(lim.min, n)) : fallback;
};
export const ACCENT_HUES = Object.freeze(Array.from({ length: 24 }, (_, i) => i * 15));
const ACCENT_SAT = 0.8;
const ACCENT_VAL = 0.8;
// HSV (h in degrees, s and v in 0..1) to a "#rrggbb" string.
export function hsvToRgb(h, s, v) {
  const hh = (((h % 360) + 360) % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = v - c;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.min(5, Math.floor(hh))];
  const hex = (n) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}
// WCAG relative luminance of "#rrggbb".
export function luminance(hex) {
  const lin = (i) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(0) + 0.7152 * lin(1) + 0.0722 * lin(2);
}
// Text colour on an accent background: white or near-black, whichever has the higher WCAG contrast.
export function onAccent(hex) {
  const l = luminance(hex);
  const white = 1.05 / (l + 0.05);
  const dark = (l + 0.05) / (luminance("#16150f") + 0.05);
  return white >= dark ? "#ffffff" : "#16150f";
}
export const accentHex = (hue) => hsvToRgb(hue, ACCENT_SAT, ACCENT_VAL);
export function sanitizeAccent(v) {
  if (v === "grey") return "grey";
  if (typeof v === "string" && /^\d{1,3}$/.test(v.trim())) v = Number(v);
  return typeof v === "number" && ACCENT_HUES.includes(v) ? v : "random";
}
// Turns a stored accent pref into a concrete "grey" or hue. "random" never yields grey.
export function resolveAccent(accent, rng = Math.random) {
  const a = sanitizeAccent(accent);
  if (a !== "random") return a;
  const i = Math.floor(rng() * ACCENT_HUES.length);
  return ACCENT_HUES[Math.min(ACCENT_HUES.length - 1, Math.max(0, i))];
}
// Explicit accent tokens for a concrete accent ("grey" or hue). The hue colour is the same in every mode; grey comes from CSS.
export function accentTokens(accent, dark) {
  if (accent === "grey") return { "--accent-h": "0", "--accent": dark ? "oklch(0.85 0 0)" : "oklch(0.35 0 0)", "--on-accent": dark ? "#16150f" : "#ffffff" };
  const hex = accentHex(accent);
  return { "--accent-h": String(accent), "--accent": hex, "--on-accent": onAccent(hex) };
}
// Adapt mode: follows the device's light/dark setting. `systemDark` is passed in so this stays pure (and testable).
export function resolveMode(mode, systemDark = false) {
  const m = sanitizeMode(mode);
  if (m !== "adapt") return m;
  return systemDark ? "dark" : "light";
}
const sanitizeMode = (v) => v === "variable" ? "adapt" : MODES.includes(v) ? v : DEFAULTS.mode; // "variable" was the old name
// Neutral and light are light values; only dark uses the dark accent variant.
export const isDarkMode = (resolved) => resolved === "dark";
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 \-]{0,39}$/;
export const sanitizeFamily = (v) => typeof v === "string" && FAMILY.test(v.trim()) ? v.trim() : "";
export const PREFS_V = 1; // 1: headingSpace default went from 4 to 8
export function sanitizePrefs(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  // One-time migration: prefs saved before version 1 with the old default (4) move to the new one. Later picks of 4 keep it.
  const old = !(Number.isInteger(r.prefsV) && r.prefsV >= 1);
  const headingSpace = clampInt(old && r.headingSpace === 4 ? DEFAULTS.headingSpace : r.headingSpace, HEADING_SPACE, DEFAULTS.headingSpace);
  const customFont = sanitizeFamily(r.customFont);
  const font = r.font === LOCAL_FONT || r.font === "custom" ? (customFont ? LOCAL_FONT : DEFAULTS.font) : FONTS.some((f) => f.id === r.font) ? r.font : DEFAULTS.font;
  return {
    mode: sanitizeMode(r.mode),
    font,
    customFont,
    fontSize: clampInt(r.fontSize, FONT_SIZE, DEFAULTS.fontSize),
    headingStep: clampInt(r.headingStep, HEADING_STEP, DEFAULTS.headingStep),
    headingIntercept: clampInt(r.headingIntercept, HEADING_INTERCEPT, DEFAULTS.headingIntercept),
    headingSpace,
    accent: sanitizeAccent(r.accent),
    sidebarLocked: r.sidebarLocked === void 0 ? DEFAULTS.sidebarLocked : !!r.sidebarLocked,
    remoteImages: sanitizeRemoteImages(r.remoteImages),
    longTitles: LONG_TITLES.includes(r.longTitles) ? r.longTitles : DEFAULTS.longTitles,
    titleLines: clampInt(r.titleLines, TITLE_LINES, DEFAULTS.titleLines),
    showHidden: r.showHidden === true,
    showFileName: r.showFileName !== false || r.showFileId !== true, // never both off: the name stays on
    showFileId: r.showFileId === true,
    sidebarSort: sanitizeSort(r.sidebarSort),
    printMode: r.printMode === true,
    favOpen: r.favOpen !== false,
    tplOpen: r.tplOpen === true,
    settingsTab: SETTINGS_TABS.includes(r.settingsTab) ? r.settingsTab : DEFAULTS.settingsTab,
    toolbarLabels: r.toolbarLabels === true,
    tabs: sanitizeTabs(r.tabs),
    prefsV: PREFS_V
  };
}
// Inline tokens set on <html>: the accent hex, its hue and the text colour on it; the CSS blocks keyed on data-mode derive
// soft/ink from --accent. Grey sets none (CSS handles it).
export function tokens(p, accent) {
  const a = accent === void 0 ? sanitizeAccent(p.accent) : accent;
  if (a === "random") return {};
  if (a === "grey") return { "--accent-h": "0" };
  const hex = accentHex(a);
  return { "--accent-h": String(a), "--accent": hex, "--on-accent": onAccent(hex) };
}
export function fontSpec(p) {
  if (p.font === LOCAL_FONT && p.customFont) return { stack: `"${p.customFont}", ${SYSTEM}`, mono: null };
  const f = FONTS.find((x) => x.id === p.font) ?? FONTS[0];
  return { stack: f.stack, mono: f.mono ? f.stack : null };
}
