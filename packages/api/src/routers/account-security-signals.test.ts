import assert from "node:assert/strict";
import { test } from "node:test";

import { accountRouter } from "./account";

test("provider discovery uses server capabilities without claiming browser or user enrollment", async () => {
  for (const passkeys of [undefined, false, true]) {
    const api = accountRouter.createCaller({
      db: {}, session: null,
      authCapabilities: passkeys === undefined ? undefined : { passkeys },
    } as never);
    assert.equal((await api.providers()).passkeys, passkeys === true);
  }
});

test("account settings read the owner's current TOTP enrollment when the session is missing or stale", async () => {
  for (const [enrolled, snapshot] of [[true, undefined], [true, false], [false, true]] as const) {
    const id = "setting-user";
    let sawEnrollmentRead = false;
    const api = accountRouter.createCaller({
      session: { user: { id, username: "test_user", email: "local@example.test", twoFactorEnabled: snapshot } },
      db: {
        user: { findUnique: async ({ where, select }: { where: { id: string }; select: Record<string, boolean> }) => {
          assert.equal(where.id, id);
          if (!select.twoFactorEnabled) return { suspendedUntil: null };
          sawEnrollmentRead = true;
          return { email: "local@example.test", twoFactorEnabled: enrolled };
        } },
        accountState: { findUnique: async () => null },
        accountDeletion: { findFirst: async () => null },
      },
    } as never);
    assert.equal((await api.status()).twoFactorEnabled, enrolled);
    assert.equal(sawEnrollmentRead, true);
  }
});

test("an account removed since sign-in cannot return default security settings", async () => {
  const api = accountRouter.createCaller({
    session: { user: { id: "removed", username: "test_user" } },
    db: {
      user: { findUnique: async ({ select }: { select: Record<string, boolean> }) =>
        select.twoFactorEnabled ? null : { suspendedUntil: null } },
      accountState: { findUnique: async () => null },
      accountDeletion: { findFirst: async () => null },
    },
  } as never);
  await assert.rejects(api.status(), { code: "UNAUTHORIZED" });
});
