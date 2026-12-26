import { randomUUID } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { effectivePlaintextClosed } from "../lib/native-private-chat";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import {
  createLiveKitToken,
  deleteLiveKitRoom,
  iceServersForUser,
  liveKitRoomName,
  readLiveKitConfig,
  readTurnConfig,
  removeLiveKitParticipant,
  updateLiveKitParticipantRole,
  type LiveRole,
} from "../lib/livekit";
import { publish } from "../lib/realtime";

/**
 * LiveKit-backed live rooms, broadcasts and group calls (Etap 2).
 *
 * The text surfaces stay where they were (chat.listLiveRooms /
 * joinLiveRoom / liveChat for the room list and chat); this router adds
 * the media layer: join tokens with role grants, a waiting room the
 * host approves from, broadcast start/stop, ephemeral TURN credentials
 * and per-user device preferences. Session state lives in
 * LiveSession/LiveSessionParticipant (schema/live.prisma) because
 * LiveRoomParticipant has no waiting status.
 *
 * Without LIVEKIT_URL/LIVEKIT_API_KEY/LIVEKIT_API_SECRET every
 * procedure still works for bookkeeping (waiting room, lists, prefs)
 * and token responses carry `configured: false` with a null token, so
 * the UI can explain the missing SFU instead of failing. See
 * docs/production.md.
 *
 * Error messages follow the chat.ts convention (English contract
 * strings the web UI localizes); do not reword casually.
 *
 * The Prisma client is generated from packages/db/prisma/schema; until
 * `db:generate` runs after the live migration, ctx.db is used as `any`
 * here (the pattern chat.ts already uses for newer models).
 */

type Ctx = { db: any; session: { user: { id: string; name?: string } } };

const me = (ctx: Ctx) => ctx.session.user.id;
const userSelect = { id: true, name: true, username: true, image: true } as const;

const notFound = (what: string) => new TRPCError({ code: "NOT_FOUND", message: `That ${what} does not exist` });
const forbidden = (message: string) => new TRPCError({ code: "FORBIDDEN", message });

type SessionKind = "live" | "broadcast" | "group_call";
type ParticipantStatus = "waiting" | "approved" | "rejected" | "left";

async function upsertParticipant(
  ctx: Ctx,
  sessionId: string,
  userId: string,
  role: LiveRole,
  status: ParticipantStatus,
  extra: Record<string, unknown> = {},
) {
  return ctx.db.liveSessionParticipant.upsert({
    where: { sessionId_userId: { sessionId, userId } },
    create: {
      sessionId,
      userId,
      role,
      status,
      joinedAt: status === "approved" ? new Date() : null,
      ...extra,
    },
    update: {
      role,
      status,
      leftAt: status === "left" ? new Date() : null,
      ...(status === "approved" ? { joinedAt: new Date() } : {}),
      ...extra,
    },
  });
}

async function getParticipant(ctx: Ctx, sessionId: string, userId: string) {
  return ctx.db.liveSessionParticipant.findUnique({
    where: { sessionId_userId: { sessionId, userId } },
  });
}

/** Session row for a LiveRoom, created lazily on first media join. */
async function ensureLiveSession(ctx: Ctx, room: any) {
  const existing = await ctx.db.liveSession.findFirst({
    where: { kind: "live", liveRoomId: room.id },
  });
  if (existing) {
    if (existing.status === "ended" && !room.endedAt) {
      return ctx.db.liveSession.update({
        where: { id: existing.id },
        data: { status: "live", endedAt: null },
      });
    }
    return existing;
  }
  return ctx.db.liveSession.create({
    data: {
      kind: "live",
      liveRoomId: room.id,
      hostId: room.hostId,
      roomName: liveKitRoomName("live", room.id),
      isPublic: room.isPublic,
      startedAt: room.startedAt ?? null,
    },
  });
}

