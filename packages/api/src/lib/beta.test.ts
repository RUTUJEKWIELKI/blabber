import assert from "node:assert/strict";
import { test } from "node:test";

import {
  RateLimiter,
  checkInvite,
  cleanFeedbackMessage,
  cleanPagePath,
  clientErrorKey,
  createInvite,
  generateInviteCode,
  inviteState,
  isBetaInviteOnly,
  isEmailShape,
  isInviteCodeShape,
  normalizeInviteCode,
  redeemInvite,
  remainingUses,
  sanitizeClientError,
} from "./beta";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/beta.test.ts

test("isBetaInviteOnly only on explicit true values", () => {
  assert.equal(isBetaInviteOnly({ BETA_INVITE_ONLY: "true" }), true);
  assert.equal(isBetaInviteOnly({ BETA_INVITE_ONLY: " TRUE " }), true);
  assert.equal(isBetaInviteOnly({ BETA_INVITE_ONLY: "1" }), true);
  assert.equal(isBetaInviteOnly({ BETA_INVITE_ONLY: "false" }), false);
  assert.equal(isBetaInviteOnly({}), false);
});

test("invite codes: shape, normalization, deterministic generation", () => {
  let i = 0;
  const seq = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  const code = generateInviteCode(() => seq[i++ % seq.length]!);
  assert.match(code, /^BETA-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(isInviteCodeShape(code.toLowerCase()), true);
  assert.equal(normalizeInviteCode(` ${code.toLowerCase()} `), code);
  assert.equal(isInviteCodeShape("BETA-123"), false);
  assert.equal(isInviteCodeShape("hello"), false);
  assert.equal(isInviteCodeShape(null), false);
  // No ambiguous glyphs in generated codes.
  for (let n = 0; n < 200; n += 1) assert.doesNotMatch(generateInviteCode(), /[01ILO]/);
});

test("inviteState covers revoked/expired/exhausted/active/not_found", () => {
  const now = new Date("2026-12-16T00:00:00Z");
  const base = { id: "1", code: "BETA-AAAAA-AAAAA", maxUses: 2, usedCount: 1 };
  assert.equal(inviteState(null, now), "not_found");
  assert.equal(inviteState(base, now), "active");
  assert.equal(inviteState({ ...base, revokedAt: now }, now), "revoked");
  assert.equal(inviteState({ ...base, expiresAt: new Date(now.getTime() - 1) }, now), "expired");
  assert.equal(inviteState({ ...base, usedCount: 2 }, now), "exhausted");
  assert.equal(remainingUses(base), 1);
  assert.equal(remainingUses({ maxUses: 1, usedCount: 5 }), 0);
});

test("email + feedback + page path cleaning", () => {
  assert.equal(isEmailShape(" Ola@Example.com "), true);
  assert.equal(isEmailShape("not-an-email"), false);
  assert.equal(cleanFeedbackMessage("  hi  "), "hi");
  assert.equal(cleanPagePath("/home?token=secret#x"), "/home");
  assert.equal(cleanPagePath("https://evil.example/home"), null);
  assert.equal(cleanPagePath(null), null);
});

test("sanitizeClientError redacts credentials and truncates", () => {
  const out = sanitizeClientError({
    message: "failed /cb?token=abc123 Bearer xyz.123",
    stack: "s".repeat(9000),
    path: "/home?code=secret",
  });
  assert.doesNotMatch(out.message, /abc123|xyz\.123/);
  assert.equal(out.stack?.length, 8000);
  assert.equal(out.path, "/home");
  assert.equal(clientErrorKey({ message: " boom ", path: "/a?x=1" }), "/a::boom");
});

test("RateLimiter allows up to the limit per window", () => {
  const limiter = new RateLimiter(2, 1000);
  assert.equal(limiter.allow("k", 0), true);
  assert.equal(limiter.allow("k", 10), true);
  assert.equal(limiter.allow("k", 20), false);
  assert.equal(limiter.allow("other", 20), true);
  assert.equal(limiter.allow("k", 1001), true);
});

/* Fake DB for redemption flow. */
function fakeDb() {
  const invite = {
    id: "inv1",
    code: "BETA-AAAAA-BBBBB",
    label: null,
    maxUses: 1,
    usedCount: 0,
    expiresAt: null,
    revokedAt: null,
    createdAt: new Date(),
  };
  const redemptions: any[] = [];
  const badges: any[] = [];
  const waitlist = [{ email: "ola@example.com", status: "invited" }];
  return {
    invite,
    redemptions,
    badges,
    waitlist,
    betaInvite: {
      findUnique: async ({ where }: any) => (where.code === invite.code ? { ...invite } : null),
      updateMany: async ({ data }: any) => {
        if (invite.usedCount >= invite.maxUses || invite.revokedAt) return { count: 0 };
        invite.usedCount += data.usedCount.increment;
        return { count: 1 };
      },
      update: async ({ data }: any) => {
        invite.usedCount += data.usedCount.decrement ?? 0;
        return { ...invite };
      },
      create: async ({ data }: any) => ({ id: "inv2", usedCount: 0, createdAt: new Date(), ...data }),
    },
    betaInviteRedemption: {
      findUnique: async ({ where }: any) => redemptions.find((r) => r.userId === where.userId) ?? null,
      create: async ({ data }: any) => {
        if (redemptions.some((r) => r.userId === data.userId)) throw new Error("unique");
        redemptions.push(data);
        return data;
      },
    },
    badge: { upsert: async () => ({ id: "badge1" }) },
    userBadge: {
      upsert: async ({ create }: any) => {
        badges.push(create);
        return create;
      },
    },
    betaWaitlist: {
      updateMany: async ({ where, data }: any) => {
        for (const row of waitlist) if (row.email === where.email) row.status = data.status;
        return { count: 1 };
      },
    },
  };
}

test("redeemInvite claims a use, badges, joins waitlist, then exhausts", async () => {
  const db = fakeDb();
  assert.deepEqual(await checkInvite(db as never, "beta-aaaaa-bbbbb"), { state: "active", valid: true });

  const first = await redeemInvite(db as never, {
    code: "BETA-AAAAA-BBBBB",
    userId: "u1",
    email: "Ola@Example.com",
  });
  assert.deepEqual(first, { ok: true, alreadyRedeemed: false });
  assert.equal(db.invite.usedCount, 1);
  assert.equal(db.badges.length, 1);
  assert.equal(db.waitlist[0]!.status, "joined");

  // Same user again: idempotent, no extra use consumed.
  assert.deepEqual(
    await redeemInvite(db as never, { code: "BETA-AAAAA-BBBBB", userId: "u1" }),
    { ok: true, alreadyRedeemed: true },
  );
  assert.equal(db.invite.usedCount, 1);

  // Another user: exhausted.
  assert.deepEqual(
    await redeemInvite(db as never, { code: "BETA-AAAAA-BBBBB", userId: "u2" }),
    { ok: false, state: "exhausted" },
  );
  assert.deepEqual(
    await redeemInvite(db as never, { code: "BETA-CCCCC-DDDDD", userId: "u3" }),
    { ok: false, state: "not_found" },
  );
});

test("createInvite mints a shaped code", async () => {
  const db = fakeDb();
  const invite = await createInvite(db as never, { maxUses: 5, label: "press" });
  assert.equal(isInviteCodeShape(invite.code), true);
  assert.equal(invite.maxUses, 5);
});
