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

test("staff without a second factor can read admin.me but cannot use staff powers until enrolment", async () => {
  const user = {
    id: "boss", role: "admin", email: "boss@example.test", emailVerified: true,
    verified: false, suspendedUntil: null, suspensionReason: null, twoFactorEnabled: false,
  };
  const ctx = {
    session: {
      user: { username: "fixture_user", ...user },
      session: { id: "session-boss", createdAt: new Date() },
    },
    db: {
      user: {
        findUnique: async ({ select }: { select: Record<string, boolean> }) =>
          Object.fromEntries(Object.entries(user).filter(([key]) => select[key])),
        count: async () => 1,
        findMany: async () => [],
        aggregate: async () => ({ _count: { image: 0, bannerUrl: 0 } }),
      },
      passkey: { count: async () => 0 },
      post: { count: async () => 0, findMany: async () => [] },
      message: { count: async () => 0, findMany: async () => [] },
      report: { count: async () => 0 },
      conversation: { count: async () => 0 },
      story: { count: async () => 0 },
      event: { count: async () => 0 },
      appeal: { count: async () => 0 },
      postModeration: { count: async () => 0 },
      session: { findMany: async () => [] },
    },
  } as never;
  const admin = adminRouter.createCaller(ctx);
  const me = await admin.me();
  assert.equal(me.isStaff, true);
  assert.equal(me.staffTwoFactorRequired, true);
  await assert.rejects(admin.dashboard(), {
    code: "FORBIDDEN",
    message: "Two-factor authentication required for staff actions",
  });
  // Enrolment (Better Auth/settings, outside the gated procedures)
  // flips the flag; staff powers unlock without any other change.
  user.twoFactorEnabled = true;
  assert.equal((await admin.me()).staffTwoFactorRequired, false);
  const dashboard = await admin.dashboard();
  assert.equal(dashboard.counts.users, 1);
});
