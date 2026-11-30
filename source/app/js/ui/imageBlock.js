// The /image block. Stored: src, caption, width?, height? ("320px" / "20em" / { const: id }), align? ("center" | "right"; left is the default).
import { IMAGE_ALIGNS } from "../blocks/model.js";
import { h } from "./dom.js";
import { ico } from "../icons/index.js";
import { toast, errorToast } from "./dialogs.js";
import { shrink, safeSrc, keepOriginal } from "./imageUtil.js";
import { resolveSize, normSize, SIZE_RANGES } from "../sizes.js";
import { constantsFor, onConstantsChange, openSizeDialog, dragHandle } from "./sizing.js";
import { setBlockMenu } from "./blockExtras.js";
import { waitsForClick, imagePlaceholder } from "./remoteImage.js";

const ALIGN_LABEL = { left: "Left", center: "Centre", right: "Right" };
const ALIGN_ICON = { left: "text-align-start", center: "text-align-center", right: "text-align-end" };
/** Save the original file of an image ("file:<id>"), fetching it from the storage location when this browser doesn't have it. */
async function downloadOriginal(ref) {
  try {
    const { defaultFiles, parseFileRef } = await import("../fileStore.js");
    const { saveBinaryFile } = await import("./files.js");
    const id = parseFileRef(ref);
    const files = defaultFiles();
    const meta = id && (await files.getMeta(id));
    const bytes = meta && (await files.load(id));
    if (!bytes) throw new Error("The original isn't available here (it is in the storage location, which is not connected).");
    await saveBinaryFile(meta.name, bytes, meta.type);
  } catch (e) {
    errorToast("Could not save the original image.", e, "Try again.");
  }
}
export const alignOf = (b) => IMAGE_ALIGNS.includes(b.align) ? b.align : "left";

/** The image size dialog (width and height as a size or a repository constant name). Used by the block and its menu. */
export function openImageSizeDialog(b, inst, a) {
  const constants = constantsFor(inst.ctx);
  return openSizeDialog({
    title: "Image size",
    constants,
    hint: `Use px, em or rem (a bare number means px), or the name of a repository constant${constants.length ? "" : " (this repository has none yet)"}. A constant holding a number (px) or text like 20em resizes every image that uses it. Width alone keeps the aspect ratio.`,
    fields: [
      { key: "width", label: "Width", value: b.width ?? null, allowConst: true },
      { key: "height", label: "Height", value: b.height ?? null, allowConst: true }
    ],
    onSave: ({ width, height }) => {
      for (const [k, v] of [["width", width], ["height", height]]) {
        if (v === null) delete b[k];
        else b[k] = v;
      }
      a.save();
      a.redraw();
    },
    onReset: () => {
      delete b.width;
      delete b.height;
      a.save();
      a.redraw();
    }
  });
}
export function setImageAlign(b, align, a) {
  if (align === "left") delete b.align;
  else b.align = align;
  a.save();
  a.redraw();
}

