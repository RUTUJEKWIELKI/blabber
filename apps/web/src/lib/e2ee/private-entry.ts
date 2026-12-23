import { managedSecurePilot, SECURE_INBOX_PATH } from "./pilot-config";

/** Only explicit NEW conversation actions use this switch. Existing conversations keep their own transport. */
export function beginPrivateConversation(
  legacy: () => void,
  loadDocument: (path: string) => void = path => window.location.assign(path),
): void {
  if (managedSecurePilot) {
    // Use a fresh document for the secure CSP/SW boundary. No names, tokens, drafts or recipient IDs in URLs.
    // Even a misconfigured managed build reaches the unavailable state, never legacy plaintext.
    // The destination still requires the user to select recipients and explicitly confirm an invitation.
    loadDocument(SECURE_INBOX_PATH);
    return;
  }
  legacy();
}
