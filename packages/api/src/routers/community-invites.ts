import { createHash, randomBytes } from "node:crypto";
import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, publicProcedure, router } from "../index";
import { isBetaInviteOnly } from "../lib/beta";
import { createSharedRateLimiter } from "../lib/rate-limit";

const DAY = 86_400_000;
const LIMIT = 5;
const TTL = 7 * DAY;
const JOIN_WINDOW = 15 * 60_000;
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");
const actor = z.string().min(1).max(255);
const attempts = createSharedRateLimiter({ name: "community-write", limit: 30, windowMs: 60_000 });
const previews = createSharedRateLimiter({ name: "community-preview", limit: 60, windowMs: 60_000 });
type Store = Pick<Database, "user" | "accountState" | "accountDeletion" | "communityInvite" | "$queryRaw">;

export function rewardThreshold(raw = process.env.INVITE_REWARD_POINTS) {
  return raw && /^[1-9]\d{0,2}$/.test(raw) && Number(raw) <= 365 ? Number(raw) : 3;
}

// Derived, never incremented. Each distinct text counts only on its first
// eligible UTC day, and there is no credit for referrals, clicks or likes.
// Prisma stores createdAt as a UTC timestamp without time zone.
export async function rewardProgress(db: Pick<Store, "$queryRaw">, ownerId: string) {
  const [result] = await db.$queryRaw<{ points: number }[]>`
    SELECT COUNT(DISTINCT first_day)::int AS points
    FROM (
      SELECT MIN(p."createdAt"::date) AS first_day
      FROM "post" p
      WHERE p."authorId" = ${ownerId}
        AND p."parentId" IS NULL AND p."quotedPostId" IS NULL
        AND p."deletedAt" IS NULL AND p."scheduledAt" IS NULL
        AND p."createdAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM "post_moderation" h WHERE h."postId" = p.id)
        AND length(regexp_replace(p.content, '[[:space:]]+', '', 'g')) >= 20
      GROUP BY lower(regexp_replace(p.content, '[[:space:]]+', '', 'g'))
    ) eligible
  `;
  const points = result?.points ?? 0;
  const threshold = rewardThreshold();
  return { points, threshold, unlocked: points >= threshold };
}

async function currentAccount(db: Store, userId: string, now: Date) {
  const [user, state, pending] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { createdAt: true, suspendedUntil: true, emailVerified: true },
    }),
    db.accountState.findUnique({ where: { userId }, select: { deactivatedAt: true } }),
    db.accountDeletion.findFirst({
      where: { userId, cancelledAt: null, completedAt: null }, select: { id: true },
    }),
  ]);
  if (!user || state?.deactivatedAt || pending || (user.suspendedUntil && user.suspendedUntil > now)) return null;
  return user;
}

function checkActor(sessionId: string, expectedId: string) {
  // Avoid acting on an old tab's data after a session/account switch.
  if (expectedId !== sessionId) throw new TRPCError({ code: "FORBIDDEN" });
}

async function checkWrite(sessionId: string, expectedId: string) {
  checkActor(sessionId, expectedId);
  if (!await attempts.allow(sessionId)) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
}

const summary = { id: true, createdAt: true, expiresAt: true, aurora: true } as const;

async function getActiveLink(db: Store, hash: string, now: Date) {
  if (isBetaInviteOnly()) return null;
  const row = await db.communityInvite.findUnique({
    where: { tokenHash: hash },
    select: { ...summary, issuerId: true, acceptedAt: true, revokedAt: true },
  });
  if (!row?.issuerId || row.revokedAt || row.acceptedAt || row.expiresAt <= now) return null;
  const issuer = await currentAccount(db, row.issuerId, now);
  if (!issuer?.emailVerified) return null;
  return { ...row, issuerId: row.issuerId };
}