/** Session row for a conversation group call, created lazily. */
async function ensureCallSession(ctx: Ctx, conversation: any) {
  const existing = await ctx.db.liveSession.findFirst({
    where: { kind: "group_call", conversationId: conversation.id },
  });
  if (existing) {
    if (existing.status === "ended") {
      return ctx.db.liveSession.update({
        where: { id: existing.id },
        data: { status: "live", endedAt: null, startedAt: new Date() },
      });
    }
    return existing;
  }
  return ctx.db.liveSession.create({
    data: {
      kind: "group_call",
      conversationId: conversation.id,
      hostId: conversation.createdById,
      roomName: liveKitRoomName("group_call", conversation.id),
      isPublic: false,
      startedAt: new Date(),
    },
  });
}

async function getSession(ctx: Ctx, sessionId: string) {
  const session = await ctx.db.liveSession.findUnique({ where: { id: sessionId } });
  if (!session) throw notFound("live session");
  return session;
}

/**
 * Token response shape shared by createJoinToken/startBroadcast.
 * `configured: false` (no LiveKit env) and non-approved statuses both
 * return a null token; the UI distinguishes them via `status`.
 */
function issueToken(
  ctx: Ctx,
  session: any,
  role: LiveRole,
  status: ParticipantStatus,
) {
  const config = readLiveKitConfig();
  const ice = iceServersForUser(me(ctx));
  const base = {
    configured: config.configured,
    status,
    role,
    kind: session.kind as SessionKind,
    sessionId: session.id as string,
    roomName: session.roomName as string,
    identity: me(ctx),
    url: config.configured ? (config.url ?? null) : null,
    iceServers: ice.iceServers,
    turnConfigured: ice.turnConfigured,
    token: null as string | null,
    expiresAt: null as string | null,
  };
  if (status !== "approved" || !config.configured || !config.apiKey || !config.apiSecret) {
    return base;
  }
  const minted = createLiveKitToken({
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    identity: me(ctx),
    name: ctx.session.user.name,
    room: session.roomName,
    role,
    metadata: JSON.stringify({ kind: session.kind, sessionId: session.id, role }),
  });
  return { ...base, token: minted.token, expiresAt: minted.expiresAt };
}

async function usersById(ctx: Ctx, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<string, any>();
  const rows = await ctx.db.user.findMany({ where: { id: { in: unique } }, select: userSelect });
  return new Map(rows.map((row: any) => [row.id, row]));
}

const joinTarget = z.object({
  kind: z.enum(["live", "broadcast", "group_call"]),
  /** LiveRoom id, for kind=live. */
  roomId: z.string().min(1).optional(),
  /** LiveSession id, for kind=broadcast. */
  sessionId: z.string().min(1).optional(),
  /** Conversation id, for kind=group_call. */
  conversationId: z.string().min(1).optional(),
});

