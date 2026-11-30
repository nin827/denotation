// Turns an uploaded image file into a page / row `iconFile` (see ../iconFile.js): a small display copy plus the original's name, size and resolution.
import { ICON_MAX_SIDE, ICON_MAX_SRC, cleanIconFile } from "../iconFile.js";
import { keepOriginal } from "./imageUtil.js";

export const ICON_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml";
const MAX_INPUT = 25 * 1048576;
const MAX_SVG = 1048576;

const readDataUrl = (blob) => new Promise((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(fr.result);
  fr.onerror = () => rej(fr.error);
  fr.readAsDataURL(blob);
});
const loadImage = (url) => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = () => rej(new Error("That image could not be read."));
  img.src = url;
});
const toBlob = (canvas, type, q) => new Promise((r) => canvas.toBlob(r, type, q));

/** Decodes `file` to a bitmap-like { source, width, height }. SVG is only ever drawn onto a canvas (rasterised), never stored. */
async function decode(file) {
  if (file.type === "image/svg+xml") {
    if (file.size > MAX_SVG) throw new Error("That SVG is too large (limit 1 MB).");
    const img = await loadImage(await readDataUrl(file)); // an <img> never runs scripts in an SVG
    const width = img.naturalWidth || ICON_MAX_SIDE;
    const height = img.naturalHeight || ICON_MAX_SIDE;
    return { source: img, width, height };
  }
  const bmp = await createImageBitmap(file);
  return { source: bmp, width: bmp.width, height: bmp.height };
}

/** The iconFile for an image File; throws an Error with a readable message when it cannot be used. */
export async function makeIconFile(file) {
  if (!file || !/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(file.type)) throw new Error("Choose a PNG, JPEG, GIF, WebP or SVG image.");
  if (file.size > MAX_INPUT) throw new Error("That image is too large (limit 25 MB).");
  const { source, width, height } = await decode(file);
  if (!width || !height) throw new Error("That image has no size.");
  let scale = Math.min(1, ICON_MAX_SIDE / Math.max(width, height));
  for (let attempt = 0; attempt < 8; attempt++, scale *= 0.8) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const [type, q] of [["image/png"], ["image/webp", 0.85], ["image/webp", 0.65], ["image/jpeg", 0.8]]) {
      const blob = await toBlob(canvas, type, q);
      if (!blob || blob.type !== type) continue;
      const src = await readDataUrl(blob);
      if (src.length > ICON_MAX_SRC) continue;
      const out = cleanIconFile({ src, name: file.name, size: file.size, width, height, type: file.type });
      if (out) {
        // the original (SVG included) is kept in files/; src stays the small display copy
        const ref = await keepOriginal(file);
        return ref ? { ...out, file: ref } : out;
      }
    }
  }
  throw new Error("Could not shrink that image enough to use as an icon.");
}
