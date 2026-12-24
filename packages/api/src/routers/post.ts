import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Context } from "../context";
import { protectedProcedure, router } from "../index";
import { acceptsDiscoveryLanguage, discoveryPlan, publicSmallCreators, surfaceSmallCreators } from "../lib/for-you-discovery";
import { readFeedPreferences } from "../lib/feed-preferences";
import { prepareRecommendations, rankFeed, rankTrendingTags } from "../lib/feed-ranking";
import { isAskQuestion } from "../lib/ask-feedback";
import { notify, notifyPostPublished } from "../lib/notifications";
import { isUniqueViolation } from "../lib/prisma-errors";
import { parseHashtags, plainTextSnippet } from "../lib/text";
import { interactionWhere, visiblePostCards } from "../lib/post-cards";
import {
  assertActiveMediaUser, prepareReplyImage, readReplyImage, replyImageSchema, replyImagesAvailable, sealReplyImage,
} from "../lib/private-reply-media";
import { publicationAttempt, publishReceipt } from "../lib/publish-receipt";
import { postCursor, readPostCursor } from "../lib/post-cursor";
import { readablePostIds } from "../lib/social";
import { containsMutedWord, pollPercent, viewerExclusions } from "../lib/features";
import { foldSearchText, parseSearchQuery, personMatchesSearch, postMatchesSearch } from "../lib/search";
import { assertPublishableLabel } from "../lib/content-policy";
import { checkPostPolicy, filterPostsByVisibility, isMissingTableError, postMetaFields, serializePostMeta } from "../lib/social";
import { assertOwnedPostAudience, inheritedReplyMeta, publishPostMetaSchema } from "../lib/publish-post-meta";
import { isBaseInterestSlug, isExtraInterestSlug } from "../lib/unique";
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
export function serializePost(post: PostRecord, currentUserId: string) {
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
    ...(post.parentId && post.privateReplyMedia?.postId === post.id ? { hasReplyImage: true } : {}),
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
    // Missing social metadata denotes an owner-only legacy post.
    social: post._social ?? null,
    parentAuthorId: post._parentAuthorId ?? null,
    isBestReply: Boolean(post._isBestReply),
    isAskReply: Boolean(post._isAskReply),
  };
}

export function postInclude(currentUserId: string) {
  return {
    author: { select: authorSelect },
    ...(replyImagesAvailable() ? { privateReplyMedia: { select: { postId: true } } } : {}),
    moderation: { select: { postId: true } },
    quotedPost: { select: { id: true, authorId: true, parentId: true, scheduledAt: true, content: true, createdAt: true, imageUrl: true, imageAlt: true, deletedAt: true, moderation: { select: { postId: true } }, author: { select: authorSelect } } },
    pollOptions: { orderBy: { position: "asc" }, include: { _count: { select: { votes: { where: interactionWhere(currentUserId) } } } } },
    pollVotes: { where: { userId: currentUserId }, select: { optionId: true } },
    _count: { select: { likes: { where: interactionWhere(currentUserId) }, replies: { where: VISIBLE_POST_WHERE }, reposts: { where: interactionWhere(currentUserId) }, quotes: { where: VISIBLE_POST_WHERE } } },
    likes: { where: { userId: currentUserId }, select: { userId: true } },
    reposts: { where: { userId: currentUserId }, select: { userId: true } },
    bookmarks: { where: { userId: currentUserId }, select: { userId: true, note: true, collectionId: true } },
  } as const;
}

// A receipt is not a cache or an access grant. Read a current card
// through the same gate (and filtered interaction counts) as the feed.
async function replayPublication(db: Context["db"], receipt: NonNullable<ReturnType<typeof publishReceipt>>) {
  const { authorId, keyHash } = receipt;
  const prior = await db.postPublishReceipt.findUnique({
    where: { authorId_keyHash: { authorId, keyHash } },
  });
  if (!prior) return null;
  if (prior.payloadHash !== receipt.payloadHash) {
    throw new TRPCError({ code: "CONFLICT", message: "composer.retryConflict" });
  }
  if (prior.postId) {
    const row = await db.post.findUnique({
      where: { id: prior.postId, authorId },
      include: postInclude(authorId),
    });
    if (row && isPostVisible(row)) {
      const [current] = await visiblePostCards(db, [row], authorId);
      if (current) return serializePost(current, authorId);
    }
  }
  // Even a permanently deleted post consumes its key. Never recreate it.
  throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
}

