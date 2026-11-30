import test from "node:test";
import assert from "node:assert/strict";
import { formatNumber, scalePosition, stepColor, cleanNumberConfig, validateNumberConfig, cleanFormat, cleanVisual, rangeProblem, clampRange, describeNumber, visualRange } from "../../source/app/js/numberFormat.js";
import { validate, reconcile, validateColumn } from "../../source/app/js/schema.js";

test("formatNumber", () => {
  assert.equal(formatNumber(1234567.891, { decimals: 2, thousands: "," }), "1,234,567.89");
  assert.equal(formatNumber(1234567.891, { decimals: 1, thousands: "." }), "1.234.567,9");
  assert.equal(formatNumber(1234.5, { thousands: " ", prefix: "$", suffix: " USD" }), "$1 234.5 USD");
  assert.equal(formatNumber(-1234, { thousands: "'", prefix: "$" }), "-$1'234");
  assert.equal(formatNumber(0.1 + 0.2), "0.3");
  assert.equal(formatNumber(-0.001, { decimals: 1 }), "0.0");
  assert.equal(formatNumber(5, { decimals: 3 }), "5.000");
  assert.equal(formatNumber(1e25), "1e+25");
  assert.equal(formatNumber(NaN), "");
  assert.equal(formatNumber("x"), "");
});
test("range", () => {
  const cfg = { min: 0, max: 100 };
  assert.equal(rangeProblem(50, cfg), "");
  assert.equal(rangeProblem(101, cfg), "Must be between 0 and 100");
  assert.equal(rangeProblem(-1, { min: 0 }), "Must be at least 0");
  assert.equal(clampRange(500, cfg), 100);
  assert.equal(validate({ type: "number", config: cfg }, "101").ok, true, "flag mode saves it");
  assert.equal(validate({ type: "number", config: { ...cfg, rangeMode: "block" } }, "101").ok, false);
  assert.match(validate({ type: "number", config: { ...cfg, rangeMode: "block" } }, "101").error, /between 0 and 100/);
  assert.equal(validate({ type: "number", config: { ...cfg, rangeMode: "block" } }, "5").value, 5);
  assert.equal(reconcile({ type: "number", config: { ...cfg, rangeMode: "block" } }, 500), 500);
  assert.equal(describeNumber(500, cfg).problem, "Must be between 0 and 100");
  assert.equal(cleanNumberConfig({ rangeMode: "flag" }).rangeMode, undefined);
  assert.equal(cleanNumberConfig({ rangeMode: "block" }).rangeMode, "block");
  assert.ok(validateNumberConfig({ rangeMode: "x" }));
  assert.equal(validate({ type: "number", config: cfg }, "42").value, 42);
  assert.equal(validate({ type: "number", config: cfg }, "").value, null);
  assert.equal(reconcile({ type: "number", config: cfg }, 500), 500);
  assert.equal(validateColumn({ name: "n", type: "number", config: { min: 5, max: 1 } }) !== null, true);
  assert.equal(validateColumn({ name: "n", type: "number", config: {} }), null);
});
test("scalePosition", () => {
  assert.equal(scalePosition(50, { min: 0, max: 100 }), 0.5);
  assert.equal(scalePosition(-5, { min: 0, max: 100 }), 0);
  assert.equal(scalePosition(500, { min: 0, max: 100 }), 1);
  assert.equal(scalePosition(5, { min: 5, max: 5 }), 1);
  const l = scalePosition(10, { min: 0, max: 100, scale: "log", base: 10 });
  assert.ok(l > 0.1 && l < 1);
  assert.equal(scalePosition(0, { min: -50, max: 50, scale: "log" }) > 0, true);
  assert.equal(scalePosition(100, { min: 0, max: 100, scale: "log", base: 2 }), 1);
});
test("stepColor", () => {
  assert.equal(stepColor(0, { steps: 2, low: 30, high: 150 }), 30);
  assert.equal(stepColor(1, { steps: 2, low: 30, high: 150 }), 150);
  assert.equal(stepColor(0.5, { steps: 3, low: 0, mid: 60, high: 120 }), 60);
  assert.equal(stepColor(0.5, { steps: 2, low: 330, high: 30 }), 0);
  assert.equal(stepColor(0, null), null);
});
test("describeNumber", () => {
  const cfg = { max: 100, format: { suffix: "%" }, visual: { ring: true, icon: { name: "star", mode: "fill", count: 5 } } };
  const d = describeNumber(42, cfg);
  assert.equal(d.label, "42% of 100%");
  assert.equal(d.lit, 2);
  assert.equal(d.total, 5);
  assert.deepEqual(visualRange({ visual: { ring: true } }, 80), { lo: 0, hi: 80 });
  const st = { min: -20, max: 80 };
  assert.deepEqual(visualRange({ visual: { ring: true } }, st), { lo: -20, hi: 80 });
  assert.deepEqual(visualRange({ min: 0, max: 10, visual: { ring: true } }, st), { lo: 0, hi: 10 });
  assert.deepEqual(visualRange({ min: 0, max: 10, visual: { bar: true, vmin: { kind: "fixed", value: -1000 }, vmax: { kind: "colMax" } } }, st), { lo: -1000, hi: 80 });
  assert.deepEqual(visualRange({ visual: { bar: true, vmin: -5, vmax: { kind: "range" } } }, st), { lo: -5, hi: 80 });
  const e = describeNumber(-1000, { visual: { bar: true, vmin: { kind: "fixed", value: -1000 }, vmax: { kind: "colMax" } } }, st);
  assert.equal(e.t, 0);
  assert.equal(describeNumber(90, { visual: { bar: true } }, st).t, 1);
  assert.equal(describeNumber(-500, { visual: { bar: true, scale: "log", vmin: { kind: "fixed", value: -1000 } } }, st).t > 0, true);
  assert.equal(cleanVisual({ bar: true, vmin: 3 }).vmin.kind, "fixed");
  assert.equal(cleanVisual({ bar: true, vmin: { kind: "zzz" } }).vmin, undefined);
});
test("clean is idempotent and drops bad config", () => {
  const bad = { min: 9, max: "x", format: { decimals: 99, prefix: "123456789012", thousands: "?" }, visual: { color: { steps: 3, low: 1.5, high: 400 }, icon: { name: "../x" }, scale: "weird" }, keep: 1 };
  const c = cleanNumberConfig(bad);
  assert.deepEqual(cleanNumberConfig(c), c);
  assert.equal(c.keep, 1);
  assert.equal(c.visual, undefined);
  assert.equal(c.format.prefix.length, 8);
  assert.equal(cleanFormat({ decimals: 0 }).decimals, 0);
  assert.equal(cleanVisual({ bar: true }).bar, true);
  assert.ok(validateNumberConfig(bad));
  assert.equal(validateNumberConfig(c), null);
});
test("seeded fuzz: no NaN or Infinity leaks, clean idempotent and valid", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const weird = () => pick([0, -0, 1, -1, 1e-12, 1e21, -1e300, NaN, Infinity, -Infinity, "5", "x", null, undefined, {}, [], true, rnd() * 1000 - 500, Math.floor(rnd() * 20) - 5]);
  for (let i = 0; i < 3000; i++) {
    const cfg = { min: weird(), max: weird(), format: { decimals: pick(["auto", weird(), 2]), prefix: weird(), suffix: pick(["%", weird()]), thousands: pick([",", ".", " ", "'", "none", weird()]) },
      visual: { vmin: pick([weird(), { kind: pick(["fixed", "colMin", "colMax", "range", weird()]), value: weird() }]), vmax: pick([weird(), { kind: pick(["fixed", "colMin", "colMax", "range"]), value: weird() }]), color: { steps: pick([2, 3, weird()]), low: weird(), mid: weird(), high: weird() }, icon: pick([null, { name: "star", mode: pick(["repeat", "fill", weird()]), count: weird() }]), ring: pick([true, weird()]), bar: weird(), scale: pick(["linear", "log", weird()]), base: weird() } };
    const c = cleanNumberConfig(cfg);
    assert.deepEqual(cleanNumberConfig(c), c);
    assert.equal(validateNumberConfig(c), null);
    const v = weird();
    const w = weird(); const d = describeNumber(v, c, pick([w, { min: weird(), max: weird() }, null]));
    if (typeof v !== "number" || !Number.isFinite(v)) { assert.equal(d, null); continue; }
    assert.ok(!/NaN|Infinity/.test(d.text), d.text);
    assert.ok(Number.isFinite(d.t) && d.t >= 0 && d.t <= 1);
    if (d.hue !== null) assert.ok(Number.isFinite(d.hue) && d.hue >= 0 && d.hue < 360);
    if (d.visual?.icon) assert.ok(d.lit >= 0 && d.lit <= d.visual.icon.count);
  }
});
