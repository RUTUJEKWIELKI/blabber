/** Local-only pilot. An ordinary or hosted release never loads its crypto chunk. */
export const nativeDmBuild =
  import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true";
export function nativeDmEnabled() {
  return (
    nativeDmBuild &&
    typeof location !== "undefined" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
  );
}
export function nativeDmPath(conversationId: string) {
  return (
    "/secure-messages?" +
    new URLSearchParams({ conversation: conversationId, native: "true" })
  );
}

export function nativeDmRestartEnabled() {
  return (
    nativeDmEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true"
  );
}
