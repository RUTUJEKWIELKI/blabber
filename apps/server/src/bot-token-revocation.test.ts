import assert from "node:assert/strict";
import { test } from "node:test";

import { createAuth } from "@blabber/auth";
import { isPasswordChangePath, revokeBotTokens } from "@blabber/auth/bot-tokens";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

/**
 * Password change/reset must revoke every bot credential the user
 * owns (audit item 5): personal + OAuth-delegated BotToken rows and
 * bot-account DM tokens. The auth tables run on Better Auth's memory
 * adapter; the bot tables are recording fakes behind createAuth's
 * database handle, which is where the hook revokes.
 */
function fixture() {
  const origin = "http://localhost:3000";
  const store: Record<string, Array<Record<string, unknown>>> = {
    user: [], account: [], session: [], verification: [],
  };
  const revocations: Array<{ table: string; args: unknown }> = [];
  const database = {
    user: { findUnique: async () => null },
    botToken: {
      deleteMany: async (args: unknown) => {
        revocations.push({ table: "botToken", args });
        return { count: 2 };
      },
    },
    botAccount: {
      updateMany: async (args: unknown) => {
        revocations.push({ table: "botAccount", args });
        return { count: 1 };
      },
    },
  };
  const configured = createAuth(
    {
      BETTER_AUTH_URL: origin,
      CORS_ORIGIN: origin,
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
    },
    database as never,
    [],
    { enqueueMail: async () => true },
  );
  const auth = betterAuth({
    ...configured.options,
    database: memoryAdapter(store),
    rateLimit: { enabled: false },
  });
  const post = (path: string, body: Record<string, unknown>, cookie?: string) =>
    auth.handler(
      new Request(origin + "/api/auth" + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  return { post, store, revocations };
}

const PASSWORD = "correct-horse-battery";
const NEW_PASSWORD = "staple-battery-horse";

async function signUp(post: ReturnType<typeof fixture>["post"]) {
  const response = await post("/sign-up/email", {
    name: "Ola",
    email: "ola@example.test",
    password: PASSWORD,
    username: "ola_test",
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie") ?? "";
  assert.ok(cookie.includes("session_token"), "sign-up sets a session cookie");
  return cookie.split(";")[0]!;
}

test("only password-setting endpoints trigger revocation", () => {
  assert.equal(isPasswordChangePath("/change-password"), true);
  assert.equal(isPasswordChangePath("/reset-password"), true);
  assert.equal(isPasswordChangePath("/set-password"), true);
  assert.equal(isPasswordChangePath("/sign-up/email"), false);
  assert.equal(isPasswordChangePath("/sign-in/email"), false);
  assert.equal(isPasswordChangePath(undefined), false);
});

test("revokeBotTokens deletes personal tokens and clears bot DM tokens", async () => {
  const calls: unknown[] = [];
  const database = {
    botToken: {
      deleteMany: async (args: unknown) => {
        calls.push(args);
        return { count: 3 };
      },
    },
    botAccount: {
      updateMany: async (args: unknown) => {
        calls.push(args);
        return { count: 1 };
      },
    },
  };
  assert.deepEqual(await revokeBotTokens(database as never, "user-1"), {
    personalTokens: 3,
    botAccounts: 1,
  });
  assert.deepEqual(calls, [
    { where: { ownerId: "user-1" } },
    {
      where: { ownerId: "user-1", tokenHash: { not: null } },
      data: { tokenId: null, tokenHash: null, tokenExpiresAt: null },
    },
  ]);
});

test("sign-up and sign-in do not revoke; change-password does", async () => {
  const { post, revocations } = fixture();
  const cookie = await signUp(post);
  assert.deepEqual(revocations, []);
  const changed = await post(
    "/change-password",
    { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
    cookie,
  );
  assert.equal(changed.status, 200);
  assert.deepEqual(
    revocations.map((entry: any) => entry.table).sort(),
    ["botAccount", "botToken"],
  );
});

test("password reset revokes bot tokens", async () => {
  const { post, store, revocations } = fixture();
  await signUp(post);
  const requested = await post("/request-password-reset", {
    email: "ola@example.test",
    redirectTo: "http://localhost:3000/reset-password",
  });
  assert.equal(requested.status, 200);
  const verification = store.verification!.find((row) =>
    String(row.identifier).startsWith("reset-password:"),
  );
  assert.ok(verification, "reset token stored");
  const token = String(verification.identifier).slice("reset-password:".length);
  const reset = await post("/reset-password", { newPassword: NEW_PASSWORD, token });
  assert.equal(reset.status, 200);
  assert.deepEqual(
    revocations.map((entry: any) => entry.table).sort(),
    ["botAccount", "botToken"],
  );
});
