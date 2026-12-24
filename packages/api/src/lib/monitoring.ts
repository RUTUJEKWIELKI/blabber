import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";

/**
 * Admin monitoring helpers (RC1, docs/rc1-seed-monitoring.md).
 *
 * Pure pieces (percentiles, the in-memory API metrics registry, env
 * presence diagnostics, backup/deploy listing shaping) are unit tested
 * in monitoring.test.ts. The network probes (Redis PING, SMTP TCP,
 * LiveKit HTTP) are thin and timeout-bounded; they never send
 * credentials and never return env values, hostnames or secrets — only
 * a coarse status enum, mirroring apps/server/src/health-services.ts
 * (which the API package cannot import).
 *
 * Metrics are per-instance and in-memory by design: they reset on
 * restart and do not aggregate across replicas. The registry is fed by
 * the tRPC middleware wired in packages/api/src/index.ts.
 */

export type ServiceStatus = "ok" | "degraded" | "not-configured";

/** Nearest-rank percentile of an ascending-sorted sample; null when empty. */
export function percentile(sortedAsc: readonly number[], p: number): number | null {
  if (!sortedAsc.length) return null;
  const rank = Math.min(sortedAsc.length, Math.max(1, Math.ceil((p / 100) * sortedAsc.length)));
  return sortedAsc[rank - 1] ?? null;
}

export type ApiMetricSample = { path: string; ms: number; ok: boolean; at: number };

export type ApiMetricsSnapshot = {
  /** Samples currently in the ring buffer (the window all stats describe). */
  windowSize: number;
  /** Total requests recorded since process start (not just the window). */
  totalRecorded: number;
  errors: number;
  errorRate: number;
  avgMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  /** ISO timestamp of the oldest sample in the window, null when empty. */
  since: string | null;
  interactionPaths: Array<{
    path: string; count: number; errors: number;
    avgMs: number | null; p50Ms: number | null; p95Ms: number | null;
  }>;
  topPaths: Array<{
    path: string;
    count: number;
    errors: number;
    avgMs: number;
    p50Ms: number | null;
    p95Ms: number | null;
  }>;
};

/**
 * Bounded ring buffer of recent tRPC request durations. Recording is
 * O(1) and never throws: a metrics bug must not break a request.
 */
export class ApiMetricsRegistry {
  private samples: ApiMetricSample[] = [];
  private total = 0;

  constructor(private readonly capacity = 500) {}

  record(path: string, ms: number, ok: boolean, at: number = Date.now()): void {
    try {
      this.total++;
      this.samples.push({ path, ms: Math.max(0, Math.round(ms)), ok, at });
      if (this.samples.length > this.capacity) {
        this.samples.splice(0, this.samples.length - this.capacity);
      }
    } catch {
      // Diagnostics only; swallow.
    }
  }

  snapshot(topLimit = 10): ApiMetricsSnapshot {
    const samples = this.samples;
    const durations = samples.map((s) => s.ms).sort((a, b) => a - b);
    const errors = samples.filter((s) => !s.ok).length;
    const byPath = new Map<string, ApiMetricSample[]>();
    for (const sample of samples) {
      const list = byPath.get(sample.path);
      if (list) list.push(sample);
      else byPath.set(sample.path, [sample]);
    }
    const rankedPaths = [...byPath.entries()]
      .map(([path, list]) => {
        const sorted = list.map((s) => s.ms).sort((a, b) => a - b);
        return {
          path,
          count: list.length,
          errors: list.filter((s) => !s.ok).length,
          avgMs: Math.round(list.reduce((sum, s) => sum + s.ms, 0) / list.length),
          p50Ms: percentile(sorted, 50),
          p95Ms: percentile(sorted, 95),
        };
      })
      .sort((a, b) => b.count - a.count || b.avgMs - a.avgMs);
    // Always surface these three operations, even when reads dominate the
    // window. No samples means unknown, not zero milliseconds.
    const interactionPaths = ["post.create", "post.toggleLike", "chat.sendMessage"].map(path =>
      rankedPaths.find(row => row.path === path) ?? { path, count: 0, errors: 0, avgMs: null, p50Ms: null, p95Ms: null });
    const topPaths = rankedPaths.slice(0, topLimit);
    return {
      windowSize: samples.length,
      totalRecorded: this.total,
      errors,
      errorRate: samples.length ? errors / samples.length : 0,
      avgMs: samples.length
        ? Math.round(samples.reduce((sum, s) => sum + s.ms, 0) / samples.length)
        : null,
      p50Ms: percentile(durations, 50),
      p95Ms: percentile(durations, 95),
      p99Ms: percentile(durations, 99),
      since: samples.length ? new Date(samples[0]!.at).toISOString() : null,
      interactionPaths, topPaths,
    };
  }

