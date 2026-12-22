import assert from "node:assert/strict";
import { test } from "node:test";
import { TRPCError } from "@trpc/server";

import { isValidSignalPayload, SIGNAL_PAYLOAD_MAX_BYTES } from "./signal-payload";
import { TRPC_BATCH_MAX, trpcBatchSize } from "./trpc-batch";
import {
  enforceTrpcRateLimit,
  trpcRateLimitRules,
  type TrpcRateLimitRule,
} from "./trpc-rate-limit";
import { createSharedRateLimiter } from "./rate-limit";

/** Fresh in-memory limiters per test, keyed like the real cache. */
function fakeLimiters() {
  const cache = new Map<string, ReturnType<typeof createSharedRateLimiter>>();
  return (path: string, rule: TrpcRateLimitRule) => {
    const name = `${path}:${rule.key}:${rule.windowMs}`;
    let limiter = cache.get(name);
    if (!limiter) {
      limiter = createSharedRateLimiter({
        name, limit: rule.limit, windowMs: rule.windowMs, redis: null,
      });
      cache.set(name, limiter);
    }
    return limiter;
  };
}

const session = (id: string) => ({ user: { id } }) as never;

async function assertLimited(promise: Promise<void>) {
  await assert.rejects(promise, (error: unknown) =>
    error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS");
}

test("category rules cover the audited procedures", () => {
  for (const path of [
    "post.create", "chat.sendMessage", "chat.createDm", "chat.typing",
    "chat.signal", "post.report", "user.toggleFollow", "beta5.searchAll",
    "user.search", "etap1.gifSearch", "social.translatePost",
  ]) {
    assert.ok(trpcRateLimitRules(path, "mutation", true).length > 0, path);
  }
  // Unlisted paths fall back to defaults; public ones key by IP.
  assert.equal(trpcRateLimitRules("post.feed", "query", true)[0]?.key, "user");
  assert.equal(trpcRateLimitRules("beta.config", "query", false)[0]?.key, "ip");
});

test("post.create is limited per user, other users unaffected", async () => {
  const limiterFor = fakeLimiters();
  const call = (userId: string) => enforceTrpcRateLimit({
    ctx: { session: session(userId), ip: "192.0.2.1" },
    path: "post.create", type: "mutation", limiterFor,
  });
  for (let i = 0; i < 10; i++) await call("ola");
  await assertLimited(call("ola"));
  await call("jan");
});

test("expensive search is limited per IP across accounts", async () => {
  const limiterFor = fakeLimiters();
  // Exhaust the per-IP budget with rotating users (per-user cap is 60).
  for (let i = 0; i < 120; i++) {
    await enforceTrpcRateLimit({
      ctx: { session: session(`user${i}`), ip: "192.0.2.1" },
      path: "beta5.searchAll", type: "query", limiterFor,
    });
  }
  await assertLimited(enforceTrpcRateLimit({
    ctx: { session: session("fresh"), ip: "192.0.2.1" },
    path: "beta5.searchAll", type: "query", limiterFor,
  }));
  // Same user from another address still works.
  await enforceTrpcRateLimit({
    ctx: { session: session("fresh"), ip: "198.51.100.7" },
    path: "beta5.searchAll", type: "query", limiterFor,
  });
});

test("public procedures limit by IP; in-process callers skip limiting", async () => {
  const limiterFor = fakeLimiters();
  for (let i = 0; i < 5; i++) {
    await enforceTrpcRateLimit({
      ctx: { session: null, ip: "192.0.2.1" },
      path: "beta.joinWaitlist", type: "mutation", limiterFor,
    });
  }
  await assertLimited(enforceTrpcRateLimit({
    ctx: { session: null, ip: "192.0.2.1" },
    path: "beta.joinWaitlist", type: "mutation", limiterFor,
  }));
  // No IP = trusted in-process caller (tests/internal), never limited.
  for (let i = 0; i < 50; i++) {
    await enforceTrpcRateLimit({
      ctx: { session: session("ola"), ip: null },
      path: "post.create", type: "mutation", limiterFor,
    });
  }
});

test("batch size counts path list and numeric body keys", () => {
  assert.equal(trpcBatchSize("/trpc/post.feed"), 1);
  assert.equal(trpcBatchSize("/trpc/post.feed,user.me,chat.list"), 3);
  assert.equal(trpcBatchSize("/trpc"), 1);
  assert.equal(trpcBatchSize("/trpc/post.create", { "0": {}, "1": {}, "2": {} }), 3);
  const huge = "/trpc/" + Array.from({ length: TRPC_BATCH_MAX + 1 }, () => "post.feed").join(",");
  assert.ok(trpcBatchSize(huge) > TRPC_BATCH_MAX);
  const atCap = "/trpc/" + Array.from({ length: TRPC_BATCH_MAX }, () => "post.feed").join(",");
  assert.equal(trpcBatchSize(atCap), TRPC_BATCH_MAX);
});

test("signal payload must be a bounded plain object", () => {
  assert.equal(isValidSignalPayload(undefined), true);
  assert.equal(isValidSignalPayload({}), true);
  assert.equal(isValidSignalPayload({ sdp: "v=0\r\n".repeat(500) }), true);
  assert.equal(isValidSignalPayload({ candidate: "candidate:1 1 udp 1 192.0.2.1 9 typ host" }), true);
  assert.equal(isValidSignalPayload("sdp-string"), false);
  assert.equal(isValidSignalPayload([{ sdp: "x" }]), false);
  assert.equal(isValidSignalPayload(null), false);
  assert.equal(isValidSignalPayload({ sdp: "x".repeat(SIGNAL_PAYLOAD_MAX_BYTES) }), false);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(isValidSignalPayload(circular), false);
});
