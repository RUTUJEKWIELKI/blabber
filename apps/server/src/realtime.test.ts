import assert from "node:assert/strict";
import test from "node:test";

import { publish, subscriberCount } from "@blabber/api/lib/realtime";
import cors from "@fastify/cors";
import Fastify from "fastify";

import { realtimeLeaseMs, registerRealtimeRoutes } from "./realtime";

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
  assert.match(absent.headers.get("cache-control") ?? "", /private, no-store/);
  assert.equal(subscriberCount(user), 0);
  await absent.arrayBuffer();

  const stream = await fetch(base + "/api/events", { headers: { origin, cookie: scope }, signal });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get("cache-control") ?? "", /private, no-store/);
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

test("stream budgets span both routes, isolate users and release capacity on disconnect", {
  timeout: 8000,
}, async (t) => {
  const app = Fastify({ logger: false, forceCloseConnections: true });
  const realtime = registerRealtimeRoutes(app, async (req) => req.headers.cookie ?? null, { perUser: 1, total: 2 });
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => { realtime.closeAll(); await app.close(); });
  const signal = AbortSignal.timeout(6000);
  const open = (path: string, cookie: string, abort = signal) =>
    fetch(base + path, { headers: { cookie }, signal: abort });

  const first = new AbortController();
  const stream = await open("/api/events", "first", AbortSignal.any([first.signal, signal]));
  await frame(stream.body!.getReader(), ":ok\n\n");
  const duplicate = await open("/events", "first");
  assert.equal(duplicate.status, 429);
  assert.equal(duplicate.headers.get("retry-after"), "15");
  assert.match(duplicate.headers.get("cache-control") ?? "", /no-store/);
  await duplicate.arrayBuffer();
  assert.equal(subscriberCount("first"), 1);

  const other = await open("/events", "second");
  assert.equal(other.status, 200);
  await frame(other.body!.getReader(), ":ok\n\n");
  const busy = await open("/api/events", "third");
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get("retry-after"), "15");
  await busy.arrayBuffer();
  assert.equal(subscriberCount("third"), 0);
  assert.equal(realtime.connectionCount(), 2);

  first.abort();
  for (let n = 0; n < 30 && subscriberCount("first"); n++) await new Promise(resolve => setTimeout(resolve, 10));
  const recovered = await open("/events", "third");
  assert.equal(recovered.status, 200);
  await frame(recovered.body!.getReader(), ":ok\n\n");
  assert.equal(realtime.connectionCount(), 2);
  realtime.closeAll();
  assert.equal(realtime.connectionCount(), 0);
});

test("HEAD never acquires an event subscription", async (t) => {
  const app = Fastify({ logger: false });
  let authCalls = 0;
  const realtime = registerRealtimeRoutes(app, async () => { authCalls++; return "head-user"; });
  t.after(async () => { realtime.closeAll(); await app.close(); });
  for (const url of ["/api/events", "/events"]) {
    assert.equal((await app.inject({ method: "HEAD", url })).statusCode, 404);
  }
  assert.equal(authCalls, 0);
  assert.equal(realtime.connectionCount(), 0);
});

test("a backed-up transport is released without disrupting another subscriber", {
  timeout: 8000,
}, async (t) => {
  const app = Fastify({ logger: false, forceCloseConnections: true });
  let stalled = false;
  app.addHook("onRequest", async (req, reply) => {
    if (req.headers.cookie !== "slow") return;
    // Simulate the transport signalling a full buffer; never flood a socket.
    Object.defineProperties(reply.raw, {
      writableNeedDrain: { get: () => stalled },
      writableLength: { get: () => stalled ? 256 * 1024 : 0 },
    });
  });
  const realtime = registerRealtimeRoutes(app, async (req) => req.headers.cookie ?? null);
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => { realtime.closeAll(); await app.close(); });
  const signal = AbortSignal.timeout(6000);
  const slow = await fetch(base + "/events", { headers: { cookie: "slow" }, signal });
  const normal = await fetch(base + "/events", { headers: { cookie: "normal" }, signal });
  const normalReader = normal.body!.getReader();
  await frame(slow.body!.getReader(), ":ok\n\n");
  await frame(normalReader, ":ok\n\n");
  stalled = true;
  publish(["slow", "normal"], { type: "read", conversationId: "still-working" });
  assert.equal(subscriberCount("slow"), 0);
  assert.equal(realtime.connectionCount(), 1);
  assert.match(await frame(normalReader, "still-working"), /event: read/);
});

test("an open stream expires and neither route accepts the revoked session on reconnect", { timeout: 5000 }, async (t) => {
  const app = Fastify({ logger: false, forceCloseConnections: true });
  let active = true;
  const realtime = registerRealtimeRoutes(app, async (request) =>
    active && request.headers.cookie === "fixture=active" ? "lease-reader" : null,
    { total: 1, perUser: 1, maxLifetimeMs: 125 });
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => { realtime.closeAll(); await app.close(); });
  const options = { headers: { cookie: "fixture=active" }, signal: AbortSignal.timeout(3500) };
  const authorized = await fetch(base + "/events", options);
  assert.equal(authorized.status, 200);
  const reader = authorized.body!.getReader();
  await frame(reader, ":ok");
  active = false;
  assert.equal((await reader.read()).done, true);
  assert.equal(subscriberCount("lease-reader"), 0);
  assert.equal(realtime.connectionCount(), 0);
  for (const route of ["/events", "/api/events"]) {
    const retry = await fetch(base + route, options);
    assert.equal(retry.status, 401);
    await retry.arrayBuffer();
  }
});


test("hosted leases leave deadline margin and count elapsed authentication time", () => {
  assert.equal(realtimeLeaseMs(true), 240_000);
  assert.equal(realtimeLeaseMs(true, 500_000, 10_000), 230_000);
  assert.equal(realtimeLeaseMs(false), 300_000);
  assert.equal(realtimeLeaseMs(true, 125, 25), 100);
  assert.equal(realtimeLeaseMs(true, 125, 126), 0);
  assert.equal(realtimeLeaseMs(true, Number.NaN), 240_000);
});

test("a timed-out session read cannot reserve a late subscription; a later authenticated reconnect works", { timeout: 5000 }, async (t) => {
  const app = Fastify({ logger: false, forceCloseConnections: true });
  let release!: (user: string) => void;
  let stalled = true, reads = 0;
  const realtime = registerRealtimeRoutes(app, async () => { reads++; return stalled
    ? new Promise<string>(resolve => { release = resolve; }) : "fresh-session"; }, { perUser: 1, total: 1, authTimeoutMs: 40, pendingAuthLimit: 1 });
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => { realtime.closeAll(); await app.close(); });
  const response = await fetch(base + "/api/events", { signal: AbortSignal.timeout(2000) });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "15");
  await response.arrayBuffer();
  // The actual read is still unresolved, so aliases share the cap until it settles.
  const suppressed = await fetch(base + "/events", { signal: AbortSignal.timeout(2000) });
  assert.equal(suppressed.status, 503);
  await suppressed.arrayBuffer();
  assert.equal(reads, 1);
  release("late-session");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(realtime.connectionCount(), 0);
  assert.equal(subscriberCount("late-session"), 0);
  stalled = false;
  const next = await fetch(base + "/api/events", { signal: AbortSignal.timeout(2000) });
  assert.equal(next.status, 200);
  assert.equal(reads, 2);
  await frame(next.body!.getReader(), ":ok");
  assert.equal(realtime.connectionCount(), 1);
  assert.equal(subscriberCount("fresh-session"), 1);
});
