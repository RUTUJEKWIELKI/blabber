/**
 * Per-service health probes for GET /health (Etap Beta 7).
 *
 * Public endpoint, so results are coarse enums only — never env values,
 * hostnames or credentials. Optional services report "not_configured"
 * when their env is absent (that is a supported deployment, not an
 * outage); a configured-but-unreachable service reports "error".
 */

import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";

import { retryWithBackoff, withTimeout } from "@blabber/api/lib/resilience";
import { checkS3Health } from "@blabber/api/lib/s3";

export type ServiceStatus = "ok" | "error" | "not_configured";

export type ServiceHealth = {
  database: ServiceStatus;
  redis: ServiceStatus;
  storage: ServiceStatus;
  jobs: ServiceStatus;
  /** Queue depth, present only when the job table answered. */
  jobsPending?: number;
  jobsFailed?: number;
};

type HealthDb = {
  $queryRaw?: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  job?: { count: (args: unknown) => Promise<number> };
};

export async function checkDatabase(db: HealthDb): Promise<ServiceStatus> {
  if (!db.$queryRaw) return "error";
  try {
    // One retry absorbs a transient pool blip; a real outage still
    // answers error (and /health 503) within ~4s.
    await retryWithBackoff(() => withTimeout(db.$queryRaw!`SELECT 1`, 2000), {
      attempts: 2,
      baseMs: 150,
    });
    return "ok";
  } catch {
    return "error";
  }
}

/** Redis PING over a raw socket (no client dependency in the server app). */
export function checkRedis(
  env: Record<string, string | undefined> = process.env,
  timeoutMs = 2000,
): Promise<ServiceStatus> {
  const raw = env.REDIS_URL?.trim();
  if (!raw) return Promise.resolve("not_configured");
  let url: URL;
  let password: string;
  let user: string;
  try {
    url = new URL(raw);
    if (!url.hostname || !["redis:", "rediss:"].includes(url.protocol)) return Promise.resolve("error");
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch {
    return Promise.resolve("error");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port || 6379);
  const useTls = url.protocol === "rediss:";
  // RESP bulk lengths are bytes, not JS characters. Whitespace and
  // punctuation in URL-decoded credentials must not split commands.
  const command = (...args: string[]) =>
    `*${args.length}\r\n` + args.map(arg => `$${Buffer.byteLength(arg)}\r\n${arg}\r\n`).join("");
  const auth = password ? command("AUTH", ...(user ? [user] : []), password) : "";
  const expected = (auth ? "+OK\r\n" : "") + "+PONG\r\n";
  return new Promise<ServiceStatus>((resolve) => {
    const socket = useTls
      ? tlsConnect({ host, port, servername: host })
      : netConnect({ host, port });
    let buffer = "";
    let settled = false;
    const done = (status: ServiceStatus) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      socket.destroy();
      resolve(status);
    };
    // A socket inactivity timeout alone misses early EOF and can be
    // extended indefinitely by a peer trickling response bytes.
    const deadline = setTimeout(() => done("error"), timeoutMs);
    socket.once("close", () => done("error"));
    socket.once("error", () => done("error"));
    socket.once(useTls ? "secureConnect" : "connect", () => socket.write(auth + command("PING")));
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer === expected) done("ok");
      else if (!expected.startsWith(buffer)) done("error");
    });
  }).catch(() => "error" as const);
}

/**
 * Storage probe (RC1): signed HeadBucket + presign check via
 * @blabber/api/lib/s3 — proves endpoint, credentials and bucket, not
 * just that something answers HTTP. Cached for 30s so health polling
 * cannot hammer the bucket; the write probe stays admin-doctor-only.
 */
let storageCache: { at: number; status: ServiceStatus } | null = null;

export async function checkStorage(
  env: Record<string, string | undefined> = process.env,
  _fetchFn: typeof fetch = fetch,
): Promise<ServiceStatus> {
  const now = Date.now();
  if (storageCache && now - storageCache.at < 30_000) return storageCache.status;
  const health = await checkS3Health({ env, write: false }).catch(() => null);
  const status: ServiceStatus = !health
    ? "error"
    : health.status === "not_configured"
      ? "not_configured"
      : health.status;
  storageCache = { at: now, status };
  return status;
}

export async function checkJobs(
  db: HealthDb,
): Promise<{ status: ServiceStatus; pending?: number; failed?: number }> {
  if (!db.job?.count) return { status: "not_configured" };
  try {
    const [pending, failed] = await withTimeout(
      Promise.all([
        db.job.count({ where: { status: { in: ["pending", "running"] } } }),
        db.job.count({ where: { status: "failed" } }),
      ]),
      2000,
    );
    return { status: "ok", pending, failed };
  } catch {
    return { status: "error" };
  }
}

export async function checkServices(
  db: HealthDb,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<ServiceHealth> {
  const [database, redis, storage, jobs] = await Promise.all([
    checkDatabase(db),
    checkRedis(env),
    checkStorage(env, fetchFn),
    checkJobs(db),
  ]);
  return {
    database,
    redis,
    storage,
    jobs: jobs.status,
    ...(jobs.pending !== undefined ? { jobsPending: jobs.pending } : {}),
    ...(jobs.failed !== undefined ? { jobsFailed: jobs.failed } : {}),
  };
}

/** Overall: DB down = degraded; a configured optional service down = degraded too. */
export function overallStatus(services: ServiceHealth): "ok" | "degraded" {
  const values = [services.database, services.redis, services.storage, services.jobs];
  return values.includes("error") ? "degraded" : "ok";
}
