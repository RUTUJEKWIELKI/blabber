import assert from "node:assert/strict";
import test from "node:test";

import { dailyPoints, dailyState, dayMs, maxDays, readHistory, totals } from "./public/status-history.mjs";

const now = Date.parse("2026-12-16T18:05:00Z");
const healthy = { ok: 1, error: 0, unknown: 0, notConfigured: 0 };
const absent = { ...healthy, ok: 0, notConfigured: 1 };
const day = {
  date: "2026-12-16", checks: 1,
  services: { api: healthy, database: healthy, redis: absent, storage: healthy, jobs: healthy },
  latencyMs: { count: 1, sum: 281 },
};
const payload = { schemaVersion: 1, intervalMinutes: 10, updatedAt: new Date(now).toISOString(), days: [day] };

test("reads only public summary data and preserves empty days", () => {
  const valid = readHistory({ ...payload, private: "none" }, now);
  const points = dailyPoints(valid, now);
  assert.equal(points.length, maxDays);
  assert.equal(points.at(-2).services, null);
  assert.equal(dailyState(points.at(-2), "api"), "empty");
  assert.equal(dailyState(points.at(-1), "database"), "ok");
  assert.equal(dailyState(points.at(-1), "redis"), "not_configured");
  assert.equal(points.at(-1).averageMs, 281);
  assert.equal(totals(points, "api").ok, 1);
  assert.equal(totals(points, "redis").ok, 0);
});

test("rejects malformed, future and inconsistent reports", () => {
  for (const data of [
    null, { ...payload, schemaVersion: 2 },
    { ...payload, updatedAt: new Date(now + dayMs).toISOString() },
    { ...payload, days: [day, day] },
    { ...payload, days: [{ ...day, date: "2026-04-31" }] },
    { ...payload, days: [{ ...day, checks: 5 }] },
    { ...payload, days: [{ ...day, latencyMs: { count: 0, sum: 55 } }] },
  ]) assert.equal(readHistory(data, now), null);
});

test("missing and stale history is never backfilled as operational", () => {
  assert.equal(readHistory(payload, now + 31 * 60_000).stale, true);
  assert.equal(dailyPoints(null, now).every(d => d.services === null), true);
  const view = dailyPoints(readHistory(payload, now), now + dayMs);
  assert.equal(view.at(-1).services, null);
  assert.equal(view.at(-2).date, day.date);
});

test("isolated failed and inconclusive counts are reported independently", () => {
  const failed = { ok: 1, error: 1, unknown: 1, notConfigured: 0 };
  const unknown = { ok: 0, error: 0, unknown: 3, notConfigured: 0 };
  const data = { ...day, checks: 3, services: {
    api: failed, database: unknown, redis: unknown, storage: unknown, jobs: unknown,
  } };
  const points = dailyPoints(readHistory({ ...payload, days: [data] }, now), now);
  assert.equal(dailyState(points.at(-1), "api"), "error");
  assert.equal(dailyState(points.at(-1), "database"), "unknown");
  assert.deepEqual(totals(points, "api"), failed);
});
