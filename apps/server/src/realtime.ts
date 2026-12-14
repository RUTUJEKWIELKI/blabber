import { subscribe, type RealtimeEvent } from "@blabber/api/lib/realtime";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";

import { auth } from "./services";

// Server-sent events for chat: messages, typing, read receipts, reactions,
// call signaling and live-room events, published by the chat router through
// the in-memory bus in @blabber/api. Auth is the same session cookie the
// tRPC context uses; EventSource sends it because the web origin is
// credentialed in CORS. A 25s heartbeat keeps proxies from idling the
// stream out. Single-instance only (see the bus module for the caveat).
export function registerRealtimeRoutes(fastify: FastifyInstance) {
  fastify.get("/events", async (request, reply) => {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
    });
    if (!session) {
      reply.status(401).send({ error: "unauthorized" });
      return;
    }

    reply.hijack();
    const raw = reply.raw;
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

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    request.raw.on("close", cleanup);
    raw.on("close", cleanup);
  });
}
