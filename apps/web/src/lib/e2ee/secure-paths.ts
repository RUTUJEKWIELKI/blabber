/** Only these exact paths can host a secure document. Potential spellings of
 * either path are protected from ordinary shell/telemetry/cache, but are never
 * allowed to enter key handling. Keep worker/host matchers in sync. */
export const ENCRYPTION_SETTINGS_PATH = "/settings/encryption";
export const SECURE_THREAD_DOCUMENT_PATH = "/secure-messages";
export const LEGACY_DEVICE_PATH = "/secure-messages?native=true&devices=true";

export function securePathClass(pathname: string): "thread" | "account-key" | "secure-alias" | "ordinary" {
  if (pathname === SECURE_THREAD_DOCUMENT_PATH) return "thread";
  if (pathname === ENCRYPTION_SETTINGS_PATH) return "account-key";
  let normalized = pathname;
  for (let i = 0; i < 3; i++) {
    try { const decoded = decodeURIComponent(normalized); if (decoded === normalized) break; normalized = decoded; }
    catch { break; }
  }
  normalized = normalized.toLowerCase().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  try { normalized = new URL(normalized, "https://document-boundary.invalid").pathname; } catch { /* use normalized value */ }
  return /^\/(?:secure-messages|settings\/encryption)(?:\/|$)/.test(normalized) ? "secure-alias" : "ordinary";
}

export function isLegacyDeviceSelector(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.size === 2 && params.get("native") === "true" && params.get("devices") === "true";
}
