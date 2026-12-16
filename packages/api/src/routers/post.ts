import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Context } from "../context";
import { protectedProcedure, router } from "../index";
import { prepareRecommendations, rankFeed, rankTrendingTags } from "../lib/feed-ranking";
import { notify, notifyPostPublished } from "../lib/notifications";
import { isUniqueViolation } from "../lib/prisma-errors";
import { parseHashtags } from "../lib/text";
import { containsMutedWord, pollPercent, viewerExclusions } from "../lib/features";
import { foldSearchText, parseSearchQuery, personMatchesSearch, postMatchesSearch } from "../lib/search";
import { checkPostPolicy, filterPostsByVisibility, isMissingTableError, serializePostMeta } from "../lib/social";
import { assertOwnedPostAudience, publishPostMetaSchema } from "../lib/publish-post-meta";
import { isBaseInterestSlug, isExtraInterestSlug } from "../lib/unique";
import {
  VISIBLE_POST_WHERE,
  isPostVisible,
  nextFeedCursor,
  trashExpiresAt,
} from "../lib/post-visibility";

export const MAX_POST_LENGTH = 280;

const visibilitySelect = {
  id: true, authorId: true, parentId: true, content: true, scheduledAt: true, deletedAt: true,
  moderation: { select: { postId: true } },
  author: { select: { isPrivate: true } },
} as const;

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
    quotedPost: { select: { id: true, authorId: true, parentId: true, scheduledAt: true, content: true, createdAt: true, imageUrl: true, imageAlt: true, deletedAt: true, moderation: { select: { postId: true } }, author: { select: authorSelect } } },
    pollOptions: { orderBy: { position: "asc" }, include: { _count: { select: { votes: true } } } },
    pollVotes: { where: { userId: currentUserId }, select: { optionId: true } },
    _count: { select: { likes: true, replies: { where: VISIBLE_POST_WHERE }, reposts: true, quotes: { where: VISIBLE_POST_WHERE } } },
    likes: { where: { userId: currentUserId }, select: { userId: true } },
    reposts: { where: { userId: currentUserId }, select: { userId: true } },
    bookmarks: { where: { userId: currentUserId }, select: { userId: true, note: true, collectionId: true } },
  } as const;
}

type Exclusions = Awaited<ReturnType<typeof viewerExclusions>>;
type FeedRow = {
  id: string;
  authorId: string;
  parentId?: string | null;
  content: string;
  scheduledAt: Date | null;
  author: { isPrivate: boolean };
};
const newestFirst = [{ createdAt: "desc" as const }, { id: "desc" as const }];

/**
 * SQL already restricts parent rows, but a nested quote is a to-one
 * relation with its own audience. Check both in the same visibility
 * batch and redact an unavailable quote without dropping its parent.
 */
async function visibleFeedRows<T extends FeedRow & { quotedPost: FeedRow | null }>(
  db: Context["db"], rows: T[], viewerId: string, exclusions: Exclusions, now: Date,
) {
  const hidden = new Set(exclusions.hiddenPostIds);
  const excluded = new Set(exclusions.authorIds);
  const following = new Set(exclusions.followingIds);
  function allowed(row: FeedRow) {
    return !hidden.has(row.id) && !excluded.has(row.authorId) &&
      (row.authorId === viewerId ||
        ((!row.author.isPrivate || following.has(row.authorId)) &&
          !containsMutedWord(row.content, exclusions.mutedWords) &&
          (!row.scheduledAt || row.scheduledAt <= now)));
  }
  const parents = rows.filter(allowed);
  const quotes = parents.flatMap(({ quotedPost }) => quotedPost && allowed(quotedPost) ? [quotedPost] : []);
  const allCandidates = [...parents, ...quotes];
  const parentIds = [...new Set(allCandidates.flatMap((row) => row.parentId ? [row.parentId] : []))];
  const roots = parentIds.length ? await db.post.findMany({
    where: { id: { in: parentIds }, parentId: null }, select: visibilitySelect,
  }) : [];
  const visible = await filterPostsByVisibility<FeedRow>(db, [...allCandidates, ...roots.filter(allowed)], viewerId);
  const allowedRoots = new Set(visible.filter((row) => !row.parentId).map((row) => row.id));
  const visibleWithParents = visible.filter((row) => !row.parentId || allowedRoots.has(row.parentId));
  const social = new Map(visibleWithParents.map((row) => [row.id, row._social]));
  // The compact quote card cannot display a separate reveal control.
  // Never strip a spoiler or warning while embedding its contents.
  const quotable = new Set(visibleWithParents
    .filter((row) => !row._social?.spoiler && !row._social?.contentWarning)
    .map((row) => row.id));
  return parents.filter((row) => social.has(row.id)).map((row) => ({
    ...row,
    _social: social.get(row.id) ?? null,
    quotedPost: row.quotedPost && quotable.has(row.quotedPost.id) ? row.quotedPost : null,
  }));
}

