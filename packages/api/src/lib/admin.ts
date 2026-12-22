/**
 * Admin panel core logic (Etap 6, docs/admin.md).
 *
 * Everything in the first half is pure (roles, permissions, retention,
 * maintenance routing, caches with injected loaders/clocks) so it is unit
 * tested with node:test and no DB. The second half holds thin DB helpers
 * typed against structural `any`-ish interfaces: the generated Prisma
 * client does not know the admin models until `db:generate` runs after
 * this stage lands, so routers pass `ctx.db as never` style casts and
 * these helpers stay honest about what they call.
 */

import { safeErrorSummary, sanitizeErrorText } from "./error-sanitize";

export type Role = "user" | "moderator" | "admin";

export const ROLES: readonly Role[] = ["user", "moderator", "admin"];

export function normalizeRole(value: unknown): Role {
  return value === "admin" || value === "moderator" ? value : "user";
}

export type Permission =
  | "dashboard.view"
  | "system.view"
  | "users.view"
  | "users.role"
  | "users.suspend"
  | "users.warn"
  | "users.verify"
  | "posts.moderate"
  | "communities.moderate"
  | "reports.review"
  | "appeals.review"
  | "badges.manage"
  | "announcements.manage"
  | "questions.manage"
  | "flags.manage"
  | "maintenance.manage"
  | "errors.view"
  | "audit.view";

export const ALL_PERMISSIONS: readonly Permission[] = [
  "dashboard.view",
  "system.view",
  "users.view",
  "users.role",
  "users.suspend",
  "users.warn",
  "users.verify",
  "posts.moderate",
  "communities.moderate",
  "reports.review",
  "appeals.review",
  "badges.manage",
  "announcements.manage",
  "questions.manage",
  "flags.manage",
  "maintenance.manage",
  "errors.view",
  "audit.view",
];

/**
 * Permission map per role. Moderators run day-to-day moderation
 * (reports, appeals, warnings, suspensions, content removal) but cannot
 * change roles, verify accounts, manage badges/announcements/questions,
 * flip feature flags / maintenance, or read the audit log. Admins can do
 * everything. Plain users have no admin permissions; appeal creation is a
 * plain protected procedure, not a permission.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  user: [],
  moderator: [
    "dashboard.view",
    "users.view",
    "users.suspend",
    "users.warn",
    "posts.moderate",
    "communities.moderate",
    "reports.review",
    "appeals.review",
    "errors.view",
  ],
  admin: ALL_PERMISSIONS,
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function permissionsFor(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

/** Parse the ADMIN_EMAILS bootstrap list (comma/space separated). */
export function parseAdminEmails(raw: string | undefined | null): Set<string> {
  const emails = new Set<string>();
  for (const part of (raw ?? "").split(/[\s,;]+/)) {
    const email = part.trim().toLowerCase();
    if (email.includes("@")) emails.add(email);
  }
  return emails;
}

export type RoleCarrier = { role?: unknown; email?: string | null; emailVerified?: boolean };

/**
 * Effective role: the stored User.role, upgraded to admin when the user's
 * verified email is listed in ADMIN_EMAILS. Never use the public profile
 * badge or a session snapshot as proof. The env grant is read-only — nothing
 * writes it back to the DB — so removing the email from env revokes it.
 * This is the bootstrap path for the first admin (docs/admin.md).
 */
export function effectiveRole(
  user: RoleCarrier,
  adminEmails: Set<string> = parseAdminEmails(process.env.ADMIN_EMAILS),
): Role {
  if (user.emailVerified === true && user.email && adminEmails.has(user.email.trim().toLowerCase())) return "admin";
  return normalizeRole(user.role);
}

export function isAdmin(
  user: RoleCarrier,
  adminEmails?: Set<string>,
): boolean {
  return effectiveRole(user, adminEmails) === "admin";
}

export function isStaff(role: Role): boolean {
  return role === "admin" || role === "moderator";
}

