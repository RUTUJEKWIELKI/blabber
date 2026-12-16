import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../index";
import { notify } from "../lib/notifications";
import { VISIBLE_POST_WHERE, isPostVisible } from "../lib/post-visibility";
import { isUniqueViolation } from "../lib/prisma-errors";
import { normalizeHashtag } from "../lib/text";

const personSelect = { id: true, name: true, username: true, image: true, bio: true, _count: { select: { followers: true, posts: { where: { parentId: null, ...VISIBLE_POST_WHERE } } } } } as const;
function person(user: any, viewerId: string, followingIds: ReadonlySet<string> = new Set()) {
  return { id: user.id, name: user.name, username: user.username, image: user.image, bio: user.bio, followerCount: user._count.followers, postCount: user._count.posts, isSelf: user.id === viewerId, isFollowing: followingIds.has(user.id) };
}
async function requireTarget(ctx: any, userId: string) {
  if (userId === ctx.session.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot do that to yourself" });
  const target = await ctx.db.user.findUnique({ where: { id: userId }, select: { id: true, isPrivate: true } });
  if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
  return target;
}

export const safetyRouter = router({
  state: protectedProcedure.query(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const [muted, blocked, words, requests, followedTags] = await Promise.all([
      ctx.db.mutedUser.findMany({ where: { muterId: me }, include: { muted: { select: personSelect } } }),
      ctx.db.blockedUser.findMany({ where: { blockerId: me }, include: { blocked: { select: personSelect } } }),
      ctx.db.user.findUnique({ where: { id: me }, select: { mutedWords: true, isPrivate: true } }),
      ctx.db.followRequest.findMany({ where: { targetId: me }, include: { requester: { select: personSelect } }, orderBy: { createdAt: "desc" } }),
      ctx.db.followedHashtag.findMany({ where: { userId: me }, orderBy: { createdAt: "desc" } }),
    ]);
    // Real follow state for the person rows (muting someone you follow
    // is allowed; isFollowing used to be hardcoded false).
    const listedIds = [
      ...muted.map((r: any) => r.muted.id),
      ...blocked.map((r: any) => r.blocked.id),
      ...requests.map((r: any) => r.requester.id),
    ];
    const mine = listedIds.length
      ? await ctx.db.follow.findMany({
          where: { followerId: me, followingId: { in: listedIds } },
          select: { followingId: true },
        })
      : [];
    const followingIds = new Set<string>(mine.map((f: any) => f.followingId));
    return {
      muted: muted.map((r: any) => person(r.muted, me, followingIds)),
      blocked: blocked.map((r: any) => person(r.blocked, me, followingIds)),
      mutedWords: words?.mutedWords ?? [],
      isPrivate: words?.isPrivate ?? false,
      followRequests: requests.map((r: any) => ({ ...person(r.requester, me, followingIds), requestedAt: r.createdAt.toISOString() })),
      followedHashtags: followedTags.map((r: any) => r.tag),
    };
  }),
  toggleMute: protectedProcedure.input(z.object({ userId: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await requireTarget(ctx, input.userId);
    const me = ctx.session.user.id;
    const existing = await ctx.db.mutedUser.findUnique({ where: { muterId_mutedId: { muterId: me, mutedId: input.userId } } });
    if (existing) {
      await ctx.db.mutedUser.deleteMany({ where: { muterId: me, mutedId: input.userId } });
      return { muted: false };
    }
    try {
      await ctx.db.mutedUser.create({ data: { muterId: me, mutedId: input.userId } });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    return { muted: true };
  }),
  toggleBlock: protectedProcedure.input(z.object({ userId: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await requireTarget(ctx, input.userId);
    const me = ctx.session.user.id;
    const existing = await ctx.db.blockedUser.findUnique({ where: { blockerId_blockedId: { blockerId: me, blockedId: input.userId } } });
    if (existing) {
      await ctx.db.blockedUser.deleteMany({ where: { blockerId: me, blockedId: input.userId } });
      return { blocked: false };
    }
    // Block + severing follows/requests land together: a crash between
    // them used to leave a blocked user still following (or followed).
    try {
      await ctx.db.$transaction([
        ctx.db.blockedUser.create({ data: { blockerId: me, blockedId: input.userId } }),
        // An unblock is not a new opt-in. Clear any outstanding reply
        // grant for bots owned by either account in the same transaction.
        ctx.db.botConversation.updateMany({
          where: {
            replyUntil: { not: null },
            OR: [
              { userId: me, bot: { ownerId: input.userId } },
              { userId: input.userId, bot: { ownerId: me } },
            ],
          },
          data: { replyUntil: null },
        }),
        ctx.db.follow.deleteMany({ where: { OR: [{ followerId: me, followingId: input.userId }, { followerId: input.userId, followingId: me }] } }),
        ctx.db.followRequest.deleteMany({ where: { OR: [{ requesterId: me, targetId: input.userId }, { requesterId: input.userId, targetId: me }] } }),
      ]);
    } catch (error) {
      // Concurrent identical block already applied the whole transition.
      if (!isUniqueViolation(error)) throw error;
    }
    return { blocked: true };
  }),
  setMutedWords: protectedProcedure.input(z.object({ words: z.array(z.string().trim().min(1).max(50)).max(100) })).mutation(async ({ ctx, input }) => {
    const words = [...new Set(input.words.map((w) => w.toLowerCase()))];
    await ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { mutedWords: words } });
    return { mutedWords: words };
  }),
  setPrivate: protectedProcedure.input(z.object({ isPrivate: z.boolean() })).mutation(async ({ ctx, input }) => {
    await ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { isPrivate: input.isPrivate } });
    return { isPrivate: input.isPrivate };
  }),
  respondFollowRequest: protectedProcedure.input(z.object({ userId: z.string().min(1), accept: z.boolean() })).mutation(async ({ ctx, input }) => {
    const me = ctx.session.user.id;
    // Claim + follow creation in one transaction: the request row is
    // the claim, so a concurrent second response finds nothing (404,
    // not a P2025 500), and a crash cannot eat the request without
    // creating the follow it was accepted into.
    const claimed = await ctx.db.$transaction(async (tx: any) => {
      const removed = await tx.followRequest.deleteMany({
        where: { requesterId: input.userId, targetId: me },
      });
      if (removed.count === 0) return false;
      if (input.accept) {
        await tx.follow.upsert({ where: { followerId_followingId: { followerId: input.userId, followingId: me } }, create: { followerId: input.userId, followingId: me }, update: {} });
      }
      return true;
    });
    if (!claimed) throw new TRPCError({ code: "NOT_FOUND", message: "That follow request does not exist" });
    if (input.accept) {
      await notify(ctx.db, { recipientIds: [input.userId], actorId: me, type: "FOLLOW_ACCEPTED" });
    }
    return { accepted: input.accept };
  }),
  toggleFollowHashtag: protectedProcedure.input(z.object({ tag: z.string().trim().min(1).max(60) })).mutation(async ({ ctx, input }) => {
    const tag = normalizeHashtag(input.tag);
    const me = ctx.session.user.id;
    const existing = await ctx.db.followedHashtag.findUnique({ where: { userId_tag: { userId: me, tag } } });
    if (existing) {
      await ctx.db.followedHashtag.deleteMany({ where: { userId: me, tag } });
      return { tag, following: false };
    }
    try {
      await ctx.db.followedHashtag.create({ data: { userId: me, tag } });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    return { tag, following: true };
  }),
  exportData: protectedProcedure.query(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const [profile, posts, bookmarks, following, followers, notifications, likes] = await Promise.all([
      ctx.db.user.findUnique({ where: { id: me }, select: { id: true, name: true, email: true, username: true, bio: true, website: true, city: true, country: true, createdAt: true, isPrivate: true, statusText: true, profileLinks: true } }),
      ctx.db.post.findMany({ where: { authorId: me }, orderBy: { createdAt: "desc" }, take: 1000, select: { id: true, content: true, parentId: true, quotedPostId: true, imageUrl: true, imageAlt: true, scheduledAt: true, viewCount: true, createdAt: true, editedAt: true, deletedAt: true } }),
      ctx.db.bookmark.findMany({ where: { userId: me }, include: { collection: { select: { name: true } } } }),
      ctx.db.follow.findMany({ where: { followerId: me }, select: { followingId: true, createdAt: true } }),
      ctx.db.follow.findMany({ where: { followingId: me }, select: { followerId: true, createdAt: true } }),
      ctx.db.notification.findMany({ where: { recipientId: me }, orderBy: { createdAt: "desc" }, take: 500, select: { id: true, type: true, actorId: true, postId: true, readAt: true, createdAt: true } }),
      ctx.db.like.findMany({ where: { userId: me }, select: { postId: true, createdAt: true } }),
    ]);
    return { exportedAt: new Date().toISOString(), profile, posts, bookmarks, following, followers, notifications, likes };
  }),
  collections: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.bookmarkCollection.findMany({ where: { userId: ctx.session.user.id }, include: { _count: { select: { bookmarks: true } } }, orderBy: { createdAt: "asc" } });
    return rows.map((r: any) => ({ id: r.id, name: r.name, count: r._count.bookmarks }));
  }),
  createCollection: protectedProcedure.input(z.object({ name: z.string().trim().min(1).max(50) })).mutation(async ({ ctx, input }) => {
    try {
      const row = await ctx.db.bookmarkCollection.create({ data: { userId: ctx.session.user.id, name: input.name } });
      return { id: row.id, name: row.name, count: 0 };
    } catch (error) {
      // Only a unique violation means "already exists"; masking every
      // DB failure as CONFLICT hid real outages behind a wrong message.
      if (isUniqueViolation(error)) throw new TRPCError({ code: "CONFLICT", message: "That collection already exists" });
      throw error;
    }
  }),
  deleteCollection: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await ctx.db.bookmarkCollection.deleteMany({ where: { id: input.id, userId: ctx.session.user.id } });
    return { deleted: true };
  }),
  setBookmarkMeta: protectedProcedure.input(z.object({ postId: z.string().min(1), collectionId: z.string().nullish(), note: z.string().trim().max(300).nullish() })).mutation(async ({ ctx, input }) => {
    const me = ctx.session.user.id;
    if (input.collectionId) {
      const collection = await ctx.db.bookmarkCollection.findFirst({ where: { id: input.collectionId, userId: me }, select: { id: true } });
      if (!collection) throw new TRPCError({ code: "NOT_FOUND", message: "That collection does not exist" });
    }
    const targetPost = await (ctx.db as any).post.findUnique({ where: { id: input.postId }, select: { id: true, deletedAt: true, moderation: { select: { postId: true } } } });
    if (!targetPost || !isPostVisible(targetPost)) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
    await ctx.db.bookmark.upsert({
      where: { userId_postId: { userId: me, postId: input.postId } },
      create: { userId: me, postId: input.postId, collectionId: input.collectionId ?? null, note: input.note ?? null },
      update: { collectionId: input.collectionId ?? null, note: input.note ?? null },
    });
    return { saved: true };
  }),
  authorStats: protectedProcedure.query(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const days: Array<{ date: string; posts: number; likes: number; followers: number }> = [];
    // UTC day buckets end to end: the old code took local server
    // midnight but keyed rows by their UTC date, so near midnight (and
    // on any non-UTC host) counts landed on the wrong/duplicated day.
    const now = new Date();
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 13));
    const [posts, likes, followers] = await Promise.all([
      ctx.db.post.findMany({ where: { authorId: me, createdAt: { gte: since }, ...VISIBLE_POST_WHERE }, select: { createdAt: true } }),
      ctx.db.like.findMany({ where: { post: { authorId: me, ...VISIBLE_POST_WHERE }, createdAt: { gte: since } }, select: { createdAt: true } }),
      ctx.db.follow.findMany({ where: { followingId: me, createdAt: { gte: since } }, select: { createdAt: true } }),
    ]);
    for (let i = 0; i < 14; i++) {
      const day = new Date(since.getTime() + i * 24 * 60 * 60 * 1000);
      const key = day.toISOString().slice(0, 10);
      const count = (rows: any[]) => rows.filter((r) => r.createdAt.toISOString().slice(0,10) === key).length;
      days.push({ date: key, posts: count(posts), likes: count(likes), followers: count(followers) });
    }
    return days;
  }),
});
