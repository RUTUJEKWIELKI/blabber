import { serviceIds } from "./status-data.mjs";

export const maxDays = 90;
export const dayMs = 86_400_000;
const maxChecksPerDay = 144; // Ten-minute UTC slots.
const freshnessMs = 30 * 60_000;
const states = ["ok", "error", "unknown", "notConfigured"];
const nonNegative = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);

export function readHistory(body, now = Date.now()) {
  if (body?.schemaVersion !== 1 || body.intervalMinutes !== 10 || !Array.isArray(body.days)
    || body.days.length > maxDays || typeof body.updatedAt !== "string") return null;
  const updatedAt = Date.parse(body.updatedAt);
  if (!Number.isFinite(updatedAt) || updatedAt > now + 60_000) return null;
  const days = new Map();

  for (const day of body.days) {
    if (!day || !nonNegative(day.checks, maxChecksPerDay) || day.checks === 0
      || typeof day.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) return null;
    const time = Date.parse(day.date + "T00:00:00Z");
    if (!Number.isFinite(time) || utcDay(time) !== day.date || day.date > utcDay(now) || days.has(day.date)) return null;
    const services = {};
    for (const id of serviceIds) {
      const row = day.services?.[id];
      if (!row || !states.every(key => nonNegative(row[key], day.checks))
        || states.reduce((sum, key) => sum + row[key], 0) !== day.checks) return null;
      services[id] = Object.fromEntries(states.map(key => [key, row[key]]));
    }
    const latency = day.latencyMs;
    const count = latency?.count;
    const sum = latency?.sum;
    if (latency != null && (!nonNegative(count, day.checks) || !nonNegative(sum, count * 30_000))) return null;
    days.set(day.date, { time, date: day.date, checks: day.checks, services, averageMs: count ? Math.round(sum / count) : null });
  }
  return { updatedAt, days, stale: now - updatedAt > freshnessMs };
}

export function dailyPoints(report, now = Date.now(), limit = maxDays) {
  const end = Math.floor(now / dayMs) * dayMs;
  return Array.from({ length: limit }, (_, index) => {
    const time = end - ((limit - index - 1) * dayMs);
    const date = utcDay(time);
    return report?.days.get(date) ?? { time, date, checks: 0, services: null, averageMs: null };
  });
}

// Errors are a failed probe, not proof of confirmed downtime or duration.
export function dailyState(point, id) {
  const row = point.services?.[id];
  if (!row) return "empty";
  if (row.error) return "error";
  if (row.ok) return "ok";
  if (row.unknown) return "unknown";
  return "not_configured";
}

export function totals(points, id) {
  const total = { ok: 0, error: 0, unknown: 0, notConfigured: 0 };
  for (const point of points) {
    const row = point.services?.[id];
    if (row) for (const key of states) total[key] += row[key];
  }
  return total;
}
