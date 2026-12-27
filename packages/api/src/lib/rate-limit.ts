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
 * failure keeps ordinary requests on that bounded fallback; the call is
 * bounded by a short timeout and a circuit breaker skips Redis while it is
 * sick. A narrowly opted-in strict limiter instead denies when it cannot
 * obtain a distributed decision.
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

export type RateLimitDecision = "allowed" | "limited" | "unavailable";
export type SharedRateLimiter = {
  /** Strict callers distinguish a spent quota from an unavailable authority. */
  decide: (key: string) => Promise<RateLimitDecision>;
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
  /** Opt-in only: require a distributed decision for this limiter. Fail closed
   * if Redis is missing or unavailable; ordinary limits retain their fallback. */
  requireRedis?: boolean;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  now?: () => number;
  breaker?: CircuitBreaker;
}): SharedRateLimiter {
  const now = options.now ?? Date.now;
  // Strict routes are unavailable until a distributed decision arrives. Give
  // the existing Redis client's 1s command deadline room to settle instead
  // of open-circuiting on a 250ms cross-region/cold request. Caps and fail-
  // closed semantics are unchanged. Ordinary callers retain their 250ms fallback.
  const timeoutMs = options.timeoutMs ?? (options.requireRedis ? 1200 : 250);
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

  const fallback = (key: string): RateLimitDecision => options.requireRedis
    ? "unavailable" : allowMemory(key) ? "allowed" : "limited";
  async function decide(key: string): Promise<RateLimitDecision> {
    const client = options.redis === undefined ? getSharedRedisClient(options.env) : options.redis;
    if (!client) return fallback(key);
    try {
      const count = await breaker.run(async () => {
        const value = await withTimeout(client.eval(INCR_WINDOW_SCRIPT, 1, rateLimitRedisKey(options.name, key), options.windowMs), timeoutMs, "redis rate limit");
        // Redis returns an integer, possibly serialized by an adapter. Invalid
        // replies are dependency failures, never evidence of remaining quota.
        const numeric = typeof value === "number" || typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
        if (!Number.isSafeInteger(numeric) || numeric < 1) throw new Error("rate_limit_unavailable");
        return numeric;
      });
      lastBackend = "redis";
      return count <= options.limit ? "allowed" : "limited";
    } catch {
      // Strict callers deny until Redis can decide. Ordinary callers keep
      // their bounded per-instance fallback, with no change to their limits.
      return fallback(key);
    }
  }
  return { backend: () => lastBackend, decide, allow: async key => await decide(key) === "allowed" };
}

/* ------------------------------------------------------------------ */
/* Shared counter (auth backoff, mail caps, Better Auth storage)       */
/* ------------------------------------------------------------------ */

