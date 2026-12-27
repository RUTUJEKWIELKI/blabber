import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Context } from "../context";
import { protectedProcedure, router } from "../index";
import {
  canReceiveCall,
  canUseEveryone,
  canWriteInConversation,
  containsEveryone,
  createChannelViewDeduper,
  disappearingExpiresAt,
  dmNeedsRequest,
  isAdminRole,
  isMessageVisible,
  isModeratorRole,
  isMuted,
  pushRecipientIds,
  tallyPollVotes,
} from "../lib/chat";
import { conversationImagesReadSchema, conversationImageWriteSchema, readConversationImages, setConversationImage } from "../lib/conversation-images";
import { publicInvitePreviewInput, rotateChatInvite, setPublicInvitePreview } from "../lib/public-invite-preview";
import { queueGroupInvitations } from "../lib/group-invitations";
import { effectivePlaintextClosed, requiredPrivateSendingIds, nativeExistingPhase, privateChatBirth, type ChatTransport } from "../lib/native-private-chat";
import { Prisma } from "@blabber/db/sql";
import { createSharedRateLimiter } from "../lib/rate-limit";
import { isValidSignalPayload } from "../lib/signal-payload";
import { assertAllowedContent } from "../lib/content-policy";
import { enqueueJob } from "../lib/jobs";
import { isUniqueViolation } from "../lib/prisma-errors";
import { publish, type RealtimeEvent } from "../lib/realtime";
import {
  deleteLiveKitRoom,
  iceServersForUser,
  liveKitRoomName,
  removeLiveKitParticipant,
  updateLiveKitParticipantRole,
  type LiveRole,
} from "../lib/livekit";
import { safeErrorSummary } from "../lib/error-sanitize";
import { createPresignedDownloadUrls, extractUploadKey, isOwnUploadKey, isSafeUploadKey } from "../lib/s3";

// Error messages are a contract with the web UI, which maps them to i18n
// strings (same convention as upload.ts). Do not reword casually.
//
// The Prisma client is generated from packages/db/prisma/schema; until
// `db:generate` runs after the chat migration, ctx.db is used as `any`
// here (the pattern safety.ts/post.ts already use for newer models).

type Ctx = { db: any; session: { user: { id: string } } };

/** One counted channel view per viewer+page per TTL (polling-safe). */
const shouldCountChannelView = createChannelViewDeduper();
// Bound work even for attempts that queue nothing (the durable delivery budget
// only counts actual requests). The recipient cannot be used as a rate-limit key.
const groupInviteOperations = createSharedRateLimiter({ name: "group-invite-operations", limit: 20, windowMs: 60_000 });
async function requireGroupOperationBudget(userId: string) {
  if (!await groupInviteOperations.allow(userId)) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
}

const me = (ctx: Ctx) => ctx.session.user.id;
const idInput = z.object({ conversationId: z.string().min(1) });
const userSelect = { id: true, name: true, username: true, image: true } as const;
const participantInclude = { user: { select: { ...userSelect, chatReadReceipts: true } } } as const;

const notFound = (what: string) => new TRPCError({ code: "NOT_FOUND", message: `That ${what} does not exist` });
const forbidden = (message: string) => new TRPCError({ code: "FORBIDDEN", message });

async function getConversation(ctx: Ctx, conversationId: string) {
  const conversation = await ctx.db.conversation.findUnique({ where: { id: conversationId } });
  if (!conversation) throw notFound("conversation");
  const [closed, required] = await Promise.all([effectivePlaintextClosed(ctx.db, conversationId, conversation.plaintextWritesClosed),
    requiredPrivateSendingIds(ctx.db, [conversationId])]);
  return { ...conversation, plaintextWritesClosed: closed, privateMessagingRequired: required.has(conversationId) };
}

/**
 * The native cutover audience is immutable, independent of feature flags and
 * the evolving cryptographic roster. Apply the live ordinary ACL to it, not
 * the other way round. Account state/deletion and project ownership are
 * deliberately side tables without Prisma relations.
 */
type NativeArchiveAccess = { conversationId: string; archiveClosedAt: Date | null; allowed: boolean; transport: "native" | "native-required" | "native-policy-required"; nativePolicyConverted?: boolean };
async function nativeArchiveAccess(ctx: Ctx, ids?: string[]): Promise<NativeArchiveAccess[]> {
  if (ids?.length === 0 || typeof ctx.db.nativeMlsCutover?.findMany !== "function") return [];
  const viewerId = me(ctx);
  const existingPolicy = typeof ctx.db.nativeMlsExistingPolicy?.findUnique === "function" ? Prisma.sql`
    UNION ALL
    SELECT r."conversationId", r."archiveClosedAt", 'native-policy-required'::text AS transport, (
      c."plaintextWritesClosed" AND c.type IN ('dm','group') AND NOT c."isPublic" AND c."spaceId" IS NULL
      AND EXISTS (SELECT 1 FROM "native_mls_existing_archive_audience" a WHERE a."conversationId"=c.id AND a."userId"=${viewerId})
      AND EXISTS (
        SELECT 1 FROM "conversation_participant" mine JOIN "user" v ON v.id=mine."userId"
        WHERE mine."conversationId"=c.id AND mine."userId"=${viewerId} AND mine.status='active'
          AND (v."suspendedUntil" IS NULL OR v."suspendedUntil"<=(clock_timestamp() AT TIME ZONE 'UTC'))
          AND NOT EXISTS (SELECT 1 FROM "account_state" a WHERE a."userId"=v.id AND a."deactivatedAt" IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId"=v.id AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM "conversation_participant" peer
            JOIN "blocked_user" b ON (b."blockerId",b."blockedId") IN ((v.id,peer."userId"),(peer."userId",v.id))
            WHERE peer."conversationId"=c.id AND peer.status='active'
          )
      )
      AND NOT EXISTS (SELECT 1 FROM "project" p WHERE p."conversationId"=c.id)
    ) AS allowed, true AS "nativePolicyConverted"
    FROM "native_mls_existing_required" r JOIN "conversation" c ON c.id=r."conversationId"
    WHERE (${ids !== undefined} AND c.id=ANY(${ids ?? []}::text[]))
      OR (${ids === undefined} AND EXISTS (SELECT 1 FROM "native_mls_existing_archive_audience" a WHERE a."conversationId"=c.id AND a."userId"=${viewerId}))
    UNION ALL
    SELECT c.id AS "conversationId", NULL::timestamp AS "archiveClosedAt", 'native-policy-required'::text AS transport,
      false AS allowed, false AS "nativePolicyConverted"
    FROM "conversation" c
    WHERE incommon_native_existing_frozen(c.id)
      AND NOT EXISTS (SELECT 1 FROM "native_mls_existing_required" r WHERE r."conversationId"=c.id)
      AND ((${ids !== undefined} AND c.id=ANY(${ids ?? []}::text[]))
        OR (${ids === undefined} AND EXISTS (SELECT 1 FROM "conversation_participant" a WHERE a."conversationId"=c.id AND a."userId"=${viewerId} AND a.status='active')))
  ` : Prisma.empty;
  return ctx.db.$queryRaw`
    SELECT n."conversationId", n."archiveClosedAt", 'native'::text AS transport, (
      c."plaintextWritesClosed" AND c.type IN ('dm','group')
      AND NOT c."isPublic" AND c."spaceId" IS NULL
      AND ${viewerId}=ANY(n."archiveMemberIds")
      AND EXISTS (
        SELECT 1 FROM "conversation_participant" mine JOIN "user" v ON v.id=mine."userId"
        WHERE mine."conversationId"=c.id AND mine."userId"=${viewerId} AND mine.status='active'
          AND (v."suspendedUntil" IS NULL OR v."suspendedUntil"<=(clock_timestamp() AT TIME ZONE 'UTC'))
          AND NOT EXISTS (SELECT 1 FROM "account_state" a WHERE a."userId"=v.id AND a."deactivatedAt" IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId"=v.id AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM "conversation_participant" peer
            JOIN "blocked_user" b ON (b."blockerId",b."blockedId") IN ((v.id,peer."userId"),(peer."userId",v.id))
            WHERE peer."conversationId"=c.id AND peer.status='active'
          )
      )
      AND NOT EXISTS (SELECT 1 FROM "project" p WHERE p."conversationId"=c.id)
    ) AS allowed, false AS "nativePolicyConverted"
    FROM "native_mls_cutover" n JOIN "conversation" c ON c.id=n."conversationId"
    WHERE (${ids !== undefined} AND c.id=ANY(${ids ?? []}::text[]))
       OR (${ids === undefined} AND ${viewerId}=ANY(n."archiveMemberIds"))
    UNION ALL
    SELECT r."conversationId", NULL::timestamp AS "archiveClosedAt", 'native-required'::text AS transport, false AS allowed, false AS "nativePolicyConverted"
    FROM "native_mls_required" r WHERE ${ids !== undefined} AND r."conversationId"=ANY(${ids ?? []}::text[])
    ${existingPolicy}
  `;
}

const nativeArchiveReadable = (row: any, access: NativeArchiveAccess) => (access.transport === "native" || (access.transport === "native-policy-required" && access.nativePolicyConverted === true)) && access.allowed && access.archiveClosedAt instanceof Date &&
  row.createdAt instanceof Date && row.createdAt <= access.archiveClosedAt &&
  (row.scheduledAt == null || row.scheduledAt instanceof Date && row.scheduledAt <= access.archiveClosedAt);

const policyArchiveIds = (access: NativeArchiveAccess[]) => access.filter(marker =>
  marker.transport === "native-policy-required" && marker.nativePolicyConverted === true && marker.allowed
).map(marker => marker.conversationId);

/** Published proof comes from the immutable cutoff and exact side receipt in
 * SQL, not merely a due timestamp. Only bounded IDs leave this query. */
async function policyArchiveMessageIds(ctx: Ctx, access: NativeArchiveAccess[], filter: Prisma.Sql,
  limit: number, mode: "page" | "last" | "favorites" = "page"): Promise<string[]> {
  const ids = policyArchiveIds(access);
  if (!ids.length) return [];
  const base = Prisma.sql`
    FROM "message" m
    ${mode === "favorites" ? Prisma.sql`JOIN "favorite_message" f ON f."messageId"=m.id AND f."userId"=${me(ctx)}` : Prisma.empty}
    WHERE m."conversationId"=ANY(${ids}::text[])
      AND incommon_native_existing_published(m.id)
      AND (m."expiresAt" IS NULL OR m."expiresAt"> (clock_timestamp() AT TIME ZONE 'UTC'))
      AND (${filter})
  `;
  const rows: { id: string }[] = mode === "last"
    ? await ctx.db.$queryRaw`SELECT DISTINCT ON (m."conversationId") m.id ${base} ORDER BY m."conversationId", m."createdAt" DESC, m.id DESC`
    : await ctx.db.$queryRaw`SELECT m.id ${base} ORDER BY ${mode === "favorites" ? Prisma.sql`f."createdAt" DESC, m.id DESC` : Prisma.sql`m."createdAt" DESC, m.id DESC`} LIMIT ${limit}`;
  return rows.map(row => row.id);
}

async function currentPublishedPolicyRows(ctx: Ctx, rows: any[], access: Map<string, NativeArchiveAccess>): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const row of rows) {
    if (access.get(row.conversationId)?.transport !== "native-policy-required") continue;
    ids.add(row.id);
    if (row.replyTo?.conversationId === row.conversationId && row.replyTo.id) ids.add(row.replyTo.id);
  }
  if (!ids.size) return new Set();
  const published: { id: string }[] = await ctx.db.$queryRaw`
    SELECT id FROM "message" WHERE id=ANY(${[...ids]}::text[]) AND incommon_native_existing_published(id)
  `;
  return new Set(published.map(row => row.id));
}

/**
 * Re-evaluate the authoritative native ACL after assembling each response,
 * including private URL resolution. A concurrent cutover, membership change,
 * block, account deactivation or project association cannot broaden an earlier
 * snapshot. The final gate returns no marker metadata itself.
 */
async function revalidateNativeArchiveRows<T extends { id: string; conversationId: string }>(ctx: Ctx, rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const access = new Map((await nativeArchiveAccess(ctx, [...new Set(rows.map(row => row.conversationId))]))
    .map(row => [row.conversationId, row]));
  const published = await currentPublishedPolicyRows(ctx, rows, access);
  // Publication lookup can race current membership/privacy; finish with
  // a fresh authoritative marker audience check when policy rows are involved.
  const finalAccess = published.size || [...access.values()].some(marker => marker.transport === "native-policy-required")
    ? new Map((await nativeArchiveAccess(ctx, [...new Set(rows.map(row => row.conversationId))])).map(row => [row.conversationId, row]))
    : access;
  return rows.flatMap(row => {
    const marker = finalAccess.get(row.conversationId);
    if (!marker) return [row];
    if (!nativeArchiveReadable(row, marker) || (marker.transport === "native-policy-required" && !published.has(row.id))) return [];
    const reply = (row as any).replyTo;
    if (reply && (reply.conversationId !== row.conversationId || !nativeArchiveReadable(reply, marker) ||
        (marker.transport === "native-policy-required" && !published.has(reply.id)))) {
      return [{ ...row, replyTo: null }];
    }
    return [row];
  });
}

/** A missing/unsupported closed archive never resumes ordinary access. */
async function legacyArchiveVisible(ctx: Ctx, conversation: { id: string; plaintextWritesClosed?: boolean }) {
  if (!(await effectivePlaintextClosed(ctx.db, conversation.id, conversation.plaintextWritesClosed))) return true;
  const [native] = await nativeArchiveAccess(ctx, [conversation.id]);
  if (native) return native.allowed;
  if (typeof ctx.db.secureConversation?.findUnique !== "function") return false;
  const archive = await ctx.db.secureConversation.findUnique({
    where: { conversationId: conversation.id }, select: { archiveClosedAt: true, archiveMemberIds: true },
  });
  return Boolean(archive?.archiveClosedAt && archive.archiveMemberIds.includes(me(ctx)));
}