// Community cards never enter the beta admission, badge or authorization
// pipeline. They are intentionally unavailable during closed registration.
export const communityInvitesRouter = router({
  mine: protectedProcedure.input(z.strictObject({ ownerId: actor })).query(async ({ ctx, input }) => {
    const ownerId = ctx.session.user.id;
    checkActor(ownerId, input.ownerId);
    const now = new Date();
    const [user, progress, active, recent] = await Promise.all([
      currentAccount(ctx.db, ownerId, now),
      rewardProgress(ctx.db, ownerId),
      ctx.db.communityInvite.findMany({
        where: { issuerId: ownerId, revokedAt: null, acceptedAt: null, expiresAt: { gt: now } },
        select: summary, orderBy: { createdAt: "desc" }, take: 7 * LIMIT,
      }),
      ctx.db.communityInvite.count({
        where: { issuerId: ownerId, createdAt: { gt: new Date(now.getTime() - DAY) } },
      }),
    ]);
    if (!user) throw new TRPCError({ code: "FORBIDDEN" });
    return { ...progress, active, verifiedEmail: user.emailVerified, closed: isBetaInviteOnly(),
      remaining: Math.max(0, LIMIT - recent), limit: LIMIT };
  }),

  issue: protectedProcedure
    .input(z.strictObject({ ownerId: actor, aurora: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const issuerId = ctx.session.user.id;
      await checkWrite(issuerId, input.ownerId);
      if (isBetaInviteOnly()) throw new TRPCError({ code: "FORBIDDEN" });
      return ctx.db.$transaction(async (tx) => {
        // Serialize the rolling quota per owner even without Redis. Revocation
        // does not replenish the budget and concurrent issuances cannot race.
        await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${issuerId} FOR UPDATE`;
        const now = new Date();
        if (!(await currentAccount(tx, issuerId, now))?.emailVerified) {
          throw new TRPCError({ code: "FORBIDDEN" });
        }
        const count = await tx.communityInvite.count({
          where: { issuerId, createdAt: { gt: new Date(now.getTime() - DAY) } },
        });
        if (count >= LIMIT) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
        if (input.aurora && !(await rewardProgress(tx, issuerId)).unlocked) {
          throw new TRPCError({ code: "PRECONDITION_FAILED" });
        }
        const secret = randomBytes(32).toString("base64url");
        const invite = await tx.communityInvite.create({
          data: { issuerId, tokenHash: tokenHash(secret), aurora: input.aurora,
            createdAt: now, expiresAt: new Date(now.getTime() + TTL) },
          select: summary,
        });
        return { ...invite, token: secret };
      });
    }),

  revoke: protectedProcedure
    .input(z.strictObject({ ownerId: actor, id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const issuerId = ctx.session.user.id;
      await checkWrite(issuerId, input.ownerId);
      const now = new Date();
      await ctx.db.communityInvite.updateMany({
        where: { issuerId, id: input.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      return { ok: true }; // idempotent and no cross-owner existence oracle
    }),

  // POST only: never put a bearer link in a query URL or public response.
  preview: publicProcedure.input(z.strictObject({ token })).mutation(async ({ ctx, input }) => {
    const hash = tokenHash(input.token);
    // Fixed-size hash buckets, not an unbounded in-memory key per random token.
    if (!await previews.allow(hash.slice(0, 2))) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
    const row = await getActiveLink(ctx.db, hash, new Date());
    return row ? { aurora: row.aurora, expiresAt: row.expiresAt } : null;
  }),

  accept: protectedProcedure
    .input(z.strictObject({ token, accountId: actor }))
    .mutation(async ({ ctx, input }) => {
      const recipientId = ctx.session.user.id;
      await checkWrite(recipientId, input.accountId);
      const now = new Date();
      const invite = await getActiveLink(ctx.db, tokenHash(input.token), now);
      if (!invite || invite.issuerId === recipientId) return { accepted: false };
      const user = await currentAccount(ctx.db, recipientId, now);
      if (!user || user.createdAt < invite.createdAt || user.createdAt > now ||
          now.getTime() - user.createdAt.getTime() > JOIN_WINDOW) return { accepted: false };
      const blocked = await ctx.db.blockedUser.findFirst({
        where: { OR: [
          { blockerId: recipientId, blockedId: invite.issuerId },
          { blockerId: invite.issuerId, blockedId: recipientId },
        ] }, select: { blockerId: true },
      });
      if (blocked) return { accepted: false };
      try {
        const acceptedAt = new Date();
        // Conditional transition + unique recipient: only one winner even
        // across links. A deleted recipient never makes a used link valid.
        const { count } = await ctx.db.communityInvite.updateMany({
          where: { id: invite.id, issuerId: invite.issuerId, acceptedAt: null, revokedAt: null,
            recipientId: null, expiresAt: { gt: acceptedAt } },
          data: { recipientId, acceptedAt },
        });
        return { accepted: count === 1 };
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
          return { accepted: false };
        }
        throw error;
      }
    }),
});
