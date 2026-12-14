/**
 * Closed-beta core logic (Etap Beta 7, docs/beta-readiness.md).
 *
 * Pure helpers first (invite codes, invite state, feedback validation,
 * client-error sanitizing, a tiny in-memory rate limiter), then thin DB
 * helpers typed against structural interfaces — the generated Prisma client
 * does not know the beta models until db:generate runs after this stage, so
 * callers pass `ctx.db as any` style casts, same as lib/admin.ts.
 */

import { randomBytes } from "node:crypto";

export const BETA_TESTER_BADGE_SLUG = "beta-tester";

/** Invite-only mode is opt-in via env; anything but an explicit true is off. */
export function isBetaInviteOnly(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.BETA_INVITE_ONLY?.trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes";
}

/* ------------------------------------------------------------------ */
/* Invite codes                                                        */
/* ------------------------------------------------------------------ */

// Unambiguous alphabet (no 0/O, 1/I/L) so codes survive being read aloud.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Canonical form: uppercase, whitespace trimmed. Dashes are kept. */
export function normalizeInviteCode(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

export function isInviteCodeShape(raw: string | null | undefined): boolean {
  return /^BETA-[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(normalizeInviteCode(raw));
}

/**
 * Mint a code like BETA-7K2QX-9M4PD. `random` is injectable for tests and
 * must return values in [0, 1); production uses crypto bytes.
 */
export function generateInviteCode(random: () => number = cryptoRandom): string {
  const group = () =>
    Array.from({ length: 5 }, () => CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)]).join("");
  return `BETA-${group()}-${group()}`;
}

function cryptoRandom(): number {
  return randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
}

export type InviteState = "active" | "expired" | "revoked" | "exhausted" | "not_found";

export type InviteRow = {
  id: string;
  code: string;
  maxUses: number;
  usedCount: number;
  expiresAt?: Date | string | null;
  revokedAt?: Date | string | null;
  /** Stamped by the scheduler sweep once expiresAt passes (RC1). */
  expiredAt?: Date | string | null;
};

export function inviteState(invite: InviteRow | null | undefined, now: Date = new Date()): InviteState {
  if (!invite) return "not_found";
  if (invite.revokedAt) return "revoked";
  if (invite.expiredAt) return "expired";
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() <= now.getTime()) return "expired";
  if (invite.usedCount >= invite.maxUses) return "exhausted";
  return "active";
}

export function remainingUses(invite: Pick<InviteRow, "maxUses" | "usedCount">): number {
  return Math.max(0, invite.maxUses - invite.usedCount);
}

/* ------------------------------------------------------------------ */
/* Waitlist / feedback validation                                      */
/* ------------------------------------------------------------------ */

export const WAITLIST_STATUSES = ["waiting", "invited", "joined", "rejected"] as const;
export type WaitlistStatus = (typeof WAITLIST_STATUSES)[number];

