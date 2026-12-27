import { subscribe, type RealtimeEvent } from "@blabber/api/lib/realtime";
import { withTimeout } from "@blabber/api/lib/resilience";
import { createRealtime, rawSql } from "@neon/realtime/server";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

// Server-sent events for chat: messages, typing, read receipts, reactions,
// call signaling and live-room events, published by the chat router through
// the in-memory bus in @blabber/api. Auth is the same session cookie the
// tRPC context uses; EventSource sends it because the web origin is
// credentialed in CORS. A 25s heartbeat keeps proxies from idling the
// stream out. A configured Redis bridge also delivers cross-instance events.
export type RealtimeHandle = { closeAll: () => void; connectionCount: () => number };

// A tab owns one subscription, heartbeat and (when enabled) upstream watch.
// These budgets are per API process; all route aliases share the same pool.
const DEFAULT_STREAM_LIMITS = { perUser: 8, total: 1024 } as const;
const MAX_STREAM_LIFETIME_MS = 5 * 60_000;
// The production function has a 300s hard request limit. A lease at the
// exact limit races the platform's termination, leaks timeout errors and
// drops the connection before our cleanup runs. Measure from handler entry
// (including authentication) and leave at least a minute of platform margin.
const HOSTED_STREAM_LIFETIME_MS = 4 * 60_000;
const AUTH_TIMEOUT_MS = 10_000;
const MAX_PENDING_AUTH = 128;
export function realtimeLeaseMs(hosted: boolean, requested?: number, elapsed = 0): number {
  const ceiling = hosted ? HOSTED_STREAM_LIFETIME_MS : MAX_STREAM_LIFETIME_MS;
  const limit = requested !== undefined && Number.isFinite(requested) && requested > 0
    ? Math.min(ceiling, requested) : ceiling;
  return Math.max(0, Math.floor(limit - Math.max(0, elapsed)));
}
const MAX_QUEUED_BYTES = 256 * 1024;
const DRAIN_TIMEOUT_MS = 15_000;

export function unreadNotificationsQuery(userId: string) {
  return rawSql<{ count: number }>(
    'SELECT count(*)::int AS count FROM public.notification WHERE "recipientId" = $1 AND "readAt" IS NULL',
    [userId],
  );
}

