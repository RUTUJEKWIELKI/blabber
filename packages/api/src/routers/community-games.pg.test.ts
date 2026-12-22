import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { createPrismaClient } from "@blabber/db";
import { communityGamesRouter } from "./community-games";

test("curated games: concurrent quota, private submissions, review transitions, blocking and owner removal", {
  skip: process.env.RUN_COMMUNITY_GAMES_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");

  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const alice = randomUUID(), bob = randomUUID(), mod = randomUUID(), ids = [alice, bob, mod];
  // Fresh session: review requires step-up (fresh session or grant) and
  // staff 2FA; the moderator row below enables twoFactorEnabled.
  const caller = (id: string) => communityGamesRouter.createCaller({ db, session: { user: { username: "fixture_user", id }, session: { id: randomUUID(), createdAt: new Date() } } } as never);
  const first = caller(alice), second = caller(bob), reviewer = caller(mod);
  const unique = randomUUID(), url = (i: number) => "https://arcade.itch.io/" + unique + "-" + i;
  const input = (i: number) => ({ title: "Orbit", description: "A quick orbit puzzle", url: url(i) });
  t.after(async () => {
    try {
      await db.accountState.deleteMany({ where: { userId: { in: ids } } });
      await db.accountDeletion.deleteMany({ where: { userId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    }
    finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Synthetic", email: id + "@example.test", role: id === mod ? "moderator" : "user", twoFactorEnabled: id === mod })) });
  const all = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => first.submit(input(i))));
  const ok = all.filter(result => result.status === "fulfilled");
  assert.equal(ok.length, 3);
  assert.ok(all.filter(result => result.status === "rejected").every(result => result.reason.code === "TOO_MANY_REQUESTS"));
  const mine = (await first.mine()).items;
  assert.equal(mine.length, 3);
  assert.ok(mine.every(row => row.status === "pending"));
  assert.equal((await second.mine()).items.length, 0);
  const pending = mine[0]!;
  assert.ok(!("url" in pending), "the submissions endpoint is not a launch endpoint");
  const pendingIndex = all.findIndex(result => result.status === "fulfilled" && result.value.id === pending.id);
  assert.notEqual(pendingIndex, -1);
  const pendingUrl = url(pendingIndex);
  const visible = async () => (await second.list()).items.find(row => row.id === pending.id);
  const prepare = () => second.prepareLaunch({ id: pending.id });
  assert.equal(await visible(), undefined);
  await assert.rejects(prepare, { code: "NOT_FOUND" });
  await assert.rejects(second.withdraw({ id: pending.id }), { code: "CONFLICT" });
  await assert.rejects(second.review({ id: pending.id, decision: "approve" }), { code: "FORBIDDEN" });
  const duplicate = await second.submit({ ...input(1), url: pendingUrl });
  const decisions = await Promise.allSettled(["approve", "approve"].map(() => reviewer.review({ id: pending.id, decision: "approve" })));
  assert.equal(decisions.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(await db.adminAuditLog.count({ where: { targetId: pending.id, action: "communityGame.approve" } }), 1);
  await assert.rejects(reviewer.review({ id: duplicate.id, decision: "approve" }), { code: "CONFLICT" });
  assert.deepEqual(Object.keys((await visible())!).sort(), ["id", "title", "description", "host"].sort());
  assert.deepEqual(await prepare(), { url: pendingUrl, host: "arcade.itch.io" });
  await db.user.update({ where: { id: alice }, data: { isPrivate: true } });
  assert.deepEqual(await prepare(), { url: pendingUrl, host: "arcade.itch.io" }, "catalog publication is an explicit opt-in");
  await db.user.update({ where: { id: alice }, data: { suspendedUntil: new Date(Date.now() + 60_000) } });
  assert.equal(await visible(), undefined);
  await assert.rejects(prepare, { code: "NOT_FOUND" });
  await db.user.update({ where: { id: alice }, data: { suspendedUntil: null } });
  await db.blockedUser.create({ data: { blockerId: bob, blockedId: alice } });
  assert.equal(await visible(), undefined);
  await assert.rejects(prepare, { code: "NOT_FOUND" });
  await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: bob, blockedId: alice } } });
  await db.blockedUser.create({ data: { blockerId: alice, blockedId: bob } });
  assert.equal(await visible(), undefined);
  await assert.rejects(prepare, { code: "NOT_FOUND" });
  await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: alice, blockedId: bob } } });
  assert.ok(await visible());
  await db.accountState.create({ data: { userId: alice, deactivatedAt: new Date() } });
  try {
    assert.equal(await visible(), undefined);
    await assert.rejects(prepare, { code: "NOT_FOUND" });
  } finally { await db.accountState.delete({ where: { userId: alice } }); }
  assert.ok(await visible());
  const deletion = await db.accountDeletion.create({ data: { userId: bob, deleteAfter: new Date(Date.now() + 60_000) } });
  await assert.rejects(prepare, { code: "NOT_FOUND" });
  await db.accountDeletion.delete({ where: { id: deletion.id } });
  assert.deepEqual(await prepare(), { url: pendingUrl, host: "arcade.itch.io" });
  await first.withdraw({ id: pending.id });
  assert.equal(await visible(), undefined);
  await assert.rejects(prepare, { code: "NOT_FOUND" });
  await assert.rejects(reviewer.review({ id: pending.id, decision: "approve" }), { code: "CONFLICT" });
  await reviewer.review({ id: duplicate.id, decision: "approve" });
  assert.deepEqual(await first.prepareLaunch({ id: duplicate.id }), { url: pendingUrl, host: "arcade.itch.io" });
  await reviewer.review({ id: duplicate.id, decision: "remove" });
  await assert.rejects(first.prepareLaunch({ id: duplicate.id }), { code: "NOT_FOUND" });
  await assert.rejects(reviewer.review({ id: duplicate.id, decision: "approve" }), { code: "CONFLICT" });
});