function legacyHistoryWhere(viewerId: string, nativeAccess: NativeArchiveAccess[] = []) {
  const active = { some: { userId: viewerId, status: "active" } };
  const frozen = nativeAccess.filter(marker => marker.transport === "native-policy-required").map(marker => marker.conversationId);
  return {
    OR: [
      { conversation: { ...(frozen.length ? { id: { notIn: frozen } } : {}), plaintextWritesClosed: false, nativeMlsCutover: { is: null }, nativeMlsRequired: { is: null }, nativeMlsExistingRequired: { is: null }, OR: [
        { participants: active },
        { type: "dm", participants: { some: { userId: viewerId, status: "request" } } },
        { type: "channel", isPublic: true },
      ] } },
      { conversation: { plaintextWritesClosed: true, nativeMlsCutover: { is: null }, nativeMlsRequired: { is: null }, nativeMlsExistingRequired: { is: null },
        secureConversation: { is: { archiveClosedAt: { not: null }, archiveMemberIds: { has: viewerId } } },
        participants: active } },
      ...nativeAccess.filter(marker => marker.transport === "native" && marker.allowed && marker.archiveClosedAt !== null).map(marker => ({
        createdAt: { lte: marker.archiveClosedAt! },
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: marker.archiveClosedAt! } }],
        conversation: { id: marker.conversationId, plaintextWritesClosed: true, type: { in: ["dm", "group"] },
          isPublic: false, spaceId: null, nativeMlsRequired: { is: null }, nativeMlsExistingRequired: { is: null }, nativeMlsCutover: { is: { archiveMemberIds: { has: viewerId } } },
          AND: [{ participants: active }, { participants: { none: { status: "active", user: { OR: [
            { blocking: { some: { blockedId: viewerId } } },
            { blockedBy: { some: { blockerId: viewerId } } },
          ] } } } }],
        },
      })),
    ],
  };
}

function requireLegacyWrite(conversation: { plaintextWritesClosed?: boolean; privateMessagingRequired?: boolean }) {
  if (conversation.privateMessagingRequired) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "PRIVATE_MESSAGING_REQUIRES_ENCRYPTION" });
  if (conversation.plaintextWritesClosed) throw new TRPCError({ code: "PRECONDITION_FAILED" });
}

async function getParticipant(ctx: Ctx, conversationId: string, userId: string) {
  return ctx.db.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
}

/** Participant row for the caller, or FORBIDDEN. Optionally allow requests. */
async function requireParticipant(
  ctx: Ctx,
  conversationId: string,
  options?: { allowRequest?: boolean },
) {
  const participant = await getParticipant(ctx, conversationId, me(ctx));
  const allowed =
    participant &&
    (participant.status === "active" || (options?.allowRequest && participant.status === "request"));
  if (!allowed) throw forbidden("You are not a member of this conversation");
  return participant;
}

/** Voluntary joins never revive a removal or privileges from a previous membership. */
async function joinVoluntarily(ctx: Ctx, conversationId: string, role: "member" | "subscriber") {
  const userId = me(ctx);
  const existing = await getParticipant(ctx, conversationId, userId);
  if (existing?.status === "removed") throw forbidden("You were removed from this conversation");
  if (existing?.status === "active") return;
  if (!existing) {
    await ctx.db.conversationParticipant.createMany({
      data: [{ conversationId, userId, role, status: "active" }], skipDuplicates: true,
    });
  }
  const changed = await ctx.db.conversationParticipant.updateMany({
    where: { conversationId, userId, status: { in: ["left", "invited", "request"] } },
    data: { status: "active", role, leftAt: null, joinedAt: new Date() },
  });
  if (!changed.count) await requireParticipant(ctx, conversationId);
}

/** A stale departure cannot downgrade a moderator's concurrent removal to "left". */
async function leaveIfStillActive(ctx: Ctx, conversationId: string, role: string) {
  const change = await ctx.db.conversationParticipant.updateMany({
    where: { conversationId, userId: me(ctx), status: "active", role },
    data: { status: "left", leftAt: new Date() },
  });
  if (!change.count) throw new TRPCError({ code: "CONFLICT" });
}

/**
 * Mirror a membership/role change onto the LiveKit session, best-effort:
 * the SFU call itself never throws (unconfigured = silent skip), and the
 * LiveSessionParticipant bookkeeping sync is guarded so a missing model
 * or a transient DB error cannot fail the main operation. Without this,
 * a removed/demoted participant would keep publishing until their join
 * token expired.
 */
async function syncLiveSessionParticipant(
  ctx: Ctx,
  where: { conversationId: string } | { liveRoomId: string },
  userId: string,
  data: Record<string, unknown>,
) {
  try {
    if (typeof ctx.db.liveSession?.findFirst !== "function") return;
    const session = await ctx.db.liveSession.findFirst({ where });
    if (!session) return;
    await ctx.db.liveSessionParticipant.updateMany({
      where: { sessionId: session.id, userId },
      data,
    });
  } catch (error) {
    console.error("[livekit] session participant sync failed:", safeErrorSummary(error));
  }
}

/** Kick a user from a conversation's group call and mark them left. */
async function revokeFromCall(ctx: Ctx, conversationId: string, userId: string) {
  await removeLiveKitParticipant(liveKitRoomName("group_call", conversationId), userId);
  await syncLiveSessionParticipant(ctx, { conversationId }, userId, {
    status: "left",
    leftAt: new Date(),
  });
}

/** Call role for a conversation role (mirrors live.createJoinToken). */
function callRoleFor(conversationType: string, role: string): LiveRole {
  if (role === "owner" || role === "admin") return "host";
  if (conversationType === "channel" && role === "subscriber") return "listener";
  return "speaker";
}

/** A conversation may only be created inside a space the caller owns. */
async function requireOwnSpace(ctx: Ctx, spaceId: string | null | undefined) {
  if (!spaceId) return;
  const space = await ctx.db.space.findUnique({
    where: { id: spaceId },
    select: { ownerId: true },
  });
  if (!space) throw notFound("space");
  if (space.ownerId !== me(ctx)) throw forbidden("Only the space owner can add channels");
}

async function activeParticipantIds(ctx: Ctx, conversationId: string, legacyEvent = false): Promise<string[]> {
  const rows = await ctx.db.conversationParticipant.findMany({
    where: { conversationId, status: "active", ...(legacyEvent ? { conversation: { plaintextWritesClosed: false } } : {}) },
    select: { userId: true },
  });
  return rows.map((row: any) => row.userId);
}

/** Publish to the other active participants (never echoes to the actor). */
async function publishToConversation(ctx: Ctx, conversationId: string, event: RealtimeEvent) {
  const legacyEvent = ["message", "message-edited", "message-deleted", "reaction", "typing", "read", "delivered", "incoming-call"].includes(event.type);
  if (legacyEvent && await effectivePlaintextClosed(ctx.db, conversationId)) return;
  const ids = await activeParticipantIds(ctx, conversationId, legacyEvent);
  if (legacyEvent && await effectivePlaintextClosed(ctx.db, conversationId)) return;
  publish(
    ids.filter((id) => id !== me(ctx)),
    { conversationId, userId: me(ctx), ...event },
  );
}

function serializeParticipant(row: any, viewerId: string, viewerActive: boolean) {
  return {
    id: row.user.id,
    name: row.user.name,
    username: row.user.username,
    image: row.user.image,
    nickname: row.nickname ?? null,
    role: row.role,
    status: row.status,
    joinedAt: row.joinedAt?.toISOString() ?? null,
    lastReadAt: row.user.id === viewerId || (viewerActive && row.status === "active" && row.user.chatReadReceipts === true)
      ? row.lastReadAt?.toISOString() ?? null
      : null,
  };
}

/**
 * Conversation summary for list/get/requests. DM name/avatar come from the
 * other participant; unread and last message are fetched by the caller.
 */
function summarize(
  conversation: any,
  myParticipant: any,
  participants: any[],
  viewerId: string,
  extras: { unreadCount: number; lastMessage: any; legacyArchiveVisible: boolean; transport: ChatTransport; privateMessagingRequired: boolean; nativePolicyConverted?: boolean },
) {
  const other =
    conversation.type === "dm"
      ? participants.find((row) => row.userId !== viewerId)
      : undefined;
  return {
    id: conversation.id,
    type: conversation.type,
    name: conversation.type === "dm" ? (other?.nickname ?? other?.user?.name ?? null) : conversation.name,
    imageUrl: conversation.type === "dm" ? (other?.user?.image ?? null) :
      myParticipant?.status === "active" || (!myParticipant && conversation.type === "channel" && conversation.isPublic)
        ? conversation.imageUrl : null,
    isPublic: conversation.isPublic,
    spaceId: conversation.spaceId ?? null,
    plaintextWritesClosed: conversation.plaintextWritesClosed === true || extras.transport === "native" || extras.transport === "native-required" || extras.transport === "native-policy-required",
    transport: extras.transport,
    privateMessagingRequired: extras.privateMessagingRequired,
    nativePolicyConverted: extras.nativePolicyConverted === true,
    legacyArchiveVisible: extras.legacyArchiveVisible,
    unreadCount: extras.unreadCount,
    lastMessage: extras.lastMessage
      ? {
          content: extras.lastMessage.deletedAt ? null : extras.lastMessage.content,
          mediaType: extras.lastMessage.mediaType,
          senderId: extras.lastMessage.senderId,
          createdAt: extras.lastMessage.createdAt.toISOString(),
        }
      : null,
    lastMessageAt: extras.legacyArchiveVisible ? ((extras.transport === "native" || extras.transport === "native-policy-required") ? extras.lastMessage?.createdAt?.toISOString() ?? null : conversation.lastMessageAt?.toISOString() ?? null) : null,
    myRole: myParticipant?.role ?? null,
    myStatus: myParticipant?.status ?? null,
    pinned: myParticipant?.pinned ?? false,
    archived: myParticipant?.archived ?? false,
    folder: myParticipant?.folder ?? null,
    muted: isMuted(myParticipant?.mutedUntil),
    mutedUntil: myParticipant?.mutedUntil?.toISOString() ?? null,
    wallpaper: myParticipant?.wallpaper ?? null,
    color: myParticipant?.color ?? null,
    participants: participants.map((participant) => serializeParticipant(participant, viewerId, myParticipant?.status === "active" && !conversation.plaintextWritesClosed && extras.transport !== "native" && extras.transport !== "native-required" && extras.transport !== "native-policy-required")),
  };
}