type Exclusions = Awaited<ReturnType<typeof viewerExclusions>>;
const newestFirst = [{ createdAt: "desc" as const }, { id: "desc" as const }];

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
    scheduledAt: null,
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
      ...(action === "edit" ? { content: true, editedAt: true } : {}),
      deletedAt: true, moderation: { select: { postId: true } },
    },
  });
  if (!post || post.authorId !== ctx.session.user.id) {
    throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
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
async function requireVisiblePost(ctx: { db: any; session: { user: { id: string } } }, id: string, select: Record<string, unknown>) {
  const post = await ctx.db.post.findUnique({
    where: { id },
    select: { ...select, deletedAt: true, moderation: { select: { postId: true } } },
  });
  if (!post || !isPostVisible(post) || !(await readablePostIds(ctx.db, ctx.session.user.id, [id])).has(id)) {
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
        author: z.string().trim().regex(/^[a-z0-9_]{3,20}$/i).toLowerCase().optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
        likedById: z.string().nullish(),
        bookmarkedOnly: z.boolean().default(false),
        repliesByAuthorId: z.string().nullish(),
        sort: z.enum(["latest", "top", "recommended", "discovery"]).default("latest"),
        pinnedOnly: z.boolean().default(false),
        mediaFilter: z.enum(["all", "image", "poll", "hashtag"]).default("all"),
        collectionId: z.string().nullish(),
        repostedById: z.string().nullish(),
        scheduledOnly: z.boolean().default(false),
        sinceId: z.string().nullish(),
      }).refine(({ from, to }) => !from || !to || Date.parse(from) <= Date.parse(to), { path: ["to"] }),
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
      // Crossing the due time only makes a row eligible for the worker.
      // Publication is the committed transition to a null schedule.
      if (input.scheduledOnly) and.push({ authorId: currentUserId });
      where.scheduledAt = input.scheduledOnly ? { not: null } : null;

      // Search (free text or hashtag) matches in JS over a bounded
      // candidate window: Postgres `contains` cannot fold Polish
      // diacritics, match tokens out of order, or search author/link
      // fields, which is why visible posts returned "no results" (A03).
      const parsedSearch = input.query ? parseSearchQuery(input.query) : null;
      const searchHashtag = input.hashtag?.trim() ? input.hashtag.trim() : null;
      const isSearch = Boolean(parsedSearch?.hasTerms || searchHashtag || input.author || input.from || input.to);
      // Narrow before pagination. Keep these ANDed with audience, block
      // and follow conditions, and retain the full card policy below.
      const handle = input.author ?? parsedSearch?.fromUsername;
      if (handle) and.push({ author: { username: handle } });
      if (input.from || input.to) {
        where.createdAt = {
          ...(input.from ? { gte: new Date(input.from) } : {}),
          ...(input.to ? { lte: new Date(input.to) } : {}),
        };
      }

      if (input.repliesByAuthorId) {
        where.parentId = { not: null };
        where.authorId = input.repliesByAuthorId;
      } else if (input.likedById) {
        where.likes = { some: { userId: input.likedById, ...interactionWhere(currentUserId) } };
      } else if (input.repostedById) {
        where.reposts = { some: { userId: input.repostedById, ...interactionWhere(currentUserId) } };
      } else if (input.bookmarkedOnly) {
        where.bookmarks = { some: { userId: currentUserId, ...(input.collectionId ? { collectionId: input.collectionId } : {}) } };
      } else if (!isSearch && !input.scheduledOnly) {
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

      const anchor = await readPostCursor(ctx.db, currentUserId, input.cursor, input.scheduledOnly);
      // Do not rank using raw reply counts: those include private replies.
      const orderBy = input.sort === "top" && !following
        ? [{ likes: { _count: "desc" as const } }, ...newestFirst]
        : newestFirst;

      if (isSearch) {
        // Scan newest-first in batches until a page of matches is filled
        // or the scan budget runs out; the cursor always advances past
        // scanned rows, so "load more" continues the scan instead of
        // repeating it. Privacy/safety filters are already in `where`.
        const parsed = parsedSearch ?? parseSearchQuery("");
        const matched: PostRecord[] = [];
        let cursor = anchor;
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
          matched.push(...(await visiblePostCards(ctx.db, hits, currentUserId, exclusions, input.scheduledOnly)));
          if (exhausted) break;
        }
        const page = matched.slice(0, input.limit);
        return {
          items: page.map((post: PostRecord) => serializePost(post, currentUserId)),
          nextCursor: matched.length > input.limit
            ? (page.at(-1)?.id ?? null)
            : postCursor(currentUserId, exhausted ? null : lastScannedId, page),
        };
      }

      const posts = await ctx.db.post.findMany({
        where,
        include: postInclude(currentUserId),
        orderBy,
        take: input.limit + 1,
        ...(anchor ? { cursor: { id: anchor }, skip: 1 } : {}),
      });

      const recommended = (input.sort === "recommended" || input.sort === "discovery") && !input.following && !input.authorId &&
        !input.likedById && !input.bookmarkedOnly && !input.repliesByAuthorId && !input.pinnedOnly &&
        !input.repostedById && !input.scheduledOnly;
      const livePrefs = recommended && process.env.FOR_YOU_PREFERENCES_ENABLED === "true";
      const [cards, prefs] = await Promise.all([
        visiblePostCards(ctx.db, posts.filter(matchesFilters), currentUserId, exclusions, input.scheduledOnly, recommended, livePrefs),
        livePrefs ? readFeedPreferences(ctx.db, currentUserId).catch(() => {
          // Preference rows/revisions are private; fail closed rather than returning an unfiltered feed.
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        }) : undefined,
      ]);
      const visible = prefs ? cards.filter(row => acceptsDiscoveryLanguage(row, prefs)) : cards;
      const hasMore = posts.length > input.limit;
      // Do not rank the lookahead or compute the cursor from display order:
      // each chronological slice is consumed once, even if likes change.
      let page = visible.slice(0, input.limit);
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
        const followingIds = new Set<string>(exclusions.followingIds);
        const followedTags = new Set(followed.map(({ tag }) => tag));
        const matched = new Set([...selectedBase, ...selectedExtra].map(({ slug }) => slug));
        const plan = input.sort === "discovery" || prefs?.less.length || prefs?.more.length
          ? discoveryPlan(page, { now, viewer: currentUserId, following: followingIds, tags: followedTags,
              interests: matched, signals, prefs }) : null;
        page = rankFeed(page, {
          mode: "recommended", now, followingIds, followedTags, interests: matched, signals,
          preferenceDeltas: plan?.choices,
        });
        if (input.sort === "discovery" && plan?.candidates.size && page.length >= 5) {
          const small = await publicSmallCreators(ctx.db, [...plan.candidates.values()], now, currentUserId);
          page = surfaceSmallCreators(page, plan.candidates, small);
        }
      }

      return {
        items: page.map((post: PostRecord) => serializePost(post, currentUserId)),
        // Filtering can empty/shorten the page; the cursor must still
        // advance past the scanned window or older posts strand.
        nextCursor: postCursor(currentUserId, nextFeedCursor({
          scannedIds: posts.map((post: PostRecord) => post.id),
          visibleIds: visible.map((post: PostRecord) => post.id),
          limit: input.limit,
          hasMore,
        }), page),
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
      const visible = await filterPostsByVisibility(ctx.db, unmuted, viewerId, { exclusions, requirePreview: true });
      return rankTrendingTags(visible.filter((post) => post._social?.visibility === "public")
        .map((post) => ({ authorId: post.authorId, content: plainTextSnippet(post.content) })))
        .slice(0, input?.limit ?? 8);
    }),

  byId: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await ctx.db.post.findUnique({
        where: { id: input.id },
        include: { ...postInclude(currentUserId), parent: { include: postInclude(currentUserId) } },
      });

      if (!post || !isPostVisible(post)) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      // Opening the detail view must not reveal a quote that the feed
      // redacted, or a reply outside this viewer's audience.
      // Resolve both cards together: the parent is not an implicit preview
      // grant. A disappearing/changed reply must never promote its parent
      // to the requested result, even if the parent is independently public.
      const { parent, ...requested } = post;
      const cards = await visiblePostCards(ctx.db, parent ? [requested, parent] : [requested], currentUserId);
      const visiblePost = cards.find(card => card.id === input.id);
      const visibleParent = cards.find(card => card.id === post.parentId);
      if (!visiblePost || (post.parentId && !visibleParent)) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      let viewCount = post.viewCount ?? 0;
      if (post.authorId !== currentUserId) {
        const updated = await ctx.db.post.update({ where: { id: post.id }, data: { viewCount: { increment: 1 } }, select: { viewCount: true } });
        viewCount = updated.viewCount;
      }
      if (visibleParent) {
        // Replies are one level deep. Resolve the specific card by ID even
        // outside the parent's first 500 replies. Don't count a parent view,
        // request all siblings, or expose a composer for nested replies.
        const reply = {
          ...visiblePost,
          _parentAuthorId: visibleParent.authorId,
          _isAskReply: isAskQuestion(visibleParent),
          _isBestReply: visibleParent._social?.bestReplyId === visiblePost.id,
        };
        return {
          post: { ...serializePost(reply, currentUserId), viewCount },
          parent: serializePost(visibleParent, currentUserId),
          replies: [],
        };
      }
      const replyRows = await ctx.db.post.findMany({
        where: { parentId: post.id, ...VISIBLE_POST_WHERE },
        include: postInclude(currentUserId),
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        // Bounded: a viral thread must not turn one byId into an
        // unbounded include-heavy scan. Oldest-first keeps the thread
        // readable. Counts are always viewer-specific and bounded.
        take: 500,
      });
      const visibleReplies = await visiblePostCards(ctx.db, replyRows, currentUserId);
      // Pinned best reply first, the rest chronological.
      const bestReplyId = visiblePost._social?.bestReplyId ?? null;
      const replies = visibleReplies
        .map((reply: any) => ({ ...reply, _parentAuthorId: post.authorId, _isAskReply: isAskQuestion(visiblePost), _isBestReply: reply.id === bestReplyId }))
        .sort((a: any, b: any) => Number(b.id === bestReplyId) - Number(a.id === bestReplyId));

      return {
        post: { ...serializePost(visiblePost, currentUserId), viewCount },
        parent: null,
        replies: replies.map((reply: PostRecord) => serializePost(reply, currentUserId)),
      };
    }),

  replyImagesAvailable: protectedProcedure.query(() => replyImagesAvailable()),

  // POST-only and uncached. A detail card contains only the existence bit.
  readReplyImage: protectedProcedure
    .input(z.strictObject({ id: z.string().min(1).max(256), viewerId: z.string().min(1).max(256) }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.session.user.id !== input.viewerId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "post.replyMediaMissing" });
      }
      return readReplyImage(ctx.db, ctx.session.user.id, input.id);
    }),

  create: protectedProcedure
    .input(
      z.object({
        content: postContentSchema,
        attempt: publicationAttempt.optional(),
        replyImage: replyImageSchema.optional(),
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
        meta: z.union([publishPostMetaSchema, z.strictObject({ visibility: z.literal("inherit") })]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const authorId = ctx.session.user.id;
      const parentId = input.parentId ?? null;
      const meta = input.meta ?? (parentId ? { visibility: "inherit" as const } : null);
      if (!meta || Boolean(parentId) !== (meta.visibility === "inherit")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an audience for posts; replies inherit their audience" });
      }

      const publication = meta.visibility === "inherit" ? inheritedReplyMeta : meta;
      assertPublishableLabel({ content: input.content, contentWarning: "contentWarning" in publication ? publication.contentWarning : null });
      const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
      if (scheduledAt && scheduledAt.getTime() <= Date.now()) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Scheduled time must be in the future" });
      }
      if (input.replyImage && (!parentId || input.attempt || input.quotedPostId || scheduledAt || input.pollOptions ||
          input.imageUrl || input.imageAlt || input.linkImage || input.linkTitle || input.linkDescription || input.linkUrl)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "composer.replyMediaInvalid" });
      }
      const media = input.replyImage && parentId ? await prepareReplyImage(input.replyImage, authorId, parentId) : null;
      const receipt = publishReceipt(authorId, input);
      if (receipt) {
        const prior = await replayPublication(ctx.db, receipt);
        if (prior) return prior;
      }
      // Target authorization, list ownership and both writes are a single
      // operation. A missing table or a failed policy write rolls back the post.
      const write = () => ctx.db.$transaction(async (tx) => {
        if (media) await assertActiveMediaUser(tx, authorId);
        await assertOwnedPostAudience(tx, authorId, publication, input);
        for (const [kind, id] of [["reply", parentId], ["quote", input.quotedPostId]] as const) {
          if (!id) continue;
          const target = await tx.post.findUnique({
            where: { id },
            select: { id: true, parentId: true, authorId: true, deletedAt: true, moderation: { select: { postId: true } } },
          });
          if (!target || !isPostVisible(target)) {
            throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
          }
          const refusal = await checkPostPolicy(tx, { postId: id, authorId: target.authorId, viewerId: authorId, kind });
          if (refusal) throw new TRPCError({ code: "FORBIDDEN", message: refusal });
          if (kind === "reply" && target.parentId) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Replies can only be added to a top-level post" });
          }
        }
        const created = await tx.post.create({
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
          // No other transaction can interact with this uncommitted row. Read
          // only data that can already exist (the author and any nested poll).
          // Receipt replays and all subsequent reads still run live visibility.
          include: {
            author: { select: authorSelect },
            ...(input.pollOptions?.length ? {
              pollOptions: { orderBy: { position: "asc" as const }, select: { id: true, label: true } },
            } : {}),
          },
        });
        const social = await tx.postMetaSocial.create({
          data: { postId: created.id, authorId, ...publication },
          select: postMetaFields,
        });
        if (media && parentId) {
          const sealed = sealReplyImage(media, { id: created.id, parentId, authorId });
          await tx.privateReplyMedia.create({ data: { postId: created.id, sealed }, select: { postId: true } });
        }
        if (receipt) {
          await tx.postPublishReceipt.create({ data: { ...receipt, postId: created.id } });
        }
        return {
          ...created, _count: { likes: 0, replies: 0, reposts: 0, quotes: 0 },
          likes: [], bookmarks: [], reposts: [],
          _social: serializePostMeta(social), privateReplyMedia: media ? { postId: created.id } : null,
        };
      }, { isolationLevel: "RepeatableRead" });
      let post;
      try {
        post = await write();
      } catch (error) {
        // A concurrent winner commits the receipt with the policy and post.
        // Our losing transaction rolled back; only the winner dispatches.
        if (receipt && isUniqueViolation(error)) {
          const prior = await replayPublication(ctx.db, receipt);
          if (prior) return prior;
        }
        throw error;
      }
      // A future-scheduled post must not notify yet: the notification
      // payload carries the content, so REPLY/QUOTE/MENTION would leak
      // an unpublished post. The worker (publishDuePosts) or publishNow
      // sends them when the post actually goes live.
      if (post.scheduledAt === null) {
        await notifyPostPublished(ctx.db, {
          id: post.id,
          authorId,
          content: input.content,
          parentId,
          quotedPostId: input.quotedPostId,
        }).catch(() => {
          // A committed write is not a failed publish. Retrying it creates duplicates.
          console.warn("Post notification dispatch failed");
        });
      }

      return serializePost(post, ctx.session.user.id);
    }),

  update: protectedProcedure
    .input(z.object({ id: z.string().min(1), content: postContentSchema }))
    .mutation(async ({ ctx, input }) => {
      const authorId = ctx.session.user.id;
      assertPublishableLabel(input);
      // The old text, history, edit and response must share a snapshot. If
      // another editor wins, never silently reapply stale text on top of it.
      try {
        return await ctx.db.$transaction(async tx => {
          const before = await requireOwnPost({ db: tx, session: ctx.session }, input.id, "edit");
          // now() is the start of the transaction, not the revision order.
          const editedAt = new Date(Math.max(Date.now(), (before.editedAt?.getTime() ?? 0) + 1));
          const post = await tx.post.update({
            where: { id: input.id, authorId, ...VISIBLE_POST_WHERE },
            data: { content: input.content, editedAt },
            include: postInclude(authorId),
          });
          if (before.content !== input.content) {
            await tx.postEditHistory.create({
              data: { postId: input.id, content: before.content, createdAt: editedAt },
            });
          }
          // Editing one's own post does not grant renewed access to a quote.
          const [visible] = await visiblePostCards(tx, [post], authorId, undefined, true);
          if (!visible) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
          return serializePost(visible, authorId);
        }, { isolationLevel: "RepeatableRead" });
      } catch (error) {
        if ((error as { code?: string })?.code === "P2034") throw new TRPCError({ code: "CONFLICT" });
        throw error;
      }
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
      const moved = await ctx.db.post.updateMany({
        where: { id: input.id, authorId: ctx.session.user.id, deletedAt: null },
        data: { deletedAt, pinnedAt: null },
      });
      if (moved.count !== 1) throw new TRPCError({ code: "CONFLICT" });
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
      // Compare the exact trash cycle, not just whether the post is in trash.
      const restored = await ctx.db.post.updateMany({
        where: { id: input.id, authorId: ctx.session.user.id, deletedAt: post.deletedAt },
        data: { deletedAt: null },
      });
      if (restored.count !== 1) throw new TRPCError({ code: "CONFLICT" });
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
      // A restore between the ownership read and this write must win.
      const removed = await ctx.db.post.deleteMany({
        where: { id: input.id, authorId: ctx.session.user.id, deletedAt: post.deletedAt },
      });
      if (removed.count !== 1) throw new TRPCError({ code: "CONFLICT" });
      return { id: input.id, deleted: true };
    }),

  toggleLike: protectedProcedure
    .input(z.object({ id: z.string().min(1), liked: z.boolean().optional() }))
    .mutation(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await requireVisiblePost(ctx, input.id, { id: true, authorId: true });

      // Updated clients submit the intended state. A duplicate request or lost
      // acknowledgement cannot invert it. Old clients retain toggle semantics.
      const remove = input.liked !== undefined ? !input.liked : Boolean(await ctx.db.like.findUnique({
        where: { userId_postId: { userId: currentUserId, postId: post.id } },
        select: { userId: true },
      }));

      // Race-safe toggle: a concurrent request may flip the row between
      // the read above and the write. deleteMany reports whether *we*
      // removed it; a P2002 on create means the other request already
      // liked — the end state holds, so answer liked instead of 500,
      // and only the request that actually created the row notifies.
      const countLikes = async () => ctx.db.like.count({
        where: { postId: post.id, ...interactionWhere(currentUserId) },
      });
      if (remove) {
        await ctx.db.like.deleteMany({
          where: { userId: currentUserId, postId: post.id },
        });
        return { liked: false, likeCount: await countLikes() };
      }
      try {
        await ctx.db.like.create({
          data: { userId: currentUserId, postId: post.id },
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        return { liked: true, likeCount: await countLikes() };
      }

      // Both depend on the committed like, not on each other. Keep delivery
      // inside the request lifetime even if counting fails first.
      const [delivery, total] = await Promise.allSettled([
        notify(ctx.db, {
          recipientIds: [post.authorId],
          actorId: currentUserId,
          type: "LIKE",
          postId: post.id,
        }),
        countLikes(),
      ]);
      if (delivery.status === "rejected" && !isUniqueViolation(delivery.reason)) throw delivery.reason;
      if (total.status === "rejected") throw total.reason;
      return { liked: true, likeCount: total.value };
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
      const authorId = ctx.session.user.id;
      return ctx.db.$transaction(async tx => {
        // Lock the profile, not just existing pins: two first pins would
        // otherwise clear an empty set and both commit on different posts.
        await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${authorId} FOR NO KEY UPDATE`;
        const post = await requireOwnPost({ db: tx, session: ctx.session }, input.id, "pin");
        if (post.parentId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only top-level posts can be pinned" });
        }
        const pinned = !post.pinnedAt;
        if (pinned) {
          await tx.post.updateMany({
            where: { authorId, pinnedAt: { not: null } },
            data: { pinnedAt: null },
          });
        }
        const changed = await tx.post.updateMany({
          where: { id: post.id, authorId, ...VISIBLE_POST_WHERE },
          data: { pinnedAt: pinned ? new Date() : null },
        });
        if (changed.count !== 1) throw new TRPCError({ code: "CONFLICT" });
        return { pinned };
      }, { isolationLevel: "ReadCommitted" });
    }),

  // New clients send the intended state: retrying a lost undo response
  // must not recreate a repost. Preserve legacy toggle callers.
  toggleRepost: protectedProcedure.input(z.object({ id: z.string().min(1), reposted: z.boolean().optional() })).mutation(async ({ ctx, input }) => {
    const post = await requireVisiblePost(ctx, input.id, { id: true, authorId: true });
    const existing = await ctx.db.repost.findUnique({ where: { userId_postId: { userId: ctx.session.user.id, postId: post.id } } });
    const reposted = input.reposted ?? !existing;
    if (!reposted) {
      await ctx.db.repost.deleteMany({ where: { userId: ctx.session.user.id, postId: post.id } });
    } else if (!existing) {
      try {
        await ctx.db.repost.create({ data: { userId: ctx.session.user.id, postId: post.id } });
        await notify(ctx.db, { recipientIds: [post.authorId], actorId: ctx.session.user.id, type: "REPOST", postId: post.id });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    const repostCount = await ctx.db.repost.count({ where: { postId: post.id, ...interactionWhere(ctx.session.user.id) } });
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
    // A public current version does not make earlier private versions public.
    const post = await requireVisiblePost(ctx, input.id, { id: true, authorId: true });
    if (post.authorId !== ctx.session.user.id) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
    }
    const rows = await ctx.db.postEditHistory.findMany({ where: { postId: input.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20 });
    return rows.map((row: any) => ({ id: row.id, content: row.content, createdAt: row.createdAt.toISOString() }));
  }),

  likers: protectedProcedure.input(z.object({ id: z.string().min(1), limit: z.number().int().min(1).max(50).default(30) })).query(async ({ ctx, input }) => {
    await requireVisiblePost(ctx, input.id, { id: true });
    const rows = await ctx.db.like.findMany({
      where: { postId: input.id, ...interactionWhere(ctx.session.user.id) },
      select: { user: { select: { id: true, name: true, username: true, image: true } } },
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
    return rows.map((row: any) => ({ id: row.user.id, name: row.user.name, username: row.user.username, image: row.user.image, isSelf: row.user.id === ctx.session.user.id, isFollowing: followingIds.has(row.user.id) }));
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
        scheduledAt: null,
        AND: [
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
    const visible = await filterPostsByVisibility(ctx.db, matches, viewerId, { exclusions });
    return { count: visible.length };
  }),

  cancelScheduled: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    // A stale schedule card must not delete an already-published post.
    const result = await ctx.db.post.deleteMany({
      where: { id: input.id, authorId: ctx.session.user.id, scheduledAt: { not: null }, ...VISIBLE_POST_WHERE },
    });
    if (result.count !== 1) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
    return { cancelled: true };
  }),
  publishNow: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    await requireOwnPost(ctx, input.id, "publish");
    // Claim exactly once (worker publishDuePosts may race this): only
    // the winner bumps createdAt and sends the deferred REPLY/QUOTE/
    // MENTION notifications; a repeat call is a no-op success.
    const claimed = await ctx.db.post.updateMany({
      where: { id: input.id, authorId: ctx.session.user.id, scheduledAt: { not: null }, ...VISIBLE_POST_WHERE },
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
    const visible = await visiblePostCards(ctx.db, posts, viewerId, exclusions);
    const eligible = visible.filter((post) => post._social?.visibility === "public" &&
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
        scheduledAt: null,
        AND: [{ OR: [{ author: { isPrivate: false } }, { authorId: currentUserId }, { authorId: { in: exclusions.followingIds } }] }],
        ...(exclusions.authorIds.length ? { authorId: { notIn: exclusions.authorIds } } : {}),
        ...(exclusions.hiddenPostIds.length ? { id: { notIn: exclusions.hiddenPostIds } } : {}),
      },
      select: { id: true, authorId: true, content: true }, take: 300, orderBy: newestFirst,
    });
    const unmuted = recent.filter((post) => !containsMutedWord(post.content, exclusions.mutedWords));
    const visible = await filterPostsByVisibility(ctx.db, unmuted, currentUserId, { exclusions, requirePreview: true });
    const tags = new Set<string>();
    for (const row of visible) for (const tag of parseHashtags(plainTextSnippet(row.content))) if (foldSearchText(tag).startsWith(q)) tags.add(tag);
    return { users, hashtags: [...tags].slice(0, 6) };
  }),
});
