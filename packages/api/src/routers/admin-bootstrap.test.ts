import assert from "node:assert/strict";
import { test } from "node:test";

import { adminRouter } from "./admin";
import { betaRouter } from "./beta";
import { monitoringRouter } from "./monitoring";

test("staff endpoints authorize against current email verification, not session claims or profile badges", async (t) => {
  const email = "owner@example.test";
  const old = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = email;
  t.after(() => {
    if (old === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = old;
  });
  const user = { id: "owner", role: "user", email, emailVerified: false, verified: true, suspendedUntil: null };
  const ctx = {
    session: { user: { username: "fixture_user", ...user, emailVerified: true } },
    db: {
      user: {
        findUnique: async ({ select }: { select: Record<string, boolean> }) =>
          Object.fromEntries(Object.entries(user).filter(([key]) => select[key])),
      },
    },
  } as never;
  const admin = adminRouter.createCaller(ctx);
  assert.equal((await admin.me()).role, "user");
  await assert.rejects(admin.dashboard(), { code: "FORBIDDEN" });
  await assert.rejects(betaRouter.createCaller(ctx).adminStats(), { code: "FORBIDDEN" });
  await assert.rejects(monitoringRouter.createCaller(ctx).overview(), { code: "FORBIDDEN" });
  user.emailVerified = true;
  const me = await admin.me();
  assert.equal(me.role, "admin");
  assert.equal(me.storedRole, "user");
  user.emailVerified = false;
  assert.equal((await admin.me()).role, "user");
});
