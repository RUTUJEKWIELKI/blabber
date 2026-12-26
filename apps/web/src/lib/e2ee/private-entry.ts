import { conversationCutoverBuild, managedSecurePilot, SECURE_INBOX_PATH } from "./pilot-config";

export const nativeRequiredCreationBuild = import.meta.env.VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT === "true";

/** Only explicit NEW conversation actions use this switch. Existing conversations keep their own transport. */
export function beginPrivateConversation(
  legacy: () => void,
  loadDocument: (path: string) => void = path => window.location.assign(path),
): void {
  // Canonical cutover needs a logical Incommon conversation and its roster.
  // This callback creates metadata only; the server enforces the persistent
  // write fence before any private message/attachment.
  if (nativeRequiredCreationBuild || conversationCutoverBuild) { legacy(); return; }
  if (managedSecurePilot) {
    // Use a fresh document for the secure CSP/SW boundary. No names, tokens, drafts or recipient IDs in URLs.
    // Even a misconfigured managed build reaches the unavailable state, never legacy plaintext.
    // The destination still requires the user to select recipients and explicitly confirm an invitation.
    loadDocument(SECURE_INBOX_PATH);
    return;
  }
  legacy();
}

/** Stronger-only request hint; server policy is authoritative even for old clients. */
export function nativeRequiredCreationInput(): { requireNative?: true } {
  return nativeRequiredCreationBuild ? { requireNative: true } : {};
}
