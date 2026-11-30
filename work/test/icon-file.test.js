import test from "node:test";
import assert from "node:assert/strict";
import { cleanIconFile, isIconSrc, iconFileLabel, formatBytes, iconFileKey, ICON_MAX_SRC } from "../../source/app/js/iconFile.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const good = () => ({ src: PNG, name: "logo.png", size: 34000, width: 512, height: 512, type: "image/png" });

test("a valid iconFile is kept", () => {
  assert.deepEqual(cleanIconFile(good()), good());
});
test("idempotent", () => {
  const once = cleanIconFile({ ...good(), name: "  a\nb\t.png  " });
  assert.equal(once.name, "a b .png");
  assert.deepEqual(cleanIconFile(once), once);
});
test("accepts png, jpeg, webp and gif display copies only", () => {
  for (const t of ["png", "jpeg", "webp", "gif"]) assert.ok(cleanIconFile({ ...good(), src: `data:image/${t};base64,AAAA` }), t);
  assert.equal(cleanIconFile({ ...good(), src: "data:image/svg+xml;base64,AAAA" }), null);
  assert.equal(cleanIconFile({ ...good(), src: "data:image/svg+xml;utf8,<svg onload=alert(1)>" }), null);
  assert.equal(cleanIconFile({ ...good(), src: "data:text/html;base64,AAAA" }), null);
  assert.equal(cleanIconFile({ ...good(), src: "data:image/bmp;base64,AAAA" }), null);
});
test("other schemes are rejected", () => {
  for (const src of ["javascript:alert(1)", "https://example.com/a.png", "/a.png", "", null, 5, "data:image/png;base64,AA\"onerror=\"x"]) {
    assert.equal(cleanIconFile({ ...good(), src }), null, String(src));
  }
});
test("oversize display copy is rejected", () => {
  const head = "data:image/png;base64,";
  assert.ok(cleanIconFile({ ...good(), src: head + "A".repeat(ICON_MAX_SRC - head.length) }));
  assert.equal(cleanIconFile({ ...good(), src: head + "A".repeat(ICON_MAX_SRC - head.length + 1) }), null);
  assert.equal(isIconSrc(head + "A".repeat(ICON_MAX_SRC)), false);
});
test("numbers must be non-negative integers", () => {
  for (const k of ["size", "width", "height"]) {
    for (const v of [1.5, -1, NaN, Infinity, "10", null, undefined, 1e13]) assert.equal(cleanIconFile({ ...good(), [k]: v }), null, `${k}=${v}`);
    assert.ok(cleanIconFile({ ...good(), [k]: 0 }));
  }
});
test("non-objects, arrays and bad types are rejected", () => {
  for (const v of [null, undefined, "x", 3, [], true]) assert.equal(cleanIconFile(v), null);
  assert.equal(cleanIconFile({ ...good(), type: "image/png; <x>" }), null);
  assert.equal(cleanIconFile({ ...good(), name: 5 }).name, "");
});
test("long names are cut and extra fields dropped", () => {
  const c = cleanIconFile({ ...good(), name: "x".repeat(500), evil: "y" });
  assert.equal(c.name.length, 120);
  assert.equal("evil" in c, false);
});
test("reference label", () => {
  assert.equal(iconFileLabel(good()), "logo.png · 33 KB · 512×512");
  assert.equal(iconFileLabel({ ...good(), src: "x" }), "");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1572864), "1.5 MB");
});
test("key changes with the picture", () => {
  assert.notEqual(iconFileKey(good()), iconFileKey({ ...good(), src: PNG.slice(0, -4) + "AAAA" }));
  assert.equal(iconFileKey(null), "");
});
