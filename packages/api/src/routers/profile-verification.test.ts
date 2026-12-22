import assert from "node:assert/strict";
import { test } from "node:test";

import { adminRouter } from "./admin";
import { betaRouter } from "./beta";

test("verification requests are private, idempotent and never award a badge", async t => {
  const prior = process.env.REDIS_URL;
  delete process.env.REDIS_URL;
  t.after(() => { if (prior === undefined) delete process.env.REDIS_URL; else process.env.REDIS_URL = prior; });
  type Row = { id: string; userId: string; category: string; message: string; status: string };
  const rows = new Map<string, Row>();
  const user = { id: "verification-owner", username: "verification_owner", verified: false, role: "user", suspendedUntil: null };
  const db = {
    user: { findUnique: async () => user },
    $queryRaw: async (_sql: TemplateStringsArray, value: string) => value === user.id ? [user] : [],
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    feedback: {
      findFirst: async ({ where }: { where: Pick<Row,"id"|"userId"|"category"> }) => {
        const row = rows.get(where.id);
        return row?.userId === where.userId && row?.category === where.category ? row : null;
      },
      createMany: async ({ data: [row], skipDuplicates }: { data: Row[]; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true);
        if (!row || rows.has(row.id)) return { count: 0 };
        rows.set(row.id, { ...row, status: "open" });
        return { count: 1 };
      },
    },
  };
  const owner = betaRouter.createCaller({ db, session: { user } } as never);
  const other = betaRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "someone-else" } } } as never);
  const anon = betaRouter.createCaller({ db, session: null } as never);
  const scope = { userId: user.id };
  assert.deepEqual(await owner.verificationRequestStatus(scope), { status: "none" });
  await assert.rejects(anon.requestVerification(), { code: "UNAUTHORIZED" });
  await assert.rejects(other.verificationRequestStatus(scope), { code: "FORBIDDEN" });
  await assert.rejects(other.requestVerification(scope as never), { code: "BAD_REQUEST" });
  const result = await Promise.all([owner.requestVerification(), owner.requestVerification()]);
  assert.equal(result.filter(item => item.submitted).length, 1);
  assert.equal(rows.size, 1);
  const record = [...rows.values()][0]!;
  assert.equal(record.userId, user.id);
  assert.equal(record.category, "verification");
  assert.equal(record.message, "");
  assert.equal(user.verified, false);
  assert.equal(user.role, "user");
  assert.deepEqual(await owner.verificationRequestStatus(scope), { status: "pending" });
  record.status = "closed";
  assert.deepEqual(await owner.requestVerification(), { submitted: false });
  assert.deepEqual(await owner.verificationRequestStatus(scope), { status: "closed" });
  user.verified = true;
  assert.deepEqual(await owner.requestVerification(), { submitted: false });
});


test("the verification queue is separate from feedback and both decisions require staff permission", async () => {
  const ordinary = { id: "requester", name: "Reader", username: "reader", role: "user", verified: false, createdAt: new Date() };
  const staff = { id: "reviewer", username: "reviewer", role: "admin", suspendedUntil: null, twoFactorEnabled: true };
  let closed = false;
  const audit: string[] = [];
  const db = {
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => where.id === staff.id ? staff : ordinary,
      findMany: async ({ select }: { select: Record<string, boolean> }) => {
        assert.deepEqual(select, { id: true, name: true, username: true });
        return [{ id: ordinary.id, name: ordinary.name, username: ordinary.username }];
      },
      update: async ({ data }: { data: { verified: boolean } }) => {
        assert.deepEqual(Object.keys(data), ["verified"]);
        ordinary.verified = data.verified;
        return ordinary;
      },
    },
    feedback: {
      count: async () => closed ? 0 : 1,
      findMany: async ({ where, select }: { where: Record<string, unknown>; select: Record<string, boolean> }) => {
        assert.deepEqual(where, { category: "verification", status: { not: "closed" }, userId: { not: null } });
        assert.deepEqual(select, { id: true, userId: true });
        return closed ? [] : [{ id: "request", userId: ordinary.id }];
      },
      updateMany: async ({ where, data }: { where: { category: string }; data: { status: string; reviewedById: string } }) => {
        assert.equal(where.category, "verification");
        assert.equal(data.status, "closed");
        assert.equal(data.reviewedById, staff.id);
        const count = closed ? 0 : 1; closed = true; return { count };
      },
    },
    adminAuditLog: {
      create: async ({ data }: { data: { action: string; actorId: string } }) => {
        assert.equal(data.actorId, staff.id); audit.push(data.action);
      },
    },
  };
  const owner = adminRouter.createCaller({ db, session: { user: ordinary } } as never);
  const admin = adminRouter.createCaller({
    db,
    session: { user: staff, session: { id: "session-reviewer", createdAt: new Date() } },
  } as never);
  await assert.rejects(owner.verificationRequests({}), { code: "FORBIDDEN" });
  await assert.rejects(owner.setVerified({ userId: ordinary.id, verified: true }), { code: "FORBIDDEN" });
  await assert.rejects(owner.closeVerificationRequest({ id: "request" }), { code: "FORBIDDEN" });
  assert.deepEqual(await admin.verificationRequests({}), {
    total: 1, items: [{ id: "request", account: { id: ordinary.id, name: ordinary.name, username: ordinary.username } }],
  });
  assert.deepEqual(await admin.closeVerificationRequest({ id: "request" }), { closed: true });
  assert.deepEqual(await admin.closeVerificationRequest({ id: "request" }), { closed: false });
  assert.equal(ordinary.verified, false);
  closed = false;
  await admin.setVerified({ userId: ordinary.id, verified: true });
  assert.equal(ordinary.verified, true);
  assert.equal(ordinary.role, "user");
  assert.deepEqual(await admin.verificationRequests({}), { total: 0, items: [] });
  assert.deepEqual(audit, ["user.verify_request.close", "user.verify"]);
});