export const FEEDBACK_CATEGORIES = ["bug", "idea", "question", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_STATUSES = ["open", "reviewed", "closed"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export function normalizeEmail(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}

export function isEmailShape(raw: string | null | undefined): boolean {
  const email = normalizeEmail(raw);
  return email.length >= 3 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Feedback message bounds shared by the router schema and the web form. */
export const FEEDBACK_MIN_LENGTH = 3;
export const FEEDBACK_MAX_LENGTH = 4000;

export function cleanFeedbackMessage(raw: string): string {
  return raw.trim().replace(/\n{4,}/g, "\n\n\n").slice(0, FEEDBACK_MAX_LENGTH);
}

/**
 * Keep only the pathname of a client-reported page (drop query/hash so
 * tokens or search terms in the URL never land in the DB / ErrorLog).
 */
export function cleanPagePath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const path = raw.trim().split(/[?#]/)[0] ?? "";
  if (!path.startsWith("/") || path.length > 300) return null;
  return path;
}

/* ------------------------------------------------------------------ */
/* Client error reports                                                */
/* ------------------------------------------------------------------ */

export type ClientErrorReport = {
  message: string;
  stack?: string | null;
  path?: string | null;
};

/** Truncate + strip anything that looks like a credential from a report. */
export function sanitizeClientError(report: ClientErrorReport): {
  message: string;
  stack: string | null;
  path: string | null;
} {
  const scrub = (value: string) =>
    value
      .replace(/([?&](?:token|code|key|secret|password)=)[^&\s]+/gi, "$1[redacted]")
      .replace(/\bBearer\s+[A-Za-z0-9._-]+/g, "Bearer [redacted]");
  return {
    message: scrub(report.message.trim()).slice(0, 1000) || "client error",
    stack: report.stack ? scrub(report.stack).slice(0, 8000) : null,
    path: cleanPagePath(report.path),
  };
}

/** Stable dedupe key for identical client errors (message + path). */
export function clientErrorKey(report: ClientErrorReport): string {
  return `${cleanPagePath(report.path) ?? ""}::${report.message.trim().slice(0, 200)}`;
}

/* ------------------------------------------------------------------ */
/* Rate limiting (per instance, best effort)                           */
/* ------------------------------------------------------------------ */

/**
 * Fixed-window limiter for beta endpoints (waitlist, feedback, client
 * errors). In-memory per instance — a abuse brake, not a security boundary;
 * documented as such in docs/beta-readiness.md.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private limit: number,
    private windowMs: number,
  ) {}

  /** True when the hit is allowed (and recorded). */
  allow(key: string, now: number = Date.now()): boolean {
    const entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      this.hits.set(key, { count: 1, windowStart: now });
      if (this.hits.size > 10_000) this.prune(now);
      return true;
    }
    if (entry.count >= this.limit) return false;
    entry.count += 1;
    return true;
  }

  private prune(now: number) {
    for (const [key, entry] of this.hits) {
      if (now - entry.windowStart >= this.windowMs) this.hits.delete(key);
    }
  }
}

/* ------------------------------------------------------------------ */
/* DB helpers (structural, pre-generate safe)                          */
/* ------------------------------------------------------------------ */

type BetaDb = any;

export async function findInvite(db: BetaDb, code: string): Promise<InviteRow | null> {
  if (!isInviteCodeShape(code)) return null;
  return db.betaInvite.findUnique({ where: { code: normalizeInviteCode(code) } });
}

export async function checkInvite(
  db: BetaDb,
  code: string,
  now: Date = new Date(),
): Promise<{ state: InviteState; valid: boolean }> {
  const invite = await findInvite(db, code).catch(() => null);
  const state = inviteState(invite, now);
  return { state, valid: state === "active" };
}

/** Create the Beta Tester badge on first use; returns its id. */
export async function ensureBetaTesterBadge(db: BetaDb): Promise<string> {
  const badge = await db.badge.upsert({
    where: { slug: BETA_TESTER_BADGE_SLUG },
    create: {
      slug: BETA_TESTER_BADGE_SLUG,
      name: "Beta Tester",
      description: "Joined incommon during the closed beta.",
      icon: "β",
    },
    update: {},
  });
  return badge.id as string;
}

export async function awardBetaTesterBadge(db: BetaDb, userId: string): Promise<void> {
  const badgeId = await ensureBetaTesterBadge(db);
  await db.userBadge.upsert({
    where: { userId_badgeId: { userId, badgeId } },
    create: { userId, badgeId, note: "beta invite" },
    update: {},
  });
}

export type RedeemResult =
  | { ok: true; alreadyRedeemed: boolean }
  | { ok: false; state: InviteState };

/** Run inside a DB transaction when the client offers one (fakes may not). */
async function withTransaction<T>(db: BetaDb, work: (tx: BetaDb) => Promise<T>): Promise<T> {
  if (typeof db.$transaction === "function") return db.$transaction(work);
  return work(db);
}

/**
 * The one atomic claim every path shares: a conditional updateMany that
 * only succeeds while a use remains and the invite is neither revoked
 * nor expired at write time. Two racers for the last use serialize on
 * the row lock; exactly one sees count 1. (Prisma cannot compare two
 * columns, so maxUses is bound from the row just read — if an admin
 * lowers maxUses mid-race the bound is the value at read time.)
 */
async function claimOneUse(db: BetaDb, invite: InviteRow, now: Date): Promise<boolean> {
  const claimed = await db.betaInvite.updateMany({
    where: {
      id: invite.id,
      usedCount: { lt: invite.maxUses },
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    data: { usedCount: { increment: 1 } },
  });
  return claimed?.count === 1;
}

async function releaseOneUse(db: BetaDb, inviteId: string): Promise<void> {
  // Guarded decrement: never drive usedCount below zero.
  await db.betaInvite
    .updateMany({
      where: { id: inviteId, usedCount: { gt: 0 } },
      data: { usedCount: { decrement: 1 } },
    })
    .catch(() => undefined);
}

async function recordRedemption(
  db: BetaDb,
  input: { inviteId: string; userId: string; email?: string | null },
): Promise<void> {
  await db.betaInviteRedemption.create({
    data: { inviteId: input.inviteId, userId: input.userId, email: input.email ?? null },
  });
  await awardBetaTesterBadge(db, input.userId).catch(() => undefined);
  if (input.email) {
    await db.betaWaitlist
      .updateMany({ where: { email: normalizeEmail(input.email) }, data: { status: "joined" } })
      .catch(() => undefined);
  }
}

/**
 * Redeem an invite for an existing account. Claim + redemption row run
 * in one transaction when the client supports it, so a crash between
 * them cannot burn a use without a redemption (or vice versa).
 * Idempotent for a user who already redeemed.
 */
export async function redeemInvite(
  db: BetaDb,
  input: { code: string; userId: string; email?: string | null },
  now: Date = new Date(),
): Promise<RedeemResult> {
  const existing = await db.betaInviteRedemption.findUnique({ where: { userId: input.userId } });
  if (existing) {
    await awardBetaTesterBadge(db, input.userId).catch(() => undefined);
    return { ok: true, alreadyRedeemed: true };
  }
  const invite = await findInvite(db, input.code);
  const state = inviteState(invite, now);
  if (!invite || state !== "active") return { ok: false, state };

  try {
    return await withTransaction(db, async (tx) => {
      if (!(await claimOneUse(tx, invite, now))) {
        const fresh = await findInvite(tx, input.code).catch(() => null);
        const freshState = inviteState(fresh, now);
        return { ok: false, state: freshState === "active" ? "exhausted" : freshState } as RedeemResult;
      }
      await recordRedemption(tx, { inviteId: invite.id, userId: input.userId, email: input.email });
      return { ok: true, alreadyRedeemed: false } as RedeemResult;
    });
  } catch (error) {
    // Unique userId raced us (or the tx rolled back): if the other
    // redemption stands this is an idempotent success. Without a real
    // transaction the claim may have landed first — give the use back.
    const raced = await db.betaInviteRedemption
      .findUnique({ where: { userId: input.userId } })
      .catch(() => null);
    if (raced) return { ok: true, alreadyRedeemed: true };
    if (typeof db.$transaction !== "function") await releaseOneUse(db, invite.id);
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Signup reservations (RC1): claim BEFORE the account exists          */
/* ------------------------------------------------------------------ */

/**
 * Better Auth creates the user row inside its own flow, so claim and
 * account creation cannot share one transaction. Instead the signup
 * route claims a use up front and parks it in a durable reservation
 * (beta_invite_reservation, one active row per email); the user-create
 * hook only admits emails holding a live reservation, and the
 * after-create hook finalizes it into a redemption without claiming a
 * second use. A failed signup releases the reservation; an abandoned
 * one is expired (and its use returned) by the scheduler sweep. This
 * closes the pre-RC1 race where two signups validated against the last
 * use and one account was created without a redemption.
 */
export const INVITE_RESERVATION_TTL_MS = 15 * 60_000;

export type InviteReservationRow = {
  id: string;
  inviteId: string;
  email: string;
  status: string; // claimed | redeemed | released | expired
  userId?: string | null;
  expiresAt: Date | string;
};

export type ClaimResult =
  | { ok: true; reservationId: string; inviteId: string; reused: boolean }
  | { ok: false; state: InviteState };

export async function findActiveReservation(
  db: BetaDb,
  email: string,
  now: Date = new Date(),
): Promise<InviteReservationRow | null> {
  const row = await db.betaInviteReservation.findFirst({
    where: { email: normalizeEmail(email), status: "claimed", expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
  });
  return row ?? null;
}

export async function claimInviteForSignup(
  db: BetaDb,
  input: { code: string; email: string },
  now: Date = new Date(),
  ttlMs: number = INVITE_RESERVATION_TTL_MS,
): Promise<ClaimResult> {
  const email = normalizeEmail(input.email);
  const invite = await findInvite(db, input.code);
  // Same email re-submitting the form reuses its live claim instead of
  // burning a second use — checked BEFORE the invite state, because
  // the claim itself may have exhausted the invite (last use).
  const existing = invite
    ? await findActiveReservation(db, email, now).catch(() => null)
    : null;
  if (invite && existing && existing.inviteId === invite.id) {
    return { ok: true, reservationId: existing.id, inviteId: invite.id, reused: true };
  }
  const state = inviteState(invite, now);
  if (!invite || state !== "active") return { ok: false, state };
  if (existing) await releaseInviteReservation(db, existing.id, now).catch(() => undefined);

  return withTransaction(db, async (tx) => {
    if (!(await claimOneUse(tx, invite, now))) {
      const fresh = await findInvite(tx, input.code).catch(() => null);
      const freshState = inviteState(fresh, now);
      return { ok: false, state: freshState === "active" ? "exhausted" : freshState } as ClaimResult;
    }
    try {
      const reservation = await tx.betaInviteReservation.create({
        data: {
          inviteId: invite.id,
          email,
          status: "claimed",
          expiresAt: new Date(now.getTime() + ttlMs),
        },
      });
      return {
        ok: true,
        reservationId: reservation.id as string,
        inviteId: invite.id,
        reused: false,
      } as ClaimResult;
    } catch (error) {
      // Unique active-email index raced us: the winner's reservation is
      // the one that counts. Inside a real transaction the claim above
      // rolls back with this throw... except we swallow it, so return
      // the use explicitly when there is no transaction to roll back.
      const winner = await findActiveReservation(tx, email, now).catch(() => null);
      if (winner) {
        if (typeof db.$transaction !== "function") await releaseOneUse(tx, invite.id);
        else throw error; // roll the whole claim back, caller re-reads
        return {
          ok: true,
          reservationId: winner.id,
          inviteId: winner.inviteId,
          reused: true,
        } as ClaimResult;
      }
      throw error;
    }
  }).catch(async (error) => {
    // Transaction rolled back after a lost reservation race: adopt the
    // winner's live reservation if there is one.
    const winner = await findActiveReservation(db, email, now).catch(() => null);
    if (winner) {
      return {
        ok: true,
        reservationId: winner.id,
        inviteId: winner.inviteId,
        reused: true,
      } as ClaimResult;
    }
    throw error;
  });
}

/** Give a claimed use back (signup failed / reservation abandoned). */
export async function releaseInviteReservation(
  db: BetaDb,
  reservationId: string,
  now: Date = new Date(),
  status: "released" | "expired" = "released",
): Promise<boolean> {
  return withTransaction(db, async (tx) => {
    // Conditional transition: only the caller that flips claimed ->
    // released/expired returns the use, so double-release is a no-op.
    const flipped = await tx.betaInviteReservation.updateMany({
      where: { id: reservationId, status: "claimed" },
      data: { status, resolvedAt: now },
    });
    if (flipped?.count !== 1) return false;
    const row = await tx.betaInviteReservation.findUnique({ where: { id: reservationId } });
    if (row?.inviteId) await releaseOneUse(tx, row.inviteId);
    return true;
  });
}

/**
 * Turn a live reservation into the account's redemption. No second
 * claim: the use was already counted at signup-prepare time.
 */
export async function finalizeInviteReservation(
  db: BetaDb,
  input: { email: string; userId: string },
  now: Date = new Date(),
): Promise<RedeemResult> {
  const existing = await db.betaInviteRedemption.findUnique({ where: { userId: input.userId } });
  if (existing) return { ok: true, alreadyRedeemed: true };
  const reservation = await findActiveReservation(db, input.email, now);
  if (!reservation) return { ok: false, state: "not_found" };
  return withTransaction(db, async (tx) => {
    const flipped = await tx.betaInviteReservation.updateMany({
      where: { id: reservation.id, status: "claimed", expiresAt: { gt: now } },
      data: { status: "redeemed", userId: input.userId, resolvedAt: now },
    });
    if (flipped?.count !== 1) return { ok: false, state: "exhausted" } as RedeemResult;
    await recordRedemption(tx, {
      inviteId: reservation.inviteId,
      userId: input.userId,
      email: input.email,
    });
    return { ok: true, alreadyRedeemed: false } as RedeemResult;
  });
}

/**
 * Scheduler sweep (RC1): expire abandoned reservations (returning their
 * uses) and stamp invites whose expiresAt passed. Waitlist entries
 * invited with a now-expired, never-used code go back to "waiting"
 * with the dead code cleared, so an admin can re-invite them.
 * Idempotent and safe from several instances: every transition is a
 * conditional updateMany.
 */
export async function expireBetaInvites(
  db: BetaDb,
  now: Date = new Date(),
): Promise<{ reservationsExpired: number; invitesExpired: number; waitlistReset: number }> {
  let reservationsExpired = 0;
  const stale = await db.betaInviteReservation
    .findMany({ where: { status: "claimed", expiresAt: { lte: now } }, take: 200 })
    .catch(() => []);
  for (const row of stale) {
    if (await releaseInviteReservation(db, row.id, now, "expired").catch(() => false)) {
      reservationsExpired += 1;
    }
  }

  const due = await db.betaInvite
    .findMany({
      where: { expiresAt: { lte: now }, expiredAt: null, revokedAt: null },
      take: 200,
    })
    .catch(() => []);
  let invitesExpired = 0;
  let waitlistReset = 0;
  for (const invite of due) {
    const stamped = await db.betaInvite
      .updateMany({
        where: { id: invite.id, expiredAt: null },
        data: { expiredAt: now },
      })
      .catch(() => ({ count: 0 }));
    if (stamped?.count !== 1) continue;
    invitesExpired += 1;
    if (invite.usedCount === 0) {
      const reset = await db.betaWaitlist
        .updateMany({
          where: { inviteCode: invite.code, status: "invited" },
          data: { status: "waiting", inviteCode: null },
        })
        .catch(() => ({ count: 0 }));
      waitlistReset += reset?.count ?? 0;
    }
  }
  return { reservationsExpired, invitesExpired, waitlistReset };
}

/** Mint an invite row, retrying on the (astronomically unlikely) collision. */
export async function createInvite(
  db: BetaDb,
  input: { label?: string | null; maxUses: number; expiresAt?: Date | null; createdById?: string | null },
  random: () => number = cryptoRandom,
): Promise<InviteRow & { label: string | null; createdAt: Date }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await db.betaInvite.create({
        data: {
          code: generateInviteCode(random),
          label: input.label ?? null,
          maxUses: input.maxUses,
          expiresAt: input.expiresAt ?? null,
          createdById: input.createdById ?? null,
        },
      });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
