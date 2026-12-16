import assert from "node:assert/strict";
import test from "node:test";

import { minute, readHealth, record, timeline, windowSize } from "./public/status-data.mjs";

const now = Date.parse("2026-01-03T14:00:00.000Z");
const healthy = {
  status: "ok", db: "ok", timestamp: new Date(now).toISOString(),
  services: { database: "ok", redis: "not_configured", storage: "ok", jobs: "ok" },
};

test("projects only known public reachability signals, never job counts or process age", () => {
  const snapshot = readHealth(200, {
    ...healthy,
    version: "internal", uptime: 99,
    services: { ...healthy.services, jobsPending: 5, jobsFailed: 2, test: "secret" },
  }, now);
  assert.deepEqual(snapshot, { state: "ok", checked: now, services: { api: "ok", ...healthy.services } });
});

test("optional errors degrade a 200; an explicit database failure is meaningful on 503", () => {
  const partial = { ...healthy, status: "degraded", services: { ...healthy.services, storage: "error" } };
  assert.equal(readHealth(200, partial, now).state, "degraded");
  const outage = { ...partial, code: "DB_UNAVAILABLE", db: "error", services: { ...partial.services, database: "error" } };
  assert.deepEqual(readHealth(503, outage, now), {
    state: "outage", checked: now, services: { api: "ok", ...outage.services },
  });
  assert.equal(readHealth(200, outage, now).state, "unknown");
  assert.equal(readHealth(503, { ...outage, code: null }, now).state, "unknown");
});

test("stale, invalid, inconsistent and unsupported reports never look healthy", () => {
  for (const [status, value] of [
    [200, null], [200, { status: "ok" }], [502, healthy], [503, healthy],
    [200, { ...healthy, services: [] }], [200, { ...healthy, db: "error" }],
    [200, { ...healthy, timestamp: "invalid" }],
    [200, { ...healthy, timestamp: new Date(now - 3 * minute).toISOString() }],
    [200, { ...healthy, timestamp: new Date(now + 3 * minute).toISOString() }],
    [200, { ...healthy, services: { ...healthy.services, jobs: "error" } }],
  ]) {
    assert.deepEqual(readHealth(status, value, now), { state: "unknown", checked: null, services: {} });
  }
  const missing = { ...healthy, services: { ...healthy.services, jobs: undefined, storage: "invalid" } };
  const report = readHealth(200, missing, now);
  assert.equal(report.state, "partial");
  assert.equal(report.services.jobs, "unknown");
  assert.equal(report.services.storage, "unknown");
  assert.equal(report.services.database, "ok");
});

test("one real observation per minute, with gaps and a strict rolling window", () => {
  const samples = new Map();
  const first = { time: now, services: { database: "ok" } };
  const second = { time: now + 5_000, services: { database: "error" } };
  record(samples, first);
  record(samples, second);
  assert.equal(samples.size, 1);
  const recent = timeline(samples, now + 2 * minute);
  assert.equal(recent.length, windowSize);
  assert.equal(recent.at(-3), second);
  assert.equal(recent.at(-2).services, null);
  assert.equal(recent.at(-1).services, null);
  const unavailable = { time: now + windowSize * minute, services: {} };
  record(samples, unavailable);
  assert.equal(samples.size, 1);
  assert.equal(timeline(samples, unavailable.time).at(-1), unavailable);
});
