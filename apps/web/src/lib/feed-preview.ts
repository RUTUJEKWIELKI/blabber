/** Build-time opt-in. The server independently checks its runtime switch. */
export function liveFeedPreferences() {
  return import.meta.env.VITE_FOR_YOU_PREFERENCES_ENABLED === "true";
}
export function previewFeedPreferences() {
  return liveFeedPreferences() || (import.meta.env.DEV && import.meta.env.VITE_FOR_YOU_PREVIEW === "true");
}
