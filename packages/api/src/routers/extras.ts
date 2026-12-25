import { randomBytes } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { peopleCards, personSelect } from "../lib/people-privacy";
import { protectedProcedure, router } from "../index";
import {
  aggregateWrapped,
  bucketByDay,
  groupSharedInterests,
  groupStories,
  INTEREST_SLUGS,
  isEmptyCustomFeed,
  matchesCustomFeed,
  MAX_INTERESTS,
  normalizeCustomFeedDef,
  normalizeTags,
  rankPeople,
  slugsInText,
  validateInterestSlugs,
  type CustomFeedDef,
} from "../lib/extras";
import { buildPublicUrl, extractUploadKey, isOwnUploadKey, readS3Config } from "../lib/s3";
import { requireVisibleStory, visibleStoryMetas } from "../lib/story-access";
import { directoryRows, directorySchema, scope as spaceScope } from "../lib/space-hub";
import { isSpaceConversationVisible } from "../lib/chat";
import { containsMutedWord, viewerExclusions } from "../lib/features";
import { filterPostsByVisibility, readablePostIds } from "../lib/social";
import { interactionWhere, visiblePostCards } from "../lib/post-cards";
import { postCursor, readPostCursor } from "../lib/post-cursor";
import { VISIBLE_POST_WHERE, isPostVisible } from "../lib/post-visibility";
import { parseHashtags, plainTextSnippet } from "../lib/text";

// Extras: stories, notes, events, interests + Common Ground, discover,
// custom feeds, boards/moments, co-authors, local feed, music status,
// wrapped, creator stats, bookmark tags/sharing and spaces.
//
// The DB models for these features land alongside this router, so ctx.db is
// used as `any` here; every query sticks to the agreed model/field names.
// Post DTOs intentionally match post.list's shape (copied mapper below —
// post.ts does not export it) so the web PostCard can render them as-is.

const DAY_MS = 24 * 60 * 60 * 1000;
const urlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^https?:\/\/\S+$/i.test(v), "Enter a full URL starting with https://");
const limitSchema = z.number().int().min(1).max(50).default(20);

const authorSelect = { id: true, name: true, username: true, image: true, isPrivate: true } as const;
const userSelect = { id: true, name: true, username: true, image: true } as const;

function serializePost(post: any, currentUserId: string) {
  const pollOptions = (post.pollOptions ?? []).map((option: any) => ({
    id: option.id,
    label: option.label,
    votes: option._count?.votes ?? option.votes?.length ?? 0,
  }));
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
    quotedPost: post.quotedPost && isPostVisible(post.quotedPost)
      ? {
          id: post.quotedPost.id,
          content: post.quotedPost.content,
          createdAt: post.quotedPost.createdAt.toISOString(),
          author: post.quotedPost.author,
          imageUrl: post.quotedPost.imageUrl ?? null,
          imageAlt: post.quotedPost.imageAlt ?? null,
        }
      : null,
    poll: pollOptions.length
      ? {
          endsAt: post.pollEndsAt?.toISOString() ?? null,
          totalVotes: pollTotal,
          myOptionId: post.pollVotes?.[0]?.optionId ?? null,
          options: pollOptions.map((o: any) => ({
            ...o,
            percent: pollTotal <= 0 ? 0 : Math.round((o.votes / pollTotal) * 100),
          })),
        }
      : null,
    author: post.author,
    likeCount: post._count.likes,
    replyCount: post._count.replies,
    repostCount: post._count.reposts ?? 0,
    quoteCount: post._count.quotes ?? 0,
    likedByMe: post.likes.some((like: any) => like.userId === currentUserId),
    bookmarkedByMe: post.bookmarks.some((bookmark: any) => bookmark.userId === currentUserId),
    repostedByMe: (post.reposts ?? []).some((repost: any) => repost.userId === currentUserId),
    bookmarkNote: post.bookmarks.find((b: any) => b.userId === currentUserId)?.note ?? null,
    bookmarkCollectionId:
      post.bookmarks.find((b: any) => b.userId === currentUserId)?.collectionId ?? null,
    hashtags: parseHashtags(post.content),
    social: post._social ?? null,
  };
}

function postInclude(currentUserId: string) {
  return {
    author: { select: authorSelect },
    moderation: { select: { postId: true } },
    quotedPost: {
      select: { id: true, authorId: true, content: true, createdAt: true, imageUrl: true, imageAlt: true, deletedAt: true, moderation: { select: { postId: true } }, author: { select: authorSelect } },
    },
    pollOptions: { orderBy: { position: "asc" }, include: { _count: { select: { votes: { where: interactionWhere(currentUserId) } } } } },
    pollVotes: { where: { userId: currentUserId }, select: { optionId: true } },
    _count: { select: { likes: { where: interactionWhere(currentUserId) }, replies: { where: VISIBLE_POST_WHERE }, reposts: { where: interactionWhere(currentUserId) }, quotes: { where: VISIBLE_POST_WHERE } } },
    likes: { where: { userId: currentUserId }, select: { userId: true } },
    reposts: { where: { userId: currentUserId }, select: { userId: true } },
    bookmarks: { where: { userId: currentUserId }, select: { userId: true, note: true, collectionId: true } },
  } as const;
}

type Exclusions = Awaited<ReturnType<typeof viewerExclusions>>;

/** Base visibility filter shared by feed-like queries (mirrors post.list). */
function visiblePostWhere(me: string, exclusions: Exclusions): Record<string, unknown> {
  const where: Record<string, unknown> = {
    ...VISIBLE_POST_WHERE,
    parentId: null,
    scheduledAt: null,
    AND: [
      {
        OR: [
          { author: { isPrivate: false } },
          { authorId: me },
          ...(exclusions.followingIds.length ? [{ authorId: { in: exclusions.followingIds } }] : []),
        ],
      },
    ],
  };
  if (exclusions.authorIds.length) where.authorId = { notIn: exclusions.authorIds };
  if (exclusions.hiddenPostIds.length) where.id = { notIn: exclusions.hiddenPostIds };
  return where;
}

