import { authenticateBotDM } from "@blabber/api/lib/bot-account";
import {
  botMessageText, listBotThreads, readBotThread, sendBotMessage, threadId,
} from "@blabber/api/lib/bot-chat";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { violatesContentPolicy } from "@blabber/auth/content-policy";
import rateLimit, { type FastifyRateLimitStore } from "@fastify/rate-limit";
import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

const params = z.strictObject({ threadId });
const paging = z.strictObject({ before: threadId.optional() });
const message = z.strictObject({ content: botMessageText });
const inboxLimit = 300;
const inboxWindowMs = 60_000;
const inboxRateConfig = {
  rateLimit: { max: inboxLimit, timeWindow: inboxWindowMs },
};


export function registerBotInbox(app: FastifyInstance, db: Database) {
  const traffic = createSharedRateLimiter({
    name: "bot-inbox-traffic", limit: inboxLimit, windowMs: inboxWindowMs,
  });
  // Fastify runs the guard on every configured route before authentication.
  // All three routes share the same Redis-backed (or per-instance) IP quota,
  // rather than obtaining an independent quota with each route.
  class SharedInboxStore implements FastifyRateLimitStore {
    incr(key: string, callback: Parameters<FastifyRateLimitStore["incr"]>[1]) {
      void traffic.allow(key).then(
        allowed => callback(null, { current: allowed ? 1 : inboxLimit + 1, ttl: inboxWindowMs }),
        () => callback(new Error("BOT_INBOX_RATE_LIMIT_UNAVAILABLE")),
      );
    }
    child() { return this; }
  }
  app.register(async (api) => {
    api.addHook("onRequest", async (_req, reply) => {
      reply.header("Cache-Control", "private, no-store");
    });
    await api.register(rateLimit, {
      global: false,
      hook: "onRequest",
      max: inboxLimit,
      timeWindow: inboxWindowMs,
      store: SharedInboxStore,
      keyGenerator: req => req.ip,
      // The shared store answers allow/deny and doesn't return a remaining
      // count, so expose Retry-After only and keep the existing response.
      addHeadersOnExceeding: { "x-ratelimit-limit": false, "x-ratelimit-remaining": false, "x-ratelimit-reset": false },
      addHeaders: { "x-ratelimit-limit": false, "x-ratelimit-remaining": false, "x-ratelimit-reset": false, "retry-after": true },
    });
    api.setErrorHandler((error, _req, reply) => {
      if (error instanceof TRPCError) {
        if (error.code === "NOT_FOUND") return reply.code(404).send({ error: "thread_unavailable" });
        if (error.code === "FORBIDDEN") return reply.code(403).send({ error: "reply_not_allowed" });
        if (error.code === "CONFLICT") return reply.code(409).send({ error: "refresh_required" });
        if (error.code === "TOO_MANY_REQUESTS") {
          return reply.header("Retry-After", "60").code(429).send({ error: "rate_limited" });
        }
      }
      const code = error instanceof Error && "statusCode" in error ? error.statusCode : null;
      if (code === 429) return reply.code(429).send({ error: "rate_limited" });
      if (code === 400 || code === 413 || code === 415) {
        return reply.code(code).send({ error: "invalid_request" });
      }
      return reply.code(500).send({ error: "inbox_unavailable" });
    });
    async function authenticate(req: FastifyRequest, reply: FastifyReply) {
      const account = req.headers.cookie === undefined
        ? await authenticateBotDM(db, req.headers.authorization) : null;
      if (!account) {
        reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "dm_token_required" });
        return null;
      }
      return { botId: account.id, userId: account.ownerId, tokenId: account.tokenId };
    }
    api.get("/", { prefixTrailingSlash: "both", config: inboxRateConfig }, async (req, reply) => {
      const actor = await authenticate(req, reply);
      if (!actor) return reply;
      const page = paging.safeParse(req.query);
      if (!page.success) return reply.code(400).send({ error: "invalid_request" });
      return listBotThreads(db, actor, page.data.before);
    });
    api.get("/:threadId", { config: inboxRateConfig }, async (req, reply) => {
      const actor = await authenticate(req, reply);
      if (!actor) return reply;
      const page = paging.safeParse(req.query);
      const thread = params.safeParse(req.params);
      if (!thread.success || !page.success) return reply.code(400).send({ error: "invalid_request" });
      return readBotThread(db, { ...actor, ...thread.data }, page.data.before);
    });
    api.post("/:threadId", { bodyLimit: 10_000, config: inboxRateConfig }, async (req, reply) => {
      const actor = await authenticate(req, reply);
      if (!actor) return reply;
      const thread = params.safeParse(req.params);
      const input = message.safeParse(req.body);
      if (!thread.success || !input.success || Object.keys(req.query as object).length) {
        return reply.code(400).send({ error: "invalid_request" });
      }
      if (violatesContentPolicy(input.data.content)) return reply.code(400).send({ error: "content_policy" });
      const sent = await sendBotMessage(db, { ...actor, ...thread.data }, input.data.content);
      return reply.code(201).send(sent);
    });
  }, { prefix: "/api/bots/v1/inbox" });
}
