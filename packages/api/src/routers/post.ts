import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { notify, notifyPostPublished } from "../lib/notifications";
import { isUniqueViolation } from "../lib/prisma-errors";
import { parseHashtags } from "../lib/text";
import { containsMutedWord, pollPercent, viewerExclusions } from "../lib/features";
import { foldSearchText, parseSearchQuery, personMatchesSearch, postMatchesSearch } from "../lib/search";
import { checkPostPolicy, filterPostsByVisibility } from "../lib/social";
import {
  VISIBLE_POST_WHERE,
  isPostVisible,
  nextFeedCursor,
  trashExpiresAt,
} from "../lib/post-visibility";

export const MAX_POST_LENGTH = 280;

const authorSelect = {
  id: true,
  name: true,
  username: true,
  image: true,
  isPrivate: true,
} as const;

type PostRecord = any;

function serializeQuoted(post: any) {
  // Beta 1: a quoted post that moderation hid or the author trashed
  // renders as no quote at all, never with its content.
  if (!post || !isPostVisible(post)) return null;
  return { id: post.id, content: post.content, createdAt: post.createdAt.toISOString(), author: post.author, imageUrl: post.imageUrl ?? null, imageAlt: post.imageAlt ?? null };
}
function serializePost(post: PostRecord, currentUserId: string) {
  const pollOptions = (post.pollOptions ?? []).map((option: any) => ({ id: option.id, label: option.label, votes: option._count?.votes ?? option.votes?.length ?? 0 }));
  const pollTotal = pollOptions.reduce((sum: number, o: any) => sum + o.votes, 0);
  return {
    id: post.id,
    content: post.content,
    parentId: post.parentId,
    createdAt: post.createdAt.toISOString(),
    editedAt: post.editedAt?.toISOString() ?? null,
    pinnedAt: post.pinnedAt?.toISOString() ?? null,
    scheduledAt: post.scheduledAt?.toISOString() ?? null,
    viewCount: post.viewCount ?? 0,
    imageUrl: post.imageUrl ?? null,
    imageAlt: post.imageAlt ?? null,
    linkUrl: post.linkUrl ?? null,
    linkTitle: post.linkTitle ?? null,
    linkDescription: post.linkDescription ?? null,
    linkImage: post.linkImage ?? null,
    quotedPost: serializeQuoted(post.quotedPost),
    poll: pollOptions.length ? { endsAt: post.pollEndsAt?.toISOString() ?? null, totalVotes: pollTotal, myOptionId: post.pollVotes?.[0]?.optionId ?? null, options: pollOptions.map((o: any) => ({ ...o, percent: pollPercent(o.votes, pollTotal) })) } : null,
    author: post.author,
    likeCount: post._count.likes,
    replyCount: post._count.replies,
    repostCount: post._count.reposts ?? 0,
    quoteCount: post._count.quotes ?? 0,
    likedByMe: post.likes.some((like: any) => like.userId === currentUserId),
    bookmarkedByMe: post.bookmarks.some((bookmark: any) => bookmark.userId === currentUserId),
    repostedByMe: (post.reposts ?? []).some((repost: any) => repost.userId === currentUserId),
    bookmarkNote: post.bookmarks.find((b: any) => b.userId === currentUserId)?.note ?? null,
    bookmarkCollectionId: post.bookmarks.find((b: any) => b.userId === currentUserId)?.collectionId ?? null,
    hashtags: parseHashtags(post.content),
    // Etap 3 social meta (visibility/kind/spoiler/policies); null = plain post.
    social: post._social ?? null,
    parentAuthorId: post._parentAuthorId ?? null,
    isBestReply: Boolean(post._isBestReply),
  };
}

function postInclude(currentUserId: string) {
  return {
    author: { select: authorSelect },
    moderation: { select: { postId: true } },
    quotedPost: { select: { id: true, content: true, createdAt: true, imageUrl: true, imageAlt: true, deletedAt: true, moderation: { select: { postId: true } }, author: { select: authorSelect } } },
    pollOptions: { orderBy: { position: "asc" }, include: { _count: { select: { votes: true } } } },
    pollVotes: { where: { userId: currentUserId }, select: { optionId: true } },
    _count: { select: { likes: true, replies: { where: VISIBLE_POST_WHERE }, reposts: true, quotes: { where: VISIBLE_POST_WHERE } } },
    likes: { where: { userId: currentUserId }, select: { userId: true } },
    reposts: { where: { userId: currentUserId }, select: { userId: true } },
    bookmarks: { where: { userId: currentUserId }, select: { userId: true, note: true, collectionId: true } },
  } as const;
}
const urlSchema = z.string().trim().max(500).refine((v) => /^https?:\/\/\S+$/i.test(v), "Enter a full URL starting with https://");

