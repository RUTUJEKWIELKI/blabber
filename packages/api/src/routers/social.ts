import { assertPublishableLabel } from "../lib/content-policy";
import { askFeedback, isAskQuestion } from "../lib/ask-feedback";
import { notify } from "../lib/notifications";
import { profileDomain } from "../lib/domain-verification";
import { readPage } from "../lib/reader";
import { createSharedRateLimiter } from "../lib/rate-limit";
import { randomBytes } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { effectivePlaintextClosed, nativeCreationPolicyEnabled } from "../lib/native-private-chat";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import {
  readablePostIds,
  daysUntilAnniversary,
  domainTxtValue,
  filterPostsByVisibility,
  friendshipPair,
  friendshipYears,
  isMissingTableError,
  libreTranslateConfigured,
  loadViewerSocialSets,
  normalizeDomain,
  readingTimeMinutes,
  serializePostMeta,
  splitThread,
  translateText,
  upcomingBirthdays,
  validateStoryElements,
  verifyDomainToken,
  wordDiff,
  type StoryElement,
} from "../lib/social";
import { lockStoryForAccess, requireStoryInSnapshot, requireVisibleStory, visibleStoryMetas, storyCoAuthors } from "../lib/story-access";
import { VISIBLE_POST_WHERE, isPostVisible } from "../lib/post-visibility";
import { assertOwnedPostAudience, editPostMetaSchema, publishPostMetaSchema } from "../lib/publish-post-meta";

// Social layer (Etap 3, docs/social.md): friends + lists + post
// visibility, Stories 2.0, Profile 3.0, publishing editor (threads,
// articles, galleries, spoilers, policies, translation).
//
// ctx.db is `any`: the social models live in schema/social.prisma and the
// generated client is not committed, same convention as extras.ts.

const DAY_MS = 24 * 60 * 60 * 1000;
const userSelect = { id: true, name: true, username: true, image: true } as const;
const urlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^https?:\/\/\S+$/i.test(v), "Enter a full URL starting with https://");
type Person = { id: string; name: string; username: string | null; image: string | null };

// A custom audience with nobody in it would silently hide the story from
// everyone; the editor blocks it, and so must every API client.
const hasCustomAudience = (value: { audience: string; customAudienceIds?: string[] }) =>
  value.audience !== "custom" || Boolean(value.customAudienceIds?.length);
const customAudienceError = {
  path: ["customAudienceIds"],
  message: "Pick at least one person for a custom audience",
};

async function usersById(db: any, ids: string[]): Promise<Map<string, Person>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return new Map();
  const rows = await db.user.findMany({ where: { id: { in: unique } }, select: userSelect });
  return new Map(rows.map((row: Person) => [row.id, row]));
}

async function requireUser(db: any, userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { ...userSelect, isPrivate: true, username: true } });
  if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
  return user;
}

async function blockedEitherWay(db: any, me: string, other: string): Promise<boolean> {
  const row = await db.blockedUser.findFirst({
    where: { OR: [{ blockerId: me, blockedId: other }, { blockerId: other, blockedId: me }] },
    select: { blockerId: true },
  });
  return Boolean(row);
}

async function friendshipBetween(db: any, me: string, other: string) {
  const pair = friendshipPair(me, other);
  return db.friendship.findUnique({ where: { userAId_userBId: pair } });
}

function friendshipView(row: any, me: string, person: Person | undefined) {
  const otherId = row.userAId === me ? row.userBId : row.userAId;
  const now = new Date();
  return {
    user: person ?? { id: otherId, name: "", username: null, image: null },
    status: row.status as string,
    requestedByMe: row.requestedById === me,
    closeFriend: row.userAId === me ? row.closeByA : row.closeByB,
    markedMeClose: row.userAId === me ? row.closeByB : row.closeByA,
    since: row.since ? row.since.toISOString() : null,
    years: row.since ? friendshipYears(row.since, now) : 0,
    daysUntilAnniversary: row.since ? daysUntilAnniversary(row.since, now) : null,
  };
}

/**
 * Find or create the 1:1 DM with `other` and append a message (story
 * reactions/replies land in chat, like the chat router's own sends).
 * Respects blocks; a private recipient who does not follow the sender
 * gets a message request, mirroring chat.createDm.
 */
