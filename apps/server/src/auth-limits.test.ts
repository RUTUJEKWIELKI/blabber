import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuth } from "@blabber/auth";
import { createBetterAuthRateLimitStorage } from "@blabber/api/lib/rate-limit";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

function fixture() {
  const origin = "http://localhost:3000";
  const store: Record<string, Array<Record<string, unknown>>> = {
    user: [], account: [], session: [], verification: [],
  };
  const configured = createAuth({
    BETTER_AUTH_URL: origin, CORS_ORIGIN: origin,
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
    TRUSTED_PROXIES: "172.30.0.2",
    NODE_ENV: "production",
  }, { user: { findUnique: async () => null } } as never, [], {
    enqueueMail: async () => true,
    rateLimitStorage: createBetterAuthRateLimitStorage({ redis: null }),
  });
  return { origin, store, configured };
}

test("auth config carries the declared proxies and per-path IP rules", () => {
  const { configured } = fixture();
  const options = configured.options as any;
  assert.deepEqual(options.advanced.ipAddress.trustedProxies, ["172.30.0.2"]);
  assert.equal(options.rateLimit.enabled, true);
  assert.deepEqual(options.rateLimit.customRules["/sign-in/email"], { window: 60, max: 30 });
  assert.deepEqual(options.rateLimit.customRules["/request-password-reset"], { window: 3600, max: 10 });
  assert.equal(typeof options.rateLimit.customStorage.consume, "function");
});

test("better auth per-IP limiter answers 429 through the shared storage", async () => {
  const { origin, store, configured } = fixture();
  const auth = betterAuth({
    ...configured.options,
    database: memoryAdapter(store),
    rateLimit: {
      ...(configured.options as any).rateLimit,
      customRules: { "/sign-in/email": { window: 60, max: 2 } },
    },
  });
  const signIn = () => auth.handler(new Request(origin + "/api/auth/sign-in/email", {
    method: "POST",
    headers: {
      "content-type": "application/json", origin,
      // The server rewrites this to the resolved client IP.
      "x-forwarded-for": "198.51.100.1",
    },
    body: JSON.stringify({ email: "ola@example.test", password: "wrong-password-123" }),
  }));
  assert.equal((await signIn()).status, 401);
  assert.equal((await signIn()).status, 401);
  const limited = await signIn();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("x-retry-after")) > 0);
});

test("session records the resolved client IP from the rewritten header", async () => {
  const { origin, store, configured } = fixture();
  const auth = betterAuth({
    ...configured.options,
    database: memoryAdapter(store),
    rateLimit: { enabled: false },
  });
  const created = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST",
    headers: {
      "content-type": "application/json", origin,
      "x-forwarded-for": "198.51.100.1",
    },
    body: JSON.stringify({
      name: "Ola", email: "ola@example.test",
      password: "A-test-password1234", username: "ola_test",
    }),
  }));
  assert.equal(created.status, 200);
  assert.equal(store.session![0]?.ipAddress, "198.51.100.1");
});