const postContentSchema = z
  .string()
  .trim()
  .min(1, "Write something first")
  .max(MAX_POST_LENGTH, `Posts can be at most ${MAX_POST_LENGTH} characters`);

async function requireOwnPost(
  ctx: { db: any; session: { user: { id: string } } },
  id: string,
  action: string,
  options: { allowTrashed?: boolean; allowHidden?: boolean } = {},
) {
  const post = await ctx.db.post.findUnique({
    where: { id },
    select: {
      id: true, authorId: true, parentId: true, pinnedAt: true,
      deletedAt: true, moderation: { select: { postId: true } },
    },
  });
  if (!post) {
    throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
  }
  if (post.authorId !== ctx.session.user.id) {
    throw new TRPCError({ code: "FORBIDDEN", message: `You can only ${action} your own posts` });
  }
  // Beta 1: trashed posts only exist in the trash (restore/deleteForever);
  // admin-hidden posts cannot be edited/pinned/published around moderation.
  if (post.deletedAt && !options.allowTrashed) {
    throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
  }
  if (post.moderation && !options.allowHidden) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This post was hidden by moderation" });
  }
  return post;
}

/** Fetch a post that must be visible to interact with (like/bookmark/...). */
async function requireVisiblePost(ctx: { db: any }, id: string, select: Record<string, unknown>) {
  const post = await ctx.db.post.findUnique({
    where: { id },
    select: { ...select, deletedAt: true, moderation: { select: { postId: true } } },
  });
  if (!post || !isPostVisible(post)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
  }
  return post;
}

