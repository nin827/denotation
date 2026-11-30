import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeSvg, cleanIcon, cleanIcons, addIcon, renameIcon, removeIcon, nameProblem, slugName, uniqueName, customNameOf, customRef, iconUrl,
  MAX_ICONS, MAX_SVG, MAX_PNG, MAX_TOTAL, MAX_NAME
} from "../../source/app/js/customIcons.js";
import { setCustomIconSource, setCustomIcons, lookupCustomIcon, customIconsFor, customIconUrl, resetCustomIcons } from "../../source/app/js/iconRegistry.js";
import { cleanIconColor, iconColorCss } from "../../source/app/js/iconColor.js";
import { cleanIcon as cleanIconRef } from "../../source/app/js/terms.js";
import { cleanStyles, optionStyleProblem } from "../../source/app/js/optionStyle.js";
import { calloutIconColor, cleanCallout, setLook } from "../../source/app/js/blocks/callout.js";

const GOOD = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round"><path d="M4 12h16M12 4v16"/><circle cx="12" cy="12" r="8"/></svg>';
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const wrap = (inner, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs} viewBox="0 0 24 24">${inner}</svg>`;
const P = '<path d="M0 0h10"/>';
const FORBIDDEN = /script|onload|onclick|onmouseover|href|javascript|style|foreignObject|url\(|<use|<image|&|ENTITY|DOCTYPE/i;

test("a clean SVG keeps shapes and drops width/height, with its own root", () => {
  const r = sanitizeSvg(GOOD);
  assert.ok(r.ok, r.error);
  assert.match(r.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24"/);
  assert.ok(r.svg.includes('<path d="M4 12h16M12 4v16"/>') && r.svg.includes("<circle"));
  assert.ok(!r.svg.includes('width="24"'));
  assert.deepEqual(sanitizeSvg(r.svg), r, "sanitising is idempotent");
});
test("hostile SVGs: scripts, handlers, links, styles, foreignObject", () => {
  const cases = [
    wrap(`<script>alert(1)</script>${P}`),
    wrap(P, 'onload="alert(1)"'),
    wrap('<path d="M0 0" onclick="alert(1)" onmouseover="x()"/>'),
    wrap(`<use href="http://evil/x.svg#a"/>${P}`),
    wrap(`<use xlink:href="#a"/>${P}`),
    wrap(`<style>path{fill:url(http://evil/x)}</style>${P}`),
    wrap('<path d="M0 0h1" style="fill:url(http://evil)"/>'),
    wrap('<path d="M0 0h1" fill="url(#x)"/>'),
    wrap('<path d="M0 0h1" fill="url(http://evil/a)" stroke="red"/>'),
    wrap(`<foreignObject><div onclick="x()">hi</div></foreignObject>${P}`),
    wrap(`<image href="http://evil/x.png"/>${P}`),
    wrap(`<g><g><script>1</script></g>${P}</g>`),
    wrap('<path d="M0 0h1" xlink:href="http://evil"/>')
  ];
  for (const svg of cases) {
    const r = sanitizeSvg(svg);
    assert.ok(r.ok, svg);
    assert.doesNotMatch(r.svg, FORBIDDEN, svg);
  }
  const link = sanitizeSvg(wrap(`<a href="javascript:alert(1)">${P}</a>${P}`));
  assert.ok(link.ok);
  assert.doesNotMatch(link.svg, FORBIDDEN);
  assert.equal(sanitizeSvg(wrap("<script>alert(1)</script>")).ok, false, "no shapes left");
  assert.equal(sanitizeSvg(wrap("<text>hi</text>")).ok, false);
  assert.equal(sanitizeSvg(wrap(`<script>if(1<2)alert(1)</script>${P}`)).ok, false, "script text that is not markup is refused");
});
test("DOCTYPE, entities, CDATA and processing instructions are refused; an XML declaration and comments are fine", () => {
  assert.equal(sanitizeSvg(`<!DOCTYPE svg [<!ENTITY x "y">]>${wrap(P)}`).ok, false);
  assert.equal(sanitizeSvg(`<?xml version="1.0"?><!DOCTYPE svg SYSTEM "http://evil/x.dtd">${wrap(P)}`).ok, false);
  assert.equal(sanitizeSvg(wrap(`<![CDATA[<script>]]>${P}`)).ok, false);
  assert.equal(sanitizeSvg(wrap(`<?php echo 1 ?>${P}`)).ok, false);
  assert.ok(sanitizeSvg(`<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by hand -->${wrap(P)}`).ok);
  const r = sanitizeSvg(wrap('<path d="M0 0&#x3C;h1"/><path d="M0 0h1" fill="&#117;rl(x)"/>'));
  assert.ok(r.ok);
  assert.doesNotMatch(r.svg, /&#|<h1|url/);
});
test("not an SVG or broken markup is refused", () => {
  for (const t of ["", "   ", "hello", "<html><body>x</body></html>", "<svg><path d='M0 0'/>", "<svg></g></svg>", "<svg><path d='M0 0'/></svg><svg><path d='M0 0'/></svg>", "<<<>>>", null, 5, {}]) {
    assert.equal(sanitizeSvg(t).ok, false, String(t));
  }
});
test("attribute values are checked, not just names", () => {
  const r = sanitizeSvg('<svg viewBox="0 0 24 24"><path d="M0 0 L5 5 javascript:alert(1)"/><rect x="1" y="2" width="5" height="5" fill="red" transform="translate(1 2) scale(2)" opacity="0.5"/><rect width="calc(1px)" height="5" transform="translate(1) alert(1)" stroke="expression(x)" stroke-linecap="evil"/></svg>');
  assert.ok(r.ok);
  assert.ok(r.svg.includes('transform="translate(1 2) scale(2)"') && r.svg.includes('fill="red"') && r.svg.includes('opacity="0.5"'));
  assert.ok(!/calc|alert|expression|evil|javascript/.test(r.svg), r.svg);
});
test("only allow-listed elements and attributes appear in the output, even for random garbage", () => {
  let seed = 12345;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const tags = ["svg", "g", "path", "circle", "script", "style", "use", "a", "foreignObject", "image", "text", "iframe", "rect", "SVG", "svg:path"];
  const attrs = ["d", "onload", "href", "xlink:href", "style", "fill", "class", "id", "cx", "points", "transform", "xmlns:evil", "data-x"];
  const vals = ["M0 0h1", "javascript:1", "url(#a)", "red", "12", "1 2 3 4", "translate(1)", "<x>", "&amp;", "&quot;", "x\ny"];
  const okTags = ["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"];
  const okAttrs = ["xmlns", "viewBox", "d", "points", "cx", "cy", "r", "rx", "ry", "x", "y", "width", "height", "x1", "y1", "x2", "y2", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill-rule", "clip-rule", "opacity", "fill-opacity", "stroke-opacity", "transform"];
  let accepted = 0;
  for (let i = 0; i < 400; i++) {
    const make = (d) => {
      const t = tags[rnd(tags.length)];
      const a = Array.from({ length: rnd(4) }, () => ` ${attrs[rnd(attrs.length)]}="${vals[rnd(vals.length)]}"`).join("");
      const kids = d < 3 ? Array.from({ length: rnd(3) }, () => make(d + 1)).join("") : "";
      return rnd(5) ? `<${t}${a}>${kids}</${t}>` : `<${t}${a}/>`;
    };
    const r = sanitizeSvg(`<svg viewBox="0 0 24 24">${make(0)}${make(0)}<path d="M0 0h1"/></svg>`);
    if (!r.ok) continue;
    accepted++;
    for (const [, tag] of r.svg.matchAll(/<\/?([A-Za-z][\w:-]*)/g)) assert.ok(okTags.includes(tag), r.svg);
    for (const [, name] of r.svg.matchAll(/\s([a-zA-Z:-]+)="/g)) assert.ok(okAttrs.includes(name), `${name} in ${r.svg}`);
    assert.doesNotMatch(r.svg, /javascript|url\(|&(?!amp;|quot;|lt;)/i);
  }
  assert.ok(accepted > 20, "the fuzz exercised accepted documents too");
});
test("huge or deeply nested input is refused fast", () => {
  const t0 = Date.now();
  assert.equal(sanitizeSvg(`<svg viewBox="0 0 1 1">${"<path d='M0 0'/>".repeat(20000)}</svg>`).ok, false);
  assert.equal(sanitizeSvg(`<svg viewBox="0 0 1 1"><path d="${"M0 0 ".repeat(40000)}"/></svg>`).ok, false);
  assert.equal(sanitizeSvg(`<svg>${"<g>".repeat(5000)}<path d="M0 0"/>${"</g>".repeat(5000)}</svg>`).ok, false);
  assert.equal(sanitizeSvg(`<svg viewBox="0 0 1 1">${`<path d="${"M1 1 ".repeat(700)}"/>`.repeat(3)}</svg>`).ok, false, "over the cleaned-size cap");
  assert.equal(sanitizeSvg(`<svg ${'a="b" '.repeat(50000)}></svg>`).ok, false);
  assert.ok(Date.now() - t0 < 4000);
  const ok = sanitizeSvg('<svg viewBox="0 0 24 24"><path d="M0 0h10"/></svg>');
  assert.ok(ok.svg.length <= MAX_SVG);
});
test("viewBox: kept, derived from width and height, or defaulted", () => {
  assert.match(sanitizeSvg('<svg viewBox="0 0 32 32"><path d="M0 0h1"/></svg>').svg, /viewBox="0 0 32 32"/);
  assert.match(sanitizeSvg('<svg width="48" height="48"><path d="M0 0h1"/></svg>').svg, /viewBox="0 0 48 48"/);
  assert.match(sanitizeSvg('<svg><path d="M0 0h1"/></svg>').svg, /viewBox="0 0 24 24"/);
  assert.match(sanitizeSvg('<svg viewBox="0 0 0 -4"><path d="M0 0h1"/></svg>').svg, /viewBox="0 0 24 24"/);
});

test("names: rules, slugs, uniqueness", () => {
  assert.equal(nameProblem("my-icon"), null);
  assert.equal(nameProblem("a1-b2-c3"), null);
  for (const n of ["", "My-Icon", "my icon", "-a", "a-", "a--b", "a_b", "é", "a/b", "../x", "x".repeat(MAX_NAME + 1), null, 5]) assert.ok(nameProblem(n), String(n));
  assert.ok(nameProblem("dup", ["DUP"]).includes("already"));
  assert.equal(slugName("My Cool Icon.SVG"), "my-cool-icon");
  assert.equal(slugName("  ***.png"), "icon");
  assert.equal(slugName("Ünï--cödé!.svg"), "uni-code");
  assert.ok(slugName("x".repeat(100)).length <= MAX_NAME);
  assert.equal(nameProblem(slugName("any!! thing @@ 2024.png")), null);
  assert.equal(uniqueName("star.svg", ["star"]), "star-2");
  assert.equal(uniqueName("star.svg", ["star", "star-2"]), "star-3");
  assert.equal(uniqueName("star.svg", []), "star");
  assert.equal(nameProblem(uniqueName("y".repeat(60), ["y".repeat(40)])), null);
});
test("references: icon:custom/<name>", () => {
  assert.equal(customRef("a-b"), "icon:custom/a-b");
  assert.equal(customNameOf("icon:custom/a-b"), "a-b");
  for (const v of ["icon:custom/", "icon:custom/A", "icon:custom/a b", "icon:rocket", "custom/a", "icon:custom/../x", null, 5, `icon:custom/${"a".repeat(41)}`]) assert.equal(customNameOf(v), null, String(v));
  assert.equal(cleanIconRef("icon:custom/my-icon"), "icon:custom/my-icon");
  assert.equal(cleanIconRef("icon:custom/My Icon"), null);
  assert.equal(cleanIconRef("icon:custom/"), null);
  assert.equal(cleanIconRef("icon:rocket"), "icon:rocket");
});
test("caps: count, total size, PNG size, bad kinds", () => {
  let list = [];
  for (let i = 0; i < MAX_ICONS; i++) {
    const r = addIcon(list, { id: `i${i}`, name: `icon-${i}`, kind: "svg", data: GOOD });
    assert.ok(r.icons, r.error);
    list = r.icons;
  }
  assert.match(addIcon(list, { id: "x", name: "one-more", kind: "svg", data: GOOD }).error, /at most 64/);
  assert.ok(addIcon([], { id: "a", name: "a", kind: "png", data: PNG }).icons);
  assert.match(addIcon([], { id: "a", name: "a", kind: "png", data: `data:image/png;base64,${"A".repeat(MAX_PNG)}` }).error, /too large/);
  assert.match(addIcon([], { id: "a", name: "a", kind: "png", data: "data:image/svg+xml;base64,AAAA" }).error, /not a PNG/);
  assert.match(addIcon([], { id: "a", name: "a", kind: "png", data: "javascript:alert(1)" }).error, /not a PNG/);
  assert.match(addIcon([], { id: "a", name: "a", kind: "gif", data: "x" }).error, /SVG or a PNG/);
  assert.match(addIcon([], { id: "a", name: "Bad Name", kind: "svg", data: GOOD }).error, /lowercase/);
  assert.match(addIcon([{ id: "q", name: "a", kind: "svg", data: GOOD }], { id: "b", name: "a", kind: "svg", data: GOOD }).error, /already/);
  assert.match(addIcon([], { id: "a", name: "a", kind: "svg", data: "<svg><script/></svg>" }).error, /no shapes/i);
  let big = [];
  let refused = null;
  for (let i = 0; i < MAX_ICONS && !refused; i++) {
    const r = addIcon(big, { id: `p${i}`, name: `p-${i}`, kind: "png", data: `data:image/png;base64,${"A".repeat(MAX_PNG - 30)}` });
    if (r.error) refused = r.error;
    else big = r.icons;
  }
  assert.match(refused, /space/);
  assert.ok(big.reduce((n, i) => n + i.data.length, 0) <= MAX_TOTAL);
});
test("cleanIcons drops invalid, repeated and over-budget entries and re-sanitises SVG", () => {
  const dirty = [
    { id: "1", name: "ok", kind: "svg", data: GOOD },
    { id: "2", name: "ok", kind: "svg", data: GOOD },
    { id: "1", name: "other", kind: "svg", data: GOOD },
    { id: "3", name: "evil", kind: "svg", data: '<svg viewBox="0 0 1 1"><path d="M0 0" onload="x()"/><script>1</script></svg>' },
    { id: "4", name: "Bad", kind: "svg", data: GOOD },
    { id: "5", name: "png", kind: "png", data: PNG },
    { id: "6", name: "nopng", kind: "png", data: "data:text/html;base64,AAAA" },
    { id: "7!", name: "badid", kind: "svg", data: GOOD },
    null, 5, "x", [],
    { id: "8", name: "unknown", kind: "gif", data: PNG }
  ];
  const out = cleanIcons(dirty);
  assert.deepEqual(out.map((i) => i.name), ["ok", "evil", "png"]);
  assert.ok(!out[1].data.includes("onload") && !out[1].data.includes("script"));
  assert.deepEqual(cleanIcons(undefined), []);
  assert.deepEqual(cleanIcons("x"), []);
  assert.deepEqual(cleanIcons(out), out, "idempotent");
  assert.equal(cleanIcon({ id: "a", name: "a", kind: "svg", data: "<svg/>" }), null);
});
test("rename and remove", () => {
  const a = addIcon([], { id: "a", name: "one", kind: "svg", data: GOOD }).icons;
  const b = addIcon(a, { id: "b", name: "two", kind: "svg", data: GOOD }).icons;
  assert.deepEqual(renameIcon(b, "a", "uno").icons.map((i) => i.name), ["uno", "two"]);
  assert.ok(renameIcon(b, "a", "two").error);
  assert.ok(renameIcon(b, "a", "Bad Name").error);
  assert.ok(renameIcon(b, "zzz", "x").error);
  assert.equal(renameIcon(b, "a", "one").icons.length, 2, "keeping the own name is fine");
  assert.deepEqual(removeIcon(b, "a").map((i) => i.id), ["b"]);
  assert.deepEqual(removeIcon(null, "a"), []);
});
test("icon URLs: SVG is re-sanitised, PNG must be a PNG data URL", () => {
  assert.match(iconUrl({ kind: "svg", data: GOOD }), /^data:image\/svg\+xml,%3Csvg/);
  assert.ok(!decodeURIComponent(iconUrl({ kind: "svg", data: '<svg viewBox="0 0 1 1"><path d="M0 0" onload="x()"/></svg>' })).includes("onload"));
  assert.equal(iconUrl({ kind: "svg", data: "<script>x</script>" }), "");
  assert.equal(iconUrl({ kind: "png", data: PNG }), PNG);
  assert.equal(iconUrl({ kind: "png", data: 'data:image/png;base64,AA"onload="x' }), "");
  assert.equal(iconUrl({ kind: "png", data: "https://evil/x.png" }), "");
  assert.equal(iconUrl(null), "");
});

test("registry: lookup, current repo wins, deterministic fallback, pull-based rebuild", () => {
  resetCustomIcons();
  const icon = (name, data = GOOD) => ({ id: `i-${name}`, name, kind: "svg", data });
  let pages = [
    { id: "r2", type: "repo", icons: [icon("star"), icon("only-two")] },
    { id: "r1", type: "repo", icons: [icon("star", GOOD.replace("M4 12", "M5 12"))] },
    { id: "r3", type: "repo", trashedAt: 1, icons: [icon("trashed")] },
    { id: "d1", type: "database" }
  ];
  let current = null;
  setCustomIconSource(() => pages, () => current);
  assert.equal(lookupCustomIcon("nope"), null);
  assert.equal(lookupCustomIcon("trashed"), null);
  assert.equal(lookupCustomIcon("star").repoId, "r1", "no current repo: the first by id");
  current = "r2";
  assert.equal(lookupCustomIcon("star").repoId, "r2", "the current repository wins");
  assert.equal(lookupCustomIcon("star", "r1").repoId, "r1", "an explicit repository wins over the current one");
  assert.equal(lookupCustomIcon("only-two").repoId, "r2");
  current = "r1";
  assert.equal(lookupCustomIcon("only-two").repoId, "r2", "falls back to other repositories");
  assert.deepEqual(customIconsFor().map((i) => i.name), ["star"]);
  assert.deepEqual(customIconsFor("r2").map((i) => i.name), ["star", "only-two"]);
  assert.match(customIconUrl("star"), /^data:image\/svg\+xml,/);
  assert.equal(customIconUrl("nope"), "");
  pages = [{ id: "r1", type: "repo", icons: [icon("fresh")] }];
  assert.equal(lookupCustomIcon("star"), null);
  assert.equal(lookupCustomIcon("fresh").repoId, "r1");
  setCustomIcons("r1", [icon("fresh"), icon("added")]);
  assert.ok(lookupCustomIcon("added"));
  setCustomIcons("r1", []);
  assert.equal(lookupCustomIcon("fresh"), null);
  resetCustomIcons();
  assert.equal(lookupCustomIcon("x"), null);
  assert.deepEqual(customIconsFor(), []);
});
test("registry: a lone repository with icons is the default when no current repo is known", () => {
  resetCustomIcons();
  setCustomIconSource(() => [{ id: "only", type: "repo", icons: [{ id: "1", name: "a", kind: "svg", data: GOOD }] }]);
  assert.deepEqual(customIconsFor().map((i) => i.name), ["a"]);
  resetCustomIcons();
});

test("icon colours: stored shape is a hue, grey or nothing", () => {
  assert.equal(cleanIconColor(30), 30);
  assert.equal(cleanIconColor("grey"), "grey");
  for (const v of [null, undefined, 31, 360, "red-ish", {}, -30, ""]) assert.equal(cleanIconColor(v), null, String(v));
  assert.equal(iconColorCss(240), "oklch(var(--blk-fg) 240)");
  assert.equal(iconColorCss("grey"), "var(--text)");
  assert.equal(iconColorCss(null), null);
});
test("option styles keep iconColor only next to an icon", () => {
  const s = cleanStyles({ a: { icon: "icon:star", iconColor: 90, color: 30 }, b: { iconColor: 90 }, c: { icon: "icon:custom/mine", iconColor: "grey" }, d: { icon: "icon:star", iconColor: 45 } }, ["a", "b", "c", "d"]);
  assert.deepEqual(s, { a: { color: 30, icon: "icon:star", iconColor: 90 }, c: { icon: "icon:custom/mine", iconColor: "grey" }, d: { icon: "icon:star" } });
  assert.notEqual(optionStyleProblem({ styles: { a: { icon: "icon:star", iconColor: 45 } } }), null);
  assert.equal(optionStyleProblem({ styles: { a: { icon: "icon:custom/mine", iconColor: 90 } } }), null);
});
test("callouts: iconColor in the look, as an override, and cleaned", () => {
  assert.equal(calloutIconColor({ type: "callout", icon: "icon:star", iconColor: 150 }), 150);
  assert.equal(calloutIconColor({ type: "callout" }), null);
  const p = { type: "callout", preset: "info" };
  setLook(p, "iconColor", 210);
  assert.equal(calloutIconColor(p), 210);
  cleanCallout(p);
  assert.equal(p.custom.iconColor, 210);
  p.custom.iconColor = 45;
  cleanCallout(p);
  assert.equal(p.custom, undefined);
});