  /** Test hook: forget everything. */
  reset(): void {
    this.samples = [];
    this.total = 0;
  }
}

/** Process-wide registry fed by the tRPC middleware in ../index.ts. */
export const apiMetrics = new ApiMetricsRegistry(500);

/**
 * tRPC middleware factory: times the downstream handler and records the
 * outcome. Typed structurally so this module does not import ../index
 * (which imports this module to wire the middleware — no cycle).
 */
export function metricsMiddleware() {
  return async <T>(opts: { path: string; next: () => Promise<T> }): Promise<T> => {
    const started = performance.now();
    try {
      const result = await opts.next();
      // tRPC commonly returns an error result rather than throwing.
      const ok = !(result && typeof result === "object" && "ok" in result && result.ok === false);
      apiMetrics.record(opts.path, performance.now() - started, ok);
      return result;
    } catch (error) {
      apiMetrics.record(opts.path, performance.now() - started, false);
      throw error;
    }
  };
}

/** Env keys reported by the config diagnostics, grouped for the UI. */
export const CONFIG_GROUPS: ReadonlyArray<{ group: string; keys: readonly string[] }> = [
  {
    group: "core",
    keys: [
      "NODE_ENV",
      "APP_VERSION",
      "GIT_COMMIT",
      "BETTER_AUTH_URL",
      "BETTER_AUTH_SECRET",
      "CORS_ORIGIN",
      "ADMIN_EMAILS",
      "BETA_INVITE_ONLY",
    ],
  },
  { group: "database", keys: ["DATABASE_URL", "REDIS_URL"] },
  {
    group: "storage",
    keys: [
      "S3_BUCKET",
      "S3_ENDPOINT",
      "S3_REGION",
      "S3_PUBLIC_URL",
      "S3_UPLOADS_ENABLED",
      "AWS_ACCESS_KEY_ID",
      "AWS_SECRET_ACCESS_KEY",
    ],
  },
  {
    group: "mail",
    keys: ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "SMTP_SECURE"],
  },
  {
    group: "realtime",
    keys: [
      "LIVEKIT_URL",
      "LIVEKIT_API_KEY",
      "LIVEKIT_API_SECRET",
      "TURN_URLS",
      "TURN_SECRET",
      "VAPID_PUBLIC_KEY",
      "VAPID_PRIVATE_KEY",
      "VAPID_SUBJECT",
    ],
  },
  {
    group: "integrations",
    keys: [
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "GITHUB_CLIENT_ID",
      "GITHUB_CLIENT_SECRET",
      "APPLE_CLIENT_ID",
      "APPLE_CLIENT_SECRET",
      "TENOR_API_KEY",
      "GIPHY_API_KEY",
      "LIBRETRANSLATE_URL",
      "LIBRETRANSLATE_API_KEY",
    ],
  },
  { group: "ops", keys: ["BACKUP_DIR", "DEPLOY_HISTORY_FILE", "WORKER_DISABLED"] },
];

