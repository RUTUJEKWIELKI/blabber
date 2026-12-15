import { createAuth, deliverAuthMail, type AuthConfig } from "@blabber/auth";
import { deviceKey, isNewDevice } from "@blabber/api/lib/account";
import {
  claimInviteForSignup,
  findActiveReservation,
  finalizeInviteReservation,
  isBetaInviteOnly,
  normalizeEmail,
  normalizeInviteCode,
  releaseInviteReservation,
  type InviteState,
} from "@blabber/api/lib/beta";
import { enqueueEmail } from "@blabber/api/lib/email";
import { createPrismaClient } from "@blabber/db";

import { authOrigin, ENV, webOrigins } from "./env.server";
import { translateServer } from "./i18n";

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
  BETTER_AUTH_URL: authOrigin,
  BETTER_AUTH_SECRET: ENV.BETTER_AUTH_SECRET,
  CORS_ORIGIN: webOrigins,
};
for (const key of OPTIONAL_AUTH_ENV) {
  const value = process.env[key]?.trim();
  if (value) authConfig[key] = value;
}
if (authOrigin !== ENV.BETTER_AUTH_URL) {
  authConfig.PASSKEY_RP_ID ??= new URL(ENV.BETTER_AUTH_URL).hostname;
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
  // Copy lives in the server dictionary (newDevice* keys, all six
  // languages); there is no stored per-user language yet, so the mail
  // still goes out in English until one exists.
  const mail = {
    to: user.email as string,
    subject: translateServer("en", "newDeviceSubject"),
    kind: "new-device",
    text: translateServer("en", "newDeviceBody", {
      name: user.name as string,
      device: session.userAgent ?? translateServer("en", "newDeviceUnknown"),
      ip: session.ipAddress ?? translateServer("en", "newDeviceUnknown"),
    }),
  };
  // Queued with retry (RC1); direct send only if the queue write fails.
  await enqueueEmail(db as never, mail).catch(() =>
    deliverAuthMail(authConfig as unknown as Record<string, string | undefined>, mail).catch(
      (error) => console.error("[auth] new-device mail failed", error),
    ),
  );
}

/**
 * Closed beta gate (Etap Beta 7, RC1 claim-before-create).
 *
 * With BETA_INVITE_ONLY=true, registration requires a valid invite
 * code: the auth route (apps/server/src/index.ts) calls
 * prepareBetaSignup() before delegating an email sign-up, which
 * atomically CLAIMS one use and parks it in a durable reservation
 * (beta_invite_reservation, 15-minute TTL). The Better Auth
 * user-create hook then only lets emails holding a live reservation
 * through — which also blocks first-time OAuth sign-ups (no reservation
 * can exist for them), while existing accounts sign in normally. After
 * creation the reservation is finalized into a redemption (no second
 * claim). If sign-up fails, the route releases the reservation; if it
 * is abandoned, the scheduler sweep expires it and returns the use.
 * Two signups racing for the last use: exactly one claim wins, the
 * other is refused BEFORE any account exists. With the flag off, a
 * supplied code is still claimed/finalized for the badge, but a bad or
 * exhausted code never blocks registration.
 */
export async function prepareBetaSignup(
  email: string,
  code: string | null | undefined,
): Promise<{ ok: boolean; state: InviteState | "not_required"; reservationId?: string }> {
  const normalizedEmail = normalizeEmail(email);
  const normalizedCode = normalizeInviteCode(code);
  if (!normalizedCode) {
    return isBetaInviteOnly()
      ? { ok: false, state: "not_found" }
      : { ok: true, state: "not_required" };
  }
  try {
    const claim = await claimInviteForSignup(db as never, {
      code: normalizedCode,
      email: normalizedEmail,
    });
    if (!claim.ok) {
      return isBetaInviteOnly() ? { ok: false, state: claim.state } : { ok: true, state: claim.state };
    }
    return { ok: true, state: "active", reservationId: claim.reservationId };
  } catch (error) {
    // Reservation table not migrated yet / DB error: invite-only fails
    // CLOSED (no uninvited accounts), open mode proceeds without badge.
    console.error("[beta] invite claim failed", error);
    return isBetaInviteOnly()
      ? { ok: false, state: "not_found" }
      : { ok: true, state: "not_found" };
  }
}

/** Release a claim whose sign-up did not create an account. */
export async function releaseBetaSignup(reservationId: string | undefined): Promise<void> {
  if (!reservationId) return;
  await releaseInviteReservation(db as never, reservationId).catch((error) =>
    console.error("[beta] invite reservation release failed", error),
  );
}

async function onUserCreateBefore(user: { email: string }): Promise<void> {
  if (!isBetaInviteOnly()) return;
  const reservation = await findActiveReservation(db as never, user.email).catch(() => null);
  if (reservation) return;
  throw new Error("BETA_INVITE_REQUIRED");
}

async function onUserCreated(user: { id: string; email: string }): Promise<void> {
  const result = await finalizeInviteReservation(db as never, {
    email: user.email,
    userId: user.id,
  }).catch((error) => {
    console.error("[beta] invite finalize after signup failed", error);
    return null;
  });
  if (result && !result.ok && isBetaInviteOnly()) {
    // Should be unreachable (the claim precedes creation); log loudly
    // for the operator if the reservation expired mid-signup.
    console.error("[beta] invite reservation not finalizable after signup", result.state);
  }
}

/** Queue auth mail for the worker; false => caller sends directly. */
async function enqueueAuthMail(mail: {
  to: string;
  subject: string;
  text: string;
  kind: "auth-verify" | "auth-reset";
}): Promise<boolean> {
  await enqueueEmail(db as never, mail);
  return true;
}

export const auth = createAuth(authConfig, db, [], {
  onSessionCreated,
  onUserCreateBefore,
  onUserCreated,
  enqueueMail: enqueueAuthMail,
});
