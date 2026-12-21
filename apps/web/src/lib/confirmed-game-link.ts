// Only the launch dialog registers a live link. User-provided markup cannot opt out
// of the generic link reader with an attribute or CSS class.
export const confirmedGameLinkRel = ["noopener", "noreferrer"].join(" ");
const confirmedGameLinks = new WeakSet<HTMLAnchorElement>();

export function registerConfirmedGameLink(anchor: HTMLAnchorElement | null) {
  if (anchor) confirmedGameLinks.add(anchor);
}

export const isConfirmedGameLink = (anchor: HTMLAnchorElement) =>
  confirmedGameLinks.has(anchor) && anchor.target === "_blank" &&
  anchor.relList.contains("noopener") && anchor.relList.contains("noreferrer") &&
  anchor.getAttribute("referrerpolicy") === "no-referrer";