async function postPage(
  db: any,
  me: string,
  exclusions: Exclusions,
  where: Record<string, unknown>,
  cursor: string | null | undefined,
  limit: number,
  keep?: (post: any) => boolean,
) {
  const anchor = await readPostCursor(db, me, cursor);
  const rows = await db.post.findMany({
    where,
    include: postInclude(me),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(anchor ? { cursor: { id: anchor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const candidates = (hasMore ? rows.slice(0, limit) : rows).filter(
    (post: any) =>
      (post.authorId === me || !containsMutedWord(post.content, exclusions.mutedWords)) &&
      (!keep || keep(post)),
  );
  // Etap 3/5: friends/close-friends/list/only-me posts must not leak
  // through custom/discover/local feeds (same gate as post.list).
  const page = await visiblePostCards(db, candidates, me, exclusions);
  return {
    items: page.map((post: any) => serializePost(post, me)),
    // Cursor follows the raw page, so JS-side filtering (exact hashtags,
    // muted words) can shorten a page but never loops or skips posts.
    nextCursor: postCursor(me, hasMore ? (rows[limit - 1]?.id ?? null) : null, page),
  };
}

async function requirePostAccess(db: any, viewerId: string, postId: string) {
  if (!(await readablePostIds(db, viewerId, [postId])).has(postId)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
  }
}

async function usersById(db: any, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, any>();
  const users = await db.user.findMany({ where: { id: { in: unique } }, select: userSelect });
  return new Map(users.map((user: any) => [user.id, user]));
}

async function myInterestSlugs(db: any, me: string): Promise<string[]> {
  const rows = await db.userInterest.findMany({ where: { userId: me }, select: { slug: true } });
  const owned = new Set(rows.map((row: any) => row.slug));
  return INTEREST_SLUGS.filter((slug) => owned.has(slug));
}

function shareToken() {
  return randomBytes(18).toString("base64url");
}

function eventDTO(event: any, organizer: any, rsvps: any[], me: string) {
  const going = rsvps.filter((r) => r.status === "going").length;
  const interested = rsvps.filter((r) => r.status === "interested").length;
  return {
    id: event.id,
    title: event.title,
    description: event.description ?? null,
    location: event.location ?? null,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt?.toISOString() ?? null,
    imageUrl: event.imageUrl ?? null,
    organizer: organizer ?? { id: event.organizerId, name: "", username: null, image: null },
    rsvpCount: going + interested,
    goingCount: going,
    interestedCount: interested,
    myRsvp: rsvps.find((r) => r.userId === me)?.status ?? null,
    createdAt: event.createdAt.toISOString(),
  };
}

async function eventsWithRsvps(db: any, events: any[], me: string) {
  if (!events.length) return [];
  const [organizers, rsvps] = await Promise.all([
    usersById(db, events.map((e) => e.organizerId)),
    db.eventRsvp.findMany({
      where: { eventId: { in: events.map((e) => e.id) } },
      select: { eventId: true, userId: true, status: true },
    }),
  ]);
  return events.map((event) =>
    eventDTO(
      event,
      organizers.get(event.organizerId),
      rsvps.filter((r: any) => r.eventId === event.id),
      me,
    ),
  );
}

function customFeedDTO(feed: any) {
  return {
    id: feed.id,
    name: feed.name,
    hashtags: feed.hashtags ?? [],
    words: feed.words ?? [],
    authorIds: feed.authorIds ?? [],
    shareToken: feed.shareToken ?? null,
    createdAt: feed.createdAt.toISOString(),
  };
}

async function customFeedPostsPage(
  db: any,
  me: string,
  def: CustomFeedDef,
  cursor: string | null | undefined,
  limit: number,
) {
  const exclusions = await viewerExclusions(db, me);
  const where = visiblePostWhere(me, exclusions);
  const criteria: unknown[] = [];
  if (def.authorIds.length) criteria.push({ authorId: { in: def.authorIds } });
  for (const tag of def.hashtags) {
    criteria.push({ content: { contains: `#${tag}`, mode: "insensitive" } });
  }
  for (const word of def.words) {
    criteria.push({ content: { contains: word, mode: "insensitive" } });
  }
  where.AND = [...(where.AND as unknown[]), { OR: criteria }];
  return postPage(db, me, exclusions, where, cursor, limit, (post) =>
    matchesCustomFeed(post, def),
  );
}

// Keep the directory count and the bounded detail query on the same
// membership policy. Space ownership is not conversation membership.
function visibleSpaceConversations(userId: string) {
  return {
    type: { in: ["group", "channel"] },
    OR: [
      { type: "channel", isPublic: true },
      { participants: { some: { userId, status: "active" } } },
    ],
  };
}

// Both permissions are required: owning a Space alone does not grant
// administrative control over a group attached to it.
function activeSpaceHost(userId: string) {
  return { userId, status: "active", role: { in: ["owner", "admin"] } };
}

export const extrasRouter = router({
  // -------------------------------------------------------------------------
  // Stories (24h)
  // -------------------------------------------------------------------------
  listStories: protectedProcedure.query(({ ctx }) => ctx.db.$transaction(async (db: any) => {
    const me = ctx.session.user.id;
    const follows = await db.follow.findMany({ where: { followerId: me }, select: { followingId: true } });
    const authorIds = [me, ...follows.map((row: any) => row.followingId)];
    const rows = await db.story.findMany({
      where: { userId: { in: authorIds }, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
    const visible = await visibleStoryMetas(db, me, rows, { surface: "feed" });
    const allowed = rows.filter((row: any) => visible.has(row.id));
    if (!allowed.length) return { items: [] };
    const [users, views] = await Promise.all([
      usersById(db, allowed.map((row: any) => row.userId)),
      db.storyView.findMany({
        where: { userId: me, storyId: { in: allowed.map((row: any) => row.id) } },
        select: { storyId: true },
      }),
    ]);
    const seen = new Set<string>(views.map((view: any) => view.storyId));
    const items = groupStories(allowed, me, seen).map((group) => ({
      user: users.get(group.userId) ?? { id: group.userId, name: "", username: null, image: null },
      stories: group.stories.map((story) => ({
        id: story.id,
        mediaUrl: story.mediaUrl ?? null,
        text: story.text ?? null,
        background: story.background ?? null,
        createdAt: story.createdAt.toISOString(),
        expiresAt: story.expiresAt.toISOString(),
        seen: story.seen,
        mine: story.mine,
      })),
    }));
    return { items };
  }, { isolationLevel: "RepeatableRead" })),

  createStory: protectedProcedure
    .input(
      z
        .object({
          mediaUrl: urlSchema.nullish(),
          text: z.string().trim().min(1).max(280).nullish(),
          background: z.string().trim().min(1).max(60).nullish(),
        })
        .refine((value) => Boolean(value.mediaUrl || value.text), {
          message: "Add a photo or some text to your story",
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const story = await db.story.create({
        data: {
          userId: ctx.session.user.id,
          mediaUrl: input.mediaUrl ?? null,
          text: input.text ?? null,
          background: input.background ?? null,
          expiresAt: new Date(Date.now() + DAY_MS),
        },
      });
      return {
        id: story.id,
        mediaUrl: story.mediaUrl ?? null,
        text: story.text ?? null,
        background: story.background ?? null,
        createdAt: story.createdAt.toISOString(),
        expiresAt: story.expiresAt.toISOString(),
        seen: true,
        mine: true,
      };
    }),

  viewStory: protectedProcedure
    .input(z.object({ storyId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const { story } = await requireVisibleStory(db, me, input.storyId);
      if (story.userId !== me) {
        await db.storyView.upsert({
          where: { storyId_userId: { storyId: story.id, userId: me } },
          create: { storyId: story.id, userId: me },
          update: {},
        });
      }
      return { seen: true };
    }),

  deleteStory: protectedProcedure
    .input(z.object({ storyId: z.string().min(1) }))
    .mutation(({ ctx, input }) => ctx.db.$transaction(async db => {
      const [story] = await db.$queryRaw<Array<{ id: string; userId: string; mediaUrl: string | null }>>`
        SELECT id, "userId", "mediaUrl" FROM "story" WHERE id = ${input.storyId} FOR UPDATE
      `;
      if (!story) throw new TRPCError({ code: "NOT_FOUND", message: "That story is gone" });
      if (story.userId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You can only delete your own stories" });
      }
      // No Story FK on these side tables. Commit removal (and the safe media
      // handoff) atomically; StoryView already cascades from the parent.
      await db.storyInteraction.deleteMany({ where: { storyId: story.id } });
      await db.storyMeta.deleteMany({ where: { storyId: story.id } });
      let key: string | null = null;
      try { key = extractUploadKey(story.mediaUrl); } catch { /* malformed legacy URLs are not storage keys */ }
      if (key && isOwnUploadKey(key, story.userId) && buildPublicUrl(readS3Config(), key) === story.mediaUrl) {
        await db.job.createMany({ data: [{ type: "s3-delete", payload: { key },
          dedupeKey: `s3-delete:${key}:story:${story.id}` }], skipDuplicates: true });
      }
      await db.story.delete({ where: { id: story.id } });
      return { id: story.id };
    }, { isolationLevel: "ReadCommitted" })),

  // -------------------------------------------------------------------------
  // Notes (24h status line)
  // -------------------------------------------------------------------------
  listNotes: protectedProcedure.query(async ({ ctx }) => {
    const db = ctx.db as any;
    const me = ctx.session.user.id;
    const exclusions = await viewerExclusions(db, me);
    const authorIds = [me, ...exclusions.followingIds].filter(
      (id) => id === me || !exclusions.authorIds.includes(id),
    );
    const rows = await db.note.findMany({
      where: { userId: { in: authorIds }, expiresAt: { gt: new Date() } },
      orderBy: { updatedAt: "desc" },
      take: 200,
    });
    const users = await usersById(db, rows.map((row: any) => row.userId));
    const items = rows
      .map((row: any) => ({
        user: users.get(row.userId) ?? { id: row.userId, name: "", username: null, image: null },
        text: row.text,
        expiresAt: row.expiresAt.toISOString(),
        mine: row.userId === me,
      }))
      .sort((a: any, b: any) => Number(b.mine) - Number(a.mine));
    return { items };
  }),

  setNote: protectedProcedure
    .input(z.object({ text: z.string().trim().max(120).nullish() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      if (!input.text) {
        await db.note.deleteMany({ where: { userId: me } });
        return { text: null, expiresAt: null };
      }
      const expiresAt = new Date(Date.now() + DAY_MS);
      const note = await db.note.upsert({
        where: { userId: me },
        create: { userId: me, text: input.text, expiresAt },
        update: { text: input.text, expiresAt },
      });
      return { text: note.text, expiresAt: note.expiresAt.toISOString() };
    }),

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------
  listEvents: protectedProcedure
    .input(z.object({ scope: z.enum(["upcoming", "mine", "all"]).default("upcoming") }).optional())
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const scope = input?.scope ?? "upcoming";
      const now = new Date();
      const where =
        scope === "mine"
          ? { organizerId: me }
          : scope === "all"
            ? { startsAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } }
            : { OR: [{ startsAt: { gte: now } }, { endsAt: { gte: now } }] };
      const events = await db.event.findMany({
        where,
        orderBy: scope === "mine" ? { startsAt: "desc" } : { startsAt: "asc" },
        take: 50,
      });
      return { items: await eventsWithRsvps(db, events, me) };
    }),

  createEvent: protectedProcedure
    .input(
      z
        .object({
          title: z.string().trim().min(1).max(120),
          description: z.string().trim().max(1000).nullish(),
          location: z.string().trim().max(200).nullish(),
          startsAt: z.string().datetime(),
          endsAt: z.string().datetime().nullish(),
          imageUrl: urlSchema.nullish(),
        })
        .refine((value) => !value.endsAt || new Date(value.endsAt) > new Date(value.startsAt), {
          message: "The event must end after it starts",
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const event = await db.event.create({
        data: {
          organizerId: me,
          title: input.title,
          description: input.description ?? null,
          location: input.location ?? null,
          startsAt: new Date(input.startsAt),
          endsAt: input.endsAt ? new Date(input.endsAt) : null,
          imageUrl: input.imageUrl ?? null,
        },
      });
      const [dto] = await eventsWithRsvps(db, [event], me);
      return dto;
    }),

  rsvp: protectedProcedure
    .input(
      z.object({
        eventId: z.string().min(1),
        status: z.enum(["going", "interested", "declined"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const event = await db.event.findUnique({ where: { id: input.eventId }, select: { id: true } });
      if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "That event does not exist" });
      await db.eventRsvp.upsert({
        where: { eventId_userId: { eventId: event.id, userId: me } },
        create: { eventId: event.id, userId: me, status: input.status },
        update: { status: input.status },
      });
      const rsvps = await db.eventRsvp.findMany({
        where: { eventId: event.id },
        select: { userId: true, status: true },
      });
      return {
        eventId: event.id,
        status: input.status,
        rsvpCount: rsvps.filter((r: any) => r.status !== "declined").length,
        goingCount: rsvps.filter((r: any) => r.status === "going").length,
        interestedCount: rsvps.filter((r: any) => r.status === "interested").length,
      };
    }),

  deleteEvent: protectedProcedure
    .input(z.object({ eventId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const event = await db.event.findUnique({
        where: { id: input.eventId },
        select: { id: true, organizerId: true },
      });
      if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "That event does not exist" });
      if (event.organizerId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the organizer can delete this event" });
      }
      await db.event.delete({ where: { id: event.id } });
      return { id: event.id };
    }),

  // -------------------------------------------------------------------------
  // Interests
  // -------------------------------------------------------------------------
  interestCatalog: protectedProcedure.query(() => ({ items: [...INTEREST_SLUGS] })),

  myInterests: protectedProcedure.query(async ({ ctx }) => ({
    slugs: await myInterestSlugs(ctx.db as any, ctx.session.user.id),
  })),

  setInterests: protectedProcedure
    .input(z.object({ slugs: z.array(z.string().trim().max(40)).max(MAX_INTERESTS) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const { slugs, invalid } = validateInterestSlugs(input.slugs);
      if (invalid.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Unknown interests: ${invalid.join(", ")}`,
        });
      }
      // UserInterest.slug references Interest.slug, so make sure the catalog
      // rows exist before linking (the catalog itself lives in lib/extras).
      for (const slug of slugs) {
        await db.interest.upsert({ where: { slug }, create: { slug }, update: {} });
      }
      await db.userInterest.deleteMany({ where: { userId: me } });
      if (slugs.length) {
        await db.userInterest.createMany({
          data: slugs.map((slug) => ({ userId: me, slug })),
        });
      }
      return { slugs };
    }),

  // -------------------------------------------------------------------------
  // Common Ground + Discover People
  // -------------------------------------------------------------------------
  commonGround: protectedProcedure.query(async ({ ctx }) => {
    const db = ctx.db as any;
    const me = ctx.session.user.id;
    const [mine, exclusions] = await Promise.all([
      myInterestSlugs(db, me),
      viewerExclusions(db, me),
    ]);
    if (!mine.length) {
      return { people: [], groups: [], events: [], discussions: [], interests: mine, needsInterests: true };
    }

    // People: candidates sharing at least one slug, then their full slug
    // lists so the score reflects their whole profile, not just the overlap.
    const overlapRows = await db.userInterest.findMany({
      where: { slug: { in: mine }, userId: { notIn: [me, ...exclusions.authorIds] } },
      select: { userId: true, slug: true },
      take: 2000,
    });
    const overlapCount = new Map<string, number>();
    for (const row of overlapRows) {
      overlapCount.set(row.userId, (overlapCount.get(row.userId) ?? 0) + 1);
    }
    const candidateIds = [...overlapCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 200)
      .map(([id]) => id);
    const [candidateSlugs, candidateUsers] = candidateIds.length
      ? await Promise.all([
          db.userInterest.findMany({
            where: { userId: { in: candidateIds } },
            select: { userId: true, slug: true },
          }),
          db.user.findMany({
            where: { id: { in: candidateIds } },
            select: personSelect,
          }),
        ])
      : [[], []];
    const slugsByUser = new Map<string, string[]>();
    for (const row of candidateSlugs) {
      const list = slugsByUser.get(row.userId) ?? [];
      list.push(row.slug);
      slugsByUser.set(row.userId, list);
    }
    const people = rankPeople<{ id: string; user: any; slugs: string[]; followerCount: number }>(
      mine,
      (await peopleCards(ctx.db, me, candidateUsers, { publicOnly: true })).map(user => ({
        id: user.id,
        user,
        slugs: slugsByUser.get(user.id) ?? [],
        followerCount: user.followerCount ?? 0,
      })),
      20,
    ).map((ranked) => ({
      user: ranked.user,
      shared: ranked.shared,
      score: ranked.score,
    }));

    // Groups/channels: public ones I'm not already in, matched by name/
    // description mentioning a slug or by members sharing interests.
    const conversations = await db.conversation.findMany({
      where: { type: { in: ["group", "channel"] }, isPublic: true, plaintextWritesClosed: false },
      select: { id: true, type: true, name: true, description: true, imageUrl: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    let groups: Array<Record<string, unknown>> = [];
    if (conversations.length) {
      const participants = await db.conversationParticipant.findMany({
        where: {
          conversationId: { in: conversations.map((c: any) => c.id) },
          status: "active",
        },
        select: { conversationId: true, userId: true },
        take: 5000,
      });
      const membersByConversation = new Map<string, string[]>();
      for (const row of participants) {
        const list = membersByConversation.get(row.conversationId) ?? [];
        list.push(row.userId);
        membersByConversation.set(row.conversationId, list);
      }
      const memberIds = [...new Set(participants.map((row: any) => row.userId))].filter(
        (id) => id !== me,
      );
      const memberInterestRows = memberIds.length
        ? await db.userInterest.findMany({
            where: { userId: { in: memberIds }, slug: { in: mine } },
            select: { userId: true, slug: true },
          })
        : [];
      const memberSlugs = new Map<string, string[]>();
      for (const row of memberInterestRows) {
        const list = memberSlugs.get(row.userId) ?? [];
        list.push(row.slug);
        memberSlugs.set(row.userId, list);
      }
      groups = conversations
        .filter((c: any) => !(membersByConversation.get(c.id) ?? []).includes(me))
        .map((c: any) => {
          const memberIdsHere = (membersByConversation.get(c.id) ?? []).filter((id) => id !== me);
          const fromMembers = groupSharedInterests(
            mine,
            memberIdsHere.map((id) => memberSlugs.get(id) ?? []),
          );
          const fromText = slugsInText(`${c.name ?? ""} ${c.description ?? ""}`, mine);
          const shared = INTEREST_SLUGS.filter(
            (slug) => fromMembers.shared.includes(slug) || fromText.includes(slug),
          );
          return {
            conversationId: c.id,
            type: c.type,
            name: c.name ?? null,
            description: c.description ?? null,
            imageUrl: c.imageUrl ?? null,
            memberCount: memberIdsHere.length,
            shared,
            score: fromMembers.score + fromText.length * 2,
          };
        })
        .filter((group: any) => group.shared.length > 0)
        .sort((a: any, b: any) => b.shared.length - a.shared.length || b.score - a.score)
        .slice(0, 10)
        .map(({ score: _score, ...group }: any) => group);
    }

    // Events: upcoming, matched by slug mentions in title/description/location.
    const upcoming = await db.event.findMany({
      where: { OR: [{ startsAt: { gte: new Date() } }, { endsAt: { gte: new Date() } }] },
      orderBy: { startsAt: "asc" },
      take: 100,
    });
    const matchedEvents = upcoming
      .map((event: any) => ({
        event,
        shared: slugsInText(
          `${event.title} ${event.description ?? ""} ${event.location ?? ""}`,
          mine,
        ),
      }))
      .filter((entry: any) => entry.shared.length > 0)
      .sort(
        (a: any, b: any) =>
          b.shared.length - a.shared.length ||
          a.event.startsAt.getTime() - b.event.startsAt.getTime(),
      )
      .slice(0, 10);
    const eventDTOs = await eventsWithRsvps(
      db,
      matchedEvents.map((entry: any) => entry.event),
      me,
    );
    const events = matchedEvents.map((entry: any, index: number) => ({
      event: eventDTOs[index],
      shared: entry.shared,
    }));

    // Discussions: hashtags equal to my slugs in recent public posts.
    const since = new Date(Date.now() - 30 * DAY_MS);
    const recent = await db.post.findMany({
      where: {
        ...VISIBLE_POST_WHERE,
        parentId: null,
        createdAt: { gte: since },
        author: { isPrivate: false },
        ...(exclusions.authorIds.length ? { authorId: { notIn: exclusions.authorIds } } : {}),
        OR: [
          ...mine.map((slug) => ({ content: { contains: `#${slug}`, mode: "insensitive" } })),
        ],
        scheduledAt: null,
      },
      select: { id: true, authorId: true, content: true },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    const tagCounts = new Map<string, number>();
    const readable = await filterPostsByVisibility<{ id: string; authorId: string; content: string }>(
      db, recent, me, { exclusions, requirePreview: true },
    );
    for (const post of readable) {
      if (post._social?.visibility !== "public") continue;
      for (const tag of parseHashtags(plainTextSnippet(post.content))) {
        if (mine.includes(tag)) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
    const discussions = [...tagCounts.entries()]
      .map(([tag, postCount]) => ({ tag, postCount, shared: [tag] }))
      .sort((a, b) => b.postCount - a.postCount || a.tag.localeCompare(b.tag))
      .slice(0, 10);

    return { people, groups, events, discussions, interests: mine, needsInterests: false };
  }),

  discoverPeople: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(50).default(20) }).optional())
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const limit = input?.limit ?? 20;
      const [mine, exclusions] = await Promise.all([
        myInterestSlugs(db, me),
        viewerExclusions(db, me),
      ]);

      let people: Array<{ user: any; shared: string[]; score: number }> = [];
      if (mine.length) {
        const overlapRows = await db.userInterest.findMany({
          where: { slug: { in: mine }, userId: { notIn: [me, ...exclusions.authorIds] } },
          select: { userId: true, slug: true },
          take: 2000,
        });
        const candidateIds = [...new Set(overlapRows.map((row: any) => row.userId))].slice(0, 200);
        if (candidateIds.length) {
          const [slugRows, users] = await Promise.all([
            db.userInterest.findMany({
              where: { userId: { in: candidateIds } },
              select: { userId: true, slug: true },
            }),
            db.user.findMany({
              where: { id: { in: candidateIds } },
              select: personSelect,
            }),
          ]);
          const slugsByUser = new Map<string, string[]>();
          for (const row of slugRows) {
            const list = slugsByUser.get(row.userId) ?? [];
            list.push(row.slug);
            slugsByUser.set(row.userId, list);
          }
          people = rankPeople<{ id: string; user: any; slugs: string[]; followerCount: number }>(
            mine,
            (await peopleCards(ctx.db, me, users, { publicOnly: true })).map(user => ({
              id: user.id,
              user,
              slugs: slugsByUser.get(user.id) ?? [],
              followerCount: user.followerCount ?? 0,
            })),
            limit,
          ).map((ranked) => ({
            user: ranked.user,
            shared: ranked.shared,
            score: ranked.score,
          }));
        }
      }

      // Fallback / fill: popular accounts (also the whole list when the user
      // has not picked interests yet), marked with an empty shared list.
      if (people.length < limit) {
        const listed = new Set(people.map((person) => person.user.id));
        const popular = await db.user.findMany({
          where: { id: { notIn: [me, ...exclusions.authorIds, ...listed] }, isPrivate: false },
          select: personSelect,
          orderBy: [{ followers: { _count: "desc" } }, { createdAt: "asc" }],
          take: (limit - people.length) * 3,
        });
        people = [
          ...people,
          ...(await peopleCards(ctx.db, me, popular, { publicOnly: true, limit: limit - people.length })).map(user => ({
            user,
            shared: [],
            score: 0,
          })),
        ];
      }
      return { people };
    }),

  // -------------------------------------------------------------------------
  // Custom feeds
  // -------------------------------------------------------------------------
  listCustomFeeds: protectedProcedure.query(async ({ ctx }) => {
    const db = ctx.db as any;
    const feeds = await db.customFeed.findMany({
      where: { userId: ctx.session.user.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return { items: feeds.map(customFeedDTO) };
  }),

  createCustomFeed: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(60),
        hashtags: z.array(z.string().trim().max(60)).max(20).default([]),
        words: z.array(z.string().trim().max(60)).max(20).default([]),
        authorIds: z.array(z.string().trim().min(1)).max(50).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const def = normalizeCustomFeedDef(input);
      if (isEmptyCustomFeed(def)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Add at least one hashtag, word or author to the feed",
        });
      }
      const feed = await db.customFeed.create({
        data: { userId: ctx.session.user.id, name: input.name, ...def },
      });
      return customFeedDTO(feed);
    }),

  deleteCustomFeed: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const feed = await db.customFeed.findUnique({
        where: { id: input.id },
        select: { id: true, userId: true },
      });
      if (!feed) throw new TRPCError({ code: "NOT_FOUND", message: "That feed does not exist" });
      if (feed.userId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You can only delete your own feeds" });
      }
      await db.customFeed.delete({ where: { id: feed.id } });
      return { id: feed.id };
    }),

  customFeedPosts: protectedProcedure
    .input(z.object({ id: z.string().min(1), cursor: z.string().nullish(), limit: limitSchema }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const feed = await db.customFeed.findUnique({ where: { id: input.id } });
      if (!feed || feed.userId !== me) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That feed does not exist" });
      }
      return customFeedPostsPage(db, me, normalizeCustomFeedDef(feed), input.cursor, input.limit);
    }),

  shareCustomFeed: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const feed = await db.customFeed.findUnique({
        where: { id: input.id },
        select: { id: true, userId: true, shareToken: true },
      });
      if (!feed) throw new TRPCError({ code: "NOT_FOUND", message: "That feed does not exist" });
      if (feed.userId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You can only share your own feeds" });
      }
      if (feed.shareToken) return { token: feed.shareToken };
      const token = shareToken();
      await db.customFeed.update({ where: { id: feed.id }, data: { shareToken: token } });
      return { token };
    }),

  getSharedCustomFeed: protectedProcedure
    .input(z.object({ token: z.string().min(1), cursor: z.string().nullish(), limit: limitSchema }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const feed = await db.customFeed.findUnique({ where: { shareToken: input.token } });
      if (!feed) throw new TRPCError({ code: "NOT_FOUND", message: "That shared feed does not exist" });
      const owners = await usersById(db, [feed.userId]);
      const page = await customFeedPostsPage(
        db,
        me,
        normalizeCustomFeedDef(feed),
        input.cursor,
        input.limit,
      );
      return {
        feed: {
          ...customFeedDTO(feed),
          owner: owners.get(feed.userId) ?? { id: feed.userId, name: "", username: null, image: null },
        },
        items: page.items,
        nextCursor: page.nextCursor,
      };
    }),

  // -------------------------------------------------------------------------
  // Boards & moments
  // -------------------------------------------------------------------------
  listBoards: protectedProcedure
    .input(z.object({ kind: z.enum(["board", "moment"]).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const boards = await db.board.findMany({
        where: { userId: ctx.session.user.id, ...(input?.kind ? { kind: input.kind } : {}) },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      const counts = boards.length
        ? await db.boardItem.groupBy({
            by: ["boardId"],
            where: { boardId: { in: boards.map((b: any) => b.id) } },
            _count: { boardId: true },
          })
        : [];
      const countByBoard = new Map(counts.map((row: any) => [row.boardId, row._count.boardId]));
      return {
        items: boards.map((board: any) => ({
          id: board.id,
          name: board.name,
          description: board.description ?? null,
          kind: board.kind,
          itemCount: countByBoard.get(board.id) ?? 0,
          createdAt: board.createdAt.toISOString(),
        })),
      };
    }),

  createBoard: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().transform((value) => value.normalize("NFC")).pipe(z.string().min(1).max(80)),
        description: z.string().trim().max(300).nullish(),
        kind: z.enum(["board", "moment"]).default("board"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const board = await db.board.create({
        data: {
          userId: ctx.session.user.id,
          name: input.name,
          description: input.description ?? null,
          kind: input.kind,
        },
      });
      return {
        id: board.id,
        name: board.name,
        description: board.description ?? null,
        kind: board.kind,
        itemCount: 0,
        createdAt: board.createdAt.toISOString(),
      };
    }),

  getBoard: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const board = await db.board.findUnique({ where: { id: input.id } });
      if (!board || board.userId !== me) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That board does not exist" });
      }
      const rows = await db.boardItem.findMany({
        where: { boardId: board.id },
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      const postIds = rows.map((row: any) => row.postId).filter(Boolean);
      const posts = postIds.length
        ? await db.post.findMany({ where: { id: { in: postIds }, ...VISIBLE_POST_WHERE }, include: postInclude(me) })
        : [];
      const visiblePosts = await visiblePostCards(db, posts, me);
      const postById = new Map(visiblePosts.map((post: any) => [post.id, serializePost(post, me)]));
      return {
        board: {
          id: board.id,
          name: board.name,
          description: board.description ?? null,
          kind: board.kind,
          itemCount: rows.length,
          createdAt: board.createdAt.toISOString(),
        },
        items: rows.map((row: any) => ({
          id: row.id,
          post: row.postId ? (postById.get(row.postId) ?? null) : null,
          imageUrl: row.imageUrl ?? null,
          note: row.note ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    }),

  addBoardItem: protectedProcedure
    .input(
      z
        .object({
          boardId: z.string().min(1),
          postId: z.string().min(1).nullish(),
          imageUrl: urlSchema.nullish(),
          note: z.string().trim().min(1).max(500).nullish(),
        })
        .refine((value) => Boolean(value.postId || value.imageUrl || value.note), {
          message: "Add a post, an image or a note",
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const board = await db.board.findUnique({
        where: { id: input.boardId },
        select: { id: true, userId: true },
      });
      if (!board || board.userId !== me) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That board does not exist" });
      }
      if (input.postId) await requirePostAccess(db, me, input.postId);
      const item = await db.boardItem.create({
        data: {
          boardId: board.id,
          postId: input.postId ?? null,
          imageUrl: input.imageUrl ?? null,
          note: input.note ?? null,
        },
      });
      return {
        id: item.id,
        postId: item.postId ?? null,
        imageUrl: item.imageUrl ?? null,
        note: item.note ?? null,
        createdAt: item.createdAt.toISOString(),
      };
    }),

  removeBoardItem: protectedProcedure
    .input(z.object({ itemId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const item = await db.boardItem.findUnique({
        where: { id: input.itemId },
        select: { id: true, boardId: true },
      });
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "That item does not exist" });
      const board = await db.board.findUnique({
        where: { id: item.boardId },
        select: { userId: true },
      });
      if (!board || board.userId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You can only edit your own boards" });
      }
      await db.boardItem.delete({ where: { id: item.id } });
      return { id: item.id };
    }),

  deleteBoard: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const board = await db.board.findUnique({
        where: { id: input.id },
        select: { id: true, userId: true },
      });
      if (!board) throw new TRPCError({ code: "NOT_FOUND", message: "That board does not exist" });
      if (board.userId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You can only delete your own boards" });
      }
      await db.board.delete({ where: { id: board.id } });
      return { id: board.id };
    }),

  // -------------------------------------------------------------------------
  // Post co-authors (collaborations). Statuses: invited | accepted | declined
  // -------------------------------------------------------------------------
  inviteCoAuthor: protectedProcedure
    .input(z.object({ postId: z.string().min(1), userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const post = await db.post.findUnique({
        where: { id: input.postId },
        select: { id: true, authorId: true, deletedAt: true, moderation: { select: { postId: true } } },
      });
      if (!post || !isPostVisible(post)) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      await requirePostAccess(db, me, input.postId);
      if (post.authorId !== me) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the post author can invite co-authors" });
      }
      if (input.userId === me) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You are already the author of this post" });
      }
      const target = await db.user.findUnique({ where: { id: input.userId }, select: { id: true } });
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
      await requirePostAccess(db, input.userId, input.postId);
      const existing = await db.postCollaborator.findUnique({
        where: { postId_userId: { postId: post.id, userId: input.userId } },
      });
      if (existing?.status === "accepted") {
        return { postId: post.id, userId: input.userId, status: "accepted" };
      }
      await db.postCollaborator.upsert({
        where: { postId_userId: { postId: post.id, userId: input.userId } },
        create: { postId: post.id, userId: input.userId, status: "invited" },
        update: { status: "invited" },
      });
      return { postId: post.id, userId: input.userId, status: "invited" };
    }),

  respondCoAuthor: protectedProcedure
    .input(z.object({ postId: z.string().min(1), accept: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      if (input.accept) await requirePostAccess(db, me, input.postId);
      const invite = await db.postCollaborator.findUnique({
        where: { postId_userId: { postId: input.postId, userId: me } },
      });
      if (!invite) {
        throw new TRPCError({ code: "NOT_FOUND", message: "You have no co-author invite for this post" });
      }
      const status = input.accept ? "accepted" : "declined";
      await db.postCollaborator.update({
        where: { postId_userId: { postId: input.postId, userId: me } },
        data: { status },
      });
      return { postId: input.postId, status };
    }),

  listCoAuthors: protectedProcedure
    .input(z.object({ postId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      await requirePostAccess(db, ctx.session.user.id, input.postId);
      const exclusions = await viewerExclusions(db, ctx.session.user.id);
      const rows = await db.postCollaborator.findMany({
        where: { postId: input.postId, userId: { notIn: exclusions.authorIds } },
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      const users = await usersById(db, rows.map((row: any) => row.userId));
      return {
        items: rows.map((row: any) => ({
          user: users.get(row.userId) ?? { id: row.userId, name: "", username: null, image: null },
          status: row.status,
        })),
      };
    }),

  // -------------------------------------------------------------------------
  // Local feed + music status
  // -------------------------------------------------------------------------
  setRegion: protectedProcedure
    .input(z.object({ region: z.string().trim().max(80).nullish() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const region = input.region ? input.region : null;
      await db.user.update({ where: { id: ctx.session.user.id }, data: { region } });
      return { region };
    }),

  localFeed: protectedProcedure
    .input(z.object({ cursor: z.string().nullish(), limit: limitSchema }).optional())
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const user = await db.user.findUnique({ where: { id: me }, select: { region: true } });
      const region = user?.region ?? null;
      if (!region) {
        return { items: [], nextCursor: null, needsRegion: true, region: null };
      }
      const exclusions = await viewerExclusions(db, me);
      const where = visiblePostWhere(me, exclusions);
      where.AND = [
        ...(where.AND as unknown[]),
        { author: { region: { equals: region, mode: "insensitive" } } },
      ];
      const page = await postPage(db, me, exclusions, where, input?.cursor, input?.limit ?? 20);
      return { ...page, needsRegion: false, region };
    }),

  setMusicStatus: protectedProcedure
    .input(z.object({ text: z.string().trim().max(120).nullish() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const musicStatus = input.text ? input.text : null;
      await db.user.update({ where: { id: ctx.session.user.id }, data: { musicStatus } });
      return { musicStatus };
    }),

  // -------------------------------------------------------------------------
  // Wrapped (year in review) + creator stats
  // -------------------------------------------------------------------------
  wrapped: protectedProcedure
    .input(
      z
        .object({ year: z.number().int().min(2020).max(2100).optional() })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const year = input?.year ?? new Date().getUTCFullYear();
      const range = {
        gte: new Date(Date.UTC(year, 0, 1)),
        lt: new Date(Date.UTC(year + 1, 0, 1)),
      };
      const [postRows, likeDates, likesGiven, likesReceived, followers, following, followersTotal, followingTotal, bookmarks, reposts] =
        await Promise.all([
          db.post.findMany({
            where: { authorId: me, createdAt: range, ...VISIBLE_POST_WHERE },
            select: {
              id: true,
              authorId: true,
              content: true,
              parentId: true,
              createdAt: true,
              imageUrl: true,
              _count: { select: { likes: true } },
            },
            take: 5000,
          }),
          db.like.findMany({
            where: { userId: me, createdAt: range },
            select: { createdAt: true },
            take: 5000,
          }),
          db.like.count({ where: { userId: me, createdAt: range } }),
          db.like.count({ where: { post: { authorId: me, ...VISIBLE_POST_WHERE }, createdAt: range } }),
          db.follow.count({ where: { followingId: me, createdAt: range } }),
          db.follow.count({ where: { followerId: me, createdAt: range } }),
          db.follow.count({ where: { followingId: me } }),
          db.follow.count({ where: { followerId: me } }),
          db.bookmark.count({ where: { userId: me, createdAt: range } }),
          db.repost.count({ where: { userId: me, createdAt: range } }),
        ]);
      const stats = aggregateWrapped({
        year,
        posts: postRows.map((post: any) => ({ ...post, likeCount: post._count.likes })),
        activityDates: likeDates.map((row: any) => row.createdAt),
      });
      const mostLikedRow = stats.mostLikedPost
        ? postRows.find((post: any) => post.id === stats.mostLikedPost?.id)
        : null;
      // Wrapped has no reveal control. Check only its one preview candidate,
      // and verify the fetched content/media still match the approved revision.
      const [mostLikedPreview] = mostLikedRow
        ? await filterPostsByVisibility(db, [mostLikedRow], me, { requirePreview: true })
        : [];
      return {
        year,
        posts: stats.posts,
        likesGiven,
        likesReceived,
        // Gained during the year; totals included for context.
        followers,
        following,
        followersTotal,
        followingTotal,
        topHashtags: stats.topHashtags,
        mostLikedPost: stats.mostLikedPost && mostLikedPreview
          ? {
              id: stats.mostLikedPost.id,
              content: stats.mostLikedPost.content,
              createdAt: stats.mostLikedPost.createdAt.toISOString(),
              likeCount: stats.mostLikedPost.likeCount,
              imageUrl: mostLikedPreview.imageUrl ?? null,
            }
          : null,
        activeDays: stats.activeDays,
        bookmarks,
        reposts,
      };
    }),

  creatorStats: protectedProcedure.query(async ({ ctx }) => {
    const db = ctx.db as any;
    const me = ctx.session.user.id;
    const since = new Date(Date.now() - 14 * DAY_MS);
    const [posts, followers, following, likesReceived, viewsAgg, bookmarksReceived, repostsReceived, topRows, recentPosts, recentLikes] =
      await Promise.all([
        db.post.count({ where: { authorId: me, parentId: null, ...VISIBLE_POST_WHERE } }),
        db.follow.count({ where: { followingId: me } }),
        db.follow.count({ where: { followerId: me } }),
        db.like.count({ where: { post: { authorId: me, ...VISIBLE_POST_WHERE } } }),
        db.post.aggregate({ where: { authorId: me, ...VISIBLE_POST_WHERE }, _sum: { viewCount: true } }),
        db.bookmark.count({ where: { post: { authorId: me, ...VISIBLE_POST_WHERE } } }),
        db.repost.count({ where: { post: { authorId: me, ...VISIBLE_POST_WHERE } } }),
        db.post.findMany({
          where: { authorId: me, parentId: null, ...VISIBLE_POST_WHERE },
          include: postInclude(me),
          orderBy: [{ likes: { _count: "desc" } }, { createdAt: "desc" }],
          take: 5,
        }),
        db.post.findMany({
          where: { authorId: me, parentId: null, createdAt: { gte: since }, ...VISIBLE_POST_WHERE },
          select: { createdAt: true },
        }),
        db.like.findMany({
          where: { post: { authorId: me, ...VISIBLE_POST_WHERE }, createdAt: { gte: since } },
          select: { createdAt: true },
        }),
      ]);
    return {
      posts,
      followers,
      following,
      likesReceived,
      views: viewsAgg._sum?.viewCount ?? 0,
      bookmarksReceived,
      repostsReceived,
      topPosts: (await visiblePostCards(db, topRows, me)).map((post) => serializePost(post, me)),
      last14Days: bucketByDay({
        postDates: recentPosts.map((row: any) => row.createdAt),
        likeDates: recentLikes.map((row: any) => row.createdAt),
      }),
    };
  }),

  // -------------------------------------------------------------------------
  // Bookmarks Pro: tags + shared collections
  // -------------------------------------------------------------------------
  tagBookmark: protectedProcedure
    .input(z.object({ postId: z.string().min(1), tags: z.array(z.string().trim().max(30)).max(10) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const post = await db.post.findUnique({ where: { id: input.postId }, select: { id: true, deletedAt: true, moderation: { select: { postId: true } } } });
      if (!post || !isPostVisible(post)) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      await requirePostAccess(db, me, post.id);
      const tags = normalizeTags(input.tags);
      // Tagging a post that is not bookmarked yet bookmarks it.
      await db.bookmark.upsert({
        where: { userId_postId: { userId: me, postId: post.id } },
        create: { userId: me, postId: post.id, tags },
        update: { tags },
      });
      return { postId: post.id, tags };
    }),

  shareCollection: protectedProcedure
    .input(z.object({ collectionId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const collection = await db.bookmarkCollection.findUnique({
        where: { id: input.collectionId },
        select: { id: true, userId: true, shareToken: true },
      });
      if (!collection) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That collection does not exist" });
      }
      if (collection.userId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You can only share your own collections" });
      }
      if (collection.shareToken) return { token: collection.shareToken };
      const token = shareToken();
      await db.bookmarkCollection.update({ where: { id: collection.id }, data: { shareToken: token } });
      return { token };
    }),

  getSharedCollection: protectedProcedure
    .input(z.object({ token: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const collection = await db.bookmarkCollection.findUnique({
        where: { shareToken: input.token },
      });
      if (!collection) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That shared collection does not exist" });
      }
      const [owners, exclusions, bookmarkRows] = await Promise.all([
        usersById(db, [collection.userId]),
        viewerExclusions(db, me),
        db.bookmark.findMany({
          where: { collectionId: collection.id },
          select: { postId: true, tags: true },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
      ]);
      const posts = bookmarkRows.length
        ? await db.post.findMany({
            where: { id: { in: bookmarkRows.map((row: any) => row.postId) }, ...VISIBLE_POST_WHERE },
            include: postInclude(me),
          })
        : [];
      const postById = new Map(posts.map((post: any) => [post.id, post]));
      const visible = bookmarkRows
        .map((row: any) => postById.get(row.postId))
        .filter(
          (post: any) =>
            post &&
            !exclusions.authorIds.includes(post.authorId) &&
            (!post.author?.isPrivate ||
              post.authorId === me ||
              exclusions.followingIds.includes(post.authorId)),
        );
      if (exclusions.authorIds.includes(collection.userId)) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That shared collection does not exist" });
      }
      const visibleByAudience = await visiblePostCards(db, visible, me, exclusions);
      return {
        id: collection.id,
        name: collection.name,
        owner: owners.get(collection.userId) ?? {
          id: collection.userId,
          name: "",
          username: null,
          image: null,
        },
        posts: visibleByAudience.map((post: any) => serializePost(post, me)),
      };
    }),

  // -------------------------------------------------------------------------
  // Spaces (containers for group/channel conversations)
  // -------------------------------------------------------------------------
  listSpaces: protectedProcedure.input(directorySchema).query(async ({ ctx, input }) => {
    const db = ctx.db as any;
    const me = ctx.session.user.id;
    const rows = await directoryRows(ctx.db, me, input);
    const spaces = rows.slice(0, 50);
    const last = spaces.at(-1);
    const nextCursor = rows.length > 50 && last ? { at: last.createdAt.toISOString(), id: last.id } : null;
    if (!spaces.length) return { items: [], nextCursor };
    const [owners, channelCounts] = await Promise.all([
      usersById(db, spaces.map((space) => space.ownerId)),
      db.conversation.groupBy({
        by: ["spaceId"],
        where: { spaceId: { in: spaces.map((space) => space.id) }, ...visibleSpaceConversations(me) },
        _count: { spaceId: true },
      }),
    ]);
    const countBySpace = new Map<string,number>(
      channelCounts.map((row: any) => [row.spaceId, row._count.spaceId]),
    );
    return {
      nextCursor,
      items: spaces.map((space) => ({
        id: space.id,
        name: space.name,
        description: space.description ?? null,
        owner: owners.get(space.ownerId) ?? { id: space.ownerId, name: "", username: null, image: null },
        channelCount: countBySpace.get(space.id) ?? 0,
        mine: space.ownerId === me,
        joined: Boolean(space.joined), hasAvatar: Boolean(space.hasAvatar), hasPublicChannel: Boolean(space.hasPublicChannel),
        createdAt: space.createdAt.toISOString(),
      })),
    };
  }),

  createSpace: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(300).nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const space = await db.space.create({
        data: { name: input.name, description: input.description ?? null, ownerId: me },
      });
      const owners = await usersById(db, [me]);
      return {
        id: space.id,
        name: space.name,
        description: space.description ?? null,
        owner: owners.get(me) ?? { id: me, name: "", username: null, image: null },
        channelCount: 0,
        mine: true,
        createdAt: space.createdAt.toISOString(),
      };
    }),

  deleteSpace: protectedProcedure
    .input(z.object({
      spaceId: z.string().min(1).max(128).refine((value) => !value.includes("\0")),
      // Normalize before the length check: NFD is longer in code units.
      confirmation: z.string().transform((value) => value.normalize("NFC"))
        .refine((value) => value.length >= 1 && value.length <= 80 && !value.includes("\0")),
    }).strict())
    .mutation(async ({ ctx, input }) => {
      const ownedSpace = { id: input.spaceId, ownerId: ctx.session.user.id };
      const owned = await ctx.db.space.findFirst({
        where: ownedSpace, select: { id: true, name: true },
      });
      if (!owned) throw new TRPCError({ code: "NOT_FOUND" });
      // Compare in NFC so a legacy NFD-stored name can still be confirmed,
      // but guard the write itself with the exact stored name and ownership.
      // The FK detaches conversations; their memberships and history stay intact.
      if (owned.name.normalize("NFC") !== input.confirmation) {
        throw new TRPCError({ code: "BAD_REQUEST" });
      }
      const deleted = await ctx.db.space.deleteMany({
        where: { ...ownedSpace, name: owned.name },
      });
      if (deleted.count === 1) return { ok: true as const };
      // A concurrent delete won; this request deleted nothing.
      throw new TRPCError({ code: "NOT_FOUND" });
    }),

  getSpace: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db;
      const me = ctx.session.user.id;
      const myRole = await spaceScope(db, me, input.id);
      const space = await db.space.findUnique({ where: { id: input.id }, include: { artwork: {select: { kind: true }} } });
      if (!space) throw new TRPCError({ code: "NOT_FOUND", message: "That space does not exist" });
      const where = { spaceId: space.id, ...visibleSpaceConversations(me) };
      const select = {
        id: true, name: true, type: true, description: true, imageUrl: true, isPublic: true,
        participants: { where: activeSpaceHost(space.ownerId), select: { userId: true }, take: 1 },
      } as const;
      const [owners, conversations] = await Promise.all([
        usersById(db, [space.ownerId]),
        db.conversation.findMany({ where, select, orderBy: { createdAt: "asc" }, take: 100 }),
      ]);
      // A member's first 100 discussions need not match the host's. Include
      // an eligible pin even if it is newer than the bounded first page.
      if (space.pinnedConversationId && conversations.length === 100 &&
          !conversations.some((c) => c.id === space.pinnedConversationId)) {
        const pin = await db.conversation.findFirst({
          where: { ...where, id: space.pinnedConversationId }, select,
        });
        if (pin?.participants.length) conversations.unshift(pin);
      }
      // Private groups/private channels are listed only for their
      // active members; public channels are discoverable by anyone.
      const myMemberships = conversations.length
        ? await db.conversationParticipant.findMany({
            where: {
              conversationId: { in: conversations.map((c) => c.id) },
              userId: me,
              status: "active",
            },
            select: { conversationId: true },
          })
        : [];
      const myConversationIds = new Set(myMemberships.map((row) => row.conversationId));
      const visibleConversations = conversations.filter((conversation) =>
        isSpaceConversationVisible(conversation, myConversationIds.has(conversation.id)),
      ).slice(0, 100);
      const memberCounts = visibleConversations.length
        ? await db.conversationParticipant.groupBy({
            by: ["conversationId"],
            where: {
              conversationId: { in: visibleConversations.map((c) => c.id) },
              status: "active",
            },
            _count: { conversationId: true },
          })
        : [];
      const countByConversation = new Map(
        memberCounts.map((row) => [row.conversationId, row._count.conversationId]),
      );
      return {
        space: {
          id: space.id,
          name: space.name,
          description: space.description ?? null,
          hasAvatar: Boolean(space.artwork?.some(image => image.kind === "avatar")),
          hasBanner: Boolean(space.artwork?.some(image => image.kind === "banner")),
          announcement: space.announcement ?? null,
          myRole,
          rules: space.rules ?? null,
          owner: owners.get(space.ownerId) ?? { id: space.ownerId, name: "", username: null, image: null },
          channelCount: visibleConversations.length,
          mine: space.ownerId === me,
          createdAt: space.createdAt.toISOString(),
        },
        channels: visibleConversations.map((conversation) => ({
          id: conversation.id,
          name: conversation.name ?? null,
          type: conversation.type,
          description: conversation.description ?? null,
          imageUrl: conversation.imageUrl ?? null,
          isPublic: Boolean(conversation.isPublic),
          memberCount: countByConversation.get(conversation.id) ?? 0,
          joined: myConversationIds.has(conversation.id),
          // Never serialize the raw pin ID. A removed viewer or a demoted
          // host must not reveal a hidden discussion through the Space.
          pinned: conversation.id === space.pinnedConversationId && conversation.participants.length > 0,
          canPin: space.ownerId === me && myConversationIds.has(conversation.id) && conversation.participants.length > 0,
        })),
      };
    }),

  updateSpaceGuide: protectedProcedure
    .input(z.discriminatedUnion("action", [
      z.object({
        action: z.literal("rules"), spaceId: z.string().min(1),
        rules: z.string().trim().max(2000).refine((value) => !value.includes("\0")),
      }).strict(),
      z.object({
        action: z.literal("pin"), spaceId: z.string().min(1), conversationId: z.string().min(1).nullable(),
      }).strict(),
    ]))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      // Guard the write itself. Never trust a cached picker, cross-Space
      // ID, or previously held administrative role.
      const result = await ctx.db.space.updateMany({
        where: {
          id: input.spaceId,
          ownerId: me,
          ...(input.action === "pin" && input.conversationId !== null ? {
            conversations: { some: {
              id: input.conversationId,
              type: { in: ["group", "channel"] },
              participants: { some: activeSpaceHost(me) },
            } },
          } : {}),
        },
        data: input.action === "rules"
          ? { rules: input.rules || null }
          : { pinnedConversationId: input.conversationId },
      });
      if (!result.count) throw new TRPCError({ code: "FORBIDDEN" });
      return { spaceId: input.spaceId };
    }),

  addConversationToSpace: protectedProcedure
    .input(z.object({ spaceId: z.string().min(1), conversationId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db;
      const me = ctx.session.user.id;
      const space = await db.space.findUnique({
        where: { id: input.spaceId },
        select: { id: true, ownerId: true },
      });
      if (!space) throw new TRPCError({ code: "NOT_FOUND", message: "That space does not exist" });
      if (space.ownerId !== me) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the space owner can add channels" });
      }
      // A member cannot move someone else's group into a Space, or
      // detach a conversation (and therefore a pin) from another Space.
      const result = await db.conversation.updateMany({
        where: {
          id: input.conversationId,
          type: { in: ["group", "channel"] },
          spaceId: null,
          participants: { some: activeSpaceHost(me) },
        },
        data: { spaceId: space.id },
      });
      if (!result.count) throw new TRPCError({ code: "FORBIDDEN" });
      return { spaceId: space.id, conversationId: input.conversationId };
    }),
});
