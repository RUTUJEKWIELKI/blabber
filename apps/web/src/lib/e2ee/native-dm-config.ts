import { exactNativePreviewOrigin, freshNativePreviewDocument, exactNativeProductionOrigin, freshNativeProductionDocument } from "./native-preview-origin";
import { ENCRYPTION_SETTINGS_PATH, LEGACY_DEVICE_PATH } from "./secure-paths";
import { nativeWorkerDocumentUncontrolled } from "./native-worker-document";
import { nativeProductionBrowserDocumentAllowed } from "./native-production-browser";

/** Local candidate, isolated preview, or separately admitted limited
 * production text pilot. OFF builds never load the crypto implementation. */
export const nativeDmBuild =
  import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true";
export const nativePreviewBuild = import.meta.env.VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT === "true";
const nativeLimitedProductionBuild = import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT === "true";
export const nativeProductionDmBuild = import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT === "true";
export const nativeProductionBuild = nativeLimitedProductionBuild || nativeProductionDmBuild;
export const nativeHostedBuild = nativePreviewBuild || nativeProductionBuild;
declare const __INCOMMON_NATIVE_PREVIEW_ORIGIN__: string;
declare const __INCOMMON_NATIVE_PRODUCTION_ORIGIN__: string;
const productionOrigin = () => typeof __INCOMMON_NATIVE_PRODUCTION_ORIGIN__ === "string" ? exactNativeProductionOrigin(__INCOMMON_NATIVE_PRODUCTION_ORIGIN__) : null;
const previewOrigin = () => typeof __INCOMMON_NATIVE_PREVIEW_ORIGIN__ === "string" ? exactNativePreviewOrigin(__INCOMMON_NATIVE_PREVIEW_ORIGIN__) : null;
const localHost = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
export function nativeDmEnabled() {
  if (!nativeDmBuild || typeof location === "undefined") return false;
  if (Number(nativePreviewBuild)+Number(nativeLimitedProductionBuild)+Number(nativeProductionDmBuild)>1) return false;
  if (nativeProductionBuild) {
    return import.meta.env.PROD && globalThis.isSecureContext && productionOrigin() === location.origin;
  }
  if (nativePreviewBuild) {
    return import.meta.env.PROD && previewOrigin() === location.origin;
  }
  return localHost(location.hostname) && ["http:", "https:"].includes(location.protocol);
}
export const nativeProductionDmEnabled = () => nativeProductionDmBuild && nativeDmEnabled();

/** Only the dedicated fresh scoped document, never a SPA history transition
 * from Home or ordinary Messages, can enter hosted native crypto. */
export function nativeHostedDocumentAllowed() {
  if (!nativeHostedBuild || !nativeDmEnabled()) return false;
  if (location.pathname === ENCRYPTION_SETTINGS_PATH && (!nativeProductionDmBuild || location.search !== "" || (location.hash && location.hash !== "#native-history-archive"))) return false;
  try {
    if (!nativeWorkerDocumentUncontrolled() || (nativeProductionDmBuild && !nativeProductionBrowserDocumentAllowed())) return false;
    const navigation = performance.getEntriesByType("navigation");
    const freshDocument = nativeProductionBuild ? freshNativeProductionDocument : freshNativePreviewDocument;
    return navigation.length === 1 && freshDocument(location.origin, location.pathname, navigation[0]?.name);
  } catch { return false; }
}

// Retain the preview-specific check for the preview fixture and callers.
export function nativePreviewDocumentAllowed() {
  return nativePreviewBuild && nativeHostedDocumentAllowed();
}

/** Resolve exact API origin after public feature checks and before crypto or
 * network I/O. Hosted mode has no loopback/cross-origin/legacy-transport fallback. */
export function nativeApiOrigin(raw: string, capability: "group" | "device" | "legacy"): string | null {
  if (!nativeDmEnabled()) return null;
  if (nativeHostedBuild) {
    if (capability !== "device" && location.pathname === ENCRYPTION_SETTINGS_PATH) return null;
    return capability !== "legacy" && nativeHostedDocumentAllowed() && raw === location.origin ? location.origin : null;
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

export const nativeDevicePath = nativeProductionDmBuild ? ENCRYPTION_SETTINGS_PATH : LEGACY_DEVICE_PATH;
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
    !nativeHostedBuild &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT === "true" &&
    ["http:", "https:"].includes(location.protocol) &&
    ["localhost", "127.0.0.1"].includes(location.hostname)
  );
}

/** V2 media stays off unless the local native restart and media pilots are explicitly enabled. */
export function nativeDmMediaEnabled() {
  return (
    nativeDmRestartEnabled() &&
    !nativeHostedBuild &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_MEDIA_PILOT === "true"
  );
}

export function nativeGroupMediaEnabled() {
  if (nativeProductionDmBuild) return nativeGroupEnabled() && nativeHostedDocumentAllowed() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT === "true";
  return (
    nativeGroupEnabled() &&
    !nativeHostedBuild &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT === "true"
  );
}

/** A build capability is not permission to read a file or publish its
 * ciphertext. Require a fresh, selected, closed V3 state from a server
 * advertising the scoped private storage capability. Older servers omit
 * that field. The media routes independently re-authorize each operation. */
export function nativeGroupMediaStatusAllowed(status: {
  state: string; plaintextWritesClosed: boolean; nativeCutover?: unknown;
  legacyUploadDrainPending: boolean; mediaV1Available?: true;
} | null | undefined): boolean {
  return !!status && nativeGroupMediaEnabled() && !status.legacyUploadDrainPending &&
    (!nativeProductionDmBuild || (status.state === "active" && status.plaintextWritesClosed &&
      !!status.nativeCutover && status.mediaV1Available === true));
}

/** Explicit irreversible native-only cutover, local candidate only. */
export function nativeGroupCutoverEnabled() {
  // Ordinary consent and durable server policy are independent; only the
  // fresh prepared secure document can show the existing per-device UX.
  if (nativeProductionDmBuild) return nativeGroupEnabled() && nativeHostedDocumentAllowed();
  return (
    nativeGroupEnabled() &&
    !nativeHostedBuild &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT === "true"
  );
}

/** Creation admission only. Previously created required conversations remain
 * closed even if this flag is disabled; V3 readers use nativeGroupEnabled(). */
export function nativeGroupRequiredEnabled() {
  return (
    !nativeProductionBuild &&
    nativeGroupEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT === "true"
  );
}

/** A separate build capability. The signed V3 status independently gates
 * each converted ordinary group; this is never enough to trust a wide row. */
export function nativeGroupWide16Enabled() {
  return !nativeHostedBuild && nativeGroupRequiredEnabled() &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT === "true" &&
    import.meta.env.VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT === "true";
}
