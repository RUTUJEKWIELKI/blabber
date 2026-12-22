import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { accountRouter } from "./account";

test("account settings and deletion requests stay consistent under concurrent writes", {
  skip: process.env.RUN_ACCOUNT_PG !== "1",
}, async (t) => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");

  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const userId = randomUUID();
  const currentId = randomUUID();
  // Fresh session: deactivate/requestDeletion require step-up.
  const session = { user: { username: "fixture_user", id: userId }, session: { id: currentId, createdAt: new Date() } };
  const api = accountRouter.createCaller({ db, session: session as never });
  const pending = { userId, cancelledAt: null, completedAt: null };
  t.after(async () => {
    try {
      const rows = await db.accountDeletion.findMany({ where: { userId } });
      await db.job.deleteMany({ where: { dedupeKey: { in: rows.map(row => "account-delete:" + row.id) } } });
      await db.accountDeletion.deleteMany({ where: { userId } });
      await db.accountState.deleteMany({ where: { userId } });
      await db.user.deleteMany({ where: { id: userId } });
    } finally { await db.$disconnect(); }
  });

  await db.user.create({ data: { id: userId, name: "Synthetic", email: userId + "@example.test" } });
  await db.session.createMany({ data: [currentId, randomUUID()].map((id, index) => ({
    id, userId, token: randomUUID(), expiresAt: new Date(Date.now() + (index ? -60_000 : 60_000)),
  })) });

  await t.test("independent field visibility edits are preserved on first write", async () => {
    await Promise.all([
      api.setFieldVisibility({ field: "website", visibility: "onlyMe" }),
      api.setFieldVisibility({ field: "birthday", visibility: "followers" }),
      api.setFieldVisibility({ field: "location", visibility: "onlyMe" }),
    ]);
    assert.deepEqual((await api.status()).fieldVisibility, {
      website: "onlyMe", birthday: "followers", location: "onlyMe",
    });
  });

  await t.test("concurrent retries share one grace period and one job", async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () =>
      api.requestDeletion({ confirm: "DELETE" })));
    assert.equal(results.filter(result => !result.alreadyRequested).length, 1);
    assert.equal(new Set(results.map(result => result.deleteAfter)).size, 1);
    assert.equal(await db.accountDeletion.count({ where: pending }), 1);
    const row = await db.accountDeletion.findFirstOrThrow({ where: pending });
    assert.equal(await db.job.count({ where: { dedupeKey: "account-delete:" + row.id } }), 1);
    assert.equal((await api.status()).deletion.status, "grace");
  });

  await t.test("one cancellation covers duplicate pending requests from older versions", async () => {
    await db.accountDeletion.create({ data: { userId, deleteAfter: new Date(Date.now() + 60_000) } });
    const results = await Promise.all([api.cancelDeletion(), api.cancelDeletion()]);
    assert.equal(results.filter(result => result.cancelled).length, 1);
    assert.equal(await db.accountDeletion.count({ where: pending }), 0);
    assert.equal((await api.status()).deletion.status, "cancelled");
    assert.equal((await api.requestDeletion({ confirm: "DELETE" })).alreadyRequested, false);
    assert.equal(await db.accountDeletion.count({ where: pending }), 1);
    assert.equal((await api.cancelDeletion()).cancelled, true);
  });

  await t.test("a cancelled legacy retry wins a timestamp tie; a new request gets a fresh grace period", async () => {
    const requestedAt = new Date(Date.now() + 1_000);
    const deleteAfter = new Date(Date.now() + 60_000);
    await db.accountDeletion.createMany({ data: [
      { id: "a" + randomUUID(), userId, requestedAt, deleteAfter, cancelledAt: requestedAt },
      { id: "z" + randomUUID(), userId, requestedAt, deleteAfter },
    ] });
    assert.equal((await api.status()).deletion.status, "cancelled");
    const result = await api.requestDeletion({ confirm: "DELETE" });
    assert.equal(result.alreadyRequested, false);
    assert.ok(new Date(result.deleteAfter) > deleteAfter);
    assert.equal(await db.accountDeletion.count({ where: pending }), 1);
    assert.equal((await api.status()).deletion.status, "grace");
    assert.equal((await api.cancelDeletion()).cancelled, true);
  });

  await t.test("deactivation rolls back if session revocation fails", async () => {
    const failing = db.$extends({
      query: { session: { async deleteMany() { throw new Error("Session store unavailable"); } } },
    });
    const fault = accountRouter.createCaller({ db: failing, session } as never);
    await assert.rejects(fault.deactivate(), /Session store unavailable/);
    assert.equal((await api.status()).deactivatedAt, null);
    assert.equal(await db.session.count({ where: { userId } }), 2);
    const devices = await api.sessions();
    assert.equal(devices.length, 1, "do not present expired sessions as signed-in devices");
    assert.equal(devices[0]?.current, true);
    assert.equal((await api.deactivate()).deactivated, true);
    assert.ok((await db.accountState.findUnique({ where: { userId } }))?.deactivatedAt);
    assert.equal(await db.session.count({ where: { userId } }), 0);
  });
});
