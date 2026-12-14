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
};

export function inviteState(invite: InviteRow | null | undefined, now: Date = new Date()): InviteState {
  if (!invite) return "not_found";
  if (invite.revokedAt) return "revoked";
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

/**
 * Redeem an invite for an account: claim one use atomically
 * (conditional updateMany on usedCount < maxUses), record the redemption
 * (unique per user), award the Beta Tester badge and mark a matching
 * waitlist entry joined. Idempotent for a user who already redeemed.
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

  // Atomic claim: only succeeds while a use remains and not revoked/expired
  // at write time (the state check above is the friendly error path).
  const claimed = await db.betaInvite.updateMany({
    where: {
      id: invite.id,
      usedCount: { lt: invite.maxUses },
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    data: { usedCount: { increment: 1 } },
  });
  if (!claimed || claimed.count !== 1) {
    const fresh = await findInvite(db, input.code).catch(() => null);
    return { ok: false, state: inviteState(fresh, now) === "active" ? "exhausted" : inviteState(fresh, now) };
  }
  try {
    await db.betaInviteRedemption.create({
      data: { inviteId: invite.id, userId: input.userId, email: input.email ?? null },
    });
  } catch {
    // Unique userId raced us: the other redemption stands; give the use back.
    await db.betaInvite
      .update({ where: { id: invite.id }, data: { usedCount: { decrement: 1 } } })
      .catch(() => undefined);
    return { ok: true, alreadyRedeemed: true };
  }
  await awardBetaTesterBadge(db, input.userId).catch(() => undefined);
  if (input.email) {
    await db.betaWaitlist
      .updateMany({
        where: { email: normalizeEmail(input.email) },
        data: { status: "joined" },
      })
      .catch(() => undefined);
  }
  return { ok: true, alreadyRedeemed: false };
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