async function unreadFor(ctx: Ctx, conversationId: string, lastReadAt: Date | null, nativeIds: NativeArchiveAccess[]) {
  const now = new Date();
  return ctx.db.message.count({
    where: {
      conversationId,
      senderId: { not: me(ctx) },
      deletedAt: null,
      ...(lastReadAt ? { createdAt: { gt: lastReadAt } } : {}),
      AND: [
        legacyHistoryWhere(me(ctx), nativeIds),
        { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      ],
    },
  });
}

async function summaryFor(ctx: Ctx, conversation: any, myParticipant: any) {
  const [summary] = await summariesFor(ctx, [{ conversation, myParticipant }]);
  return summary;
}

async function addPolicyUnreadCounts(ctx: Ctx,
  rows: Array<{ conversationId: string; lastReadAt: Date | null }>, access: NativeArchiveAccess[], counts: Map<string, number>) {
  const ids = new Set(policyArchiveIds(access));
  const targets = rows.filter(row => ids.has(row.conversationId));
  if (!targets.length) return;
  const values = Prisma.join(targets.map(row => Prisma.sql`(${row.conversationId}::text,${row.lastReadAt}::timestamp)`));
  const grouped: { conversationId: string; count: number }[] = await ctx.db.$queryRaw`
    SELECT m."conversationId",count(*)::int AS count
    FROM "message" m JOIN (VALUES ${values}) target(cid,last_read) ON target.cid=m."conversationId"
    WHERE m."senderId"<>${me(ctx)} AND m."deletedAt" IS NULL
      AND (target.last_read IS NULL OR m."createdAt">target.last_read)
      AND (m."expiresAt" IS NULL OR m."expiresAt">(clock_timestamp() AT TIME ZONE 'UTC'))
      AND incommon_native_existing_published(m.id)
    GROUP BY m."conversationId"
  `;
  for (const id of ids) counts.set(id, 0);
  for (const row of grouped) counts.set(row.conversationId, row.count);
}

/**
 * Batched unread counts: one groupBy for any number of conversations
 * (each with its own lastReadAt) instead of one count() per row.
 * Falls back to per-row counts when the db client has no groupBy
 * (unit-test fakes).
 */
async function unreadCountsFor(
  ctx: Ctx,
  rows: Array<{ conversationId: string; lastReadAt: Date | null }>,
  nativeIds?: NativeArchiveAccess[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>(rows.map((row) => [row.conversationId, 0]));
  if (!rows.length) return counts;
  const allowedNative = nativeIds ?? await nativeArchiveAccess(ctx, rows.map(row => row.conversationId));
  if (typeof ctx.db.message.groupBy !== "function") {
    await Promise.all(
      rows.map(async (row) => {
        counts.set(row.conversationId, await unreadFor(ctx, row.conversationId, row.lastReadAt, allowedNative));
      }),
    );
    await addPolicyUnreadCounts(ctx, rows, allowedNative, counts);
    return counts;
  }
  const now = new Date();
  const grouped = await ctx.db.message.groupBy({
    by: ["conversationId"],
    where: {
      senderId: { not: me(ctx) },
      deletedAt: null,
      OR: rows.map((row) => ({
        conversationId: row.conversationId,
        ...(row.lastReadAt ? { createdAt: { gt: row.lastReadAt } } : {}),
      })),
      AND: [
        legacyHistoryWhere(me(ctx), allowedNative),
        { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      ],
    },
    _count: { _all: true },
  });
  for (const row of grouped) counts.set(row.conversationId, row._count._all);
  await addPolicyUnreadCounts(ctx, rows, allowedNative, counts);
  return counts;
}

/**
 * Batched conversation summaries: 3 queries total (participants,
 * last messages, unread groupBy) regardless of list length, instead
 * of 3 queries per conversation. Output shape is identical to the
 * previous per-row summaryFor.
 */
async function summariesFor(
  ctx: Ctx,
  rows: Array<{ conversation: any; myParticipant: any }>,
) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.conversation.id);
  const closedIds = rows.filter(row => row.conversation.plaintextWritesClosed).map(row => row.conversation.id);
  const nativeIds = await nativeArchiveAccess(ctx, ids);
  const knownNative = new Map(nativeIds.map(marker => [marker.conversationId, marker]));
  const visibleArchives = new Set<string>();
  const matrixIds = closedIds.filter(id => !knownNative.has(id));
  if (matrixIds.length && typeof ctx.db.secureConversation?.findMany === "function") {
    const archives = await ctx.db.secureConversation.findMany({ where: { conversationId: { in: matrixIds }, archiveClosedAt: { not: null },
      archiveMemberIds: { has: me(ctx) } }, select: { conversationId: true } });
    for (const archive of archives) visibleArchives.add(archive.conversationId);
  }
  let finalNative = knownNative;
  const transport = (row: typeof rows[number]): ChatTransport => finalNative.get(row.conversation.id)?.transport ??
    (row.conversation.plaintextWritesClosed ? "matrix" : "legacy");
  const visibleLegacy = (row: typeof rows[number]) => transport(row) === "legacy" ||
    (row.myParticipant?.status === "active" && ((transport(row) === "native" || transport(row) === "native-policy-required") ?
      Boolean(knownNative.get(row.conversation.id)?.allowed && finalNative.get(row.conversation.id)?.allowed) :
      transport(row) === "matrix" && visibleArchives.has(row.conversation.id)));
  const readableIds = rows.filter(visibleLegacy).map(row => row.conversation.id);
  const lastSelect = { id: true, conversationId: true, content: true, mediaType: true, senderId: true, createdAt: true, scheduledAt: true, deletedAt: true } as const;
  const [participantRows, lastMessageRows, unread, policyLastRows, requiredPrivate] = await Promise.all([
    ctx.db.conversationParticipant.findMany({
      where: { conversationId: { in: ids }, status: { in: ["active", "request", "invited"] } },
      include: participantInclude,
      orderBy: { joinedAt: "asc" },
    }),
    ctx.db.message.findMany({
      where: {
        conversationId: { in: readableIds },
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }, { senderId: me(ctx) }],
        AND: [legacyHistoryWhere(me(ctx), nativeIds), { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }],
      },
      // DISTINCT ON (conversationId) with newest first = last message
      // per conversation in one query.
      distinct: ["conversationId"],
      orderBy: [{ conversationId: "asc" }, { createdAt: "desc" }],
      select: lastSelect,
    }),
    unreadCountsFor(
      ctx,
      rows.filter(visibleLegacy).map((row) => ({
        conversationId: row.conversation.id,
        lastReadAt: row.myParticipant?.lastReadAt ?? null,
      })),
      nativeIds,
    ),
    (async () => {
      const rowIds = await policyArchiveMessageIds(ctx, nativeIds, Prisma.sql`TRUE`, 0, "last");
      return rowIds.length ? ctx.db.message.findMany({ where: { id: { in: rowIds } }, select: lastSelect }) : [];
    })(),
    requiredPrivateSendingIds(ctx.db, ids),
  ]);
  const publishedPolicyLast = await currentPublishedPolicyRows(ctx, policyLastRows, knownNative);
  // A marker can appear while parallel summary reads are running. Never
  // surface pre-cutover summary content if it was not authorized as archive.
  finalNative = new Map((await nativeArchiveAccess(ctx, ids)).map(marker => [marker.conversationId, marker]));
  const participantsByConversation = new Map<string, any[]>();
  for (const participant of participantRows) {
    const list = participantsByConversation.get(participant.conversationId) ?? [];
    list.push(participant);
    participantsByConversation.set(participant.conversationId, list);
  }
  const lastMessageByConversation = new Map<string, any>();
  // Sort defensively: correct even if a client ignores `distinct`.
  const sortedLast = [...lastMessageRows, ...policyLastRows].sort(
    (a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  for (const message of sortedLast) {
    const marker = finalNative.get(message.conversationId);
    if (marker && (!nativeArchiveReadable(message, marker) || (marker.transport === "native-policy-required" && !publishedPolicyLast.has(message.id)))) continue;
    if (!lastMessageByConversation.has(message.conversationId)) {
      lastMessageByConversation.set(message.conversationId, message);
    }
  }
  return rows.map((row) =>
    summarize(
      row.conversation,
      row.myParticipant,
      participantsByConversation.get(row.conversation.id) ?? [],
      me(ctx),
      {
        legacyArchiveVisible: visibleLegacy(row),
        transport: transport(row),
        privateMessagingRequired: requiredPrivate.has(row.conversation.id),
        nativePolicyConverted: finalNative.get(row.conversation.id)?.nativePolicyConverted === true,
        unreadCount: visibleLegacy(row) ? unread.get(row.conversation.id) ?? 0 : 0,
        lastMessage: visibleLegacy(row) ? lastMessageByConversation.get(row.conversation.id) ?? null : null,
      },
    ),
  );
}

const messageInclude = {
  sender: { select: userSelect },
  replyTo: { select: { id: true, content: true, senderId: true, deletedAt: true, conversationId: true, createdAt: true, scheduledAt: true, expiresAt: true } },
  reactions: { select: { userId: true, emoji: true } },
} as const;

function serializeMessage(message: any, viewerId: string) {
  const reactionMap = new Map<string, { emoji: string; count: number; mine: boolean }>();
  for (const reaction of message.reactions ?? []) {
    const entry = reactionMap.get(reaction.emoji) ?? { emoji: reaction.emoji, count: 0, mine: false };
    entry.count += 1;
    if (reaction.userId === viewerId) entry.mine = true;
    reactionMap.set(reaction.emoji, entry);
  }
  const poll = message.poll
    ? {
        question: message.poll.question,
        options: message.poll.options,
        ...tallyPollVotes(message.pollVotes, message.poll.options?.length ?? 0, viewerId),
      }
    : null;
  return {
    id: message.id,
    conversationId: message.conversationId,
    sender: message.sender,
    content: message.deletedAt ? null : message.content,
    // Private attachments resolve to a presigned GET (1h) in attachMetas;
    // legacy rows keep their stored public mediaUrl.
    mediaUrl: message.deletedAt ? null : (message._resolvedMediaUrl ?? message.mediaUrl),
    // mediaKey deliberately absent as a field: participants only get the
    // expiring presigned mediaUrl above, and sendMessage rejects reusing
    // another user's key, so the key alone grants nothing.
    clientMessageId: message._clientMessageId ?? null,
    mediaType: message.mediaType,
    mediaName: message.mediaName,
    sticker: message.deletedAt ? null : message.sticker,
    replyTo: message.replyTo?.conversationId === message.conversationId && isMessageVisible(message.replyTo, viewerId)
      ? {
          id: message.replyTo.id,
          content: message.replyTo.deletedAt ? null : message.replyTo.content,
          senderId: message.replyTo.senderId,
        }
      : null,
    forwarded: Boolean(message.forwardedFromId),
    reactions: [...reactionMap.values()],
    poll,
    pollVotesCount: poll?.total ?? 0,
    myVote: poll?.myVote ?? null,
    editedAt: message.editedAt?.toISOString() ?? null,
    deleted: Boolean(message.deletedAt),
    pinnedAt: message.pinnedAt?.toISOString() ?? null,
    scheduledAt: message.scheduledAt?.toISOString() ?? null,
    expiresAt: message.expiresAt?.toISOString() ?? null,
    viewCount: message.viewCount ?? 0,
    createdAt: message.createdAt.toISOString(),
    mine: message.senderId === viewerId,
  };
}

/**
 * Attach MessageMeta (clientMessageId + private mediaKey) to rows and
 * resolve private attachments to presigned GET URLs in one batch.
 * Best-effort: if the etap1 migration is not applied yet, rows keep the
 * legacy public mediaUrl and no clientMessageId.
 */
async function attachMetas(ctx: Ctx, rows: any[]): Promise<any[]> {
  if (!rows.length) return rows;
  try {
    const metas = await ctx.db.messageMeta.findMany({
      where: { messageId: { in: rows.map((row) => row.id) } },
    });
    const byMessage = new Map<string, any>(metas.map((meta: any) => [meta.messageId, meta]));
    const keys = metas.map((meta: any) => meta.mediaKey).filter(isSafeUploadKey);
    const urls = keys.length ? await createPresignedDownloadUrls(keys) : new Map();
    for (const row of rows) {
      const meta = byMessage.get(row.id);
      if (!meta) continue;
      row._clientMessageId = meta.clientMessageId ?? null;
      if (meta.mediaKey && urls.has(meta.mediaKey)) {
        row._resolvedMediaUrl = urls.get(meta.mediaKey);
      }
    }
  } catch {
    // message_meta missing (migration pending): legacy behavior.
  }
  return rows;
}

async function fetchMessageDto(ctx: Ctx, messageId: string) {
  const message = await ctx.db.message.findUnique({
    where: { id: messageId, conversation: { plaintextWritesClosed: false, nativeMlsCutover: { is: null }, nativeMlsRequired: { is: null }, nativeMlsExistingRequired: { is: null },
      participants: { some: { userId: me(ctx), status: { in: ["active", "request"] } } } } },
    include: messageInclude,
  });
  if (!message) return null;
  await attachMetas(ctx, [message]);
  if (await effectivePlaintextClosed(ctx.db, message.conversationId)) return null;
  return serializeMessage(message, me(ctx));
}

/** Message + conversation + my participant, with membership enforced. */
async function requireMessage(ctx: Ctx, messageId: string) {
  const message = await ctx.db.message.findUnique({
    where: { id: messageId },
    include: { ...messageInclude, conversation: true },
  });
  if (!message) throw notFound("message");
  const participant = await requireParticipant(ctx, message.conversationId);
  const [closed, required] = await Promise.all([effectivePlaintextClosed(ctx.db, message.conversationId, message.conversation.plaintextWritesClosed),
    requiredPrivateSendingIds(ctx.db, [message.conversationId])]);
  const conversation = { ...message.conversation, plaintextWritesClosed: closed, privateMessagingRequired: required.has(message.conversationId) };
  if (!(await legacyArchiveVisible(ctx, conversation)) ||
      !(await revalidateNativeArchiveRows(ctx, [message])).length) throw forbidden("You are not a member of this conversation");
  return { message, conversation, participant };
}

async function isBlockedEitherWay(ctx: Ctx, otherId: string) {
  const row = await ctx.db.blockedUser.findFirst({
    where: {
      OR: [
        { blockerId: me(ctx), blockedId: otherId },
        { blockerId: otherId, blockedId: me(ctx) },
      ],
    },
    select: { blockerId: true },
  });
  return Boolean(row);
}

/** Membership alone does not grant permission to write to an existing DM.
 * Resolve the peer at write time, and fail closed on missing or ambiguous rows. */
async function requireDmWriteAccess(
  ctx: Ctx,
  conversationId: string,
  operation: "send" | "edit" | "forward" | "interact",
) {
  const peers = await ctx.db.conversationParticipant.findMany({
    where: { conversationId, userId: { not: me(ctx) } },
    select: { userId: true, status: true },
    take: 2,
  });
  const peer = peers[0];
  if (
    peers.length !== 1 || !peer ||
    (peer.status !== "active" && peer.status !== "request") ||
    (await isBlockedEitherWay(ctx, peer.userId))
  ) {
    throw forbidden("You cannot message this person");
  }
  // Editing or replaying an existing send does not consume another slot.
  // The insertion transaction enforces the shared send/forward budget.
  if (peer.status === "request" && operation === "interact") {
    throw forbidden("Wait for them to accept your message request");
  }
  return peer.status;
}

type ChatWrite = {
  conversationId: string;
  content?: string | null;
  mediaKey?: string | null;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaType?: string | null;
  sticker?: string | null;
  replyToId?: string | null;
  forwardedFromId?: string;
  forwardedConversationId?: string;
  poll?: { question: string; options: string[] } | null;
  clientMessageId?: string | null;
  scheduledAt?: Date | null;
  disappearingSeconds?: number | null;
};

/** A message must never commit without its attachment, receipt or publication state. */
async function writeChatMessage(
  ctx: { db: Context["db"]; session: Ctx["session"] },
  conversation: { type: string; disappearingSeconds: number | null; plaintextWritesClosed?: boolean },
  input: ChatWrite,
) {
  const { conversationId, clientMessageId, forwardedFromId } = input;
  const senderId = me(ctx);
  const receipt = clientMessageId ? {
    conversationId_senderId_clientMessageId: { conversationId, senderId, clientMessageId },
  } : null;
  const write = () => ctx.db.$transaction(async tx => {
    const current = { ...ctx, db: tx };
    const parents = [...new Set([conversationId, ...(input.forwardedConversationId ? [input.forwardedConversationId] : [])])].sort();
    await tx.$queryRaw`SELECT id FROM "conversation" WHERE id=ANY(${parents}::text[]) ORDER BY id FOR UPDATE`;
    const live = await getConversation(current, conversationId);
    if (forwardedFromId && input.forwardedConversationId) {
      const source = await getConversation(current, input.forwardedConversationId);
      await requireParticipant(current, source.id);
      requireLegacyWrite(source);
      const row = await tx.message.findUnique({ where: { id: forwardedFromId }, select: { conversationId: true, deletedAt: true } });
      if (!row || row.deletedAt || row.conversationId !== source.id) throw notFound("message");
    }
    const dm = live.type === "dm";
    const membership = () => requireParticipant(current, conversationId, { allowRequest: dm && !forwardedFromId });
    const peerStatus = () => requireDmWriteAccess(current, conversationId, forwardedFromId ? "forward" : "send");
    let member = await membership();
    requireLegacyWrite(live);
    // The parent lock and live fence guarantee an old receipt cannot reopen legacy sending.
    let pending = dm && await peerStatus() === "request";
    if (pending || member.status === "request") {
      // Both sides lock the same request row. A concurrent first reply may
      // already have accepted it, so refresh eligibility before deduplicating.
      await tx.$queryRaw`SELECT 1 FROM "conversation_participant"
        WHERE "conversationId" = ${conversationId} AND status = 'request'
        ORDER BY "userId" FOR UPDATE`;
      member = await membership();
      pending = await peerStatus() === "request";
    }
    if (!forwardedFromId && containsEveryone(input.content) && !canUseEveryone(member.role)) {
      throw forbidden("Only moderators can mention everyone");
    }
    if ((!dm || forwardedFromId) && !canWriteInConversation(conversation.type, member.role, member.status)) {
      throw forbidden(
        conversation.type === "channel" && !forwardedFromId
          ? "Only moderators can post in this channel"
          : "You cannot write in this conversation",
      );
    }
    if (receipt) {
      const prior = await tx.messageMeta.findUnique({ where: receipt, select: { messageId: true } });
      if (prior) return { replay: prior.messageId } as const;
    }
    if (pending && await tx.message.count({ where: { conversationId, senderId } })) {
      throw forbidden("Wait for them to accept your message request");
    }
    if (input.replyToId) {
      const replyTo = await tx.message.findUnique({
        where: { id: input.replyToId }, select: { conversationId: true },
      });
      if (!replyTo || replyTo.conversationId !== conversationId) throw notFound("message");
    }
    if (dm && member.status === "request") {
      // Accept only if the reply itself commits and the request is still open.
      await tx.conversationParticipant.update({
        where: { conversationId_userId: { conversationId, userId: senderId }, status: "request" },
        data: { status: "active" },
      });
    }
    // A legacy forward can legitimately have no side row. A failed read
    // must not be mistaken for that case and create an empty attachment.
    const sourceMeta = forwardedFromId
      ? await tx.messageMeta.findUnique({ where: { messageId: forwardedFromId }, select: { mediaKey: true } })
      : null;
    const mediaKey = sourceMeta?.mediaKey ?? input.mediaKey ?? null;
    const now = new Date();
    const scheduled = input.scheduledAt && input.scheduledAt > now ? input.scheduledAt : null;
    const message = await tx.message.create({
      data: {
        conversationId, senderId, forwardedFromId,
        content: input.content ?? null,
        mediaUrl: mediaKey ? null : (input.mediaUrl ?? null),
        mediaType: input.mediaType ?? null,
        mediaName: input.mediaName ?? null,
        replyToId: input.replyToId ?? null,
        sticker: input.sticker ?? null,
        poll: input.poll ?? undefined,
        pollVotes: input.poll ? {} : undefined,
        scheduledAt: input.scheduledAt ?? null,
        expiresAt: disappearingExpiresAt(
          scheduled ?? now, input.disappearingSeconds ?? conversation.disappearingSeconds,
        ),
      },
      // No reactions can exist before commit. A reply still needs its live
      // parent projection; ordinary text sends need only the sender.
      include: { sender: messageInclude.sender, ...(input.replyToId ? { replyTo: messageInclude.replyTo } : {}) },
    });
    await tx.messageMeta.create({
      data: {
        messageId: message.id, conversationId, senderId,
        clientMessageId: clientMessageId ?? null, mediaKey, publishedAt: scheduled ? null : now,
      },
    });
    await tx.conversation.updateMany({
      where: { id: conversationId, OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: message.createdAt } }] },
      data: { lastMessageAt: message.createdAt },
    });
    return { message, now, scheduled } as const;
  });
  try {
    return await write();
  } catch (error) {
    // The failed transaction already rolled back its message. Look up only
    // the winner for this sender and conversation, outside the transaction.
    if (receipt && isUniqueViolation(error)) {
      const winner = await ctx.db.messageMeta.findUnique({ where: receipt, select: { messageId: true } });
      if (winner) return { replay: winner.messageId } as const;
    }
    throw error;
  }
}

