export const serviceIds = ["api", "database", "redis", "storage", "jobs"];
export const minute = 60_000;
export const windowSize = 60;

// Project a /health response onto a fixed allowlist. Process age is not uptime,
// and successful health probes are not evidence that every user flow works.
export function readHealth(httpStatus, body, now = Date.now()) {
  const unknown = { state: "unknown", services: {}, checked: null };
  if (!body || !body.services || !["ok", "degraded"].includes(body.status)) return unknown;
  const checked = typeof body.timestamp === "string" ? Date.parse(body.timestamp) : NaN;
  if (!Number.isFinite(checked) || now - checked > 2 * minute || checked - now > minute) return unknown;

  const { database, redis, storage, jobs } = body.services;
  if (!["ok", "error"].includes(database) || (body.db !== undefined && body.db !== database)) return unknown;
  if (database === "error") {
    if (httpStatus !== 503 || body.code !== "DB_UNAVAILABLE" || body.status !== "degraded") return unknown;
  } else if (httpStatus !== 200) return unknown;

  const optional = value => ["ok", "error", "not_configured"].includes(value) ? value : "unknown";
  const services = { api: "ok", database, redis: optional(redis), storage: optional(storage), jobs: optional(jobs) };
  const states = Object.values(services);
  if (states.includes("error") !== (body.status === "degraded")) return unknown;

  const state = database === "error" ? "outage"
    : body.status === "degraded" ? "degraded"
    : states.includes("unknown") ? "partial" : "ok";
  return { state, services, checked };
}

// One actual observation per sampled UTC minute, never a backfill. This map
// lives only for this page view; gaps stay empty while the tab is hidden.
export function record(history, sample) {
  const key = Math.floor(sample.time / minute);
  history.set(key, sample);
  for (const index of history.keys()) {
    if (index <= key - windowSize || index > key) history.delete(index);
  }
}

export function timeline(history, now) {
  const end = Math.floor(now / minute);
  return Array.from({ length: windowSize }, (_, index) => {
    const key = end - windowSize + 1 + index;
    return history.get(key) ?? { time: key * minute, services: null };
  });
}
