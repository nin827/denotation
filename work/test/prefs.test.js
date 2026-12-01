import test from "node:test";
import assert from "node:assert/strict";
import { sanitizePrefs, sanitizeAccent, resolveAccent, accentTokens, resolveMode, isDarkMode, hsvToRgb, onAccent, accentHex, tokens, fontSpec, FONTS, MODES, ACCENT_HUES, DEFAULTS } from "../../source/app/js/prefs.js";

test("24 hues in 15 degree steps", () => {
  assert.equal(ACCENT_HUES.length, 24);
  assert.deepEqual([ACCENT_HUES[0], ACCENT_HUES[1], ACCENT_HUES[23]], [0, 15, 345]);
});

test("sanitize accent", () => {
  assert.equal(DEFAULTS.accent, "random");
  assert.equal(sanitizePrefs(null).accent, "random");
  assert.equal(sanitizePrefs({ accent: "#2a6fdb" }).accent, "random");
  assert.equal(sanitizePrefs({ accent: "" }).accent, "random");
  assert.equal(sanitizePrefs({ accent: "random" }).accent, "random");
  assert.equal(sanitizePrefs({ accent: 210 }).accent, 210);
  assert.equal(sanitizePrefs({ accent: 0 }).accent, 0);
  assert.equal(sanitizePrefs({ accent: "345" }).accent, 345);
  assert.equal(sanitizePrefs({ accent: 7 }).accent, "random");
  assert.equal(sanitizePrefs({ accent: 360 }).accent, "random");
  assert.equal(sanitizePrefs({ accent: -15 }).accent, "random");
  assert.equal(sanitizePrefs({ accent: "grey" }).accent, "grey");
  assert.equal(sanitizeAccent(NaN), "random");
});

test("random never yields grey and is always a listed hue", () => {
  for (let i = 0; i < 2000; i++) {
    const v = resolveAccent("random");
    assert.ok(ACCENT_HUES.includes(v), String(v));
  }
  for (const r of [0, 0.999999, 1, -1, 0.5]) assert.ok(ACCENT_HUES.includes(resolveAccent("random", () => r)));
  assert.equal(resolveAccent("random", () => 0), 0);
  assert.equal(resolveAccent("random", () => 0.5), 180);
});

test("explicit choices resolve to themselves", () => {
  assert.equal(resolveAccent("grey"), "grey");
  assert.equal(resolveAccent(120, () => 0), 120);
});