const INCR_TTL_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('PTTL', KEYS[1])}
`;

const GET_TTL_SCRIPT = `
local count = redis.call('GET', KEYS[1])
if not count then return {0, 0} end
return {tonumber(count), redis.call('PTTL', KEYS[1])}
`;

export type CounterState = { count: number; ttlMs: number };

export type SharedCounter = {
  /** Record one hit in a fixed window anchored at the first hit. */
  increment: (key: string, windowMs: number) => Promise<CounterState>;
  /** Current state without recording; null when no window is active. */
  get: (key: string) => Promise<CounterState | null>;
  reset: (key: string) => Promise<void>;
  backend: () => "redis" | "memory";
};

/**
 * Fixed-window counter with the same Redis-or-memory degradation as
 * createSharedRateLimiter, for callers that need the count and the
 * remaining window (sign-in backoff, Better Auth's storage contract)
 * rather than a plain allow/deny. Never throws: while Redis is down
 * the per-instance memory window still enforces a local budget.
 */
export function createSharedCounter(options: {
  name: string;
  redis?: RedisEvalClient | null;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  now?: () => number;
  breaker?: CircuitBreaker;
}): SharedCounter {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 250;
  const breaker =
    options.breaker ??
    new CircuitBreaker(`redis-counter:${options.name}`, {
      failureThreshold: 3,
      resetMs: 30_000,
      now,
    });
  const memory = new Map<string, { count: number; expiresAt: number }>();
  let lastBackend: "redis" | "memory" = "memory";
  const redisKey = (key: string) => rateLimitRedisKey(options.name, key);

  const memoryState = (key: string): CounterState | null => {
    const entry = memory.get(redisKey(key));
    if (!entry || entry.expiresAt <= now()) return null;
    return { count: entry.count, ttlMs: entry.expiresAt - now() };
  };

  async function viaRedis<T>(
    run: (client: RedisEvalClient) => Promise<T>,
    fallback: () => T,
  ): Promise<T> {
    const client =
      options.redis === undefined ? getSharedRedisClient(options.env) : options.redis;
    if (!client) {
      lastBackend = "memory";
      return fallback();
    }
    try {
      const result = await breaker.run(() =>
        withTimeout(run(client), timeoutMs, "redis counter"),
      );
      lastBackend = "redis";
      return result;
    } catch {
      lastBackend = "memory";
      return fallback();
    }
  }

  const parseState = (raw: unknown, windowMs: number): CounterState => {
    const [count, ttl] = Array.isArray(raw) ? raw : [raw, windowMs];
    return {
      count: Number(count) || 0,
      ttlMs: Number(ttl) > 0 ? Number(ttl) : windowMs,
    };
  };

  return {
    backend: () => lastBackend,
    async increment(key, windowMs) {
      return viaRedis(
        async (client) =>
          parseState(
            await client.eval(INCR_TTL_SCRIPT, 1, redisKey(key), windowMs),
            windowMs,
          ),
        () => {
          const current = memoryState(key);
          if (!current) {
            if (memory.size > 10_000) {
              for (const [k, v] of memory) {
                if (v.expiresAt <= now()) memory.delete(k);
              }
            }
            memory.set(redisKey(key), { count: 1, expiresAt: now() + windowMs });
            return { count: 1, ttlMs: windowMs };
          }
          const entry = memory.get(redisKey(key))!;
          entry.count += 1;
          return { count: entry.count, ttlMs: current.ttlMs };
        },
      );
    },
    async get(key) {
      return viaRedis(
        async (client) => {
          const state = parseState(
            await client.eval(GET_TTL_SCRIPT, 1, redisKey(key)),
            0,
          );
          return state.count > 0 ? state : null;
        },
        () => memoryState(key),
      );
    },
    async reset(key) {
      await viaRedis(
        async (client) => {
          await client.eval("return redis.call('DEL', KEYS[1])", 1, redisKey(key));
        },
        () => {
          memory.delete(redisKey(key));
        },
      );
      // A reset must also clear a memory window recorded while Redis
      // was down, or the fallback would resurrect the count later.
      memory.delete(redisKey(key));
    },
  };
}

/**
 * Better Auth rate-limit storage (rateLimit.customStorage) on the
 * shared counter: one budget across instances when REDIS_URL is set,
 * per-instance memory otherwise. Fixed window anchored at the first
 * request; retryAfter is the remaining window in seconds.
 */
export function createBetterAuthRateLimitStorage(options: {
  redis?: RedisEvalClient | null;
  env?: Record<string, string | undefined>;
  now?: () => number;
} = {}): {
  consume: (
    key: string,
    rule: { window: number; max: number },
  ) => Promise<{ allowed: boolean; retryAfter: number | null }>;
} {
  const counter = createSharedCounter({ name: "better-auth", ...options });
  return {
    async consume(key, rule) {
      const state = await counter.increment(key, rule.window * 1000);
      if (state.count <= rule.max) return { allowed: true, retryAfter: null };
      return {
        allowed: false,
        retryAfter: Math.max(1, Math.ceil(state.ttlMs / 1000)),
      };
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
