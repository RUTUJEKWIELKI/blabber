import { externalGameDestination, hasGameListingCredential } from "@blabber/auth/external-game";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { createSharedRateLimiter } from "../lib/rate-limit";
import { activeAccount, findLaunchableCommunityGame, gameOrigins, requireReviewer } from "./community-games";

const PAGE = 24;
const gameId = z.string().min(1).max(64);
const reason = z.enum(["phishing", "unsafe_content", "spam", "broken_link", "other"]);
type Reason = z.infer<typeof reason>;
const attempts = createSharedRateLimiter({ name: "community-game-report", limit: 12, windowMs: 3_600_000 });

export const communityGameReportsRouter = router({
  submit: protectedProcedure
    .input(z.object({ id: gameId, reason }).strict())
    .mutation(async ({ ctx, input }) => {
      const reporterId = ctx.session.user.id;
      if (!await attempts.allow(reporterId)) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
      await activeAccount(ctx.db, reporterId);
      await ctx.db.$transaction(async tx => {
        // Keep removal/withdrawal from racing the eligibility check and the write.
        // Lock only the approved game row; this never reads or fetches a game URL by itself.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "community_game"
          WHERE "id" = ${input.id} AND "status" = 'approved'
          FOR SHARE
        `;
        if (!locked.length || !await findLaunchableCommunityGame(tx, reporterId, input.id)) {
          // Reporters cannot distinguish a hidden listing from a missing one.
          throw new TRPCError({ code: "NOT_FOUND" });
        }
        // The compound primary key also makes concurrent duplicate reports idempotent.
        await tx.communityGameReport.createMany({
          data: { gameId: input.id, reporterId, reason: input.reason },
          skipDuplicates: true,
        });
      });
      return { reported: true as const };
    }),
  queue: protectedProcedure
    .input(z.object({ cursor: gameId.optional() }).strict().optional())
    .query(async ({ ctx, input }) => {
      await requireReviewer(ctx.db, ctx.session.user.id);
      // Removed/withdrawn listings no longer require triage. Neither query
      // selects any reporter or creator identifiers, even for staff.
      const games = await ctx.db.communityGame.findMany({
        where: {
          status: "approved",
          reports: { some: {} },
          ...(input?.cursor ? { id: { gt: input.cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take: PAGE + 1,
        select: { id: true, title: true, description: true, url: true },
      });
      const page = games.slice(0, PAGE);
      const groups = page.length ? await ctx.db.communityGameReport.groupBy({
        by: ["gameId", "reason"],
        where: { gameId: { in: page.map(game => game.id) }, game: { status: "approved" } },
        _count: { _all: true },
        _max: { createdAt: true },
      }) : [];
      const totals = new Map<string, { reportCount: number; reasons: Partial<Record<Reason, number>>; lastReportedAt: string }>();
      for (const group of groups) {
        const lastReportedAt = group._max.createdAt?.toISOString();
        if (!lastReportedAt) continue;
        const summary = totals.get(group.gameId) ?? { reportCount: 0, reasons: {}, lastReportedAt };
        summary.reportCount += group._count._all;
        summary.reasons[group.reason] = group._count._all;
        if (lastReportedAt > summary.lastReportedAt) summary.lastReportedAt = lastReportedAt;
        totals.set(group.gameId, summary);
      }
      const origins = gameOrigins();
      const items = page.flatMap(({ id, title, description, url }) => {
        const summary = totals.get(id);
        const destination = externalGameDestination(url, origins);
        return summary ? [{
          id,
          title: hasGameListingCredential(title) ? "" : title,
          description: hasGameListingCredential(description) ? "" : description,
          host: destination?.host ?? "",
          ...summary,
        }] : [];
      });
      return { items, nextCursor: games.length > PAGE ? page.at(-1)!.id : null };
    }),
});
