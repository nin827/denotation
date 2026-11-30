import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EMOJI_CATEGORIES, searchEmoji } from "../../source/app/js/emojiData.js";
import { isEmojiArg, cleanIconArg, cleanIconValue, iconArgOf, iconValueOf } from "../../source/app/js/blocks/iconTok.js";
import { cleanProp } from "../../source/app/js/pageProps.js";
import { cleanIcon } from "../../source/app/js/terms.js";
import { cleanCallout } from "../../source/app/js/blocks/callout.js";

const all = EMOJI_CATEGORIES.flatMap((c) => c.emoji);

test("emoji data: shape", () => {
  assert.ok(EMOJI_CATEGORIES.length >= 6);
  assert.ok(all.length >= 300, `only ${all.length}`);
  assert.equal(new Set(all.map((x) => x.e)).size, all.length, "emoji are unique");
  for (const c of EMOJI_CATEGORIES) {
    assert.ok(c.name && c.emoji.length, c.name);
  }
  for (const x of all) {
    assert.ok(x.n.length > 0, `name of ${x.e}`);
    assert.ok(x.e.length > 0 && /[^\x00-\x7f]/.test(x.e), `emoji ${x.e}`);
  }
});

test("emoji data: size cap", () => {
  const bytes = readFileSync(new URL("../../source/app/js/emojiData.js", import.meta.url)).length;
  assert.ok(bytes < 25 * 1024, `emojiData.js is ${bytes} bytes`);
});

test("emoji data: search", () => {
  assert.equal(searchEmoji("").reduce((n, c) => n + c.emoji.length, 0), all.length);
  assert.ok(searchEmoji("rocket").some((c) => c.emoji.some((x) => x.e === "🚀")));
  assert.deepEqual(searchEmoji("zzzzqqq"), []);
  assert.ok(searchEmoji("FIRE").length >= 1);
});

test("emoji data: every emoji is accepted wherever an icon is stored", () => {
  for (const { e } of all) {
    assert.ok(isEmojiArg(e), `isEmojiArg ${e}`);
    assert.equal(cleanIconArg(e), e, `cleanIconArg ${e}`);
    assert.equal(iconArgOf(e), e, `iconArgOf ${e}`);
    assert.equal(iconValueOf(e), e, `iconValueOf ${e}`);
    assert.equal(cleanIconValue(e), e, `cleanIconValue ${e}`);
    assert.equal(cleanIcon(e), e, `terms.cleanIcon ${e}`);
    assert.equal(cleanProp({ name: "x", icon: e })?.icon, e, `pageProps icon ${e}`);
    assert.ok(e.length <= 16 && e.length <= 64, `length ${e}`);
  }
});

test("emoji data: callout custom icon keeps emoji", () => {
  for (const { e } of all) {
    const out = cleanCallout({ type: "callout", preset: "note", custom: { icon: e } });
    assert.equal(out.custom?.icon, e, e);
  }
});