export function imageBody(b, inst, a) {
  const locked = inst.ctx.locked;
  const box = h("div", { class: "img-box" });
  const note = h("div", { class: "img-size-note", role: "note", hidden: true });
  const picker = h("input", {
    type: "file",
    accept: "image/*",
    hidden: true,
    onChange: async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        b.src = await shrink(f);
        // the original goes to files/ (repository folder when synced); the shrunk copy stays as the preview in the page
        const ref = await keepOriginal(f);
        if (ref) b.file = ref;
        else {
          delete b.file;
          toast("The original file could not be saved here, so the page keeps the smaller picture.", "info");
        }
        a.save();
        a.redraw();
      } catch (err) {
        errorToast("Could not add the image.", err, "Try another file.");
      }
    }
  });
  let img = null;
  /** Put the stored width / height on the picture; say why when a constant cannot be used as a size. */
  const applySize = () => {
    if (!img) return;
    const constants = constantsFor(inst.ctx);
    const reasons = [];
    for (const k of ["width", "height"]) {
      const r = resolveSize(b[k], constants, SIZE_RANGES.image);
      img.style[k] = r.css ?? "";
      if (r.reason) reasons.push(`${k === "width" ? "Width" : "Height"}: ${r.reason}.`);
    }
    img.classList.toggle("stretch", !!(img.style.width && img.style.height));
    note.replaceChildren(...reasons.length ? [ico("info"), h("span", {}, ` ${reasons.join(" ")} Showing the automatic size.`)] : []);
    note.hidden = !reasons.length;
  };
  if (b.src && safeSrc(b.src) && waitsForClick(b.src)) {
    box.append(imagePlaceholder(b.src, b.caption, () => a.redraw()));
  } else if (b.src && safeSrc(b.src)) {
    img = h("img", { src: b.src, alt: b.caption || "", class: "img" });
    img.addEventListener("error", () => {
      img = null;
      box.replaceChildren(h("div", { class: "img-fail" }, "This image can't load here. Claude artifacts block images from other websites. Upload the file instead to embed it."));
    });
    box.append(img);
    if (!locked) {
      const grip = (kind, label) => {
        const el = h("span", { class: `img-grip ${kind}`, "aria-hidden": "true", title: label });
        dragHandle(el, {
          begin: () => {
            const r = img.getBoundingClientRect();
            return { w0: r.width, h0: r.height, hadH: !!b.height };
          },
          move: (st, dx, dy) => {
            if (kind !== "s") {
              const w = normSize(st.w0 + dx, SIZE_RANGES.image);
              if (w) b.width = w;
              if (kind === "se" && st.hadH && w) b.height = normSize(st.h0 * (parseFloat(w) / st.w0), SIZE_RANGES.image);
            } else {
              const v = normSize(st.h0 + dy, SIZE_RANGES.image);
              if (v) b.height = v;
            }
            applySize();
          },
          end: (_st, moved) => moved && a.save()
        });
        return el;
      };
      box.append(grip("e", "Drag to change the width"), grip("s", "Drag to change the height"), grip("se", "Drag to resize (keeps the proportions)"));
    }
  } else if (!locked) {
    const url = h("input", { type: "url", placeholder: "Paste an image URL…", onKeydown: (e) => {
      if (e.key === "Enter") setUrl();
    } });
    const setUrl = () => {
      const v = url.value.trim();
      if (!safeSrc(v)) return toast("That is not a valid image URL. Enter an address that starts with http:// or https://.", "error");
      b.src = v;
      delete b.file;
      a.save();
      a.redraw();
    };
    box.append(h(
      "div",
      { class: "img-empty" },
      h("button", { onClick: () => picker.click() }, "Upload Image"),
      h("span", { class: "hint" }, "or"),
      url,
      h("button", { onClick: setUrl }, "Embed Link"),
      h("div", { class: "hint" }, "Uploads are shrunk to fit.")
    ));
  } else box.append(h("div", { class: "img-fail" }, "Empty image"));
  const caption = h("input", {
    class: "caption",
    type: "text",
    value: b.caption,
    placeholder: "Caption",
    readonly: locked,
    onInput: (e) => {
      b.caption = e.target.value;
      a.save();
      if (img) img.alt = b.caption || "";
    }
  });
  const align = alignOf(b);
  // size, replace and alignment are in the block menu (right-click, long-press or the ≡ handle), not in a bar above the picture
  setBlockMenu(b, () => {
    if (!b.src || locked) return [];
    const cur = alignOf(b);
    return [
      { header: true, label: "Image" },
      { label: "Image size\u2026", icon: ico("ruler"), hint: [b.width, b.height].filter((v) => typeof v === "string").join(" \u00d7 ") || null, onSelect: () => openImageSizeDialog(b, inst, a) },
      { label: "Replace image\u2026", icon: ico("replace"), onSelect: () => picker.click() },
      ...(b.file ? [{ label: "Download original", icon: ico("download"), onSelect: () => downloadOriginal(b.file) }] : []),
      { label: "Align:", icon: ico(ALIGN_ICON[cur]), hint: ALIGN_LABEL[cur], items: IMAGE_ALIGNS.map((k) => ({
        label: ALIGN_LABEL[k],
        icon: ico(cur === k ? "check" : ALIGN_ICON[k]),
        onSelect: () => setImageAlign(b, k, a)
      })) }
    ];
  });
  const wrap = h("div", { class: "img-wrap", "data-align": align }, box, note, b.src || !locked ? caption : null, picker);
  applySize();
  if (img) onConstantsChange(wrap, applySize);
  return wrap;
}
