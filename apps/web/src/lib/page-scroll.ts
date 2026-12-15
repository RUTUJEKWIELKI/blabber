/** The desktop shell scrolls its middle column. Phones scroll the document. */
export function pageScroller() {
  const panel = document.querySelector<HTMLElement>(".social-content");
  return panel && getComputedStyle(panel).overflowY === "auto" ? panel : window;
}
