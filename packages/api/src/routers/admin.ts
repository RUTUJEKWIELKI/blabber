import { violatesContentPolicy } from "@blabber/auth/content-policy";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, publicProcedure, router } from "../index";
import {
  MAINTENANCE_FLAG_KEY,
  bucketByUtcDay,
  can,
  cohortRetention,
  dauWauMau,
  effectiveRole,
  flagCache,
  getFlag,
  isStaff,
  isSuspended,
  normalizeRole,
  permissionsFor,
  suspensionCache,
  writeAudit,
  type Permission,
  type Role,
} from "../lib/admin";
import { readSmtpConfig } from "@blabber/auth";

import { readLiveKitConfig } from "../lib/livekit";
import {
  assertStaffTwoFactor,
  assertStepUp,
  hasSecondFactor,
  type StepUpSession,
  hasPasskey,
} from "../lib/step-up";
import { readVapidConfig } from "../lib/push";
import { breakerSnapshots, withTimeout } from "../lib/resilience";
import {
  checkS3Health,
  listS3BucketUsage,
  isS3Configured,
  readS3Config,
} from "../lib/s3";

/**
 * Admin panel API (Etap 6, docs/admin.md). Every staff procedure goes
 * through requirePermission(); every mutation writes an AdminAuditLog row.
 * The generated Prisma client does not know the admin models/columns until
 * db:generate runs after this stage, so `db` is cast to any throughout —
 * queries are written against admin.prisma + the auth.prisma additions.
 */

type Ctx = {
  session: { user: { id: string; email?: string | null } } & StepUpSession;
  db: unknown;
};

function db(ctx: Ctx): any {
  return ctx.db as any;
}

type Actor = {
  id: string;
  email: string | null;
  role: Role;
  storedRole: Role;
  twoFactorEnabled: boolean;
};

async function loadActor(ctx: Ctx): Promise<Actor> {
  const me = await db(ctx).user.findUnique({
    where: { id: ctx.session.user.id },
    select: { id: true, email: true, emailVerified: true, role: true, twoFactorEnabled: true },
  });
  if (!me) throw new TRPCError({ code: "UNAUTHORIZED", message: "Authentication required" });
  return {
    id: me.id,
    email: me.email ?? null,
    role: effectiveRole(me),
    storedRole: normalizeRole(me.role),
    twoFactorEnabled: Boolean(me.twoFactorEnabled),
  };
}

/**
 * Staff gate: role permission + a second factor on the account
 * (TOTP or passkey, lib/step-up.ts). admin.me stays ungated so the UI
 * can explain the requirement, and enrolment itself happens through
 * Better Auth/settings — a first admin without 2FA can always enrol,
 * they just cannot use staff powers until they do. Destructive or
 * privilege-changing mutations additionally require step-up
 * confirmation (fresh session or a recent password/TOTP proof).
 */
async function requirePermission(
  ctx: Ctx,
  permission: Permission,
  options: { stepUp?: boolean } = {},
): Promise<Actor> {
  const actor = await loadActor(ctx);
  if (!can(actor.role, permission)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
  }
  await assertStaffTwoFactor(db(ctx), actor.id, {
    totp: actor.twoFactorEnabled,
    passkey: actor.twoFactorEnabled
      ? false
      : await hasPasskey(db(ctx), actor.id),
  });
  if (options.stepUp) await assertStepUp(ctx.session);
  return actor;
}

async function audit(
  ctx: Ctx,
  actor: Actor,
  action: string,
  targetType: string,
  targetId?: string | null,
  details?: Record<string, unknown> | null,
) {
  await writeAudit(db(ctx), { actorId: actor.id, action, targetType, targetId, details });
}

const pageInput = z.object({
  limit: z.number().int().min(1).max(100).default(30),
  offset: z.number().int().min(0).default(0),
});

const userSelect = {
  id: true, name: true, username: true, email: true, image: true,
  role: true, verified: true, emailVerified: true, isPrivate: true,
  suspendedUntil: true, suspensionReason: true, createdAt: true,
  _count: { select: { posts: true, followers: true, following: true, warningsReceived: true } },
} as const;

function presentUser(row: any, now = new Date()) {
  return {
    id: row.id,
    name: row.name,
    username: row.username ?? null,
    email: row.email,
    image: row.image ?? null,
    role: effectiveRole(row),
    storedRole: normalizeRole(row.role),
    verified: Boolean(row.verified),
    emailVerified: Boolean(row.emailVerified),
    isPrivate: Boolean(row.isPrivate),
    suspendedUntil: row.suspendedUntil ? new Date(row.suspendedUntil).toISOString() : null,
    suspensionReason: row.suspensionReason ?? null,
    suspended: isSuspended(row, now),
    createdAt: new Date(row.createdAt).toISOString(),
    postCount: row._count?.posts ?? 0,
    followerCount: row._count?.followers ?? 0,
    followingCount: row._count?.following ?? 0,
    warningCount: row._count?.warningsReceived ?? 0,
  };
}

async function requireUser(ctx: Ctx, userId: string) {
  const user = await db(ctx).user.findUnique({ where: { id: userId }, select: userSelect });
  if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "That user does not exist" });
  return user;
}

/** Staff cannot suspend/warn/demote themselves; only admins touch admins. */
function guardTarget(actor: Actor, target: any, action: string) {
  if (target.id === actor.id) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `You cannot ${action} yourself` });
  }
  if (effectiveRole(target) === "admin" && actor.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only an admin can do that to an admin" });
  }
}

async function suspendUser(ctx: Ctx, actor: Actor, userId: string, until: Date, reason: string) {
  const target = await requireUser(ctx, userId);
  guardTarget(actor, target, "suspend");
  await db(ctx).user.update({
    where: { id: userId },
    data: { suspendedUntil: until, suspensionReason: reason },
  });
  suspensionCache.invalidate(userId);
  await audit(ctx, actor, "user.suspend", "user", userId, { until: until.toISOString(), reason });
  return presentUser({ ...target, suspendedUntil: until, suspensionReason: reason });
}

async function warnUser(ctx: Ctx, actor: Actor, userId: string, reason: string) {
  const target = await requireUser(ctx, userId);
  guardTarget(actor, target, "warn");
  const warning = await db(ctx).userWarning.create({
    data: { userId, issuedById: actor.id, reason },
  });
  await audit(ctx, actor, "user.warn", "user", userId, { warningId: warning.id, reason });
  return { id: warning.id, userId, reason, createdAt: new Date(warning.createdAt).toISOString() };
}

