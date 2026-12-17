import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Context } from "../context";
import { protectedProcedure, router } from "../index";
import { postInclude, serializePost } from "../routers/post";
import { matchesFeedLanguage, readFeedPreferences } from "./feed-preferences";
import { viewerExclusions } from "./features";
import { readForYouSeed } from "./for-you-postgres";
import { createSnapshotPager, invalidSnapshot, type SnapshotRow, type SnapshotStore } from "./for-you-snapshot";
import { visiblePostCards } from "./post-cards";
import { VISIBLE_POST_WHERE } from "./post-visibility";
import { filterPostsByVisibility } from "./social";

function assertLocalFixture() {
  const { CI, NODE_ENV, RUN_FOR_YOU_PG, DATABASE_URL } = process.env;
  const target = DATABASE_URL && URL.canParse(DATABASE_URL) ? new URL(DATABASE_URL) : null;
  if (CI !== "true" || NODE_ENV !== "test" || RUN_FOR_YOU_PG !== "1" ||
      !target || !["postgresql:", "postgres:"].includes(target.protocol) ||
      !["127.0.0.1", "localhost"].includes(target.hostname) || target.username !== "blabber" ||
      target.pathname !== "/blabber_test" || [...target.searchParams.keys()].some((key) => key !== "schema")) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
}

async function deliver(db: Context["db"], viewerId: string, window: readonly SnapshotRow[], revision: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL statement_timeout = '350ms'`;
    const [viewer, deactivated, deleting, preferences] = await Promise.all([
      tx.user.findUnique({ where: { id: viewerId }, select: { suspendedUntil: true } }),
      tx.accountState.findUnique({ where: { userId: viewerId }, select: { deactivatedAt: true } }),
      tx.accountDeletion.findFirst({
        where: { userId: viewerId, cancelledAt: null, completedAt: null }, select: { id: true },
      }),
      readFeedPreferences(tx, viewerId),
    ]);
    if (!viewer || deactivated?.deactivatedAt || deleting || (viewer.suspendedUntil && viewer.suspendedUntil > new Date())) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    if (preferences.revision !== revision) return invalidSnapshot();
    if (!window.length) return [];

    // Graph access and public discovery are independent. Being able to
    // read a friends-only post is not enough to recommend it to a stranger.
    const entries = new Map(window.map((entry) => [entry.id, entry]));
    const lifecycle = { ...VISIBLE_POST_WHERE, parentId: null, scheduledAt: null };
    const [exclusions, candidates] = await Promise.all([
      viewerExclusions(tx, viewerId),
      tx.post.findMany({
        where: { ...lifecycle, id: { in: [...entries.keys()] } },
        select: {
          id: true, authorId: true, deletedAt: true,
          moderation: { select: { postId: true } }, author: { select: { isPrivate: true } },
        },
      }),
    ]);
    const graph = new Set([viewerId, ...exclusions.followingIds]);
    const readable = await filterPostsByVisibility(tx, candidates, viewerId, { exclusions, includeLanguage: true });
    const allowed = readable.filter(({ id, authorId, author, _social: meta }) => {
      const row = entries.get(id);
      if (!row) return false;
      const direct = row.direct && row.sources.includes("graph") && graph.has(authorId);
      const publicRoot = row.discovery && !author.isPrivate && meta?.visibility === "public" &&
        !meta.spoiler && meta.contentWarning === null &&
        ((meta.threadId === null && meta.threadPosition === null) ||
          (meta.threadId === id && meta.threadPosition === 1));
      // Do not carry a public rank over to a newly restricted body,
      // even if the viewer could still read it in their Following feed.
      if (!publicRoot) return !row.discovery && direct;
      // Honor a newly edited declared language, even on a retry. Unknown
      // languages and private graph-only posts keep the same policy as rank.
      return matchesFeedLanguage(meta.language, preferences);
    });
    if (!allowed.length) return [];
    const hydrated = await tx.post.findMany({
      where: { ...lifecycle, id: { in: allowed.map(({ id }) => id) } },
      include: postInclude(viewerId),
    });
    // Reuse all card policies, including separately authorized quotes
    // and interaction counts. No body, quote or counter is ever cached.
    const cards = await visiblePostCards(tx, hydrated, viewerId, exclusions);
    return cards.map((card) => serializePost(card, viewerId));
  }, { isolationLevel: "RepeatableRead", maxWait: 500, timeout: 2_500 });
}

/**
 * Synthetic integration harness only. NOT registered in appRouter. No
 * request flag or environment setting can switch post.list to this path.
 * One surface, one 20-slot window: no legacy, search or Following cursors.
 */
export function createLocalForYouRouter(store: SnapshotStore, secret: Buffer) {
  assertLocalFixture();
  const page = createSnapshotPager(store, secret);
  return router({
    list: protectedProcedure
      .input(z.strictObject({ cursor: z.string().max(256).nullish() }))
      .query(({ ctx, input }) => {
        assertLocalFixture();
        const viewerId = ctx.session.user.id;
        return page(viewerId, input.cursor,
          () => readForYouSeed(ctx.db, viewerId, new Date(), true),
          (window, revision) => deliver(ctx.db, viewerId, window, revision));
      }),
  });
}
