import { createAuth, deliverAuthMail, type AuthConfig } from "@blabber/auth";
import { deviceKey, isNewDevice } from "@blabber/api/lib/account";
import {
  checkInvite,
  isBetaInviteOnly,
  normalizeEmail,
  normalizeInviteCode,
  redeemInvite,
  type InviteState,
} from "@blabber/api/lib/beta";
import { createPrismaClient } from "@blabber/db";

import { ENV } from "./env.server";

export const db = createPrismaClient(ENV);

/**
 * Optional Etap 5 env (OAuth providers, SMTP) is read straight from
 * process.env — same pattern as S3/TURN — so a missing or malformed
 * optional value can never block boot. Names are documented in
 * apps/server/.env.schema, .env.example and docs/account.md.
 */
const OPTIONAL_AUTH_ENV = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "APPLE_CLIENT_ID",
  "APPLE_CLIENT_SECRET",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASS",
  "SMTP_FROM",
  "SMTP_SECURE",
  "PASSKEY_RP_ID",
  "PASSKEY_RP_NAME",
] as const;

const authConfig: AuthConfig = {
  BETTER_AUTH_URL: ENV.BETTER_AUTH_URL,
  BETTER_AUTH_SECRET: ENV.BETTER_AUTH_SECRET,
  CORS_ORIGIN: ENV.CORS_ORIGIN,
};
for (const key of OPTIONAL_AUTH_ENV) {
  const value = process.env[key]?.trim();
  if (value) authConfig[key] = value;
}

/**
 * Login bookkeeping (Etap 5): record a LoginEvent, flag unseen devices,
 * reactivate a temporarily deactivated account, and email the user about
 * a new-device login when SMTP is configured. Everything is best-effort:
 * before migration 20261215060000_account the tables do not exist and
 * login must still work, so failures are swallowed by createAuth's hook
 * wrapper (and the per-step catches below keep later steps running).
 */
async function onSessionCreated(session: {
  userId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  const anyDb = db as any;
  // Signing back in reactivates a deactivated account.
  await anyDb.accountState
    ?.updateMany({
      where: { userId: session.userId, deactivatedAt: { not: null } },
      data: { deactivatedAt: null },
    })
    .catch(() => undefined);

  if (!anyDb.loginEvent) return;
  const previous = await anyDb.loginEvent
    .findMany({
      where: { userId: session.userId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { ipAddress: true, userAgent: true },
    })
    .catch(() => null);
  if (!previous) return; // table not migrated yet
  const newDevice = isNewDevice(previous.map((row: any) => deviceKey(row)), session);
  await anyDb.loginEvent.create({
    data: {
      userId: session.userId,
      ipAddress: session.ipAddress ?? null,
      userAgent: session.userAgent ?? null,
      isNewDevice: newDevice,
    },
  });
  if (!newDevice) return;
  const user = await anyDb.user
    .findUnique({ where: { id: session.userId }, select: { email: true, name: true } })
    .catch(() => null);
  if (!user?.email) return;
  // In-app notice = unseen LoginEvent in account settings; this email is
  // the second channel and only goes out with real SMTP configured.
  await deliverAuthMail(authConfig as unknown as Record<string, string | undefined>, {
    to: user.email,
    subject: "New sign-in to your incommon account",
    text: `Hi ${user.name},\n\nYour incommon account was just signed in from a device we have not seen before.\nDevice: ${session.userAgent ?? "unknown"}\nIP: ${session.ipAddress ?? "unknown"}\n\nIf this was not you, change your password and revoke other sessions in Settings.`,
  }).catch((error) => console.error("[auth] new-device mail failed", error));
}

/**
 * Closed beta gate (Etap Beta 7, docs/beta-readiness.md).
 *
 * With BETA_INVITE_ONLY=true, registration requires a valid invite code:
 * the auth route (apps/server/src/index.ts) calls prepareBetaSignup()
 * before delegating an email sign-up, which validates the code and parks a
 * short-lived approval keyed by email. The Better Auth user-create hook
 * then only lets approved emails through — which also blocks first-time
 * OAuth sign-ups (no approval can exist for them), while existing accounts
 * sign in normally. After creation the code is redeemed (use claimed,
 * Beta Tester badge awarded, waitlist entry marked joined).
 * With the flag off, a supplied code is still redeemed for the badge.
 * Approvals are in-memory per instance; sign-up is a single request, so
 * this never spans instances in practice.
 */
const pendingBetaSignups = new Map<string, { code: string; expiresAt: number }>();
const BETA_APPROVAL_TTL_MS = 10 * 60_000;

export async function prepareBetaSignup(
  email: string,
  code: string | null | undefined,
): Promise<{ ok: boolean; state: InviteState | "not_required" }> {
  const normalizedEmail = normalizeEmail(email);
  const normalizedCode = normalizeInviteCode(code);
  if (!normalizedCode) {
    return isBetaInviteOnly()
      ? { ok: false, state: "not_found" }
      : { ok: true, state: "not_required" };
  }
  const { state, valid } = await checkInvite(db as never, normalizedCode).catch(() => ({
    state: "not_found" as InviteState,
    valid: false,
  }));
  if (!valid) {
    // In open mode a bad code must not block registration; it just earns
    // no badge. In invite-only mode it blocks.
    return isBetaInviteOnly() ? { ok: false, state } : { ok: true, state };
  }
  pendingBetaSignups.set(normalizedEmail, {
    code: normalizedCode,
    expiresAt: Date.now() + BETA_APPROVAL_TTL_MS,
  });
  return { ok: true, state };
}

function consumeBetaApproval(email: string): string | null {
  const key = normalizeEmail(email);
  const pending = pendingBetaSignups.get(key);
  if (!pending) return null;
  pendingBetaSignups.delete(key);
  return pending.expiresAt > Date.now() ? pending.code : null;
}

async function onUserCreateBefore(user: { email: string }): Promise<void> {
  if (!isBetaInviteOnly()) return;
  const pending = pendingBetaSignups.get(normalizeEmail(user.email));
  if (pending && pending.expiresAt > Date.now()) return;
  throw new Error("BETA_INVITE_REQUIRED");
}

async function onUserCreated(user: { id: string; email: string }): Promise<void> {
  const code = consumeBetaApproval(user.email);
  if (!code) return;
  const result = await redeemInvite(db as never, {
    code,
    userId: user.id,
    email: user.email,
  }).catch((error) => {
    console.error("[beta] invite redemption after signup failed", error);
    return null;
  });
  if (result && !result.ok) {
    // Lost a race for the last use between validation and creation: the
    // account exists but earns no badge. Logged for the operator; see
    // docs/beta-readiness.md limitations.
    console.error("[beta] invite no longer redeemable after signup", result.state);
  }
}

export const auth = createAuth(authConfig, db, [], {
  onSessionCreated,
  onUserCreateBefore,
  onUserCreated,
});
