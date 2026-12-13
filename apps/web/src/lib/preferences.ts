export type FeedDensity = "comfortable" | "compact";

const DENSITY_KEY = "incommon:feed-density";

export function getFeedDensity(): FeedDensity {
  try {
    return window.localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

export function setFeedDensity(density: FeedDensity) {
  try {
    window.localStorage.setItem(DENSITY_KEY, density);
  } catch {
    // Storage can be unavailable (private mode); density still applies for the session.
  }
  document.documentElement.dataset.density = density;
}

export function applyStoredDensity() {
  document.documentElement.dataset.density = getFeedDensity();
}
