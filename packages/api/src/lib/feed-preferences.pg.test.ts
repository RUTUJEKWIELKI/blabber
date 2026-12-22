import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import type { Context } from "../context";
import { feedPreferencesRouter } from "../routers/feed-preferences";
import { readFeedPreferences } from "./feed-preferences";

test("local PostgreSQL: private preference writes race safely, reset and follow account deletion", {
  skip: process.env.RUN_FOR_YOU_PG !== "1",
}, async (t) => {
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const old = process.env.FOR_YOU_PREVIEW;
  process.env.FOR_YOU_PREVIEW = "true";
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const viewerId = randomUUID();
  const other = randomUUID();
  t.after(async () => {
    if (old === undefined) delete process.env.FOR_YOU_PREVIEW;
    else process.env.FOR_YOU_PREVIEW = old;
    try {
      await db.user.deleteMany({ where: { id: { in: [viewerId, other] } } });
    } finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: [viewerId, other].map(id => ({ id, name: "Reader", email: id + "@example.test" })) });
  const caller = feedPreferencesRouter.createCaller({ db, session: { user: { username: "fixture_user", id: viewerId } } as Context["session"] });
  const { preferences: initial } = await caller.read({ viewerId });
  assert.deepEqual(initial, { revision: "none", more: [], less: [], languages: [] });
  assert.equal(await db.feedPreference.count({ where: { userId: viewerId } }), 0);
  const write = () => caller.save({ viewerId, preferences: { ...initial, languages: ["de"], more: ["coding"] } });
  const race = await Promise.allSettled([write(), write()]);
  assert.equal(race.filter(x => x.status === "fulfilled").length, 1);
  const saved = await readFeedPreferences(db, viewerId);
  assert.deepEqual(saved.more, ["coding"]);
  assert.deepEqual(saved.languages, ["de"]);
  assert.deepEqual(await readFeedPreferences(db, other), initial);
  const reset = await caller.save({ viewerId, preferences: { ...initial, revision: saved.revision } });
  assert.notEqual(reset.revision, saved.revision);
  assert.deepEqual(await readFeedPreferences(db, viewerId), { ...initial, revision: reset.revision });
  await assert.rejects(caller.save({ viewerId, preferences: saved }), { code: "CONFLICT" });
  await assert.rejects(write(), { code: "CONFLICT" });
  await db.user.delete({ where: { id: viewerId } });
  assert.equal(await db.feedPreference.count({ where: { userId: viewerId } }), 0);
});
