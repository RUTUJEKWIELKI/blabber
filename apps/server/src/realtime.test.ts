import assert from "node:assert/strict";
import test from "node:test";

import { publish, subscriberCount } from "@blabber/api/lib/realtime";
import cors from "@fastify/cors";
import Fastify from "fastify";

import { registerRealtimeRoutes } from "./realtime";

const origin = "https://app.example.test";

async function frame(reader: ReadableStreamDefaultReader<Uint8Array>, until: string) {
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes(until)) {
    const next = await reader.read();
    assert.equal(next.done, false);
    text += decoder.decode(next.value, { stream: true });
  }
  return text;
}

test("chat SSE sends credentialed headers, delivers user-scoped events and releases listeners", {
  timeout: 8000,
}, async (t) => {
  const app = Fastify({ logger: false, forceCloseConnections: true });
  await app.register(cors, { origin, credentials: true });
  const user = "sse-test-user";
  const scope = "fixture_session=active";
  const realtime = registerRealtimeRoutes(app, async (request) =>
    request.headers.cookie === scope ? user : null);
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const signal = AbortSignal.timeout(6000);
  t.after(async () => { realtime.closeAll(); await app.close(); });

  const absent = await fetch(base + "/events", { headers: { origin }, signal });
  assert.equal(absent.status, 401);
  assert.equal(subscriberCount(user), 0);
  await absent.arrayBuffer();

  const stream = await fetch(base + "/api/events", { headers: { origin, cookie: scope }, signal });
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get("access-control-allow-origin"), origin);
  assert.equal(stream.headers.get("access-control-allow-credentials"), "true");
  assert.match(stream.headers.get("content-type") ?? "", /^text\/event-stream/);
  assert.equal(stream.headers.get("x-accel-buffering"), "no");
  const reader = stream.body!.getReader();
  await frame(reader, ":ok\n\n");
  assert.equal(realtime.connectionCount(), 1);
  assert.equal(subscriberCount(user), 1);

  publish(["other-fixture-user"], { type: "typing", conversationId: "other-thread" });
  publish([user], { type: "message", conversationId: "fixture-thread" });
  const actual = await frame(reader, "fixture-thread");
  assert.match(actual, /event: message/);
  assert.doesNotMatch(actual, /other-thread/);

  realtime.closeAll();
  const end = await reader.read();
  assert.equal(end.done, true);
  assert.equal(realtime.connectionCount(), 0);
  assert.equal(subscriberCount(user), 0);
});

test("SSE reconnect leaves one live subscription after the first transport closes", {
  timeout: 8000,
}, async (t) => {
  const app = Fastify({ logger: false, forceCloseConnections: true });
  const user = "sse-reconnect-test-user";
  const realtime = registerRealtimeRoutes(app, async () => user);
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => { realtime.closeAll(); await app.close(); });

  const controller = new AbortController();
  const old = await fetch(base + "/events", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]) });
  await frame(old.body!.getReader(), ":ok\n\n");
  assert.equal(subscriberCount(user), 1);
  controller.abort();
  for (let attempt = 0; attempt < 30 && subscriberCount(user); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(subscriberCount(user), 0);
  assert.equal(realtime.connectionCount(), 0);

  const resumed = await fetch(base + "/events", { signal: AbortSignal.timeout(6000) });
  const reader = resumed.body!.getReader();
  await frame(reader, ":ok\n\n");
  assert.equal(subscriberCount(user), 1);
  publish([user], { type: "read", conversationId: "resumed-thread" });
  assert.match(await frame(reader, "resumed-thread"), /event: read/);
});
