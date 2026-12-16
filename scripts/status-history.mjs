import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const healthUrl = "https://www.incommon.rocks/health";
export const serviceIds = ["api", "database", "redis", "storage", "jobs"];
export const states = ["ok", "error", "unknown", "notConfigured"];
export const intervalMinutes = 10;
const intervalMs = intervalMinutes * 60_000;
const dayMs = 86_400_000;
const maximumDays = 90;
const maximumLatency = 8_000;
const checksPerDay = dayMs / intervalMs;
const maxBodyBytes = 16_384;

const blankStates = () => Object.fromEntries(serviceIds.map(id => [id, "unknown"]));
const blankCounts = () => Object.fromEntries(states.map(state => [state, 0]));
const utcDay = (instant) => new Date(instant).toISOString().slice(0, 10);
const slot = (instant) => Math.floor(instant / intervalMs);

async function smallJson(response) {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > maxBodyBytes) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function validHealth(status, body, now) {
  if (!body || !body.services || !["ok", "degraded"].includes(body.status)) return null;
  const checkedAt = typeof body.timestamp === "string" ? Date.parse(body.timestamp) : NaN;
  if (!Number.isFinite(checkedAt) || checkedAt > now + 60_000 || checkedAt < now - 120_000) return null;
  const { database, redis, storage, jobs } = body.services;
  if (!["ok", "error"].includes(database) || (body.db !== undefined && body.db !== database)) return null;
  if (database === "error") {
    if (status !== 503 || body.code !== "DB_UNAVAILABLE" || body.status !== "degraded") return null;
  } else if (status !== 200) return null;
  const value = state => state === "not_configured" ? "notConfigured"
    : ["ok", "error"].includes(state) ? state : "unknown";
  const services = { api: "ok", database, redis: value(redis), storage: value(storage), jobs: value(jobs) };
  return Object.values(services).includes("error") === (body.status === "degraded") ? services : null;
}

export async function observeHealth({ request = fetch, now = Date.now, monotonic = () => performance.now() } = {}) {
  const started = monotonic();
  let httpStatus;
  try {
    const response = await request(healthUrl, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(maximumLatency),
      headers: { Accept: "application/json" },
    });
    httpStatus = response.status;
    const body = await smallJson(response);
    const latencyMs = Math.max(0, Math.round(monotonic() - started));
    const services = validHealth(httpStatus, body, now());
    if (services && latencyMs <= maximumLatency) return { services, latencyMs };
  } catch {
    // The collector publishes an unknown observation, not an outage, for
    // network timeouts, redirects or unreadable bodies. No error text is saved.
  }
  const services = blankStates();
  // This is an observed HTTP error at the public endpoint only. It never
  // substitutes for a health result from the database, queue or other probes.
  if (httpStatus >= 500 && httpStatus < 600) services.api = "error";
  return { services, latencyMs: null };
}

function requireInteger(n, min, max) {
  if (!Number.isInteger(n) || n < min || n > max) throw new Error("INVALID_STATUS_HISTORY");
}

export function assertHistory(history) {
  if (!history || history.schemaVersion !== 1 || history.intervalMinutes !== intervalMinutes
    || typeof history.updatedAt !== "string" || !Array.isArray(history.days)
    || history.days.length < 1 || history.days.length > maximumDays) throw new Error("INVALID_STATUS_HISTORY");
  const latest = Date.parse(history.updatedAt);
  if (!Number.isFinite(latest) || new Date(latest).toISOString() !== history.updatedAt
    || history.days.at(-1)?.date !== utcDay(latest)) throw new Error("INVALID_STATUS_HISTORY");
  let previousDate = "";
  for (const day of history.days) {
    if (!day || typeof day.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)
      || day.date <= previousDate || day.date < utcDay(latest - (maximumDays - 1) * dayMs)) {
      throw new Error("INVALID_STATUS_HISTORY");
    }
    const instant = Date.parse(day.date + "T00:00:00.000Z");
    if (!Number.isFinite(instant) || utcDay(instant) !== day.date) throw new Error("INVALID_STATUS_HISTORY");
    previousDate = day.date;
    requireInteger(day.checks, 1, checksPerDay);
    for (const id of serviceIds) {
      let total = 0;
      for (const state of states) {
        const count = day.services?.[id]?.[state];
        requireInteger(count, 0, day.checks);
        total += count;
      }
      if (total !== day.checks) throw new Error("INVALID_STATUS_HISTORY");
    }
    requireInteger(day.latencyMs?.count, 0, day.services.api.ok);
    requireInteger(day.latencyMs?.sum, 0, day.latencyMs.count * maximumLatency);
  }
  return history;
}

function copyDay(day) {
  const services = Object.fromEntries(serviceIds.map(id => [
    id,
    Object.fromEntries(states.map(state => [state, day.services[id][state]])),
  ]));
  const { sum, count } = day.latencyMs;
  return { date: day.date, checks: day.checks, services, latencyMs: { sum, count } };
}

export function shouldSample(previous, startedAt) {
  if (!previous) return true;
  return slot(startedAt) > slot(Date.parse(assertHistory(previous).updatedAt));
}

export function appendObservation(previous, startedAt, observation) {
  if (!shouldSample(previous, startedAt)) return null;
  const date = utcDay(startedAt);
  const cutoff = utcDay(startedAt - (maximumDays - 1) * dayMs);
  const days = previous?.days.filter(day => day.date >= cutoff).map(copyDay) ?? [];
  if (days.at(-1)?.date !== date) {
    days.push({
      date,
      checks: 0,
      services: Object.fromEntries(serviceIds.map(id => [id, blankCounts()])),
      latencyMs: { sum: 0, count: 0 },
    });
  }
  const day = days.at(-1);
  day.checks += 1;
  for (const id of serviceIds) {
    const value = observation.services[id];
    day.services[id][states.includes(value) ? value : "unknown"] += 1;
  }
  if (observation.latencyMs !== null && observation.services.api === "ok") {
    requireInteger(observation.latencyMs, 0, maximumLatency);
    day.latencyMs.count += 1;
    day.latencyMs.sum += observation.latencyMs;
  }
  return assertHistory({ schemaVersion: 1, intervalMinutes, updatedAt: new Date(startedAt).toISOString(), days });
}

async function main() {
  const [previousPath, outputPath] = process.argv.slice(2);
  if (!previousPath || !outputPath) throw new Error("STATUS_HISTORY_FILE_ARGUMENTS_REQUIRED");
  const raw = await readFile(previousPath, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const previous = raw === null ? null : assertHistory(JSON.parse(raw));
  const startedAt = Date.now();
  if (!shouldSample(previous, startedAt)) {
    console.log("The current UTC sampling slot has already been recorded.");
    return;
  }
  const record = appendObservation(previous, startedAt, await observeHealth());
  await writeFile(outputPath, JSON.stringify(record) + "\n", { flag: "wx" });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