async function sendDmMessage(db: any, me: string, other: string, content: string) {
  // Story interactions cannot transparently create a plaintext DM in a mapped cutover deployment.
  if (process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED === "true") throw new TRPCError({code:"PRECONDITION_FAILED"});
  // Match ordinary DM creation: the same unordered pair lock prevents a story
  // reply from silently creating another plaintext conversation.
  const pair = JSON.stringify([me, other].sort());
  await db.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('chat.dm.pair'), hashtext(${pair}))`;
  if (await blockedEitherWay(db, me, other)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You cannot message this person" });
  }
  let conversation = await db.conversation.findFirst({
    where: {
      type: "dm",
      AND: [{ participants: { some: { userId: me } } }, { participants: { some: { userId: other } } }],
    },
    orderBy: [{ plaintextWritesClosed: "desc" }, { lastMessageAt: { sort:"desc", nulls:"last" } }, { id:"asc" }],
    include: { participants: true },
  });
  if (!conversation) {
    // An ordinary story reply cannot establish an encrypted device roster.
    // New private conversations are opened explicitly through chat.createDm.
    if (await nativeCreationPolicyEnabled(db)) throw new TRPCError({ code: "PRECONDITION_FAILED" });
    const [target, recipientFollowsMe] = await Promise.all([
      db.user.findUnique({ where: { id: other }, select: { isPrivate: true, chatWhoCanMessage: true } }),
      db.follow.findUnique({
        where: { followerId_followingId: { followerId: other, followingId: me } },
        select: { followerId: true },
      }),
    ]);
    const requestPending =
      target?.chatWhoCanMessage === "nobody" ||
      ((target?.isPrivate || target?.chatWhoCanMessage === "following") && !recipientFollowsMe);
    conversation = await db.conversation.create({
      data: {
        type: "dm",
        createdById: me,
        participants: {
          create: [
            { userId: me, status: "active" },
            { userId: other, status: requestPending ? "request" : "active" },
          ],
        },
      },
      include: { participants: true },
    });
  } else {
    await db.$queryRaw`SELECT id FROM "conversation" WHERE id=${conversation.id} FOR UPDATE`;
    const live = await db.conversation.findUnique({ where: { id: conversation.id }, select: { plaintextWritesClosed: true } });
    if (!live || await effectivePlaintextClosed(db, conversation.id, live.plaintextWritesClosed)) throw new TRPCError({ code: "PRECONDITION_FAILED" });
    const mine = await db.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId: conversation.id, userId: me } },
    });
    if (!mine || !["active", "left", "request"].includes(mine.status)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "You cannot message this person" });
    }
    if (mine.status !== "active") {
      await db.conversationParticipant.update({
        where: { conversationId_userId: { conversationId: conversation.id, userId: me }, status: mine.status },
        data: { status: "active", leftAt: null },
      });
    }
  }
  const message = await db.message.create({
    data: { conversationId: conversation.id, senderId: me, content: content.slice(0, 2000) },
  });
  await db.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: new Date() } });
  return { conversationId: conversation.id, messageId: message.id };
}

async function requireOwnPostMeta(db: any, me: string, postId: string) {
  const post = await db.post.findUnique({ where: { id: postId }, select: { id: true, authorId: true, parentId: true, content: true, deletedAt: true, moderation: { select: { postId: true } } } });
  if (!post || !isPostVisible(post)) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
  if (post.authorId !== me) throw new TRPCError({ code: "FORBIDDEN", message: "You can only change your own posts" });
  return post;
}

async function upsertPostMeta(db: any, me: string, postId: string, data: Record<string, unknown>) {
  // Closing a discussion or editing a spoiler on a legacy post must never
  // turn missing metadata into an implicitly public audience.
  const row = await db.postMetaSocial.upsert({
    where: { postId },
    create: { postId, authorId: me, ...data, visibility: data.visibility ?? "onlyMe" },
    update: data,
  });
  return serializePostMeta(row);
}

export function serializeStory(story: any, meta: any, me: string, seen: boolean) {
  const coAuthors: Array<{ userId: string; status: string }> = Array.isArray(meta?.coAuthors) ? meta.coAuthors : [];
  return {
    id: story.id,
    userId: story.userId,
    mediaUrl: story.mediaUrl ?? null,
    text: story.text ?? null,
    background: story.background ?? null,
    createdAt: story.createdAt.toISOString(),
    expiresAt: story.expiresAt.toISOString(),
    seen,
    mine: story.userId === me,
    audience: meta?.audience ?? "everyone",
    // Who else was chosen or invited is the author's business, not every
    // viewer's; a co-author still sees their own row and status.
    customAudience: story.userId === me && Array.isArray(meta?.customAudience) ? meta.customAudience : [],
    archived: Boolean(meta?.archived),
    highlightId: meta?.highlightId ?? null,
    mediaType: meta?.mediaType ?? (story.mediaUrl ? "image" : "text"),
    elements: validateStoryElements(meta?.elements ?? []),
    coAuthors: story.userId === me ? coAuthors : coAuthors.filter((row) => row.userId === me),
    myCoAuthorStatus: coAuthors.find((row) => row.userId === me)?.status ?? null,
  };
}

async function loadStoryMetas(db: any, storyIds: string[]): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  if (!storyIds.length) return map;
  try {
    const rows = await db.storyMeta.findMany({ where: { storyId: { in: storyIds } } });
    for (const row of rows) map.set(row.storyId, row);
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }
  return map;
}

/** Claim the parent row before editing retention metadata; expiry cleanup locks it too. */
async function lockStoryForRetention(tx: any, id: string): Promise<{ id: string; userId: string }> {
  const [story] = await tx.$queryRaw`SELECT id, "userId" FROM "story" WHERE id = ${id} FOR UPDATE`;
  if (!story) throw new TRPCError({ code: "NOT_FOUND", message: "That story is gone" });
  return story;
}

const readerLimit = createSharedRateLimiter({ name: "private-reader", limit: 20, windowMs: 60000 });

const domainLimit = createSharedRateLimiter({ name: "domain-verify", limit: 6, windowMs: 60_000 });
const expectedToken = z.string().max(128).nullable().optional();
function domainConflict(): never {
  throw new TRPCError({ code: "CONFLICT", message: "Domain verification changed" });
}

export const socialRouter = router({
  readPage: protectedProcedure.input(z.object({ url: z.string().max(2048) })).mutation(async ({ ctx, input }) => {
    if (!await readerLimit.allow(ctx.session.user.id)) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
    try { return await readPage(input.url); }
    catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Page unavailable" }); }
  }),
  // -----------------------------------------------------------------------
  // Friends
  // -----------------------------------------------------------------------
  friendsOverview: protectedProcedure.query(async ({ ctx }) => {
    const db = ctx.db as any;
    const me = ctx.session.user.id;
    const [rows, lists, prefs] = await Promise.all([
      db.friendship.findMany({
        where: { OR: [{ userAId: me }, { userBId: me }] },
        orderBy: { updatedAt: "desc" },
        take: 500,
      }),
      db.friendList.findMany({
        where: { ownerId: me },
        include: { members: { select: { userId: true } } },
        orderBy: { createdAt: "asc" },
      }),
      db.socialPrefs.findUnique({ where: { userId: me } }),
    ]);
    const otherIds = rows.map((row: any) => (row.userAId === me ? row.userBId : row.userAId));
    const memberIds = lists.flatMap((list: any) => list.members.map((m: any) => m.userId));
    const people = await usersById(db, [...otherIds, ...memberIds]);
    const accepted = rows.filter((row: any) => row.status === "accepted");
    const birthdayReminders = Boolean(prefs?.birthdayReminders);
    let birthdays: Array<ReturnType<typeof upcomingBirthdays>[number] & { user: Person }> = [];
    if (birthdayReminders && accepted.length) {
      const friendIds = accepted.map((row: any) => (row.userAId === me ? row.userBId : row.userAId));
      const birthdayRows = await db.user.findMany({
        where: { id: { in: friendIds } },
        select: { id: true, birthdayDay: true, birthdayMonth: true, showBirthday: true },
      });
      birthdays = upcomingBirthdays(birthdayRows, new Date(), 30)
        .filter((row) => people.has(row.userId))
        .map((row) => ({ ...row, user: people.get(row.userId)! }));
    }
    return {
      friends: accepted.map((row: any) => friendshipView(row, me, people.get(row.userAId === me ? row.userBId : row.userAId))),
      incoming: rows
        .filter((row: any) => row.status === "pending" && row.requestedById !== me)
        .map((row: any) => friendshipView(row, me, people.get(row.userAId === me ? row.userBId : row.userAId))),
      outgoing: rows
        .filter((row: any) => row.status === "pending" && row.requestedById === me)
        .map((row: any) => friendshipView(row, me, people.get(row.userAId === me ? row.userBId : row.userAId))),
      lists: lists.map((list: any) => ({
        id: list.id,
        name: list.name,
        members: list.members
          .map((m: any) => people.get(m.userId))
          .filter(Boolean) as Person[],
      })),
      birthdayReminders,
      upcomingBirthdays: birthdays,
    };
  }),

  friendshipState: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      if (input.userId === me) return { state: "self" as const, closeFriend: false, since: null as string | null };
      const row = await friendshipBetween(db, me, input.userId);
      if (!row) return { state: "none" as const, closeFriend: false, since: null };
      const state =
        row.status === "accepted" ? ("friends" as const) : row.requestedById === me ? ("outgoing" as const) : ("incoming" as const);
      return {
        state,
        closeFriend: row.userAId === me ? row.closeByA : row.closeByB,
        since: row.since ? row.since.toISOString() : null,
      };
    }),

  requestFriend: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      if (input.userId === me) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot add yourself" });
      await requireUser(db, input.userId);
      if (await blockedEitherWay(db, me, input.userId)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot add this person" });
      }
      const existing = await friendshipBetween(db, me, input.userId);
      if (existing?.status === "accepted") return { state: "friends" as const };
      if (existing?.status === "pending") {
        if (existing.requestedById === me) return { state: "outgoing" as const };
        // They already asked me: asking back accepts.
        await db.friendship.update({
          where: { id: existing.id },
          data: { status: "accepted", since: new Date() },
        });
        return { state: "friends" as const };
      }
      await db.friendship.create({
        data: { ...friendshipPair(me, input.userId), requestedById: me, status: "pending" },
      });
      return { state: "outgoing" as const };
    }),

  respondFriend: protectedProcedure
    .input(z.object({ userId: z.string().min(1), accept: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const row = await friendshipBetween(db, me, input.userId);
      if (!row || row.status !== "pending" || row.requestedById === me) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That invitation is gone" });
      }
      if (!input.accept) {
        await db.friendship.delete({ where: { id: row.id } });
        return { state: "none" as const };
      }
      await db.friendship.update({ where: { id: row.id }, data: { status: "accepted", since: new Date() } });
      return { state: "friends" as const };
    }),

  removeFriend: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const row = await friendshipBetween(db, me, input.userId);
      if (row) await db.friendship.delete({ where: { id: row.id } });
      // Drop them from my lists too, so list visibility ends with the friendship.
      const myLists = await db.friendList.findMany({ where: { ownerId: me }, select: { id: true } });
      if (myLists.length) {
        await db.friendListMember.deleteMany({
          where: { listId: { in: myLists.map((list: any) => list.id) }, userId: input.userId },
        });
      }
      return { state: "none" as const };
    }),

  setCloseFriend: protectedProcedure
    .input(z.object({ userId: z.string().min(1), close: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const row = await friendshipBetween(db, me, input.userId);
      if (!row || row.status !== "accepted") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only friends can be close friends" });
      }
      await db.friendship.update({
        where: { id: row.id },
        data: row.userAId === me ? { closeByA: input.close } : { closeByB: input.close },
      });
      return { closeFriend: input.close };
    }),

  createFriendList: protectedProcedure
    .input(z.object({ name: z.string().trim().min(1).max(60) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const count = await db.friendList.count({ where: { ownerId: ctx.session.user.id } });
      if (count >= 20) throw new TRPCError({ code: "BAD_REQUEST", message: "You already have 20 lists" });
      const list = await db.friendList.create({ data: { ownerId: ctx.session.user.id, name: input.name } });
      return { id: list.id, name: list.name };
    }),

  renameFriendList: protectedProcedure
    .input(z.object({ listId: z.string().min(1), name: z.string().trim().min(1).max(60) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const result = await db.friendList.updateMany({
        where: { id: input.listId, ownerId: ctx.session.user.id },
        data: { name: input.name },
      });
      if (!result.count) throw new TRPCError({ code: "NOT_FOUND", message: "That list does not exist" });
      return { id: input.listId, name: input.name };
    }),

  deleteFriendList: protectedProcedure
    .input(z.object({ listId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const result = await db.friendList.deleteMany({ where: { id: input.listId, ownerId: ctx.session.user.id } });
      if (!result.count) throw new TRPCError({ code: "NOT_FOUND", message: "That list does not exist" });
      return { deleted: true };
    }),

  setFriendListMembers: protectedProcedure
    .input(z.object({ listId: z.string().min(1), userIds: z.array(z.string().min(1)).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const list = await db.friendList.findFirst({ where: { id: input.listId, ownerId: me }, select: { id: true } });
      if (!list) throw new TRPCError({ code: "NOT_FOUND", message: "That list does not exist" });
      // Lists hold friends only; silently drop anyone who is not one.
      const sets = await loadViewerSocialSets(db, me);
      const memberIds = [...new Set(input.userIds)].filter((id) => sets.friendAuthorIds.has(id));
      await db.friendListMember.deleteMany({ where: { listId: list.id } });
      if (memberIds.length) {
        await db.friendListMember.createMany({
          data: memberIds.map((userId) => ({ listId: list.id, userId })),
          skipDuplicates: true,
        });
      }
      return { memberIds };
    }),

  setBirthdayReminders: protectedProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      await db.socialPrefs.upsert({
        where: { userId: ctx.session.user.id },
        create: { userId: ctx.session.user.id, birthdayReminders: input.enabled },
        update: { birthdayReminders: input.enabled },
      });
      return { birthdayReminders: input.enabled };
    }),

  /** Shared memories: older posts by either of us that mention the other
   *  or carry a photo. Friends only. */
  memories: protectedProcedure
    .input(z.object({ userId: z.string().min(1), limit: z.number().int().min(1).max(30).default(20) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const row = await friendshipBetween(db, me, input.userId);
      if (!row || row.status !== "accepted") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Memories are only for friends" });
      }
      const [meUser, friend] = await Promise.all([requireUser(db, me), requireUser(db, input.userId)]);
      const mentionOf = (username: string | null) =>
        username ? { content: { contains: `@${username}`, mode: "insensitive" } } : null;
      const criteria: unknown[] = [{ imageUrl: { not: null } }];
      const mentionMe = mentionOf(meUser.username);
      const mentionFriend = mentionOf(friend.username);
      if (mentionMe) criteria.push({ authorId: input.userId, ...mentionMe });
      if (mentionFriend) criteria.push({ authorId: me, ...mentionFriend });
      const posts = await db.post.findMany({
        where: {
          ...VISIBLE_POST_WHERE,
          authorId: { in: [me, input.userId] },
          parentId: null,
          createdAt: { lt: new Date(Date.now() - 7 * DAY_MS) },
          OR: criteria,
        },
        orderBy: { createdAt: "desc" },
        take: input.limit * 2,
        select: { id: true, authorId: true, content: true, imageUrl: true, createdAt: true },
      });
      const visible = await filterPostsByVisibility(db, posts, me, { requirePreview: true });
      const people = await usersById(db, [me, input.userId]);
      return {
        items: visible.slice(0, input.limit).map((post: any) => ({
          id: post.id,
          content: post.content,
          imageUrl: post.imageUrl ?? null,
          createdAt: post.createdAt.toISOString(),
          author: people.get(post.authorId) ?? { id: post.authorId, name: "", username: null, image: null },
        })),
      };
    }),

  // -----------------------------------------------------------------------
  // Publishing editor: meta, threads, articles, best reply, diff, translate
  // -----------------------------------------------------------------------
  setPostMeta: protectedProcedure
    .input(editPostMetaSchema.safeExtend({ postId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const { postId, ...data } = input;
      return ctx.db.$transaction(async (tx) => {
        const post = await requireOwnPostMeta(tx, me, postId);
        if (post.parentId && (data.visibility !== undefined || data.friendsListId !== undefined)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Replies inherit their audience" });
        }
        await assertOwnedPostAudience(tx, me, data, { parentId: post.parentId });
        return { meta: await upsertPostMeta(tx, me, postId, data) };
      });
    }),

  postMeta: protectedProcedure
    .input(z.object({ postId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const post = await db.post.findUnique({ where: { id: input.postId }, select: { id: true, authorId: true, deletedAt: true, moderation: { select: { postId: true } } } });
      if (!post || !isPostVisible(post)) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      const [visible] = await filterPostsByVisibility(db, [post], me);
      if (!visible) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      return { meta: visible._social };
    }),

  createThread: protectedProcedure
    .input(
      publishPostMetaSchema.safeExtend({ text: z.string().trim().min(1).max(5600) }),
    )
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const parts = splitThread(input.text, 280);
      for (const part of parts) assertPublishableLabel({ content: part, contentWarning: input.contentWarning });
      if (!parts.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Write something first" });
      if (parts.length > 20) throw new TRPCError({ code: "BAD_REQUEST", message: "Threads can have at most 20 posts" });
      const { text: _text, ...publication } = input;
      return ctx.db.$transaction(async (tx) => {
        await assertOwnedPostAudience(tx, me, publication);
        const created: Array<{ id: string; position: number }> = [];
        let threadId = "";
        for (const [index, part] of parts.entries()) {
          const post = await tx.post.create({
            data: { content: part, authorId: me, parentId: null },
            select: { id: true },
          });
          if (index === 0) threadId = post.id;
          await tx.postMetaSocial.create({ data: {
            ...publication,
            authorId: me, postId: post.id, kind: "thread",
            threadId, threadPosition: index + 1, threadTotal: parts.length,
          } });
          created.push({ id: post.id, position: index + 1 });
        }
        return { threadId, posts: created };
      }, { timeout: 15_000 });
    }),

  createArticle: protectedProcedure
    .input(
      publishPostMetaSchema.safeExtend({
        title: z.string().trim().min(1).max(140),
        content: z.string().trim().min(1).max(20000),
        imageUrl: urlSchema.nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      assertPublishableLabel(input);
      const { title, content, imageUrl, ...publication } = input;
      return ctx.db.$transaction(async (tx) => {
        await assertOwnedPostAudience(tx, me, publication, { imageUrl });
        const post = await tx.post.create({
          data: { content, authorId: me, parentId: null, imageUrl: imageUrl ?? publication.gallery?.[0] ?? null },
          select: { id: true },
        });
        const meta = await tx.postMetaSocial.create({
          data: { ...publication, authorId: me, postId: post.id, kind: "article", title },
        });
        return { id: post.id, meta: serializePostMeta(meta), readingTimeMinutes: readingTimeMinutes(content) };
      });
    }),

  threadPosts: protectedProcedure
    .input(z.object({ threadId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const metas = await db.postMetaSocial.findMany({
        where: { threadId: input.threadId },
        orderBy: { threadPosition: "asc" },
      });
      if (!metas.length) return { items: [] };
      const posts = await db.post.findMany({
        where: { id: { in: metas.map((m: any) => m.postId) }, ...VISIBLE_POST_WHERE },
        select: { id: true, authorId: true, content: true, imageUrl: true, createdAt: true },
      });
      const byId = new Map(posts.map((post: any) => [post.id, post]));
      const ordered = metas.map((m: any) => byId.get(m.postId)).filter(Boolean);
      const visible = await filterPostsByVisibility(db, ordered, me, { requirePreview: true });
      return {
        items: visible.map((post: any) => ({
          id: post.id,
          content: post.content,
          imageUrl: post.imageUrl ?? null,
          createdAt: post.createdAt.toISOString(),
          position: post._social?.threadPosition ?? null,
          total: post._social?.threadTotal ?? null,
        })),
      };
    }),

  setDiscussionClosed: protectedProcedure
    .input(z.object({ postId: z.string().min(1), closed: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      await requireOwnPostMeta(db, me, input.postId);
      const meta = await upsertPostMeta(db, me, input.postId, { discussionClosed: input.closed });
      return { meta };
    }),

  askFeedback: protectedProcedure
    .input(z.object({ mode: z.enum(["respond", "mine"]) }))
    .query(({ ctx, input }) => askFeedback(ctx.db, ctx.session.user.id, input.mode)),

  pinBestReply: protectedProcedure
    .input(z.object({ postId: z.string().min(1), replyId: z.string().min(1).nullish() }))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      // Concurrent selections can serialize in either order. Retry the
      // complete snapshot once; never retry just the notification.
      for (let attempt = 0; ; attempt++) {
        try {
          return await ctx.db.$transaction(async tx => {
            const post = await requireOwnPostMeta(tx, me, input.postId);
            const ask = isAskQuestion(post);
            const reply = input.replyId ? await tx.post.findUnique({
              where: { id: input.replyId },
              select: { id: true, parentId: true, authorId: true },
            }) : null;
            const ids = input.replyId ? [post.id, input.replyId] : [post.id];
            const allowed = await readablePostIds(tx, me, ids);
            if (!allowed.has(post.id)) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
            if (input.replyId && (!reply || reply.parentId !== post.id || !allowed.has(reply.id) ||
                (ask && reply.authorId === me))) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "That reply does not belong to this post" });
            }

            const meta = await upsertPostMeta(tx, me, post.id, { bestReplyId: reply?.id ?? null });
            if (ask && reply) {
              // Selecting a helpful reply is the signal, not a heuristic
              // about reply length. Consume even a muted delivery attempt.
              const first = await tx.askFeedbackReceipt.createMany({
                data: [{ postId: post.id }], skipDuplicates: true,
              });
              if (first.count === 1) {
                await notify(tx, { actorId: me, recipientIds: [reply.authorId], type: "HELPFUL", postId: reply.id });
              }
            }
            return { meta };
          }, { isolationLevel: "RepeatableRead" });
        } catch (error) {
          if (attempt || (error as { code?: string })?.code !== "P2034") throw error;
        }
      }
    }),

  editHistoryDiff: protectedProcedure
    .input(z.object({ postId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db;
      const post = await db.post.findUnique({ where: { id: input.postId }, select: { id: true, authorId: true, content: true, deletedAt: true, moderation: { select: { postId: true } } } });
      // Versions have no audience snapshot; current access is not retroactive.
      if (!post || post.authorId !== ctx.session.user.id ||
          !(await filterPostsByVisibility(db, [post], ctx.session.user.id)).length) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      const rows = await db.postEditHistory.findMany({
        where: { postId: input.postId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 20,
      });
      // Only the most recent prior version is adjacent to current content.
      // Keep that end of the history when applying the 20-row limit.
      return {
        items: rows.map((row, index) => {
          const next = rows[index - 1]?.content ?? post.content;
          return {
            id: row.id,
            createdAt: row.createdAt.toISOString(),
            before: row.content,
            after: next,
            diff: wordDiff(row.content, next),
          };
        }),
      };
    }),

  translationStatus: protectedProcedure.query(() => ({ configured: libreTranslateConfigured() })),

  translatePost: protectedProcedure
    .input(z.object({ postId: z.string().min(1), target: z.string().trim().min(2).max(8) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      if (!libreTranslateConfigured()) return { configured: false as const, translated: null, detectedLanguage: null };
      const post = await db.post.findUnique({
        where: { id: input.postId },
        select: { id: true, authorId: true, content: true, deletedAt: true, moderation: { select: { postId: true } } },
      });
      if (!post || !isPostVisible(post)) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      if (!(await filterPostsByVisibility(db, [post], me)).length) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }
      try {
        const result = await translateText(post.content, input.target);
        return { configured: true as const, translated: result.translated, detectedLanguage: result.detectedLanguage, degraded: false };
      } catch {
        // RC1 degradation: LibreTranslate down/slow is not a 502 — the
        // post stays readable untranslated (web already handles null).
        return { configured: true as const, translated: null, detectedLanguage: null, degraded: true };
      }
    }),

  // -----------------------------------------------------------------------
  // Stories 2.0
  // -----------------------------------------------------------------------
  listStories2: protectedProcedure.query(({ ctx }) => ctx.db.$transaction(async (db: any) => {
    const me = ctx.session.user.id;
    const [follows, friends] = await Promise.all([
      db.follow.findMany({ where: { followerId: me }, select: { followingId: true } }),
      db.friendship.findMany({ where: { status: "accepted", OR: [{ userAId: me }, { userBId: me }] },
        select: { userAId: true, userBId: true } }),
    ]);
    // Candidates are not grants. The audience resolver checks current close-friend flags.
    const authorIds = [...new Set([me, ...follows.map((row: any) => row.followingId),
      ...friends.map((row: any) => row.userAId === me ? row.userBId : row.userAId)])];
    const rows = await db.story.findMany({
      where: { userId: { in: authorIds }, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
    // Co-authored stories from people I do not follow still show for me.
    const coAuthoredMetas = await db.storyMeta.findMany({
      where: { authorId: { not: me }, archived: false, coAuthors: { array_contains: [{ userId: me, status: "accepted" }] } },
      select: { storyId: true }, orderBy: { createdAt: "desc" }, take: 200,
    });
    const rowIds = new Set(rows.map((row: any) => row.id));
    const extraIds = coAuthoredMetas.map((meta: any) => meta.storyId).filter((id: string) => !rowIds.has(id));
    const extraRows = extraIds.length
      ? await db.story.findMany({ where: { id: { in: extraIds }, expiresAt: { gt: new Date() } } })
      : [];
    const all = [...rows, ...extraRows];
    if (!all.length) return { items: [] };
    const [metas, views, people] = await Promise.all([
      visibleStoryMetas(db, me, all, { surface: "feed" }),
      db.storyView.findMany({ where: { userId: me, storyId: { in: all.map((row: any) => row.id) } }, select: { storyId: true } }),
      usersById(db, all.map((row: any) => row.userId)),
    ]);
    const seen = new Set<string>(views.map((view: any) => view.storyId));
    const groups = new Map<string, ReturnType<typeof serializeStory>[]>();
    for (const story of all) {
      if (!metas.has(story.id)) continue;
      const meta = metas.get(story.id);
      const list = groups.get(story.userId) ?? [];
      list.push(serializeStory(story, meta, me, seen.has(story.id) || story.userId === me));
      groups.set(story.userId, list);
    }
    const items = [...groups.entries()].map(([userId, stories]) => ({
      user: people.get(userId) ?? { id: userId, name: "", username: null, image: null },
      stories: stories.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    }));
    // Mine first, then unseen groups, then the rest.
    items.sort((a, b) => {
      const score = (group: (typeof items)[number]) =>
        group.user.id === me ? 0 : group.stories.some((story) => !story.seen) ? 1 : 2;
      return score(a) - score(b);
    });
    return { items };
  }, { isolationLevel: "RepeatableRead" })),

  createStory2: protectedProcedure
    .input(
      z
        .object({
          mediaUrl: urlSchema.nullish(),
          text: z.string().trim().min(1).max(280).nullish(),
          background: z.string().trim().min(1).max(60).nullish(),
          mediaType: z.enum(["image", "video", "text"]).default("text"),
          audience: z.enum(["everyone", "closeFriends", "custom"]).default("everyone"),
          customAudienceIds: z.array(z.string().min(1)).max(200).optional(),
          coAuthorIds: z.array(z.string().min(1)).max(5).optional(),
          elements: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
        })
        .refine((value) => Boolean(value.mediaUrl || value.text || value.elements?.length), {
          message: "Add a photo or some text to your story",
        })
        .refine(hasCustomAudience, customAudienceError),
    )
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const elements = validateStoryElements(input.elements ?? []);
      // The schema refine sees the raw layer count; incomplete layers are
      // dropped by validation, so re-check what would actually publish.
      if (!input.mediaUrl && !input.text && !elements.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Add a photo or some text to your story" });
      }
      const coAuthorIds = [...new Set(input.coAuthorIds ?? [])].filter((id) => id !== me);
      for (const id of coAuthorIds) await requireUser(ctx.db, id);
      // A story without metadata is a legacy story visible to everyone.
      // Commit the content and its visibility rules together, or neither.
      return ctx.db.$transaction(async (tx) => {
        const story = await tx.story.create({
          data: {
            userId: me,
            mediaUrl: input.mediaUrl ?? null,
            text: input.text ?? null,
            background: input.background ?? null,
            expiresAt: new Date(Date.now() + DAY_MS),
          },
        });
        const meta = await tx.storyMeta.create({
          data: {
            storyId: story.id,
            authorId: me,
            audience: input.audience,
            customAudience: input.audience === "custom" ? [...new Set(input.customAudienceIds ?? [])] : undefined,
            coAuthors: coAuthorIds.length ? coAuthorIds.map((userId) => ({ userId, status: "invited" })) : undefined,
            elements: elements.length ? elements : undefined,
            mediaType: input.mediaUrl ? input.mediaType : "text",
          },
        });
        return { story: serializeStory(story, meta, me, true) };
      });
    }),

  setStoryAudience: protectedProcedure
    .input(
      z.object({
        storyId: z.string().min(1),
        audience: z.enum(["everyone", "closeFriends", "custom"]),
        customAudienceIds: z.array(z.string().min(1)).max(200).optional(),
      }).refine(hasCustomAudience, customAudienceError),
    )
    .mutation(({ ctx, input }) => ctx.db.$transaction(async (db: any) => {
      const me = ctx.session.user.id;
      const story = await lockStoryForRetention(db, input.storyId);
      if (story.userId !== me) throw new TRPCError({ code: "FORBIDDEN", message: "Only the author controls the audience" });
      await db.storyMeta.upsert({
        where: { storyId: story.id },
        create: {
          storyId: story.id,
          authorId: me,
          audience: input.audience,
          customAudience: input.audience === "custom" ? [...new Set(input.customAudienceIds ?? [])] : null,
        },
        update: {
          audience: input.audience,
          customAudience: input.audience === "custom" ? [...new Set(input.customAudienceIds ?? [])] : null,
        },
      });
      return { audience: input.audience };
    }, { isolationLevel: "ReadCommitted" })),

  archiveStory: protectedProcedure
    .input(z.object({ storyId: z.string().min(1), archived: z.boolean() }))
    .mutation(({ ctx, input }) => ctx.db.$transaction(async (db: any) => {
      const me = ctx.session.user.id;
      const story = await lockStoryForRetention(db, input.storyId);
      if (story.userId !== me) throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can archive a story" });
      await db.storyMeta.upsert({
        where: { storyId: story.id },
        create: { storyId: story.id, authorId: me, archived: input.archived },
        update: { archived: input.archived },
      });
      return { archived: input.archived };
    }, { isolationLevel: "ReadCommitted" })),

  /** Private archive: my archived or expired stories. */
  myStoryArchive: protectedProcedure.query(async ({ ctx }) => {
    const db = ctx.db as any;
    const me = ctx.session.user.id;
    const rows = await db.story.findMany({
      where: { userId: me },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const metas = await loadStoryMetas(db, rows.map((row: any) => row.id));
    const now = new Date();
    return {
      items: rows
        .filter((story: any) => metas.get(story.id)?.archived || story.expiresAt <= now)
        .map((story: any) => serializeStory(story, metas.get(story.id) ?? null, me, true)),
    };
  }),

  listHighlights: protectedProcedure
    .input(z.object({ userId: z.string().min(1), previewAsOther: z.boolean().optional() }))
    .query(({ ctx, input }) => ctx.db.$transaction(async (db: any) => {
      // Preview downgrades the owner to a stranger: close-friends /
      // custom-audience stories must not appear in the preview.
      const me = input.previewAsOther && input.userId === ctx.session.user.id ? "" : ctx.session.user.id;
      const highlights = await db.storyHighlight.findMany({
        where: { ownerId: input.userId },
        orderBy: { createdAt: "asc" },
      });
      if (!highlights.length) return { items: [] };
      const metas = await db.storyMeta.findMany({
        where: { authorId: input.userId, highlightId: { in: highlights.map((row: any) => row.id) } },
        select: { storyId: true },
      });
      const stories = metas.length
        ? await db.story.findMany({ where: { userId: input.userId, id: { in: metas.map((meta: any) => meta.storyId) } } })
        : [];
      const visible = await visibleStoryMetas(db, ctx.session.user.id, stories, { surface: "highlight", previewAsOther: !me });
      return {
        // Highlights with no story this viewer can see are just clutter
        // (including legacy empties left by a failed two-step create).
        items: highlights.flatMap((highlight: any) => {
          const readable = stories
            .filter((story: any) => visible.get(story.id)?.highlightId === highlight.id)
            .map((story: any) => serializeStory(story, visible.get(story.id), me, true));
          if (!readable.length) return [];
          // The editor copies a story image into the cover. Do not retain a
          // cover URL from a story the viewer is no longer allowed to see.
          const showCover = me === input.userId || readable.some((s: { mediaUrl: string | null }) => s.mediaUrl === highlight.coverUrl);
          return [{ id: highlight.id, title: highlight.title, coverUrl: showCover ? highlight.coverUrl ?? null : null, stories: readable }];
        }),
      };
    }, { isolationLevel: "RepeatableRead" })),

  createHighlight: protectedProcedure
    .input(z.object({
      title: z.string().trim().min(1).max(40),
      coverUrl: urlSchema.nullish(),
      storyId: z.string().min(1).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      if (!input.storyId) {
        const highlight = await db.storyHighlight.create({
          data: { ownerId: me, title: input.title, coverUrl: input.coverUrl ?? null },
        });
        return { id: highlight.id, title: highlight.title };
      }
      const storyId = input.storyId;
      // Create-and-attach in one transaction: a failed attach leaves no
      // empty highlight behind, and retrying the same save after a lost
      // response returns the highlight it already made instead of a copy.
      return db.$transaction(async (tx: any) => {
        const story = await lockStoryForRetention(tx, storyId);
        if (story.userId !== me) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only your own stories can be highlighted" });
        }
        const meta = await tx.storyMeta.findUnique({ where: { storyId: story.id } });
        if (meta?.highlightId) {
          const existing = await tx.storyHighlight.findFirst({
            where: { id: meta.highlightId, ownerId: me, title: input.title },
            select: { id: true, title: true },
          });
          if (existing) return existing;
        }
        const highlight = await tx.storyHighlight.create({
          data: { ownerId: me, title: input.title, coverUrl: input.coverUrl ?? null },
        });
        await tx.storyMeta.upsert({
          where: { storyId: story.id },
          create: { storyId: story.id, authorId: me, highlightId: highlight.id },
          update: { highlightId: highlight.id },
        });
        return { id: highlight.id, title: highlight.title };
      });
    }),

  deleteHighlight: protectedProcedure
    .input(z.object({ highlightId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const result = await db.storyHighlight.deleteMany({ where: { id: input.highlightId, ownerId: me } });
      if (!result.count) throw new TRPCError({ code: "NOT_FOUND", message: "That highlight does not exist" });
      await db.storyMeta.updateMany({ where: { highlightId: input.highlightId, authorId: me }, data: { highlightId: null } });
      return { deleted: true };
    }),

  addStoryToHighlight: protectedProcedure
    .input(z.object({ storyId: z.string().min(1), highlightId: z.string().min(1).nullish() }))
    .mutation(({ ctx, input }) => ctx.db.$transaction(async (db: any) => {
      const me = ctx.session.user.id;
      const story = await lockStoryForRetention(db, input.storyId);
      if (story.userId !== me) throw new TRPCError({ code: "FORBIDDEN", message: "Only your own stories can be highlighted" });
      if (input.highlightId) {
        const highlight = await db.storyHighlight.findFirst({
          where: { id: input.highlightId, ownerId: me },
          select: { id: true },
        });
        if (!highlight) throw new TRPCError({ code: "NOT_FOUND", message: "That highlight does not exist" });
      }
      await db.storyMeta.upsert({
        where: { storyId: story.id },
        create: { storyId: story.id, authorId: me, highlightId: input.highlightId ?? null },
        update: { highlightId: input.highlightId ?? null },
      });
      return { highlightId: input.highlightId ?? null };
    }, { isolationLevel: "ReadCommitted" })),

  respondCoAuthor: protectedProcedure
    .input(z.object({ storyId: z.string().min(1), accept: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const { meta } = await requireVisibleStory(db, me, input.storyId, { surface: "invitation" });
      const coAuthors = storyCoAuthors(meta?.coAuthors);
      const next = coAuthors.map((row) =>
        row.userId === me ? { ...row, status: input.accept ? "accepted" : "declined" } : row,
      );
      // Do not overwrite another co-author's concurrent decision or restore a revoked invitation.
      const result = await db.storyMeta.updateMany({
        where: { storyId: input.storyId, authorId: meta!.authorId, archived: false, coAuthors: { equals: meta!.coAuthors } },
        data: { coAuthors: next },
      });
      if (!result.count) throw new TRPCError({ code: "CONFLICT" });
      return { status: input.accept ? "accepted" : "declined" };
    }),

  /** Co-author invitations waiting for me. */
  coAuthorInvites: protectedProcedure.query(({ ctx }) => ctx.db.$transaction(async (db: any) => {
    const me = ctx.session.user.id;
    const invited = await db.storyMeta.findMany({
      where: { archived: false, coAuthors: { array_contains: [{ userId: me, status: "invited" }] } },
      select: { storyId: true, authorId: true }, orderBy: { createdAt: "desc" }, take: 200,
    });
    if (!invited.length) return { items: [] };
    const [stories, people] = await Promise.all([
      db.story.findMany({ where: { id: { in: invited.map((meta: any) => meta.storyId) }, expiresAt: { gt: new Date() } } }),
      usersById(db, invited.map((meta: any) => meta.authorId)),
    ]);
    const visible = await visibleStoryMetas(db, me, stories, { surface: "invitation" });
    return {
      items: stories.filter((story: any) => visible.has(story.id))
        .map((story: any) => ({
          story: serializeStory(story, visible.get(story.id), me, false),
          author: people.get(story.userId) ?? { id: story.userId, name: "", username: null, image: null },
        })),
    };
  }, { isolationLevel: "RepeatableRead" })),

  interactStory: protectedProcedure
    .input(
      z.object({
        storyId: z.string().min(1),
        elementId: z.string().min(1).max(40),
        kind: z.enum(["poll", "quiz", "question", "countdown"]),
        value: z.string().trim().min(1).max(500),
      }),
    )
    .mutation(({ ctx, input }) => ctx.db.$transaction(async (db: any) => {
      const me = ctx.session.user.id;
      await lockStoryForAccess(db, input.storyId);
      const { story, meta } = await requireStoryInSnapshot(db, me, input.storyId);
      const elements: StoryElement[] = validateStoryElements(meta?.elements ?? []);
      const element = elements.find((el) => el.id === input.elementId);
      if (!element || element.type !== input.kind) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That story element does not exist" });
      }
      let value = input.value;
      let correct: boolean | null = null;
      if (element.type === "poll" || element.type === "quiz") {
        const index = Number(value);
        if (!Number.isInteger(index) || index < 0 || index >= element.options.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of the options" });
        }
        value = String(index);
        if (element.type === "quiz") correct = index === element.correctIndex;
      }
      await db.storyInteraction.upsert({
        where: {
          storyId_userId_elementId_kind: { storyId: story.id, userId: me, elementId: input.elementId, kind: input.kind },
        },
        create: { storyId: story.id, userId: me, elementId: input.elementId, kind: input.kind, value },
        update: { value },
      });
      // Text answers and reminder subscriptions are private. Only closed-choice
      // votes have public aggregates; never use other people's answers as keys.
      const counts: Record<string, number> = {};
      let total = 0;
      if (element.type === "poll" || element.type === "quiz") {
        const votes = await db.storyInteraction.groupBy({
          by: ["value"],
          where: { storyId: story.id, elementId: input.elementId, kind: input.kind,
            value: { in: element.options.map((_, i) => String(i)) } },
          _count: { _all: true },
        });
        for (const vote of votes) {
          counts[vote.value] = vote._count._all;
          total += vote._count._all;
        }
      }
      return { value, correct, counts, total };
    }, { isolationLevel: "RepeatableRead" })),

  storyInteractions: protectedProcedure
    .input(z.object({ storyId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const { story, meta } = await requireVisibleStory(db, me, input.storyId, { surface: "ownerHistory" });
      const isOwner = story.userId === me;
      const rows = await db.storyInteraction.findMany({
        where: { storyId: story.id, ...(isOwner ? {} : { userId: me }) },
        orderBy: { createdAt: "asc" },
        take: 500,
      });
      const people = isOwner ? await usersById(db, rows.map((row: any) => row.userId)) : new Map();
      const aggregates: Record<string, { counts: Record<string, number>; total: number }> = {};
      if (!isOwner) {
        const choices = validateStoryElements(meta?.elements ?? []).flatMap(element =>
          element.type === "poll" || element.type === "quiz" ? [{
            elementId: element.id, kind: element.type, value: { in: element.options.map((_, i) => String(i)) },
          }] : []);
        // Transfer one row per valid option, not one row per viewer's vote.
        const groups = choices.length ? await db.storyInteraction.groupBy({
          by: ["kind", "elementId", "value"], where: { storyId: story.id, OR: choices }, _count: { _all: true },
        }) : [];
        for (const row of groups) {
          const key = `${row.kind}:${row.elementId}`;
          aggregates[key] ??= { counts: {}, total: 0 };
          aggregates[key].counts[row.value] = row._count._all;
          aggregates[key].total += row._count._all;
        }
      }
      return {
        isOwner,
        items: rows.map((row: any) => ({
          id: row.id,
          kind: row.kind,
          elementId: row.elementId,
          value: row.value,
          createdAt: row.createdAt.toISOString(),
          user: people.get(row.userId) ?? null,
        })),
        aggregates,
      };
    }),

  /** Audience control for the author: who viewed, who reacted/answered. */
  storyViewers: protectedProcedure
    .input(z.object({ storyId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const story = await db.story.findUnique({ where: { id: input.storyId }, select: { id: true, userId: true } });
      if (!story) throw new TRPCError({ code: "NOT_FOUND", message: "That story is gone" });
      if (story.userId !== me) throw new TRPCError({ code: "FORBIDDEN", message: "Only the author sees viewers" });
      const views = await db.storyView.findMany({
        where: { storyId: story.id },
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      const people = await usersById(db, views.map((view: any) => view.userId));
      return {
        items: views
          .map((view: any) => ({ user: people.get(view.userId), viewedAt: view.createdAt.toISOString() }))
          .filter((row: any) => Boolean(row.user)),
      };
    }),

  reactStory: protectedProcedure
    .input(z.object({ storyId: z.string().min(1), emoji: z.string().trim().min(1).max(8) }))
    .mutation(({ ctx, input }) => ctx.db.$transaction(async (db: any) => {
      const me = ctx.session.user.id;
      await lockStoryForAccess(db, input.storyId);
      const { story } = await requireStoryInSnapshot(db, me, input.storyId);
      if (story.userId === me) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot react to your own story" });
      await db.storyInteraction.upsert({
        where: {
          storyId_userId_elementId_kind: { storyId: story.id, userId: me, elementId: "reaction", kind: "reaction" },
        },
        create: { storyId: story.id, userId: me, elementId: "reaction", kind: "reaction", value: input.emoji },
        update: { value: input.emoji },
      });
      const dm = await sendDmMessage(db, me, story.userId, input.emoji);
      return { reacted: true, conversationId: dm.conversationId };
    }, { isolationLevel: "RepeatableRead" })),

  replyStory: protectedProcedure
    .input(z.object({ storyId: z.string().min(1), text: z.string().trim().min(1).max(1000) }))
    .mutation(({ ctx, input }) => ctx.db.$transaction(async (db: any) => {
      const me = ctx.session.user.id;
      await lockStoryForAccess(db, input.storyId);
      const { story } = await requireStoryInSnapshot(db, me, input.storyId);
      if (story.userId === me) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot reply to your own story" });
      const dm = await sendDmMessage(db, me, story.userId, input.text);
      return { conversationId: dm.conversationId, messageId: dm.messageId };
    }, { isolationLevel: "RepeatableRead" })),

  // -----------------------------------------------------------------------
  // Profile 3.0
  // -----------------------------------------------------------------------
  profileMeta: protectedProcedure
    .input(z.object({ userId: z.string().min(1), previewAsOther: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      // "View as someone else" downgrades the owner to a stranger on
      // the server too: hidden guestbook entries and the domain
      // verification token must not be in the preview response at all,
      // not merely filtered out by the client.
      const isSelf = input.userId === me && !input.previewAsOther;
      await requireUser(db, input.userId);
      const [meta, interests, guestbook] = await Promise.all([
        db.profileMeta.findUnique({ where: { userId: input.userId } }).catch((error: unknown) => {
          if (isMissingTableError(error)) return null;
          throw error;
        }),
        db.userInterest.findMany({ where: { userId: input.userId }, select: { slug: true } }),
        db.guestbookEntry
          .findMany({
            where: { profileUserId: input.userId, ...(isSelf ? {} : { status: "visible" }) },
            orderBy: { createdAt: "desc" },
            take: 50,
          })
          .catch((error: unknown) => {
            if (isMissingTableError(error)) return [];
            throw error;
          }),
      ]);
      // Badges come from the admin stage; absent tables mean no badges.
      let badges: Array<{ slug: string; name: string; description: string | null; icon: string | null; color: string | null }> = [];
      try {
        const rows = await db.userBadge.findMany({ where: { userId: input.userId } });
        if (rows.length) {
          const badgeRows = await db.badge.findMany({ where: { id: { in: rows.map((row: any) => row.badgeId) } } });
          badges = badgeRows.map((badge: any) => ({
            slug: badge.slug,
            name: badge.name,
            description: badge.description ?? null,
            icon: badge.icon ?? null,
            color: badge.color ?? null,
          }));
        }
      } catch (error) {
        if (!isMissingTableError(error)) throw error;
      }
      const authors = await usersById(db, guestbook.map((entry: any) => entry.authorId));
      return {
        isSelf,
        layout: meta?.layout ?? "classic",
        aboutMe: meta?.aboutMe ?? null,
        favoriteMusic: meta?.favoriteMusic ?? null,
        featuredMedia: Array.isArray(meta?.featuredMedia)
          ? meta.featuredMedia.filter((v: unknown) => typeof v === "string")
          : [],
        colorTheme: meta?.colorTheme ?? null,
        pronouns: meta?.pronouns ?? null,
        interestsSection: meta?.interestsSection ?? true,
        interests: interests.map((row: any) => row.slug as string),
        guestbookEnabled: meta?.guestbookEnabled ?? true,
        ...profileDomain(meta, isSelf),
        badges,
        guestbook: guestbook
          .map((entry: any) => ({
            id: entry.id,
            body: entry.body,
            status: entry.status as string,
            createdAt: entry.createdAt.toISOString(),
            author: authors.get(entry.authorId) ?? null,
          }))
          .filter((entry: any) => Boolean(entry.author)),
      };
    }),

  updateProfileMeta: protectedProcedure
    .input(
      z.object({
        layout: z.enum(["classic", "compact", "gallery"]).optional(),
        aboutMe: z.string().trim().max(1000).nullish(),
        favoriteMusic: z.string().trim().max(200).nullish(),
        featuredMedia: z.array(urlSchema).max(6).optional(),
        colorTheme: z.enum(["green", "clay", "ink", "paper"]).nullish(),
        pronouns: z.string().trim().max(40).nullish(),
        interestsSection: z.boolean().optional(),
        guestbookEnabled: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const data = { ...input };
      await db.profileMeta.upsert({
        where: { userId: me },
        create: { userId: me, ...data },
        update: data,
      });
      return { saved: true };
    }),

  signGuestbook: protectedProcedure
    .input(z.object({ profileUserId: z.string().min(1), body: z.string().trim().min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      if (input.profileUserId === me) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot sign your own guestbook" });
      }
      await requireUser(db, input.profileUserId);
      if (await blockedEitherWay(db, me, input.profileUserId)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot sign this guestbook" });
      }
      const meta = await db.profileMeta.findUnique({
        where: { userId: input.profileUserId },
        select: { guestbookEnabled: true },
      });
      if (meta && !meta.guestbookEnabled) {
        throw new TRPCError({ code: "FORBIDDEN", message: "This guestbook is closed" });
      }
      const recent = await db.guestbookEntry.count({
        where: { profileUserId: input.profileUserId, authorId: me, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
      });
      if (recent >= 3) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Slow down, try again later" });
      const entry = await db.guestbookEntry.create({
        data: { profileUserId: input.profileUserId, authorId: me, body: input.body },
      });
      return { id: entry.id };
    }),

  moderateGuestbook: protectedProcedure
    .input(z.object({ entryId: z.string().min(1), action: z.enum(["hide", "show", "delete"]) }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const me = ctx.session.user.id;
      const entry = await db.guestbookEntry.findUnique({ where: { id: input.entryId } });
      if (!entry || entry.profileUserId !== me) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That guestbook entry does not exist" });
      }
      if (input.action === "delete") await db.guestbookEntry.delete({ where: { id: entry.id } });
      else {
        await db.guestbookEntry.update({
          where: { id: entry.id },
          data: { status: input.action === "hide" ? "hidden" : "visible" },
        });
      }
      return { action: input.action };
    }),

  domainStart: protectedProcedure
    .input(z.object({ domain: z.string().trim().min(1).max(253), expectedToken }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const userId = ctx.session.user.id;
      const domain = normalizeDomain(input.domain);
      if (!domain) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid domain" });

      const existing = await db.profileMeta.upsert({
        where: { userId }, create: { userId }, update: {},
      });
      if (input.expectedToken !== undefined && input.expectedToken !== existing.domainToken) domainConflict();
      // Retrying the same challenge must not invalidate an already published record.
      let token: string = existing.domainToken;
      if (existing.domain !== domain || !token) {
        token = randomBytes(18).toString("hex");
        const changed = await db.profileMeta.updateMany({
          where: { userId, domain: existing.domain, domainToken: existing.domainToken },
          data: { domain, domainToken: token, domainVerifiedAt: null },
        });
        if (changed.count !== 1) domainConflict();
      }
      return {
        domain, token, txtName: domain, txtValue: domainTxtValue(token),
        metaTag: `<meta name="incommon-verify" content="${token}">`,
      };
    }),

  domainVerify: protectedProcedure
    .input(z.object({ expectedToken }).optional())
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const userId = ctx.session.user.id;
      const meta = await db.profileMeta.findUnique({ where: { userId } });
      if (input?.expectedToken !== undefined && meta?.domainToken !== input.expectedToken) domainConflict();
      if (!meta?.domain || !meta?.domainToken) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Start domain verification first" });
      }
      if (!await domainLimit.allow(userId)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many domain checks" });
      }

      // Never reuse a previous success. Results only apply to the exact claim checked,
      // including its previous timestamp, so a late response cannot overwrite a newer check.
      const { domain, domainToken, domainVerifiedAt } = meta;
      const result = await verifyDomainToken(domain, domainToken);
      const next = result.verified ? new Date() : result.reason === "unavailable" ? domainVerifiedAt : null;
      const changed = await db.profileMeta.updateMany({
        where: { userId, domain, domainToken, domainVerifiedAt },
        data: { domainVerifiedAt: next },
      });
      if (changed.count !== 1) domainConflict();
      return { ...result, domain: domain as string };
    }),

  domainRemove: protectedProcedure
    .input(z.object({ expectedToken }).optional())
    .mutation(async ({ ctx, input }) => {
      const db = ctx.db as any;
      const changed = await db.profileMeta.updateMany({
        where: {
          userId: ctx.session.user.id,
          ...(input?.expectedToken !== undefined ? { domainToken: input.expectedToken } : {}),
        },
        data: { domain: null, domainToken: null, domainVerifiedAt: null },
      });
      if (!changed.count && input?.expectedToken) domainConflict();
      return { removed: true };
    }),
});
