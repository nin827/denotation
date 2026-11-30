// Traces a bitmap into an SVG icon (ticket 035). Pure (no DOM), so Node tests import it. The image becomes a black/white mask
// (alpha when it has transparency, otherwise darkness), the mask's pixel edges are joined into closed outlines (holes included),
// the outlines are simplified (Ramer-Douglas-Peucker) and written as ONE path with fill-rule="evenodd". The result is passed
// through sanitizeSvg, so it is exactly what the icon store accepts. The icon is drawn as a CSS mask, so the fill colour is irrelevant.
import { sanitizeSvg, MAX_SVG } from "./customIcons.js";

const MAX_PIXELS = 512 * 512;
const MAX_D = 6000; // the sanitiser's limit for one path's "d"
const EPSILONS = [0.75, 1.1, 1.6, 2.4, 3.6, 5];
const MIN_AREA = 2; // outlines smaller than this many pixels are noise

/** The mask of an RGBA image: { mask: Uint8Array(w*h) of 0/1, mode: "alpha" | "luminance", count }. */
function toMask(w, h, data, threshold) {
  const n = w * h;
  let transparent = false;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 128) {
    transparent = true;
    break;
  }
  const mask = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3];
    let on;
    if (transparent) on = a >= threshold;
    else {
      const lum = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
      on = lum < threshold;
    }
    if (on) {
      mask[i] = 1;
      count++;
    }
  }
  return { mask, mode: transparent ? "alpha" : "luminance", count };
}

// Directions in screen coordinates (y down): 0 right, 1 down, 2 left, 3 up.
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/** Closed outlines (arrays of [x, y] vertices on the pixel grid) around the set pixels; holes are separate outlines. */
function outlines(w, h, mask) {
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const W1 = w + 1;
  const out = new Map(); // vertex -> [{ dir, used }]
  const add = (x, y, dir) => {
    const k = y * W1 + x;
    let a = out.get(k);
    if (!a) out.set(k, (a = []));
    a.push({ dir, used: false });
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) add(x, y, 0); // top edge, going right
      if (!on(x + 1, y)) add(x + 1, y, 1); // right edge, going down
      if (!on(x, y + 1)) add(x + 1, y + 1, 2); // bottom edge, going left
      if (!on(x - 1, y)) add(x, y + 1, 3); // left edge, going up
    }
  }
  const loops = [];
  for (const [startKey, edges] of out) {
    for (const first of edges) {
      if (first.used) continue;
      const pts = [];
      let k = startKey;
      let e = first;
      for (;;) {
        e.used = true;
        const x = k % W1, y = (k - x) / W1;
        pts.push([x, y]);
        const nx = x + DX[e.dir], ny = y + DY[e.dir];
        k = ny * W1 + nx;
        const cand = (out.get(k) ?? []).filter((c) => !c.used);
        if (!cand.length) break; // back at the start (its edge is used)
        // At a vertex where two outlines touch diagonally, turn left first (keeps diagonal pixels apart).
        let pick = cand[0];
        if (cand.length > 1) pick = cand.find((c) => c.dir === (e.dir + 3) % 4) ?? cand.find((c) => c.dir === e.dir) ?? cand[0];
        e = pick;
      }
      loops.push(pts);
    }
  }
  return loops;
}

const area2 = (p) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
};

/** Squared distance of point p from segment a-b. */
function segDist2(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  const x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1];
  return x * x + y * y;
}
/** Ramer-Douglas-Peucker on an open polyline (keeps both ends). */
function rdp(pts, eps2) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let best = -1, bi = -1;
    for (let i = s + 1; i < e; i++) {
      const d = segDist2(pts[i], pts[s], pts[e]);
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    if (best > eps2) {
      keep[bi] = 1;
      stack.push([s, bi], [bi, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
/** A closed outline simplified: split at the vertex farthest from the first one, simplify both halves. */
function simplifyLoop(p, eps) {
  if (p.length <= 4) return p;
  let far = 0, fd = -1;
  for (let i = 1; i < p.length; i++) {
    const d = (p[i][0] - p[0][0]) ** 2 + (p[i][1] - p[0][1]) ** 2;
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = rdp(p.slice(0, far + 1), eps * eps);
  const b = rdp([...p.slice(far), p[0]], eps * eps);
  return [...a, ...b.slice(1, -1)];
}

/** Path data for outlines, shifted by (ox, oy): absolute M, then compact relative h / v / l moves, then z. */
function pathData(loops, ox, oy) {
  let d = "";
  for (const p of loops) {
    d += `M${p[0][0] + ox} ${p[0][1] + oy}`;
    let px = p[0][0], py = p[0][1];
    for (let i = 1; i < p.length; i++) {
      const dx = p[i][0] - px, dy = p[i][1] - py;
      d += dy === 0 ? `h${dx}` : dx === 0 ? `v${dy}` : `l${dx} ${dy}`;
      px = p[i][0];
      py = p[i][1];
    }
    d += "z";
  }
  return d;
}

/**
 * Traces { width, height, data } (RGBA, 4 values per pixel) into an icon.
 * opts: { threshold = 128, epsilon (the first simplification tolerance in pixels) }.
 * Returns { svg, paths: [d], size, mode: "alpha" | "luminance", epsilon, outlines }. Throws Error with a readable message.
 */
export function traceToSvg(image, opts = {}) {
  const w = image?.width | 0, h = image?.height | 0;
  const data = image?.data;
  if (w < 1 || h < 1 || !data || data.length < w * h * 4) throw new Error("That image could not be read.");
  if (w * h > MAX_PIXELS) throw new Error("That image is too large to trace. Use a smaller one (64 × 64 pixels is plenty).");
  const threshold = opts.threshold ?? 128;
  const { mask, mode, count } = toMask(w, h, data, threshold);
  if (!count) {
    throw new Error(mode === "alpha" ? "The image has no visible shape to trace (it is fully transparent)." : "The image has no dark shape to trace. Draw the icon in black on a transparent or white background.");
  }
  const raw = outlines(w, h, mask).filter((l) => Math.abs(area2(l)) / 2 >= MIN_AREA);
  if (!raw.length) throw new Error("The image has no shape big enough to trace.");
  const size = Math.max(w, h);
  const ox = Math.floor((size - w) / 2), oy = Math.floor((size - h) / 2);
  const eps = opts.epsilon ? [opts.epsilon, ...EPSILONS.filter((e) => e > opts.epsilon)] : EPSILONS;
  let last = 0;
  for (const e of eps) {
    const loops = raw.map((l) => simplifyLoop(l, e)).filter((l) => l.length >= 3 && Math.abs(area2(l)) / 2 >= MIN_AREA / 2);
    if (!loops.length) continue;
    const d = pathData(loops, ox, oy);
    last = d.length;
    if (d.length > MAX_D) continue;
    const r = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><path fill-rule="evenodd" d="${d}"/></svg>`);
    if (r.ok) return { svg: r.svg, paths: [d], size, mode, epsilon: e, outlines: loops };
    if (!/too detailed/.test(r.error)) throw new Error(r.error);
    last = r.svg?.length ?? Math.max(last, MAX_SVG + 1);
  }
  throw new Error(`The image is too detailed to trace into an icon (${last ? `about ${last} characters` : "too many shapes"}, limit ${MAX_SVG}). Try a simpler shape, fewer details or a smaller image.`);
}
