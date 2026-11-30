import test from "node:test";
import assert from "node:assert/strict";
import { parseInline, stripInline, buildToken, scanTokens, replaceNthToken, tokenFallback } from "../../source/app/js/blocks/inline.js";
import { cleanIconArg, cleanIconColorArg, iconArgOf, iconValueOf, iconFallback, cleanIconValue } from "../../source/app/js/blocks/iconTok.js";
import { normalizeBlocks, newBlock, ICON_BLOCK_SIZE } from "../../source/app/js/blocks/model.js";
import { blocksToMarkdown } from "../../source/app/js/blocks/markdown.js";

test("icon token: build, parse and round trip", () => {
  for (const [args, tok] of [
    [["rocket"], "{{icon:rocket}}"],
    [["rocket", "240"], "{{icon:rocket|240}}"],
    [["rocket", "grey"], "{{icon:rocket|grey}}"],
    [["custom/my-logo", "0"], "{{icon:custom/my-logo|0}}"],
    [["\u{1F680}"], "{{icon:\u{1F680}}}"]
  ]) {
    assert.equal(buildToken("icon", args), tok);
    const nodes = parseInline(`a ${tok} b`);
    assert.equal(nodes.length, 3);
    assert.equal(nodes[1].kind, "icon");
    assert.deepEqual(nodes[1].args, args);
    assert.equal(buildToken("icon", nodes[1].args), tok);
  }
});
test("icon token: an empty colour is dropped, bad values stay literal text", () => {
  assert.equal(buildToken("icon", ["star", ""]), "{{icon:star}}");
  for (const bad of [
    "{{icon:}}", "{{icon:Rocket}}", "{{icon:rocket|45}}", "{{icon:rocket|360}}", "{{icon:rocket|red}}", "{{icon:rocket|0|1}}",
    "{{icon:ro cket}}", "{{icon:custom/}}", "{{icon:custom/A}}", "{{icon:a/b}}", "{{icon:<script>}}", "{{icon:\"onload=x}}", "{{icon:url(x)}}",
    `{{icon:${"a".repeat(61)}}}`, `{{icon:custom/${"a".repeat(41)}}}`, `{{icon:${"\u{1F600}".repeat(9)}}}`, "{{icon:\u{1F600}<}}", "{{icon:é'}}"
  ]) {
    assert.equal(scanTokens(bad).length, 0, bad);
    assert.equal(parseInline(bad).every((n) => n.t === "text"), true, bad);
  }
});
test("icon token: survives inside emphasis, links and next to other tokens; ignored in code spans", () => {
  const n = parseInline("**b {{icon:star|60}}** and [x {{icon:home}}](https://a.b) `{{icon:star}}`");
  assert.equal(n[0].t, "b");
  assert.equal(n[0].children[1].kind, "icon");
  const link = n.find((x) => x.t === "link");
  assert.equal(link.children[1].kind, "icon");
  assert.equal(n.find((x) => x.t === "code").v, "{{icon:star}}");
});
test("icon token: plain text and markdown fall back to the emoji or the icon name", () => {
  assert.equal(stripInline("go {{icon:rocket}} now"), "go [rocket] now");
  assert.equal(stripInline("go {{icon:custom/my-logo|0}}"), "go [my-logo]");
  assert.equal(stripInline("go {{icon:\u{1F680}}}"), "go \u{1F680}");
  assert.equal(tokenFallback(parseInline("{{icon:star}}")[0]), "[star]");
  const md = blocksToMarkdown([{ id: "a", type: "p", text: "hi {{icon:star|30}}" }, { id: "b", type: "icon", icon: "icon:rocket", size: 64 }, { id: "c", type: "icon", icon: "\u{1F680}", size: 64 }]);
  assert.equal(md, "hi [star]\n\n[rocket]\n\n\u{1F680}");
});
test("icon token: replaceNthToken changes or removes one icon", () => {
  const t = "{{icon:a}} x {{icon:b|30}} y";
  assert.equal(replaceNthToken(t, "icon", 1, "{{icon:c}}"), "{{icon:a}} x {{icon:c}} y");
  assert.equal(replaceNthToken(t, "icon", 0, ""), " x {{icon:b|30}} y");
  assert.equal(replaceNthToken(t, "icon", 2, "z"), null);
});
test("icon helpers: picker values and token arguments", () => {
  assert.equal(iconArgOf("icon:rocket"), "rocket");
  assert.equal(iconArgOf("icon:custom/logo"), "custom/logo");
  assert.equal(iconArgOf("\u{1F680}"), "\u{1F680}");
  assert.equal(iconArgOf("rocket!"), null);
  assert.equal(iconArgOf(null), null);
  assert.equal(iconValueOf("rocket"), "icon:rocket");
  assert.equal(iconValueOf("\u{1F680}"), "\u{1F680}");
  assert.equal(cleanIconArg("x".repeat(500)), null);
  assert.equal(cleanIconColorArg(30), "30");
  assert.equal(cleanIconColorArg("030"), null);
  assert.equal(cleanIconColorArg(undefined), "");
  assert.equal(iconFallback("custom/a-b"), "[a-b]");
  assert.equal(cleanIconValue("icon:star"), "icon:star");
  assert.equal(cleanIconValue("icon:\u{1F680}"), null);
  assert.equal(cleanIconValue("star"), null);
  assert.equal(cleanIconValue("\u{1F680}"), "\u{1F680}");
  assert.equal(cleanIconValue("icon:custom/x\" onload=1"), null);
});
test("icon block: defaults and cleaning drop unknown values", () => {
  const b = newBlock("icon");
  assert.equal(b.icon, "icon:star");
  assert.equal(b.size, ICON_BLOCK_SIZE.def);
  const [c] = normalizeBlocks([{ id: "x", type: "icon", icon: "icon:custom/logo", iconColor: 240, size: 96.4, align: "center" }]);
  assert.deepEqual({ ...c }, { id: "x", type: "icon", icon: "icon:custom/logo", iconColor: 240, size: 96, align: "center" });
  const [d] = normalizeBlocks([{ id: "y", type: "icon", icon: "<img src=x>", iconColor: "nope", size: "big", align: "justify" }]);
  assert.equal("icon" in d, false);
  assert.equal("iconColor" in d, false);
  assert.equal(d.size, ICON_BLOCK_SIZE.def);
  assert.equal("align" in d, false);
  const [e] = normalizeBlocks([{ id: "z", type: "icon", icon: "\u{1F680}", iconColor: "grey", size: 9999, align: "left" }, ]);
  assert.equal(e.size, ICON_BLOCK_SIZE.max);
  assert.equal(e.iconColor, "grey");
  assert.equal("align" in e, false);
  const [f] = normalizeBlocks([{ id: "w", type: "icon", icon: "icon:star", size: -5 }]);
  assert.equal(f.size, ICON_BLOCK_SIZE.min);
  const [g] = normalizeBlocks([{ id: "v", type: "icon", icon: "icon:star", size: NaN }]);
  assert.equal(g.size, ICON_BLOCK_SIZE.def);
});
