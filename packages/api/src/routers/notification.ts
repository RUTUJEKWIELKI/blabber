import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import type { Context } from "../context";
import { allowedNotifications, notificationPreviews, type NotificationKind } from "../lib/notifications";

const targetSelect = { id: true, actorId: true, type: true, postId: true } as const;

async function unread(db: Context["db"], viewerId: string, mark = false) {
  let total = 0;
  let after: string | undefined;
  const readAt = new Date();
  for (;;) {
    const rows = await db.notification.findMany({
      where: { recipientId: viewerId, readAt: null, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: "asc" }, select: targetSelect, take: 250,
    });
    const allowed = await allowedNotifications(db, viewerId, rows);
    if (mark && allowed.length) {
      const result = await db.notification.updateMany({
        where: { recipientId: viewerId, readAt: null, id: { in: allowed.map(row => row.id) } },
        data: { readAt },
      });
      total += result.count;
    } else {
      total += allowed.length;
    }
    if (rows.length < 250) return total;
    after = rows.at(-1)!.id;
  }
}

async function inboxPage(
  db: Context["db"], viewerId: string,
  input: { limit: number; type?: NotificationKind; unreadOnly?: boolean; cursor?: string | null },
) {
  const items = [];
  let cursor = input.cursor;
  const where = { recipientId: viewerId, ...(input.type ? { type: input.type } : {}) };
  let bound = cursor
    ? await db.notification.findFirst({ where: { ...where, id: cursor }, select: { id: true, createdAt: true } })
    : null;
  if (cursor && !bound) return [];
  // Fill sparse pages after filtering. Never expose a hidden row's ID as
  // a continuation token, or count its actor in a group.
  const take = Math.max(input.limit + 1, 50);
  while (items.length <= input.limit) {
    const rows = await db.notification.findMany({
      where: input.unreadOnly ? {
        ...where,
        readAt: null,
        // A notification can become read between pages. Keep its original
        // sort position without requiring it to still match the filter.
        ...(bound ? { OR: [
          { createdAt: { lt: bound.createdAt } },
          { createdAt: bound.createdAt, id: { lt: bound.id } },
        ] } : {}),
      } : where,
      include: { actor: { select: { id: true, name: true, username: true, image: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take, ...(cursor && !input.unreadOnly ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    items.push(...await notificationPreviews(db, viewerId, rows));
    if (rows.length < take) break;
    bound = rows.at(-1)!;
    cursor = bound.id;
  }
  return items;
}

export const notificationRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().nullish(),
        unreadOnly: z.boolean().optional(),
        type: z.enum(["LIKE","REPLY","FOLLOW","MENTION","QUOTE","REPOST","FOLLOW_REQUEST","FOLLOW_ACCEPTED","HELPFUL"]).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const items = await inboxPage(ctx.db, ctx.session.user.id, input);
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
            post: item.post,
            readAt: item.readAt?.toISOString() ?? null,
            createdAt: item.createdAt.toISOString(),
          };
        }),
        nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
      };
    }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    return { count: await unread(ctx.db, ctx.session.user.id) };
  }),

  markRead: protectedProcedure
    .input(z.object({
      id: z.string().min(1),
      alsoLikeIds: z.array(z.string().min(1)).max(49).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const recipientId = ctx.session.user.id;
      // Only acknowledge the exact rows represented by the clicked item.
      // A newer like (or one not loaded yet) must stay unread.
      const rows = await ctx.db.notification.findMany({
        where: { recipientId, id: { in: [input.id, ...(input.alsoLikeIds ?? [])] } },
        select: targetSelect,
      });
      const allowed = await allowedNotifications(ctx.db, recipientId, rows);
      const primary = allowed.find(row => row.id === input.id);
      if (!primary) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That notification does not exist" });
      }
      const ids = allowed.filter(row => row.id === primary.id ||
        (primary.type === "LIKE" && row.type === "LIKE" && row.postId === primary.postId));
      await ctx.db.notification.updateMany({
        where: { recipientId, readAt: null, id: { in: ids.map(row => row.id) } },
        data: { readAt: new Date() },
      });
      return { id: input.id };
    }),

  markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
    return { updated: await unread(ctx.db, ctx.session.user.id, true) };
  }),
});
