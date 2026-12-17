/** The desktop shell scrolls its middle column. Phones scroll the document. */
export function pageScroller() {
  const panel = document.querySelector<HTMLElement>(".social-content");
  return panel && getComputedStyle(panel).overflowY === "auto" ? panel : window;
}

/** Explicit smooth scrolling bypasses CSS. Read both preferences at the point of use. */
export function motionScrollBehavior(): ScrollBehavior {
  return document.documentElement.dataset.reduceMotion === "false" &&
    window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches
    ? "smooth"
    : "auto";
}