export function registerRealtimeRoutes(
  fastify: FastifyInstance,
  sessionUserId: (request: FastifyRequest) => Promise<string | null>,
  limits: { perUser: number; total: number; maxLifetimeMs?: number; authTimeoutMs?: number; pendingAuthLimit?: number } = DEFAULT_STREAM_LIMITS,
): RealtimeHandle {
  const openStreams = new Set<() => void>();
  const perUser = new Map<string, number>();
  const { DATABASE_URL, NEON_REALTIME_SECRET, NEON_REALTIME_URL } = process.env;
  const neon = DATABASE_URL && NEON_REALTIME_SECRET && NEON_REALTIME_URL
    ? createRealtime({
        db: decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1)),
        secret: NEON_REALTIME_SECRET,
        url: NEON_REALTIME_URL,
      })
    : null;
  const hosted = process.env.VERCEL === "1";
  let pendingAuth = 0;
  const pendingAuthLimit = Math.min(MAX_PENDING_AUTH, Math.max(1, limits.pendingAuthLimit ?? MAX_PENDING_AUTH));
  const streamHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    const started = performance.now();
    // This also applies to the unauthorized and capacity responses.
    reply.header("Cache-Control", "private, no-store, no-transform");
    if (pendingAuth >= pendingAuthLimit) {
      return reply.header("Retry-After", "15").status(503).send({ error: "stream_session_unavailable" });
    }
    pendingAuth += 1;
    const authRead = Promise.resolve().then(() => sessionUserId(request));
    // The underlying lookup can outlast the HTTP deadline; release this slot
    // only when the actual read settles so retries cannot grow unbounded.
    const releaseAuth = () => { pendingAuth -= 1; };
    void authRead.then(releaseAuth, releaseAuth);
    let userId: string | null;
    try {
      userId = await withTimeout(authRead,
        Math.min(AUTH_TIMEOUT_MS, Math.max(1, limits.authTimeoutMs ?? AUTH_TIMEOUT_MS)), "realtime_session_lookup");
    } catch {
      // A late session result never reserves a stream. No cached identity,
      // unauthenticated admission or automatic auth mutation on failure.
      if (request.raw.destroyed || reply.raw.destroyed) return;
      return reply.header("Retry-After", "15").status(503).send({ error: "stream_session_unavailable" });
    }
    if (!userId) {
      reply.status(401).send({ error: "unauthorized" });
      return;
    }

    if (request.raw.destroyed || reply.raw.destroyed) return;
    const remaining = realtimeLeaseMs(hosted, limits.maxLifetimeMs, performance.now() - started);
    if (remaining <= 0) return reply.header("Retry-After", "15").status(503).send({ error: "stream_session_unavailable" });
    const count = perUser.get(userId) ?? 0;
    if (count >= limits.perUser) {
      return reply.header("Retry-After", "15").status(429).send({ error: "too_many_streams" });
    }
    if (openStreams.size >= limits.total) {
      return reply.header("Retry-After", "15").status(503).send({ error: "stream_capacity" });
    }

    reply.hijack();
    const raw = reply.raw;
    let cleaned = false;
    let heartbeat: NodeJS.Timeout | undefined;
    let lease: NodeJS.Timeout | undefined;
    let drainTimer: NodeJS.Timeout | undefined;
    let unsubscribe: (() => void) | undefined;
    let unsubscribeNotifications: (() => void) | undefined;
    const drained = () => {
      clearTimeout(drainTimer);
      drainTimer = undefined;
    };
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      clearTimeout(lease);
      drained();
      raw.off("drain", drained);
      request.raw.off("close", cleanup);
      raw.off("close", cleanup);
      openStreams.delete(closeStream);
      const remaining = (perUser.get(userId) ?? 1) - 1;
      if (remaining > 0) perUser.set(userId, remaining);
      else perUser.delete(userId);
      unsubscribe?.();
      unsubscribeNotifications?.();
    };
    const closeStream = () => {
      cleanup();
      raw.end();
    };
    const stopSlowStream = () => {
      cleanup();
      // Do not wait for a stalled socket to flush its buffered bytes.
      raw.destroy();
    };
    const write = (chunk: string) => {
      if (cleaned) return;
      // Preserve a single legitimate large frame on a healthy transport. Only
      // bound additional queued frames when the transport is already backed up.
      if (raw.writableNeedDrain && raw.writableLength + Buffer.byteLength(chunk) > MAX_QUEUED_BYTES) {
        return stopSlowStream();
      }
      if (!raw.write(chunk) && !drainTimer) {
        drainTimer = setTimeout(stopSlowStream, DRAIN_TIMEOUT_MS);
        drainTimer.unref();
        raw.once("drain", drained);
      }
    };
    const send = (event: RealtimeEvent) => {
      write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };

    // Reserve synchronously after auth and before any listeners/subscriptions.
    perUser.set(userId, count + 1);
    openStreams.add(closeStream);
    request.raw.once("close", cleanup);
    raw.once("close", cleanup);
    try {
      // Hijacking bypasses Fastify serialization; keep CORS and private cache policy.
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) raw.setHeader(name, value);
      }
      raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      write(":ok\n\n");
      if (cleaned) return;
      unsubscribe = subscribe(userId, send);
      // A revoked session must not watch an existing stream indefinitely.
      // EventSource reconnects with cookies and performs a fresh server lookup.
      lease = setTimeout(closeStream, Math.max(0, realtimeLeaseMs(hosted, limits.maxLifetimeMs, performance.now() - started)));
      lease.unref();
      heartbeat = setInterval(() => write(":ping\n\n"), 25_000);
    } catch {
      stopSlowStream();
      return;
    }
    if (neon) {
      void neon.subscribe(unreadNotificationsQuery(userId)).then((subscription) => {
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
  // A HEAD request has no event body and must never reserve a stream.
  fastify.get("/events", { exposeHeadRoute: false }, streamHandler);
  fastify.get("/api/events", { exposeHeadRoute: false }, streamHandler);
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