// A case-insensitive substring is a first pass for Following,
// but #art must not also subscribe someone to #artificial.
async function followingFilter(db: Context["db"], viewerId: string, exclusions: Exclusions) {
  const followed = await db.followedHashtag.findMany({ where: { userId: viewerId }, select: { tag: true } });
  const tags = new Set(followed.map(({ tag }) => tag));
  const authors = new Set<string>([viewerId, ...exclusions.followingIds]);
  return {
    where: {
      OR: [
        { authorId: { in: [...authors] } },
        ...followed.map(({ tag }) => ({ content: { contains: "#" + tag, mode: "insensitive" as const } })),
      ],
    },
    matches: (post: { authorId: string; content: string }) =>
      authors.has(post.authorId) || parseHashtags(post.content).some((tag) => tags.has(tag)),
  };
}

// A deployment missing an optional interest table can still rank using
// remaining signals. Do not mask other failures or catch visibility errors.
function missingCatalog(error: unknown): never[] {
  if (isMissingTableError(error)) return [];
  throw error;
}

function weeklyWhere(exclusions: Exclusions, now: Date) {
  return {
    ...VISIBLE_POST_WHERE,
    createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) },
    author: { isPrivate: false },
    authorId: { notIn: exclusions.authorIds },
    id: { notIn: exclusions.hiddenPostIds },
    OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
  };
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
        sort: z.enum(["latest", "top", "recommended"]).default("latest"),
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
      const now = new Date();
      // Compose, never overwrite, author filters. In particular Following
      // must not restore a blocked/muted author who is still followed.
      const and: unknown[] = [
        { OR: [{ author: { isPrivate: false } }, { authorId: currentUserId }, { authorId: { in: exclusions.followingIds } }] },
      ];
      if (exclusions.authorIds.length) and.push({ authorId: { notIn: exclusions.authorIds } });
      const where: Record<string, unknown> = { ...VISIBLE_POST_WHERE, AND: and };
      if (exclusions.hiddenPostIds.length) where.id = { notIn: exclusions.hiddenPostIds };
      if (input.scheduledOnly) {
        and.push({ authorId: currentUserId });
        where.scheduledAt = { gt: now };
      } else {
        where.OR = [{ scheduledAt: null }, { scheduledAt: { lte: now } }];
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

      const following = input.following ? await followingFilter(ctx.db, currentUserId, exclusions) : null;
      if (following) and.push(following.where);
      const matchesFilters = (post: { authorId: string; content: string }) =>
        (!following || following.matches(post)) &&
        (input.mediaFilter !== "hashtag" || parseHashtags(post.content).length > 0);

      if (input.mediaFilter === "image") where.imageUrl = { not: null };
      if (input.mediaFilter === "poll") where.pollOptions = { some: {} };
      if (input.mediaFilter === "hashtag") where.content = { contains: "#" };

      const orderBy = input.sort === "top"
        ? [{ likes: { _count: "desc" as const } }, { replies: { _count: "desc" as const } }, ...newestFirst]
        : newestFirst;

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
          lastScannedId = batch.at(-1)!.id;
          cursor = lastScannedId ?? undefined;
          if (batch.length < 100) exhausted = true;
          const hits = batch.filter((post) => matchesFilters(post) && postMatchesSearch(post, parsed, searchHashtag));
          matched.push(...(await visibleFeedRows(ctx.db, hits, currentUserId, exclusions, now)));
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

      const visible = await visibleFeedRows(ctx.db, posts.filter(matchesFilters), currentUserId, exclusions, now);
      const hasMore = posts.length > input.limit;
      // Do not rank the lookahead or compute the cursor from display order:
      // each chronological slice is consumed once, even if likes change.
      let page = visible.slice(0, input.limit);
      const recommended = input.sort === "recommended" && !input.following && !input.authorId &&
        !input.likedById && !input.bookmarkedOnly && !input.repliesByAuthorId && !input.pinnedOnly &&
        !input.repostedById && !input.scheduledOnly;
      if (recommended && page.length > 1) {
        const { tags, interests, signals } = prepareRecommendations(page);
        const base = interests.filter(isBaseInterestSlug);
        const extra = interests.filter(isExtraInterestSlug);
        const [followed, selectedBase, selectedExtra] = await Promise.all([
          tags.length ? ctx.db.followedHashtag.findMany({
            where: { userId: currentUserId, tag: { in: tags } }, select: { tag: true },
          }) : [],
          base.length ? ctx.db.userInterest.findMany({
            where: { userId: currentUserId, slug: { in: base } }, select: { slug: true },
          }).catch(missingCatalog) : [],
          extra.length ? ctx.db.userInterestExt.findMany({
            where: { userId: currentUserId, slug: { in: extra } }, select: { slug: true },
          }).catch(missingCatalog) : [],
        ]);
        page = rankFeed(page, {
          mode: "recommended", now, followingIds: new Set(exclusions.followingIds),
          followedTags: new Set(followed.map(({ tag }) => tag)),
          interests: new Set([...selectedBase, ...selectedExtra].map(({ slug }) => slug)),
          signals,
        });
      }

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
      const viewerId = ctx.session.user.id;
      const exclusions = await viewerExclusions(ctx.db, viewerId);
      const recent = await ctx.db.post.findMany({
        where: weeklyWhere(exclusions, new Date()),
        select: { id: true, content: true, authorId: true },
        orderBy: newestFirst,
        take: 500,
      });
      const unmuted = recent.filter((post) => !containsMutedWord(post.content, exclusions.mutedWords));
      const visible = await filterPostsByVisibility(ctx.db, unmuted, viewerId);
      return rankTrendingTags(visible.filter((post) => !post._social || post._social.visibility === "public"))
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
      // Opening the detail view must not reveal a quote that the feed
      // redacted, or a reply outside this viewer's audience.
      const exclusions = await viewerExclusions(ctx.db, currentUserId);
      const now = new Date();
      const [visiblePost] = await visibleFeedRows(ctx.db, [post], currentUserId, exclusions, now);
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
      const visibleReplies = await visibleFeedRows(ctx.db, replyRows, currentUserId, exclusions, now);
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
        meta: publishPostMetaSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.parentId && input.meta) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Replies inherit their audience" });
      }
      const viewer = ctx.session.user.id;
      const exclusions = input.parentId || input.quotedPostId ? await viewerExclusions(ctx.db, viewer) : null;
      const visibleTarget = async (target: FeedRow) =>
        (await visibleFeedRows(ctx.db, [{ ...target, quotedPost: null }], viewer, exclusions!, new Date())).length > 0;
      let parentId: string | null = null;
      let parentAuthorId: string | null = null;

      if (input.parentId) {
        const parent = await ctx.db.post.findUnique({
          where: { id: input.parentId },
          select: visibilitySelect,
        });

        if (!parent || !isPostVisible(parent) || !await visibleTarget(parent)) {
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
        const quoted = await ctx.db.post.findUnique({ where: { id: input.quotedPostId }, select: visibilitySelect });
        if (!quoted || !isPostVisible(quoted) || !await visibleTarget(quoted)) throw new TRPCError({ code: "NOT_FOUND", message: "The post you are quoting is gone" });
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
      const authorId = ctx.session.user.id;
      const createArgs = {
        data: {
          content: input.content,
          parentId,
          authorId,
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
        include: postInclude(authorId),
      };
      const meta = parentId ? undefined : input.meta ?? publishPostMetaSchema.parse({});
      // Do not publish a row with default visibility before attaching its actual audience.
      const post = meta ? await ctx.db.$transaction(async (tx) => {
        await assertOwnedPostAudience(tx, authorId, meta);
        const created = await tx.post.create(createArgs);
        const social = await tx.postMetaSocial.create({
          data: { postId: created.id, authorId, ...meta },
        });
        return { ...created, _social: serializePostMeta(social) };
      }) : await ctx.db.post.create(createArgs);
      // A future-scheduled post must not notify yet: the notification
      // payload carries the content, so REPLY/QUOTE/MENTION would leak
      // an unpublished post. The worker (publishDuePosts) or publishNow
      // sends them when the post actually goes live.
      if (!scheduledAt || scheduledAt.getTime() <= Date.now()) {
        await notifyPostPublished(ctx.db, {
          id: post.id,
          authorId: ctx.session.user.id,
          content: input.content,
          parentId,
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
    const viewerId = ctx.session.user.id;
    const exclusions = await viewerExclusions(ctx.db, viewerId);
    const following = input.following ? await followingFilter(ctx.db, viewerId, exclusions) : null;
    // A bounded badge, not an all-time total. Don't announce inaccessible
    // posts that immediately disappear when the reader refreshes.
    const recent = await ctx.db.post.findMany({
      where: {
        ...VISIBLE_POST_WHERE,
        parentId: null, createdAt: { gt: new Date(input.since) },
        authorId: { notIn: [viewerId, ...exclusions.authorIds] },
        id: { notIn: exclusions.hiddenPostIds },
        AND: [
          { OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
          { OR: [{ author: { isPrivate: false } }, { authorId: { in: exclusions.followingIds } }] },
          ...(following ? [following.where] : []),
        ],
      },
      select: { id: true, authorId: true, content: true },
      orderBy: newestFirst,
      take: 500,
    });
    const matches = recent.filter((post) => (!following || following.matches(post)) &&
      !containsMutedWord(post.content, exclusions.mutedWords));
    const visible = await filterPostsByVisibility(ctx.db, matches, viewerId);
    return { count: visible.length };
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
    const now = new Date();
    const viewerId = ctx.session.user.id;
    const exclusions = await viewerExclusions(ctx.db, viewerId);
    const where = { ...weeklyWhere(exclusions, now), parentId: null };
    // Two small ID-only pools give new posts a chance alongside older
    // weekly hits. Hydrate each distinct post once, with the same gates.
    const pool = { where, select: { id: true }, take: 50 } as const;
    const [popular, recent] = await Promise.all([
      ctx.db.post.findMany({
        ...pool,
        orderBy: [{ likes: { _count: "desc" } }, { reposts: { _count: "desc" } }, ...newestFirst],
      }),
      ctx.db.post.findMany({ ...pool, orderBy: newestFirst }),
    ]);
    const ids = [...new Set([...popular, ...recent].map((post) => post.id))];
    if (!ids.length) return [];
    const posts = await ctx.db.post.findMany({
      where: { ...where, id: { ...where.id, in: ids } },
      include: postInclude(viewerId),
      take: ids.length,
    });
    const visible = await visibleFeedRows(ctx.db, posts, viewerId, exclusions, now);
    const eligible = visible.filter((post) => (!post._social || post._social.visibility === "public") &&
      !containsMutedWord(post.content, exclusions.mutedWords));
    return rankFeed(eligible, { mode: "weekly", now })
      .slice(0, input?.limit ?? 10)
      .map((post) => serializePost(post, viewerId));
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
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        AND: [{ OR: [{ author: { isPrivate: false } }, { authorId: currentUserId }, { authorId: { in: exclusions.followingIds } }] }],
        ...(exclusions.authorIds.length ? { authorId: { notIn: exclusions.authorIds } } : {}),
        ...(exclusions.hiddenPostIds.length ? { id: { notIn: exclusions.hiddenPostIds } } : {}),
      },
      select: { id: true, authorId: true, content: true }, take: 300, orderBy: newestFirst,
    });
    const unmuted = recent.filter((post) => !containsMutedWord(post.content, exclusions.mutedWords));
    const visible = await filterPostsByVisibility(ctx.db, unmuted, currentUserId);
    const tags = new Set<string>();
    for (const row of visible) for (const tag of parseHashtags(row.content)) if (foldSearchText(tag).startsWith(q)) tags.add(tag);
    return { users, hashtags: [...tags].slice(0, 6) };
  }),
});