async function follows(ctx: Ctx, followerId: string, followingId: string) {
  const row = await ctx.db.follow.findUnique({
    where: { followerId_followingId: { followerId, followingId } },
    select: { followerId: true },
  });
  return Boolean(row);
}

export const chatRouter = router({
  /** Durable policy state only. It never grants access to a conversation or
   * confirms device readiness; the client still applies its local build gate. */
  nativeEncryptionPolicyStatus: protectedProcedure.query(async ({ ctx }) => {
    const setupOwnerId = me(ctx);
    const [row] = await ctx.db.$queryRaw<{ birthRequired: boolean; existing: string; privateMessagingRequired: boolean; registeredPrivateDevice: boolean; accountRecoveryRequired: boolean; accountRecoveryConfigured: boolean }[]>`
      SELECT birth.enabled AS "birthRequired", existing.state AS existing, sending.enabled AS "privateMessagingRequired",
        EXISTS (SELECT 1 FROM public.native_mls_device d WHERE d."ownerId"=${setupOwnerId} AND d."revokedAt" IS NULL) AS "registeredPrivateDevice",
        recovery.enabled AS "accountRecoveryRequired",
        EXISTS (SELECT 1 FROM public.native_mls_account_recovery a WHERE a."ownerId"=${setupOwnerId}) AS "accountRecoveryConfigured"
      FROM "native_mls_creation_policy" birth CROSS JOIN "native_mls_existing_policy" existing
      CROSS JOIN public.native_mls_private_sending_policy sending CROSS JOIN public.native_mls_account_recovery_policy recovery
      WHERE birth.id='private-human' AND existing.id='private-human-v1' AND sending.id='private-sending-v1' AND recovery.id='account-recovery-v1'
    `;
    if (!row || typeof row.birthRequired !== "boolean" || typeof row.privateMessagingRequired !== "boolean" || typeof row.registeredPrivateDevice !== "boolean" ||
        typeof row.accountRecoveryRequired !== "boolean" || typeof row.accountRecoveryConfigured !== "boolean" ||
        !["disabled", "frozen", "complete"].includes(row.existing)) throw new TRPCError({ code: "PRECONDITION_FAILED" });
    return { birthRequired: row.birthRequired, existing: row.existing as "disabled" | "frozen" | "complete",
      setupOwnerId, privateMessagingRequired: row.privateMessagingRequired, registeredPrivateDevice: row.registeredPrivateDevice,
      ...(row.accountRecoveryRequired ? {accountRecoveryRequired: true as const, accountRecoveryConfigured: row.accountRecoveryConfigured}: {}) };
  }),

  listConversations: protectedProcedure
    .input(
      z
        .object({
          folder: z.string().trim().max(50).nullish(),
          archived: z.boolean().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const mine = await ctx.db.conversationParticipant.findMany({
        where: {
          userId: me(ctx),
          status: "active",
          ...(input?.folder !== undefined ? { folder: input.folder ?? null } : {}),
          ...(input?.archived !== undefined ? { archived: input.archived } : {}),
        },
        include: { conversation: true },
      });
      const items = await summariesFor(
        ctx,
        mine.map((row: any) => ({ conversation: row.conversation, myParticipant: row })),
      );
      items.sort((a: any, b: any) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "");
      });
      return { items };
    }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    const mine = await ctx.db.conversationParticipant.findMany({
      where: { userId: me(ctx), status: "active" },
      select: { conversationId: true, lastReadAt: true },
    });
    const access = await nativeArchiveAccess(ctx, mine.map(row => row.conversationId));
    const counts = await unreadCountsFor(ctx, mine, access);
    const initial = new Set(access.filter(row => row.allowed).map(row => row.conversationId));
    for (const marker of await nativeArchiveAccess(ctx, mine.map(row => row.conversationId))) {
      if (!marker.allowed || !initial.has(marker.conversationId)) counts.delete(marker.conversationId);
    }
    return { count: [...counts.values()].reduce((sum, n) => sum + n, 0) };
  }),

  getConversation: protectedProcedure.input(idInput).query(async ({ ctx, input }) => {
    const conversation = await getConversation(ctx, input.conversationId);
    const participant = await getParticipant(ctx, input.conversationId, me(ctx));
    const readable =
      participant?.status === "active" ||
      (conversation.type === "dm" && participant?.status === "request") ||
      (conversation.type === "channel" && conversation.isPublic);
    if (!readable) throw forbidden("You are not a member of this conversation");
    const summary = await summaryFor(ctx, conversation, participant);
    const inviteModerator = participant?.status === "active" && isModeratorRole(participant.role);
    // Display hint for this accepted member only; signed V3 scope and locked
    // invitation admission independently check the live policy on every write.
    const nativeWide16Available = ctx.nativeWide16ReadHint && participant?.status === "active" &&
      conversation.type === "group" && summary?.nativePolicyConverted === true &&
      (await ctx.db.$queryRaw<[{ capacity: number }]>`SELECT incommon_native_v3_owner_limit(${conversation.id}) AS capacity`)[0].capacity === 8;
    return {
      ...summary,
      ...(nativeWide16Available ? { nativeWide16Available: true as const } : {}),
      description: conversation.description,
      announcement: conversation.announcement,
      disappearingSeconds: conversation.disappearingSeconds,
      // Invite links are moderator-only information.
      inviteToken: inviteModerator ? conversation.inviteToken : null,
      ...(inviteModerator ? { publicInvitePreview: Boolean(conversation.inviteToken && conversation.invitePreviewId) } : {}),
      createdById: conversation.createdById,
      createdAt: conversation.createdAt.toISOString(),
    };
  }),

  createDm: protectedProcedure
    .input(z.object({ userId: z.string().min(1), requireNative: z.literal(true).optional() }))
    .mutation(async ({ ctx, input }) => {
      if (input.userId === me(ctx)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot message yourself" });
      }
      const { created, conversationId, requestPending, transport } = await ctx.db.$transaction(async tx => {
        // There is no unique key for the unordered pair in the participant table.
        // Lock that pair only, also covering simultaneous starts from opposite sides.
        const pair = JSON.stringify([me(ctx), input.userId].sort());
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('chat.dm.pair'), hashtext(${pair}))`;
        const current = { ...ctx, db: tx };
        const target = await tx.user.findUnique({
          where: { id: input.userId },
          select: { id: true, isPrivate: true, chatWhoCanMessage: true },
        });
        if (!target) throw notFound("profile");
        if (await isBlockedEitherWay(current, input.userId)) {
          throw forbidden("You cannot message this person");
        }
        const existing = await tx.conversation.findFirst({
          where: {
            type: "dm",
            AND: [
              { participants: { some: { userId: me(ctx) } } },
              { participants: { some: { userId: input.userId } } },
            ],
          },
          // Old duplicates can exist: both peers must reopen the same thread.
          orderBy: [{ plaintextWritesClosed: "desc" }, { lastMessageAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
          include: { participants: true },
        });
        if (existing) {
          // A removed member must never regain archive access via createDm.
          // Re-open voluntarily left/requested threads only under the same
          // canonical parent lock used by membership changes and cutover.
          await tx.$queryRaw`SELECT id FROM "conversation" WHERE id=${existing.id} FOR UPDATE`;
          const live = await getConversation(current, existing.id);
          const [marker] = await nativeArchiveAccess(current, [existing.id]);
          const transport: ChatTransport = marker?.transport ?? (live.plaintextWritesClosed ? "matrix" : "legacy");
          const explicitRequest = live.privateMessagingRequired || transport === "native-required" || transport === "native-policy-required";
          const mine = await getParticipant(current, existing.id, me(ctx));
          if (!mine || !["active", "left", "request"].includes(mine.status) ||
              (explicitRequest && mine.status === "left")) {
            throw forbidden("You are not a member of this conversation");
          }
          // Required requests always use the explicit accept/decline action.
          // Re-opening the contact does not accept a request or revive a decline.
          if (mine.status !== "active" && !(explicitRequest && mine.status === "request")) {
            await tx.conversationParticipant.update({
              where: { conversationId_userId: { conversationId: existing.id, userId: me(ctx) }, status: mine.status },
              data: { status: "active", leftAt: null, ...(mine.status === "left" ? { joinedAt: new Date() } : {}) },
            });
          }
          const other = await getParticipant(current, existing.id, input.userId);
          return { created: false, conversationId: existing.id,
            requestPending: other?.status === "request" || (explicitRequest && mine.status === "request"),
            transport };
        }
        // Serialize the rolling-day count only for new DMs by the same sender.
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('chat.dm.creator'), hashtext(${me(ctx)}))`;
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const recent = await tx.conversation.count({
          where: { type: "dm", createdById: me(ctx), createdAt: { gte: since } },
        });
        if (recent >= 20) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Too many new conversations today, try again later",
          });
        }
        const [senderFollowsRecipient, recipientFollowsSender] = await Promise.all([
          follows(current, me(ctx), input.userId),
          follows(current, input.userId, me(ctx)),
        ]);
        const requestPending = dmNeedsRequest({
          recipientIsPrivate: target.isPrivate,
          senderFollowsRecipient,
          recipientFollowsSender,
          chatWhoCanMessage: target.chatWhoCanMessage,
        });
        const birth = await privateChatBirth(tx, ctx.nativePrivateChatRequired, input.requireNative, ctx.nativePreviewPrivateChatRequired);
        const conversation = await tx.conversation.create({
          data: {
            type: "dm",
            createdById: me(ctx),
            ...birth.data,
            participants: {
              create: [
                { userId: me(ctx), role: "owner", status: "active" },
                {
                  userId: input.userId,
                  role: "member",
                  status: requestPending ? "request" : "active",
                },
              ],
            },
          },
        });
        return { created: true, conversationId: conversation.id, requestPending, transport: birth.transport };
      });
      if (created) {
        publish([input.userId], {
          type: "conversation", conversationId, userId: me(ctx), payload: { requestPending },
        });
      }
      return { conversationId, requestPending, transport };
    }),

  createGroup: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(100),
        description: z.string().trim().max(500).nullish(),
        memberIds: z.array(z.string().min(1).max(256)).max(100).default([]),
        spaceId: z.string().min(1).nullish(),
        requireNative: z.literal(true).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const ownerId = me(ctx);
      await requireGroupOperationBudget(ownerId);
      return ctx.db.$transaction(async tx => {
        await requireOwnSpace({ ...ctx, db: tx }, input.spaceId);
        if (input.spaceId && input.requireNative) throw new TRPCError({ code: "PRECONDITION_FAILED" });
        const birth = input.spaceId ? { transport: "legacy" as const, data: {} } : await privateChatBirth(tx, ctx.nativePrivateChatRequired, input.requireNative, ctx.nativePreviewPrivateChatRequired);
        const distinctInvitees = new Set(input.memberIds.filter(id => id !== ownerId)).size;
        if ((birth.transport === "native-required" && distinctInvitees > 3) ||
            (birth.transport === "matrix" && distinctInvitees > 7)) throw new TRPCError({ code: "PRECONDITION_FAILED" });
        const conversation = await tx.conversation.create({
          data: {
            type: "group", name: input.name, description: input.description ?? null,
            spaceId: input.spaceId ?? null, createdById: ownerId,
            ...birth.data,
            participants: { create: [{ userId: ownerId, role: "owner", status: "active" }] },
          },
          select: { id: true },
        });
        if (input.memberIds.length) {
          await queueGroupInvitations(tx, conversation.id, ownerId, input.memberIds, ctx.nativeWide16);
        }
        return { conversationId: conversation.id, transport: birth.transport };
      });
    }),

  createChannel: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(100),
        description: z.string().trim().max(500).nullish(),
        isPublic: z.boolean().default(true),
        spaceId: z.string().min(1).nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOwnSpace(ctx, input.spaceId);
      const conversation = await ctx.db.conversation.create({
        data: {
          type: "channel",
          name: input.name,
          description: input.description ?? null,
          isPublic: input.isPublic,
          spaceId: input.spaceId ?? null,
          createdById: me(ctx),
          participants: { create: [{ userId: me(ctx), role: "owner", status: "active" }] },
        },
      });
      return { conversationId: conversation.id };
    }),

  createInvite: protectedProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    if (await nativeExistingPhase(ctx.db, input.conversationId) === "migrating") throw new TRPCError({ code: "PRECONDITION_FAILED" });
    const result = await rotateChatInvite(ctx.db, input.conversationId, me(ctx));
    await publishToConversation(ctx, input.conversationId, { type: "conversation" }).catch(() => undefined);
    return result;
  }),

  setPublicInvitePreview: protectedProcedure.input(publicInvitePreviewInput).mutation(async ({ ctx, input }) => {
    if (input.enabled && await nativeExistingPhase(ctx.db, input.conversationId) === "migrating") throw new TRPCError({ code: "PRECONDITION_FAILED" });
    const result = await setPublicInvitePreview(ctx.db, me(ctx), input);
    await publishToConversation(ctx, input.conversationId, { type: "conversation" }).catch(() => undefined);
    return result;
  }),

  joinByInvite: protectedProcedure
    .input(z.object({ token: z.string().min(1).max(256) }))
    .mutation(async ({ ctx, input }) => {
      const conversationId = await ctx.db.$transaction(async tx => {
        // Serialize token validity against rotation, privacy changes and the
        // membership invalidation trigger. Acquire its parent-row lock first
        // rather than upgrading two concurrent shared invite locks.
        const [conversation] = await tx.$queryRaw<{ id: string; type: string }[]>`
          SELECT id, type FROM "conversation" WHERE "inviteToken" = ${input.token} FOR UPDATE
        `;
        if (!conversation) throw notFound("invite link");
        if (conversation.type === "dm") throw forbidden("Direct messages have no invite links");
        if (await tx.project.findFirst({ where: { conversationId: conversation.id }, select: { id: true } })) {
          // A project is joined through its own membership flow, never a generic chat link.
          throw notFound("invite link");
        }
        const current = { ...ctx, db: tx };
        const phase = await nativeExistingPhase(tx, conversation.id);
        if (phase === "migrating") throw new TRPCError({ code: "PRECONDITION_FAILED" });
        const required = phase === "converted" || Boolean(await tx.nativeMlsRequired.findUnique({ where: { conversationId: conversation.id }, select: { conversationId: true } }));
        if (required) {
          const mine = await getParticipant(current, conversation.id, me(ctx));
          if (mine?.status !== "active") {
            const [eligibility] = await tx.$queryRaw<{ allowed: boolean }[]>`
              SELECT EXISTS (
                SELECT 1 FROM "user" u WHERE u.id=${me(ctx)}
                AND (u."suspendedUntil" IS NULL OR u."suspendedUntil"<=(clock_timestamp() AT TIME ZONE 'UTC'))
                AND NOT EXISTS (SELECT 1 FROM "account_state" a WHERE a."userId"=u.id AND a."deactivatedAt" IS NOT NULL)
                AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId"=u.id AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)
                AND NOT EXISTS (
                  SELECT 1 FROM "conversation_participant" p JOIN "blocked_user" b
                    ON (b."blockerId",b."blockedId") IN ((u.id,p."userId"),(p."userId",u.id))
                  WHERE p."conversationId"=${conversation.id} AND p.status='active'
                )
              ) AS allowed
            `;
            if (!eligibility?.allowed) throw forbidden("You are not a member of this conversation");
            const reserved = await tx.conversationJoinRequest.count({
              where: { conversationId: conversation.id, recipientId: { not: me(ctx) }, status: "pending", expiresAt: { gt: new Date() } },
            });
            const active = await tx.conversationParticipant.count({ where: { conversationId: conversation.id, status: "active" } });
            const ownerLimit = ctx.nativeWide16 && phase === "converted"
              ? (await tx.$queryRaw<[{ capacity: number }]>`SELECT incommon_native_v3_owner_limit(${conversation.id}) AS capacity`)[0].capacity
              : 4;
            if (active + reserved >= ownerLimit) throw new TRPCError({ code: "PRECONDITION_FAILED" });
          }
        }
        await joinVoluntarily(current, conversation.id, conversation.type === "channel" ? "subscriber" : "member");
        if (required) await tx.conversationJoinRequest.updateMany({
          where: { conversationId: conversation.id, recipientId: me(ctx), status: "pending" }, data: { status: "closed" },
        });
        return conversation.id;
      }, { isolationLevel: "ReadCommitted" });
      await publishToConversation(ctx, conversationId, { type: "conversation" });
      return { conversationId };
    }),

  addMembers: protectedProcedure
    .input(z.object({ conversationId: z.string().min(1), userIds: z.array(z.string().min(1).max(256)).min(1).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const inviterId = me(ctx);
      await requireGroupOperationBudget(inviterId);
      await ctx.db.$transaction(async tx => {
        const current = { ...ctx, db: tx };
        // Order issuance against concurrent removal, leave, or role changes.
        await tx.$queryRaw`
          SELECT "userId" FROM "conversation_participant"
          WHERE "conversationId" = ${input.conversationId} AND "userId" = ${inviterId} FOR SHARE
        `;
        const participant = await requireParticipant(current, input.conversationId);
        const conversation = await getConversation(current, input.conversationId);
        if (conversation.type === "dm") throw forbidden("Direct messages cannot gain members");
        if (await nativeExistingPhase(tx, input.conversationId) === "migrating") throw new TRPCError({ code: "PRECONDITION_FAILED" });
        if (!isModeratorRole(participant.role)) throw forbidden("Only moderators can add members");
        if (await tx.project.findFirst({ where: { conversationId: input.conversationId }, select: { id: true } })) {
          throw new TRPCError({ code: "FORBIDDEN" });
        }
        await queueGroupInvitations(tx, input.conversationId, inviterId, input.userIds, ctx.nativeWide16);
      });
      // Legacy clients may read "added"; nobody has joined yet. Never disclose
      // which targets existed, blocked the inviter, or disallowed requests.
      return { added: 0, requested: true };
    }),

  removeMember: protectedProcedure
    .input(z.object({ conversationId: z.string().min(1), userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const participant = await requireParticipant(ctx, input.conversationId);
      const target = await getParticipant(ctx, input.conversationId, input.userId);
      if (!target) throw notFound("member");
      const self = input.userId === me(ctx);
      if (!self) {
        if (!isAdminRole(participant.role)) throw forbidden("Only admins can remove members");
        if (target.role === "owner") throw forbidden("The owner cannot be removed");
      }
      if (self) {
        await leaveIfStillActive(ctx, input.conversationId, participant.role);
        await promoteSuccessor(ctx, input.conversationId, participant.role);
      } else {
        const changed = await ctx.db.conversationParticipant.updateMany({
          where: {
            conversationId: input.conversationId, userId: input.userId, role: { not: "owner" },
            conversation: { participants: { some: { userId: me(ctx), status: "active", role: { in: ["owner", "admin"] } } } },
          },
          data: { status: "removed", leftAt: new Date() },
        });
        if (!changed.count) throw new TRPCError({ code: "CONFLICT" });
      }
      await revokeFromCall(ctx, input.conversationId, input.userId);
      publish([input.userId], {
        type: "conversation",
        conversationId: input.conversationId,
        userId: me(ctx),
      });
      return { removed: true };
    }),

  setRole: protectedProcedure
    .input(
      z.object({
        conversationId: z.string().min(1),
        userId: z.string().min(1),
        role: z.enum(["admin", "moderator", "member", "subscriber"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const participant = await requireParticipant(ctx, input.conversationId);
      if (participant.role !== "owner") throw forbidden("Only the owner can change roles");
      if (input.userId === me(ctx)) throw forbidden("You cannot change your own role");
      const phase = await nativeExistingPhase(ctx.db, input.conversationId);
      if (phase === "migrating" || (input.role === "subscriber" && (phase === "converted" || await ctx.db.nativeMlsRequired.findUnique({ where: { conversationId: input.conversationId }, select: { conversationId: true } })))) {
        throw new TRPCError({ code: "PRECONDITION_FAILED" });
      }
      const target = await getParticipant(ctx, input.conversationId, input.userId);
      if (!target || target.status !== "active") throw notFound("member");
      await ctx.db.conversationParticipant.update({
        where: { conversationId_userId: { conversationId: input.conversationId, userId: input.userId } },
        data: { role: input.role },
      });
      // Demotion (e.g. admin -> member, member -> channel subscriber)
      // must shrink the live call permission now, not at next join.
      const conversation = await getConversation(ctx, input.conversationId);
      const callRole = callRoleFor(conversation.type, input.role);
      await updateLiveKitParticipantRole(
        liveKitRoomName("group_call", input.conversationId),
        input.userId,
        callRole,
      );
      await syncLiveSessionParticipant(ctx, { conversationId: input.conversationId }, input.userId, {
        role: callRole,
      });
      publish([input.userId], {
        type: "conversation",
        conversationId: input.conversationId,
        userId: me(ctx),
        payload: { role: input.role },
      });
      return { role: input.role };
    }),

  leave: protectedProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    const participant = await requireParticipant(ctx, input.conversationId);
    await leaveIfStillActive(ctx, input.conversationId, participant.role);
    await promoteSuccessor(ctx, input.conversationId, participant.role);
    await revokeFromCall(ctx, input.conversationId, me(ctx));
    await publishToConversation(ctx, input.conversationId, { type: "conversation" });
    return { left: true };
  }),

  messages: protectedProcedure
    .input(
      z.object({
        conversationId: z.string().min(1),
        cursor: z.string().min(1).nullish(),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const conversation = await getConversation(ctx, input.conversationId);
      const participant = await getParticipant(ctx, input.conversationId, me(ctx));
      const readable =
        participant?.status === "active" ||
        (conversation.type === "dm" && participant?.status === "request") ||
        (conversation.type === "channel" && conversation.isPublic);
      if (!readable) throw forbidden("You are not a member of this conversation");
      const nativeIds = await nativeArchiveAccess(ctx, [input.conversationId]);
      const policyMarker = nativeIds.find(marker => marker.transport === "native-policy-required");
      if (conversation.plaintextWritesClosed && (participant?.status !== "active" || !(await legacyArchiveVisible(ctx, conversation)))) return { items: [], nextCursor: null };
      const now = new Date();
      let rows: any[];
      if (policyMarker) {
        if (!policyMarker.allowed || !policyMarker.nativePolicyConverted) return { items: [], nextCursor: null };
        const cursor = input.cursor ? Prisma.sql`(m."createdAt",m.id)<(
          SELECT pivot."createdAt",pivot.id FROM "message" pivot
          WHERE pivot.id=${input.cursor} AND pivot."conversationId"=${input.conversationId}
            AND incommon_native_existing_published(pivot.id)
        )` : Prisma.sql`TRUE`;
        const ids = await policyArchiveMessageIds(ctx, nativeIds, cursor, input.limit + 1);
        rows = ids.length ? await ctx.db.message.findMany({
          where: { id: { in: ids } }, include: messageInclude,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }) : [];
      } else {
        rows = await ctx.db.message.findMany({
          where: {
            conversationId: input.conversationId,
            AND: [
              legacyHistoryWhere(me(ctx), nativeIds),
              { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
              { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }, { senderId: me(ctx) }] },
            ],
          },
          include: messageInclude,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: input.limit + 1,
          ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        });
      }
      const page = rows.slice(0, input.limit);
      // Channel views: fetching a page counts as viewing those posts —
      // once per viewer+page per TTL, because the client polls this
      // query every few seconds and every poll used to add a view.
      if (
        conversation.type === "channel" &&
        page.length &&
        shouldCountChannelView(`${me(ctx)}:${input.conversationId}:${input.cursor ?? "first"}`)
      ) {
        await ctx.db.message.updateMany({
          where: { id: { in: page.map((row: any) => row.id) } },
          data: { viewCount: { increment: 1 } },
        });
        for (const row of page) row.viewCount = (row.viewCount ?? 0) + 1;
      }
      await attachMetas(ctx, page);
      const verifiedPage = await revalidateNativeArchiveRows(ctx, page);
      const items = verifiedPage
        .filter((row: any) => isMessageVisible(row, me(ctx), now))
        .map((row: any) => serializeMessage(row, me(ctx)))
        .reverse();
      return {
        items,
        nextCursor: verifiedPage.length === page.length && rows.length > input.limit ? page[page.length - 1]?.id ?? null : null,
      };
    }),

  heldLegacySchedules: protectedProcedure
    .input(z.object({
      conversationId: z.string().min(1), cursor: z.string().min(1).nullish(),
      limit: z.number().int().min(1).max(100).default(50),
    }))
    .query(async ({ ctx, input }) => {
      await requireParticipant(ctx, input.conversationId);
      const [marker] = await nativeArchiveAccess(ctx, [input.conversationId]);
      if (marker?.transport !== "native-policy-required" || !marker.nativePolicyConverted || !marker.allowed) {
        return { items: [], nextCursor: null };
      }
      const viewerId = me(ctx);
      const cursor = input.cursor ? Prisma.sql`AND (m."scheduledAt",m.id)<(
        SELECT pivot."scheduledAt",pivot.id FROM "message" pivot
        JOIN "native_mls_canceled_schedule" held ON held."messageId"=pivot.id
        WHERE pivot.id=${input.cursor} AND pivot."conversationId"=${input.conversationId}
          AND pivot."senderId"=${viewerId} AND held."senderId"=${viewerId}
      )` : Prisma.empty;
      const rows = await ctx.db.$queryRaw<{
        id: string; senderId: string; content: string | null; createdAt: Date; scheduledAt: Date;
        mediaType: string | null; mediaName: string | null;
      }[]>`
        SELECT m.id,m."senderId",m.content,m."createdAt",m."scheduledAt",m."mediaType",m."mediaName"
        FROM "native_mls_canceled_schedule" h JOIN "message" m ON m.id=h."messageId"
        WHERE h."conversationId"=${input.conversationId} AND m."conversationId"=h."conversationId"
          AND h."senderId"=${viewerId} AND m."senderId"=h."senderId" AND m."deletedAt" IS NULL
          AND m."scheduledAt" IS NOT NULL AND incommon_native_existing_held(m.id)
        ${cursor}
        ORDER BY m."scheduledAt" DESC,m.id DESC LIMIT ${input.limit + 1}
      `;
      const [current] = await nativeArchiveAccess(ctx, [input.conversationId]);
      if (current?.transport !== "native-policy-required" || !current.allowed || !current.nativePolicyConverted) {
        return { items: [], nextCursor: null };
      }
      const items = rows.slice(0, input.limit).map(row => ({
        ...row, createdAt: row.createdAt.toISOString(), scheduledAt: row.scheduledAt.toISOString(),
      }));
      return { items, nextCursor: rows.length > input.limit ? items[items.length - 1]?.id ?? null : null };
    }),

  sendMessage: protectedProcedure
    .input(
      z.object({
        conversationId: z.string().min(1),
        content: z.string().trim().max(4000).nullish(),
        mediaUrl: z.string().trim().max(1000).nullish(),
        mediaType: z.enum(["image", "video", "audio", "file", "gif", "sticker"]).nullish(),
        mediaName: z.string().trim().max(255).nullish(),
        replyToId: z.string().min(1).nullish(),
        sticker: z.string().trim().max(500).nullish(),
        poll: z
          .object({
            question: z.string().trim().min(1).max(300),
            options: z.array(z.string().trim().min(1).max(100)).min(2).max(6),
          })
          .nullish(),
        scheduledAt: z.coerce.date().nullish(),
        disappearingSeconds: z.number().int().min(1).max(60 * 60 * 24 * 30).nullish(),
        // Idempotency key from the client (Etap 1): resending the same
        // clientMessageId returns the original message, never a duplicate.
        clientMessageId: z.string().trim().min(1).max(100).nullish(),
        // Private attachment object key from a purpose=chat presign. When
        // set, no public URL is stored; reads return a presigned GET.
        mediaKey: z.string().trim().max(500).nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const conversation = await getConversation(ctx, input.conversationId);
      // Ownership is proven by the key prefix (minted only for the
      // uploader): attaching someone else's private object would hand
      // every participant a presigned GET and block its GC. Forwards
      // copy the key server-side and never pass through here.
      if (input.mediaKey && !isOwnUploadKey(input.mediaKey, me(ctx))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid attachment" });
      }
      if (!input.content && !input.mediaUrl && !input.mediaKey && !input.sticker && !input.poll) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Write something first" });
      }
      const result = await writeChatMessage(ctx, conversation, input);
      if (result.replay !== undefined) {
        const existing = await fetchMessageDto(ctx, result.replay);
        if (!existing) throw notFound("message");
        return existing;
      }
      const { message, now, scheduled } = result;
      // The receipt committed with this new message. For private attachments
      // keep the normal signed-URL path. Replays always re-read current data.
      if (input.mediaKey) await attachMetas(ctx, [message]);
      const dto = serializeMessage({ ...message, _clientMessageId: input.clientMessageId ?? null }, me(ctx));
      // Scheduled messages go out when due; until then only the author
      // sees them, so nothing is published now.
      if (!scheduled && !(await effectivePlaintextClosed(ctx.db, input.conversationId))) {
        const recipients = await ctx.db.conversationParticipant.findMany({
          where: {
            conversationId: input.conversationId,
            conversation: { plaintextWritesClosed: false },
            status: conversation.type === "dm" ? { in: ["active", "request"] } : "active",
            userId: { not: me(ctx) },
          },
          select: { userId: true, mutedUntil: true },
        });
        if (await effectivePlaintextClosed(ctx.db, input.conversationId)) return dto;
        publish(
          recipients.map((row: any) => row.userId),
          { type: "message", conversationId: input.conversationId, userId: me(ctx), message: dto },
        );
        // Muted conversations still sync realtime, but never push.
        const pushIds = pushRecipientIds(recipients, now);
        if (pushIds.length) {
          await enqueueJob(ctx.db, {
            type: "push-send",
            dedupeKey: `push-message:${message.id}`,
            payload: {
              userIds: pushIds,
              messageId: message.id,
            },
          }).catch(() => undefined);
        }
      }
      return dto;
    }),

  editMessage: protectedProcedure
    .input(z.object({ messageId: z.string().min(1), content: z.string().trim().min(1).max(4000) }))
    .mutation(async ({ ctx, input }) => {
      const { message, conversation } = await requireMessage(ctx, input.messageId);
      requireLegacyWrite(conversation);
      if (message.senderId !== me(ctx)) throw forbidden("You can only edit your own messages");
      if (message.deletedAt) throw forbidden("That message was deleted");
      if (conversation.type === "dm") await requireDmWriteAccess(ctx, message.conversationId, "edit");
      await ctx.db.message.update({
        where: { id: input.messageId },
        data: { content: input.content, editedAt: new Date() },
      });
      const dto = await fetchMessageDto(ctx, input.messageId);
      await publishToConversation(ctx, message.conversationId, {
        type: "message-edited",
        message: dto,
      });
      return dto;
    }),

  deleteMessage: protectedProcedure
    .input(z.object({ messageId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const { message, participant } = await requireMessage(ctx, input.messageId);
      if (message.senderId !== me(ctx) && !isModeratorRole(participant.role)) {
        throw forbidden("You can only delete your own messages");
      }
      const meta = await ctx.db.messageMeta
        .findUnique({ where: { messageId: input.messageId } })
        .catch(() => null);
      const orphanKey = isSafeUploadKey(meta?.mediaKey)
        ? meta.mediaKey
        : extractUploadKey(message.mediaUrl);
      await ctx.db.message.update({
        where: { id: input.messageId },
        data: { deletedAt: new Date(), content: null, mediaUrl: null, sticker: null },
      });
      if (meta?.mediaKey) {
        await ctx.db.messageMeta
          .update({ where: { messageId: input.messageId }, data: { mediaKey: null } })
          .catch(() => undefined);
      }
      await ctx.db.channelComment
        .deleteMany({ where: { messageId: input.messageId } })
        .catch(() => undefined);
      if (orphanKey) {
        // Worker deletes the object only if nothing else references it
        // (forwards share the key).
        await enqueueJob(ctx.db, {
          type: "s3-delete",
          payload: { key: orphanKey },
          dedupeKey: `s3-delete:${orphanKey}`,
        }).catch(() => undefined);
      }
      await publishToConversation(ctx, message.conversationId, {
        type: "message-deleted",
        payload: { messageId: input.messageId },
      });
      return { deleted: true };
    }),

  pinMessage: protectedProcedure
    .input(z.object({ messageId: z.string().min(1), pinned: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const { message, conversation, participant } = await requireMessage(ctx, input.messageId);
      requireLegacyWrite(conversation);
      if (conversation.type === "dm") await requireDmWriteAccess(ctx, message.conversationId, "interact");
      if (conversation.type !== "dm" && !isModeratorRole(participant.role)) {
        throw forbidden("Only moderators can pin messages");
      }
      await ctx.db.message.update({
        where: { id: input.messageId },
        data: { pinnedAt: input.pinned ? new Date() : null },
      });
      const dto = await fetchMessageDto(ctx, input.messageId);
      await publishToConversation(ctx, message.conversationId, {
        type: "message-edited",
        message: dto,
      });
      return dto;
    }),

  react: protectedProcedure
    .input(z.object({ messageId: z.string().min(1), emoji: z.string().trim().min(1).max(16) }))
    .mutation(async ({ ctx, input }) => {
      const { message, conversation } = await requireMessage(ctx, input.messageId);
      requireLegacyWrite(conversation);
      if (conversation.type === "dm") await requireDmWriteAccess(ctx, message.conversationId, "interact");
      const where = {
        messageId_userId_emoji: { messageId: input.messageId, userId: me(ctx), emoji: input.emoji },
      };
      const existing = await ctx.db.messageReaction.findUnique({ where });
      if (existing) await ctx.db.messageReaction.delete({ where });
      else {
        await ctx.db.messageReaction.create({
          data: { messageId: input.messageId, userId: me(ctx), emoji: input.emoji },
        });
      }
      const dto = await fetchMessageDto(ctx, input.messageId);
      await publishToConversation(ctx, message.conversationId, {
        type: "reaction",
        message: dto,
        payload: { messageId: input.messageId, emoji: input.emoji },
      });
      return { reactions: dto?.reactions ?? [] };
    }),

  forwardMessage: protectedProcedure
    .input(z.object({ messageId: z.string().min(1), conversationId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const { message, conversation } = await requireMessage(ctx, input.messageId);
      requireLegacyWrite(conversation);
      if (message.deletedAt) throw forbidden("That message was deleted");
      const target = await getConversation(ctx, input.conversationId);
      // Forwarding supplies IDs only, so check the copied fields as well.
      assertAllowedContent({
        content: message.content, mediaUrl: message.mediaUrl,
        mediaName: message.mediaName, sticker: message.sticker,
      });
      const result = await writeChatMessage(ctx, target, {
        conversationId: input.conversationId,
        forwardedFromId: message.id,
        forwardedConversationId: message.conversationId,
        content: message.content, mediaUrl: message.mediaUrl, mediaType: message.mediaType,
        mediaName: message.mediaName, sticker: message.sticker,
      });
      if (result.replay !== undefined) throw notFound("message");
      const created = result.message;
      await attachMetas(ctx, [created]);
      const dto = serializeMessage(created, me(ctx));
      await publishToConversation(ctx, input.conversationId, { type: "message", message: dto });
      return dto;
    }),

  voteChatPoll: protectedProcedure
    .input(z.object({ messageId: z.string().min(1), optionIndex: z.number().int().min(0).max(5) }))
    .mutation(async ({ ctx, input }) => {
      const { message, conversation } = await requireMessage(ctx, input.messageId);
      requireLegacyWrite(conversation);
      if (conversation.type === "dm") await requireDmWriteAccess(ctx, message.conversationId, "interact");
      if (!message.poll?.options?.length) throw notFound("poll");
      if (input.optionIndex >= message.poll.options.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That poll option does not exist" });
      }
      // Merge into the locked row instead of replacing all votes with a stale snapshot.
      const voted = await ctx.db.$executeRaw`
        UPDATE "message" SET "pollVotes" = COALESCE("pollVotes", '{}'::jsonb)
          || jsonb_build_object(${me(ctx)}::text, ${input.optionIndex}::integer)
        WHERE id = ${input.messageId} AND "deletedAt" IS NULL AND poll IS NOT NULL`;
      if (!voted) throw notFound("poll");
      const dto = await fetchMessageDto(ctx, input.messageId);
      await publishToConversation(ctx, message.conversationId, {
        type: "message-edited",
        message: dto,
      });
      return dto;
    }),

  markRead: protectedProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    const participant = await requireParticipant(ctx, input.conversationId, { allowRequest: true });
    const conversation = await getConversation(ctx, input.conversationId);
    const readAt = new Date();
    if (conversation.plaintextWritesClosed && (participant.status !== "active" || !(await legacyArchiveVisible(ctx, conversation)))) return { readAt: readAt.toISOString() };
    await ctx.db.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: input.conversationId, userId: me(ctx) } },
      data: { lastReadAt: readAt },
    });
    await ctx.db.participantSync
      .upsert({
        where: { conversationId_userId: { conversationId: input.conversationId, userId: me(ctx) } },
        create: {
          conversationId: input.conversationId,
          userId: me(ctx),
          lastDeliveredAt: readAt,
          lastReadAt: readAt,
        },
        update: { lastDeliveredAt: readAt, lastReadAt: readAt },
      })
      .catch(() => undefined);
    const user = await ctx.db.user.findUnique({
      where: { id: me(ctx) },
      select: { chatReadReceipts: true },
    });
    if (participant.status === "active" && user?.chatReadReceipts === true) {
      await publishToConversation(ctx, input.conversationId, {
        type: "read",
        payload: { readAt: readAt.toISOString() },
      });
    }
    return { readAt: readAt.toISOString() };
  }),

  typing: protectedProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    await requireParticipant(ctx, input.conversationId);
    const conversation = await getConversation(ctx, input.conversationId);
    requireLegacyWrite(conversation);
    if (conversation.type === "dm") await requireDmWriteAccess(ctx, input.conversationId, "interact");
    await publishToConversation(ctx, input.conversationId, { type: "typing" });
    return { ok: true };
  }),

  searchMessages: protectedProcedure
    .input(
      z.object({
        query: z.string().trim().min(1).max(200),
        conversationId: z.string().min(1).nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const mine = await ctx.db.conversationParticipant.findMany({
        where: { userId: me(ctx), status: "active" },
        select: { conversationId: true },
      });
      const allowed = mine.map((row: any) => row.conversationId);
      if (input.conversationId && !allowed.includes(input.conversationId)) {
        throw forbidden("You are not a member of this conversation");
      }
      const nativeIds = await nativeArchiveAccess(ctx, input.conversationId ? [input.conversationId] : allowed);
      const now = new Date();
      const ordinaryRows = await ctx.db.message.findMany({
        where: {
          conversation: { participants: { some: { userId: me(ctx), status: "active" } } },
          conversationId: input.conversationId ? input.conversationId : { in: allowed },
          content: { contains: input.query, mode: "insensitive" },
          deletedAt: null,
          AND: [
            legacyHistoryWhere(me(ctx), nativeIds),
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
            { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }, { senderId: me(ctx) }] },
          ],
        },
        include: messageInclude,
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      const policyIds = await policyArchiveMessageIds(ctx, nativeIds,
        Prisma.sql`m."deletedAt" IS NULL AND position(lower(${input.query}) in lower(m.content))>0`, 50);
      const policyRows = policyIds.length ? await ctx.db.message.findMany({ where: { id: { in: policyIds } }, include: messageInclude }) : [];
      const rows = policyRows.length ? [...ordinaryRows, ...policyRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)).slice(0, 50) : ordinaryRows;
      await attachMetas(ctx, rows);
      return { items: (await revalidateNativeArchiveRows(ctx, rows)).map((row: any) => serializeMessage(row, me(ctx))) };
    }),

  gallery: protectedProcedure
    .input(
      z.object({
        conversationId: z.string().min(1),
        kind: z.enum(["media", "links", "files"]),
      }),
    )
    .query(async ({ ctx, input }) => {
      await requireParticipant(ctx, input.conversationId);
      const viewerId = me(ctx);
      const nativeIds = await nativeArchiveAccess(ctx, [input.conversationId]);
      const now = new Date();
      const where = {
        conversationId: input.conversationId,
        // Also check membership in the message read itself. A member can
        // be removed after the initial permission check above.
        conversation: { participants: { some: { userId: viewerId, status: "active" } } },
        deletedAt: null,
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }, { senderId: viewerId }] },
          legacyHistoryWhere(viewerId, nativeIds),
        ],
        ...(input.kind === "media" ? { mediaUrl: { not: null } } : {}),
        ...(input.kind === "files" ? { mediaType: "file" } : {}),
        ...(input.kind === "links" ? { content: { contains: "http", mode: "insensitive" as const } } : {}),
      };
      const ordinaryRows = await ctx.db.message.findMany({
        where,
        include: {
          ...messageInclude,
          replyTo: { select: {
            ...messageInclude.replyTo.select, conversationId: true, scheduledAt: true, expiresAt: true,
          } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
      });
      const policyFilter = input.kind === "media" ? Prisma.sql`m."mediaUrl" IS NOT NULL OR m."mediaType" IN ('image','video','audio','gif','sticker')` :
        input.kind === "files" ? Prisma.sql`m."mediaType"='file'` : Prisma.sql`position('http' in lower(m.content))>0`;
      const policyIds = await policyArchiveMessageIds(ctx, nativeIds, Prisma.sql`m."deletedAt" IS NULL AND (${policyFilter})`, 100);
      const policyRows = policyIds.length ? await ctx.db.message.findMany({ where: { id: { in: policyIds } }, include: messageInclude }) : [];
      const rows = policyRows.length ? [...ordinaryRows, ...policyRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)).slice(0, 100) : ordinaryRows;
      const visible = rows.filter(row => row.deletedAt === null && isMessageVisible(row, viewerId, now));
      await attachMetas(ctx, visible);
      // Do not return an attachment that expired while its URL was being
      // resolved, or a reply excerpt the viewer cannot currently read.
      const current = new Date();
      return { items: (await revalidateNativeArchiveRows(ctx, visible)).filter(row => isMessageVisible(row, viewerId, current)).map(row => {
        const replyTo = row.replyTo;
        const readableReply = replyTo?.conversationId === row.conversationId &&
          isMessageVisible(replyTo, viewerId, current);
        return serializeMessage({ ...row, replyTo: readableReply ? replyTo : null }, viewerId);
      }) };
    }),

  updateMySettings: protectedProcedure
    .input(
      z.object({
        conversationId: z.string().min(1),
        nickname: z.string().trim().max(50).nullish(),
        folder: z.string().trim().max(50).nullish(),
        archived: z.boolean().optional(),
        pinned: z.boolean().optional(),
        mutedUntil: z.coerce.date().nullish(),
        wallpaper: z.string().trim().max(500).nullish(),
        color: z.string().trim().max(32).nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireParticipant(ctx, input.conversationId, { allowRequest: true });
      const { conversationId, ...data } = input;
      const updated = await ctx.db.conversationParticipant.update({
        where: { conversationId_userId: { conversationId, userId: me(ctx) } },
        data,
      });
      return {
        nickname: updated.nickname,
        folder: updated.folder,
        archived: updated.archived,
        pinned: updated.pinned,
        mutedUntil: updated.mutedUntil?.toISOString() ?? null,
        wallpaper: updated.wallpaper,
        color: updated.color,
      };
    }),

  // POST-only so private image payloads never enter URL logs or GET caches.
  readConversationImages: protectedProcedure.input(conversationImagesReadSchema).mutation(({ ctx, input }) =>
    readConversationImages(ctx.db, me(ctx), input)),

  setConversationImage: protectedProcedure.input(conversationImageWriteSchema).mutation(async ({ ctx, input }) => {
    await setConversationImage(ctx.db, me(ctx), input);
    await publishToConversation(ctx, input.conversationId, { type: "conversation" }).catch(() => undefined);
    return { ok: true as const };
  }),

  updateConversation: protectedProcedure
    .input(
      z.object({
        conversationId: z.string().min(1),
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().trim().max(500).nullish(),
        imageUrl: z.null().optional(), // New shared images use setConversationImage, not remote URLs.
        announcement: z.string().trim().max(500).nullish(),
        disappearingSeconds: z.number().int().min(1).max(60 * 60 * 24 * 30).nullish(),
        isPublic: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const conversation = await getConversation(ctx, input.conversationId);
      const participant = await requireParticipant(ctx, input.conversationId);
      const { conversationId, ...data } = input;
      if (conversation.type === "dm") {
        // In a DM only the disappearing timer is shared settings.
        const keys = Object.keys(data).filter((key) => key !== "disappearingSeconds");
        if (keys.length) throw forbidden("Direct messages only allow the disappearing timer");
      } else if (!isAdminRole(participant.role)) {
        throw forbidden("Only admins can change conversation settings");
      }
      if (conversation.privateMessagingRequired && (data.announcement != null || data.isPublic === true)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "PRIVATE_MESSAGING_REQUIRES_ENCRYPTION" });
      }
      if (conversation.plaintextWritesClosed && (data.announcement !== undefined || data.disappearingSeconds !== undefined || data.isPublic === true) &&
          (await nativeExistingPhase(ctx.db, conversationId) !== null ||
            await ctx.db.nativeMlsRequired.findUnique({ where: { conversationId }, select: { conversationId: true } }))) {
        throw new TRPCError({ code: "PRECONDITION_FAILED" });
      }
      const updated = await ctx.db.conversation.update({ where: { id: conversationId }, data });
      await publishToConversation(ctx, conversationId, { type: "conversation" });
      return {
        id: updated.id,
        name: updated.name,
        description: updated.description,
        imageUrl: updated.imageUrl,
        announcement: updated.announcement,
        disappearingSeconds: updated.disappearingSeconds,
        isPublic: updated.isPublic,
      };
    }),

  listRequests: protectedProcedure.query(async ({ ctx }) => {
    const mine = await ctx.db.conversationParticipant.findMany({
      where: { userId: me(ctx), status: "request", conversation: { type: "dm" } },
      include: { conversation: true },
    });
    const items = await summariesFor(
      ctx,
      mine.map((row: any) => ({ conversation: row.conversation, myParticipant: row })),
    );
    return { items };
  }),

  respondRequest: protectedProcedure
    .input(z.object({ conversationId: z.string().min(1), accept: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const participant = await getParticipant(ctx, input.conversationId, me(ctx));
      if (!participant || participant.status !== "request") throw notFound("message request");
      if ((await getConversation(ctx, input.conversationId)).type !== "dm") throw notFound("message request");
      if (input.accept) {
        if (await nativeExistingPhase(ctx.db, input.conversationId) === "migrating") throw new TRPCError({ code: "PRECONDITION_FAILED" });
        await requireDmWriteAccess(ctx, input.conversationId, "interact");
      }
      await ctx.db.conversationParticipant.update({
        where: { conversationId_userId: { conversationId: input.conversationId, userId: me(ctx) }, status: "request" },
        data: input.accept
          ? { status: "active", joinedAt: new Date() }
          : { status: "left", leftAt: new Date() },
      });
      await publishToConversation(ctx, input.conversationId, {
        type: "conversation",
        payload: { requestAccepted: input.accept },
      });
      return { accepted: input.accept };
    }),

  channelCatalog: protectedProcedure
    .input(z.object({ query: z.string().trim().max(100).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const channels = await ctx.db.conversation.findMany({
        where: {
          type: "channel",
          isPublic: true,
          ...(input?.query ? { name: { contains: input.query, mode: "insensitive" } } : {}),
        },
        orderBy: { lastMessageAt: "desc" },
        take: 100,
      });
      const channelIds = channels.map((channel: any) => channel.id);
      const [subscriberRows, myRows] = await Promise.all([
        typeof ctx.db.conversationParticipant.groupBy === "function" && channelIds.length
          ? ctx.db.conversationParticipant.groupBy({
              by: ["conversationId"],
              where: { conversationId: { in: channelIds }, status: "active" },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        channelIds.length
          ? ctx.db.conversationParticipant.findMany({
              where: { conversationId: { in: channelIds }, userId: me(ctx) },
              select: { conversationId: true, status: true, role: true },
            })
          : Promise.resolve([]),
      ]);
      const subscribersByChannel = new Map<string, number>(
        subscriberRows.map((row: any) => [row.conversationId, row._count._all]),
      );
      const myStatusByChannel = new Map<string, string>(
        myRows.map((row: any) => [row.conversationId, row.status]),
      );
      const myRoleByChannel = new Map<string, string>(
        myRows.map((row: any) => [row.conversationId, row.role]),
      );
      const items = channels.map((channel: any) => ({
        id: channel.id,
        name: channel.name,
        description: channel.description,
        imageUrl: channel.imageUrl,
        subscribers: subscribersByChannel.get(channel.id) ?? 0,
        subscribed: myStatusByChannel.get(channel.id) === "active",
        myRole: myRoleByChannel.get(channel.id) ?? null,
        lastMessageAt: channel.lastMessageAt?.toISOString() ?? null,
      }));
      return { items };
    }),

  subscribe: protectedProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    await ctx.db.$transaction(async tx => {
      const current = { ...ctx, db: tx };
      // Voluntary membership changes take the same exclusive parent lock in
      // the database trigger. Do not deadlock concurrent subscribers by
      // starting with a shared lock that must subsequently be upgraded.
      const [conversation] = await tx.$queryRaw<{ type: string; isPublic: boolean }[]>`
        SELECT type, "isPublic" FROM "conversation" WHERE id = ${input.conversationId} FOR UPDATE
      `;
      if (!conversation || conversation.type !== "channel" || !conversation.isPublic) {
        throw forbidden("Only public channels can be subscribed to");
      }
      await joinVoluntarily(current, input.conversationId, "subscriber");
    }, { isolationLevel: "ReadCommitted" });
    return { subscribed: true };
  }),

  unsubscribe: protectedProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    const participant = await requireParticipant(ctx, input.conversationId);
    if (participant.role === "owner") throw forbidden("The owner cannot unsubscribe");
    await leaveIfStillActive(ctx, input.conversationId, participant.role);
    await revokeFromCall(ctx, input.conversationId, me(ctx));
    return { subscribed: false };
  }),

  channelStats: protectedProcedure.input(idInput).query(async ({ ctx, input }) => {
    const participant = await requireParticipant(ctx, input.conversationId);
    if (!isAdminRole(participant.role)) throw forbidden("Only admins can see channel stats");
    const conversation = await getConversation(ctx, input.conversationId);
    if (conversation.type !== "channel" || conversation.plaintextWritesClosed) throw notFound("channel");
    const [subscribers, messages, views] = await Promise.all([
      ctx.db.conversationParticipant.count({
        where: { conversationId: input.conversationId, status: "active" },
      }),
      ctx.db.message.count({ where: { conversationId: input.conversationId } }),
      ctx.db.message.aggregate({
        where: { conversationId: input.conversationId },
        _sum: { viewCount: true },
      }),
    ]);
    return { subscribers, messages, views: views._sum.viewCount ?? 0 };
  }),

  favoriteMessage: protectedProcedure
    .input(z.object({ messageId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const { conversation } = await requireMessage(ctx, input.messageId);
      const where = { userId_messageId: { userId: me(ctx), messageId: input.messageId } };
      const existing = await ctx.db.favoriteMessage.findUnique({ where });
      if (existing) {
        await ctx.db.favoriteMessage.delete({ where });
        return { favorite: false };
      }
      requireLegacyWrite(conversation);
      await ctx.db.favoriteMessage.create({
        data: { userId: me(ctx), messageId: input.messageId },
      });
      return { favorite: true };
    }),

  listFavorites: protectedProcedure.query(async ({ ctx }) => {
    const nativeIds = await nativeArchiveAccess(ctx);
    const ordinaryRows = await ctx.db.favoriteMessage.findMany({
      where: { userId: me(ctx), message: { AND: [legacyHistoryWhere(me(ctx), nativeIds), { conversation: { participants: { some: { userId: me(ctx), status: "active" } } } }] } },
      include: { message: { include: messageInclude } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const policyIds = await policyArchiveMessageIds(ctx, nativeIds, Prisma.sql`TRUE`, 100, "favorites");
    const policyRows = policyIds.length ? await ctx.db.favoriteMessage.findMany({ where: { userId: me(ctx), messageId: { in: policyIds } }, include: { message: { include: messageInclude } } }) : [];
    const rows = policyRows.length ? [...ordinaryRows, ...policyRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 100) : ordinaryRows;
    return {
      items: (await revalidateNativeArchiveRows(ctx, rows.map(row => row.message)))
        .filter((row: any) => isMessageVisible(row, me(ctx)))
        .map((row: any) => serializeMessage(row, me(ctx))),
    };
  }),

  // Same ephemeral-credential path as live rooms: never hand clients
  // the static TURN password from env (lib/livekit.ts).
  iceServers: protectedProcedure.query(async ({ ctx }) => {
    const { iceServers, expiresAt } = iceServersForUser(me(ctx));
    return { iceServers, expiresAt };
  }),

  startCall: protectedProcedure
    .input(
      z.object({
        conversationId: z.string().min(1),
        kind: z.enum(["audio", "video"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const conversation = await getConversation(ctx, input.conversationId);
      await requireParticipant(ctx, input.conversationId);
      // Call signaling is separate from messaging E2EE. Keep the existing
      // physical cutover restriction; never advertise this call as encrypted.
      requireLegacyWrite({ plaintextWritesClosed: conversation.plaintextWritesClosed });
      let calleeId: string | null = null;
      if (conversation.type === "dm") {
        const other = await ctx.db.conversationParticipant.findFirst({
          where: { conversationId: input.conversationId, userId: { not: me(ctx) } },
          include: { user: { select: { id: true, chatWhoCanCall: true } } },
        });
        if (!other) throw notFound("conversation");
        calleeId = other.userId;
        if (await isBlockedEitherWay(ctx, other.userId)) throw forbidden("You cannot call this person");
        const calleeFollowsCaller = await follows(ctx, other.userId, me(ctx));
        if (!canReceiveCall({ chatWhoCanCall: other.user.chatWhoCanCall, calleeFollowsCaller })) {
          throw forbidden("This person does not accept calls from you");
        }
      }
      const call = await ctx.db.callLog.create({
        data: {
          conversationId: input.conversationId,
          callerId: me(ctx),
          calleeId,
          kind: input.kind,
          status: "ringing",
        },
      });
      await publishToConversation(ctx, input.conversationId, {
        type: "incoming-call",
        callId: call.id,
        payload: { kind: input.kind, callerId: me(ctx) },
      });
      return { callId: call.id };
    }),

  signal: protectedProcedure
    .input(
      z.object({
        callId: z.string().min(1),
        type: z.enum(["offer", "answer", "ice", "hangup", "reject", "screen"]),
        // Bounded plain object (lib/signal-payload): the payload is
        // persisted and relayed, so size and shape are capped here
        // instead of trusting z.unknown().
        payload: z.record(z.string(), z.unknown())
          .refine(isValidSignalPayload, "Signal payload too large")
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const call = await requireCallParty(ctx, input.callId);
      // A named callee marks a direct call. Allow both parties to terminate
      // after a block, but never attach user data to its cleanup signal.
      const closed = Boolean(call.conversationId && await effectivePlaintextClosed(ctx.db, call.conversationId));
      const directCleanup = (Boolean(call.calleeId) || closed) && (input.type === "hangup" || input.type === "reject");
      if (closed && !directCleanup) throw new TRPCError({ code: "PRECONDITION_FAILED" });
      if (call.calleeId && !directCleanup) {
        if (!call.conversationId) throw forbidden("You cannot call this person");
        await requireParticipant(ctx, call.conversationId);
        await requireDmWriteAccess(ctx, call.conversationId, "interact");
      }
      const payload = directCleanup ? {} : input.payload;
      const data = {
        callId: input.callId,
        fromUserId: me(ctx),
        type: input.type,
        payload: (payload ?? {}) as any,
      };
      // Persist the transition and its signal together. A delayed answer
      // must not reopen an ended call. ICE remains a single insert.
      const transition = input.type === "answer"
        ? { status: "active" }
        : input.type === "hangup" || input.type === "reject"
          ? { status: input.type === "reject" ? "rejected" : "ended", endedAt: new Date() }
          : null;
      const signal = transition
        ? await ctx.db.$transaction(async tx => {
            const changed = await tx.callLog.updateMany({
              where: { id: input.callId, status: { in: ["ringing", "active"] }, endedAt: null },
              data: transition,
            });
            if (!changed.count) throw new TRPCError({ code: "CONFLICT" });
            return tx.callSignal.create({ data });
          })
        : await ctx.db.callSignal.create({ data });
      const recipients = await callRecipients(ctx, call);
      publish(
        recipients.filter((id) => id !== me(ctx)),
        {
          type: "call-signal",
          conversationId: call.conversationId ?? undefined,
          callId: input.callId,
          userId: me(ctx),
          payload: { signalType: input.type, data: payload ?? null, signalId: signal.id },
        },
      );
      return { signalId: signal.id };
    }),

  pollSignals: protectedProcedure
    .input(z.object({ callId: z.string().min(1), sinceId: z.string().min(1).nullish() }))
    .query(async ({ ctx, input }) => {
      const call = await requireCallParty(ctx, input.callId);
      if (call.conversationId && await effectivePlaintextClosed(ctx.db, call.conversationId)) return { items: [] };
      const rows = await ctx.db.callSignal.findMany({
        where: { callId: input.callId },
        // Apply the cursor before the page limit, including millisecond ties.
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        ...(input.sinceId ? { cursor: { id: input.sinceId, callId: input.callId }, skip: 1 } : {}),
        take: 500,
      });
      if (call.conversationId && await effectivePlaintextClosed(ctx.db, call.conversationId)) return { items: [] };
      return {
        items: rows.map(row => ({
          id: row.id,
          callId: row.callId,
          fromUserId: row.fromUserId,
          type: row.type,
          payload: row.payload,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    }),

  callHistory: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.callLog.findMany({
      where: { OR: [{ callerId: me(ctx) }, { calleeId: me(ctx) }] },
      include: {
        caller: { select: userSelect },
        callee: { select: userSelect },
        conversation: { select: { id: true, type: true, name: true } },
      },
      orderBy: { startedAt: "desc" },
      take: 100,
    });
    return {
      items: rows.map((row: any) => {
        const incoming = row.calleeId === me(ctx);
        const peer = incoming ? row.caller : row.callee;
        return {
          id: row.id,
          conversationId: row.conversationId,
          conversationName: row.conversation?.name ?? null,
          kind: row.kind,
          status: row.status,
          incoming,
          missed: incoming && (row.status === "missed" || row.status === "ringing"),
          peer: peer ?? null,
          startedAt: row.startedAt.toISOString(),
          endedAt: row.endedAt?.toISOString() ?? null,
        };
      }),
    };
  }),

  listLiveRooms: protectedProcedure.query(async ({ ctx }) => {
    const rooms = await ctx.db.liveRoom.findMany({
      where: { isPublic: true, endedAt: null },
      include: { host: { select: userSelect } },
      orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }],
      take: 100,
    });
    const roomIds = rooms.map((room: any) => room.id);
    const [listenerRows, myRows] = await Promise.all([
      typeof ctx.db.liveRoomParticipant.groupBy === "function" && roomIds.length
        ? ctx.db.liveRoomParticipant.groupBy({
            by: ["roomId"],
            where: { roomId: { in: roomIds }, leftAt: null },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      roomIds.length
        ? ctx.db.liveRoomParticipant.findMany({
            where: { roomId: { in: roomIds }, userId: me(ctx) },
            select: { roomId: true, role: true, leftAt: true },
          })
        : Promise.resolve([]),
    ]);
    const listenersByRoom = new Map<string, number>(
      listenerRows.map((row: any) => [row.roomId, row._count._all]),
    );
    const mineByRoom = new Map<string, any>(myRows.map((row: any) => [row.roomId, row]));
    const items = rooms.map((room: any) => {
      const mine = mineByRoom.get(room.id);
      return serializeLiveRoom(
        room,
        listenersByRoom.get(room.id) ?? 0,
        mine && !mine.leftAt ? mine.role : null,
      );
    });
    return { items };
  }),

  createLiveRoom: protectedProcedure
    .input(
      z.object({
        title: z.string().trim().min(1).max(120),
        isPublic: z.boolean().default(true),
        scheduledAt: z.coerce.date().nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const room = await ctx.db.liveRoom.create({
        data: {
          title: input.title,
          hostId: me(ctx),
          isPublic: input.isPublic,
          scheduledAt: input.scheduledAt ?? null,
          startedAt: input.scheduledAt ? null : new Date(),
          participants: { create: [{ userId: me(ctx), role: "host" }] },
        },
      });
      return { roomId: room.id };
    }),

  joinLiveRoom: protectedProcedure
    .input(z.object({ roomId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const room = await getLiveRoom(ctx, input.roomId);
      if (room.endedAt) throw forbidden("That live room has ended");
      const role = room.hostId === me(ctx) ? "host" : "listener";
      const existing = await ctx.db.liveRoomParticipant.findUnique({
        where: { roomId_userId: { roomId: input.roomId, userId: me(ctx) } },
      });
      await ctx.db.liveRoomParticipant.upsert({
        where: { roomId_userId: { roomId: input.roomId, userId: me(ctx) } },
        create: { roomId: input.roomId, userId: me(ctx), role },
        // Rejoining keeps a granted speaker role; a fresh join is listener.
        update: { leftAt: null, ...(existing ? {} : { role }) },
      });
      if (!room.startedAt && room.hostId === me(ctx)) {
        await ctx.db.liveRoom.update({
          where: { id: input.roomId },
          data: { startedAt: new Date() },
        });
      }
      await publishToLiveRoom(ctx, input.roomId, { type: "live", payload: { joined: true } });
      return { roomId: input.roomId, role: existing?.role ?? role };
    }),

  leaveLiveRoom: protectedProcedure
    .input(z.object({ roomId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.liveRoomParticipant.updateMany({
        where: { roomId: input.roomId, userId: me(ctx) },
        data: { leftAt: new Date(), handRaised: false },
      });
      await removeLiveKitParticipant(liveKitRoomName("live", input.roomId), me(ctx));
      await syncLiveSessionParticipant(ctx, { liveRoomId: input.roomId }, me(ctx), {
        status: "left",
        leftAt: new Date(),
      });
      await publishToLiveRoom(ctx, input.roomId, { type: "live", payload: { left: true } });
      return { left: true };
    }),

  setHand: protectedProcedure
    .input(z.object({ roomId: z.string().min(1), raised: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const participant = await requireLiveParticipant(ctx, input.roomId);
      await ctx.db.liveRoomParticipant.update({
        where: { roomId_userId: { roomId: input.roomId, userId: me(ctx) } },
        data: { handRaised: input.raised },
      });
      await publishToLiveRoom(ctx, input.roomId, {
        type: "live",
        payload: { handRaised: input.raised, role: participant.role },
      });
      return { handRaised: input.raised };
    }),

  setSpeaker: protectedProcedure
    .input(
      z.object({
        roomId: z.string().min(1),
        userId: z.string().min(1),
        role: z.enum(["speaker", "listener"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const room = await getLiveRoom(ctx, input.roomId);
      if (room.hostId !== me(ctx)) throw forbidden("Only the host can change speakers");
      const target = await ctx.db.liveRoomParticipant.findUnique({
        where: { roomId_userId: { roomId: input.roomId, userId: input.userId } },
      });
      if (!target || target.leftAt) throw notFound("participant");
      await ctx.db.liveRoomParticipant.update({
        where: { roomId_userId: { roomId: input.roomId, userId: input.userId } },
        data: { role: input.role, handRaised: false },
      });
      // Speaker <-> listener must apply to the connected participant
      // immediately; the old token's grants would otherwise hold
      // until they happened to re-join.
      await updateLiveKitParticipantRole(
        liveKitRoomName("live", input.roomId),
        input.userId,
        input.role,
      );
      await syncLiveSessionParticipant(ctx, { liveRoomId: input.roomId }, input.userId, {
        role: input.role,
      });
      await publishToLiveRoom(ctx, input.roomId, {
        type: "live",
        payload: { speakerUserId: input.userId, role: input.role },
      });
      return { role: input.role };
    }),

  liveReact: protectedProcedure
    .input(z.object({ roomId: z.string().min(1), emoji: z.string().trim().min(1).max(16) }))
    .mutation(async ({ ctx, input }) => {
      await requireLiveParticipant(ctx, input.roomId);
      const row = await ctx.db.liveRoomMessage.create({
        data: { roomId: input.roomId, userId: me(ctx), content: input.emoji, reaction: input.emoji },
      });
      await publishToLiveRoom(ctx, input.roomId, {
        type: "live",
        payload: { reaction: input.emoji, messageId: row.id },
      });
      return { id: row.id };
    }),

  sendLiveChat: protectedProcedure
    .input(z.object({ roomId: z.string().min(1), content: z.string().trim().min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      await requireLiveParticipant(ctx, input.roomId);
      const row = await ctx.db.liveRoomMessage.create({
        data: { roomId: input.roomId, userId: me(ctx), content: input.content },
        include: { user: { select: userSelect } },
      });
      const dto = serializeLiveMessage(row);
      await publishToLiveRoom(ctx, input.roomId, { type: "live", payload: { message: dto } });
      return dto;
    }),

  liveChat: protectedProcedure
    .input(z.object({ roomId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const room = await getLiveRoom(ctx, input.roomId);
      if (!room.isPublic) await requireLiveParticipant(ctx, input.roomId);
      const rows = await ctx.db.liveRoomMessage.findMany({
        where: { roomId: input.roomId },
        include: { user: { select: userSelect } },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      const participants = await ctx.db.liveRoomParticipant.findMany({
        where: { roomId: input.roomId, leftAt: null },
        include: { user: { select: userSelect } },
        orderBy: { joinedAt: "asc" },
      });
      return {
        room: serializeLiveRoom(room, participants.length, null),
        participants: participants.map((row: any) => ({
          ...row.user,
          role: row.role,
          handRaised: row.handRaised,
        })),
        items: rows.reverse().map(serializeLiveMessage),
      };
    }),

  endLiveRoom: protectedProcedure
    .input(z.object({ roomId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const room = await getLiveRoom(ctx, input.roomId);
      if (room.hostId !== me(ctx)) throw forbidden("Only the host can end the live room");
      await ctx.db.liveRoom.update({
        where: { id: input.roomId },
        data: { endedAt: new Date() },
      });
      // End the media session and drop everyone from the SFU room;
      // otherwise participants keep publishing/listening until their
      // tokens expire even though the room has ended.
      try {
        if (typeof ctx.db.liveSession?.updateMany === "function") {
          await ctx.db.liveSession.updateMany({
            where: { kind: "live", liveRoomId: input.roomId, status: { not: "ended" } },
            data: { status: "ended", endedAt: new Date() },
          });
        }
      } catch (error) {
        console.error("[livekit] session end sync failed:", safeErrorSummary(error));
      }
      await deleteLiveKitRoom(liveKitRoomName("live", input.roomId));
      await publishToLiveRoom(ctx, input.roomId, { type: "live", payload: { ended: true } });
      return { ended: true };
    }),

  getChatPrivacy: protectedProcedure.query(async ({ ctx }) => {
    const user = await ctx.db.user.findUnique({
      where: { id: me(ctx) },
      select: {
        chatWhoCanMessage: true,
        chatWhoCanCall: true,
        chatReadReceipts: true,
        chatShowActivity: true,
      },
    });
    return {
      chatWhoCanMessage: user?.chatWhoCanMessage ?? "everyone",
      chatWhoCanCall: user?.chatWhoCanCall ?? "everyone",
      chatReadReceipts: user?.chatReadReceipts ?? true,
      chatShowActivity: user?.chatShowActivity ?? true,
    };
  }),

  updateChatPrivacy: protectedProcedure
    .input(
      z.object({
        chatWhoCanMessage: z.enum(["everyone", "following", "nobody"]).optional(),
        chatWhoCanCall: z.enum(["everyone", "following", "nobody"]).optional(),
        chatReadReceipts: z.boolean().optional(),
        chatShowActivity: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const user = await ctx.db.user.update({
        where: { id: me(ctx) },
        data: input,
        select: {
          chatWhoCanMessage: true,
          chatWhoCanCall: true,
          chatReadReceipts: true,
          chatShowActivity: true,
        },
      });
      return user;
    }),
});

/** When the owner leaves, the longest-serving admin/member inherits. */
async function promoteSuccessor(ctx: Ctx, conversationId: string, leavingRole: string) {
  if (leavingRole !== "owner" || await nativeExistingPhase(ctx.db, conversationId) === "migrating") return;
  const candidates = await ctx.db.conversationParticipant.findMany({
    where: { conversationId, status: "active" },
    orderBy: { joinedAt: "asc" },
  });
  const successor =
    candidates.find((row: any) => row.role === "admin") ??
    candidates.find((row: any) => row.role === "moderator") ??
    candidates[0];
  if (successor) {
    await ctx.db.conversationParticipant.update({
      where: { conversationId_userId: { conversationId, userId: successor.userId } },
      data: { role: "owner" },
    });
  }
}

async function requireCallParty(ctx: Ctx, callId: string) {
  const call = await ctx.db.callLog.findUnique({ where: { id: callId } });
  if (!call) throw notFound("call");
  if (call.callerId === me(ctx) || call.calleeId === me(ctx)) return call;
  if (call.conversationId) {
    const participant = await getParticipant(ctx, call.conversationId, me(ctx));
    if (participant?.status === "active") return call;
  }
  throw forbidden("You are not part of this call");
}

async function callRecipients(ctx: Ctx, call: any): Promise<string[]> {
  if (call.conversationId) return activeParticipantIds(ctx, call.conversationId);
  return [call.callerId, call.calleeId].filter(Boolean);
}

async function getLiveRoom(ctx: Ctx, roomId: string) {
  const room = await ctx.db.liveRoom.findUnique({
    where: { id: roomId },
    include: { host: { select: userSelect } },
  });
  if (!room) throw notFound("live room");
  return room;
}

async function requireLiveParticipant(ctx: Ctx, roomId: string) {
  const participant = await ctx.db.liveRoomParticipant.findUnique({
    where: { roomId_userId: { roomId, userId: me(ctx) } },
  });
  if (!participant || participant.leftAt) throw forbidden("Join the live room first");
  return participant;
}

async function publishToLiveRoom(ctx: Ctx, roomId: string, event: RealtimeEvent) {
  const rows = await ctx.db.liveRoomParticipant.findMany({
    where: { roomId, leftAt: null, userId: { not: me(ctx) } },
    select: { userId: true },
  });
  publish(
    rows.map((row: any) => row.userId),
    { roomId, userId: me(ctx), ...event },
  );
}

function serializeLiveRoom(room: any, listeners: number, myRole: string | null) {
  return {
    id: room.id,
    title: room.title,
    host: room.host,
    isPublic: room.isPublic,
    scheduledAt: room.scheduledAt?.toISOString() ?? null,
    startedAt: room.startedAt?.toISOString() ?? null,
    endedAt: room.endedAt?.toISOString() ?? null,
    listeners,
    myRole,
    createdAt: room.createdAt.toISOString(),
  };
}

function serializeLiveMessage(row: any) {
  return {
    id: row.id,
    roomId: row.roomId,
    user: row.user,
    content: row.content,
    reaction: row.reaction,
    createdAt: row.createdAt.toISOString(),
  };
}
