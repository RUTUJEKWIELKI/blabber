import assert from "node:assert/strict";
import { test } from "node:test";
import Redis from "ioredis";

import { createRedisBus, decodeEnvelope, encodeEnvelope, EventDeduper, readRedisUrl, type RealtimeEnvelope } from "./redis";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/redis.test.ts
// No Redis server is contacted; the bus test drives the real client event interface.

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

test("an initially unavailable subscriber subscribes once per ready socket and detaches on close", async (t) => {
  const clients: Redis[] = [];
  t.mock.method(Redis.prototype, "connect", async function (this: Redis) {
    clients.push(this);
    throw new Error("Initial connection failed");
  });
  const calls: string[] = [];
  t.mock.method(Redis.prototype, "subscribe", async (channel: string) => {
    calls.push(channel);
    return 1;
  });
  const delivered: RealtimeEnvelope[] = [];
  const bus = createRedisBus({
    url: "redis://127.0.0.1:6379", channel: "isolated-test",
    onEnvelope: (envelope) => delivered.push(envelope), log: () => undefined,
  });
  t.after(() => bus.close());
  await Promise.resolve();
  const sub = clients.find(client => client.listenerCount("message") > 0)!;
  assert.ok(sub);
  assert.equal(sub.options.autoResubscribe, false);
  assert.equal(sub.options.autoResendUnfulfilledCommands, false);
  assert.deepEqual(calls, []);
  for (const id of ["after-startup", "after-disconnect"]) {
    sub.emit("ready");
    assert.equal(sub.listenerCount("message"), 1);
    const envelope = { id, origin: "remote", userIds: ["recipient"], event: { type: "read" } };
    sub.emit("message", "another-channel", encodeEnvelope(envelope));
    sub.emit("message", "isolated-test", encodeEnvelope({ ...envelope, origin: bus.origin }));
    sub.emit("message", "isolated-test", encodeEnvelope(envelope));
    sub.emit("close");
  }
  assert.deepEqual(calls, ["isolated-test", "isolated-test"]);
  assert.deepEqual(delivered.map(e => e.id), ["after-startup", "after-disconnect"]);
  await bus.close();
  assert.equal(sub.listenerCount("ready"), 0);
  assert.equal(sub.listenerCount("message"), 0);
  sub.emit("ready");
  assert.equal(calls.length, 2);
});
