import { externalGameDestination, hasGameListingCredential } from "@blabber/auth/external-game";
import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { can, effectiveRole } from "../lib/admin";
import { assertAllowedContent } from "../lib/content-policy";
import { isUniqueViolation } from "../lib/prisma-errors";
import { createSharedRateLimiter } from "../lib/rate-limit";

const PAGE = 24;
const DAY = 86_400_000;
const LIMIT = 3;
const id = z.string().min(1).max(64);
const page = z.object({ cursor: id.optional() }).strict();
const cleanText = (min: number, max: number) => z.string().trim().min(min).max(max)
  .refine(text => !hasGameListingCredential(text) && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text));
const submission = z.object({ title: cleanText(2, 80), description: cleanText(5, 320), url: z.string().trim().max(512) }).strict();
const attempts = createSharedRateLimiter({ name: "community-game-write", limit: 30, windowMs: 60_000 });
const fields = { id: true, title: true, description: true, url: true } as const;
type Store = Pick<Database, "user" | "accountState" | "accountDeletion" | "$queryRaw">;
type Listing = { id: string; title: string; description: string; url: string };

export function gameOrigins(env: NodeJS.ProcessEnv = process.env) {
  return [
    env.BETTER_AUTH_URL, env.VITE_SERVER_URL, env.WEB_URL, env.SITE_URL, env.S3_PUBLIC_URL,
    ...(env.CORS_ORIGIN ?? "").split(","),
    ...[env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL, env.PASSKEY_RP_ID]
      .filter(Boolean).map(host => "https://" + host),
  ].filter((value): value is string => !!value?.trim()).map(value => value.trim());
}

async function allowWrite(actor: string) {
  if (!await attempts.allow(actor)) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
}

async function activeAccount(db: Store, userId: string) {
  const [user, state, deletion] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { role: true, email: true, emailVerified: true, suspendedUntil: true } }),
    db.accountState.findUnique({ where: { userId }, select: { deactivatedAt: true } }),
    db.accountDeletion.findFirst({ where: { userId, cancelledAt: null, completedAt: null }, select: { id: true } }),
  ]);
  if (!user || state?.deactivatedAt || deletion || (user.suspendedUntil && user.suspendedUntil > new Date())) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
  return user;
}

async function requireReviewer(db: Store, userId: string) {
  if (!can(effectiveRole(await activeAccount(db, userId)), "communities.moderate")) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
}

function slicePage<T extends { id: string }>(rows: T[]) {
  const items = rows.slice(0, PAGE);
  return { items, nextCursor: rows.length > PAGE ? items.at(-1)!.id : null };
}

function card(row: Listing, origins: string[]) {
  const dest = externalGameDestination(row.url, origins);
  return { id: row.id, title: row.title, description: row.description, url: dest?.url ?? "", host: dest?.host ?? "" };
}
const changed = (count: number) => { if (!count) throw new TRPCError({ code: "CONFLICT" }); };

