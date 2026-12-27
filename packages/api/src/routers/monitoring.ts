import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { HeadBucketCommand } from "@aws-sdk/client-s3";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { can, effectiveRole, writeAudit } from "../lib/admin";
import { assertStaffTwoFactor, assertStepUp, type StepUpSession, hasPasskey } from "../lib/step-up";
import {
  apiMetrics,
  configStatus,
  degradedSection,
  envPresence,
  isSet,
  parseDeployHistory,
  probeLiveKit,
  probeRedis,
  probeSmtp,
  shapeBackups,
  shapeMigrations,
  truncateText,
  type MigrationRow,
  type ProbeResult,
  type ServiceStatus,
} from "../lib/monitoring";
import { subscriberCount } from "../lib/realtime";
import { nativeEncryptionHealth } from "../lib/native-encryption-health";
import { getS3Client, isS3Configured, listS3BucketUsage, readS3Config } from "../lib/s3";

/**
 * Admin monitoring (RC1, docs/rc1-seed-monitoring.md). Real data only:
 * live probes (DB ping, Redis PING, S3 HeadBucket, SMTP TCP, LiveKit
 * HTTP), the in-memory API metrics registry fed by the tRPC middleware
 * in ../index.ts, the SSE subscriber count from the realtime bus, and
 * DB aggregates (jobs, errors, sessions, media, _prisma_migrations).
 * Backups come from the BACKUP_DIR directory listing and deploys from
 * an optional DEPLOY_HISTORY_FILE (JSON lines) — there is no table for
 * either, and this stage adds no migration.
 *
 * Everything is admin-only via the existing "system.view" permission
 * (admins only in ROLE_PERMISSIONS). Responses never contain env
 * values, hostnames or secrets — config diagnostics are booleans.
 * Each section degrades independently: a dead Redis must not blank the
 * whole page.
 */

type Ctx = {
  session: { user: { id: string; email?: string | null } } & StepUpSession;
  db: unknown;
};

function db(ctx: Ctx): any {
  return ctx.db as any;
}

