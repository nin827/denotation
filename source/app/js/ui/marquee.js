// Long one-line text that follows Settings > Sidebar > Long titles: "wrap" wraps (CSS reads :root[data-titles] and
// --title-lines), "marquee" rolls each element that is too long for its line. Each element's first child is the moving text.
const HOLD_MS = 2e3;
const SPEED = 30;
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** (Re)start the roll on the elements of `els` that overflow; stops it on the rest, and on all of them in wrap mode. */
export function rollOverflowing(els) {
  const list = [...els];
  for (const t of list) {
    if (!t.classList.contains("roll")) continue;
    t.firstElementChild?.getAnimations?.().forEach((a) => a.cancel());
    t.classList.remove("roll");
  }
  if (document.documentElement.dataset.titles === "wrap" || calm()) return;
  const over = list.filter((t) => t.firstElementChild?.animate && t.scrollWidth - t.clientWidth > 1);
  for (const t of over) t.classList.add("roll");
  for (const t of over) {
    const d = t.firstElementChild.scrollWidth - t.clientWidth + 12;
    const travel = d / SPEED * 1e3;
    const total = HOLD_MS * 2 + travel;
    t.firstElementChild.animate([
      { transform: "translateX(0)", offset: 0 },
      { transform: "translateX(0)", offset: HOLD_MS / total },
      { transform: `translateX(${-d}px)`, offset: (HOLD_MS + travel) / total },
      { transform: `translateX(${-d}px)`, offset: 1 }
    ], { duration: total, iterations: Infinity, easing: "linear" });
  }
}
