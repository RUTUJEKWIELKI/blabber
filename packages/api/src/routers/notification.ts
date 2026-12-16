import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { containsMutedWord, viewerExclusions } from "../lib/features";
import { isPostVisible } from "../lib/post-visibility";
import { canViewPost, loadPostMetaMap, loadViewerSocialSets } from "../lib/social";

const previewSelect = {
  id: true, authorId: true, content: true, parentId: true, scheduledAt: true, deletedAt: true,
  moderation: { select: { postId: true } },
  author: { select: { isPrivate: true, suspendedUntil: true } },
} as const;

export const notificationRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().nullish(),
        type: z.enum(["LIKE","REPLY","FOLLOW","MENTION","QUOTE","REPOST","FOLLOW_REQUEST","FOLLOW_ACCEPTED"]).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const items = await ctx.db.notification.findMany({
        where: { recipientId: ctx.session.user.id, ...(input.type ? { type: input.type } : {}) },
        include: {
          actor: { select: { id: true, name: true, username: true, image: true } },
          post: { select: { ...previewSelect, parent: { select: previewSelect } } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });
      const hasMore = items.length > input.limit;
      const page = hasMore ? items.slice(0, input.limit) : items;
      const viewerId = ctx.session.user.id;
      const now = new Date();
      const published = page.flatMap(({ post }) =>
        post && isPostVisible(post) && (!post.scheduledAt || post.scheduledAt <= now) ? [post] : []);
      const visiblePreviews = new Set<string>();
      if (published.length) {
        try {
          const scopedIds = [...new Set(published.flatMap((post) => post.parentId ? [post.id, post.parentId] : [post.id]))];
          const [meta, relationships, exclusions] = await Promise.all([
            loadPostMetaMap(ctx.db, scopedIds),
            loadViewerSocialSets(ctx.db, viewerId),
            viewerExclusions(ctx.db, viewerId),
          ]);
          const allowed = (row: typeof published[number] | NonNullable<typeof published[number]["parent"]>) => {
            const audience = meta.get(row.id);
            return isPostVisible(row) && !!row.author && (!row.scheduledAt || row.scheduledAt <= now) &&
              (!row.author.suspendedUntil || row.author.suspendedUntil <= now) &&
              !exclusions.authorIds.includes(row.authorId) && !exclusions.hiddenPostIds.includes(row.id) &&
              (!row.author.isPrivate || row.authorId === viewerId || exclusions.followingIds.includes(row.authorId)) &&
              !containsMutedWord(row.content, exclusions.mutedWords) &&
              (!!audience || !!row.parentId || row.authorId === viewerId) &&
              !audience?.spoiler && !audience?.contentWarning &&
              canViewPost({ ...relationships, viewerId, authorId: row.authorId,
                visibility: audience?.visibility, friendsListId: audience?.friendsListId });
          };
          for (const post of published) {
            if (allowed(post) && (!post.parentId || (post.parent && allowed(post.parent)))) visiblePreviews.add(post.id);
          }
        } catch {
          // A notification can remain in the inbox, but a failed audience
          // lookup must not disclose post content or an internal link.
        }
      }
      return {
        items: page.map((item) => {
          const postId = item.post?.id;
          const likes = item.type === "LIKE" && postId
            ? page.filter((other) => other.type === "LIKE" && other.post?.id === postId)
            : null;
          return {
            groupCount: likes?.length ?? 1,
            groupActorNames: likes?.map((other) => other.actor.name) ?? [item.actor.name],
            id: item.id,
            type: item.type,
            actor: item.actor,
            post: item.post && visiblePreviews.has(item.post.id)
              ? { id: item.post.id, content: item.post.content, parentId: item.post.parentId }
              : null,
            readAt: item.readAt?.toISOString() ?? null,
            createdAt: item.createdAt.toISOString(),
          };
        }),
        nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
      };
    }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    const count = await ctx.db.notification.count({
      where: { recipientId: ctx.session.user.id, readAt: null },
    });
    return { count };
  }),

  markRead: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.notification.findUnique({
        where: { id: input.id },
        select: { id: true, recipientId: true },
      });
      if (!existing || existing.recipientId !== ctx.session.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That notification does not exist" });
      }
      await ctx.db.notification.update({ where: { id: input.id }, data: { readAt: new Date() } });
      return { id: input.id };
    }),

  markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
    const result = await ctx.db.notification.updateMany({
      where: { recipientId: ctx.session.user.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }),
});