export const communityGamesRouter = router({
  list: protectedProcedure.input(page.optional()).query(async ({ ctx, input }) => {
    // All visibility predicates run before pagination. Never include contact
    // info, submitter ID, review state, a launch token or data from the target.
    const rows = await ctx.db.$queryRaw<Listing[]>`
      SELECT g."id", g."title", g."description", g."url"
      FROM "community_game" g JOIN "user" u ON u."id" = g."ownerId"
      WHERE g."status" = 'approved'
        AND (${input?.cursor ?? null}::text IS NULL OR g."id" < ${input?.cursor ?? null}::text)
        AND (u."suspendedUntil" IS NULL OR u."suspendedUntil" <= CURRENT_TIMESTAMP)
        AND NOT EXISTS (SELECT 1 FROM "account_state" s WHERE s."userId" = u."id" AND s."deactivatedAt" IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId" = u."id" AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)
        AND NOT EXISTS (SELECT 1 FROM "blocked_user" b
          WHERE (b."blockerId" = ${ctx.session.user.id} AND b."blockedId" = u."id")
            OR (b."blockedId" = ${ctx.session.user.id} AND b."blockerId" = u."id"))
      ORDER BY g."id" DESC LIMIT ${PAGE + 1}
    `;
    const { items, nextCursor } = slicePage(rows);
    const origins = gameOrigins();
    return { items: items.map(row => card(row, origins)).filter(row => !!row.url), nextCursor };
  }),
  mine: protectedProcedure.input(page.optional()).query(async ({ ctx, input }) => {
    const { items, nextCursor } = slicePage(await ctx.db.communityGame.findMany({
      where: { ownerId: ctx.session.user.id, ...(input?.cursor ? { id: { lt: input.cursor } } : {}) },
      orderBy: { id: "desc" }, take: PAGE + 1, select: { ...fields, status: true, createdAt: true },
    }));
    const origins = gameOrigins();
    return { items: items.map(row => ({ ...card(row, origins), status: row.status, createdAt: row.createdAt.toISOString() })), nextCursor };
  }),
  submit: protectedProcedure.input(submission).mutation(async ({ ctx, input }) => {
    const ownerId = ctx.session.user.id;
    await allowWrite(ownerId);
    const dest = externalGameDestination(input.url, gameOrigins());
    if (!dest) throw new TRPCError({ code: "BAD_REQUEST" });
    assertAllowedContent({ ...input, url: dest.url });
    return ctx.db.$transaction(async tx => {
      // Serialize just this account's quota decisions, including across instances.
      await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${ownerId} FOR UPDATE`;
      await activeAccount(tx, ownerId);
      const [recent, pending, duplicate] = await Promise.all([
        tx.communityGame.count({ where: { ownerId, createdAt: { gte: new Date(Date.now() - DAY) } } }),
        tx.communityGame.count({ where: { ownerId, status: "pending" } }),
        tx.communityGame.findFirst({ where: { ownerId, url: dest.url, status: { in: ["pending", "approved"] } }, select: { id: true } }),
      ]);
      if (recent >= LIMIT || pending >= LIMIT) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
      if (duplicate) throw new TRPCError({ code: "CONFLICT" });
      const { id } = await tx.communityGame.create({
        data: { ownerId, title: input.title, description: input.description, url: dest.url }, select: { id: true },
      });
      return { id, status: "pending" as const };
    });
  }),
  withdraw: protectedProcedure.input(z.object({ id }).strict()).mutation(async ({ ctx, input }) => {
    const ownerId = ctx.session.user.id;
    await allowWrite(ownerId);
    const updated = await ctx.db.communityGame.updateMany({
      where: { id: input.id, ownerId, status: { in: ["pending", "approved"] } }, data: { status: "withdrawn", publishedUrl: null },
    });
    changed(updated.count);
    return { id: input.id, status: "withdrawn" as const };
  }),
  queue: protectedProcedure.input(page.extend({ status: z.enum(["pending", "approved"]) }).strict()).query(async ({ ctx, input }) => {
    await requireReviewer(ctx.db, ctx.session.user.id);
    const { items, nextCursor } = slicePage(await ctx.db.communityGame.findMany({
      where: { status: input.status, ...(input.cursor ? { id: { gt: input.cursor } } : {}) },
      orderBy: { id: "asc" }, take: PAGE + 1, select: { ...fields, ownerId: true, status: true, createdAt: true },
    }));
    const origins = gameOrigins();
    return { items: items.map(row => ({ ...card(row, origins), ownerId: row.ownerId, status: row.status, createdAt: row.createdAt.toISOString() })), nextCursor };
  }),
  review: protectedProcedure.input(z.object({ id, decision: z.enum(["approve", "reject", "remove"]) }).strict()).mutation(async ({ ctx, input }) => {
    const actorId = ctx.session.user.id;
    await allowWrite(actorId);
    return ctx.db.$transaction(async tx => {
      await requireReviewer(tx, actorId);
      const row = await tx.communityGame.findUnique({ where: { id: input.id }, select: { ...fields, ownerId: true } });
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      if (input.decision === "approve") {
        if (row.ownerId === actorId) throw new TRPCError({ code: "FORBIDDEN" });
        await activeAccount(tx, row.ownerId);
        if (!externalGameDestination(row.url, gameOrigins())) throw new TRPCError({ code: "BAD_REQUEST" });
        assertAllowedContent({ title: row.title, description: row.description, url: row.url });
      }
      const from = input.decision === "remove" ? "approved" : "pending";
      const to = ({ approve: "approved", reject: "rejected", remove: "removed" } as const)[input.decision];
      changed((await tx.communityGame.updateMany({ where: { id: row.id, status: from }, data: { status: to, publishedUrl: to === "approved" ? row.url : null } })).count);
      // A review is not committed if its audit record cannot be recorded.
      await tx.adminAuditLog.create({ data: {
        actorId, action: "communityGame." + input.decision, targetType: "communityGame", targetId: row.id,
        details: { from, to },
      } });
      return { id: row.id, status: to };
    }).catch(error => {
      if (isUniqueViolation(error)) throw new TRPCError({ code: "CONFLICT" });
      throw error;
    });
  }),
});
