import { exactNativePreviewOrigin, freshNativePreviewDocument } from "./native-preview-origin";
import { nativeWorkerDocumentUncontrolled } from "./native-worker-document";

/** Local candidate or explicitly pinned isolated preview. OFF and ordinary
 * hosted builds never load the crypto implementation. */
export const nativeDmBuild =
  import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true";
export const nativePreviewBuild = import.meta.env.VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT === "true";
declare const __INCOMMON_NATIVE_PREVIEW_ORIGIN__: string;
const previewOrigin = () => typeof __INCOMMON_NATIVE_PREVIEW_ORIGIN__ === "string" ? exactNativePreviewOrigin(__INCOMMON_NATIVE_PREVIEW_ORIGIN__) : null;
const localHost = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
export function nativeDmEnabled() {
  if (!nativeDmBuild || typeof location === "undefined") return false;
  if (nativePreviewBuild) {
    return import.meta.env.PROD && previewOrigin() === location.origin;
  }
  return localHost(location.hostname) && ["http:", "https:"].includes(location.protocol);
}
/** Only the dedicated fresh scoped document, never a SPA history transition
 * from Home or ordinary Messages, can enter preview native crypto. */
export function nativePreviewDocumentAllowed() {
  if (!nativePreviewBuild || !nativeDmEnabled()) return false;
  try {
    if (!nativeWorkerDocumentUncontrolled()) return false;
    const navigation = performance.getEntriesByType("navigation");
    return navigation.length === 1 && freshNativePreviewDocument(location.origin, location.pathname, navigation[0]?.name);
  } catch { return false; }
}

/** Resolve exact API origin after public feature checks and before crypto or
 * network I/O. Preview has no loopback/cross-origin/legacy-transport fallback. */
export function nativeApiOrigin(raw: string, capability: "group" | "device" | "legacy"): string | null {
  if (!nativeDmEnabled()) return null;
  if (nativePreviewBuild) {
    return capability !== "legacy" && nativePreviewDocumentAllowed() && raw === location.origin ? location.origin : null;
  }
  try {
    if (!globalThis.isSecureContext || !navigator.serviceWorker || navigator.serviceWorker.controller) return null;
    const api = new URL(raw);
    return localHost(api.hostname) && api.protocol === location.protocol && api.origin === raw &&
      !api.username && !api.password && api.pathname === "/" && !api.search && !api.hash ? api.origin : null;
  } catch { return null; }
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
    !nativePreviewBuild &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT === "true" &&
    ["http:", "https:"].includes(location.protocol) &&
    ["localhost", "127.0.0.1"].includes(location.hostname)
  );
}

/** V2 media stays off unless the local native restart and media pilots are explicitly enabled. */
export function nativeDmMediaEnabled() {
  return (
    nativeDmRestartEnabled() &&
    !nativePreviewBuild &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_MEDIA_PILOT === "true"
  );
}

export function nativeGroupMediaEnabled() {
  return (
    nativeGroupEnabled() &&
    !nativePreviewBuild &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT === "true"
  );
}

/** Explicit irreversible native-only cutover, local candidate only. */
export function nativeGroupCutoverEnabled() {
  return (
    nativeGroupEnabled() &&
    !nativePreviewBuild &&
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

/** A separate build capability. The signed V3 status independently gates
 * each converted ordinary group; this is never enough to trust a wide row. */
export function nativeGroupWide16Enabled() {
  return !nativePreviewBuild && nativeGroupRequiredEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT === "true" &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT === "true";
}
