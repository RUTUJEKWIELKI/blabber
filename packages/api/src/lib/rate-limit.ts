import { createHash } from "node:crypto";

import Redis from "ioredis";

import { CircuitBreaker, withTimeout } from "./resilience";
import { readRedisUrl, redisTlsOptions } from "./redis";

/**
 * Shared rate limiting (RC1). With REDIS_URL set, limits are counted in
 * Redis (one atomic Lua INCR+PEXPIRE per hit) so every server instance
 * enforces the same budget. Without Redis — or while Redis is down —
 * each limiter falls back to its in-memory fixed window: limits become
 * per-instance (the pre-RC1 behavior) but the app keeps serving. A Redis
 * failure can never fail the request: the call is bounded by a short
 * timeout and a circuit breaker skips Redis entirely while it is sick.
 *
 * Keys are hashed before they reach Redis, so emails / invite codes /
 * user ids never sit in the keyspace in plain text.
 */

export type RedisEvalClient = {
  eval: (script: string, numKeys: number, ...args: Array<string | number>) => Promise<unknown>;
};

const INCR_WINDOW_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return count
`;

export function rateLimitRedisKey(name: string, key: string): string {
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return `rl:${name}:${digest}`;
}

export type SharedRateLimiter = {
  /** True when the hit is allowed (and recorded). Never throws. */
  allow: (key: string) => Promise<boolean>;
  /** Which backend served the most recent decision (diagnostics). */
  backend: () => "redis" | "memory";
};

export function createSharedRateLimiter(options: {
  name: string;
  limit: number;
  windowMs: number;
  /** Injectable client for tests; `null` forces memory, undefined = env. */
  redis?: RedisEvalClient | null;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  now?: () => number;
  breaker?: CircuitBreaker;
}): SharedRateLimiter {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 250;
  const breaker =
    options.breaker ??
    new CircuitBreaker(`redis-rate-limit:${options.name}`, {
      failureThreshold: 3,
      resetMs: 30_000,
      now,
    });
  const memory = new Map<string, { count: number; windowStart: number }>();
  let lastBackend: "redis" | "memory" = "memory";

  const allowMemory = (key: string): boolean => {
    lastBackend = "memory";
    const at = now();
    const entry = memory.get(key);
    if (!entry || at - entry.windowStart >= options.windowMs) {
      memory.set(key, { count: 1, windowStart: at });
      if (memory.size > 10_000) {
        for (const [k, v] of memory) {
          if (at - v.windowStart >= options.windowMs) memory.delete(k);
        }
      }
      return true;
    }
    if (entry.count >= options.limit) return false;
    entry.count += 1;
    return true;
  };

  return {
    backend: () => lastBackend,
    async allow(key) {
      const client =
        options.redis === undefined ? getSharedRedisClient(options.env) : options.redis;
      if (!client) return allowMemory(key);
      try {
        const count = await breaker.run(() =>
          withTimeout(
            client.eval(
              INCR_WINDOW_SCRIPT,
              1,
              rateLimitRedisKey(options.name, key),
              options.windowMs,
            ),
            timeoutMs,
            "redis rate limit",
          ),
        );
        lastBackend = "redis";
        return Number(count) <= options.limit;
      } catch {
        // Redis down/slow/circuit open: degrade to the per-instance
        // window instead of failing (or waving through) the request.
        return allowMemory(key);
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Shared ioredis client (lazy, one per process)                       */
/* ------------------------------------------------------------------ */

let sharedClient: Redis | null = null;
let sharedClientUrl: string | null = null;

export function getSharedRedisClient(
  env: Record<string, string | undefined> = process.env,
): RedisEvalClient | null {
  const url = readRedisUrl(env);
  if (!url) return null;
  if (sharedClient && sharedClientUrl === url) return sharedClient;
  sharedClient?.disconnect();
  sharedClientUrl = url;
  const tls = redisTlsOptions(url);
  sharedClient = new Redis(url, {
    ...(tls ? { tls } : {}),
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 1_000,
    commandTimeout: 1_000,
    retryStrategy: (times) => Math.min(times * 500, 10_000),
  });
  // Connection errors are handled per-call by the limiter fallback;
  // an unhandled 'error' event would crash the process.
  sharedClient.on("error", () => undefined);
  void sharedClient.connect().catch(() => undefined);
  return sharedClient;
}

/** Graceful shutdown / tests: drop the shared client. */
export async function closeSharedRedisClient(): Promise<void> {
  const client = sharedClient;
  sharedClient = null;
  sharedClientUrl = null;
  client?.disconnect();
}
