import { TRPCError } from "@trpc/server";
import { peopleCards, personSelect } from "../lib/people-privacy";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { notificationPreviews, mutedThreadKeys } from "../lib/notifications";
import { readablePostIds, readablePostPreviews } from "../lib/social";
import {
  aggregateRegions, aggregateRewind, canReadJournal, challengeState, clampSpeed,
  DEFAULT_PAGES, didYouMean, extractHashtags, goalProgress, groupNotifications,
  isPermutation, isQuietNow, partitionNotifications, rewindRange, sanitizeHexColor,
  SIDEBAR_MODULES, tallyPoll, validateBallot, visibleDigest, visibleSearchAlerts,
} from "../lib/beta5";
import { viewerExclusions } from "../lib/features";
import { childCounts, interactionWhere } from "../lib/post-cards";
import { plainTextSnippet } from "../lib/text";
import { foldSearchText, parseSearchQuery, personMatchesSearch, postMatchesSearch, textMatchesSearch } from "../lib/search";
import { checkPostPolicy, filterPostsByVisibility } from "../lib/social";
import { allowedNotifications, notify } from "../lib/notifications";
import { inheritedReplyMeta } from "../lib/publish-post-meta";
import { VISIBLE_POST_WHERE } from "../lib/post-visibility";

// Beta 5+6 (docs/beta5-6.md): Notification Center 2.0, Search 2.0, Media
// Center, personalization sync, Common Goals/Polls/Map/Journal/
// Challenges/Rewind. Models in schema/beta5.prisma; ctx.db is `any` like
// the other stage routers, outputs are explicit DTOs.

type Ctx = { db: any; session: { user: { id: string } } };
const me = (ctx: Ctx) => ctx.session.user.id;
const db = (ctx: Ctx) => ctx.db as any;
const userSelect = { id: true, name: true, username: true, image: true } as const;
const notFound = (what = "Not found") => new TRPCError({ code: "NOT_FOUND", message: what });
const forbidden = (message = "Forbidden") => new TRPCError({ code: "FORBIDDEN", message });
const badRequest = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export type PersonDTO = { id: string; name: string; username: string | null; image: string | null };
export type NotifItemDTO = {
  id: string; type: string; actor: PersonDTO;
  post: { id: string; content: string; parentId: string | null } | null;
  threadKey: string | null; readAt: string | null; createdAt: string;
};
export type NotifPrefsDTO = {
  quietStartMin: number | null; quietEndMin: number | null; weeklyDigest: boolean;
  digestDay: number; groupByType: boolean; quickReplies: string[];
};
export type SearchHistoryDTO = { id: string; query: string; createdAt: string };
export type SavedSearchDTO = {
  id: string; name: string; query: string;
  filters: { mediaOnly?: boolean; kind?: string };
  alertEnabled: boolean; createdAt: string;
};
export type MediaItemDTO = {
  id: string; content: string; imageUrl: string; imageAlt: string | null;
  gallery: string[]; mine: boolean; author: PersonDTO; createdAt: string;
};
export type GoalProgressDTO = {
  id: string; title: string; description: string | null;
  interestSlug: string | null; targetDate: string | null; isPublic: boolean;
  creatorId: string; memberCount: number; joined: boolean; progress: number;
  myProgress: number | null; checkinCount: number; createdAt: string;
};
export type GoalCheckinDTO = {
  id: string; note: string | null; progress: number; createdAt: string;
  author: PersonDTO | null;
};
export type PollDTO = {
  id: string; question: string; mode: string; anonymous: boolean;
  closesAt: string | null; closed: boolean; author: PersonDTO | null;
  mine: boolean; voterCount: number;
  options: { id: string; label: string; votes: number; score: number; percent: number }[];
  myBallot: { optionId: string; rank: number | null }[];
  createdAt: string;
};
export type ChallengeDTO = {
  id: string; title: string; description: string | null; unit: string;
  goalCount: number; startsAt: string; endsAt: string;
  creator: PersonDTO | null; mine: boolean; joined: boolean;
  myProgress: number; participantCount: number; finishedCount: number;
  phase: string; percent: number; done: boolean; createdAt: string;
};
export type JournalDTO = {
  id: string; title: string; body: string; mood: string | null;
  entryDate: string; visibility: string; sharedWith: string[];
  mine: boolean; author: PersonDTO | null; createdAt: string; updatedAt: string;
};
export type NotifCenterDTO = {
  groups: { key: string; type: string; day: string; count: number; unread: number; latestAt: string; items: NotifItemDTO[] }[];
  snoozed: (NotifItemDTO & { snoozedUntil: string | null })[];
  muted: NotifItemDTO[];
  history: NotifItemDTO[];
  mutedThreads: { threadKey: string; createdAt: string }[];
  prefs: NotifPrefsDTO;
  quietActive: boolean;
  digest: {
    id: string; periodStart: string; periodEnd: string;
    summary: { total: number; byType: Record<string, number>; topPostId: string | null };
    readAt: string | null; createdAt: string;
  } | null;
  searchAlerts: { id: string; query: string; newCount: number; createdAt: string }[];
};
export type SearchAllDTO = {
  people: (PersonDTO & { bio: string | null; followerCount: number | null })[];
  posts: {
    id: string; content: string; imageUrl: string | null; imageAlt: string | null;
    createdAt: string; author: PersonDTO; likeCount: number; replyCount: number;
  }[];
  media: {
    id: string; imageUrl: string; imageAlt: string | null; content: string;
    createdAt: string; author: PersonDTO;
  }[];
  communities: { id: string; name: string; description: string | null; createdAt: string }[];
  channels: { id: string; name: string | null; description: string | null; imageUrl: string | null; createdAt: string }[];
  events: {
    id: string; title: string; description: string | null; location: string | null;
    startsAt: string; endsAt: string | null; imageUrl: string | null;
  }[];
  hashtags: { tag: string; count: number }[];
  didYouMean: string[];
  suggestions: string[];
};

const defaultNotifPrefs = (): NotifPrefsDTO => ({
  quietStartMin: null, quietEndMin: null, weeklyDigest: false, digestDay: 1,
  groupByType: true, quickReplies: [],
});

async function notifPrefs(ctx: Ctx): Promise<NotifPrefsDTO> {
  const row = await db(ctx).notificationPref.findUnique({ where: { userId: me(ctx) } }).catch(() => null);
  return row ? {
    quietStartMin: row.quietStartMin, quietEndMin: row.quietEndMin,
    weeklyDigest: row.weeklyDigest, digestDay: row.digestDay,
    groupByType: row.groupByType, quickReplies: row.quickReplies ?? [],
  } : defaultNotifPrefs();
}

