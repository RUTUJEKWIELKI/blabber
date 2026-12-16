import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";

import {
  appendObservation,
  assertHistory,
  healthUrl,
  observeHealth,
  serviceIds,
} from "./status-history.mjs";

const at = Date.parse("2026-12-16T18:01:00.000Z");
const healthy = {
  status: "ok",
  db: "ok",
  timestamp: new Date(at).toISOString(),
  services: { database: "ok", redis: "not_configured", storage: "ok", jobs: "ok" },
};
const unavailable = {
  status: "degraded",
  code: "DB_UNAVAILABLE",
  db: "error",
  timestamp: healthy.timestamp,
  services: { database: "error", redis: "not_configured", storage: "ok", jobs: "error" },
};
const json = (body, status = 200) => Response.json(body, { status });
const observe = (response) => observeHealth({
  request: async () => response,
  now: () => at,
  monotonic: () => 10,
});
const report = await observe(json(healthy));
const unknown = Object.fromEntries(serviceIds.map(id => [id, "unknown"]));

test("reads only the public snapshot and treats optional services as not applicable", async () => {
  const result = await observe(json({
    ...healthy,
    uptime: 99,
    extra: "unused",
    services: { ...healthy.services, jobsPending: 42, credentials: "unused" },
  }));
  assert.deepEqual(result, {
    services: { api: "ok", database: "ok", redis: "notConfigured", storage: "ok", jobs: "ok" },
    latencyMs: 0,
  });
});

test("valid HTTP 503 distinguishes the responding API from degraded services", async () => {
  const result = await observe(json(unavailable, 503));
  assert.deepEqual(result.services, {
    api: "ok", database: "error", redis: "notConfigured", storage: "ok", jobs: "error",
  });
  assert.equal(result.latencyMs, 0);
});

test("only an observed HTTP 5xx without valid health data marks the public endpoint as failed", async () => {
  const result = await observe(new Response("<h1>Gateway unavailable</h1>", { status: 502 }));
  assert.deepEqual(result, { services: { ...unknown, api: "error" }, latencyMs: null });
});

test("missed, oversized, malformed and stale observations are unknown, never healthy", async () => {
  const cases = [
    new Response("too many attempts", { status: 429 }),
    new Response("<h1>Maintenance</h1>"),
    json({ ...healthy, timestamp: new Date(at - 121_000).toISOString() }),
    json({ ...healthy, timestamp: new Date(at + 61_000).toISOString() }),
    json({ ...healthy, extra: "x".repeat(16_384) }),
    json({ ...healthy, services: { ...healthy.services, storage: "error" } }),
    json(unavailable),
  ];
  for (const response of cases) assert.deepEqual(await observe(response), { services: unknown, latencyMs: null });
  const result = await observeHealth({
    request: async () => { throw new Error("transport details"); },
    now: () => at,
  });
  assert.deepEqual(result, { services: unknown, latencyMs: null });
});

test("a missing optional field stays unknown instead of being called healthy", async () => {
  const copy = structuredClone(healthy);
  delete copy.services.redis;
  const result = await observe(json(copy));
  assert.equal(result.services.redis, "unknown");
  assert.equal(result.services.api, "ok");
});

test("one attempted observation per UTC slot; skipped minutes and dates stay absent", () => {
  const first = appendObservation(null, at, report);
  assert.equal(appendObservation(first, at + 8 * 60_000, report), null);
  assert.equal(appendObservation(first, at - 24 * 60 * 60_000, report), null);
  const two = appendObservation(first, at + 11 * 60_000, { services: unknown, latencyMs: null });
  assert.equal(two.days[0].checks, 2);
  assert.deepEqual(two.days[0].services.db, undefined);
  assert.deepEqual(two.days[0].services.database, { ok: 1, error: 0, unknown: 1, notConfigured: 0 });
  assert.deepEqual(two.days[0].latencyMs, { sum: 0, count: 1 });
  const later = appendObservation(two, at + 3 * 86_400_000, report);
  assert.deepEqual(later.days.map(day => day.date), ["2026-12-16", "2026-12-19"]);
});

test("history is bounded at 90 UTC dates and only publishes allowlisted fields", () => {
  let prev = null;
  for (let day = 0; day < 93; day++) {
    prev = appendObservation(prev, at + day * 86_400_000, report);
  }
  assert.equal(prev.days.length, 90);
  assert.equal(prev.days[0].date, "2026-12-19");
  prev.days[0].services.private = 1;
  prev.days[0].services.api.private = 1;
  const after = appendObservation(prev, at + 92 * 86_400_000 + 11 * 60_000, report);
  assert.equal(after.days[0].services.private, undefined);
  assert.equal(after.days[0].services.api.private, undefined);
  assert.equal(assertHistory(after), after);
});

test("rejects malformed or internally inconsistent saved histories", () => {
  const first = appendObservation(null, at, report);
  for (const mutate of [
    x => { x.schemaVersion = 2; },
    x => { x.days[0].checks = 145; },
    x => { x.days[0].services.database.ok = 0; },
    x => { x.days[0].latencyMs.count = 2; },
    x => { x.days[0].date = "2026-11-31"; },
    x => { x.days.push(x.days[0]); },
    x => { delete x.updatedAt; },
  ]) {
    const bad = structuredClone(first);
    mutate(bad);
    assert.throws(() => assertHistory(bad), { message: "INVALID_STATUS_HISTORY" });
  }
});

test("loopback integration: request sends no auth, rejects redirects, records valid data and latency", async (t) => {
  const server = createServer((req, res) => {
    assert.equal(req.method, "GET");
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.accept, "application/json");
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/health" }).end();
    } else {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(healthy));
    }
  });
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const from = (path) => observeHealth({
    request: (fixed, options) => {
      assert.equal(fixed, healthUrl);
      assert.equal(options.credentials, "omit");
      assert.equal(options.cache, "no-store");
      return fetch(url + path, options);
    },
    now: () => at,
  });
  const result = await from("/health");
  assert.equal(result.services.database, "ok");
  assert.equal(result.services.redis, "notConfigured");
  assert.ok(Number.isInteger(result.latencyMs) && result.latencyMs >= 0);
  assert.deepEqual(await from("/redirect"), { services: unknown, latencyMs: null });
  assert.equal(appendObservation(null, at, result).days[0].latencyMs.count, 1);
});
