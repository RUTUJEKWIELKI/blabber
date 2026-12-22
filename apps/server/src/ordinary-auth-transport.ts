import { resolveClientIp, type ProxyTrust } from "@blabber/api/lib/client-ip";
import { createSharedCounter, type SharedCounter } from "@blabber/api/lib/rate-limit";
import rateLimit, { type FastifyRateLimitStore } from "@fastify/rate-limit";
import type { FastifyInstance, RouteHandlerMethod } from "fastify";
import { ordinaryAuthRoute } from "./identity-transport";

// A ceiling across ordinary auth endpoints, intentionally looser than Better
// Auth's own per-path/IP limits. Sign-in backoff and mail quotas stay separate.
const defaultMax = 1200;
const windowMs = 60_000;

export function registerOrdinaryAuthTransport(
  app: FastifyInstance,
  options: { trust: ProxyTrust; counter?: Pick<SharedCounter, "increment">; max?: number },
  handler: RouteHandlerMethod,
) {
  const max = options.max ?? defaultMax;
  const counter = options.counter ?? createSharedCounter({ name: "ordinary-auth-ingress" });
  // One atomic increment returns count and remaining TTL. Both HTTP methods
  // and all ordinary routes share the bucket, including across replicas.
  class AuthIngressStore implements FastifyRateLimitStore {
    incr(key: string, callback: Parameters<FastifyRateLimitStore["incr"]>[1]) {
      void counter.increment(key, windowMs).then(
        state => callback(null, { current: state.count, ttl: state.ttlMs }),
        () => callback(new Error("AUTH_INGRESS_LIMIT_UNAVAILABLE")),
      );
    }
    child() { return this; }
  }
  app.register(async scope => {
    scope.addHook("onRequest", async (req, reply) => {
      reply.header("Cache-Control", "private, no-store").header("Referrer-Policy", "no-referrer");
      if (!ordinaryAuthRoute(req.raw.url ?? req.url)) return reply.code(404).send({ error: "not_found" });
    });
    await scope.register(rateLimit, {
      global: false, hook: "onRequest", max, timeWindow: windowMs, store: AuthIngressStore,
      keyGenerator: req => resolveClientIp({
        remoteAddress: req.raw.socket.remoteAddress, forwardedFor: req.headers["x-forwarded-for"], trust: options.trust,
      }),
      addHeadersOnExceeding: { "x-ratelimit-limit": false, "x-ratelimit-remaining": false, "x-ratelimit-reset": false },
      addHeaders: { "x-ratelimit-limit": false, "x-ratelimit-remaining": false, "x-ratelimit-reset": false, "retry-after": true },
      errorResponseBuilder: () => Object.assign(new Error("AUTH_INGRESS_LIMIT"), {
        statusCode: 429, code: "AUTH_INGRESS_LIMIT",
      }),
    });
    scope.setErrorHandler((error, _req, reply) => {
      if ((error as { code?: string }).code === "AUTH_INGRESS_LIMIT") {
        return reply.code(429).send({ code: "RATE_LIMITED" });
      }
      throw error; // Preserve the parent auth error sanitizer for other errors.
    });
    // Runs before parsing the body, reserving a beta invite, account checks
    // or auth.handler. Sibling identity and bot routes have their own budgets.
    scope.route({ method: ["GET", "POST"], url: "/api/auth/*",
      config: { rateLimit: { max, timeWindow: windowMs } }, handler });
  });
}