async function usersById(ctx: Ctx, ids: string[]): Promise<Map<string, PersonDTO>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = await db(ctx).user.findMany({ where: { id: { in: unique } }, select: userSelect });
  return new Map(rows.map((u: PersonDTO) => [u.id, u]));
}

const postSearchWhere = async (ctx: Ctx, extra: Record<string, unknown>) => {
  const exclusions = await viewerExclusions(db(ctx), me(ctx));
  const where: Record<string, unknown> = {
    // A due post remains queued until publication clears its schedule.
    ...VISIBLE_POST_WHERE,
    scheduledAt: null,
    AND: [{ OR: [
      { author: { isPrivate: false } }, { authorId: me(ctx) },
      { authorId: { in: exclusions.followingIds } },
    ] }],
    ...extra,
  };
  if (exclusions.authorIds.length) where.authorId = { notIn: exclusions.authorIds };
  if (exclusions.hiddenPostIds.length) where.id = { notIn: exclusions.hiddenPostIds };
  return { where, exclusions };
};

export const beta5Router = router({
  /* ---------------- Notification Center 2.0 ---------------- */
  notifCenter: protectedProcedure
    .input(z.object({ localMinute: z.number().int().min(0).max(1439).default(720) }).optional())
    .query(async ({ ctx, input }): Promise<NotifCenterDTO> => {
      const c = ctx as Ctx;
      const [rows, snoozes, mutes, prefs, digest, alerts] = await Promise.all([
        db(c).notification.findMany({
          where: { recipientId: me(c) },
          include: { actor: { select: userSelect } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 200,
        }),
        db(c).notificationSnooze.findMany({ where: { userId: me(c) } }).catch(() => []),
        db(c).threadMute.findMany({ where: { userId: me(c) } }),
        notifPrefs(c),
        db(c).notificationDigest.findFirst({
          where: { userId: me(c) }, orderBy: { createdAt: "desc" },
        }).catch(() => null),
        visibleSearchAlerts(db(c), me(c)),
      ]);
      const mutedThreads = new Set<string>(mutes.map((m: any) => m.threadKey));
      const [inbox, visibleThreads, summary] = await Promise.all([
        notificationPreviews(db(c), me(c), rows, mutedThreads),
        readablePostIds(db(c), me(c), mutes.map((mute: any) => mute.threadKey), { requirePreview: true }),
        digest && visibleDigest(db(c), me(c), digest.periodStart, digest.periodEnd),
      ]);
      const items: NotifItemDTO[] = inbox.map((row: any) => ({
        id: row.id, type: row.type, actor: row.actor, post: row.post,
        threadKey: row.threadKey,
        readAt: iso(row.readAt), createdAt: iso(row.createdAt)!,
      }));
      const { visible, snoozed, muted } = partitionNotifications(items, {
        snoozedUntil: new Map(snoozes.map((s: any) => [s.notificationId, s.snoozedUntil])),
        mutedThreads,
      });
      const snoozeUntilById = new Map<string, string | null>(snoozes.map((s: any) => [s.notificationId as string, iso(s.snoozedUntil)]));
      return {
        groups: groupNotifications(visible).map((g) => ({
          key: g.key, type: g.type, day: g.day, count: g.count,
          unread: g.unread, latestAt: g.latestAt, items: g.items,
        })),
        snoozed: snoozed.map((item) => ({ ...item, snoozedUntil: snoozeUntilById.get(item.id) ?? null })),
        muted,
        history: visible.filter((item) => item.readAt).slice(0, 50),
        mutedThreads: mutes.filter((m: any) => visibleThreads.has(m.threadKey)).map((m: any) => ({ threadKey: m.threadKey, createdAt: iso(m.createdAt)! })),
        prefs,
        quietActive: isQuietNow(prefs, input?.localMinute ?? 720),
        digest: digest ? {
          id: digest.id, periodStart: iso(digest.periodStart)!, periodEnd: iso(digest.periodEnd)!,
          summary,
          readAt: iso(digest.readAt), createdAt: iso(digest.createdAt)!,
        } : null,
        searchAlerts: alerts,
      };
    }),

  notifSavePrefs: protectedProcedure
    .input(z.object({
      quietStartMin: z.number().int().min(0).max(1439).nullable(),
      quietEndMin: z.number().int().min(0).max(1439).nullable(),
      weeklyDigest: z.boolean(),
      digestDay: z.number().int().min(0).max(6),
      groupByType: z.boolean(),
      quickReplies: z.array(z.string().trim().min(1).max(120)).max(6),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await db(c).notificationPref.upsert({
        where: { userId: me(c) }, create: { userId: me(c), ...input }, update: input,
      });
      return { prefs: await notifPrefs(c) };
    }),

  notifSnooze: protectedProcedure
    .input(z.object({ id: z.string().min(1), hours: z.number().min(1).max(24 * 7) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const existing = await db(c).notification.findUnique({
        where: { id: input.id }, select: { recipientId: true, actorId: true, type: true, postId: true },
      });
      if (!existing || existing.recipientId !== me(c) ||
          !(await notificationPreviews(db(c), me(c), [existing])).length) throw notFound("Notification not found");
      const snoozedUntil = new Date(Date.now() + input.hours * 3_600_000);
      await db(c).notificationSnooze.upsert({
        where: { userId_notificationId: { userId: me(c), notificationId: input.id } },
        create: { userId: me(c), notificationId: input.id, snoozedUntil },
        update: { snoozedUntil },
      });
      return { id: input.id, snoozedUntil: snoozedUntil.toISOString() };
    }),

  notifUnsnooze: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await db(c).notificationSnooze.deleteMany({
        where: { userId: me(c), notificationId: input.id },
      });
      return { id: input.id };
    }),

  notifThreadState: protectedProcedure
    .input(z.object({ postId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const viewer = ctx.session.user.id;
      const preview = (await readablePostPreviews(ctx.db, viewer, [input.postId])).get(input.postId);
      if (!preview) return null;
      const active = await mutedThreadKeys(ctx.db, viewer, preview.threadKeys);
      return { muted: active.size > 0 };
    }),

  notifMuteThread: protectedProcedure
    .input(z.object({ threadKey: z.string().min(1), muted: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const preview = (await readablePostPreviews(db(c), me(c), [input.threadKey])).get(input.threadKey);
      if (!preview) throw notFound("That post does not exist");
      const threadKey = preview.threadKeys.at(-1)!;
      if (input.muted) {
        await db(c).threadMute.upsert({
          where: { userId_threadKey: { userId: me(c), threadKey } },
          create: { userId: me(c), threadKey }, update: {},
        });
      } else {
        await db(c).threadMute.deleteMany({
          where: { userId: me(c), threadKey: { in: preview.threadKeys } },
        });
      }
      return { threadKey, muted: input.muted };
    }),

  /** Quick reply straight from the notification center. */
  notifQuickReply: protectedProcedure
    .input(z.object({ notificationId: z.string().min(1), text: z.string().trim().min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const viewerId = me(c);
      const reply = await ctx.db.$transaction(async (tx) => {
        const source = await tx.notification.findUnique({
          where: { id: input.notificationId },
          select: { recipientId: true, actorId: true, type: true, postId: true, post: { select: { parentId: true } } },
        });
        if (!source || source.recipientId !== viewerId || !(await allowedNotifications(tx, viewerId, [source])).length) {
          throw notFound("Notification not found");
        }
        if (!source.postId || !source.post) throw badRequest("This notification has no post to reply to");
        const parentId = source.post.parentId ?? source.postId;
        const parent = await tx.post.findUnique({
          where: { id: parentId }, select: { authorId: true, parentId: true },
        });
        if (!parent || parent.parentId) throw notFound("Post not found");
        const refusal = await checkPostPolicy(tx, { postId: parentId, authorId: parent.authorId, viewerId, kind: "reply" });
        if (refusal) throw forbidden(refusal);
        const created = await tx.post.create({
          data: { content: input.text, authorId: viewerId, parentId },
          select: { id: true },
        });
        await tx.postMetaSocial.create({
          data: { postId: created.id, authorId: viewerId, ...inheritedReplyMeta },
        });
        return { id: created.id, recipientId: source.actorId };
      }, { isolationLevel: "RepeatableRead" });
      await notify(ctx.db, {
        recipientIds: [reply.recipientId], actorId: viewerId, type: "REPLY", postId: reply.id,
      }).catch(() => console.warn("Reply notification dispatch failed"));
      await db(c).notification.update({
        where: { id: input.notificationId }, data: { readAt: new Date() },
      }).catch(() => undefined);
      return { postId: reply.id };
    }),

  notifDigestRead: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await db(c).notificationDigest.updateMany({
        where: { id: input.id, userId: me(c) }, data: { readAt: new Date() },
      });
      return { id: input.id };
    }),

  /* ---------------- Search 2.0 ---------------- */
  searchAll: protectedProcedure
    .input(z.object({
      query: z.string().trim().min(1).max(100),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      mediaOnly: z.boolean().default(false),
      kind: z.enum(["all", "people", "posts", "communities", "channels", "events", "media"]).default("all"),
    }))
    .query(async ({ ctx, input }): Promise<SearchAllDTO> => {
      const c = ctx as Ctx;
      const term = input.query.replace(/^[@#]/, "");
      const parsed = parseSearchQuery(input.query);
      const dateRange = {
        ...(input.from ? { gte: new Date(input.from) } : {}),
        ...(input.to ? { lte: new Date(input.to) } : {}),
      };
      const want = (kind: string) => input.kind === "all" || input.kind === kind;
      // No content `contains` prefilter: it cannot fold diacritics or
      // match tokens/author/link fields, so matching runs in JS over a
      // bounded, privacy-filtered candidate window (A03).
      const { where: baseWhere, exclusions } = await postSearchWhere(c, {});
      const where = {
        ...baseWhere,
        ...(parsed.fromUsername ? { author: { username: parsed.fromUsername } } : {}),
        ...(Object.keys(dateRange).length ? { createdAt: dateRange } : {}),
        ...(input.mediaOnly || input.kind === "media" ? { imageUrl: { not: null } } : {}),
      };
      const [peopleRows, postRows, spaceRows, channelRows, eventRows, recentForTags, history] = await Promise.all([
        want("people") ? db(c).user.findMany({
          where: {
            ...(exclusions.authorIds.length ? { id: { notIn: exclusions.authorIds } } : {}),
            ...(parsed.fromUsername ? { username: parsed.fromUsername } : {}),
          },
          select: personSelect,
          orderBy: { followers: { _count: "desc" } },
          take: 500,
        }) : [],
        want("posts") || want("media") ? ctx.db.post.findMany({
          where,
          select: {
            id: true, content: true, imageUrl: true, imageAlt: true, createdAt: true,
            authorId: true, linkUrl: true, linkTitle: true, linkDescription: true,
            author: { select: userSelect },
            _count: { select: { likes: { where: interactionWhere(me(c)) } } },
          },
          orderBy: { createdAt: "desc" }, take: 500,
        }) : [],
        !parsed.fromUsername && want("communities") ? db(c).space.findMany({
          select: { id: true, name: true, description: true, ownerId: true, createdAt: true },
          orderBy: { createdAt: "desc" }, take: 200,
        }).catch(() => []) : [],
        !parsed.fromUsername && want("channels") ? db(c).conversation.findMany({
          where: { type: "channel", isPublic: true, plaintextWritesClosed: false },
          select: { id: true, name: true, description: true, imageUrl: true, createdAt: true },
          orderBy: { createdAt: "desc" }, take: 200,
        }).catch(() => []) : [],
        !parsed.fromUsername && want("events") ? db(c).event.findMany({
          where: { ...(Object.keys(dateRange).length ? { startsAt: dateRange } : {}) },
          select: {
            id: true, title: true, description: true, location: true,
            startsAt: true, endsAt: true, imageUrl: true, organizerId: true,
          },
          orderBy: { startsAt: "asc" }, take: 200,
        }).catch(() => []) : [],
        ctx.db.post.findMany({
          where: { ...baseWhere, content: { contains: "#" } },
          select: { id: true, authorId: true, content: true },
          orderBy: { createdAt: "desc" }, take: 300,
        }),
        db(c).searchHistory.findMany({
          where: { userId: me(c) }, orderBy: { createdAt: "desc" }, take: 20,
        }).catch(() => []),
      ]);
      const people = await peopleCards(ctx.db, me(c), peopleRows, {
        match: person => personMatchesSearch(person, parsed), limit: 12,
      });
      // Author/tag-only queries otherwise leave no text terms, matching every unrelated space.
      const categoryQuery = parsed.hashtag ? { ...parsed, tokens: [...parsed.tokens, parsed.hashtag] } : parsed;
      const spaces = spaceRows.filter((s: any) => textMatchesSearch([s.name, s.description], categoryQuery)).slice(0, 12);
      const channels = channelRows.filter((ch: any) => textMatchesSearch([ch.name, ch.description], categoryQuery)).slice(0, 12);
      const events = eventRows.filter((e: any) => textMatchesSearch([e.title, e.description, e.location], categoryQuery)).slice(0, 12);
      // Search results, media and autocomplete have no warning reveal UI.
      // Gate both candidate windows together before matching or counting.
      const previews = await filterPostsByVisibility(ctx.db, [
        ...postRows.map(row => ({ ...row, source: "post" as const })),
        ...recentForTags.map(row => ({ ...row, source: "tag" as const })),
      ], me(c), { exclusions, requirePreview: true });
      const tagCounts = new Map<string, number>();
      for (const row of previews) {
        if (row.source !== "tag") continue;
        for (const tag of extractHashtags(plainTextSnippet(row.content))) {
          tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        }
      }
      const visiblePosts = previews.filter(row => row.source === "post")
        .map(row => ({
          ...row,
          content: plainTextSnippet(row.content),
          imageAlt: row.imageAlt === null ? null : plainTextSnippet(row.imageAlt),
          // A link preview may have been derived from an inline spoiler.
          ...(row.content.includes("||") ? { linkUrl: null, linkTitle: null, linkDescription: null } : {}),
        }))
        .filter(row => postMatchesSearch(row, parsed)).slice(0, 30);
      const counts = await childCounts(ctx.db, visiblePosts.map(p => p.id), me(c), exclusions, {
        requirePreview: true,
      });
      const foldedTerm = foldSearchText(term);
      const hashtagHits = [...tagCounts.entries()]
        .filter(([tag]) => foldSearchText(tag).includes(foldedTerm))
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count).slice(0, 8);
      const candidates = [
        ...tagCounts.keys(),
        ...people.map((p: any) => p.username).filter(Boolean),
        ...history.map((h: any) => h.query),
      ];
      return {
        people: people.map(({ id, name, username, image, bio, followerCount }) => ({
          id, name, username, image, bio, followerCount,
        })),
        posts: visiblePosts.map(p => ({
          id: p.id, content: p.content, imageUrl: p.imageUrl, imageAlt: p.imageAlt,
          createdAt: iso(p.createdAt)!, author: p.author,
          likeCount: p._count.likes, replyCount: counts.get(p.id)?.replies ?? 0,
        })),
        media: visiblePosts.flatMap(p => p.imageUrl ? [{
          id: p.id, imageUrl: p.imageUrl, imageAlt: p.imageAlt,
          content: p.content, createdAt: iso(p.createdAt)!, author: p.author,
        }] : []),
        communities: spaces.map((s: any) => ({
          id: s.id, name: s.name, description: s.description as string | null,
          createdAt: iso(s.createdAt)!,
        })),
        channels: channels.map((ch: any) => ({
          id: ch.id, name: ch.name as string | null, description: ch.description as string | null,
          imageUrl: ch.imageUrl as string | null, createdAt: iso(ch.createdAt)!,
        })),
        events: events.map((e: any) => ({
          id: e.id, title: e.title, description: e.description as string | null,
          location: e.location as string | null, startsAt: iso(e.startsAt)!,
          endsAt: iso(e.endsAt), imageUrl: e.imageUrl as string | null,
        })),
        hashtags: hashtagHits,
        didYouMean: visiblePosts.length + people.length === 0 ? didYouMean(term, candidates) : didYouMean(term, candidates, 1),
        suggestions: [...new Set([
          ...history.map((h: any) => h.query as string),
          ...hashtagHits.map((h) => `#${h.tag}`),
          ...people.map((p: any) => `@${p.username}`).filter((v: string) => v !== "@null"),
        ])].slice(0, 8),
      };
    }),

  searchRecord: protectedProcedure
    .input(z.object({ query: z.string().trim().min(1).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await db(c).searchHistory.deleteMany({ where: { userId: me(c), query: input.query } });
      await db(c).searchHistory.create({ data: { userId: me(c), query: input.query } });
      const rows = await db(c).searchHistory.findMany({
        where: { userId: me(c) }, orderBy: { createdAt: "desc" }, select: { id: true }, skip: 50,
      });
      if (rows.length) {
        await db(c).searchHistory.deleteMany({ where: { id: { in: rows.map((r: any) => r.id) } } });
      }
      return { query: input.query };
    }),

  searchHistoryList: protectedProcedure.query(async ({ ctx }): Promise<SearchHistoryDTO[]> => {
    const c = ctx as Ctx;
    const rows = await db(c).searchHistory.findMany({
      where: { userId: me(c) }, orderBy: { createdAt: "desc" }, take: 20,
    }).catch(() => []);
    return rows.map((r: any) => ({ id: r.id as string, query: r.query as string, createdAt: iso(r.createdAt)! }));
  }),

  searchHistoryClear: protectedProcedure.mutation(async ({ ctx }) => {
    const c = ctx as Ctx;
    const result = await db(c).searchHistory.deleteMany({ where: { userId: me(c) } });
    return { deleted: result.count as number };
  }),

  savedSearchList: protectedProcedure.query(async ({ ctx }): Promise<SavedSearchDTO[]> => {
    const c = ctx as Ctx;
    const rows = await db(c).savedSearch.findMany({
      where: { userId: me(c) }, orderBy: { createdAt: "desc" }, take: 50,
    }).catch(() => []);
    return rows.map((r: any) => ({
      id: r.id as string, name: r.name as string, query: r.query as string,
      filters: r.filters as { mediaOnly?: boolean; kind?: string },
      alertEnabled: r.alertEnabled as boolean, createdAt: iso(r.createdAt)!,
    }));
  }),

  savedSearchCreate: protectedProcedure
    .input(z.object({
      name: z.string().trim().min(1).max(80),
      query: z.string().trim().min(1).max(100),
      mediaOnly: z.boolean().default(false),
      alertEnabled: z.boolean().default(false),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const row = await db(c).savedSearch.create({
        data: {
          userId: me(c), name: input.name, query: input.query,
          filters: { mediaOnly: input.mediaOnly }, alertEnabled: input.alertEnabled,
          lastAlertAt: input.alertEnabled ? new Date() : null,
        },
      });
      return { id: row.id as string };
    }),

  savedSearchUpdate: protectedProcedure
    .input(z.object({ id: z.string().min(1), alertEnabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const result = await db(c).savedSearch.updateMany({
        where: { id: input.id, userId: me(c) },
        data: { alertEnabled: input.alertEnabled, lastAlertAt: new Date() },
      });
      if (!result.count) throw notFound("Saved search not found");
      return { id: input.id, alertEnabled: input.alertEnabled };
    }),

  savedSearchDelete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await db(c).savedSearch.deleteMany({ where: { id: input.id, userId: me(c) } });
      return { id: input.id };
    }),

  searchAlertsRead: protectedProcedure.mutation(async ({ ctx }) => {
    const c = ctx as Ctx;
    const alerts = await visibleSearchAlerts(db(c), me(c));
    const result = await db(c).searchAlert.updateMany({
      where: { userId: me(c), readAt: null, id: { in: alerts.map(alert => alert.id) } }, data: { readAt: new Date() },
    }).catch(() => ({ count: 0 }));
    return { updated: result.count as number };
  }),

  /* ---------------- Media Center ---------------- */
  mediaPrefs: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    const row = await db(c).mediaPref.findUnique({ where: { userId: me(c) } });
    return {
      autoplay: (row?.autoplay ?? "muted") as "never" | "muted" | "always",
      dataSaver: Boolean(row?.dataSaver),
      videoSpeed: clampSpeed(row?.videoSpeed ?? 1),
      captions: row ? Boolean(row.captions) : true,
    };
  }),

  mediaSavePrefs: protectedProcedure
    .input(z.object({
      autoplay: z.enum(["never", "muted", "always"]),
      dataSaver: z.boolean(),
      videoSpeed: z.number().min(0.5).max(2),
      captions: z.boolean(),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const data = { ...input, videoSpeed: clampSpeed(input.videoSpeed) };
      await db(c).mediaPref.upsert({
        where: { userId: me(c) }, create: { userId: me(c), ...data }, update: data,
      });
      return data;
    }),

  mediaLibrary: protectedProcedure
    .input(z.object({ scope: z.enum(["mine", "all"]).default("all") }).optional())
    .query(async ({ ctx, input }): Promise<MediaItemDTO[]> => {
      const c = ctx as Ctx;
      const { where, exclusions } = await postSearchWhere(c, { imageUrl: { not: null } });
      if (input?.scope === "mine") where.authorId = me(c);
      const posts = await ctx.db.post.findMany({
        where,
        select: {
          id: true, content: true, imageUrl: true, imageAlt: true, createdAt: true,
          authorId: true, author: { select: userSelect },
        },
        orderBy: { createdAt: "desc" }, take: 60,
      });
      // Read gallery URLs only from the metadata that granted this preview.
      const previews = await filterPostsByVisibility(ctx.db, posts, me(c), { exclusions, requirePreview: true });
      return previews.flatMap(p => p.imageUrl ? [{
        id: p.id, content: plainTextSnippet(p.content), imageUrl: p.imageUrl,
        imageAlt: p.imageAlt === null ? null : plainTextSnippet(p.imageAlt),
        gallery: p._social?.gallery ?? [],
        mine: p.authorId === me(c), author: p.author, createdAt: iso(p.createdAt)!,
      }] : []);
    }),

  /** Reorder the photos of my own post gallery (permutation only). */
  mediaReorderGallery: protectedProcedure
    .input(z.object({
      postId: z.string().min(1),
      urls: z.array(z.string().url().max(1000)).min(1).max(8),
    }))
    .mutation(async ({ ctx, input }) => {
      // Validate the same gallery we write and commit the cover atomically.
      try {
        return await ctx.db.$transaction(async tx => {
          const post = await tx.post.findUnique({
            where: { id: input.postId }, select: { authorId: true },
          });
          if (!post) throw notFound("Post not found");
          if (post.authorId !== ctx.session.user.id) throw forbidden("Only the author can reorder this gallery");
          const meta = await tx.postMetaSocial.findUnique({
            where: { postId: input.postId }, select: { gallery: true },
          });
          const current = (Array.isArray(meta?.gallery) ? meta.gallery : []) as string[];
          if (!current.length || !isPermutation(current, input.urls)) {
            throw badRequest("New order must contain exactly the current photos");
          }
          await tx.postMetaSocial.update({
            where: { postId: input.postId }, data: { gallery: input.urls }, select: { postId: true },
          });
          await tx.post.update({
            where: { id: input.postId }, data: { imageUrl: input.urls[0] }, select: { id: true },
          });
          return { postId: input.postId, urls: input.urls };
        }, { isolationLevel: "RepeatableRead" });
      } catch (error) {
        if ((error as { code?: string })?.code === "P2034") throw new TRPCError({ code: "CONFLICT" });
        throw error;
      }
    }),

  /* ---------------- Personalization ---------------- */
  personalization: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    // A real first-time user has no row. A failed read is not permission
    // to seed a writable form with defaults over existing preferences.
    const row = await db(c).userPersonalization.findUnique({
      where: { userId: me(c) },
    });
    return {
      theme: (row?.theme ?? {}) as { primary?: string; background?: string; radius?: number },
      autoTheme: Boolean(row?.autoTheme),
      lightStartMin: (row?.lightStartMin ?? 420) as number,
      darkStartMin: (row?.darkStartMin ?? 1140) as number,
      sidebar: (row?.sidebar ?? {}) as { order?: string[]; hidden?: string[] },
      defaultPage: (row?.defaultPage ?? "home") as string,
      hiddenModules: (row?.hiddenModules ?? []) as string[],
      shortcuts: (row?.shortcuts ?? {}) as Record<string, string>,
      updatedAt: iso(row?.updatedAt),
    };
  }),

  /** Save + import share this validated write; export is the query above. */
  personalizationSave: protectedProcedure
    .input(z.object({
      theme: z.object({
        primary: z.string().optional(), background: z.string().optional(),
        radius: z.number().int().min(0).max(24).optional(),
      }).default({}),
      autoTheme: z.boolean(),
      lightStartMin: z.number().int().min(0).max(1439),
      darkStartMin: z.number().int().min(0).max(1439),
      sidebar: z.object({
        order: z.array(z.string().max(40)).max(20).default([]),
        hidden: z.array(z.string().max(40)).max(20).default([]),
      }).default({ order: [], hidden: [] }),
      defaultPage: z.enum(DEFAULT_PAGES),
      hiddenModules: z.array(z.enum(SIDEBAR_MODULES)).max(16),
      shortcuts: z.record(z.string().max(40), z.string().trim().min(1).max(3)),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const theme: { primary?: string; background?: string; radius?: number } = {};
      const primary = sanitizeHexColor(input.theme.primary);
      const background = sanitizeHexColor(input.theme.background);
      if (input.theme.primary && !primary) throw badRequest("Primary color must be #rrggbb");
      if (input.theme.background && !background) throw badRequest("Background color must be #rrggbb");
      if (primary) theme.primary = primary;
      if (background) theme.background = background;
      if (input.theme.radius !== undefined) theme.radius = input.theme.radius;
      const data = { ...input, theme };
      await db(c).userPersonalization.upsert({
        where: { userId: me(c) }, create: { userId: me(c), ...data }, update: data,
      });
      return { saved: true };
    }),

  /* ---------------- Common Goals (progress) ---------------- */
  goalsWithProgress: protectedProcedure.query(async ({ ctx }): Promise<GoalProgressDTO[]> => {
    const c = ctx as Ctx;
    const goals = await db(c).commonGoal.findMany({
      where: { OR: [{ isPublic: true }, { creatorId: me(c) }] },
      include: { members: { select: { userId: true } } },
      orderBy: { createdAt: "desc" }, take: 50,
    }).catch(() => []);
    const checkins = goals.length ? await db(c).goalCheckin.findMany({
      where: { goalId: { in: goals.map((g: any) => g.id) } },
      orderBy: { createdAt: "desc" }, take: 1000,
    }).catch(() => []) : [];
    return goals.map((g: any) => {
      const mine = checkins.filter((x: any) => x.goalId === g.id);
      return {
        id: g.id as string, title: g.title as string,
        description: g.description as string | null,
        interestSlug: g.interestSlug as string | null,
        targetDate: iso(g.targetDate), isPublic: Boolean(g.isPublic),
        creatorId: g.creatorId as string,
        memberCount: g.members.length as number,
        joined: g.members.some((m: any) => m.userId === me(c)) || g.creatorId === me(c),
        progress: goalProgress(mine),
        myProgress: (mine.find((x: any) => x.userId === me(c))?.progress ?? null) as number | null,
        checkinCount: mine.length as number,
        createdAt: iso(g.createdAt)!,
      };
    });
  }),

  goalCheckins: protectedProcedure
    .input(z.object({ goalId: z.string().min(1) }))
    .query(async ({ ctx, input }): Promise<GoalCheckinDTO[]> => {
      const c = ctx as Ctx;
      const goal = await db(c).commonGoal.findUnique({ where: { id: input.goalId } }).catch(() => null);
      if (!goal) throw notFound("Goal not found");
      if (!goal.isPublic && goal.creatorId !== me(c)) throw forbidden("This goal is private");
      const rows = await db(c).goalCheckin.findMany({
        where: { goalId: input.goalId }, orderBy: { createdAt: "desc" }, take: 50,
      }).catch(() => []);
      const people = await usersById(c, rows.map((r: any) => r.userId));
      return rows.map((r: any) => ({
        id: r.id as string, note: r.note as string | null,
        progress: r.progress as number, createdAt: iso(r.createdAt)!,
        author: people.get(r.userId) ?? null,
      }));
    }),

  goalCheckinAdd: protectedProcedure
    .input(z.object({
      goalId: z.string().min(1),
      progress: z.number().int().min(0).max(100),
      note: z.string().trim().max(280).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const goal = await db(c).commonGoal.findUnique({
        where: { id: input.goalId },
        include: { members: { where: { userId: me(c) }, select: { userId: true } } },
      }).catch(() => null);
      if (!goal) throw notFound("Goal not found");
      if (goal.creatorId !== me(c) && !goal.members.length) {
        throw forbidden("Join the goal before checking in");
      }
      const row = await db(c).goalCheckin.create({
        data: { goalId: input.goalId, userId: me(c), progress: input.progress, note: input.note ?? null },
      });
      return { id: row.id as string };
    }),

  /* ---------------- Common Polls ---------------- */
  pollsList: protectedProcedure.query(async ({ ctx }): Promise<PollDTO[]> => {
    const c = ctx as Ctx;
    const polls = await db(c).commonPoll.findMany({
      include: { options: { orderBy: { position: "asc" } }, votes: true },
      orderBy: { createdAt: "desc" }, take: 30,
    }).catch(() => []);
    const people = await usersById(c, polls.map((p: any) => p.authorId));
    return polls.map((p: any) => {
      const tally = tallyPoll(p.mode, p.options.map((o: any) => o.id), p.votes);
      const myVotes = p.votes.filter((v: any) => v.userId === me(c));
      return {
        id: p.id as string, question: p.question as string, mode: p.mode as string,
        anonymous: Boolean(p.anonymous), closesAt: iso(p.closesAt),
        closed: Boolean(p.closesAt && new Date(p.closesAt) < new Date()),
        author: people.get(p.authorId) ?? null, mine: p.authorId === me(c),
        voterCount: new Set(p.votes.map((v: any) => v.userId)).size,
        options: p.options.map((o: any, i: number) => ({
          id: o.id as string, label: o.label as string,
          votes: tally[i]!.votes, score: tally[i]!.score, percent: tally[i]!.percent,
        })),
        myBallot: myVotes.map((v: any) => ({
          optionId: v.optionId as string, rank: (v.rank ?? null) as number | null,
        })),
        createdAt: iso(p.createdAt)!,
      };
    });
  }),

  pollCreate: protectedProcedure
    .input(z.object({
      question: z.string().trim().min(3).max(200),
      options: z.array(z.string().trim().min(1).max(80)).min(2).max(8),
      mode: z.enum(["single", "multi", "ranked"]),
      anonymous: z.boolean().default(false),
      closesAt: z.string().datetime().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      if (new Set(input.options.map((o) => o.toLowerCase())).size !== input.options.length) {
        throw badRequest("Options must be unique");
      }
      const poll = await db(c).commonPoll.create({
        data: {
          authorId: me(c), question: input.question, mode: input.mode,
          anonymous: input.anonymous,
          closesAt: input.closesAt ? new Date(input.closesAt) : null,
          options: { create: input.options.map((label, position) => ({ label, position })) },
        },
      });
      return { id: poll.id as string };
    }),

  pollVote: protectedProcedure
    .input(z.object({
      pollId: z.string().min(1),
      ballot: z.array(z.object({
        optionId: z.string().min(1),
        rank: z.number().int().min(1).max(8).nullable().optional(),
      })).min(1).max(8),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const poll = await db(c).commonPoll.findUnique({
        where: { id: input.pollId }, include: { options: true },
      }).catch(() => null);
      if (!poll) throw notFound("Poll not found");
      if (poll.closesAt && new Date(poll.closesAt) < new Date()) throw badRequest("This poll is closed");
      const problem = validateBallot(poll.mode, poll.options.map((o: any) => o.id), input.ballot);
      if (problem) throw badRequest(`Invalid ballot: ${problem}`);
      await db(c).commonPollVote.deleteMany({ where: { pollId: poll.id, userId: me(c) } });
      await db(c).commonPollVote.createMany({
        data: input.ballot.map((b) => ({
          pollId: poll.id, optionId: b.optionId, userId: me(c),
          rank: poll.mode === "ranked" ? b.rank : null,
        })),
      });
      return { pollId: poll.id as string };
    }),

  pollDelete: protectedProcedure
    .input(z.object({ pollId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const result = await db(c).commonPoll.deleteMany({
        where: { id: input.pollId, authorId: me(c) },
      });
      if (!result.count) throw notFound("Poll not found");
      return { id: input.pollId };
    }),

  /* ---------------- Common Map (region only) ---------------- */
  mapMe: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    const row = await db(c).mapOptIn.findUnique({ where: { userId: me(c) } }).catch(() => null);
    return row
      ? { region: row.region as string, visible: Boolean(row.visible) }
      : { region: null as string | null, visible: false };
  }),

  mapSave: protectedProcedure
    .input(z.object({
      region: z.string().trim().min(2).max(80).nullable(),
      visible: z.boolean(),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      if (!input.region) {
        await db(c).mapOptIn.deleteMany({ where: { userId: me(c) } });
        return { region: null as string | null, visible: false };
      }
      await db(c).mapOptIn.upsert({
        where: { userId: me(c) },
        create: { userId: me(c), region: input.region, visible: input.visible },
        update: { region: input.region, visible: input.visible },
      });
      return { region: input.region as string | null, visible: input.visible };
    }),

  mapRegions: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    const rows = await db(c).mapOptIn.findMany({
      where: { visible: true }, select: { region: true }, take: 5000,
    }).catch(() => []);
    return aggregateRegions(rows);
  }),

  mapPeople: protectedProcedure
    .input(z.object({ region: z.string().trim().min(1).max(80) }))
    .query(async ({ ctx, input }): Promise<PersonDTO[]> => {
      const c = ctx as Ctx;
      const rows = await db(c).mapOptIn.findMany({
        where: { visible: true, region: input.region },
        select: { userId: true }, take: 50,
      }).catch(() => []);
      const people = await usersById(c, rows.map((r: any) => r.userId));
      return rows
        .map((r: any) => people.get(r.userId))
        .filter((p: PersonDTO | undefined): p is PersonDTO => Boolean(p));
    }),

  /* ---------------- Common Journal ---------------- */
  journalList: protectedProcedure
    .input(z.object({
      scope: z.enum(["mine", "shared", "public"]).default("mine"),
      year: z.number().int().min(2020).max(2100).optional(),
      month: z.number().int().min(1).max(12).optional(),
    }).optional())
    .query(async ({ ctx, input }): Promise<JournalDTO[]> => {
      const c = ctx as Ctx;
      const scope = input?.scope ?? "mine";
      const range = input?.year
        ? rewindRange(input.month ? "month" : "year", input.year, input.month)
        : null;
      const follows = await db(c).follow.findMany({
        where: { followerId: me(c) }, select: { followingId: true },
      });
      const followingIds = new Set(follows.map((f: any) => f.followingId));
      const where: Record<string, unknown> = scope === "mine"
        ? { userId: me(c) }
        : scope === "public"
          ? { visibility: "public" }
          : { OR: [
              { sharedWith: { has: me(c) } },
              { visibility: "followers", userId: { in: [...followingIds] } },
            ] };
      if (range) where.entryDate = { gte: range.gte, lt: range.lt };
      const rows = await db(c).journalEntry.findMany({
        where, orderBy: { entryDate: "desc" }, take: 100,
      }).catch(() => []);
      const visible = rows.filter((r: any) =>
        canReadJournal(r, me(c), followingIds.has(r.userId)));
      const people = await usersById(c, visible.map((r: any) => r.userId));
      return visible.map((r: any) => ({
        id: r.id as string, title: r.title as string, body: r.body as string,
        mood: r.mood as string | null, entryDate: iso(r.entryDate)!,
        visibility: r.visibility as string,
        sharedWith: (r.sharedWith ?? []) as string[],
        mine: r.userId === me(c), author: people.get(r.userId) ?? null,
        createdAt: iso(r.createdAt)!, updatedAt: iso(r.updatedAt)!,
      }));
    }),

  journalSave: protectedProcedure
    .input(z.object({
      id: z.string().min(1).optional(),
      title: z.string().trim().min(1).max(140),
      body: z.string().trim().min(1).max(10000),
      mood: z.string().trim().max(40).optional(),
      entryDate: z.string().datetime(),
      visibility: z.enum(["private", "followers", "public"]),
      sharedWith: z.array(z.string().min(1)).max(20).default([]),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const data = {
        title: input.title, body: input.body, mood: input.mood ?? null,
        entryDate: new Date(input.entryDate), visibility: input.visibility,
        sharedWith: [...new Set(input.sharedWith)].filter((id) => id !== me(c)),
      };
      if (input.id) {
        const result = await db(c).journalEntry.updateMany({
          where: { id: input.id, userId: me(c) }, data,
        });
        if (!result.count) throw notFound("Journal entry not found");
        return { id: input.id };
      }
      const row = await db(c).journalEntry.create({ data: { userId: me(c), ...data } });
      return { id: row.id as string };
    }),

  journalDelete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await db(c).journalEntry.deleteMany({ where: { id: input.id, userId: me(c) } });
      return { id: input.id };
    }),

  /** Export payload; the client downloads it as JSON/Markdown. */
  journalExport: protectedProcedure.query(async ({ ctx }): Promise<{ exportedAt: string; entries: { title: string; body: string; mood: string | null; entryDate: string; visibility: string }[] }> => {
    const c = ctx as Ctx;
    const rows = await db(c).journalEntry.findMany({
      where: { userId: me(c) }, orderBy: { entryDate: "asc" }, take: 1000,
    }).catch(() => []);
    return {
      exportedAt: new Date().toISOString(),
      entries: rows.map((r: any) => ({
        title: r.title as string, body: r.body as string,
        mood: r.mood as string | null, entryDate: iso(r.entryDate)!,
        visibility: r.visibility as string,
      })),
    };
  }),

  /* ---------------- Common Challenges ---------------- */
  challengesList: protectedProcedure.query(async ({ ctx }): Promise<ChallengeDTO[]> => {
    const c = ctx as Ctx;
    const rows = await db(c).challenge.findMany({
      include: { participants: true }, orderBy: { endsAt: "asc" }, take: 30,
    }).catch(() => []);
    const people = await usersById(c, rows.map((r: any) => r.creatorId));
    return rows.map((r: any) => {
      const mine = r.participants.find((p: any) => p.userId === me(c));
      const state = challengeState(r, mine?.progress ?? 0);
      return {
        id: r.id as string, title: r.title as string,
        description: r.description as string | null, unit: r.unit as string,
        goalCount: r.goalCount as number, startsAt: iso(r.startsAt)!,
        endsAt: iso(r.endsAt)!, creator: people.get(r.creatorId) ?? null,
        mine: r.creatorId === me(c), joined: Boolean(mine),
        myProgress: (mine?.progress ?? 0) as number,
        participantCount: r.participants.length as number,
        finishedCount: r.participants.filter((p: any) => p.progress >= r.goalCount).length as number,
        phase: state.phase, percent: state.percent, done: state.done,
        createdAt: iso(r.createdAt)!,
      };
    });
  }),

  challengeCreate: protectedProcedure
    .input(z.object({
      title: z.string().trim().min(3).max(120),
      description: z.string().trim().max(500).optional(),
      unit: z.string().trim().min(1).max(30).default("times"),
      goalCount: z.number().int().min(1).max(10000),
      endsAt: z.string().datetime(),
    }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      if (new Date(input.endsAt) <= new Date()) throw badRequest("End date must be in the future");
      const row = await db(c).challenge.create({
        data: {
          creatorId: me(c), title: input.title, description: input.description ?? null,
          unit: input.unit, goalCount: input.goalCount, endsAt: new Date(input.endsAt),
          participants: { create: { userId: me(c) } },
        },
      });
      return { id: row.id as string };
    }),

  challengeJoin: protectedProcedure
    .input(z.object({ id: z.string().min(1), joined: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const challenge = await db(c).challenge.findUnique({ where: { id: input.id } }).catch(() => null);
      if (!challenge) throw notFound("Challenge not found");
      if (input.joined) {
        await db(c).challengeParticipant.upsert({
          where: { challengeId_userId: { challengeId: input.id, userId: me(c) } },
          create: { challengeId: input.id, userId: me(c) }, update: {},
        });
      } else {
        await db(c).challengeParticipant.deleteMany({
          where: { challengeId: input.id, userId: me(c) },
        });
      }
      return { id: input.id, joined: input.joined };
    }),

  challengeCheckin: protectedProcedure
    .input(z.object({ id: z.string().min(1), delta: z.number().int().min(-100).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const participant = await db(c).challengeParticipant.findUnique({
        where: { challengeId_userId: { challengeId: input.id, userId: me(c) } },
        include: { challenge: true },
      }).catch(() => null);
      if (!participant) throw forbidden("Join the challenge before checking in");
      if (new Date(participant.challenge.endsAt) < new Date()) throw badRequest("This challenge has ended");
      const progress = Math.max(0, participant.progress + input.delta);
      await db(c).challengeParticipant.update({
        where: { challengeId_userId: { challengeId: input.id, userId: me(c) } },
        data: { progress, lastCheckinAt: new Date() },
      });
      return { id: input.id, progress };
    }),

  challengeDelete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const result = await db(c).challenge.deleteMany({
        where: { id: input.id, creatorId: me(c) },
      });
      if (!result.count) throw notFound("Challenge not found");
      return { id: input.id };
    }),

  /* ---------------- Common Rewind (monthly + yearly) ---------------- */
  rewind: protectedProcedure
    .input(z.object({
      kind: z.enum(["month", "year"]).default("year"),
      year: z.number().int().min(2020).max(2100).optional(),
      month: z.number().int().min(1).max(12).optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const now = new Date();
      const kind = input?.kind ?? "year";
      const year = input?.year ?? now.getUTCFullYear();
      const month = input?.month ?? now.getUTCMonth() + 1;
      const { gte, lt } = rewindRange(kind, year, month);
      const range = { gte, lt };
      const [postRows, likeDates, likesGiven, likesReceived, followers, following, bookmarks, reposts, journalCount, challengeCount] =
        await Promise.all([
          db(c).post.findMany({
            where: { authorId: me(c), createdAt: range },
            select: {
              id: true, content: true, createdAt: true, imageUrl: true,
              _count: { select: { likes: true } },
            },
            take: 5000,
          }),
          db(c).like.findMany({ where: { userId: me(c), createdAt: range }, select: { createdAt: true }, take: 5000 }),
          db(c).like.count({ where: { userId: me(c), createdAt: range } }),
          db(c).like.count({ where: { post: { authorId: me(c) }, createdAt: range } }),
          db(c).follow.count({ where: { followingId: me(c), createdAt: range } }),
          db(c).follow.count({ where: { followerId: me(c), createdAt: range } }),
          db(c).bookmark.count({ where: { userId: me(c), createdAt: range } }),
          db(c).repost.count({ where: { userId: me(c), createdAt: range } }),
          db(c).journalEntry.count({ where: { userId: me(c), entryDate: range } }).catch(() => 0),
          db(c).challengeParticipant.count({ where: { userId: me(c), joinedAt: range } }).catch(() => 0),
        ]);
      const stats = aggregateRewind({
        posts: postRows.map((p: any) => ({ ...p, likeCount: p._count.likes })),
        activityDates: likeDates.map((r: any) => r.createdAt),
      });
      const mostLikedRow = stats.mostLikedPost
        ? postRows.find((p: any) => p.id === stats.mostLikedPost?.id) : null;
      return {
        kind, year, month: kind === "month" ? month : null,
        posts: stats.posts, activeDays: stats.activeDays,
        topHashtags: stats.topHashtags, postsByMonth: stats.postsByMonth,
        mostLikedPost: stats.mostLikedPost ? {
          id: stats.mostLikedPost.id, content: stats.mostLikedPost.content,
          likeCount: stats.mostLikedPost.likeCount,
          imageUrl: (mostLikedRow?.imageUrl ?? null) as string | null,
        } : null,
        likesGiven: likesGiven as number, likesReceived: likesReceived as number,
        followers: followers as number, following: following as number,
        bookmarks: bookmarks as number, reposts: reposts as number,
        journalEntries: journalCount as number, challengesJoined: challengeCount as number,
      };
    }),
});
