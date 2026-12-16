import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { rankForYouOffline } from "./for-you-offline";
import { createSnapshotPager, type SnapshotSeed, type SnapshotStore } from "./for-you-snapshot";
import { createLocalForYouRouter } from "./for-you-local";

const invalid = { code: "BAD_REQUEST", message: "Invalid feed cursor" };
const unavailable = { code: "SERVICE_UNAVAILABLE" };
const viewer = "fixture-viewer-id";

function fixture(total = 44) {
  const values = new Map<string, string>();
  let now = 1_000;
  let reads = 0;
  let writes = 0;
  let rankings = 0;
  const store: SnapshotStore = {
    get: async (key) => { reads++; return values.get(key) ?? null; },
    set: async (key, value, expiry, ttl, mode) => {
      writes++;
      assert.equal(expiry, "PX");
      assert.equal(ttl, 600_000);
      assert.equal(mode, "NX");
      if (values.has(key)) return null;
      values.set(key, value);
      return "OK";
    },
  };
  const secret = randomBytes(32);
  const pager = () => createSnapshotPager(store, secret, () => now);
  const ids = Array.from({ length: total }, (_, index) => "private-post-id-" + index);
  const rank = async (): Promise<SnapshotSeed> => {
    rankings++;
    return {
      ranked: ids.map((id) => ({ id, sources: ["graph"], score: 0.5, explorationSlot: false })),
      direct: new Set(ids), publicDiscovery: new Set(), revision: "opaque-preference-revision",
    };
  };
  const denied = new Set<string>();
  const load = (cursor?: string | null, reader = viewer) => pager()(reader, cursor, rank, async (rows, revision) => {
    assert.equal(revision, "opaque-preference-revision");
    // Delivery order is not reliable and it must never be able to add an ID.
    return [{ id: "injected" }, ...rows.filter(({ id }) => !denied.has(id)).reverse().map(({ id }) => ({ id }))];
  });
  return { load, ids, store, secret, values, rank, denied, stats: () => ({ reads, writes, rankings }), advance: (ms: number) => { now += ms; } };
}

test("immutable, viewer-bound pages survive a new pager instance and skip a revoked whole window", async () => {
  const f = fixture();
  const first = await f.load();
  assert.deepEqual(first.items.map(({ id }) => id), f.ids.slice(0, 20));
  assert.ok(first.nextCursor?.startsWith("fy1."));
  for (const encoded of [first.nextCursor, ...f.values.keys(), ...f.values.values()]) {
    assert.doesNotMatch(encoded!, /fixture-viewer|private-post|graph|opaque-preference/);
  }
  const expected = f.ids.slice(40);
  f.ids.slice(20, 40).forEach((id) => f.denied.add(id));
  f.ids.reverse();
  const empty = await f.load(first.nextCursor);
  assert.deepEqual(empty.items, []);
  assert.ok(empty.nextCursor);
  const last = await f.load(empty.nextCursor);
  assert.deepEqual(last.items.map(({ id }) => id), expected);
  assert.equal(last.nextCursor, null);
  f.denied.add(expected[0]!);
  const retry = await f.load(empty.nextCursor);
  assert.deepEqual(retry.items.map(({ id }) => id), expected.slice(1));
  assert.deepEqual(f.stats(), { reads: 3, writes: 1, rankings: 1 });
});

test("wrong reader, rotation, legacy/tampered cursors, expiry and eviction never restart ranking", async () => {
  const f = fixture();
  const cursor = (await f.load()).nextCursor!;
  for (const value of ["", "legacy", "v1.fake", "fy1.", cursor + "=", cursor.slice(0, -1) + (cursor.endsWith("A") ? "Q" : "A"), "fy1." + "a".repeat(300)]) {
    await assert.rejects(f.load(value), invalid);
  }
  await assert.rejects(f.load(cursor, "other-reader"), invalid);
  await assert.rejects(createSnapshotPager(f.store, randomBytes(32))(viewer, cursor, f.rank, async () => []), invalid);
  assert.equal(f.stats().reads, 0, "reject untrusted cursors before consulting the cache");
  f.advance(599_999);
  assert.ok((await f.load(cursor)).nextCursor);
  f.advance(1);
  await assert.rejects(f.load(cursor), invalid);
  f.values.clear();
  await assert.rejects(f.load(cursor), invalid);
  assert.equal(f.stats().rankings, 1);
});

test("cache corruption, replay across sessions, outages and authorization errors fail closed", async () => {
  const f = fixture();
  const first = (await f.load()).nextCursor!;
  await f.load();
  const [a, b] = f.values.keys();
  f.values.set(a!, f.values.get(b!)!);
  await assert.rejects(f.load(first), invalid);
  f.values.set(a!, "corrupt");
  await assert.rejects(f.load(first), invalid);
  f.store.get = async () => { throw new Error("offline"); };
  await assert.rejects(f.load(first), unavailable);
  f.store.get = () => new Promise(() => {});
  await assert.rejects(f.load(first), unavailable);
  f.store.set = async () => null;
  await assert.rejects(f.load(), unavailable);
  await assert.rejects(createSnapshotPager(f.store, f.secret)(viewer, null, f.rank,
    async () => { throw new Error("policy unavailable"); }), /policy unavailable/);
  assert.equal(f.stats().rankings, 4, "only new sessions calculate a rank");
});

test("one complete window needs no cache and invalid duplicate positions cannot be paged", async () => {
  for (const count of [0, 1, 20]) {
    const f = fixture(count);
    const result = await f.load();
    assert.equal(result.items.length, count);
    assert.equal(result.nextCursor, null);
    assert.deepEqual(f.stats(), { reads: 0, writes: 0, rankings: 1 });
  }
  const f = fixture();
  f.ids[1] = f.ids[0]!;
  await assert.rejects(f.load(), invalid);
});

test("the rehearsal cannot be constructed without all local-only guards", () => {
  const f = fixture();
  const env = { ...process.env };
  try {
    const local = {
      NODE_ENV: "test", CI: "true", RUN_FOR_YOU_PG: "1",
      DATABASE_URL: "postgresql://blabber@127.0.0.1:5432/blabber_test?schema=public",
    };
    for (const change of [
      { NODE_ENV: "production" }, { CI: "" }, { RUN_FOR_YOU_PG: "" },
      { DATABASE_URL: "postgresql://blabber@remote.invalid/blabber_test" },
      { DATABASE_URL: "postgresql://blabber@localhost/live" },
      { DATABASE_URL: "postgresql://blabber@localhost/blabber_test?host=remote.invalid" },
    ]) {
      Object.assign(process.env, local, change);
      assert.throws(() => createLocalForYouRouter(f.store, f.secret), { code: "FORBIDDEN" });
    }
  } finally {
    for (const key of ["NODE_ENV", "CI", "RUN_FOR_YOU_PG", "DATABASE_URL"]) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  }
});

test("preference adjustments are finite, capped and do not mine private graph posts", () => {
  function score(preferenceDelta: number, discovery = true) {
    return rankForYouOffline({
      asOfMs: 1, pools: { graph: ["a"], interests: [], fresh: [], underexposed: [] },
      eligible: new Map([["a", {
        authorId: "writer", publishedAtMs: 1, topic: null, interest: 0, relationship: 0, usefulEngagedPeople: 0, preferenceDelta,
      }]]),
      publicDiscovery: new Set(discovery ? ["a"] : []),
    })[0]!.score;
  }
  assert.equal(score(123), 0.20 + 0.10);
  assert.equal(score(-123), 0.10);
  assert.equal(score(Number.NaN), 0.20);
  assert.equal(score(0.10, false), 0.20);
});
