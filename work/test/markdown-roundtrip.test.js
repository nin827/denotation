// Markdown export / import round trips for the block kinds the 0.4.1 block audit found lossy or unsafe (M3, m2, m4, m5, m7),
// plus the guards on the new <details> parsing (hostile nesting, unclosed tags).
import { test } from "node:test";
import assert from "node:assert/strict";
import { blocksToMarkdown, markdownToBlocks } from "../../source/app/js/blocks/markdown.js";
import { fuzz } from "./fixtures/fuzz.js";

let n = 0;
const b = (type, props = {}) => ({ id: `b${++n}`, type, ...props });
const shape = (blocks) => blocks.map((x) => {
  const out = { type: x.type };
  for (const k of ["text", "caption", "src", "lang", "fold"]) if (x[k] !== undefined && x[k] !== "") out[k] = x[k];
  if (x.children?.length) out.children = shape(x.children);
  return out;
});
const round = (blocks, ctx) => markdownToBlocks(blocksToMarkdown(blocks, ctx));

test("M3: a toggle (with nested toggles and lists) comes back as a toggle with its children", () => {
  const blocks = [b("toggle", { text: "Outer **bold**", children: [b("p", { text: "inner" }), b("toggle", { text: "Inner", children: [b("bullet", { text: "x" }), b("bullet", { text: "y" })] })] }), b("p", { text: "after" })];
  const md = blocksToMarkdown(blocks);
  assert.match(md, /^<details><summary>Outer \*\*bold\*\*<\/summary>/);
  assert.deepEqual(shape(markdownToBlocks(md)), [
    { type: "toggle", text: "Outer **bold**", children: [{ type: "p", text: "inner" }, { type: "toggle", text: "Inner", children: [{ type: "bullet", text: "x" }, { type: "bullet", text: "y" }] }] },
    { type: "p", text: "after" }
  ]);
  // GitHub-style input written by hand (attributes, open) reads the same way
  assert.deepEqual(shape(markdownToBlocks("<details open>\n<summary>Hi</summary>\n\nbody\n</details>")), [{ type: "toggle", text: "Hi", children: [{ type: "p", text: "body" }] }]);
});

test("m7: a toggle heading keeps its children; a callout stays a callout; a quote starting [!NOTE] stays a quote", () => {
  const blocks = [b("h2", { text: "Section", fold: true, children: [b("p", { text: "under" })] }), b("callout", { text: "Note this\nsecond line" }), b("quote", { text: "[!NOTE] just a quote" })];
  assert.deepEqual(shape(round(blocks)), [
    { type: "h2", text: "Section", fold: true, children: [{ type: "p", text: "under" }] },
    { type: "callout", text: "Note this\nsecond line" },
    { type: "quote", text: "[!NOTE] just a quote" }
  ]);
  assert.equal(markdownToBlocks("> [!warning] Careful\n> really")[0].type, "callout");
});

