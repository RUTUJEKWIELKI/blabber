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

/** Group-only native MLS candidate, layered on the existing local pilots. */
export function nativeGroupEnabled() {
  return (
    nativeDmRestartEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_PILOT === "true"
  );
}

export const nativeDevicePath = "/secure-messages?native=true&devices=true";
export function nativeGroupPath(conversationId: string) {
  return (
    "/secure-messages?" +
    new URLSearchParams({
      conversation: conversationId,
      native: "true",
      group: "true",
    })
  );
}

export function nativeHistoryArchiveEnabled() {
  return (
    nativeDmRestartEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT === "true" &&
    location.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(location.hostname)
  );
}

/** V2 media stays off unless the local native restart and media pilots are explicitly enabled. */
export function nativeDmMediaEnabled() {
  return (
    nativeDmRestartEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_MEDIA_PILOT === "true"
  );
}

export function nativeGroupMediaEnabled() {
  return (
    nativeGroupEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT === "true"
  );
}

/** Explicit irreversible native-only cutover, local candidate only. */
export function nativeGroupCutoverEnabled() {
  return (
    nativeGroupEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT === "true"
  );
}

/** Creation admission only. Previously created required conversations remain
 * closed even if this flag is disabled; V3 readers use nativeGroupEnabled(). */
export function nativeGroupRequiredEnabled() {
  return (
    nativeGroupEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT === "true"
  );
}