async function requireSystemView(
  ctx: Ctx,
  options: { stepUp?: boolean } = {},
): Promise<{ id: string }> {
  const me = await db(ctx).user.findUnique({
    where: { id: ctx.session.user.id },
    select: { id: true, email: true, emailVerified: true, role: true, twoFactorEnabled: true },
  });
  if (!me) throw new TRPCError({ code: "UNAUTHORIZED", message: "Authentication required" });
  if (!can(effectiveRole(me), "system.view")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
  }
  // Staff actions require a second factor; job retries also step-up.
  await assertStaffTwoFactor(db(ctx), me.id, {
    totp: Boolean(me.twoFactorEnabled),
    passkey: me.twoFactorEnabled
      ? false
      : await hasPasskey(db(ctx), me.id),
  });
  if (options.stepUp) await assertStepUp(ctx.session);
  return { id: me.id };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

async function probeDatabase(ctx: Ctx): Promise<ProbeResult> {
  const started = Date.now();
  try {
    await withTimeout(db(ctx).$queryRaw`SELECT 1`, 2000);
    return { status: "ok", latencyMs: Date.now() - started };
  } catch {
    return { status: "degraded", latencyMs: null };
  }
}

async function probeStorage(): Promise<ProbeResult & { bucket: string }> {
  const config = readS3Config();
  if (!isS3Configured(config)) {
    return { status: "not-configured", latencyMs: null, bucket: config.bucket };
  }
  const started = Date.now();
  try {
    await withTimeout(
      getS3Client(config).send(new HeadBucketCommand({ Bucket: config.bucket })),
      3000,
    );
    return { status: "ok", latencyMs: Date.now() - started, bucket: config.bucket };
  } catch {
    return { status: "degraded", latencyMs: null, bucket: config.bucket };
  }
}

/** SMTP status = config completeness downgraded by the TCP probe. */
async function smtpStatus(env: Record<string, string | undefined>): Promise<ProbeResult> {
  const config = configStatus(env, ["SMTP_HOST", "SMTP_FROM"]);
  if (config === "not-configured") return { status: config, latencyMs: null };
  const probe = await probeSmtp(env);
  if (probe.status !== "ok") return { status: "degraded", latencyMs: null };
  return { status: config, latencyMs: probe.latencyMs };
}

async function storageSection(ctx: Ctx) {
  const config = readS3Config();
  const configured = isS3Configured(config);
  // Counts and the (60s-cached, shared with the dashboard) bucket
  // listing in parallel; each side degrades on its own.
  const [[postImages, messageMedia, storyMedia, userMedia], usage] = await Promise.all([
    Promise.all([
      db(ctx).post.count({ where: { imageUrl: { not: null }, deletedAt: null } }),
      db(ctx).message.count({ where: { mediaUrl: { not: null }, deletedAt: null } }),
      db(ctx).story.count({ where: { mediaUrl: { not: null } } }),
      db(ctx).user.aggregate({ _count: { image: true, bannerUrl: true } }),
    ]).catch(() => [0, 0, 0, { _count: { image: 0, bannerUrl: 0 } }] as const),
    configured ? listS3BucketUsage(config).catch(() => null) : Promise.resolve(null),
  ]);
  const avatars = (userMedia as any)._count.image as number;
  const banners = (userMedia as any)._count.bannerUrl as number;
  return {
    postImages,
    messageMedia,
    storyMedia,
    avatars,
    banners,
    mediaObjects: postImages + messageMedia + storyMedia + avatars + banners,
    s3: {
      configured,
      bucket: config.bucket,
      objects: usage?.objects ?? null,
      bytes: usage?.bytes ?? null,
      truncated: usage?.truncated ?? false,
    },
  };
}

async function jobsSection(ctx: Ctx) {
  try {
    const [grouped, failed, oldestPending, nextPending] = await Promise.all([
      db(ctx).job.groupBy({ by: ["status"], _count: { _all: true } }),
      db(ctx).job.findMany({
        where: { status: "failed" },
        orderBy: { updatedAt: "desc" },
        take: 10,
        select: {
          id: true, type: true, attempts: true, maxAttempts: true,
          lastError: true, updatedAt: true,
        },
      }),
      db(ctx).job.findFirst({
        where: { status: "pending", runAt: { lte: new Date() } },
        orderBy: { runAt: "asc" },
        select: { runAt: true },
      }),
      db(ctx).job.findFirst({
        where: { status: "pending" },
        orderBy: { runAt: "asc" },
        select: { runAt: true },
      }),
    ]);
    const byStatus: Record<string, number> = {};
    for (const row of grouped) byStatus[String(row.status)] = row._count._all;
    return {
      available: true,
      byStatus,
      failedRecent: failed.map((job: any) => ({
        id: job.id,
        type: job.type,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        lastError: truncateText(job.lastError),
        updatedAt: new Date(job.updatedAt).toISOString(),
      })),
      oldestDuePendingAt: oldestPending ? new Date(oldestPending.runAt).toISOString() : null,
      nextPendingAt: nextPending ? new Date(nextPending.runAt).toISOString() : null,
    };
  } catch {
    return {
      available: false,
      byStatus: {} as Record<string, number>,
      failedRecent: [] as Array<{
        id: string; type: string; attempts: number; maxAttempts: number;
        lastError: string | null; updatedAt: string;
      }>,
      oldestDuePendingAt: null,
      nextPendingAt: null,
    };
  }
}

async function errorsSection(ctx: Ctx) {
  const now = Date.now();
  try {
    const [last24h, last7d, bySource, topMessages, recent] = await Promise.all([
      db(ctx).errorLog.count({ where: { createdAt: { gte: new Date(now - 24 * 3600_000) } } }),
      db(ctx).errorLog.count({ where: { createdAt: { gte: new Date(now - 7 * 24 * 3600_000) } } }),
      db(ctx).errorLog.groupBy({
        by: ["source"],
        where: { createdAt: { gte: new Date(now - 7 * 24 * 3600_000) } },
        _count: { _all: true },
      }),
      db(ctx).errorLog.groupBy({
        by: ["message"],
        where: { createdAt: { gte: new Date(now - 7 * 24 * 3600_000) } },
        _count: { _all: true },
        orderBy: { _count: { message: "desc" } },
        take: 10,
      }),
      db(ctx).errorLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, source: true, message: true, path: true, createdAt: true },
      }),
    ]);
    return {
      available: true,
      last24h,
      last7d,
      bySource: Object.fromEntries(bySource.map((r: any) => [String(r.source), r._count._all])),
      topMessages: topMessages.map((r: any) => ({
        message: truncateText(r.message) ?? "",
        count: r._count._all,
      })),
      recent: recent.map((r: any) => ({
        id: r.id,
        source: r.source,
        message: truncateText(r.message) ?? "",
        path: r.path ?? null,
        createdAt: new Date(r.createdAt).toISOString(),
      })),
    };
  } catch {
    return {
      available: false,
      last24h: 0,
      last7d: 0,
      bySource: {} as Record<string, number>,
      topMessages: [] as Array<{ message: string; count: number }>,
      recent: [] as Array<{
        id: string; source: string; message: string; path: string | null; createdAt: string;
      }>,
    };
  }
}

