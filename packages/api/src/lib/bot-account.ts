import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { Database } from "@blabber/db";

import { isAdmin, isSuspended } from "./admin";

type PrincipalDb = Pick<Database, "user" | "accountState" | "accountDeletion">;

// Use current DB state, not potentially stale session claims. A public owner
// must remain eligible after creation, including when authenticating a bot
// directly. Bootstrap admin emails require proof of email ownership here.
export async function botPrincipal(db: PrincipalDb, userId: string) {
  const [user, state, pendingDeletion] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { role: true, email: true, emailVerified: true, isPrivate: true, suspendedUntil: true },
    }),
    db.accountState.findUnique({ where: { userId }, select: { deactivatedAt: true } }),
    db.accountDeletion.findFirst({
      where: { userId, cancelledAt: null, completedAt: null }, select: { id: true },
    }),
  ]);
  if (!user || isSuspended(user) || state?.deactivatedAt || pendingDeletion) return null;
  return {
    canOwn: !user.isPrivate && isAdmin({ role: user.role, email: user.email, emailVerified: user.emailVerified }),
  };
}

export async function isBotOwnerActive(db: PrincipalDb, ownerId: string): Promise<boolean> {
  return (await botPrincipal(db, ownerId))?.canOwn === true;
}

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export function newBotDMToken() {
  const token = "ibdm_" + randomBytes(32).toString("base64url");
  return {
    token,
    data: {
      tokenId: randomUUID(),
      tokenHash: digest(token),
      tokenExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000),
    },
  };
}

// A DM credential never maps to an auth session or an owner's post scopes.
// The caller must enforce the same tokenId inside any write transaction.
export async function authenticateBotDM(
  db: PrincipalDb & Pick<Database, "botAccount">,
  authorization: string | undefined,
) {
  const token = /^Bearer (ibdm_[a-z\d_-]{43})$/i.exec(authorization ?? "")?.[1];
  if (!token) return null;
  const row = await db.botAccount.findUnique({
    where: { tokenHash: digest(token) },
    select: { id: true, ownerId: true, tokenId: true, tokenExpiresAt: true, enabled: true },
  });
  if (!row?.enabled || !row.tokenId || !row.tokenExpiresAt || row.tokenExpiresAt <= new Date()) return null;
  if (!await isBotOwnerActive(db, row.ownerId)) return null;
  return { id: row.id, ownerId: row.ownerId, tokenId: row.tokenId };
}
