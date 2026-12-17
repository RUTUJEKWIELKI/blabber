import { subscribe, type RealtimeEvent } from "@blabber/api/lib/realtime";
import { createRealtime, rawSql } from "@neon/realtime/server";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { auth } from "./services";

// Server-sent events for chat: messages, typing, read receipts, reactions,
// call signaling and live-room events, published by the chat router through
// the in-memory bus in @blabber/api. Auth is the same session cookie the
// tRPC context uses; EventSource sends it because the web origin is
// credentialed in CORS. A 25s heartbeat keeps proxies from idling the
// stream out. Single-instance only (see the bus module for the caveat).
export type RealtimeHandle = { closeAll: () => void; connectionCount: () => number };

export function unreadNotificationsQuery(userId: string) {
  return rawSql<{ count: number }>(
    'SELECT count(*)::int AS count FROM public.notification WHERE "recipientId" = $1 AND "readAt" IS NULL',
    [userId],
  );
}

export function registerRealtimeRoutes(fastify: FastifyInstance): RealtimeHandle {
  const openStreams = new Set<() => void>();
  const { DATABASE_URL, NEON_REALTIME_SECRET, NEON_REALTIME_URL } = process.env;
  const neon = DATABASE_URL && NEON_REALTIME_SECRET && NEON_REALTIME_URL
    ? createRealtime({
        db: decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1)),
        secret: NEON_REALTIME_SECRET,
        url: NEON_REALTIME_URL,
      })
    : null;
  const streamHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
    });
    if (!session) {
      reply.status(401).send({ error: "unauthorized" });
      return;
    }

    reply.hijack();
    const raw = reply.raw;
    // Hijacking bypasses Fastify's normal header serialization. Keep the
    // headers already set by hooks, including credentialed, allowlisted CORS.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) raw.setHeader(name, value);
    }
    raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    raw.write(":ok\n\n");

    const send = (event: RealtimeEvent) => {
      raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    const unsubscribe = subscribe(session.user.id, send);
    const heartbeat = setInterval(() => raw.write(":ping\n\n"), 25_000);

    let cleaned = false;
    let unsubscribeNotifications: (() => void) | undefined;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      unsubscribe();
      unsubscribeNotifications?.();
      openStreams.delete(closeStream);
    };
    const closeStream = () => {
      cleanup();
      try {
        raw.end();
      } catch {
        // Socket already gone.
      }
    };
    openStreams.add(closeStream);
    request.raw.on("close", cleanup);
    raw.on("close", cleanup);
    if (neon) {
      void neon.subscribe(unreadNotificationsQuery(session.user.id)).then((subscription) => {
        if (cleaned) {
          subscription.unsubscribe();
          return;
        }
        unsubscribeNotifications = () => subscription.unsubscribe();
        subscription.onChange(() => send({ type: "notifications-changed" }));
        subscription.onStateChange((state) => {
          if (state.status === "error") request.log.warn("Neon notification subscription stopped");
        });
      }).catch(() => request.log.warn("Neon notification subscription unavailable"));
    }
  };
  fastify.get("/events", streamHandler);
  fastify.get("/api/events", streamHandler);
  return {
    // Graceful shutdown: hijacked SSE sockets would otherwise block
    // fastify.close() forever.
    closeAll: () => {
      for (const close of [...openStreams]) close();
      neon?.close();
    },
    connectionCount: () => openStreams.size,
  };
}