async function migrationsSection(ctx: Ctx) {
  try {
    const rows = (await withTimeout(
      db(ctx).$queryRaw`
        SELECT migration_name, started_at, finished_at, rolled_back_at, applied_steps_count
        FROM "_prisma_migrations"
        ORDER BY started_at DESC
        LIMIT 100
      `,
      3000,
    )) as MigrationRow[];
    return { available: true, ...shapeMigrations(rows) };
  } catch {
    // Table absent before the first `prisma migrate deploy`.
    return {
      available: false,
      total: 0,
      applied: 0,
      unfinished: 0,
      rolledBack: 0,
      latest: null,
      items: [] as ReturnType<typeof shapeMigrations>["items"],
    };
  }
}

async function backupsSection(env: Record<string, string | undefined>) {
  const dir = env.BACKUP_DIR?.trim();
  if (!dir) return { configured: false, readable: false, items: [] as ReturnType<typeof shapeBackups> };
  try {
    const names = await readdir(dir);
    const files = await Promise.all(
      names.map(async (name) => {
        const info = await stat(join(dir, name)).catch(() => null);
        return info?.isFile()
          ? { name, bytes: info.size, modifiedAt: info.mtime }
          : null;
      }),
    );
    return {
      configured: true,
      readable: true,
      items: shapeBackups(files.filter((f): f is NonNullable<typeof f> => f !== null)),
    };
  } catch {
    return { configured: true, readable: false, items: [] as ReturnType<typeof shapeBackups> };
  }
}

async function deploysSection(env: Record<string, string | undefined>) {
  const file = env.DEPLOY_HISTORY_FILE?.trim();
  if (!file) return { configured: false, readable: false, items: [] as ReturnType<typeof parseDeployHistory> };
  try {
    const text = await readFile(file, "utf8");
    return { configured: true, readable: true, items: parseDeployHistory(text) };
  } catch {
    return { configured: true, readable: false, items: [] as ReturnType<typeof parseDeployHistory> };
  }
}

function integrationsSection(env: Record<string, string | undefined>) {
  const pair = (id: string, secret: string): ServiceStatus => configStatus(env, [id, secret]);
  return [
    { id: "google", status: pair("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET") },
    { id: "github", status: pair("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET") },
    { id: "apple", status: pair("APPLE_CLIENT_ID", "APPLE_CLIENT_SECRET") },
    {
      id: "push",
      status: configStatus(env, ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]),
    },
    {
      id: "gif",
      status: (isSet(env, "TENOR_API_KEY") || isSet(env, "GIPHY_API_KEY")
        ? "ok"
        : "not-configured") as ServiceStatus,
    },
    {
      id: "translation",
      status: (isSet(env, "LIBRETRANSLATE_URL") ? "ok" : "not-configured") as ServiceStatus,
    },
    {
      id: "turn",
      status: (isSet(env, "TURN_URLS") || isSet(env, "TURN_URL") || isSet(env, "WEBRTC_TURN_URL")
        ? "ok"
        : "not-configured") as ServiceStatus,
    },
  ];
}

