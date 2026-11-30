import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryFileStore, addFile } from "../../source/app/js/fileStore.js";
import { createAttachments, toMarkdownFiles, asText } from "../../source/app/js/vault.js";
import { newBlock } from "../../source/app/js/blocks/model.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PREVIEW = `data:image/png;base64,${PNG}`;
const bytesOf = (n) => Uint8Array.from({ length: 40 }, (_, i) => (i * 7 + n) & 255);

async function setup() {
  const files = createMemoryFileStore();
  await addFile(files, { id: "f1", bytes: bytesOf(1), name: "Holiday photo.png", type: "image/png" });
  await addFile(files, { id: "f2", bytes: bytesOf(2), name: "holiday photo.PNG", type: "image/png" }); // same name, other case
  return files;
}

test("createAttachments: original names, dedup, same id twice, fallbacks", async () => {
  const files = await setup();
  const att = createAttachments({ files });
  const blocks = [
    newBlock("image", { src: PREVIEW, file: "file:f1" }),
    newBlock("image", { src: PREVIEW, file: "file:f2" }),
    newBlock("image", { src: PREVIEW, file: "file:f1" }),
    newBlock("image", { src: PREVIEW, file: "file:gone" }), // original not available: preview
    newBlock("image", { src: "https://example.com/a.png" }),
    newBlock("image", { src: PREVIEW })
  ];
  await att.load(blocks);
  const paths = blocks.map((b) => att.src(b));
  assert.deepEqual(paths.slice(0, 3), ["attachments/Holiday photo.png", "attachments/holiday photo 2.png", "attachments/Holiday photo.png"]);
  assert.equal(paths[3], "attachments/image-1.png");
  assert.equal(paths[4], null, "a plain link is kept by the caller");
  assert.equal(paths[5], "attachments/image-1.png", "the same preview is written once");
  assert.equal(att.files.length, 3);
  const f1 = att.files.find((f) => f.path === "attachments/Holiday photo.png");
  assert.deepEqual([...f1.data], [...bytesOf(1)], "original bytes, not the preview");
});

test("toMarkdownFiles links originals under attachments/ and falls back to the preview", async () => {
  const files = await setup();
  const pages = [{ id: "p1", type: "page", title: "Trip", parentId: null, blocks: [
    newBlock("image", { src: PREVIEW, file: "file:f1", caption: "me" }),
    newBlock("image", { src: PREVIEW, file: "file:nope", caption: "lost" })
  ] }];
  const attachments = createAttachments({ files });
  await attachments.load(pages[0].blocks);
  const out = toMarkdownFiles({ pages, rows: [] }, { attachments });
  const md = asText(out.find((f) => f.path.endsWith(".md")).data);
  assert.match(md, /!\[me\]\(attachments\/Holiday%20photo\.png\)/);
  assert.match(md, /!\[lost\]\(attachments\/image-1\.png\)/);
  assert.deepEqual([...out.find((f) => f.path === "attachments/Holiday photo.png").data], [...bytesOf(1)]);
  // without originals (the default): the preview is the attachment
  const plain = toMarkdownFiles({ pages, rows: [] });
  assert.ok(plain.some((f) => f.path === "attachments/image-1.png") && !plain.some((f) => f.path.includes("Holiday")));
});
