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

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

export async function checkDatabase(db: HealthDb): Promise<ServiceStatus> {
  if (!db.$queryRaw) return "error";
  try {
    await withTimeout(db.$queryRaw`SELECT 1`, 2000);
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
  try {
    url = new URL(raw);
  } catch {
    return Promise.resolve("error");
  }
  const port = Number(url.port) || 6379;
  const useTls = url.protocol === "rediss:";
  return new Promise((resolve) => {
    const socket = useTls
      ? tlsConnect({ host: url.hostname, port, servername: url.hostname })
      : netConnect({ host: url.hostname, port });
    let buffer = "";
    let settled = false;
    const done = (status: ServiceStatus) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(status);
    };
    socket.setTimeout(timeoutMs, () => done("error"));
    socket.on("error", () => done("error"));
    socket.on("connect", () => {
      const password = url.password ? decodeURIComponent(url.password) : "";
      const user = url.username ? decodeURIComponent(url.username) : "";
      if (password) {
        socket.write(user ? `AUTH ${user} ${password}\r\n` : `AUTH ${password}\r\n`);
      }
      socket.write("PING\r\n");
    });
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.includes("+PONG")) done("ok");
      else if (buffer.includes("-ERR") || buffer.includes("-NOAUTH")) done("error");
    });
  });
}

/**
 * S3-compatible storage reachability: HEAD the bucket endpoint.
 * Any HTTP answer below 500 (including 403 for private buckets) proves
 * the service is reachable; credentials are never sent.
 */
export async function checkStorage(
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<ServiceStatus> {
  const bucket = env.S3_BUCKET?.trim();
  if (!bucket) return "not_configured";
  const endpoint = (env.S3_ENDPOINT?.trim() || "https://s3.amazonaws.com").replace(/\/+$/, "");
  try {
    const response = await withTimeout(
      fetchFn(`${endpoint}/${encodeURIComponent(bucket)}`, { method: "HEAD" }),
      3000,
    );
    return response.status < 500 ? "ok" : "error";
  } catch {
    return "error";
  }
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
