import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuth } from "@blabber/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

function fixture() {
  const origin = "http://localhost:3000";
  const store: Record<string, Array<Record<string, unknown>>> = {
    user: [], account: [], session: [], verification: [],
  };
  const configured = createAuth({
    BETTER_AUTH_URL: origin, CORS_ORIGIN: origin,
    BETTER_AUTH_SECRET: "a-dedicated-test-secret-with-at-least-32-characters",
  }, { user: {
    findUnique: async ({ where }: { where: { username: string } }) =>
      store.user!.find(row => row.username === where.username) ?? null,
  } } as never, [], { enqueueMail: async () => true });
  const auth = betterAuth({
    ...configured.options, database: memoryAdapter(store), rateLimit: { enabled: false },
  });
  const post = (path: string, body: Record<string, unknown>, cookie?: string) =>
    auth.handler(new Request(origin + "/api/auth" + path, { method: "POST",
      headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }));
  const base = { name: "Test", email: "legacy@example.test", password: "A-test-password1234" };
  return { post, store, base, auth };
}

test("the actual email signup endpoint rejects missing, empty, non-ASCII and overlong handles", async () => {
  const { post, store, base } = fixture();
  for (const [username, message] of [
    [undefined, "validation.usernameMin"], [null, "validation.usernameMin"],
    ["  ", "validation.usernameMin"], ["Kate", "validation.usernameChars"],
    ["a".repeat(21), "validation.usernameMax"],
  ]) {
    const response = await post("/sign-up/email", { ...base, username });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { code: "INVALID_USERNAME", message });
  }
  assert.equal(store.user!.length, 0);
});

test("email signup persists a normalized handle, conflicts are recoverable and update-user cannot clear it", async () => {
  const { post, store, base } = fixture();
  const created = await post("/sign-up/email", { ...base, username: "  Mixed_1  " });
  assert.equal(created.status, 200);
  assert.equal(store.user![0]?.username, "mixed_1");
  const cookie = created.headers.getSetCookie().map(item => item.split(";")[0]).join("; ");
  assert.ok(cookie);
  const taken = await post("/sign-up/email", { ...base, email: "other@example.test", username: "MIXED_1" });
  assert.equal(taken.status, 409);
  assert.deepEqual(await taken.json(), { code: "USERNAME_TAKEN", message: "error.usernameTaken" });
  for (const username of [null, "", "no space", "a".repeat(21)]) {
    const response = await post("/update-user", { username }, cookie);
    assert.equal(response.status, 400);
    assert.equal(store.user![0]?.username, "mixed_1");
  }
  assert.equal((await post("/update-user", { name: "Updated" }, cookie)).status, 200);
  assert.equal(store.user![0]?.username, "mixed_1");
  assert.equal((await post("/update-user", { username: "Rename_1" }, cookie)).status, 200);
  assert.equal(store.user![0]?.username, "rename_1");
  // A pre-existing account without a handle can still authenticate and recover.
  store.user![0]!.username = null;
  assert.equal((await post("/sign-in/email", { email: base.email, password: base.password })).status, 200);
  assert.equal((await post("/request-password-reset", { email: base.email })).status, 200);
});

test("OAuth user creation does not require an email-signup handle", async () => {
  const { auth, base, store } = fixture();
  const { internalAdapter } = await auth.$context;
  const { user, account } = await internalAdapter.createOAuthUser(
    { name: base.name, email: base.email, emailVerified: true },
    { providerId: "google", accountId: "test-provider-id" },
  );
  assert.equal(account.userId, user.id);
  assert.equal(store.user!.length, 1);
  assert.equal(store.user![0]?.username ?? null, null);
});
