import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";

export const notificationRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const items = await ctx.db.notification.findMany({
        where: { recipientId: ctx.session.user.id },
        include: {
          actor: { select: { id: true, name: true, username: true, image: true } },
          post: { select: { id: true, content: true, parentId: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });
      const hasMore = items.length > input.limit;
      const page = hasMore ? items.slice(0, input.limit) : items;
      return {
        items: page.map((item: (typeof page)[number]) => ({
          id: item.id,
          type: item.type,
          actor: item.actor,
          post: item.post,
          readAt: item.readAt?.toISOString() ?? null,
          createdAt: item.createdAt.toISOString(),
        })),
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
