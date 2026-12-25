import { randomBytes } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { isModeratorRole } from "../lib/chat";
import { effectivePlaintextClosed } from "../lib/native-private-chat";
import { searchGifs } from "../lib/gif";
import { enqueueJob } from "../lib/jobs";
import { isUniqueViolation } from "../lib/prisma-errors";
import { isAllowedPushEndpoint, readVapidConfig } from "../lib/push";
import { createSharedRateLimiter } from "../lib/rate-limit";
import { publish } from "../lib/realtime";
import { isSafeUploadKey } from "../lib/s3";

// Etap 1 additions that do not belong in chat.ts: GIF proxy, custom sticker
// packs, channel comments, Web Push subscriptions, delivery sync.
// Error messages are a contract with the web UI (i18n mapping), same
// convention as chat.ts/upload.ts.

type Ctx = { db: any; session: { user: { id: string } } };

/** Test notifications are a manual smoke check, not a broadcast channel. */
const pushTestLimiter = createSharedRateLimiter({
  name: "push-test",
  limit: 5,
  windowMs: 10 * 60_000,
});
const me = (ctx: Ctx) => ctx.session.user.id;
const notFound = (what: string) =>
  new TRPCError({ code: "NOT_FOUND", message: `That ${what} does not exist` });
const forbidden = (message: string) => new TRPCError({ code: "FORBIDDEN", message });

async function getParticipant(ctx: Ctx, conversationId: string, userId: string) {
  return ctx.db.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
}

async function activeParticipantIds(ctx: Ctx, conversationId: string): Promise<string[]> {
  const rows = await ctx.db.conversationParticipant.findMany({
    where: { conversationId, status: "active", conversation: { plaintextWritesClosed: false } },
    select: { userId: true },
  });
  return rows.map((row: any) => row.userId);
}

function serializePack(pack: any, viewerId: string) {
  return {
    id: pack.id,
    ownerId: pack.ownerId,
    mine: pack.ownerId === viewerId,
    name: pack.name,
    description: pack.description ?? null,
    isPublic: pack.isPublic,
    shareToken: pack.ownerId === viewerId ? (pack.shareToken ?? null) : null,
    stickers: (pack.stickers ?? []).map((sticker: any) => ({
      id: sticker.id,
      imageUrl: sticker.imageUrl,
      imageKey: sticker.imageKey ?? null,
      emoji: sticker.emoji ?? null,
      position: sticker.position,
    })),
    createdAt: pack.createdAt.toISOString(),
  };
}

const packInclude = { stickers: { orderBy: { position: "asc" } } } as const;

async function requireOwnPack(ctx: Ctx, packId: string) {
  const pack = await ctx.db.stickerPack.findUnique({ where: { id: packId }, include: packInclude });
  if (!pack) throw notFound("sticker pack");
  if (pack.ownerId !== me(ctx)) throw forbidden("Only the pack owner can change it");
  return pack;
}

async function requireChannelMessage(ctx: Ctx, messageId: string) {
  const message = await ctx.db.message.findUnique({
    where: { id: messageId },
    include: { conversation: true },
  });
  if (!message || message.conversation.type !== "channel" || message.conversation.plaintextWritesClosed) throw notFound("channel post");
  const participant = await getParticipant(ctx, message.conversationId, me(ctx));
  const readable =
    participant?.status === "active" || message.conversation.isPublic;
  if (!readable) throw forbidden("You are not a member of this conversation");
  return { message, participant };
}

function serializeComment(comment: any, viewerId: string) {
  return {
    id: comment.id,
    messageId: comment.messageId,
    author: comment.author ?? { id: comment.authorId, name: "", username: null, image: null },
    content: comment.deletedAt ? null : comment.content,
    deleted: Boolean(comment.deletedAt),
    mine: comment.authorId === viewerId,
    createdAt: comment.createdAt.toISOString(),
  };
}

async function commentsWithAuthors(ctx: Ctx, messageId: string) {
  const rows = await ctx.db.channelComment.findMany({
    where: { messageId },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  const authorIds = [...new Set(rows.map((row: any) => row.authorId))];
  const authors = authorIds.length
    ? await ctx.db.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, name: true, username: true, image: true },
      })
    : [];
  const byId = new Map<string, any>(authors.map((author: any) => [author.id, author]));
  return rows.map((row: any) => serializeComment({ ...row, author: byId.get(row.authorId) }, me(ctx)));
}

