import { TRPCError } from "@trpc/server";

import type { Context } from "../context";
import { rateLimitIpKey } from "./client-ip";
import { createSharedRateLimiter, type SharedRateLimiter } from "./rate-limit";

/**
 * Global tRPC rate limits (security audit 2026-12-22, item 3).
 *
 * Every procedure runs through this middleware (packages/api/src/
 * index.ts). Listed procedures get category rules sized for their
 * abuse cost; everything else gets a generous default. Rules count
 * in Redis when REDIS_URL is set (one budget across instances) and
 * degrade to per-instance memory while Redis is down, like the
 * existing limiters. A denied request is TOO_MANY_REQUESTS with the
 * message the web client localizes as error.rateLimited.
 *
 * Sizing notes (normal use must never trip these):
 * - post.create 10/min + 60/h: a person posts a few times a minute
 *   at most; the hourly cap bounds scheduled/spam bursts.
 * - chat.sendMessage 60/min: one message per second sustained.
 * - chat.createDm 15/h: starting conversations with new people is
 *   the spam vector; existing threads are sendMessage.
 * - chat.typing 60/min: the web client throttles to one per 3 s per
 *   conversation; this leaves room for several tabs/conversations.
 * - chat.signal 120/min: WebRTC trickle ICE can burst dozens of
 *   candidates plus offer/answer/screen renegotiation per call.
 * - chat.pollSignals 120/min: the call overlay polls every 1.5 s
 *   (40/min) plus reconnect bursts.
 * - reports 20/h: far above honest reporting, bounds queue flooding.
 * - user.toggleFollow 30/min + 240/h: onboarding follow sprees fit,
 *   follow/unfollow churn does not.
 * - search 60/min per user, 120/min per IP: debounced typing plus
 *   shared-address headroom; search is a multi-table DB query.
 * - gifSearch / translatePost burn external API quota, so they also
 *   carry hourly and per-IP caps.
 * - public beta endpoints are keyed by IP here in addition to their
 *   existing per-code/per-email/per-message limiters, which an
 *   attacker could otherwise rotate around.
 * - defaults: 600 queries/min and 180 mutations/min per user cover
 *   polling (message thread, live rooms, notifications) across tabs;
 *   public defaults are per IP.
 */

export type TrpcRateLimitRule = {
  limit: number;
  windowMs: number;
  key: "user" | "ip";
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const TRPC_RATE_LIMITS: Record<string, TrpcRateLimitRule[]> = {
  "post.create": [
    { limit: 10, windowMs: MINUTE, key: "user" },
    { limit: 60, windowMs: HOUR, key: "user" },
  ],
  "chat.sendMessage": [{ limit: 60, windowMs: MINUTE, key: "user" }],
  "chat.createDm": [{ limit: 15, windowMs: HOUR, key: "user" }],
  "chat.typing": [{ limit: 60, windowMs: MINUTE, key: "user" }],
  "chat.signal": [{ limit: 120, windowMs: MINUTE, key: "user" }],
  "chat.pollSignals": [{ limit: 120, windowMs: MINUTE, key: "user" }],
  "post.report": [{ limit: 20, windowMs: HOUR, key: "user" }],
  "botChat.report": [{ limit: 20, windowMs: HOUR, key: "user" }],
  "communityGameReports.submit": [{ limit: 20, windowMs: HOUR, key: "user" }],
  "user.toggleFollow": [
    { limit: 30, windowMs: MINUTE, key: "user" },
    { limit: 240, windowMs: HOUR, key: "user" },
  ],
  "beta5.searchAll": [
    { limit: 60, windowMs: MINUTE, key: "user" },
    { limit: 120, windowMs: MINUTE, key: "ip" },
  ],
  "user.search": [
    { limit: 60, windowMs: MINUTE, key: "user" },
    { limit: 120, windowMs: MINUTE, key: "ip" },
  ],
  "etap1.gifSearch": [
    { limit: 30, windowMs: MINUTE, key: "user" },
    { limit: 300, windowMs: HOUR, key: "user" },
    { limit: 60, windowMs: MINUTE, key: "ip" },
  ],
  "social.translatePost": [
    { limit: 20, windowMs: MINUTE, key: "user" },
    { limit: 200, windowMs: HOUR, key: "user" },
    { limit: 40, windowMs: MINUTE, key: "ip" },
  ],
  "beta.validateInvite": [{ limit: 30, windowMs: 10 * MINUTE, key: "ip" }],
  "beta.joinWaitlist": [{ limit: 5, windowMs: HOUR, key: "ip" }],
  "beta.reportClientError": [{ limit: 60, windowMs: 10 * MINUTE, key: "ip" }],
};

export const TRPC_DEFAULT_LIMITS: Record<"query" | "mutation", TrpcRateLimitRule[]> = {
  query: [{ limit: 600, windowMs: MINUTE, key: "user" }],
  mutation: [{ limit: 180, windowMs: MINUTE, key: "user" }],
};

export const TRPC_PUBLIC_DEFAULT_LIMITS: Record<"query" | "mutation", TrpcRateLimitRule[]> = {
  query: [{ limit: 600, windowMs: MINUTE, key: "ip" }],
  mutation: [{ limit: 60, windowMs: MINUTE, key: "ip" }],
};

export function trpcRateLimitRules(
  path: string,
  type: "query" | "mutation" | "subscription",
  authenticated: boolean,
): TrpcRateLimitRule[] {
  const listed = TRPC_RATE_LIMITS[path];
  if (listed) return listed;
  if (type === "subscription") return [];
  return authenticated ? TRPC_DEFAULT_LIMITS[type] : TRPC_PUBLIC_DEFAULT_LIMITS[type];
}

const limiters = new Map<string, SharedRateLimiter>();

function limiterFor(path: string, rule: TrpcRateLimitRule): SharedRateLimiter {
  const name = `trpc:${path}:${rule.key}:${rule.windowMs}`;
  let limiter = limiters.get(name);
  if (!limiter) {
    limiter = createSharedRateLimiter({ name, limit: rule.limit, windowMs: rule.windowMs });
    limiters.set(name, limiter);
  }
  return limiter;
}

/**
 * Middleware body, separated from the tRPC plumbing for tests.
 * Throws TOO_MANY_REQUESTS when a rule denies the call. Contexts
 * without an IP are trusted in-process callers (tests/internal) and
 * skip limiting; the HTTP layer always sets ctx.ip.
 */
export async function enforceTrpcRateLimit(input: {
  ctx: Pick<Context, "session" | "ip">;
  path: string;
  type: "query" | "mutation" | "subscription";
  limiterFor?: (path: string, rule: TrpcRateLimitRule) => SharedRateLimiter;
}): Promise<void> {
  const { ctx, path, type } = input;
  if (!ctx.ip) return;
  const userId = ctx.session?.user.id;
  const rules = trpcRateLimitRules(path, type, Boolean(userId));
  for (const rule of rules) {
    const key = rule.key === "user" && userId ? userId : rateLimitIpKey(ctx.ip);
    const limiter = (input.limiterFor ?? limiterFor)(path, rule);
    if (!(await limiter.allow(key))) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Too many requests. Please try again later.",
      });
    }
  }
}