export const liveRouter = router({
  /** Whether the SFU/TURN are configured; safe to show in the UI. */
  status: protectedProcedure.query(async () => {
    const config = readLiveKitConfig();
    return {
      configured: config.configured,
      url: config.configured ? (config.url ?? null) : null,
      turnConfigured: readTurnConfig().configured,
    };
  }),

  /** Ephemeral TURN credentials for the 1:1 WebRTC fallback path. */
  turnCredentials: protectedProcedure.query(async ({ ctx }) => {
    const ice = iceServersForUser(me(ctx));
    return { configured: ice.turnConfigured, iceServers: ice.iceServers, expiresAt: ice.expiresAt };
  }),

  /**
   * Public live rooms and broadcasts for the /live list. Live rooms
   * come from LiveRoom (chat surface), broadcasts from LiveSession;
   * both are normalized to one item shape.
   */
  listRooms: protectedProcedure.query(async ({ ctx }) => {
    const [rooms, broadcasts] = await Promise.all([
      ctx.db.liveRoom.findMany({
        where: { isPublic: true, endedAt: null },
        include: { host: { select: userSelect } },
        orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }],
        take: 50,
      }),
      ctx.db.liveSession.findMany({
        where: {
          kind: "broadcast",
          status: "live",
          OR: [{ isPublic: true }, { hostId: me(ctx) }],
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    const liveSessions = rooms.length
      ? await ctx.db.liveSession.findMany({
          where: { kind: "live", liveRoomId: { in: rooms.map((room: any) => room.id) } },
        })
      : [];
    const sessionByRoom = new Map<any, any>(liveSessions.map((session: any) => [session.liveRoomId, session]));
    const sessionIds = [...liveSessions, ...broadcasts].map((session: any) => session.id);
    const myRows = sessionIds.length
      ? await ctx.db.liveSessionParticipant.findMany({
          where: { sessionId: { in: sessionIds }, userId: me(ctx) },
        })
      : [];
    const myBySession = new Map<any, any>(myRows.map((row: any) => [row.sessionId, row]));
    const hosts = await usersById(ctx, broadcasts.map((session: any) => session.hostId));

    const liveItems = await Promise.all(
      rooms.map(async (room: any) => {
        const session = sessionByRoom.get(room.id);
        const mine = session ? myBySession.get(session.id) : undefined;
        const participantCount = await ctx.db.liveRoomParticipant.count({
          where: { roomId: room.id, leftAt: null },
        });
        return {
          id: room.id,
          sessionId: session?.id ?? null,
          kind: "live" as SessionKind,
          title: room.title,
          host: room.host,
          isPublic: room.isPublic,
          waitingRoom: session?.waitingRoom ?? false,
          participantCount,
          scheduledAt: room.scheduledAt?.toISOString() ?? null,
          startedAt: room.startedAt?.toISOString() ?? null,
          myRole: mine?.role ?? (room.hostId === me(ctx) ? "host" : null),
          myStatus: mine?.status ?? null,
          mine: room.hostId === me(ctx),
        };
      }),
    );

    const broadcastItems = await Promise.all(
      broadcasts.map(async (session: any) => {
        const mine = myBySession.get(session.id);
        const participantCount = await ctx.db.liveSessionParticipant.count({
          where: { sessionId: session.id, status: "approved" },
        });
        return {
          id: session.id,
          sessionId: session.id,
          kind: "broadcast" as SessionKind,
          title: session.title ?? "",
          host: hosts.get(session.hostId) ?? null,
          isPublic: session.isPublic,
          waitingRoom: session.waitingRoom,
          participantCount,
          scheduledAt: null,
          startedAt: session.startedAt?.toISOString() ?? null,
          myRole: mine?.role ?? (session.hostId === me(ctx) ? "broadcaster" : null),
          myStatus: mine?.status ?? null,
          mine: session.hostId === me(ctx),
        };
      }),
    );

    return { configured: readLiveKitConfig().configured, items: [...broadcastItems, ...liveItems] };
  }),

  /**
   * Join a live room / broadcast / group call on the SFU.
   *
   * Role resolution: live host and granted speakers publish, listeners
   * subscribe; the broadcaster publishes, viewers subscribe; group
   * call members publish (channel subscribers only listen). When the
   * session has a waiting room, non-hosts without an approved row get
   * `status: "waiting"` and no token until the host decides.
   */
  createJoinToken: protectedProcedure.input(joinTarget).mutation(async ({ ctx, input }) => {
    if (input.kind === "live") {
      if (!input.roomId) throw new TRPCError({ code: "BAD_REQUEST", message: "roomId is required" });
      const room = await ctx.db.liveRoom.findUnique({
        where: { id: input.roomId },
        include: { host: { select: userSelect } },
      });
      if (!room) throw notFound("live room");
      if (room.endedAt) throw forbidden("That live room has ended");
      const existing = await ctx.db.liveRoomParticipant.findUnique({
        where: { roomId_userId: { roomId: room.id, userId: me(ctx) } },
      });
      const isHost = room.hostId === me(ctx);
      if (!room.isPublic && !isHost && !(existing && !existing.leftAt)) {
        throw forbidden("That live room is private");
      }
      const session = await ensureLiveSession(ctx, room);

      if (isHost) {
        await upsertParticipant(ctx, session.id, me(ctx), "host", "approved");
        await ctx.db.liveRoomParticipant.upsert({
          where: { roomId_userId: { roomId: room.id, userId: me(ctx) } },
          create: { roomId: room.id, userId: me(ctx), role: "host" },
          update: { leftAt: null, role: "host" },
        });
        if (!room.startedAt) {
          await ctx.db.liveRoom.update({ where: { id: room.id }, data: { startedAt: new Date() } });
        }
        return issueToken(ctx, session, "host", "approved");
      }

      // A granted speaker (chat.setSpeaker) bypasses the waiting room.
      if (existing && !existing.leftAt && existing.role === "speaker") {
        await upsertParticipant(ctx, session.id, me(ctx), "speaker", "approved");
        return issueToken(ctx, session, "speaker", "approved");
      }

      const mine = await getParticipant(ctx, session.id, me(ctx));
      if (mine?.status === "rejected") {
        return issueToken(ctx, session, "listener", "rejected");
      }
      if (session.waitingRoom && mine?.status !== "approved") {
        await upsertParticipant(ctx, session.id, me(ctx), "listener", "waiting", {
          requestedAt: new Date(),
          decidedAt: null,
          decidedById: null,
        });
        publish([room.hostId], {
          type: "live",
          roomId: room.id,
          userId: me(ctx),
          payload: { waiting: true, sessionId: session.id },
        });
        return issueToken(ctx, session, "listener", "waiting");
      }

      const role: LiveRole = mine?.status === "approved" && mine.role === "speaker" ? "speaker" : "listener";
      await upsertParticipant(ctx, session.id, me(ctx), role, "approved");
      await ctx.db.liveRoomParticipant.upsert({
        where: { roomId_userId: { roomId: room.id, userId: me(ctx) } },
        create: { roomId: room.id, userId: me(ctx), role },
        update: { leftAt: null, ...(existing ? {} : { role }) },
      });
      return issueToken(ctx, session, role, "approved");
    }

    if (input.kind === "broadcast") {
      if (!input.sessionId) throw new TRPCError({ code: "BAD_REQUEST", message: "sessionId is required" });
      const session = await getSession(ctx, input.sessionId);
      if (session.kind !== "broadcast") throw notFound("broadcast");
      if (session.status === "ended") throw forbidden("That broadcast has ended");

      if (session.hostId === me(ctx)) {
        await upsertParticipant(ctx, session.id, me(ctx), "broadcaster", "approved");
        return issueToken(ctx, session, "broadcaster", "approved");
      }
      const mine = await getParticipant(ctx, session.id, me(ctx));
      if (mine?.status === "rejected") return issueToken(ctx, session, "viewer", "rejected");
      if (mine?.status !== "approved" && (session.waitingRoom || !session.isPublic)) {
        if (!session.isPublic && !session.waitingRoom) throw forbidden("That broadcast is private");
        await upsertParticipant(ctx, session.id, me(ctx), "viewer", "waiting", {
          requestedAt: new Date(),
          decidedAt: null,
          decidedById: null,
        });
        publish([session.hostId], {
          type: "live",
          userId: me(ctx),
          payload: { waiting: true, sessionId: session.id },
        });
        return issueToken(ctx, session, "viewer", "waiting");
      }
      await upsertParticipant(ctx, session.id, me(ctx), "viewer", "approved");
      return issueToken(ctx, session, "viewer", "approved");
    }

    // group_call: conversation members only, no waiting room.
    if (!input.conversationId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "conversationId is required" });
    }
    const conversation = await ctx.db.conversation.findUnique({ where: { id: input.conversationId } });
    if (!conversation) throw notFound("conversation");
    if (await effectivePlaintextClosed(ctx.db, conversation.id, conversation.plaintextWritesClosed)) throw new TRPCError({ code: "PRECONDITION_FAILED" });
    const member = await ctx.db.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId: conversation.id, userId: me(ctx) } },
    });
    if (!member || member.status !== "active") throw forbidden("You are not a member of this conversation");
    const session = await ensureCallSession(ctx, conversation);
    const role: LiveRole =
      member.role === "owner" || member.role === "admin"
        ? "host"
        : conversation.type === "channel" && member.role === "subscriber"
          ? "listener"
          : "speaker";
    await upsertParticipant(ctx, session.id, me(ctx), role, "approved");
    return issueToken(ctx, session, role, "approved");
  }),

  /**
   * Participants of a session (by sessionId, or by LiveRoom id).
   * Waiting/rejected rows are visible only to the host.
   */
  listParticipants: protectedProcedure
    .input(z.object({ sessionId: z.string().min(1).optional(), roomId: z.string().min(1).optional() }))
    .query(async ({ ctx, input }) => {
      let session: any = null;
      if (input.sessionId) {
        session = await getSession(ctx, input.sessionId);
      } else if (input.roomId) {
        session = await ctx.db.liveSession.findFirst({ where: { kind: "live", liveRoomId: input.roomId } });
        if (!session) {
          // No media session yet: mirror the text-room participants.
          const room = await ctx.db.liveRoom.findUnique({ where: { id: input.roomId } });
          if (!room) throw notFound("live room");
          const rows = await ctx.db.liveRoomParticipant.findMany({
            where: { roomId: room.id, leftAt: null },
            include: { user: { select: userSelect } },
            orderBy: { joinedAt: "asc" },
          });
          return {
            sessionId: null,
            kind: "live" as SessionKind,
            waitingRoom: false,
            isHost: room.hostId === me(ctx),
            participants: rows.map((row: any) => ({
              user: row.user,
              role: row.role as LiveRole,
              status: "approved" as ParticipantStatus,
              handRaised: row.handRaised,
              requestedAt: row.joinedAt?.toISOString() ?? null,
              joinedAt: row.joinedAt?.toISOString() ?? null,
            })),
          };
        }
      } else {
        throw new TRPCError({ code: "BAD_REQUEST", message: "sessionId or roomId is required" });
      }

      const isHost = session.hostId === me(ctx);
      if (session.kind === "group_call") {
        const member = await ctx.db.conversationParticipant.findUnique({
          where: { conversationId_userId: { conversationId: session.conversationId, userId: me(ctx) } },
        });
        if (!member || member.status !== "active") throw forbidden("You are not a member of this conversation");
      }
      const rows = await ctx.db.liveSessionParticipant.findMany({
        where: {
          sessionId: session.id,
          ...(isHost ? { status: { not: "left" } } : { status: "approved" }),
        },
        orderBy: [{ status: "asc" }, { requestedAt: "asc" }],
      });
      const users = await usersById(ctx, rows.map((row: any) => row.userId));
      const handByUser = new Map<string, boolean>();
      if (session.kind === "live" && session.liveRoomId) {
        const roomRows = await ctx.db.liveRoomParticipant.findMany({
          where: { roomId: session.liveRoomId, leftAt: null },
          select: { userId: true, handRaised: true },
        });
        for (const row of roomRows) handByUser.set(row.userId, row.handRaised);
      }
      return {
        sessionId: session.id as string,
        kind: session.kind as SessionKind,
        waitingRoom: session.waitingRoom as boolean,
        isHost,
        participants: rows.map((row: any) => ({
          user: users.get(row.userId) ?? { id: row.userId, name: "", username: null, image: null },
          role: row.role as LiveRole,
          status: row.status as ParticipantStatus,
          handRaised: handByUser.get(row.userId) ?? false,
          requestedAt: row.requestedAt?.toISOString() ?? null,
          joinedAt: row.joinedAt?.toISOString() ?? null,
        })),
      };
    }),

  /** Host approves or rejects a waiting participant. */
  decideWaiting: protectedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        userId: z.string().min(1),
        approve: z.boolean(),
        /** Role granted on approval; defaults to listener/viewer. */
        role: z.enum(["speaker", "listener", "viewer"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const session = await getSession(ctx, input.sessionId);
      if (session.hostId !== me(ctx)) throw forbidden("Only the host can decide the waiting room");
      const target = await getParticipant(ctx, session.id, input.userId);
      if (!target) throw notFound("participant");
      const role: LiveRole =
        input.role ?? (session.kind === "broadcast" ? "viewer" : "listener");
      const status: ParticipantStatus = input.approve ? "approved" : "rejected";
      await upsertParticipant(ctx, session.id, input.userId, role, status, {
        decidedAt: new Date(),
        decidedById: me(ctx),
      });
      if (input.approve && session.kind === "live" && session.liveRoomId) {
        const roomRole = role === "speaker" ? "speaker" : "listener";
        await ctx.db.liveRoomParticipant.upsert({
          where: { roomId_userId: { roomId: session.liveRoomId, userId: input.userId } },
          create: { roomId: session.liveRoomId, userId: input.userId, role: roomRole },
          update: { leftAt: null, role: roomRole },
        });
      }
      // Revocation/grant on the SFU itself, best-effort: a rejected
      // participant is kicked from the room now instead of keeping a
      // live session until their token expires; an approved one's
      // permission is synced in case they were already connected
      // under an older role. Unconfigured LiveKit is a silent skip.
      if (input.approve) {
        await updateLiveKitParticipantRole(session.roomName, input.userId, role);
      } else {
        await removeLiveKitParticipant(session.roomName, input.userId);
      }
      publish([input.userId], {
        type: "live",
        roomId: session.liveRoomId ?? undefined,
        userId: me(ctx),
        payload: { decision: status, sessionId: session.id },
      });
      return { userId: input.userId, role, status };
    }),

  /** Host promotes/demotes an approved participant (speaker <-> listener). */
  setParticipantRole: protectedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        userId: z.string().min(1),
        role: z.enum(["speaker", "listener", "viewer"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const session = await getSession(ctx, input.sessionId);
      if (session.hostId !== me(ctx)) throw forbidden("Only the host can change speakers");
      const target = await getParticipant(ctx, session.id, input.userId);
      if (!target || target.status !== "approved") throw notFound("participant");
      await upsertParticipant(ctx, session.id, input.userId, input.role, "approved");
      if (session.kind === "live" && session.liveRoomId) {
        await ctx.db.liveRoomParticipant.updateMany({
          where: { roomId: session.liveRoomId, userId: input.userId },
          data: { role: input.role === "speaker" ? "speaker" : "listener", handRaised: false },
        });
      }
      // Demotion must bite on the SFU immediately, not at next join:
      // rewrite the connected participant's permission in place.
      await updateLiveKitParticipantRole(session.roomName, input.userId, input.role);
      publish([input.userId], {
        type: "live",
        roomId: session.liveRoomId ?? undefined,
        userId: me(ctx),
        payload: { role: input.role, sessionId: session.id },
      });
      return { userId: input.userId, role: input.role };
    }),

  /** Host toggles the waiting room for a live room or broadcast. */
  setWaitingRoom: protectedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1).optional(),
        roomId: z.string().min(1).optional(),
        enabled: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let session: any;
      if (input.sessionId) {
        session = await getSession(ctx, input.sessionId);
      } else if (input.roomId) {
        const room = await ctx.db.liveRoom.findUnique({ where: { id: input.roomId } });
        if (!room) throw notFound("live room");
        if (room.hostId !== me(ctx)) throw forbidden("Only the host can change the waiting room");
        session = await ensureLiveSession(ctx, room);
      } else {
        throw new TRPCError({ code: "BAD_REQUEST", message: "sessionId or roomId is required" });
      }
      if (session.hostId !== me(ctx)) throw forbidden("Only the host can change the waiting room");
      const updated = await ctx.db.liveSession.update({
        where: { id: session.id },
        data: { waitingRoom: input.enabled },
      });
      return { sessionId: updated.id, waitingRoom: updated.waitingRoom };
    }),

  /** Start a broadcast (one publisher, many viewers) and mint its token. */
  startBroadcast: protectedProcedure
    .input(
      z.object({
        title: z.string().trim().min(1).max(120),
        isPublic: z.boolean().default(true),
        waitingRoom: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const id = randomUUID();
      const session = await ctx.db.liveSession.create({
        data: {
          id,
          kind: "broadcast",
          title: input.title,
          hostId: me(ctx),
          roomName: liveKitRoomName("broadcast", id),
          isPublic: input.isPublic,
          waitingRoom: input.waitingRoom,
          startedAt: new Date(),
        },
      });
      await upsertParticipant(ctx, session.id, me(ctx), "broadcaster", "approved");
      return { ...issueToken(ctx, session, "broadcaster", "approved"), title: input.title };
    }),

  /** Stop a broadcast; waiting viewers are released as left. */
  stopBroadcast: protectedProcedure
    .input(z.object({ sessionId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const session = await getSession(ctx, input.sessionId);
      if (session.kind !== "broadcast") throw notFound("broadcast");
      if (session.hostId !== me(ctx)) throw forbidden("Only the broadcaster can stop the broadcast");
      await ctx.db.liveSession.update({
        where: { id: session.id },
        data: { status: "ended", endedAt: new Date() },
      });
      const rows = await ctx.db.liveSessionParticipant.findMany({
        where: { sessionId: session.id, status: { in: ["approved", "waiting"] } },
        select: { userId: true },
      });
      await ctx.db.liveSessionParticipant.updateMany({
        where: { sessionId: session.id, status: "waiting" },
        data: { status: "left", leftAt: new Date() },
      });
      // Drop everyone from the SFU room; otherwise viewers keep a
      // live session (and the broadcaster could keep publishing)
      // until their tokens expire.
      await deleteLiveKitRoom(session.roomName);
      publish(
        rows.map((row: any) => row.userId).filter((id: string) => id !== me(ctx)),
        { type: "live", userId: me(ctx), payload: { ended: true, sessionId: session.id } },
      );
      return { ended: true, sessionId: session.id };
    }),

  /** Mark the caller as left (best-effort bookkeeping on disconnect). */
  leaveSession: protectedProcedure
    .input(z.object({ sessionId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const session = await getSession(ctx, input.sessionId);
      const mine = await getParticipant(ctx, session.id, me(ctx));
      if (mine && mine.status !== "left") {
        await upsertParticipant(ctx, session.id, me(ctx), mine.role, "left");
        // Also drop the SFU session: leaving in the UI disconnects
        // the client, but a stale tab must not keep publishing.
        // Skipped when the session already ended (room deleted).
        if (session.status !== "ended") {
          await removeLiveKitParticipant(session.roomName, me(ctx));
        }
      }
      return { left: true };
    }),

  getDevicePrefs: protectedProcedure.query(async ({ ctx }) => {
    const row = await ctx.db.liveDevicePreference.findUnique({ where: { userId: me(ctx) } });
    return {
      microphoneId: row?.microphoneId ?? null,
      cameraId: row?.cameraId ?? null,
      speakerId: row?.speakerId ?? null,
      noiseSuppression: row?.noiseSuppression ?? true,
      echoCancellation: row?.echoCancellation ?? true,
      autoGainControl: row?.autoGainControl ?? true,
    };
  }),

  saveDevicePrefs: protectedProcedure
    .input(
      z.object({
        microphoneId: z.string().max(256).nullish(),
        cameraId: z.string().max(256).nullish(),
        speakerId: z.string().max(256).nullish(),
        noiseSuppression: z.boolean().optional(),
        echoCancellation: z.boolean().optional(),
        autoGainControl: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const data = {
        microphoneId: input.microphoneId ?? null,
        cameraId: input.cameraId ?? null,
        speakerId: input.speakerId ?? null,
        noiseSuppression: input.noiseSuppression ?? true,
        echoCancellation: input.echoCancellation ?? true,
        autoGainControl: input.autoGainControl ?? true,
      };
      const row = await ctx.db.liveDevicePreference.upsert({
        where: { userId: me(ctx) },
        create: { userId: me(ctx), ...data },
        update: data,
      });
      return {
        microphoneId: row.microphoneId,
        cameraId: row.cameraId,
        speakerId: row.speakerId,
        noiseSuppression: row.noiseSuppression,
        echoCancellation: row.echoCancellation,
        autoGainControl: row.autoGainControl,
      };
    }),
});
