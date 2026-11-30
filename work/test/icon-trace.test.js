import { test } from "node:test";
import assert from "node:assert/strict";
import { traceToSvg } from "../../source/app/js/iconTrace.js";
import { sanitizeSvg, MAX_SVG } from "../../source/app/js/customIcons.js";

/** RGBA image from a function (x, y) -> [r, g, b, a]. */
const make = (w, h, f) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
};
const BLACK = [0, 0, 0, 255], NONE = [0, 0, 0, 0], WHITE = [255, 255, 255, 255];

/** Even-odd point test of a traced result's outlines (viewBox units), at a pixel centre. */
function inside(res, px, py, ox = 0, oy = 0) {
  let c = false;
  for (const p of res.outlines) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = [p[i][0] + ox, p[i][1] + oy], [xj, yj] = [p[j][0] + ox, p[j][1] + oy];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

test("a filled square becomes one rectangle path", () => {
  const r = traceToSvg(make(8, 8, (x, y) => (x >= 2 && x < 6 && y >= 2 && y < 6 ? BLACK : NONE)));
  assert.equal(r.mode, "alpha");
  assert.equal(r.paths.length, 1);
  assert.equal(r.paths[0], "M2 2h4v4h-4z");
  assert.match(r.svg, /viewBox="0 0 8 8"/);
  assert.match(r.svg, /fill-rule="evenodd"/);
  assert.equal(sanitizeSvg(r.svg).svg, r.svg);
});

test("a ring keeps its hole (even-odd)", () => {
  const r = traceToSvg(make(12, 12, (x, y) => {
    const out = x >= 1 && x < 11 && y >= 1 && y < 11;
    const hole = x >= 4 && x < 8 && y >= 4 && y < 8;
    return out && !hole ? BLACK : NONE;
  }));
  assert.equal(r.outlines.length, 2);
  assert.equal(inside(r, 2.5, 2.5), true);
  assert.equal(inside(r, 5.5, 5.5), false);
  assert.equal(inside(r, 0.5, 0.5), false);
});

test("opaque white background with a black shape uses luminance", () => {
  const r = traceToSvg(make(10, 10, (x, y) => (x >= 3 && x < 7 && y >= 3 && y < 7 ? BLACK : WHITE)));
  assert.equal(r.mode, "luminance");
  assert.equal(inside(r, 5.5, 5.5), true);
  assert.equal(inside(r, 1.5, 1.5), false);
});

test("a non-square image is padded into a square viewBox", () => {
  const r = traceToSvg(make(10, 4, () => BLACK));
  assert.equal(r.size, 10);
  assert.match(r.svg, /viewBox="0 0 10 10"/);
  assert.equal(r.paths[0], "M0 3h10v4h-10z");
});

test("an empty image is an error", () => {
  assert.throws(() => traceToSvg(make(6, 6, () => NONE)), /no visible shape/);
  assert.throws(() => traceToSvg(make(6, 6, () => WHITE)), /no dark shape/);
  assert.throws(() => traceToSvg({ width: 0, height: 0, data: [] }), /could not be read/);
});

test("a diagonal staircase is simplified", () => {
  const r = traceToSvg(make(32, 32, (x, y) => (x + y < 32 ? BLACK : NONE)));
  assert.ok(r.outlines[0].length <= 6, `got ${r.outlines[0].length} points`);
});

test("a circle matches its mask away from the edge", () => {
  const w = 48, c = 24, rad = 18;
  const img = make(w, w, (x, y) => ((x + 0.5 - c) ** 2 + (y + 0.5 - c) ** 2 <= rad * rad ? BLACK : NONE));
  const r = traceToSvg(img);
  let bad = 0;
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
    if (Math.abs(d - rad) < 1.6) continue;
    if (inside(r, x + 0.5, y + 0.5) !== d < rad) bad++;
  }
  assert.equal(bad, 0);
});

test("seeded fuzz: output is accepted by the sanitiser and within the limit, or a clear error", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let ok = 0, tooBig = 0;
  for (let n = 0; n < 150; n++) {
    const w = 1 + Math.floor(rnd() * 40), h = 1 + Math.floor(rnd() * 40);
    const dens = rnd();
    const img = make(w, h, () => (rnd() < dens ? BLACK : NONE));
    try {
      const r = traceToSvg(img);
      const s = sanitizeSvg(r.svg);
      assert.ok(s.ok, s.error);
      assert.ok(r.svg.length <= MAX_SVG);
      ok++;
    } catch (e) {
      assert.match(e.message, /too detailed|no visible shape|no shape big enough/);
      if (/too detailed/.test(e.message)) tooBig++;
    }
  }
  assert.ok(ok > 20, `only ${ok} traced`);
  assert.ok(tooBig >= 0);
});

test("a swarm of small shapes is too detailed and throws the explanatory error", () => {
  const img = make(128, 128, (x, y) => ((x >> 1) % 2 === 0 && (y >> 1) % 2 === 0 ? BLACK : NONE));
  assert.throws(() => traceToSvg(img), /too detailed to trace into an icon.*limit 8192/);
});
