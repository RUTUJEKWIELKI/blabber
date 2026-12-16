// There is no production rollout or remote experiment switch.
export function previewFeedPreferences() {
  return import.meta.env.DEV && import.meta.env.VITE_FOR_YOU_PREVIEW === "true";
}
