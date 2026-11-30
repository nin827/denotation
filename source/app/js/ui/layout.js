import { h } from "./dom.js";
import { ico } from "../icons/index.js";

export function createLayout({ appEl: appEl, getLocked, onChange, onPin }) {
  const narrow = window.matchMedia("(max-width: 700px)");
  const hover = window.matchMedia("(hover: hover) and (pointer: fine)");
  let open = !narrow.matches;
  let peek = false; // opened by hovering the left edge: it slides away again when the pointer leaves
  let leaveTimer = 0;
  const scrim = h("div", { id: "side-scrim", hidden: true, onClick: () => api.close() });
  // Wide screens: a click on the opener pins the sidebar open. Phones: it opens the sidebar as an overlay for now.
  const opener = h("button", { id: "side-open", title: "Open sidebar (Ctrl/Cmd+\\)", "aria-label": "Open sidebar", onClick: () => (narrow.matches || !onPin ? api.open() : onPin()), onMouseenter: () => api.peek() }, ico("panel-left-open"));
  const edge = h("div", { id: "side-edge", hidden: true, onMouseenter: () => api.peek() });
  document.body.append(scrim, edge, opener);
  const sideEl = document.getElementById("sidebar");
  const cancelLeave = () => clearTimeout(leaveTimer);
  sideEl?.addEventListener("mouseenter", cancelLeave);
  sideEl?.addEventListener("mouseleave", () => {
    if (!peek) return;
    cancelLeave();
    const tryClose = () => {
      if (!peek) return;
      // a menu or dialog opened from the sidebar keeps it in view
      if (document.querySelector(".menu, .modal")) leaveTimer = setTimeout(tryClose, 400);
      else api.close();
    };
    leaveTimer = setTimeout(tryClose, 350);
  });
  const mode = () => !narrow.matches && getLocked() ? "pinned" : open ? "overlay" : "closed";
  function apply() {
    const m = mode();
    if (m === "pinned") peek = false;
    appEl.dataset.side = m;
    scrim.hidden = m !== "overlay" || peek;
    opener.hidden = m !== "closed";
    edge.hidden = m !== "closed" || !hover.matches || narrow.matches;
    onChange?.(m);
  }
  narrow.addEventListener("change", () => {
    open = false;
    peek = false;
    apply();
  });
  const api = {
    mode,
    apply,
    open() {
      open = true;
      peek = false;
      cancelLeave();
      apply();
    },
    /** Slide the sidebar in temporarily (pointer on the left edge). */
    peek() {
      if (mode() !== "closed" || !hover.matches || narrow.matches) return;
      open = true;
      peek = true;
      apply();
    },
    close() {
      if (mode() === "pinned") return;
      open = false;
      peek = false;
      cancelLeave();
      apply();
    },
    toggle() {
      if (mode() === "closed") api.open();
      else api.close();
    },
    /** Call after navigating: an overlay sidebar gets out of the way. */
    afterNavigate() {
      if (mode() === "overlay") {
        open = false;
        peek = false;
        apply();
      }
    }
  };
  // On-screen keyboard: browsers that shrink only the visual viewport (iOS, Chrome with default settings) leave the
  // layout viewport alone, so publish the keyboard height as --kb (bottom sheets, toasts) and keep the typing field in view.
  const vv = window.visualViewport;
  if (vv) {
    let lastKb = 0;
    const sync = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty("--kb", `${kb}px`);
      if (kb > lastKb + 80) {
        const el = document.activeElement;
        if (el?.matches?.("input, textarea, select, [contenteditable]")) setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
      }
      lastKb = kb;
    };
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
  }
  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
      e.preventDefault();
      api.toggle();
    }
  });
  open = false;
  apply();
  return api;
}
