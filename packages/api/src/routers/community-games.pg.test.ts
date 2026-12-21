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
  const caller = (id: string) => communityGamesRouter.createCaller({ db, session: { user: { id } } } as never);
  const first = caller(alice), second = caller(bob), reviewer = caller(mod);
  const unique = randomUUID(), url = (i: number) => "https://arcade.itch.io/" + unique + "-" + i;
  const input = (i: number) => ({ title: "Orbit", description: "A quick orbit puzzle", url: url(i) });
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: ids } } }); }
    finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Synthetic", email: id + "@example.test", role: id === mod ? "moderator" : "user" })) });
  const all = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => first.submit(input(i))));
  const ok = all.filter(result => result.status === "fulfilled");
  assert.equal(ok.length, 3);
  assert.ok(all.filter(result => result.status === "rejected").every(result => result.reason.code === "TOO_MANY_REQUESTS"));
  const mine = (await first.mine()).items;
  assert.equal(mine.length, 3);
  assert.ok(mine.every(row => row.status === "pending"));
  assert.equal((await second.mine()).items.length, 0);
  const pending = mine[0]!;
  const visible = async () => (await second.list()).items.find(row => row.id === pending.id);
  assert.equal(await visible(), undefined);
  await assert.rejects(second.withdraw({ id: pending.id }), { code: "CONFLICT" });
  await assert.rejects(second.review({ id: pending.id, decision: "approve" }), { code: "FORBIDDEN" });
  const duplicate = await second.submit({ ...input(1), url: pending.url });
  const decisions = await Promise.allSettled(["approve", "approve"].map(() => reviewer.review({ id: pending.id, decision: "approve" })));
  assert.equal(decisions.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(await db.adminAuditLog.count({ where: { targetId: pending.id, action: "communityGame.approve" } }), 1);
  await assert.rejects(reviewer.review({ id: duplicate.id, decision: "approve" }), { code: "CONFLICT" });
  assert.deepEqual(Object.keys((await visible())!).sort(), ["id", "title", "description", "url", "host"].sort());
  await db.blockedUser.create({ data: { blockerId: bob, blockedId: alice } });
  assert.equal(await visible(), undefined);
  await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: bob, blockedId: alice } } });
  await db.blockedUser.create({ data: { blockerId: alice, blockedId: bob } });
  assert.equal(await visible(), undefined);
  await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: alice, blockedId: bob } } });
  assert.ok(await visible());
  await db.accountState.create({ data: { userId: alice, deactivatedAt: new Date() } });
  try { assert.equal(await visible(), undefined); }
  finally { await db.accountState.delete({ where: { userId: alice } }); }
  assert.ok(await visible());
  await first.withdraw({ id: pending.id });
  assert.equal(await visible(), undefined);
  await assert.rejects(reviewer.review({ id: pending.id, decision: "approve" }), { code: "CONFLICT" });
  await reviewer.review({ id: duplicate.id, decision: "approve" });
  await reviewer.review({ id: duplicate.id, decision: "remove" });
  await assert.rejects(reviewer.review({ id: duplicate.id, decision: "approve" }), { code: "CONFLICT" });
});
