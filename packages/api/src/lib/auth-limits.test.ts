import assert from "node:assert/strict";
import { test } from "node:test";

import { AUTH_LIMITS, createAuthGuard } from "./auth-limits";
import {
  createBetterAuthRateLimitStorage,
  createSharedCounter,
  rateLimitRedisKey,
} from "./rate-limit";

function memoryCounter(now: () => number) {
  return createSharedCounter({ name: "test-auth", redis: null, now });
}

test("shared counter: fixed window, ttl, reset, expiry", async () => {
  let at = 1_000_000;
  const counter = memoryCounter(() => at);
  assert.equal(await counter.get("k"), null);
  assert.deepEqual(await counter.increment("k", 60_000), { count: 1, ttlMs: 60_000 });
  at += 10_000;
  assert.deepEqual(await counter.increment("k", 60_000), { count: 2, ttlMs: 50_000 });
  assert.deepEqual(await counter.get("k"), { count: 2, ttlMs: 50_000 });
  await counter.reset("k");
  assert.equal(await counter.get("k"), null);
  await counter.increment("k", 60_000);
  at += 61_000;
  assert.equal(await counter.get("k"), null);
  assert.equal((await counter.increment("k", 60_000)).count, 1);
});

test("shared counter uses Redis with hashed keys and falls back on outage", async () => {
  const store = new Map<string, number>();
  const seen: string[] = [];
  const fakeRedis = {
    eval: async (script: string, _n: number, key: string | number) => {
      key = String(key);
      seen.push(key);
      if (script.includes("'DEL'")) {
        store.delete(key);
        return 1;
      }
      if (script.includes("'GET'")) return [store.get(key) ?? 0, 42_000];
      const next = (store.get(key) ?? 0) + 1;
      store.set(key, next);
      return [next, 60_000];
    },
  };
  const counter = createSharedCounter({ name: "t", redis: fakeRedis });
  assert.equal((await counter.increment("ola@example.com", 60_000)).count, 1);
  assert.equal(counter.backend(), "redis");
  assert.ok(seen.every((key) => !key.includes("ola@example.com")));
  assert.equal(seen[0], rateLimitRedisKey("t", "ola@example.com"));
  assert.equal((await counter.get("ola@example.com"))?.count, 1);
  await counter.reset("ola@example.com");
  assert.equal(await counter.get("ola@example.com"), null);

  const down = createSharedCounter({
    name: "down",
    redis: { eval: async () => { throw new Error("ECONNREFUSED"); } },
  });
  assert.equal((await down.increment("k", 60_000)).count, 1);
  assert.equal((await down.increment("k", 60_000)).count, 2);
  assert.equal(down.backend(), "memory");
});

test("better auth storage consumes against the rule and reports retryAfter", async () => {
  const storage = createBetterAuthRateLimitStorage({ redis: null });
  const rule = { window: 60, max: 2 };
  assert.deepEqual(await storage.consume("1.2.3.4|/sign-in/email", rule),
    { allowed: true, retryAfter: null });
  assert.deepEqual(await storage.consume("1.2.3.4|/sign-in/email", rule),
    { allowed: true, retryAfter: null });
  const denied = await storage.consume("1.2.3.4|/sign-in/email", rule);
  assert.equal(denied.allowed, false);
  assert.ok(denied.retryAfter !== null && denied.retryAfter > 0 && denied.retryAfter <= 60);
  // A different path has its own budget.
  assert.equal((await storage.consume("1.2.3.4|/sign-up/email", rule)).allowed, true);
});

test("sign-in backoff blocks the (email, IP) pair, not the owner elsewhere", async () => {
  let at = 0;
  const guard = createAuthGuard({ counter: memoryCounter(() => at) });
  const email = "Ola@Example.com";
  for (let i = 0; i < AUTH_LIMITS.signInPairMaxFailures; i++) {
    assert.equal((await guard.checkSignIn(email, "192.0.2.1")).allowed, true);
    await guard.recordSignIn(email, "192.0.2.1", false);
  }
  const blocked = await guard.checkSignIn(email, "192.0.2.1");
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.ok(blocked.retryAfterSeconds > 0);
    assert.ok(blocked.retryAfterSeconds <= AUTH_LIMITS.signInWindowMs / 1000);
  }
  // Same account from another address still signs in (no lockout DoS).
  assert.equal((await guard.checkSignIn(email, "198.51.100.7")).allowed, true);
  // The block is the rest of the fixed window, then it heals itself.
  at += AUTH_LIMITS.signInWindowMs + 1;
  assert.equal((await guard.checkSignIn(email, "192.0.2.1")).allowed, true);
});

test("distributed failures block the account briefly; success clears counters", async () => {
  const guard = createAuthGuard({ counter: memoryCounter(() => 0) });
  for (let i = 0; i < AUTH_LIMITS.signInEmailMaxFailures; i++) {
    await guard.recordSignIn("ola@example.com", `192.0.2.${i}`, false);
  }
  assert.equal((await guard.checkSignIn("ola@example.com", "198.51.100.7")).allowed, false);
  await guard.recordSignIn("ola@example.com", "198.51.100.7", true);
  assert.equal((await guard.checkSignIn("ola@example.com", "198.51.100.7")).allowed, true);
});

test("credential stuffing from one IP is blocked across accounts", async () => {
  const guard = createAuthGuard({ counter: memoryCounter(() => 0) });
  for (let i = 0; i < AUTH_LIMITS.signInIpMaxFailures; i++) {
    await guard.recordSignIn(`user${i}@example.com`, "192.0.2.1", false);
  }
  assert.equal((await guard.checkSignIn("fresh@example.com", "192.0.2.1")).allowed, false);
  assert.equal((await guard.checkSignIn("fresh@example.com", "198.51.100.7")).allowed, true);
  // One valid login does not reset the stuffing budget.
  await guard.recordSignIn("fresh@example.com", "192.0.2.1", true);
  assert.equal((await guard.checkSignIn("other@example.com", "192.0.2.1")).allowed, false);
});

test("reset and verification mail are capped per address and per IP", async () => {
  const guard = createAuthGuard({ counter: memoryCounter(() => 0) });
  for (let i = 0; i < AUTH_LIMITS.mailPerEmailMax; i++) {
    assert.equal(await guard.allowPasswordResetMail("ola@example.com", "192.0.2.1"), true);
  }
  // Address cap: even a fresh IP cannot mail-bomb the victim.
  assert.equal(await guard.allowPasswordResetMail("ola@example.com", "198.51.100.7"), false);
  // A different address from a fresh IP is unaffected.
  assert.equal(await guard.allowPasswordResetMail("jan@example.com", "198.51.100.7"), true);
  // IP cap across addresses.
  for (let i = 0; i < AUTH_LIMITS.mailPerIpMax; i++) {
    await guard.allowVerificationMail(`user${i}@example.com`, "203.0.113.5");
  }
  assert.equal(await guard.allowVerificationMail("fresh@example.com", "203.0.113.5"), false);
});

test("disabled guard allows everything and records nothing", async () => {
  const guard = createAuthGuard({ counter: memoryCounter(() => 0), enabled: false });
  for (let i = 0; i < 100; i++) await guard.recordSignIn("ola@example.com", "192.0.2.1", false);
  assert.equal((await guard.checkSignIn("ola@example.com", "192.0.2.1")).allowed, true);
  assert.equal(await guard.allowPasswordResetMail("ola@example.com", "192.0.2.1"), true);
});
