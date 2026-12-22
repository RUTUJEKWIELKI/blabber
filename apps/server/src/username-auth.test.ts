import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuth, guardUsernameConflicts } from "@blabber/auth";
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

test("username uniqueness races surface as 409 USERNAME_TAKEN, not a bare 500", async () => {
  const p2002 = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
  const database = (owner: { id: string } | null) => ({
    user: {
      findUnique: async () => owner,
      create: async () => { throw p2002(); },
      update: async () => { throw p2002(); },
      updateMany: async () => { throw p2002(); },
    },
  }) as never;
  const taken = { statusCode: 409, body: { code: "USERNAME_TAKEN", message: "error.usernameTaken" } };
  // Signup race: the pre-check passed, the insert hit the unique index.
  await assert.rejects(
    guardUsernameConflicts(database({ id: "other" })).user.create({ data: { username: "mixed_1" } } as never),
    taken);
  // Rename through /update-user onto a taken handle.
  await assert.rejects(
    guardUsernameConflicts(database({ id: "other" })).user.update(
      { where: { id: "me" }, data: { username: "mixed_1" } } as never),
    taken);
  // Renaming to one's own handle is not masked as a conflict.
  await assert.rejects(
    guardUsernameConflicts(database({ id: "me" })).user.update(
      { where: { id: "me" }, data: { username: "mixed_1" } } as never),
    { code: "P2002" });
  // A collision on another field (free username) keeps the original error.
  await assert.rejects(
    guardUsernameConflicts(database(null)).user.create(
      { data: { username: "free_1", email: "taken@example.test" } } as never),
    { code: "P2002" });
  // Writes without a username pass through untouched.
  await assert.rejects(
    guardUsernameConflicts(database({ id: "other" })).user.create(
      { data: { email: "taken@example.test" } } as never),
    { code: "P2002" });
});

test("reserved handles cannot be signed up or renamed into", async () => {
  const { post, store, base } = fixture();
  for (const username of ["admin", " Admin ", "SUPPORT", "incommon"]) {
    const response = await post("/sign-up/email", { ...base, username });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(),
      { code: "USERNAME_RESERVED", message: "error.usernameReserved" });
  }
  assert.equal(store.user!.length, 0);

  const created = await post("/sign-up/email", { ...base, username: "ordinary_1" });
  assert.equal(created.status, 200);
  const cookie = created.headers.getSetCookie().map(item => item.split(";")[0]).join("; ");
  const rename = await post("/update-user", { username: " Support " }, cookie);
  assert.equal(rename.status, 409);
  assert.deepEqual(await rename.json(),
    { code: "USERNAME_RESERVED", message: "error.usernameReserved" });
  assert.equal(store.user![0]?.username, "ordinary_1");
});

test("a legacy account that already owns a reserved handle keeps working", async () => {
  const { post, store, base } = fixture();
  const created = await post("/sign-up/email", { ...base, username: "ordinary_1" });
  assert.equal(created.status, 200);
  const cookie = created.headers.getSetCookie().map(item => item.split(";")[0]).join("; ");
  // Simulate a pre-reservation account holding the handle.
  store.user![0]!.username = "admin";
  // Sign-in still works and re-submitting the same handle is allowed.
  assert.equal((await post("/sign-in/email",
    { email: base.email, password: base.password })).status, 200);
  const keep = await post("/update-user", { username: "admin" }, cookie);
  assert.equal(keep.status, 200);
  assert.equal(store.user![0]?.username, "admin");
  // Renaming away to an ordinary handle also still works.
  assert.equal((await post("/update-user", { username: "ordinary_2" }, cookie)).status, 200);
  assert.equal(store.user![0]?.username, "ordinary_2");
});
