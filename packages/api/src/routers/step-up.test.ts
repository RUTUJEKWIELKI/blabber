import assert from "node:assert/strict";
import { test } from "node:test";

import { STEP_UP_INVALID_MESSAGE, STEP_UP_REQUIRED_MESSAGE } from "../lib/step-up";
import { accountRouter } from "./account";

function fixture(options: {
  fresh?: boolean;
  accounts?: Array<{ providerId: string; password: string | null }>;
  twoFactorEnabled?: boolean;
  passkeys?: number;
  verify?: (method: string, secret: string) => Promise<boolean>;
  userId?: string;
} = {}) {
  const userId = options.userId ?? "step-up-user";
  const session = {
    user: { id: userId, username: "fixture_user", email: "u@example.test" },
    session: {
      id: `session-${userId}`,
      createdAt: new Date(Date.now() - (options.fresh ? 60_000 : 60 * 60_000)),
    },
  };
  const db = {
    user: {
      findUnique: async () => ({ twoFactorEnabled: options.twoFactorEnabled ?? false }),
    },
    account: { findMany: async () => options.accounts ?? [] },
    passkey: { count: async () => options.passkeys ?? 0 },
    accountState: {
      findUnique: async () => null,
      upsert: async () => ({}),
    },
    session: { deleteMany: async () => ({ count: 1 }) },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      run({
        $queryRaw: async () => [{ id: userId }],
        accountState: db.accountState,
        session: db.session,
      }),
  };
  return accountRouter.createCaller({
    db,
    session,
    ip: "203.0.113.7",
    stepUp: options.verify ? { verify: options.verify } : undefined,
  } as never);
}

test("stepUpStatus reports methods and confirmation state", async () => {
  const api = fixture({
    accounts: [
      { providerId: "credential", password: "hash" },
      { providerId: "google", password: null },
    ],
    twoFactorEnabled: true,
    passkeys: 1,
  });
  const status = await api.stepUpStatus();
  assert.equal(status.confirmed, false);
  assert.deepEqual(status.methods, {
    password: true,
    totp: true,
    passkey: true,
    oauthProviders: ["google"],
  });

  const fresh = await fixture({ fresh: true, userId: "fresh-user" }).stepUpStatus();
  assert.equal(fresh.confirmed, true);
  assert.equal(fresh.via, "fresh-session");
});

test("stepUp mints a grant only for a verified, available proof", async () => {
  const api = fixture({
    userId: "grant-user",
    accounts: [{ providerId: "credential", password: "hash" }],
    verify: async (_method, secret) => secret === "correct-password",
  });
  await assert.rejects(api.stepUp({ method: "password", secret: "wrong" }), {
    code: "FORBIDDEN",
    message: STEP_UP_INVALID_MESSAGE,
  });
  // TOTP is not enabled on this account: refused before verification.
  await assert.rejects(api.stepUp({ method: "totp", secret: "123456" }), {
    code: "FORBIDDEN",
    message: STEP_UP_INVALID_MESSAGE,
  });
  const result = await api.stepUp({ method: "password", secret: "correct-password" });
  assert.equal(result.confirmed, true);
  const status = await api.stepUpStatus();
  assert.equal(status.confirmed, true);
  assert.equal(status.via, "grant");
});

test("sensitive account actions refuse a stale session, pass after step-up", async () => {
  const api = fixture({
    userId: "sensitive-user",
    accounts: [{ providerId: "credential", password: "hash" }],
    verify: async () => true,
  });
  await assert.rejects(api.deactivate(), {
    code: "FORBIDDEN",
    message: STEP_UP_REQUIRED_MESSAGE,
  });
  await assert.rejects(api.requestDeletion({ confirm: "DELETE" }), {
    code: "FORBIDDEN",
    message: STEP_UP_REQUIRED_MESSAGE,
  });
  await api.stepUp({ method: "password", secret: "correct-password" });
  assert.deepEqual(await api.deactivate(), { deactivated: true });
});

test("a fresh sign-in passes without an explicit confirmation", async () => {
  const api = fixture({ fresh: true, userId: "fresh-sensitive" });
  assert.deepEqual(await api.deactivate(), { deactivated: true });
});