export const monitoringRouter = router({
  overview: protectedProcedure.query(async ({ ctx }) => {
    await requireSystemView(ctx as Ctx);
    const env = process.env;
    const now = new Date();

    // Every section degrades independently (degradedSection): a dead or
    // unconfigured optional service is reported in the payload with a
    // 200, never as a failed overview. Only requireSystemView above
    // (auth/authorization, i.e. a real critical failure) can error.
    const probeDown: ProbeResult = { status: "degraded", latencyMs: null };
    const [database, redis, storageProbe, smtp, livekit, storage, jobs, errors, migrations, backups, deploys, sessions, encryption] =
      await Promise.all([
        degradedSection(probeDatabase(ctx as Ctx), probeDown),
        degradedSection(probeRedis(env), probeDown),
        degradedSection(probeStorage(), { ...probeDown, bucket: "" }),
        degradedSection(smtpStatus(env), probeDown),
        degradedSection(probeLiveKit(env), probeDown),
        degradedSection(storageSection(ctx as Ctx), {
          postImages: 0,
          messageMedia: 0,
          storyMedia: 0,
          avatars: 0,
          banners: 0,
          mediaObjects: 0,
          s3: { configured: false, bucket: "", objects: null, bytes: null, truncated: false },
        }),
        degradedSection(jobsSection(ctx as Ctx), {
          available: false,
          byStatus: {} as Record<string, number>,
          failedRecent: [] as Array<{
            id: string; type: string; attempts: number; maxAttempts: number;
            lastError: string | null; updatedAt: string;
          }>,
          oldestDuePendingAt: null,
          nextPendingAt: null,
        }),
        degradedSection(errorsSection(ctx as Ctx), {
          available: false,
          last24h: 0,
          last7d: 0,
          bySource: {} as Record<string, number>,
          topMessages: [] as Array<{ message: string; count: number }>,
          recent: [] as Array<{
            id: string; source: string; message: string; path: string | null; createdAt: string;
          }>,
        }),
        degradedSection(migrationsSection(ctx as Ctx), {
          available: false,
          total: 0,
          applied: 0,
          unfinished: 0,
          rolledBack: 0,
          latest: null,
          items: [] as ReturnType<typeof shapeMigrations>["items"],
        }),
        degradedSection(backupsSection(env), {
          configured: false,
          readable: false,
          items: [] as ReturnType<typeof shapeBackups>,
        }),
        degradedSection(deploysSection(env), {
          configured: false,
          readable: false,
          items: [] as ReturnType<typeof parseDeployHistory>,
        }),
        degradedSection(
          (async () => {
            try {
              const [active, byUser] = await Promise.all([
                db(ctx).session.count({ where: { expiresAt: { gt: now } } }),
                db(ctx).session.groupBy({
                  by: ["userId"],
                  where: { expiresAt: { gt: now } },
                  _count: { _all: true },
                }),
              ]);
              return { available: true, activeSessions: active, activeUsers: byUser.length };
            } catch {
              return { available: false, activeSessions: 0, activeUsers: 0 };
            }
          })(),
          { available: false, activeSessions: 0, activeUsers: 0 },
        ),
        nativeEncryptionHealth(db(ctx as Ctx)),
      ]);

    const services: Array<{ id: string; status: ServiceStatus; latencyMs: number | null }> = [
      { id: "database", ...database },
      { id: "redis", ...redis },
      { id: "storage", status: storageProbe.status, latencyMs: storageProbe.latencyMs },
      { id: "smtp", ...smtp },
      { id: "livekit", ...livekit },
    ];

    return {
      generatedAt: now.toISOString(),
      version: {
        app: env.APP_VERSION?.trim() || "0.2.0",
        commit: (env.GIT_COMMIT ?? env.COMMIT_SHA)?.trim().slice(0, 40) || null,
        node: process.version,
        uptimeSeconds: Math.floor(process.uptime()),
        nodeEnv: env.NODE_ENV?.trim() || null,
      },
      services,
      overall: (services.some((s) => s.status === "degraded")
        ? "degraded"
        : "ok") as "ok" | "degraded",
      api: apiMetrics.snapshot(),
      realtime: {
        // Live SSE sockets on THIS instance (realtime bus registry).
        sseConnections: subscriberCount(),
        ...sessions,
      },
      encryption,
      storage,
      jobs,
      errors,
      migrations,
      backups,
      deploys,
      integrations: integrationsSection(env),
      config: envPresence(env),
    };
  }),

  /** Requeue one failed job with a fresh attempt budget. Audited. */
  retryJob: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requireSystemView(ctx as Ctx, { stepUp: true });
      const job = await db(ctx).job.findUnique({
        where: { id: input.id },
        select: { id: true, type: true, status: true },
      });
      if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "That job does not exist" });
      if (job.status !== "failed") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only failed jobs can be retried" });
      }
      await db(ctx).job.update({
        where: { id: job.id },
        data: {
          status: "pending",
          attempts: 0,
          runAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          finishedAt: null,
        },
      });
      await writeAudit(db(ctx), {
        actorId: actor.id,
        action: "job.retry",
        targetType: "job",
        targetId: job.id,
        details: { type: job.type },
      });
      return { id: job.id, type: job.type };
    }),

  /** Requeue every failed job (capped). Audited. */
  retryFailedJobs: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).default({ limit: 100 }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requireSystemView(ctx as Ctx, { stepUp: true });
      const failed = await db(ctx).job.findMany({
        where: { status: "failed" },
        orderBy: { updatedAt: "asc" },
        take: input.limit,
        select: { id: true },
      });
      if (!failed.length) return { retried: 0 };
      const result = await db(ctx).job.updateMany({
        where: { id: { in: failed.map((j: any) => j.id) }, status: "failed" },
        data: {
          status: "pending",
          attempts: 0,
          runAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          finishedAt: null,
        },
      });
      await writeAudit(db(ctx), {
        actorId: actor.id,
        action: "job.retry_failed",
        targetType: "job",
        targetId: null,
        details: { retried: result.count },
      });
      return { retried: result.count as number };
    }),
});