/** A suspension is active strictly until `suspendedUntil`. */
export function isSuspended(
  user: { suspendedUntil?: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (!user.suspendedUntil) return false;
  const until = new Date(user.suspendedUntil).getTime();
  return Number.isFinite(until) && until > now.getTime();
}

/**
 * tRPC paths a suspended user may still call: filing/reading their own
 * appeal and reading their own admin-panel status (role + suspension),
 * so the UI can explain the suspension instead of failing every query.
 */
export const SUSPENSION_EXEMPT_PATHS: readonly string[] = [
  "admin.me",
  "admin.createAppeal",
  "admin.myAppeals",
];

export function suspensionBlocksPath(path: string | undefined): boolean {
  if (!path) return true;
  return !SUSPENSION_EXEMPT_PATHS.includes(path);
}

/* ------------------------------------------------------------------ */
/* Activity / retention (dashboard)                                    */
/* ------------------------------------------------------------------ */

export type ActivityRow = { userId: string; at: Date | string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Distinct users active at or after `since`. */
export function activeUserCount(rows: ActivityRow[], since: Date): number {
  const seen = new Set<string>();
  for (const row of rows) {
    if (new Date(row.at).getTime() >= since.getTime()) seen.add(row.userId);
  }
  return seen.size;
}

export function dauWauMau(rows: ActivityRow[], now: Date = new Date()) {
  return {
    dau: activeUserCount(rows, new Date(now.getTime() - DAY_MS)),
    wau: activeUserCount(rows, new Date(now.getTime() - 7 * DAY_MS)),
    mau: activeUserCount(rows, new Date(now.getTime() - 30 * DAY_MS)),
  };
}

/** UTC Monday 00:00 of the week containing `date`. */
export function weekStart(date: Date): Date {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const offset = (start.getUTCDay() + 6) % 7; // Monday = 0
  start.setUTCDate(start.getUTCDate() - offset);
  return start;
}

export type CohortRow = {
  /** ISO date (UTC Monday) the cohort signed up in. */
  cohort: string;
  size: number;
  /** retained[k] = share (0..1) active in week cohort+k; null = future. */
  retained: Array<number | null>;
};

/**
 * Simplified weekly cohort retention: users grouped by signup week
 * (last `weeks` cohorts, oldest first); a user counts as retained in
 * week k when any activity row falls in that calendar week. Activity is
 * whatever the caller supplies (posts + messages + sessions in the
 * dashboard), so this measures "did something visible", not logins only.
 */
export function cohortRetention(
  users: Array<{ id: string; createdAt: Date | string }>,
  activity: ActivityRow[],
  now: Date = new Date(),
  weeks = 8,
): CohortRow[] {
  const currentWeek = weekStart(now).getTime();
  const firstCohort = currentWeek - (weeks - 1) * 7 * DAY_MS;

  const activeWeeksByUser = new Map<string, Set<number>>();
  for (const row of activity) {
    const week = weekStart(new Date(row.at)).getTime();
    let set = activeWeeksByUser.get(row.userId);
    if (!set) activeWeeksByUser.set(row.userId, (set = new Set()));
    set.add(week);
  }

  const cohorts = new Map<number, string[]>();
  for (const user of users) {
    const week = weekStart(new Date(user.createdAt)).getTime();
    if (week < firstCohort || week > currentWeek) continue;
    const members = cohorts.get(week) ?? [];
    members.push(user.id);
    cohorts.set(week, members);
  }

  const rows: CohortRow[] = [];
  for (let i = 0; i < weeks; i++) {
    const cohortWeek = firstCohort + i * 7 * DAY_MS;
    const members = cohorts.get(cohortWeek) ?? [];
    const retained: Array<number | null> = [];
    for (let k = 0; k < weeks - i; k++) {
      const week = cohortWeek + k * 7 * DAY_MS;
      if (week > currentWeek) {
        retained.push(null);
        continue;
      }
      if (members.length === 0) {
        retained.push(0);
        continue;
      }
      const active = members.filter((id) => activeWeeksByUser.get(id)?.has(week)).length;
      retained.push(active / members.length);
    }
    rows.push({
      cohort: new Date(cohortWeek).toISOString().slice(0, 10),
      size: members.length,
      retained,
    });
  }
  return rows;
}

/** Per-day counts for the last `days` UTC days, oldest first. */
export function bucketByUtcDay(
  timestamps: Array<Date | string>,
  now: Date = new Date(),
  days = 14,
): Array<{ date: string; count: number }> {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const buckets = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) {
    buckets.set(new Date(today - i * DAY_MS).toISOString().slice(0, 10), 0);
  }
  for (const ts of timestamps) {
    const key = new Date(ts).toISOString().slice(0, 10);
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return [...buckets.entries()].map(([date, count]) => ({ date, count }));
}

/* ------------------------------------------------------------------ */
/* Feature flags + maintenance                                         */
/* ------------------------------------------------------------------ */

export const MAINTENANCE_FLAG_KEY = "maintenance";

export type FlagState = { enabled: boolean; value: unknown };

/**
 * Tiny TTL cache for flag reads. The loader is injected so tests (and the
 * server middleware, which has its own DB handle) can supply their own.
 * A failed load resolves to `fallback` and is cached briefly too, so a
 * missing feature_flag table (pre-migration) cannot hammer the DB.
 */
export class FlagCache {
  private entries = new Map<string, { state: FlagState; expiresAt: number }>();
  constructor(
    private readonly ttlMs = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  async get(
    key: string,
    loader: (key: string) => Promise<FlagState | null>,
    fallback: FlagState = { enabled: false, value: null },
  ): Promise<FlagState> {
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > this.now()) return cached.state;
    let state: FlagState;
    try {
      state = (await loader(key)) ?? fallback;
    } catch {
      state = fallback;
    }
    this.entries.set(key, { state, expiresAt: this.now() + this.ttlMs });
    return state;
  }

  set(key: string, state: FlagState): void {
    this.entries.set(key, { state, expiresAt: this.now() + this.ttlMs });
  }

  invalidate(key?: string): void {
    if (key) this.entries.delete(key);
    else this.entries.clear();
  }
}

/** Process-wide flag cache shared by the API router and getFlag(). */
export const flagCache = new FlagCache();

type FlagDb = {
  featureFlag: {
    findUnique: (args: unknown) => Promise<{ enabled: boolean; value: unknown } | null>;
  };
};

/**
 * Read a feature flag (cached 10s). Unknown keys and pre-migration DBs
 * resolve to `defaultEnabled` instead of throwing.
 */
export async function getFlag(
  db: FlagDb,
  key: string,
  defaultEnabled = false,
): Promise<FlagState> {
  return flagCache.get(
    key,
    async (k) => {
      const row = await db.featureFlag.findUnique({ where: { key: k } });
      return row ? { enabled: row.enabled, value: row.value ?? null } : null;
    },
    { enabled: defaultEnabled, value: null },
  );
}

/**
 * Paths that stay reachable during maintenance: health checks, the admin
 * panel tRPC namespaces (so staff can turn maintenance off and still see
 * service state) and auth (so staff with an expired session can still
 * sign in to reach the panel — without this, maintenance would lock
 * everyone out until env/DB intervention).
 *
 * The panel is two namespaces: "admin.*" and "monitoring.*" (the
 * monitoring tab; every procedure there is admin-only via "system.view").
 * Allowlisting only "admin.*" made monitoring.overview answer 503 for
 * the whole maintenance window while admin.dashboard/system worked —
 * the tab then retried against a wall. Both stay up; authorization is
 * still enforced per procedure.
 */
export function maintenanceAllowsPath(pathname: string): boolean {
  if (pathname === "/health" || pathname === "/") return true;
  if (pathname.startsWith("/api/auth/")) return true;
  if (pathname === "/trpc" || pathname.startsWith("/trpc/")) {
    // tRPC batch URLs look like /trpc/admin.me,admin.dashboard?batch=1
    const procedures = pathname.slice("/trpc/".length).split(",");
    return (
      procedures.length > 0 &&
      procedures.every((p) => p.startsWith("admin.") || p.startsWith("monitoring."))
    );
  }
  return false;
}

export function shouldBlockForMaintenance(pathname: string, enabled: boolean): boolean {
  return enabled && !maintenanceAllowsPath(pathname);
}

/* ------------------------------------------------------------------ */
/* Suspension cache (protectedProcedure enforcement)                   */
/* ------------------------------------------------------------------ */

/**
 * Per-instance suspension lookup cache. `check` returns the active
 * suspension end or null. Loader failures fail OPEN (null): before the
 * admin migration runs, the suspendedUntil column does not exist and the
 * whole API must keep working. The failure is cached for the same TTL so
 * a broken lookup is not retried on every request.
 */
export class SuspensionCache {
  private entries = new Map<string, { until: Date | null; expiresAt: number }>();
  constructor(
    private readonly ttlMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {}

  async check(
    userId: string,
    loader: (userId: string) => Promise<Date | string | null | undefined>,
  ): Promise<Date | null> {
    const cached = this.entries.get(userId);
    if (cached && cached.expiresAt > this.now()) {
      return cached.until && cached.until.getTime() > this.now() ? cached.until : null;
    }
    let until: Date | null = null;
    try {
      const raw = await loader(userId);
      if (raw) {
        const parsed = new Date(raw);
        if (Number.isFinite(parsed.getTime())) until = parsed;
      }
    } catch {
      until = null; // fail open, see class doc
    }
    this.entries.set(userId, { until, expiresAt: this.now() + this.ttlMs });
    return until && until.getTime() > this.now() ? until : null;
  }

  invalidate(userId?: string): void {
    if (userId) this.entries.delete(userId);
    else this.entries.clear();
  }
}

export const suspensionCache = new SuspensionCache();

/* ------------------------------------------------------------------ */
/* DB helpers (structural typing, see header)                          */
/* ------------------------------------------------------------------ */

type AuditDb = {
  adminAuditLog: { create: (args: unknown) => Promise<unknown> };
};

/**
 * Append an audit row. Never throws into the caller's mutation: the
 * action already happened, and losing the whole request to an audit
 * write failure (e.g. pre-migration) would be worse. Failures are logged.
 */
export async function writeAudit(
  db: AuditDb,
  entry: {
    actorId: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    details?: Record<string, unknown> | null;
  },
): Promise<void> {
  try {
    await db.adminAuditLog.create({
      data: {
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        details: entry.details ?? null,
      },
    });
  } catch (error) {
    console.error("admin audit write failed", entry.action, safeErrorSummary(error));
  }
}

type ErrorLogDb = {
  errorLog: { create: (args: unknown) => Promise<unknown> };
};

/** Record a server error for the admin panel. Fire-and-forget safe. */
export async function writeErrorLog(
  db: ErrorLogDb,
  entry: {
    source: "trpc" | "http" | "server" | "client";
    message: string;
    stack?: string | null;
    path?: string | null;
    userId?: string | null;
  },
): Promise<void> {
  try {
    await db.errorLog.create({
      data: {
        source: entry.source,
        // ErrorLog is admin-visible but still must not become a store
        // of user payloads/credentials echoed by driver errors.
        message: sanitizeErrorText(entry.message).slice(0, 2000),
        stack: entry.stack ? sanitizeErrorText(entry.stack).slice(0, 8000) : null,
        path: entry.path ?? null,
        userId: entry.userId ?? null,
      },
    });
  } catch {
    // Pre-migration or DB down: error logging must never cascade.
  }
}