test("hsvToRgb at S 80% V 80%", () => {
  assert.equal(hsvToRgb(0, 0.8, 0.8), "#cc2929");
  assert.equal(hsvToRgb(60, 0.8, 0.8), "#cccc29");
  assert.equal(hsvToRgb(120, 0.8, 0.8), "#29cc29");
  assert.equal(hsvToRgb(240, 0.8, 0.8), "#2929cc");
  assert.equal(hsvToRgb(360, 0.8, 0.8), "#cc2929");
  assert.equal(hsvToRgb(0, 1, 1), "#ff0000");
  assert.equal(hsvToRgb(0, 0, 1), "#ffffff");
  for (const h of ACCENT_HUES) assert.match(accentHex(h), /^#[0-9a-f]{6}$/);
});

test("on-accent text has the better contrast", () => {
  for (const h of [45, 60, 75, 90, 105, 120, 135, 150, 165, 180]) assert.equal(onAccent(accentHex(h)), "#16150f", String(h));
  for (const h of [0, 240, 270, 300]) assert.equal(onAccent(accentHex(h)), "#ffffff", String(h));
});

test("accent tokens are the same hex in light and dark", () => {
  for (const h of ACCENT_HUES) {
    assert.equal(accentTokens(h, false)["--accent"], accentHex(h));
    assert.deepEqual(accentTokens(h, false), accentTokens(h, true));
  }
  assert.equal(accentTokens(210, false)["--accent"], "#297acc");
  assert.equal(accentTokens("grey", false)["--accent"], "oklch(0.35 0 0)");
  assert.equal(accentTokens("grey", true)["--accent"], "oklch(0.85 0 0)");
  assert.equal(accentTokens("grey", false)["--on-accent"], "#ffffff");
  assert.equal(accentTokens("grey", true)["--on-accent"], "#16150f");
});


test("mode sanitize and default", () => {
  assert.equal(DEFAULTS.mode, "neutral");
  assert.deepEqual(MODES, ["neutral", "light", "dark", "adapt"]);
  assert.equal(sanitizePrefs(null).mode, "neutral");
  for (const m of MODES) assert.equal(sanitizePrefs({ mode: m }).mode, m);
  for (const bad of ["Dark", "sepia", "", 3, null, {}]) assert.equal(sanitizePrefs({ mode: bad }).mode, "neutral");
});

test("old bg, text and preset prefs are dropped", () => {
  const p = sanitizePrefs({ bg: "#000000", text: "#ffffff", preset: "sepia", mode: "dark" });
  assert.ok(!("bg" in p) && !("text" in p) && !("preset" in p));
  assert.equal(p.mode, "dark");
});

test("adapt mode follows the device setting", () => {
  assert.equal(resolveMode("adapt", true), "dark");
  assert.equal(resolveMode("adapt", false), "light");
  assert.equal(resolveMode("variable", true), "dark"); // old name still works
  for (const m of ["neutral", "light", "dark"]) assert.equal(resolveMode(m, true), m);
  assert.equal(resolveMode("junk"), "neutral");
});

test("only dark uses the dark accent", () => {
  assert.equal(isDarkMode("dark"), true);
  assert.equal(isDarkMode("light"), false);
  assert.equal(isDarkMode("neutral"), false);
});

test("font sanitize", () => {
  assert.equal(DEFAULTS.font, "system");
  for (const id of ["system", "serif", "mono", "noto-sans", "noto-serif", "noto-mono"]) assert.equal(sanitizePrefs({ font: id }).font, id);
  for (const id of ["inter", "lora", "jetbrains-mono", "nope", "", 5]) assert.equal(sanitizePrefs({ font: id }).font, "system");
  assert.ok(!FONTS.some((f) => f.google));
  const loc = sanitizePrefs({ font: "local", customFont: "  Fira Code " });
  assert.equal(loc.font, "local");
  assert.equal(loc.customFont, "Fira Code");
  assert.equal(sanitizePrefs({ font: "local", customFont: "" }).font, "system");
  assert.equal(sanitizePrefs({ font: "local", customFont: 'x"; } body{' }).font, "system");
  assert.equal(sanitizePrefs({ font: "local", customFont: "a".repeat(41) }).font, "system");
  assert.equal(sanitizePrefs({ font: "custom", customFont: "Quicksand" }).font, "local");
  assert.equal(sanitizePrefs({ font: "noto-sans", customFont: "bad;" }).customFont, "");
});

test("font spec", () => {
  assert.match(fontSpec({ font: "noto-serif" }).stack, /^"Noto Serif"/);
  assert.equal(fontSpec({ font: "noto-sans" }).mono, null);
  assert.match(fontSpec({ font: "noto-mono" }).mono, /^"Noto Sans Mono"/);
  assert.match(fontSpec({ font: "local", customFont: "Fira Code" }).stack, /^"Fira Code"/);
});

test("tokens carry the accent hex, hue and text colour", () => {
  for (const mode of MODES) {
    const t = tokens(sanitizePrefs({ mode }), 90);
    assert.deepEqual(t, { "--accent-h": "90", "--accent": "#7acc29", "--on-accent": "#16150f" });
  }
  assert.deepEqual(tokens(sanitizePrefs({}), "grey"), { "--accent-h": "0" });
  assert.deepEqual(tokens(sanitizePrefs({}), "random"), {});
});

test("long titles: marquee (default) or wrap with 1-4 lines", () => {
  assert.equal(sanitizePrefs({}).longTitles, "marquee");
  assert.equal(sanitizePrefs({}).titleLines, 2);
  assert.equal(sanitizePrefs({ longTitles: "wrap", titleLines: "3" }).titleLines, 3);
  assert.equal(sanitizePrefs({ longTitles: "junk" }).longTitles, "marquee");
  assert.equal(sanitizePrefs({ titleLines: 9 }).titleLines, 4);
  assert.equal(sanitizePrefs({ titleLines: 0 }).titleLines, 1);
});

test("prefs: a stored headingSpace of 4 (old default) migrates to 8 once, then a deliberate 4 sticks", async () => {
  const { sanitizePrefs, DEFAULTS } = await import("../../source/app/js/prefs.js");
  assert.equal(DEFAULTS.headingSpace, 8);
  const migrated = sanitizePrefs({ headingSpace: 4 });
  assert.equal(migrated.headingSpace, 8);
  assert.equal(migrated.prefsV, 1);
  assert.equal(sanitizePrefs({ headingSpace: 6 }).headingSpace, 6);
  assert.equal(sanitizePrefs({ ...migrated, headingSpace: 4 }).headingSpace, 4); // picked on purpose after the migration
  assert.equal(sanitizePrefs(sanitizePrefs({ ...migrated, headingSpace: 4 })).headingSpace, 4);
  assert.equal(sanitizePrefs({}).headingSpace, 8);
});
