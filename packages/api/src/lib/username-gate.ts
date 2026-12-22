// Server-side username requirement: an account without a canonical
// handle (legacy or OAuth sign-ups) may only reach the procedures the
// required-username dialog itself needs — claiming the handle, the
// suspension appeal, and account management (sessions, privacy,
// export, deactivation, deletion). Everything else waits until the
// handle is claimed, so the requirement cannot be bypassed by calling
// the API directly. Sign-out and password/passkey flows are Better
// Auth endpoints outside tRPC and always work.
//
// The list is explicit, like SUSPENSION_EXEMPT_PATHS: a new procedure
// is gated by default and never exempts itself.
export const USERNAME_EXEMPT_PATHS: readonly string[] = [
  "user.myUsername",
  "user.claimMyUsername",
  // Suspension appeal + own status (mirrors SUSPENSION_EXEMPT_PATHS).
  "admin.me",
  "admin.createAppeal",
  "admin.myAppeals",
  // Account management reachable from the dialog.
  "account.status",
  "account.sessions",
  "account.revokeSession",
  "account.setFieldVisibility",
  "account.updatePrivacy",
  "account.markLoginEventsSeen",
  "account.groupInvitePreference",
  "account.setGroupInvitePreference",
  "groupInvitations.list",
  "account.stepUpStatus",
  "account.stepUp",
  "account.exportData",
  "account.deactivate",
  "account.reactivate",
  "account.requestDeletion",
  "account.cancelDeletion",
];

export function usernameBlocksPath(path: string | undefined): boolean {
  if (!path) return true;
  return !USERNAME_EXEMPT_PATHS.includes(path);
}