/**
 * Which env keys are set — booleans only, never values. A key counts as
 * set when present and non-blank.
 */
export function envPresence(
  env: Record<string, string | undefined>,
  groups: ReadonlyArray<{ group: string; keys: readonly string[] }> = CONFIG_GROUPS,
): Array<{ group: string; keys: Array<{ key: string; set: boolean }> }> {
  return groups.map(({ group, keys }) => ({
    group,
    keys: keys.map((key) => ({ key, set: Boolean(env[key]?.trim()) })),
  }));
}

export function isSet(env: Record<string, string | undefined>, key: string): boolean {
  return Boolean(env[key]?.trim());
}

/**
 * Status for a service defined by a set of env keys: all set = ok
 * (config-complete; a live probe may still downgrade it), none set =
 * not-configured, partial = degraded (half-filled .env).
 */
export function configStatus(
  env: Record<string, string | undefined>,
  requiredKeys: readonly string[],
): ServiceStatus {
  const present = requiredKeys.filter((key) => isSet(env, key)).length;
  if (present === 0) return "not-configured";
  return present === requiredKeys.length ? "ok" : "degraded";
}

export type BackupEntry = { name: string; bytes: number; modifiedAt: string };

/** Shape a directory listing into backup entries, newest first, capped. */
export function shapeBackups(
  files: ReadonlyArray<{ name: string; bytes: number; modifiedAt: Date }>,
  limit = 20,
): BackupEntry[] {
  return files
    .filter((file) => file.name.endsWith(".dump"))
    .sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime())
    .slice(0, limit)
    .map((file) => ({
      name: file.name,
      bytes: file.bytes,
      modifiedAt: file.modifiedAt.toISOString(),
    }));
}

export type DeployEntry = {
  at: string;
  version: string | null;
  commit: string | null;
  by: string | null;
};

/**
 * Parse a deploy-history file: one JSON object per line
 * ({ at, version?, commit?, by? }). Malformed lines are skipped, never
 * fatal. Newest first, capped.
 */
export function parseDeployHistory(text: string, limit = 20): DeployEntry[] {
  const entries: DeployEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const raw = JSON.parse(trimmed) as Record<string, unknown>;
      const at = typeof raw.at === "string" ? raw.at : null;
      if (!at || Number.isNaN(Date.parse(at))) continue;
      entries.push({
        at: new Date(at).toISOString(),
        version: typeof raw.version === "string" ? raw.version : null,
        commit: typeof raw.commit === "string" ? raw.commit.slice(0, 40) : null,
        by: typeof raw.by === "string" ? raw.by.slice(0, 80) : null,
      });
    } catch {
      // Skip malformed lines.
    }
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

export type MigrationRow = {
  migration_name: string;
  started_at: Date | string;
  finished_at: Date | string | null;
  rolled_back_at: Date | string | null;
  applied_steps_count: number | null;
};

/** Summarize _prisma_migrations rows (newest first in, capped list out). */
export function shapeMigrations(rows: readonly MigrationRow[], limit = 30) {
  const shaped = rows.map((row) => ({
    name: row.migration_name,
    startedAt: new Date(row.started_at).toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    rolledBackAt: row.rolled_back_at ? new Date(row.rolled_back_at).toISOString() : null,
    appliedSteps: row.applied_steps_count ?? 0,
    state: row.rolled_back_at
      ? ("rolled-back" as const)
      : row.finished_at
        ? ("applied" as const)
        : ("unfinished" as const),
  }));
  return {
    total: shaped.length,
    applied: shaped.filter((m) => m.state === "applied").length,
    unfinished: shaped.filter((m) => m.state === "unfinished").length,
    rolledBack: shaped.filter((m) => m.state === "rolled-back").length,
    latest: shaped.find((m) => m.state === "applied")?.name ?? null,
    items: shaped.slice(0, limit),
  };
}