/** Activity rows (posts + messages + sessions) since `since`, for DAU/retention. */
async function activityRows(ctx: Ctx, since: Date) {
  const [posts, messages, sessions] = await Promise.all([
    db(ctx).post.findMany({
      where: { createdAt: { gte: since }, deletedAt: null, moderation: { is: null } },
      select: { authorId: true, createdAt: true },
    }),
    db(ctx).message.findMany({ where: { createdAt: { gte: since } }, select: { senderId: true, createdAt: true } }),
    db(ctx).session.findMany({ where: { createdAt: { gte: since } }, select: { userId: true, createdAt: true } }),
  ]);
  return [
    ...posts.map((r: any) => ({ userId: r.authorId, at: r.createdAt })),
    ...messages.map((r: any) => ({ userId: r.senderId, at: r.createdAt })),
    ...sessions.map((r: any) => ({ userId: r.userId, at: r.createdAt })),
  ];
}

async function storageStats(ctx: Ctx) {
  const config = readS3Config();
  const configured = isS3Configured(config);
  // DB counts and the (60s-cached) bucket listing run in parallel;
  // they used to be sequential, so a remote bucket added its full
  // listing latency on top of the counts. Listing failure degrades
  // to "configured, size unknown", never a failed dashboard.
  const [postImages, messageMedia, storyMedia, userMedia, usage] = await Promise.all([
    db(ctx).post.count({ where: { imageUrl: { not: null }, deletedAt: null } }),
    db(ctx).message.count({ where: { mediaUrl: { not: null }, deletedAt: null } }),
    db(ctx).story.count({ where: { mediaUrl: { not: null } } }),
    // One aggregate for both user media columns instead of two counts.
    db(ctx).user.aggregate({ _count: { image: true, bannerUrl: true } }),
    configured ? listS3BucketUsage(config).catch(() => null) : Promise.resolve(null),
  ]);
  const avatars = userMedia._count.image;
  const banners = userMedia._count.bannerUrl;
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

export const adminRouter = router({
  /** Own role/permissions/suspension — any signed-in user, drives UI gating. */
  me: protectedProcedure.query(async ({ ctx }) => {
    const actor = await loadActor(ctx as Ctx);
    const me = await db(ctx as Ctx).user.findUnique({
      where: { id: actor.id },
      select: { suspendedUntil: true, suspensionReason: true, verified: true },
    });
    const passkeyRegistered = await hasPasskey(db(ctx as Ctx), actor.id);
    return {
      id: actor.id,
      role: actor.role,
      storedRole: actor.storedRole,
      isStaff: isStaff(actor.role),
      twoFactorEnabled: actor.twoFactorEnabled,
      hasPasskey: passkeyRegistered,
      // Staff without a second factor: the panel explains and links
      // to enrolment instead of failing every tab (see requirePermission).
      staffTwoFactorRequired:
        isStaff(actor.role) &&
        !hasSecondFactor({ totp: actor.twoFactorEnabled, passkey: passkeyRegistered }),
      permissions: permissionsFor(actor.role),
      verified: Boolean(me?.verified),
      suspended: isSuspended(me ?? {}),
      suspendedUntil: me?.suspendedUntil ? new Date(me.suspendedUntil).toISOString() : null,
      suspensionReason: me?.suspensionReason ?? null,
    };
  }),

  dashboard: protectedProcedure.query(async ({ ctx }) => {
    await requirePermission(ctx as Ctx, "dashboard.view");
    const now = new Date();
    const since30 = new Date(now.getTime() - 30 * 24 * 3600_000);
    const since56 = new Date(now.getTime() - 56 * 24 * 3600_000);
    // One parallel wave: counts, the 56-day activity window (the
    // 30-day subset is derived in memory below; previously two full
    // scans of 3 tables), cohort/new rows and storage are all
    // independent. They used to run as two sequential Promise.all
    // waves, so the endpoint paid two full DB round-trip latencies
    // (plus the S3 listing inside storageStats) back to back.
    const [
      users, posts, messages, reports, conversations, stories, events,
      openReportCount, openAppeals, suspended, hiddenPosts, trashedPosts,
      cohortActivity, cohortUsers, newUserRows, newPostRows, storage,
    ] = await Promise.all([
      db(ctx).user.count(),
      db(ctx).post.count(),
      db(ctx).message.count(),
      db(ctx).report.count(),
      db(ctx).conversation.count(),
      db(ctx).story.count({ where: { expiresAt: { gt: now } } }),
      db(ctx).event.count({ where: { startsAt: { gte: now } } }),
      // Beta 1: open = report without a review row, counted in SQL via
      // the new relation instead of loading every report/review id.
      db(ctx).report.count({ where: { review: { is: null } } }).catch(() => 0),
      db(ctx).appeal.count({ where: { status: "open" } }).catch(() => 0),
      db(ctx).user.count({ where: { suspendedUntil: { gt: now } } }),
      db(ctx).postModeration.count().catch(() => 0),
      db(ctx).post.count({ where: { deletedAt: { not: null } } }).catch(() => 0),
      activityRows(ctx as Ctx, since56),
      db(ctx).user.findMany({ where: { createdAt: { gte: since56 } }, select: { id: true, createdAt: true } }),
      db(ctx).user.findMany({
        where: { createdAt: { gte: new Date(now.getTime() - 14 * 24 * 3600_000) } },
        select: { createdAt: true },
      }),
      db(ctx).post.findMany({
        where: {
          createdAt: { gte: new Date(now.getTime() - 14 * 24 * 3600_000) },
          deletedAt: null,
          moderation: { is: null },
        },
        select: { createdAt: true },
      }),
      storageStats(ctx as Ctx),
    ]);
    const activity30 = cohortActivity.filter(
      (row: any) => new Date(row.at).getTime() >= since30.getTime(),
    );

    return {
      counts: {
        users, posts, messages, reports,
        openReports: openReportCount, openAppeals,
        conversations, activeStories: stories, upcomingEvents: events,
        suspendedUsers: suspended, hiddenPosts, trashedPosts,
      },
      activity: dauWauMau(activity30, now),
      newUsers14d: bucketByUtcDay(newUserRows.map((r: any) => r.createdAt), now, 14),
      newPosts14d: bucketByUtcDay(newPostRows.map((r: any) => r.createdAt), now, 14),
      retention: cohortRetention(cohortUsers, cohortActivity, now, 8),
      storage,
      generatedAt: now.toISOString(),
    };
  }),

  system: protectedProcedure.query(async ({ ctx }) => {
    await requirePermission(ctx as Ctx, "system.view");
    // DB probe, job counts and the maintenance flag are independent;
    // they used to run sequentially (4 round trips back to back).
    // dbLatencyMs still measures only the SELECT 1 probe.
    const probeDatabase = async (): Promise<{ database: "ok" | "error"; dbLatencyMs: number }> => {
      const started = Date.now();
      try {
        await db(ctx).$queryRaw`SELECT 1`;
        return { database: "ok", dbLatencyMs: Date.now() - started };
      } catch {
        return { database: "error", dbLatencyMs: Date.now() - started };
      }
    };
    // Job queue table belongs to a later stage; probe defensively.
    const probeJobs = async (): Promise<{
      present: boolean;
      total: number | null;
      byStatus: Record<string, number> | null;
    }> => {
      const jobModel = db(ctx).job ?? db(ctx).jobQueue ?? db(ctx).backgroundJob;
      if (!jobModel?.count) return { present: false, total: null, byStatus: null };
      const [total, grouped] = await Promise.all([
        jobModel.count().catch(() => null),
        jobModel
          .groupBy({ by: ["status"], _count: { _all: true } })
          .catch(() => null),
      ]);
      return {
        present: true,
        total,
        byStatus: grouped
          ? Object.fromEntries(grouped.map((g: any) => [String(g.status), g._count._all]))
          : null,
      };
    };
    const [{ database, dbLatencyMs }, jobs, maintenance] = await Promise.all([
      probeDatabase(),
      probeJobs(),
      getFlag(db(ctx), MAINTENANCE_FLAG_KEY),
    ]);
    const s3Config = readS3Config();
    return {
      version: process.env.APP_VERSION ?? "0.2.0",
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      database,
      dbLatencyMs,
      redisConfigured: Boolean(process.env.REDIS_URL),
      s3Configured: isS3Configured(s3Config),
      s3Bucket: s3Config.bucket,
      maintenance: maintenance.enabled,
      jobs,
      timestamp: new Date().toISOString(),
    };
  }),

  /**
   * RC1 doctor: one admin view of every optional dependency — database,
   * job queue (by status + failed email/push), S3 bucket probe (signed
   * HeadBucket + presign; write probe only with S3_HEALTHCHECK_WRITE),
   * Redis/SMTP/VAPID/LiveKit configuration and circuit-breaker states.
   * Enums and counts only, never env values or credentials.
   */
  doctor: protectedProcedure.query(async ({ ctx }) => {
    await requirePermission(ctx as Ctx, "system.view");
    const started = Date.now();
    let database: "ok" | "error" = "error";
    try {
      await withTimeout(db(ctx).$queryRaw`SELECT 1`, 2_000, "db probe");
      database = "ok";
    } catch { /* reported below */ }

    let jobs: {
      present: boolean;
      byStatus: Record<string, number> | null;
      failedEmail: number | null;
      failedPush: number | null;
      oldestPendingAt: string | null;
    } = { present: false, byStatus: null, failedEmail: null, failedPush: null, oldestPendingAt: null };
    try {
      const jobModel = db(ctx).job;
      if (jobModel?.groupBy) {
        jobs.present = true;
        const grouped = await jobModel.groupBy({ by: ["status"], _count: { _all: true } });
        jobs.byStatus = Object.fromEntries(grouped.map((g: any) => [String(g.status), g._count._all]));
        jobs.failedEmail = await jobModel.count({ where: { type: "email", status: "failed" } }).catch(() => null);
        jobs.failedPush = await jobModel.count({ where: { type: "push-send", status: "failed" } }).catch(() => null);
        const oldest = await jobModel
          .findFirst({ where: { status: "pending" }, orderBy: { runAt: "asc" }, select: { runAt: true } })
          .catch(() => null);
        jobs.oldestPendingAt = oldest?.runAt ? new Date(oldest.runAt).toISOString() : null;
      }
    } catch { /* queue table not migrated yet */ }

    const storage = await checkS3Health();
    return {
      database,
      dbLatencyMs: Date.now() - started,
      jobs,
      storage,
      redisConfigured: Boolean(process.env.REDIS_URL),
      smtpConfigured: Boolean(readSmtpConfig(process.env)),
      pushConfigured: Boolean(readVapidConfig()),
      livekitConfigured: readLiveKitConfig().configured,
      betaInviteOnly: process.env.BETA_INVITE_ONLY === "true",
      breakers: breakerSnapshots(),
      timestamp: new Date().toISOString(),
    };
  }),

  /* ------------------------------ users ------------------------------ */

  listUsers: protectedProcedure
    .input(pageInput.extend({
      query: z.string().trim().max(120).optional(),
      role: z.enum(["user", "moderator", "admin"]).optional(),
      suspendedOnly: z.boolean().default(false),
    }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "users.view");
      const where: any = {};
      if (input.query) {
        where.OR = [
          { name: { contains: input.query, mode: "insensitive" } },
          { username: { contains: input.query, mode: "insensitive" } },
          { email: { contains: input.query, mode: "insensitive" } },
        ];
      }
      if (input.role) where.role = input.role;
      if (input.suspendedOnly) where.suspendedUntil = { gt: new Date() };
      const [rows, total] = await Promise.all([
        db(ctx).user.findMany({
          where, select: userSelect, orderBy: { createdAt: "desc" },
          take: input.limit, skip: input.offset,
        }),
        db(ctx).user.count({ where }),
      ]);
      return { items: rows.map((r: any) => presentUser(r)), total };
    }),

  userDetail: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "users.view");
      const user = await requireUser(ctx as Ctx, input.userId);
      const [warnings, badges, appeals, recentPosts, reportsAgainst] = await Promise.all([
        db(ctx).userWarning.findMany({ where: { userId: input.userId }, orderBy: { createdAt: "desc" }, take: 50 }),
        db(ctx).userBadge.findMany({
          where: { userId: input.userId }, include: { badge: true }, orderBy: { createdAt: "desc" },
        }),
        db(ctx).appeal.findMany({ where: { userId: input.userId }, orderBy: { createdAt: "desc" }, take: 20 }),
        db(ctx).post.findMany({
          where: { authorId: input.userId }, orderBy: { createdAt: "desc" }, take: 10,
          select: { id: true, content: true, imageUrl: true, createdAt: true, viewCount: true },
        }),
        db(ctx).report.count({ where: { post: { authorId: input.userId } } }),
      ]);
      return {
        user: presentUser(user),
        warnings: warnings.map((w: any) => ({
          id: w.id, reason: w.reason, issuedById: w.issuedById,
          createdAt: new Date(w.createdAt).toISOString(),
        })),
        badges: badges.map((b: any) => ({
          slug: b.badge.slug, name: b.badge.name, icon: b.badge.icon ?? null,
          color: b.badge.color ?? null, note: b.note ?? null,
          awardedAt: new Date(b.createdAt).toISOString(),
        })),
        appeals: appeals.map((a: any) => ({
          id: a.id, kind: a.kind, subject: a.subject, status: a.status,
          createdAt: new Date(a.createdAt).toISOString(),
        })),
        recentPosts: recentPosts.map((p: any) => ({
          id: p.id, content: p.content, imageUrl: p.imageUrl ?? null,
          viewCount: p.viewCount, createdAt: new Date(p.createdAt).toISOString(),
        })),
        reportsAgainst,
      };
    }),

  setRole: protectedProcedure
    .input(z.object({ userId: z.string().min(1), role: z.enum(["user", "moderator", "admin"]) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "users.role", { stepUp: true });
      const target = await requireUser(ctx as Ctx, input.userId);
      guardTarget(actor, target, "change the role of");
      await db(ctx).user.update({ where: { id: input.userId }, data: { role: input.role } });
      await audit(ctx as Ctx, actor, "user.role", "user", input.userId, {
        from: normalizeRole(target.role), to: input.role,
      });
      return presentUser({ ...target, role: input.role });
    }),

  suspendUser: protectedProcedure
    .input(z.object({
      userId: z.string().min(1),
      days: z.number().int().min(1).max(3650),
      reason: z.string().trim().min(2).max(500),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "users.suspend", { stepUp: true });
      const until = new Date(Date.now() + input.days * 24 * 3600_000);
      return suspendUser(ctx as Ctx, actor, input.userId, until, input.reason);
    }),

  unsuspendUser: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "users.suspend", { stepUp: true });
      const target = await requireUser(ctx as Ctx, input.userId);
      await db(ctx).user.update({
        where: { id: input.userId },
        data: { suspendedUntil: null, suspensionReason: null },
      });
      suspensionCache.invalidate(input.userId);
      await audit(ctx as Ctx, actor, "user.unsuspend", "user", input.userId);
      return presentUser({ ...target, suspendedUntil: null, suspensionReason: null });
    }),

  warnUser: protectedProcedure
    .input(z.object({ userId: z.string().min(1), reason: z.string().trim().min(2).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "users.warn", { stepUp: true });
      return warnUser(ctx as Ctx, actor, input.userId, input.reason);
    }),

  verificationRequests: protectedProcedure.input(pageInput).query(async ({ ctx, input }) => {
    await requirePermission(ctx as Ctx, "users.verify");
    const where = { category: "verification", status: { not: "closed" }, userId: { not: null } };
    const [rows, total] = await Promise.all([
      ctx.db.feedback.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: input.limit, skip: input.offset, select: { id: true, userId: true } }),
      ctx.db.feedback.count({ where }),
    ]);
    const users = await ctx.db.user.findMany({
      where: { id: { in: rows.flatMap(row => row.userId ? [row.userId] : []) } },
      select: { id: true, name: true, username: true },
    });
    const accounts = new Map(users.map(user => [user.id, user]));
    return { total, items: rows.flatMap(row => {
      const account = row.userId && accounts.get(row.userId);
      return account ? [{ id: row.id, account }] : [];
    }) };
  }),

  closeVerificationRequest: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "users.verify");
      return ctx.db.$transaction(async tx => {
        const { count } = await tx.feedback.updateMany({
          where: { id: input.id, category: "verification", status: { not: "closed" } },
          data: { status: "closed", reviewedAt: new Date(), reviewedById: actor.id },
        });
        if (count) await tx.adminAuditLog.create({ data: {
          actorId: actor.id, action: "user.verify_request.close", targetType: "feedback", targetId: input.id,
        } });
        return { closed: count === 1 };
      });
    }),

  setVerified: protectedProcedure
    .input(z.object({ userId: z.string().min(1), verified: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "users.verify", { stepUp: true });
      return ctx.db.$transaction(async tx => {
        const target = await tx.user.update({
          where: { id: input.userId }, data: { verified: input.verified }, select: userSelect,
        });
        if (input.verified) await tx.feedback.updateMany({
          where: { userId: input.userId, category: "verification", status: { not: "closed" } },
          data: { status: "closed", reviewedAt: new Date(), reviewedById: actor.id },
        });
        await tx.adminAuditLog.create({ data: {
          actorId: actor.id, action: "user.verify", targetType: "user", targetId: input.userId,
          details: { verified: input.verified },
        } });
        return presentUser(target);
      });
    }),

  /* ------------------------------ posts ------------------------------ */

  listPosts: protectedProcedure
    .input(pageInput.extend({
      query: z.string().trim().max(120).optional(),
      reportedOnly: z.boolean().default(false),
      hiddenOnly: z.boolean().default(false),
      trashedOnly: z.boolean().default(false),
    }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "posts.moderate");
      const where: any = {};
      if (input.query) where.content = { contains: input.query, mode: "insensitive" };
      if (input.reportedOnly) where.reports = { some: {} };
      if (input.hiddenOnly) where.moderation = { isNot: null };
      if (input.trashedOnly) where.deletedAt = { not: null };
      // Beta 1: moderation state rides along via the relation instead of
      // loading the whole post_moderation table for every page.
      const [rows, total] = await Promise.all([
        db(ctx).post.findMany({
          where, orderBy: { createdAt: "desc" }, take: input.limit, skip: input.offset,
          select: {
            id: true, content: true, imageUrl: true, parentId: true, viewCount: true, createdAt: true,
            deletedAt: true,
            moderation: { select: { reason: true, hiddenAt: true, hiddenById: true } },
            author: { select: { id: true, name: true, username: true, image: true } },
            _count: { select: { likes: true, replies: true, reports: true } },
          },
        }),
        db(ctx).post.count({ where }),
      ]);
      return {
        total,
        items: rows.map((p: any) => ({
          id: p.id, content: p.content, imageUrl: p.imageUrl ?? null,
          isReply: Boolean(p.parentId), viewCount: p.viewCount,
          createdAt: new Date(p.createdAt).toISOString(),
          author: { id: p.author.id, name: p.author.name, username: p.author.username ?? null, image: p.author.image ?? null },
          likeCount: p._count.likes, replyCount: p._count.replies, reportCount: p._count.reports,
          hidden: Boolean(p.moderation),
          hiddenReason: p.moderation?.reason ?? null,
          trashed: Boolean(p.deletedAt),
          deletedAt: p.deletedAt ? new Date(p.deletedAt).toISOString() : null,
        })),
      };
    }),

  deletePost: protectedProcedure
    .input(z.object({ postId: z.string().min(1), reason: z.string().trim().max(500).optional() }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "posts.moderate", { stepUp: true });
      const post = await db(ctx).post.findUnique({
        where: { id: input.postId }, select: { id: true, authorId: true },
      });
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      await db(ctx).post.delete({ where: { id: input.postId } });
      await db(ctx).postModeration.deleteMany({ where: { postId: input.postId } }).catch(() => undefined);
      await audit(ctx as Ctx, actor, "post.delete", "post", input.postId, {
        authorId: post.authorId, reason: input.reason ?? null,
      });
      return { deleted: true };
    }),

  setPostHidden: protectedProcedure
    .input(z.object({
      postId: z.string().min(1), hidden: z.boolean(),
      reason: z.string().trim().max(500).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "posts.moderate", { stepUp: true });
      const post = await db(ctx).post.findUnique({ where: { id: input.postId }, select: { id: true } });
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      if (input.hidden) {
        await db(ctx).postModeration.upsert({
          where: { postId: input.postId },
          create: { postId: input.postId, hiddenById: actor.id, reason: input.reason ?? null },
          update: { hiddenById: actor.id, reason: input.reason ?? null, hiddenAt: new Date() },
        });
      } else {
        await db(ctx).postModeration.deleteMany({ where: { postId: input.postId } });
      }
      await audit(ctx as Ctx, actor, input.hidden ? "post.hide" : "post.unhide", "post", input.postId, {
        reason: input.reason ?? null,
      });
      return { hidden: input.hidden };
    }),

  /* --------------------------- communities --------------------------- */

  listCommunities: protectedProcedure
    .input(pageInput.extend({ kind: z.enum(["all", "group", "channel", "space"]).default("all") }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "communities.moderate");
      const items: any[] = [];
      if (input.kind === "all" || input.kind === "group" || input.kind === "channel") {
        const where: any = input.kind === "all" ? { type: { in: ["group", "channel"] } } : { type: input.kind };
        const rows = await db(ctx).conversation.findMany({
          where, orderBy: { createdAt: "desc" }, take: input.limit, skip: input.offset,
          select: {
            id: true, type: true, name: true, description: true, isPublic: true, createdAt: true,
            createdBy: { select: { id: true, name: true, username: true } },
            _count: { select: { participants: true, messages: true } },
          },
        });
        for (const r of rows) {
          items.push({
            id: r.id, kind: r.type, name: r.name ?? null, description: r.description ?? null,
            isPublic: Boolean(r.isPublic), createdAt: new Date(r.createdAt).toISOString(),
            owner: { id: r.createdBy.id, name: r.createdBy.name, username: r.createdBy.username ?? null },
            memberCount: r._count.participants, messageCount: r._count.messages,
          });
        }
      }
      if (input.kind === "all" || input.kind === "space") {
        const rows = await db(ctx).space.findMany({
          orderBy: { createdAt: "desc" }, take: input.limit, skip: input.kind === "space" ? input.offset : 0,
          select: {
            id: true, name: true, description: true, createdAt: true,
            owner: { select: { id: true, name: true, username: true } },
            _count: { select: { conversations: true } },
          },
        });
        for (const r of rows) {
          items.push({
            id: r.id, kind: "space", name: r.name, description: r.description ?? null,
            isPublic: true, createdAt: new Date(r.createdAt).toISOString(),
            owner: { id: r.owner.id, name: r.owner.name, username: r.owner.username ?? null },
            memberCount: r._count.conversations, messageCount: 0,
          });
        }
      }
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { items: items.slice(0, input.limit) };
    }),

  deleteCommunity: protectedProcedure
    .input(z.object({ id: z.string().min(1), kind: z.enum(["group", "channel", "space"]) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "communities.moderate", { stepUp: true });
      if (input.kind === "space") {
        const space = await db(ctx).space.findUnique({ where: { id: input.id }, select: { id: true } });
        if (!space) throw new TRPCError({ code: "NOT_FOUND", message: "That space does not exist" });
        await db(ctx).space.delete({ where: { id: input.id } });
        await audit(ctx as Ctx, actor, "space.delete", "space", input.id);
      } else {
        const conv = await db(ctx).conversation.findUnique({
          where: { id: input.id }, select: { id: true, type: true },
        });
        if (!conv || conv.type === "dm") {
          throw new TRPCError({ code: "NOT_FOUND", message: "That community does not exist" });
        }
        await db(ctx).conversation.delete({ where: { id: input.id } });
        await audit(ctx as Ctx, actor, "conversation.delete", "conversation", input.id, { type: conv.type });
      }
      return { deleted: true };
    }),

  /* ----------------------------- reports ----------------------------- */

  listReports: protectedProcedure
    .input(pageInput.extend({ status: z.enum(["open", "dismissed", "actioned", "all"]).default("open") }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "reports.review");
      // Beta 1: status filtering + pagination in SQL via the review
      // relation (previously: 500 reports + every review loaded, then
      // filtered/sliced in memory, silently capping the queue at 500).
      const where: any =
        input.status === "all"
          ? {}
          : input.status === "open"
            ? { review: { is: null } }
            : { review: { is: { status: input.status } } };
      const [rows, total] = await Promise.all([
        db(ctx).report.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: input.limit,
          skip: input.offset,
          select: {
            id: true, reason: true, details: true, createdAt: true,
            review: { select: { status: true, action: true, note: true } },
            reporter: { select: { id: true, name: true, username: true } },
            post: {
              select: {
                id: true, content: true, imageUrl: true, createdAt: true, deletedAt: true,
                moderation: { select: { postId: true } },
                author: { select: { id: true, name: true, username: true, role: true, email: true, emailVerified: true } },
                _count: { select: { reports: true } },
              },
            },
          },
        }),
        db(ctx).report.count({ where }),
      ]);
      return {
        total,
        items: rows.map((r: any) => ({
          id: r.id, reason: r.reason, details: r.details ?? null,
          createdAt: new Date(r.createdAt).toISOString(),
          status: r.review ? r.review.status : "open",
          action: r.review?.action ?? "none",
          reviewNote: r.review?.note ?? null,
          reporter: { id: r.reporter.id, name: r.reporter.name, username: r.reporter.username ?? null },
          post: {
            id: r.post.id, content: r.post.content, imageUrl: r.post.imageUrl ?? null,
            createdAt: new Date(r.post.createdAt).toISOString(), reportCount: r.post._count.reports,
            hidden: Boolean(r.post.moderation),
            trashed: Boolean(r.post.deletedAt),
            author: {
              id: r.post.author.id, name: r.post.author.name,
              username: r.post.author.username ?? null, role: effectiveRole(r.post.author),
            },
          },
        })),
      };
    }),

  reviewReport: protectedProcedure
    .input(z.object({
      reportId: z.string().min(1),
      decision: z.enum(["dismiss", "action"]),
      // Optional enforcement applied together with an "action" decision.
      enforcement: z.enum(["none", "delete_post", "hide_post", "warn_author", "suspend_author"]).default("none"),
      suspendDays: z.number().int().min(1).max(3650).default(7),
      note: z.string().trim().max(500).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "reports.review", { stepUp: true });
      const report = await db(ctx).report.findUnique({
        where: { id: input.reportId },
        select: { id: true, postId: true, post: { select: { authorId: true } } },
      });
      if (!report) throw new TRPCError({ code: "NOT_FOUND", message: "That report does not exist" });

      let action = "none";
      if (input.decision === "action" && input.enforcement !== "none") {
        const authorId = report.post.authorId;
        const reason = input.note ?? "Report upheld by moderation";
        if (input.enforcement === "delete_post") {
          await db(ctx).post.delete({ where: { id: report.postId } });
          action = "post_deleted";
        } else if (input.enforcement === "hide_post") {
          await db(ctx).postModeration.upsert({
            where: { postId: report.postId },
            create: { postId: report.postId, hiddenById: actor.id, reason },
            update: { hiddenById: actor.id, reason, hiddenAt: new Date() },
          });
          action = "post_hidden";
        } else if (input.enforcement === "warn_author") {
          await warnUser(ctx as Ctx, actor, authorId, reason);
          action = "user_warned";
        } else if (input.enforcement === "suspend_author") {
          await suspendUser(
            ctx as Ctx, actor, authorId,
            new Date(Date.now() + input.suspendDays * 24 * 3600_000), reason,
          );
          action = "user_suspended";
        }
      }
      const status = input.decision === "dismiss" ? "dismissed" : "actioned";
      // Post deletion cascades to Report and ReportReview. Recreating the
      // review would violate its FK and return an error after removal.
      // Keep only the existing content-free audit event in that case.
      if (action !== "post_deleted") {
        await db(ctx).reportReview.upsert({
          where: { reportId: input.reportId },
          create: { reportId: input.reportId, status, action, note: input.note ?? null, reviewedById: actor.id },
          update: { status, action, note: input.note ?? null, reviewedById: actor.id },
        });
      }
      await audit(ctx as Ctx, actor, "report.review", "report", input.reportId, {
        status, action, postId: report.postId,
      });
      return { status, action };
    }),

  /* ----------------------------- appeals ----------------------------- */

  /** Any signed-in user (incl. suspended) can appeal a moderation decision. */
  createAppeal: protectedProcedure
    .input(z.object({
      kind: z.enum(["suspension", "warning", "post_removal", "other"]).default("suspension"),
      subject: z.string().trim().min(3).max(160),
      body: z.string().trim().min(10).max(4000),
    }))
    .mutation(async ({ ctx, input }) => {
      const userId = (ctx as Ctx).session.user.id;
      const open = await db(ctx).appeal.count({ where: { userId, status: "open" } });
      if (open >= 3) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You already have 3 open appeals" });
      }
      const appeal = await db(ctx).appeal.create({ data: { userId, ...input } });
      return {
        id: appeal.id, kind: appeal.kind, subject: appeal.subject, status: appeal.status,
        createdAt: new Date(appeal.createdAt).toISOString(),
      };
    }),

  myAppeals: protectedProcedure.query(async ({ ctx }) => {
    const rows = await db(ctx).appeal.findMany({
      where: { userId: (ctx as Ctx).session.user.id },
      orderBy: { createdAt: "desc" }, take: 50,
    });
    return rows.map((a: any) => ({
      id: a.id, kind: a.kind, subject: a.subject, body: a.body, status: a.status,
      reviewNote: a.reviewNote ?? null,
      reviewedAt: a.reviewedAt ? new Date(a.reviewedAt).toISOString() : null,
      createdAt: new Date(a.createdAt).toISOString(),
    }));
  }),

  listAppeals: protectedProcedure
    .input(pageInput.extend({ status: z.enum(["open", "accepted", "rejected", "all"]).default("open") }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "appeals.review");
      const where: any = input.status === "all" ? {} : { status: input.status };
      const [rows, total] = await Promise.all([
        db(ctx).appeal.findMany({
          where, orderBy: { createdAt: "desc" }, take: input.limit, skip: input.offset,
          include: { user: { select: { id: true, name: true, username: true, email: true, suspendedUntil: true } } },
        }),
        db(ctx).appeal.count({ where }),
      ]);
      return {
        total,
        items: rows.map((a: any) => ({
          id: a.id, kind: a.kind, subject: a.subject, body: a.body, status: a.status,
          reviewNote: a.reviewNote ?? null,
          reviewedAt: a.reviewedAt ? new Date(a.reviewedAt).toISOString() : null,
          createdAt: new Date(a.createdAt).toISOString(),
          user: {
            id: a.user.id, name: a.user.name, username: a.user.username ?? null, email: a.user.email,
            suspended: isSuspended(a.user),
          },
        })),
      };
    }),

  reviewAppeal: protectedProcedure
    .input(z.object({
      appealId: z.string().min(1),
      decision: z.enum(["accepted", "rejected"]),
      note: z.string().trim().max(1000).optional(),
      // On acceptance of a suspension appeal, lift the suspension by default.
      liftSuspension: z.boolean().default(true),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "appeals.review", { stepUp: true });
      const appeal = await db(ctx).appeal.findUnique({ where: { id: input.appealId } });
      if (!appeal) throw new TRPCError({ code: "NOT_FOUND", message: "That appeal does not exist" });
      await db(ctx).appeal.update({
        where: { id: input.appealId },
        data: {
          status: input.decision, reviewNote: input.note ?? null,
          reviewedById: actor.id, reviewedAt: new Date(),
        },
      });
      let lifted = false;
      if (input.decision === "accepted" && input.liftSuspension && appeal.kind === "suspension") {
        await db(ctx).user.update({
          where: { id: appeal.userId },
          data: { suspendedUntil: null, suspensionReason: null },
        });
        suspensionCache.invalidate(appeal.userId);
        lifted = true;
      }
      await audit(ctx as Ctx, actor, "appeal.review", "appeal", input.appealId, {
        decision: input.decision, userId: appeal.userId, liftedSuspension: lifted,
      });
      return { status: input.decision, liftedSuspension: lifted };
    }),

  /* ------------------------------ badges ----------------------------- */

  listBadges: protectedProcedure.query(async ({ ctx }) => {
    await requirePermission(ctx as Ctx, "badges.manage");
    const rows = await db(ctx).badge.findMany({
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { holders: true } } },
    });
    return rows.map((b: any) => ({
      id: b.id, slug: b.slug, name: b.name, description: b.description ?? null,
      icon: b.icon ?? null, color: b.color ?? null, holderCount: b._count.holders,
      createdAt: new Date(b.createdAt).toISOString(),
    }));
  }),

  /** Badges of any user, for profile display. Plain protected read. */
  userBadges: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const rows = await db(ctx).userBadge.findMany({
        where: { userId: input.userId }, include: { badge: true }, orderBy: { createdAt: "asc" },
      }).catch(() => []);
      return rows.map((b: any) => ({
        slug: b.badge.slug, name: b.badge.name, description: b.badge.description ?? null,
        icon: b.badge.icon ?? null, color: b.badge.color ?? null,
        awardedAt: new Date(b.createdAt).toISOString(),
      }));
    }),

  saveBadge: protectedProcedure
    .input(z.object({
      id: z.string().min(1).optional(),
      slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(300).optional(),
      icon: z.string().trim().max(8).optional(),
      color: z.string().trim().max(32).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "badges.manage");
      const data = {
        slug: input.slug, name: input.name,
        description: input.description ?? null, icon: input.icon ?? null, color: input.color ?? null,
      };
      try {
        const badge = input.id
          ? await db(ctx).badge.update({ where: { id: input.id }, data })
          : await db(ctx).badge.create({ data });
        await audit(ctx as Ctx, actor, input.id ? "badge.update" : "badge.create", "badge", badge.id, { slug: badge.slug });
        return { id: badge.id, slug: badge.slug, name: badge.name };
      } catch {
        throw new TRPCError({ code: "CONFLICT", message: "That badge slug already exists" });
      }
    }),

  deleteBadge: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "badges.manage", { stepUp: true });
      await db(ctx).badge.deleteMany({ where: { id: input.id } });
      await audit(ctx as Ctx, actor, "badge.delete", "badge", input.id);
      return { deleted: true };
    }),

  awardBadge: protectedProcedure
    .input(z.object({
      userId: z.string().min(1), badgeId: z.string().min(1),
      note: z.string().trim().max(300).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "badges.manage", { stepUp: true });
      await requireUser(ctx as Ctx, input.userId);
      const badge = await db(ctx).badge.findUnique({ where: { id: input.badgeId }, select: { id: true, slug: true } });
      if (!badge) throw new TRPCError({ code: "NOT_FOUND", message: "That badge does not exist" });
      await db(ctx).userBadge.upsert({
        where: { userId_badgeId: { userId: input.userId, badgeId: input.badgeId } },
        create: { userId: input.userId, badgeId: input.badgeId, awardedById: actor.id, note: input.note ?? null },
        update: { awardedById: actor.id, note: input.note ?? null },
      });
      await audit(ctx as Ctx, actor, "badge.award", "badge", input.badgeId, { userId: input.userId, slug: badge.slug });
      return { awarded: true };
    }),

  revokeBadge: protectedProcedure
    .input(z.object({ userId: z.string().min(1), badgeId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "badges.manage", { stepUp: true });
      await db(ctx).userBadge.deleteMany({ where: { userId: input.userId, badgeId: input.badgeId } });
      await audit(ctx as Ctx, actor, "badge.revoke", "badge", input.badgeId, { userId: input.userId });
      return { revoked: true };
    }),

  /* --------------------------- announcements -------------------------- */

  /** Active announcements for the app banner. Public: content is public. */
  listActiveAnnouncements: publicProcedure.query(async ({ ctx }) => {
    const now = new Date();
    const rows = await db(ctx as Ctx).announcement.findMany({
      where: {
        isActive: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
      },
      orderBy: { createdAt: "desc" }, take: 5,
    }).catch(() => []);
    return rows.filter((a: any) => !violatesContentPolicy(a.title, a.body)).map((a: any) => ({
      id: a.id, title: a.title, body: a.body, level: a.level,
      createdAt: new Date(a.createdAt).toISOString(),
    }));
  }),

  listAnnouncements: protectedProcedure.query(async ({ ctx }) => {
    await requirePermission(ctx as Ctx, "announcements.manage");
    const rows = await db(ctx).announcement.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    return rows.map((a: any) => ({
      id: a.id, title: a.title, body: a.body, level: a.level, isActive: Boolean(a.isActive),
      startsAt: a.startsAt ? new Date(a.startsAt).toISOString() : null,
      endsAt: a.endsAt ? new Date(a.endsAt).toISOString() : null,
      createdAt: new Date(a.createdAt).toISOString(),
    }));
  }),

  saveAnnouncement: protectedProcedure
    .input(z.object({
      id: z.string().min(1).optional(),
      title: z.string().trim().min(1).max(160),
      body: z.string().trim().min(1).max(2000),
      level: z.enum(["info", "warning", "critical"]).default("info"),
      isActive: z.boolean().default(true),
      startsAt: z.string().datetime().nullish(),
      endsAt: z.string().datetime().nullish(),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "announcements.manage", { stepUp: true });
      const data = {
        title: input.title, body: input.body, level: input.level, isActive: input.isActive,
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
      };
      const row = input.id
        ? await db(ctx).announcement.update({ where: { id: input.id }, data })
        : await db(ctx).announcement.create({ data: { ...data, createdById: actor.id } });
      await audit(ctx as Ctx, actor, input.id ? "announcement.update" : "announcement.create", "announcement", row.id, { title: row.title });
      return { id: row.id };
    }),

  deleteAnnouncement: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "announcements.manage", { stepUp: true });
      await db(ctx).announcement.deleteMany({ where: { id: input.id } });
      await audit(ctx as Ctx, actor, "announcement.delete", "announcement", input.id);
      return { deleted: true };
    }),

  /* --------------------------- daily questions ------------------------ */

  /** Today's question (UTC day) for the answering surface of a later stage. */
  dailyQuestionToday: protectedProcedure.query(async ({ ctx }) => {
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const row = await db(ctx).dailyQuestion.findFirst({
      where: { isActive: true, scheduledFor: dayStart },
    }).catch(() => null);
    if (!row) return null;
    return {
      id: row.id, text: row.text,
      scheduledFor: new Date(row.scheduledFor).toISOString(),
    };
  }),

  listDailyQuestions: protectedProcedure.query(async ({ ctx }) => {
    await requirePermission(ctx as Ctx, "questions.manage");
    const rows = await db(ctx).dailyQuestion.findMany({ orderBy: { scheduledFor: "desc" }, take: 120 });
    return rows.map((q: any) => ({
      id: q.id, text: q.text, isActive: Boolean(q.isActive),
      scheduledFor: new Date(q.scheduledFor).toISOString(),
    }));
  }),

  saveDailyQuestion: protectedProcedure
    .input(z.object({
      id: z.string().min(1).optional(),
      text: z.string().trim().min(3).max(500),
      // Calendar date YYYY-MM-DD, stored as UTC day start.
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      isActive: z.boolean().default(true),
    }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "questions.manage");
      const scheduledFor = new Date(`${input.date}T00:00:00.000Z`);
      if (Number.isNaN(scheduledFor.getTime())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid date" });
      }
      try {
        const row = input.id
          ? await db(ctx).dailyQuestion.update({
              where: { id: input.id },
              data: { text: input.text, scheduledFor, isActive: input.isActive },
            })
          : await db(ctx).dailyQuestion.create({
              data: { text: input.text, scheduledFor, isActive: input.isActive, createdById: actor.id },
            });
        await audit(ctx as Ctx, actor, input.id ? "question.update" : "question.create", "daily_question", row.id, { date: input.date });
        return { id: row.id };
      } catch {
        throw new TRPCError({ code: "CONFLICT", message: "A question is already scheduled for that date" });
      }
    }),

  deleteDailyQuestion: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "questions.manage");
      await db(ctx).dailyQuestion.deleteMany({ where: { id: input.id } });
      await audit(ctx as Ctx, actor, "question.delete", "daily_question", input.id);
      return { deleted: true };
    }),

  /* ----------------------------- feature flags ------------------------ */

  listFlags: protectedProcedure.query(async ({ ctx }) => {
    await requirePermission(ctx as Ctx, "flags.manage");
    const rows = await db(ctx).featureFlag.findMany({ orderBy: { key: "asc" } });
    const flags = rows.map((f: any) => ({
      key: f.key, enabled: Boolean(f.enabled), description: f.description ?? null,
      value: f.value ?? null, updatedAt: new Date(f.updatedAt).toISOString(),
    }));
    // Maintenance always listed, even before its first write.
    if (!flags.some((f: any) => f.key === MAINTENANCE_FLAG_KEY)) {
      flags.unshift({
        key: MAINTENANCE_FLAG_KEY, enabled: false,
        description: "Maintenance mode: API returns 503 outside health/admin/auth.",
        value: null, updatedAt: new Date(0).toISOString(),
      });
    }
    return flags;
  }),

  setFlag: protectedProcedure
    .input(z.object({
      key: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/),
      enabled: z.boolean(),
      description: z.string().trim().max(300).nullish(),
      // For maintenance: { message: string } shown to users.
      message: z.string().trim().max(500).nullish(),
    }))
    .mutation(async ({ ctx, input }) => {
      const permission: Permission = input.key === MAINTENANCE_FLAG_KEY ? "maintenance.manage" : "flags.manage";
      const actor = await requirePermission(ctx as Ctx, permission, { stepUp: true });
      const value = input.message ? { message: input.message } : null;
      const row = await db(ctx).featureFlag.upsert({
        where: { key: input.key },
        create: { key: input.key, enabled: input.enabled, description: input.description ?? null, value, updatedById: actor.id },
        update: {
          enabled: input.enabled, value, updatedById: actor.id,
          ...(input.description !== undefined ? { description: input.description } : {}),
        },
      });
      flagCache.set(input.key, { enabled: row.enabled, value: row.value ?? null });
      await audit(ctx as Ctx, actor, "flag.set", "feature_flag", input.key, { enabled: input.enabled });
      return { key: row.key, enabled: Boolean(row.enabled) };
    }),

  /* ------------------------------- errors ----------------------------- */

  listErrors: protectedProcedure
    .input(pageInput.extend({ source: z.enum(["trpc", "http", "server", "all"]).default("all") }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "errors.view");
      const where: any = input.source === "all" ? {} : { source: input.source };
      const [rows, total] = await Promise.all([
        db(ctx).errorLog.findMany({ where, orderBy: { createdAt: "desc" }, take: input.limit, skip: input.offset }),
        db(ctx).errorLog.count({ where }),
      ]);
      return {
        total,
        items: rows.map((e: any) => ({
          id: e.id, source: e.source, message: e.message, stack: e.stack ?? null,
          path: e.path ?? null, userId: e.userId ?? null,
          createdAt: new Date(e.createdAt).toISOString(),
        })),
      };
    }),

  clearErrors: protectedProcedure
    .input(z.object({ olderThanDays: z.number().int().min(0).max(3650).default(30) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requirePermission(ctx as Ctx, "errors.view", { stepUp: true });
      const cutoff = new Date(Date.now() - input.olderThanDays * 24 * 3600_000);
      const result = await db(ctx).errorLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
      await audit(ctx as Ctx, actor, "errors.clear", "error_log", null, { deleted: result.count, olderThanDays: input.olderThanDays });
      return { deleted: result.count };
    }),

  /* -------------------------------- audit ----------------------------- */

  listAudit: protectedProcedure
    .input(pageInput.extend({
      action: z.string().trim().max(80).optional(),
      actorId: z.string().min(1).optional(),
    }))
    .query(async ({ ctx, input }) => {
      await requirePermission(ctx as Ctx, "audit.view");
      const where: any = {};
      if (input.action) where.action = { contains: input.action };
      if (input.actorId) where.actorId = input.actorId;
      const [rows, total] = await Promise.all([
        db(ctx).adminAuditLog.findMany({
          where, orderBy: { createdAt: "desc" }, take: input.limit, skip: input.offset,
          include: { actor: { select: { id: true, name: true, username: true, email: true } } },
        }),
        db(ctx).adminAuditLog.count({ where }),
      ]);
      return {
        total,
        items: rows.map((r: any) => ({
          id: r.id, action: r.action, targetType: r.targetType, targetId: r.targetId ?? null,
          details: r.details ?? null, createdAt: new Date(r.createdAt).toISOString(),
          actor: { id: r.actor.id, name: r.actor.name, username: r.actor.username ?? null, email: r.actor.email },
        })),
      };
    }),
});
