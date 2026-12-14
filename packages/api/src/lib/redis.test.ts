import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeEnvelope, encodeEnvelope, EventDeduper, readRedisUrl } from "./redis";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/redis.test.ts
// (No Redis server is contacted: envelope codec + deduper are pure.)

test("readRedisUrl trims and treats empty as unset", () => {
  assert.equal(readRedisUrl({}), null);
  assert.equal(readRedisUrl({ REDIS_URL: "  " }), null);
  assert.equal(readRedisUrl({ REDIS_URL: " redis://localhost:6379 " }), "redis://localhost:6379");
});

test("envelope round-trips", () => {
  const envelope = {
    id: "e1",
    origin: "instance-a",
    userIds: ["u1", "u2"],
    event: { type: "message", conversationId: "c1" },
  };
  assert.deepEqual(decodeEnvelope(encodeEnvelope(envelope)), envelope);
});

test("malformed envelopes decode to null", () => {
  assert.equal(decodeEnvelope("not json"), null);
  assert.equal(decodeEnvelope("{}"), null);
  assert.equal(decodeEnvelope(JSON.stringify({ id: 1, origin: "a", userIds: [], event: {} })), null);
  assert.equal(
    decodeEnvelope(JSON.stringify({ id: "e", origin: "a", userIds: [1], event: {} })),
    null,
  );
  assert.equal(
    decodeEnvelope(JSON.stringify({ id: "e", origin: "a", userIds: [], event: null })),
    null,
  );
});

test("deduper delivers each id once within the TTL", () => {
  const deduper = new EventDeduper(1000, 10);
  assert.equal(deduper.check("a", 0), true);
  assert.equal(deduper.check("a", 500), false);
  assert.equal(deduper.check("b", 500), true);
  assert.equal(deduper.check("a", 1500), true);
});

test("deduper stays bounded", () => {
  const deduper = new EventDeduper(60_000, 3);
  for (let i = 0; i < 20; i += 1) deduper.check(`id-${i}`, i);
  // Oldest entries were evicted, so a repeat is delivered again.
  assert.equal(deduper.check("id-0", 100), true);
  assert.equal(deduper.check("id-19", 100), false);
});
