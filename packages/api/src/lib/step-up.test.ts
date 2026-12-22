import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertStaffTwoFactor,
  assertStepUp,
  createStepUpGrantStore,
  isFreshSession,
  STAFF_2FA_REQUIRED_MESSAGE,
  STEP_UP_FRESH_MS,
  STEP_UP_GRANT_MS,
  STEP_UP_REQUIRED_MESSAGE,
  stepUpMethods,
  stepUpRedisKey,
  stepUpState,
} from "./step-up";

const NOW = 1_800_000_000_000;
const stale = {
  user: { id: "u1" },
  session: { id: "s1", createdAt: new Date(NOW - STEP_UP_FRESH_MS - 1) },
};
const fresh = {
  user: { id: "u1" },
  session: { id: "s1", createdAt: new Date(NOW - 60_000) },
};

test("fresh session window: recent sign-in confirms, old or missing does not", () => {
  assert.equal(isFreshSession(fresh, NOW), true);
  assert.equal(isFreshSession(stale, NOW), false);
  assert.equal(isFreshSession({ user: { id: "u1" } }, NOW), false);
  assert.equal(isFreshSession(null, NOW), false);
  // A createdAt in the future (clock skew / forged fixture) never confirms.
  assert.equal(
    isFreshSession(
      { user: { id: "u1" }, session: { id: "s", createdAt: new Date(NOW + 60_000) } },
      NOW,
    ),
    false,
  );
});

test("grant store: bound to session+user, expires, revokes", async () => {
  let at = NOW;
  const store = createStepUpGrantStore({ redis: null, now: () => at });
  assert.equal(await store.check("s1", "u1"), null);
  const until = await store.grant("s1", "u1");
  assert.equal(until.getTime(), NOW + STEP_UP_GRANT_MS);
  assert.equal((await store.check("s1", "u1"))?.getTime(), until.getTime());
  // Another session of the same user, and another user, get nothing.
  assert.equal(await store.check("s2", "u1"), null);
  assert.equal(await store.check("s1", "u2"), null);
  at += STEP_UP_GRANT_MS + 1;
  assert.equal(await store.check("s1", "u1"), null);
  await store.grant("s1", "u1");
  await store.revoke("s1", "u1");
  assert.equal(await store.check("s1", "u1"), null);
});

test("grant store: redis keys never contain the raw session or user id", () => {
  const key = stepUpRedisKey("session-secret-id", "user-1");
  assert.ok(!key.includes("session-secret-id"));
  assert.ok(!key.includes("user-1"));
});

test("grant store: a grant minted on one instance is visible via redis", async () => {
  const data = new Map<string, string>();
  const redis = {
    eval: async (script: string, _keys: number, ...args: Array<string | number>) => {
      const [key, value] = args as [string, string?];
      if (script.includes("'SET'")) {
        data.set(key, String(value));
        return 1;
      }
      if (script.includes("'DEL'")) {
        data.delete(key);
        return 1;
      }
      const stored = data.get(key);
      return stored ? [stored, STEP_UP_GRANT_MS] : null;
    },
  };
  const writer = createStepUpGrantStore({ redis, now: () => NOW });
  const reader = createStepUpGrantStore({ redis, now: () => NOW });
  await writer.grant("s1", "u1");
  assert.equal(
    (await reader.check("s1", "u1"))?.getTime(),
    NOW + STEP_UP_GRANT_MS,
  );
});

test("assertStepUp: fresh session and grant pass, stale session is refused", async () => {
  const store = createStepUpGrantStore({ redis: null, now: () => NOW });
  await assertStepUp(fresh, { store, now: NOW });
  await assert.rejects(assertStepUp(stale, { store, now: NOW }), {
    code: "FORBIDDEN",
    message: STEP_UP_REQUIRED_MESSAGE,
  });
  await store.grant("s1", "u1");
  await assertStepUp(stale, { store, now: NOW });
  const state = await stepUpState(stale, { store, now: NOW });
  assert.equal(state.via, "grant");
  assert.equal((await stepUpState(fresh, { store, now: NOW })).via, "fresh-session");
});

function methodsDb(rows: {
  twoFactorEnabled?: boolean;
  accounts?: Array<{ providerId: string; password: string | null }>;
  passkeys?: number;
}) {
  return {
    user: { findUnique: async () => ({ twoFactorEnabled: rows.twoFactorEnabled ?? false }) },
    account: { findMany: async () => rows.accounts ?? [] },
    passkey: { count: async () => rows.passkeys ?? 0 },
  };
}

test("stepUpMethods: password, TOTP, passkey and OAuth are read from the DB", async () => {
  assert.deepEqual(
    await stepUpMethods(
      methodsDb({
        twoFactorEnabled: true,
        accounts: [
          { providerId: "credential", password: "hash" },
          { providerId: "google", password: null },
        ],
        passkeys: 1,
      }),
      "u1",
    ),
    { password: true, totp: true, passkey: true, oauthProviders: ["google"] },
  );
  // OAuth-only: no password proof, re-sign-in is the path.
  assert.deepEqual(
    await stepUpMethods(
      methodsDb({ accounts: [{ providerId: "github", password: null }] }),
      "u1",
    ),
    { password: false, totp: false, passkey: false, oauthProviders: ["github"] },
  );
});

test("staff 2FA gate: TOTP or passkey passes, neither is refused", async () => {
  await assertStaffTwoFactor(methodsDb({ twoFactorEnabled: true }), "u1");
  await assertStaffTwoFactor(methodsDb({ passkeys: 2 }), "u1");
  await assert.rejects(assertStaffTwoFactor(methodsDb({}), "u1"), {
    code: "FORBIDDEN",
    message: STAFF_2FA_REQUIRED_MESSAGE,
  });
});
