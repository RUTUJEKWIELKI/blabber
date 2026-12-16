import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { isPostVisible } from "../lib/post-visibility";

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
          post: { select: { id: true, content: true, parentId: true, scheduledAt: true, deletedAt: true, moderation: { select: { postId: true } } } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });
      const hasMore = items.length > input.limit;
      const page = hasMore ? items.slice(0, input.limit) : items;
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
            // Beta 1: never leak content of a hidden/trashed post — nor of
            // a future-scheduled one (rows created before notifications
            // moved to publish time may still point at unpublished posts).
            post:
              item.post &&
              isPostVisible(item.post as never) &&
              !(item.post.scheduledAt && item.post.scheduledAt > new Date())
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
