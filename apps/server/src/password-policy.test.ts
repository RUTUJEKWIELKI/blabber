import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createAuth } from "@blabber/auth";
import { isPasswordCompromised } from "@blabber/auth/hibp";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";

function fixture(overrides: {
  hibp?: string;
  check?: (password: string) => Promise<boolean>;
} = {}) {
  const origin = "http://localhost:3000";
  const store: Record<string, Array<Record<string, unknown>>> = {
    user: [], account: [], session: [], verification: [],
  };
  const configured = createAuth({
    BETTER_AUTH_URL: origin, CORS_ORIGIN: origin,
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
    HIBP_CHECK_ENABLED: overrides.hibp,
  }, { user: { findUnique: async () => null } } as never, [], {
    enqueueMail: async () => true,
    checkPasswordCompromised: overrides.check,
  });
  const auth = betterAuth({
    ...configured.options, database: memoryAdapter(store),
    rateLimit: { enabled: false },
  });
  const post = (path: string, body: Record<string, unknown>) =>
    auth.handler(new Request(origin + "/api/auth" + path, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
    }));
  return { post, store };
}

const signup = (password: string) => ({
  name: "Ola", email: "ola@example.test", password, username: "ola_test",
});

test("sign-up requires at least 12 characters", async () => {
  const { post, store } = fixture();
  const short = await post("/sign-up/email", signup("elevenchars"));
  assert.equal(short.status, 400);
  assert.equal(store.user!.length, 0);
  const ok = await post("/sign-up/email", signup("twelvechars!"));
  assert.equal(ok.status, 200);
});

test("an existing shorter password still signs in", async () => {
  const { post, store } = fixture();
  assert.equal((await post("/sign-up/email", signup("twelvechars!"))).status, 200);
  // Simulate a pre-policy account: 8-character password hash in store.
  store.account![0]!.password = await hashPassword("short123");
  const signIn = await post("/sign-in/email", {
    email: "ola@example.test", password: "short123",
  });
  assert.equal(signIn.status, 200);
});

test("compromised passwords are rejected when the check is enabled", async () => {
  const { post, store } = fixture({
    hibp: "true",
    check: async (password) => password === "Password123456",
  });
  const rejected = await post("/sign-up/email", signup("Password123456"));
  assert.equal(rejected.status, 400);
  assert.deepEqual(await rejected.json(), {
    code: "PASSWORD_COMPROMISED", message: "error.passwordCompromised",
  });
  assert.equal(store.user!.length, 0);
  assert.equal((await post("/sign-up/email", signup("unique-passphrase-42"))).status, 200);
});

test("hibp check sends only the hash prefix and parses counts", async () => {
  const password = "correct horse battery staple";
  // test fixture for the HIBP
  // k-anonymity protocol hash.
  // codeql[js/insufficient-password-hash]
  const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
  let requestedUrl = "";
  const compromised = await isPasswordCompromised(password, async (url) => {
    requestedUrl = url;
    return {
      ok: true, status: 200,
      text: async () => `${sha1.slice(5)}:12345\r\n${"A".repeat(35)}:0`,
    };
  });
  assert.equal(compromised, true);
  assert.equal(requestedUrl, `https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`);
  assert.ok(!requestedUrl.includes(sha1.slice(5)));

  const paddedOnly = await isPasswordCompromised(password, async () => ({
    ok: true, status: 200, text: async () => `${sha1.slice(5)}:0`,
  }));
  assert.equal(paddedOnly, false);
});

test("hibp check fails open on network and HTTP errors", async () => {
  assert.equal(await isPasswordCompromised("whatever-password", async () => {
    throw new Error("ECONNREFUSED");
  }), false);
  assert.equal(await isPasswordCompromised("whatever-password", async () => ({
    ok: false, status: 503, text: async () => "",
  })), false);
});