export const postRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().nullish(),
        authorId: z.string().nullish(),
        following: z.boolean().default(false),
        query: z.string().trim().max(100).optional(),
        hashtag: z.string().trim().max(60).optional(),
        likedById: z.string().nullish(),
        bookmarkedOnly: z.boolean().default(false),
        repliesByAuthorId: z.string().nullish(),
        sort: z.enum(["latest", "top"]).default("latest"),
        pinnedOnly: z.boolean().default(false),
        mediaFilter: z.enum(["all", "image", "poll", "hashtag"]).default("all"),
        collectionId: z.string().nullish(),
        repostedById: z.string().nullish(),
        scheduledOnly: z.boolean().default(false),
        sinceId: z.string().nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const exclusions = await viewerExclusions(ctx.db, currentUserId);
      const where: Record<string, unknown> = { ...VISIBLE_POST_WHERE };
      const now = new Date();
      if (input.scheduledOnly) {
        where.authorId = currentUserId;
        where.scheduledAt = { gt: now };
      } else {
        where.OR = [{ scheduledAt: null }, { scheduledAt: { lte: now } }, { authorId: currentUserId }];
      }

      // Search (free text or hashtag) matches in JS over a bounded
      // candidate window: Postgres `contains` cannot fold Polish
      // diacritics, match tokens out of order, or search author/link
      // fields, which is why visible posts returned "no results" (A03).
      const parsedSearch = input.query ? parseSearchQuery(input.query) : null;
      const searchHashtag = input.hashtag?.trim() ? input.hashtag.trim() : null;
      const isSearch = Boolean(parsedSearch?.hasTerms || searchHashtag);

      if (input.repliesByAuthorId) {
        where.parentId = { not: null };
        where.authorId = input.repliesByAuthorId;
      } else if (input.likedById) {
        where.likes = { some: { userId: input.likedById } };
      } else if (input.repostedById) {
        where.reposts = { some: { userId: input.repostedById } };
      } else if (input.bookmarkedOnly) {
        where.bookmarks = { some: { userId: currentUserId, ...(input.collectionId ? { collectionId: input.collectionId } : {}) } };
      } else if (!isSearch) {
        where.parentId = null;
      }
      // Searching includes replies: trending-hashtag counts include them,
      // so a tag page that hid replies contradicted its own count.

      if (input.pinnedOnly) {
        where.pinnedAt = { not: null };
      }

      if (input.authorId && !input.repliesByAuthorId) {
        where.authorId = input.authorId;
      }

      if (input.following) {
        const followedTags = await ctx.db.followedHashtag.findMany({ where: { userId: currentUserId }, select: { tag: true } });
        const authorIds = [currentUserId, ...exclusions.followingIds];
        if (followedTags.length) {
          const or: unknown[] = [{ authorId: { in: authorIds } }];
          for (const { tag } of followedTags) or.push({ content: { contains: `#${tag}`, mode: "insensitive" } });
          where.AND = [{ OR: or }];
        } else {
          where.authorId = { in: authorIds };
        }
      }

      if (input.mediaFilter === "image") where.imageUrl = { not: null };
      if (input.mediaFilter === "poll") where.pollOptions = { some: {} };
      // mediaFilter "hashtag" is applied during JS matching below; as a
      // `where.content` assignment it used to clobber the search filter.
      // Safety + privacy filters (own posts always visible to self).
      // In search they apply even with an explicit authorId: a blocked or
      // private author must not leak through a crafted query.
      const notAuthor = exclusions.authorIds.filter((id: string) => id !== (input.authorId ?? ""));
      if (isSearch && input.authorId && exclusions.authorIds.includes(input.authorId)) {
        return { items: [], nextCursor: null };
      }
      if (notAuthor.length && !input.authorId) where.authorId = where.authorId ?? { notIn: notAuthor };
      if (exclusions.hiddenPostIds.length) where.id = { notIn: exclusions.hiddenPostIds };
      if ((!input.authorId || isSearch) && !input.bookmarkedOnly && input.authorId !== currentUserId) {
        where.AND = [...((where.AND as unknown[]) ?? []), { OR: [{ author: { isPrivate: false } }, { authorId: currentUserId }, { authorId: { in: exclusions.followingIds } }] }];
      }

      const orderBy =
        input.sort === "top"
          ? [{ likes: { _count: "desc" } }, { replies: { _count: "desc" } }, { createdAt: "desc" }, { id: "desc" }]
          : [{ createdAt: "desc" }, { id: "desc" }];

      if (isSearch) {
        // Scan newest-first in batches until a page of matches is filled
        // or the scan budget runs out; the cursor always advances past
        // scanned rows, so "load more" continues the scan instead of
        // repeating it. Privacy/safety filters are already in `where`.
        const parsed = parsedSearch ?? parseSearchQuery("");
        const matched: PostRecord[] = [];
        let cursor = input.cursor ?? undefined;
        let scanned = 0;
        let exhausted = false;
        let lastScannedId: string | null = null;
        while (matched.length <= input.limit && scanned < 1000) {
          const batch = await ctx.db.post.findMany({
            where,
            include: postInclude(currentUserId),
            orderBy,
            take: 100,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          });
          if (!batch.length) { exhausted = true; break; }
          scanned += batch.length;
          lastScannedId = batch.at(-1).id;
          cursor = lastScannedId ?? undefined;
          if (batch.length < 100) exhausted = true;
          const hits = batch.filter((post: any) =>
            postMatchesSearch(post, parsed, searchHashtag) &&
            (input.mediaFilter !== "hashtag" || post.content.includes("#")) &&
            (post.authorId === currentUserId || !containsMutedWord(post.content, exclusions.mutedWords)),
          );
          matched.push(...(await filterPostsByVisibility(ctx.db, hits, currentUserId)));
          if (exhausted) break;
        }
        const page = matched.slice(0, input.limit);
        return {
          items: page.map((post: PostRecord) => serializePost(post, currentUserId)),
          nextCursor: matched.length > input.limit
            ? (page.at(-1)?.id ?? null)
            : exhausted ? null : lastScannedId,
        };
      }

      const posts = await ctx.db.post.findMany({
        where,
        include: postInclude(currentUserId),
        orderBy,
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });

      const unmuted = posts.filter((post: any) => post.authorId === currentUserId || !containsMutedWord(post.content, exclusions.mutedWords));
      // Etap 3: friends/list/close-friends visibility (no meta table yet =
      // everything public). Filtering after `take` can shorten a page.
      const visible = await filterPostsByVisibility(ctx.db, unmuted, currentUserId);
      const hasMore = posts.length > input.limit;
      const page = visible.slice(0, input.limit);

      return {
        items: page.map((post: PostRecord) => serializePost(post, currentUserId)),
        // Filtering can empty/shorten the page; the cursor must still
        // advance past the scanned window or older posts strand.
        nextCursor: nextFeedCursor({
          scannedIds: posts.map((post: PostRecord) => post.id),
          visibleIds: visible.map((post: PostRecord) => post.id),
          limit: input.limit,
          hasMore,
        }),
      };
    }),

  trendingHashtags: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(20).default(8) }).optional())
    .query(async ({ ctx, input }) => {
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const recent = await ctx.db.post.findMany({
        where: { ...VISIBLE_POST_WHERE, createdAt: { gte: since }, author: { isPrivate: false }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
        select: { content: true },
        orderBy: { createdAt: "desc" },
        take: 500,
      });
      const counts = new Map<string, number>();
      for (const post of recent) {
        for (const tag of parseHashtags(post.content)) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
      return [...counts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
        .slice(0, input?.limit ?? 8);
    }),

  byId: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await ctx.db.post.findUnique({
        where: { id: input.id },
        include: postInclude(currentUserId),
      });

      if (!post || !isPostVisible(post)) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      if (post.scheduledAt && post.scheduledAt > new Date() && post.authorId !== currentUserId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      if (post.author?.isPrivate && post.authorId !== currentUserId) {
        const follow = await ctx.db.follow.findUnique({ where: { followerId_followingId: { followerId: currentUserId, followingId: post.authorId } } });
        if (!follow) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      // Etap 3: visibility gate (friends/list/only-me posts 404 for others).
      const [visiblePost] = await filterPostsByVisibility(ctx.db, [post], currentUserId);
      if (!visiblePost) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      let viewCount = post.viewCount ?? 0;
      if (post.authorId !== currentUserId) {
        const updated = await ctx.db.post.update({ where: { id: post.id }, data: { viewCount: { increment: 1 } }, select: { viewCount: true } });
        viewCount = updated.viewCount;
      }
      const replyRows = await ctx.db.post.findMany({
        where: { parentId: post.id, ...VISIBLE_POST_WHERE },
        include: postInclude(currentUserId),
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        // Bounded: a viral thread must not turn one byId into an
        // unbounded include-heavy scan. Oldest-first keeps the thread
        // readable; replyCount still reports the true total.
        take: 500,
      });
      const visibleReplies = await filterPostsByVisibility(ctx.db, replyRows, currentUserId);
      // Pinned best reply first, the rest chronological.
      const bestReplyId = visiblePost._social?.bestReplyId ?? null;
      const replies = visibleReplies
        .map((reply: any) => ({ ...reply, _parentAuthorId: post.authorId, _isBestReply: reply.id === bestReplyId }))
        .sort((a: any, b: any) => Number(b.id === bestReplyId) - Number(a.id === bestReplyId));

      return {
        post: { ...serializePost(visiblePost, currentUserId), viewCount },
        replies: replies.map((reply: PostRecord) => serializePost(reply, currentUserId)),
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        content: postContentSchema,
        parentId: z.string().min(1).nullish(),
        quotedPostId: z.string().min(1).nullish(),
        imageUrl: urlSchema.nullish(),
        imageAlt: z.string().trim().max(300).nullish(),
        linkUrl: urlSchema.nullish(),
        linkTitle: z.string().trim().max(200).nullish(),
        linkDescription: z.string().trim().max(500).nullish(),
        linkImage: urlSchema.nullish(),
        scheduledAt: z.string().datetime().nullish(),
        pollOptions: z.array(z.string().trim().min(1).max(80)).min(2).max(4).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let parentId: string | null = null;
      let parentAuthorId: string | null = null;

      if (input.parentId) {
        const parent = await ctx.db.post.findUnique({
          where: { id: input.parentId },
          select: { id: true, parentId: true, authorId: true, deletedAt: true, moderation: { select: { postId: true } } },
        });

        if (!parent || !isPostVisible(parent)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "The post you are replying to is gone" });
        }

        if (parent.parentId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Replies can only be added to a top-level post",
          });
        }

        parentId = parent.id;
        parentAuthorId = parent.authorId;
        // Etap 3: reply policy + closed discussion (no meta = allowed).
        const refusal = await checkPostPolicy(ctx.db, {
          postId: parent.id,
          authorId: parent.authorId,
          viewerId: ctx.session.user.id,
          kind: "reply",
        });
        if (refusal) throw new TRPCError({ code: "FORBIDDEN", message: refusal });
      }

      let quotedAuthorId: string | null = null;
      if (input.quotedPostId) {
        const quoted = await ctx.db.post.findUnique({ where: { id: input.quotedPostId }, select: { id: true, authorId: true, deletedAt: true, moderation: { select: { postId: true } } } });
        if (!quoted || !isPostVisible(quoted)) throw new TRPCError({ code: "NOT_FOUND", message: "The post you are quoting is gone" });
        quotedAuthorId = quoted.authorId;
        const refusal = await checkPostPolicy(ctx.db, {
          postId: quoted.id,
          authorId: quoted.authorId,
          viewerId: ctx.session.user.id,
          kind: "quote",
        });
        if (refusal) throw new TRPCError({ code: "FORBIDDEN", message: refusal });
      }
      const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
      if (scheduledAt && scheduledAt.getTime() < Date.now() - 60_000) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Scheduled time must be in the future" });
      }
      const post = await ctx.db.post.create({
        data: {
          content: input.content,
          parentId,
          authorId: ctx.session.user.id,
          quotedPostId: input.quotedPostId ?? null,
          imageUrl: input.imageUrl ?? null,
          imageAlt: input.imageAlt ?? null,
          linkUrl: input.linkUrl ?? null,
          linkTitle: input.linkTitle ?? null,
          linkDescription: input.linkDescription ?? null,
          linkImage: input.linkImage ?? null,
          scheduledAt,
          pollEndsAt: input.pollOptions?.length ? new Date(Date.now() + 24 * 60 * 60 * 1000) : null,
          ...(input.pollOptions?.length ? { pollOptions: { create: input.pollOptions.map((label, position) => ({ label, position })) } } : {}),
        },
        include: postInclude(ctx.session.user.id),
      });
      // A future-scheduled post must not notify yet: the notification
      // payload carries the content, so REPLY/QUOTE/MENTION would leak
      // an unpublished post. The worker (publishDuePosts) or publishNow
      // sends them when the post actually goes live.
      if (!scheduledAt || scheduledAt.getTime() <= Date.now()) {
        await notifyPostPublished(ctx.db, {
          id: post.id,
          authorId: ctx.session.user.id,
          content: input.content,
          parentAuthorId,
          quotedAuthorId,
        });
      }

      return serializePost(post, ctx.session.user.id);
    }),

  update: protectedProcedure
    .input(z.object({ id: z.string().min(1), content: postContentSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireOwnPost(ctx, input.id, "edit");
      const before = await ctx.db.post.findUnique({ where: { id: input.id }, select: { content: true } });
      const update = ctx.db.post.update({
        where: { id: input.id },
        data: { content: input.content, editedAt: new Date() },
        include: postInclude(ctx.session.user.id),
      });
      // History row + edit land together: a crash between them used to
      // leave an edit with no history (or history for an edit that
      // never happened).
      const post =
        before && before.content !== input.content
          ? (
              await ctx.db.$transaction([
                ctx.db.postEditHistory.create({ data: { postId: input.id, content: before.content } }),
                update,
              ])
            )[1]
          : await update;
      return serializePost(post, ctx.session.user.id);
    }),

  // Beta 1 soft delete: the post moves to the author's trash, invisible
  // on every surface, restorable for 30 days, then hard-deleted by the
  // worker (purgeTrashedPosts). Replies/quotes of a trashed post stay
  // but lose their parent/quote rendering via the visibility filters.
  delete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await requireOwnPost(ctx, input.id, "delete", { allowHidden: true });
      const deletedAt = new Date();
      await ctx.db.post.update({
        where: { id: input.id },
        data: { deletedAt, pinnedAt: null },
      });
      return { id: input.id, deletedAt: deletedAt.toISOString(), purgeAt: trashExpiresAt(deletedAt).toISOString() };
    }),

  trash: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(50).default(30) }).optional())
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.post.findMany({
        where: { authorId: ctx.session.user.id, deletedAt: { not: null } },
        select: {
          id: true, content: true, imageUrl: true, parentId: true,
          createdAt: true, deletedAt: true,
          moderation: { select: { postId: true } },
        },
        orderBy: { deletedAt: "desc" },
        take: input?.limit ?? 30,
      });
      return {
        items: rows.map((row: any) => ({
          id: row.id,
          content: row.content,
          imageUrl: row.imageUrl ?? null,
          isReply: Boolean(row.parentId),
          createdAt: row.createdAt.toISOString(),
          deletedAt: row.deletedAt.toISOString(),
          purgeAt: trashExpiresAt(row.deletedAt).toISOString(),
          hiddenByModeration: Boolean(row.moderation),
        })),
      };
    }),

  restore: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const post = await requireOwnPost(ctx, input.id, "restore", {
        allowTrashed: true,
        allowHidden: true,
      });
      if (!post.deletedAt) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That post is not in the trash" });
      }
      await ctx.db.post.update({ where: { id: input.id }, data: { deletedAt: null } });
      return { id: input.id, restored: true, hiddenByModeration: Boolean(post.moderation) };
    }),

  deleteForever: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const post = await requireOwnPost(ctx, input.id, "delete", {
        allowTrashed: true,
        allowHidden: true,
      });
      if (!post.deletedAt) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Move the post to the trash first" });
      }
      await ctx.db.post.delete({ where: { id: input.id } });
      return { id: input.id, deleted: true };
    }),

  toggleLike: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await requireVisiblePost(ctx, input.id, { id: true, authorId: true });

      const existing = await ctx.db.like.findUnique({
        where: { userId_postId: { userId: currentUserId, postId: post.id } },
      });

      // Race-safe toggle: a concurrent request may flip the row between
      // the read above and the write. deleteMany reports whether *we*
      // removed it; a P2002 on create means the other request already
      // liked — the end state holds, so answer liked instead of 500,
      // and only the request that actually created the row notifies.
      let liked: boolean;
      if (existing) {
        await ctx.db.like.deleteMany({
          where: { userId: currentUserId, postId: post.id },
        });
        liked = false;
      } else {
        try {
          await ctx.db.like.create({
            data: { userId: currentUserId, postId: post.id },
          });
          await notify(ctx.db, {
            recipientIds: [post.authorId],
            actorId: currentUserId,
            type: "LIKE",
            postId: post.id,
          });
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
        }
        liked = true;
      }

      const likeCount = await ctx.db.like.count({ where: { postId: post.id } });

      return { liked, likeCount };
    }),

  toggleBookmark: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await requireVisiblePost(ctx, input.id, { id: true });
      const existing = await ctx.db.bookmark.findUnique({
        where: { userId_postId: { userId: currentUserId, postId: post.id } },
      });
      if (existing) {
        await ctx.db.bookmark.deleteMany({
          where: { userId: currentUserId, postId: post.id },
        });
        return { bookmarked: false };
      }
      try {
        await ctx.db.bookmark.create({ data: { userId: currentUserId, postId: post.id } });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
      return { bookmarked: true };
    }),

  togglePin: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const post = await requireOwnPost(ctx, input.id, "pin");
      if (post.parentId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only top-level posts can be pinned" });
      }
      if (post.pinnedAt) {
        await ctx.db.post.update({ where: { id: post.id }, data: { pinnedAt: null } });
        return { pinned: false };
      }
      // One pinned post per profile: clear the previous pin and set the
      // new one atomically, so a failure cannot leave the profile with
      // no pin (or the old pin cleared for nothing).
      await ctx.db.$transaction([
        ctx.db.post.updateMany({
          where: { authorId: ctx.session.user.id, pinnedAt: { not: null } },
          data: { pinnedAt: null },
        }),
        ctx.db.post.update({ where: { id: post.id }, data: { pinnedAt: new Date() } }),
      ]);
      return { pinned: true };
    }),

  toggleRepost: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    const post = await requireVisiblePost(ctx, input.id, { id: true, authorId: true });
    const existing = await ctx.db.repost.findUnique({ where: { userId_postId: { userId: ctx.session.user.id, postId: post.id } } });
    let reposted: boolean;
    if (existing) {
      await ctx.db.repost.deleteMany({ where: { userId: ctx.session.user.id, postId: post.id } });
      reposted = false;
    } else {
      try {
        await ctx.db.repost.create({ data: { userId: ctx.session.user.id, postId: post.id } });
        await notify(ctx.db, { recipientIds: [post.authorId], actorId: ctx.session.user.id, type: "REPOST", postId: post.id });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
      reposted = true;
    }
    const repostCount = await ctx.db.repost.count({ where: { postId: post.id } });
    return { reposted, repostCount };
  }),

  votePoll: protectedProcedure.input(z.object({ postId: z.string().min(1), optionId: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    const post = await requireVisiblePost(ctx, input.postId, { id: true, pollEndsAt: true });
    if (post.pollEndsAt && post.pollEndsAt < new Date()) throw new TRPCError({ code: "BAD_REQUEST", message: "This poll has ended" });
    const option = await ctx.db.pollOption.findFirst({ where: { id: input.optionId, postId: post.id }, select: { id: true } });
    if (!option) throw new TRPCError({ code: "NOT_FOUND", message: "That poll option does not exist" });
    await ctx.db.pollVote.upsert({
      where: { userId_postId: { userId: ctx.session.user.id, postId: post.id } },
      create: { userId: ctx.session.user.id, postId: post.id, optionId: option.id },
      update: { optionId: option.id },
    });
    return { voted: true, optionId: option.id };
  }),

  editHistory: protectedProcedure.input(z.object({ id: z.string().min(1) })).query(async ({ ctx, input }) => {
    await requireVisiblePost(ctx, input.id, { id: true });
    const rows = await ctx.db.postEditHistory.findMany({ where: { postId: input.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20 });
    return rows.map((row: any) => ({ id: row.id, content: row.content, createdAt: row.createdAt.toISOString() }));
  }),

  likers: protectedProcedure.input(z.object({ id: z.string().min(1), limit: z.number().int().min(1).max(50).default(30) })).query(async ({ ctx, input }) => {
    await requireVisiblePost(ctx, input.id, { id: true });
    const rows = await ctx.db.like.findMany({
      where: { postId: input.id },
      include: { user: { select: { id: true, name: true, username: true, image: true, bio: true, _count: { select: { followers: true, posts: { where: { parentId: null, ...VISIBLE_POST_WHERE } } } } } } },
      // Like has a composite PK (no id column): userId is the tiebreak.
      orderBy: [{ createdAt: "desc" }, { userId: "desc" }], take: input.limit,
    });
    // Real follow state (was hardcoded false, so every liker rendered
    // a "Follow" button even for people the viewer already follows).
    const mine = await ctx.db.follow.findMany({
      where: { followerId: ctx.session.user.id, followingId: { in: rows.map((row: any) => row.user.id) } },
      select: { followingId: true },
    });
    const followingIds = new Set(mine.map((follow: any) => follow.followingId));
    return rows.map((row: any) => ({ id: row.user.id, name: row.user.name, username: row.user.username, image: row.user.image, bio: row.user.bio, followerCount: row.user._count.followers, postCount: row.user._count.posts, isSelf: row.user.id === ctx.session.user.id, isFollowing: followingIds.has(row.user.id) }));
  }),

  hide: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await requireVisiblePost(ctx, input.id, { id: true });
    await ctx.db.hiddenPost.upsert({ where: { userId_postId: { userId: ctx.session.user.id, postId: input.id } }, create: { userId: ctx.session.user.id, postId: input.id }, update: {} });
    return { hidden: true };
  }),
  unhide: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await ctx.db.hiddenPost.deleteMany({ where: { userId: ctx.session.user.id, postId: input.id } });
    return { hidden: false };
  }),

  report: protectedProcedure.input(z.object({ id: z.string().min(1), reason: z.string().trim().min(2).max(80), details: z.string().trim().max(500).optional() })).mutation(async ({ ctx, input }) => {
    const post = await requireVisiblePost(ctx, input.id, { id: true });
    await ctx.db.report.upsert({
      where: { reporterId_postId: { reporterId: ctx.session.user.id, postId: post.id } },
      create: { reporterId: ctx.session.user.id, postId: post.id, reason: input.reason, details: input.details ?? null },
      update: { reason: input.reason, details: input.details ?? null },
    });
    return { reported: true };
  }),

  newSince: protectedProcedure.input(z.object({ since: z.string().datetime(), following: z.boolean().default(false) })).query(async ({ ctx, input }) => {
    const exclusions = await viewerExclusions(ctx.db, ctx.session.user.id);
    const count = await ctx.db.post.count({
      where: {
        ...VISIBLE_POST_WHERE,
        parentId: null, createdAt: { gt: new Date(input.since) },
        authorId: input.following ? { in: exclusions.followingIds } : { notIn: [ctx.session.user.id, ...exclusions.authorIds] },
        // Same privacy rule as the feed itself: private authors the
        // viewer does not follow must not inflate the "new posts"
        // badge with posts the feed will never show.
        AND: [
          { OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
          { OR: [{ author: { isPrivate: false } }, { authorId: { in: exclusions.followingIds } }] },
        ],
      },
    });
    return { count };
  }),

  cancelScheduled: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await requireOwnPost(ctx, input.id, "cancel");
    await ctx.db.post.delete({ where: { id: input.id } });
    return { cancelled: true };
  }),
  publishNow: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await requireOwnPost(ctx, input.id, "publish");
    // Claim exactly once (worker publishDuePosts may race this): only
    // the winner bumps createdAt and sends the deferred REPLY/QUOTE/
    // MENTION notifications; a repeat call is a no-op success.
    const claimed = await ctx.db.post.updateMany({
      where: { id: input.id, scheduledAt: { not: null } },
      data: { scheduledAt: null, createdAt: new Date() },
    });
    if (claimed.count === 1) {
      const post = await ctx.db.post.findUnique({
        where: { id: input.id },
        select: { id: true, authorId: true, content: true, parentId: true, quotedPostId: true },
      });
      if (post) await notifyPostPublished(ctx.db, post);
    }
    return { published: true };
  }),

  topWeek: protectedProcedure.input(z.object({ limit: z.number().int().min(1).max(20).default(10) }).optional()).query(async ({ ctx, input }) => {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const exclusions = await viewerExclusions(ctx.db, ctx.session.user.id);
    const posts = await ctx.db.post.findMany({
      where: { ...VISIBLE_POST_WHERE, parentId: null, createdAt: { gte: since }, author: { isPrivate: false }, authorId: { notIn: exclusions.authorIds }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
      include: postInclude(ctx.session.user.id),
      orderBy: [{ likes: { _count: "desc" } }, { reposts: { _count: "desc" } }, { createdAt: "desc" }],
      take: input?.limit ?? 10,
    });
    const unmuted = posts.filter((post: any) => !containsMutedWord(post.content, exclusions.mutedWords));
    const visible = await filterPostsByVisibility(ctx.db, unmuted, ctx.session.user.id);
    return visible.map((post: any) => serializePost(post, ctx.session.user.id));
  }),

  autocomplete: protectedProcedure.input(z.object({ query: z.string().trim().max(50) })).query(async ({ ctx, input }) => {
    const q = foldSearchText(input.query.replace(/^[@#]/, ""));
    if (!q) return { users: [], hashtags: [] };
    const currentUserId = ctx.session.user.id;
    const exclusions = await viewerExclusions(ctx.db, currentUserId);
    const parsed = parseSearchQuery(input.query.replace(/^[@#]/, ""));
    const candidates = await ctx.db.user.findMany({
      where: exclusions.authorIds.length ? { id: { notIn: exclusions.authorIds } } : {},
      select: { id: true, name: true, username: true, image: true }, take: 300,
      orderBy: { createdAt: "desc" },
    });
    const users = candidates.filter((user: any) => personMatchesSearch(user, parsed)).slice(0, 6);
    // Hashtag suggestions only from posts the viewer may actually see:
    // not hidden/trashed, not private-and-unfollowed, not blocked/muted.
    const recent = await ctx.db.post.findMany({
      where: {
        ...VISIBLE_POST_WHERE,
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }, { authorId: currentUserId }],
        AND: [{ OR: [{ author: { isPrivate: false } }, { authorId: currentUserId }, { authorId: { in: exclusions.followingIds } }] }],
        ...(exclusions.authorIds.length ? { authorId: { notIn: exclusions.authorIds } } : {}),
        ...(exclusions.hiddenPostIds.length ? { id: { notIn: exclusions.hiddenPostIds } } : {}),
      },
      select: { content: true }, take: 300, orderBy: { createdAt: "desc" },
    });
    const tags = new Set<string>();
    for (const row of recent) for (const tag of parseHashtags(row.content)) if (foldSearchText(tag).startsWith(q)) tags.add(tag);
    return { users, hashtags: [...tags].slice(0, 6) };
  }),
});
