import type { Database } from "@blabber/db";

/**
 * Bot credential revocation on password change/reset (security audit
 * 2026-12-22, item 5). A password reset is the recovery path after a
 * suspected compromise; bot tokens minted before it must not survive
 * it. The same applies to a voluntary change and to setting a first
 * password on an OAuth account. Every credential the user owns dies:
 * personal and OAuth-delegated BotToken rows are deleted, and bot
 * accounts lose their DM token (the bot identity itself stays).
 */

const PASSWORD_CHANGE_PATHS = new Set([
  "/change-password",
  "/reset-password",
  "/set-password",
]);

/** True for Better Auth endpoints that set a new password. */
export function isPasswordChangePath(path: string | undefined | null): boolean {
  return path != null && PASSWORD_CHANGE_PATHS.has(path);
}

export async function revokeBotTokens(
  database: Database,
  userId: string,
): Promise<{ personalTokens: number; botAccounts: number }> {
  const [tokens, bots] = await Promise.all([
    database.botToken.deleteMany({ where: { ownerId: userId } }),
    database.botAccount.updateMany({
      where: { ownerId: userId, tokenHash: { not: null } },
      data: { tokenId: null, tokenHash: null, tokenExpiresAt: null },
    }),
  ]);
  return { personalTokens: tokens.count, botAccounts: bots.count };
}