test("m7: a table of contents exports as a list of the page's headings", () => {
  const md = blocksToMarkdown([b("toc"), b("h2", { text: "One" }), b("h3", { text: "Sub" }), b("toggle", { text: "T", children: [b("h2", { text: "Two" })] })]);
  assert.match(md, /^- One\n {2}- Sub\n- Two\n\n## One/);
});

test("m2: code that holds a ``` line keeps one block (a longer fence)", () => {
  const code = "before\n```\nmiddle\n````\nafter";
  const md = blocksToMarkdown([b("code", { text: code, lang: "md" }), b("p", { text: "next" })]);
  assert.match(md, /^`````md\n/);
  assert.deepEqual(shape(markdownToBlocks(md)), [{ type: "code", text: code, lang: "md" }, { type: "p", text: "next" }]);
  assert.deepEqual(shape(round([b("code", { text: "plain" })])), [{ type: "code", text: "plain", lang: "plain" }]);
});

test("m4: image captions with brackets round-trip; embedded pictures without an attachment are text, not a dangling link", () => {
  const img = b("image", { src: "https://example.com/a (1).png", caption: "a ]x[ b \\ c" });
  const md = blocksToMarkdown([img]);
  assert.equal(md, "![a \\]x\\[ b \\\\ c](https://example.com/a%20%281%29.png)");
  assert.deepEqual(shape(markdownToBlocks(md)), [{ type: "image", caption: "a ]x[ b \\ c", src: "https://example.com/a%20%281%29.png" }]);
  const data = blocksToMarkdown([b("image", { src: "data:image/png;base64,AAAA", caption: "Cat" }), b("p", { text: "{{img:data:image/png;base64,AAAA|10|10|Dog}}" })]);
  assert.doesNotMatch(data, /embedded-image|\]\(/);
  assert.match(data, /\[image: Cat\]/);
  assert.match(data, /\[image: Dog\]/);
  // with an attachment (ctx.imageSrc) the link is written
  assert.equal(blocksToMarkdown([b("image", { src: "data:image/png;base64,AAAA", caption: "Cat" })], { imageSrc: () => "attachments/cat.png" }), "![Cat](attachments/cat.png)");
});

test("m5: a bookmark or image with an unsafe URL is never written as a link", async () => {
  for (const url of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", " javascript:alert(1)", "data:text/html,<script>x</script>", "vbscript:x", "\u0001javascript:x", "java\tscript:x"]) {
    const md = blocksToMarkdown([b("bookmark", { url, title: "Click" }), b("image", { src: url, caption: "pic" }), b("p", { text: `{{img:${url}|1|1|alt}}` })]);
    assert.doesNotMatch(md, /\]\(/, `${url}: ${md}`);
  }
  assert.equal(blocksToMarkdown([b("bookmark", { url: "https://example.com/a(b)", title: "A [b]" })]), "[A \\[b\\]](https://example.com/a%28b%29)");
  assert.equal(blocksToMarkdown([b("bookmark", { url: "mailto:x@example.com", title: "" })]), "[mailto:x@example.com](mailto:x@example.com)");
});

test("a paragraph that looks like <details> stays a paragraph", () => {
  const blocks = [b("p", { text: "<details><summary>x</summary>" }), b("p", { text: "</details>" })];
  assert.deepEqual(shape(round(blocks)), [{ type: "p", text: "<details><summary>x</summary>" }, { type: "p", text: "</details>" }]);
});

test("<details> parsing: hostile nesting and unclosed tags stay fast and never throw", async () => {
  const deepMd = "<details><summary>x</summary>\n".repeat(5000) + "core\n" + "</details>\n".repeat(5000);
  let t = performance.now();
  const out = markdownToBlocks(deepMd);
  assert.ok(performance.now() - t < 3000, "deep nesting");
  assert.ok(JSON.stringify(out).includes("core"), "the innermost text is kept");
  t = performance.now();
  markdownToBlocks("<details><summary>x</summary>\n".repeat(50000));
  assert.ok(performance.now() - t < 3000, "many unclosed");
  t = performance.now();
  markdownToBlocks("</details>\n".repeat(50000) + "```\n" + "<details><summary>x</summary>\n".repeat(50000));
  assert.ok(performance.now() - t < 3000, "unclosed fence");
  const bits = ["<details>", "<details><summary>a</summary>", "</details>", "<summary>", "```", "````", "> [!NOTE]", "> ", "- x", "  - y", "text", "![a\\]](https://x/y.png)", ""];
  await fuzz("md-details", 300, (r) => {
    const md = Array.from({ length: r.int(0, 30) }, () => r.pick(bits)).join("\n");
    const blocks = markdownToBlocks(md);
    assert.doesNotThrow(() => JSON.stringify(blocks));
    assert.doesNotThrow(() => markdownToBlocks(blocksToMarkdown(blocks)));
  });
});

test("random block trees survive export -> import -> export unchanged (second pass is stable)", async () => {
  const kinds = ["p", "h2", "bullet", "toggle", "callout", "quote", "code", "divider"];
  const texts = ["plain", "a ]b[ c", "```", "[!NOTE] x", "<details>", "- not a list", "# not a heading", "$x$", "line\nbreak"];
  const tree = (r, d) => Array.from({ length: r.int(1, 4) }, () => {
    const type = r.pick(kinds);
    const x = b(type, type === "divider" ? {} : { text: r.pick(texts) });
    if (type === "toggle" && d < 3 && r.chance(0.6)) x.children = tree(r, d + 1);
    if (type === "code") x.text = r.pick(["a\n```\nb", "x", "````"]);
    return x;
  });
  await fuzz("md-roundtrip-stable", 200, (r) => {
    const once = blocksToMarkdown(markdownToBlocks(blocksToMarkdown(tree(r, 0))));
    const twice = blocksToMarkdown(markdownToBlocks(once));
    assert.equal(twice, once);
  });
});
