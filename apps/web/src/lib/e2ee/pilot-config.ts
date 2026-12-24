/** This is a separate, operator-enabled experimental transport. It never
 * changes the encryption state of an existing Incommon conversation. */
export const managedSecurePilot = import.meta.env.VITE_E2EE_ACCOUNT_ENABLED === "true";
export const conversationCutoverBuild = import.meta.env.VITE_E2EE_CONVERSATION_CUTOVER_ENABLED === "true";
export const SECURE_INBOX_PATH = "/secure-messages";
export const securePilotBuild = import.meta.env.VITE_E2EE_EXPERIMENTAL === "true";

const loopback = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

export function validatePilotOrigin(enabled: boolean, raw: string | undefined, documentOrigin: string): string | null {
  if (!enabled || !raw) return null;
  try {
    const host = new URL(raw);
    const page = new URL(documentOrigin);
    if (host.username || host.password || host.search || host.hash || host.pathname !== "/") return null;
    if (page.protocol !== "https:" && !(page.protocol === "http:" && loopback(page.hostname))) return null;
    if (host.protocol === "https:") return host.origin;
    // Disposable local browser fixture only. An HTTPS Internet deployment
    // must not allow a plaintext connection to a loopback service by mistake.
    if (host.protocol === "http:" && loopback(page.hostname) && loopback(host.hostname)) return host.origin;
    return null;
  } catch { return null; }
}

export function pilotHomeserver(): string | null {
  if (typeof location === "undefined") return null;
  return validatePilotOrigin(securePilotBuild, import.meta.env.VITE_E2EE_MATRIX_HOMESERVER, location.origin);
}

/** A tiny capability probe, not a cryptographic implementation. A restrictive
 * CSP or unsupported browser must stop before any credential can be entered. */
export async function pilotRuntimeAvailable(): Promise<boolean> {
  try {
    if (!globalThis.isSecureContext || !globalThis.crypto?.subtle || !globalThis.indexedDB || typeof navigator.locks?.request !== "function" || typeof globalThis.AbortSignal?.any !== "function" || typeof globalThis.AbortSignal?.timeout !== "function" || !navigator.serviceWorker || navigator.serviceWorker.controller || typeof WebAssembly === "undefined") return false;
    await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    return !navigator.serviceWorker?.controller;
  } catch { return false; }
}