export const etap1Router = router({
  /* ---------------- GIF ---------------- */
  gifSearch: protectedProcedure
    .input(z.object({ query: z.string().trim().min(1).max(100) }))
    .query(async ({ input }) => {
      // searchGifs degrades to an empty result on provider failure.
      return searchGifs(input.query);
    }),

  /* ---------------- Sticker packs ---------------- */
  stickerPacks: protectedProcedure.query(async ({ ctx }) => {
    const installs = await ctx.db.stickerPackInstall.findMany({
      where: { userId: me(ctx) },
      select: { packId: true },
    });
    const packs = await ctx.db.stickerPack.findMany({
      where: {
        OR: [{ ownerId: me(ctx) }, { id: { in: installs.map((row: any) => row.packId) } }],
      },
      include: packInclude,
      orderBy: { createdAt: "asc" },
    });
    return { items: packs.map((pack: any) => serializePack(pack, me(ctx))) };
  }),

  createStickerPack: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(60),
        description: z.string().trim().max(300).nullish(),
        isPublic: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const pack = await ctx.db.stickerPack.create({
        data: {
          ownerId: me(ctx),
          name: input.name,
          description: input.description ?? null,
          isPublic: input.isPublic,
          shareToken: randomBytes(18).toString("hex"),
        },
        include: packInclude,
      });
      return serializePack(pack, me(ctx));
    }),

  updateStickerPack: protectedProcedure
    .input(
      z.object({
        packId: z.string().min(1),
        name: z.string().trim().min(1).max(60).optional(),
        description: z.string().trim().max(300).nullish(),
        isPublic: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOwnPack(ctx, input.packId);
      const { packId, ...data } = input;
      const pack = await ctx.db.stickerPack.update({
        where: { id: packId },
        data,
        include: packInclude,
      });
      return serializePack(pack, me(ctx));
    }),

  deleteStickerPack: protectedProcedure
    .input(z.object({ packId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const pack = await requireOwnPack(ctx, input.packId);
      await ctx.db.stickerPackInstall.deleteMany({ where: { packId: input.packId } });
      await ctx.db.stickerPack.delete({ where: { id: input.packId } });
      for (const sticker of pack.stickers ?? []) {
        if (isSafeUploadKey(sticker.imageKey)) {
          await enqueueJob(ctx.db, {
            type: "s3-delete",
            payload: { key: sticker.imageKey },
            dedupeKey: `s3-delete:${sticker.imageKey}`,
          }).catch(() => undefined);
        }
      }
      return { deleted: true };
    }),

  addSticker: protectedProcedure
    .input(
      z.object({
        packId: z.string().min(1),
        imageUrl: z.string().trim().url().max(1000),
        imageKey: z.string().trim().max(500).nullish(),
        emoji: z.string().trim().max(16).nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const pack = await requireOwnPack(ctx, input.packId);
      if ((pack.stickers?.length ?? 0) >= 100) {
        throw forbidden("This sticker pack is full");
      }
      const sticker = await ctx.db.sticker.create({
        data: {
          packId: input.packId,
          imageUrl: input.imageUrl,
          imageKey: isSafeUploadKey(input.imageKey) ? input.imageKey : null,
          emoji: input.emoji ?? null,
          position: pack.stickers?.length ?? 0,
        },
      });
      return { id: sticker.id, imageUrl: sticker.imageUrl, emoji: sticker.emoji };
    }),

  removeSticker: protectedProcedure
    .input(z.object({ stickerId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const sticker = await ctx.db.sticker.findUnique({
        where: { id: input.stickerId },
        include: { pack: { select: { ownerId: true } } },
      });
      if (!sticker) throw notFound("sticker");
      if (sticker.pack.ownerId !== me(ctx)) {
        throw forbidden("Only the pack owner can change it");
      }
      await ctx.db.sticker.delete({ where: { id: input.stickerId } });
      if (isSafeUploadKey(sticker.imageKey)) {
        await enqueueJob(ctx.db, {
          type: "s3-delete",
          payload: { key: sticker.imageKey },
          dedupeKey: `s3-delete:${sticker.imageKey}`,
        }).catch(() => undefined);
      }
      return { deleted: true };
    }),

  /** Rotate/ensure the share token and return it (owner only). */
  shareStickerPack: protectedProcedure
    .input(z.object({ packId: z.string().min(1), rotate: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const pack = await requireOwnPack(ctx, input.packId);
      if (pack.shareToken && !input.rotate) return { token: pack.shareToken };
      const token = randomBytes(18).toString("hex");
      await ctx.db.stickerPack.update({ where: { id: input.packId }, data: { shareToken: token } });
      return { token };
    }),

  sharedStickerPack: protectedProcedure
    .input(z.object({ token: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const pack = await ctx.db.stickerPack.findUnique({
        where: { shareToken: input.token },
        include: packInclude,
      });
      if (!pack) throw notFound("sticker pack");
      return serializePack(pack, me(ctx));
    }),

  installStickerPack: protectedProcedure
    .input(z.object({ token: z.string().min(1).nullish(), packId: z.string().min(1).nullish() }))
    .mutation(async ({ ctx, input }) => {
      const pack = input.token
        ? await ctx.db.stickerPack.findUnique({ where: { shareToken: input.token } })
        : input.packId
          ? await ctx.db.stickerPack.findUnique({ where: { id: input.packId } })
          : null;
      if (!pack) throw notFound("sticker pack");
      if (!input.token && !pack.isPublic && pack.ownerId !== me(ctx)) {
        throw forbidden("This sticker pack is private");
      }
      await ctx.db.stickerPackInstall.upsert({
        where: { userId_packId: { userId: me(ctx), packId: pack.id } },
        create: { userId: me(ctx), packId: pack.id },
        update: {},
      });
      return { packId: pack.id };
    }),

  uninstallStickerPack: protectedProcedure
    .input(z.object({ packId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.stickerPackInstall.deleteMany({
        where: { userId: me(ctx), packId: input.packId },
      });
      return { removed: true };
    }),

  /* ---------------- Channel comments ---------------- */
  channelComments: protectedProcedure
    .input(z.object({ messageId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      await requireChannelMessage(ctx, input.messageId);
      return { items: await commentsWithAuthors(ctx, input.messageId) };
    }),

  addChannelComment: protectedProcedure
    .input(
      z.object({
        messageId: z.string().min(1),
        content: z.string().trim().min(1).max(2000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { message, participant } = await requireChannelMessage(ctx, input.messageId);
      // Subscribers comment; non-subscribers of a public channel must
      // subscribe first (same gate as reading as a member).
      if (participant?.status !== "active") {
        throw forbidden("Subscribe to this channel to comment");
      }
      if (message.deletedAt) throw forbidden("That message was deleted");
      const comment = await ctx.db.channelComment.create({
        data: {
          messageId: input.messageId,
          conversationId: message.conversationId,
          authorId: me(ctx),
          content: input.content,
        },
      });
      const author = await ctx.db.user.findUnique({
        where: { id: me(ctx) },
        select: { id: true, name: true, username: true, image: true },
      });
      const dto = serializeComment({ ...comment, author }, me(ctx));
      const recipients = (await activeParticipantIds(ctx, message.conversationId)).filter(
        (id) => id !== me(ctx),
      );
      publish(recipients, {
        type: "channel-comment",
        conversationId: message.conversationId,
        userId: me(ctx),
        payload: { messageId: input.messageId, comment: dto },
      });
      return dto;
    }),

  deleteChannelComment: protectedProcedure
    .input(z.object({ commentId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const comment = await ctx.db.channelComment.findUnique({ where: { id: input.commentId } });
      if (!comment) throw notFound("comment");
      const participant = await getParticipant(ctx, comment.conversationId, me(ctx));
      if (comment.authorId !== me(ctx) && !isModeratorRole(participant?.role)) {
        throw forbidden("You can only delete your own comments");
      }
      await ctx.db.channelComment.update({
        where: { id: input.commentId },
        data: { deletedAt: new Date(), content: "" },
      });
      const recipients = (await activeParticipantIds(ctx, comment.conversationId)).filter(
        (id) => id !== me(ctx),
      );
      publish(recipients, {
        type: "channel-comment",
        conversationId: comment.conversationId,
        userId: me(ctx),
        payload: { messageId: comment.messageId, deletedCommentId: input.commentId },
      });
      return { deleted: true };
    }),

  /* ---------------- Web Push ---------------- */
  pushPublicKey: protectedProcedure.query(async () => {
    const config = readVapidConfig();
    return { configured: Boolean(config), publicKey: config?.publicKey ?? null };
  }),

  pushSubscribe: protectedProcedure
    .input(
      z.object({
        endpoint: z.string().trim().url().max(2000),
        keys: z.object({
          p256dh: z.string().trim().min(1).max(500),
          auth: z.string().trim().min(1).max(500),
        }),
        userAgent: z.string().trim().max(500).nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!readVapidConfig()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Push notifications are not configured",
        });
      }
      if (!isAllowedPushEndpoint(input.endpoint)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid push endpoint" });
      }
      const data = {
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: input.userAgent ?? null,
      };
      // An endpoint belongs to whoever registered it first: refreshing
      // my own subscription updates it, but claiming someone else's
      // endpoint must not reassign their notifications to me.
      const updated = await ctx.db.pushSubscription.updateMany({
        where: { endpoint: input.endpoint, userId: me(ctx) },
        data,
      });
      if (!updated.count) {
        try {
          await ctx.db.pushSubscription.create({
            data: { userId: me(ctx), endpoint: input.endpoint, ...data },
          });
        } catch (error) {
          // Lost a create race, or the endpoint is another user's:
          // either way it is not mine to claim.
          if (!isUniqueViolation(error)) throw error;
          throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid push endpoint" });
        }
      }
      return { subscribed: true };
    }),

  pushUnsubscribe: protectedProcedure
    .input(z.object({ endpoint: z.string().trim().min(1).max(2000) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.pushSubscription.deleteMany({
        where: { endpoint: input.endpoint, userId: me(ctx) },
      });
      return { unsubscribed: true };
    }),

  pushTest: protectedProcedure.mutation(async ({ ctx }) => {
    if (!readVapidConfig()) return { configured: false, queued: false };
    if (!(await pushTestLimiter.allow(me(ctx)))) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many requests" });
    }
    await enqueueJob(ctx.db, {
      type: "push-send",
      payload: { userIds: [me(ctx)], title: "incommon", body: "…", url: "/messages", tag: "test" },
    });
    return { configured: true, queued: true };
  }),

  /* ---------------- Device sync ---------------- */
  markDelivered: protectedProcedure
    .input(z.object({ conversationId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const participant = await getParticipant(ctx, input.conversationId, me(ctx));
      if (!participant || (participant.status !== "active" && participant.status !== "request")) {
        throw forbidden("You are not a member of this conversation");
      }
      const deliveredAt = new Date();
      const conversation = await ctx.db.conversation.findUnique({ where: { id: input.conversationId }, select: { plaintextWritesClosed: true } });
      if (!conversation || await effectivePlaintextClosed(ctx.db, input.conversationId, conversation.plaintextWritesClosed)) return { deliveredAt: deliveredAt.toISOString() };
      await ctx.db.participantSync.upsert({
        where: {
          conversationId_userId: { conversationId: input.conversationId, userId: me(ctx) },
        },
        create: {
          conversationId: input.conversationId,
          userId: me(ctx),
          lastDeliveredAt: deliveredAt,
          lastReadAt: participant.lastReadAt ?? null,
        },
        update: { lastDeliveredAt: deliveredAt },
      });
      const user = await ctx.db.user.findUnique({
        where: { id: me(ctx) },
        select: { chatReadReceipts: true },
      });
      if (participant.status === "active" && user?.chatReadReceipts === true && !(await effectivePlaintextClosed(ctx.db, input.conversationId))) {
        const recipients = (await activeParticipantIds(ctx, input.conversationId)).filter(
          (id) => id !== me(ctx),
        );
        publish(recipients, {
          type: "delivered",
          conversationId: input.conversationId,
          userId: me(ctx),
          payload: { deliveredAt: deliveredAt.toISOString() },
        });
      }
      return { deliveredAt: deliveredAt.toISOString() };
    }),

  syncState: protectedProcedure
    .input(z.object({ conversationId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const participant = await getParticipant(ctx, input.conversationId, me(ctx));
      if (!participant || participant.status !== "active") {
        throw forbidden("You are not a member of this conversation");
      }
      const conversation = await ctx.db.conversation.findUnique({ where: { id: input.conversationId }, select: { plaintextWritesClosed: true } });
      if (!conversation || await effectivePlaintextClosed(ctx.db, input.conversationId, conversation.plaintextWritesClosed)) return { items: [] };
      const [syncRows, participants] = await Promise.all([
        ctx.db.participantSync.findMany({ where: { conversationId: input.conversationId } }),
        ctx.db.conversationParticipant.findMany({
          where: { conversationId: input.conversationId, status: "active" },
          select: { userId: true, lastReadAt: true, user: { select: { chatReadReceipts: true } } },
        }),
      ]);
      const current = await ctx.db.conversation.findUnique({ where: { id: input.conversationId }, select: { plaintextWritesClosed: true } });
      if (!current || await effectivePlaintextClosed(ctx.db, input.conversationId, current.plaintextWritesClosed)) return { items: [] };
      const syncByUser = new Map<string, any>(syncRows.map((row: any) => [row.userId, row]));
      return {
        items: participants.map((row: any) => {
          const canSeeReceipt = row.userId === me(ctx) || row.user?.chatReadReceipts === true;
          const sync = syncByUser.get(row.userId);
          const lastReadAt = row.lastReadAt ?? sync?.lastReadAt ?? null;
          return {
            userId: row.userId,
            lastDeliveredAt: canSeeReceipt ? sync?.lastDeliveredAt?.toISOString() ?? null : null,
            lastReadAt: canSeeReceipt ? lastReadAt?.toISOString() ?? null : null,
          };
        }),
      };
    }),
});