/** Truncate a stored error/job message for display; never throws. */
export function truncateText(value: unknown, max = 200): string | null {
  if (typeof value !== "string" || !value) return null;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

export type ProbeResult = { status: ServiceStatus; latencyMs: number | null };

/** Redis PING over a raw socket (AUTH from the URL when present). */
export function probeRedis(
  env: Record<string, string | undefined> = process.env,
  timeoutMs = 1500,
): Promise<ProbeResult> {
  const raw = env.REDIS_URL?.trim();
  if (!raw) return Promise.resolve({ status: "not-configured", latencyMs: null });
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return Promise.resolve({ status: "degraded", latencyMs: null });
  }
  const started = Date.now();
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
      resolve({ status, latencyMs: status === "ok" ? Date.now() - started : null });
    };
    socket.setTimeout(timeoutMs, () => done("degraded"));
    socket.on("error", () => done("degraded"));
    socket.on("connect", () => {
      const password = url.password ? decodeURIComponent(url.password) : "";
      const user = url.username ? decodeURIComponent(url.username) : "";
      if (password) socket.write(user ? `AUTH ${user} ${password}\r\n` : `AUTH ${password}\r\n`);
      socket.write("PING\r\n");
    });
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.includes("+PONG")) done("ok");
      else if (buffer.includes("-ERR") || buffer.includes("-NOAUTH")) done("degraded");
    });
  });
}

/**
 * SMTP reachability: plain TCP connect to SMTP_HOST:SMTP_PORT. No EHLO,
 * no credentials — proves the port answers, nothing more.
 */
export function probeSmtp(
  env: Record<string, string | undefined> = process.env,
  timeoutMs = 1500,
): Promise<ProbeResult> {
  const host = env.SMTP_HOST?.trim();
  if (!host) return Promise.resolve({ status: "not-configured", latencyMs: null });
  const port = Number(env.SMTP_PORT) || 587;
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = netConnect({ host, port });
    let settled = false;
    const done = (status: ServiceStatus) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ status, latencyMs: status === "ok" ? Date.now() - started : null });
    };
    socket.setTimeout(timeoutMs, () => done("degraded"));
    socket.on("error", () => done("degraded"));
    socket.on("connect", () => done("ok"));
  });
}

/**
 * LiveKit reachability: GET the HTTP root of LIVEKIT_URL (ws→http).
 * A configured-but-unreachable SFU reports degraded; partial config is
 * degraded too (tokens would not mint), absent config not-configured.
 */
export async function probeLiveKit(
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 2000,
): Promise<ProbeResult> {
  const status = configStatus(env, ["LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]);
  const rawUrl = (env.LIVEKIT_URL ?? env.LIVEKIT_WS_URL)?.trim();
  if (!rawUrl && status === "not-configured") return { status, latencyMs: null };
  if (!rawUrl || status !== "ok") return { status: "degraded", latencyMs: null };
  const started = Date.now();
  try {
    const url = new URL(rawUrl);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = "/";
    url.search = "";
    const response = await withTimeout(fetchFn(url.toString(), { method: "GET" }), timeoutMs);
    return response.status < 500
      ? { status: "ok", latencyMs: Date.now() - started }
      : { status: "degraded", latencyMs: null };
  } catch {
    return { status: "degraded", latencyMs: null };
  }
}

/**
 * One overview section, degraded instead of fatal: optional services
 * (Redis, S3, SMTP, LiveKit, backup dir, ...) and best-effort DB
 * aggregates must never fail the whole monitoring.overview response —
 * the admin needs the page most when something is down. Sections
 * already catch their expected failures; this is the last line for
 * unexpected ones (a malformed row, a client constructor throwing).
 * Authorization/DB-identity failures happen before sections run and
 * still surface as real errors.
 */
export async function degradedSection<T>(section: Promise<T>, fallback: T): Promise<T> {
  try {
    return await section;
  } catch {
    return fallback;
  }
}
