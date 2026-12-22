/**
 * Durable job queue logic (Etap 1). Pure selection/backoff helpers plus a
 * thin enqueue helper over the Job table; execution lives in
 * lib/worker.ts, scheduling (interval) in apps/server/src/worker.ts.
 */

export const JOB_TYPES = [
  "cleanup-expired",
  "s3-delete",
  "push-send",
  "publish-message",
  "publish-post",
  "account-delete",
  "weekly-digest",
  "search-alerts",
  "capsule-open",
  "story-countdown",
  "trash-purge",
  // RC1: queued transactional email + beta invite/reservation expiry.
  "email",
  "beta-expire",
] as const;
export type JobType = (typeof JOB_TYPES)[number];

export type JobRow = {
  id: string;
  type: string;
  payload?: unknown;
  status: string;
  attempts: number;
  maxAttempts: number;
  runAt: Date | string;
  lockedAt?: Date | string | null;
};

const toTime = (value: Date | string | null | undefined): number | null => {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

/** A running job whose lock is older than this is considered crashed. */
export const JOB_LOCK_TIMEOUT_MS = 5 * 60_000;

/**
 * May this job be claimed at `now`? Pending jobs whose runAt arrived, plus
 * running jobs with a stale lock (worker died mid-job). Done/failed and
 * exhausted jobs never run again.
 */
export function isJobClaimable(job: JobRow, now: Date = new Date()): boolean {
  if (job.attempts >= job.maxAttempts) return false;
  const runAt = toTime(job.runAt);
  if (runAt === null || runAt > now.getTime()) return false;
  if (job.status === "pending") return true;
  if (job.status === "running") {
    const lockedAt = toTime(job.lockedAt);
    return lockedAt === null || lockedAt <= now.getTime() - JOB_LOCK_TIMEOUT_MS;
  }
  return false;
}

/** Claimable jobs, earliest runAt first, capped at `limit`. */
export function selectClaimableJobs<T extends JobRow>(
  jobs: readonly T[],
  now: Date = new Date(),
  limit = 20,
): T[] {
  return jobs
    .filter((job) => isJobClaimable(job, now))
    .sort((a, b) => (toTime(a.runAt) ?? 0) - (toTime(b.runAt) ?? 0))
    .slice(0, Math.max(0, limit));
}

/**
 * Exponential backoff after a failed attempt: 30s, 1m, 2m, 4m, ... capped
 * at 30m. `attempts` is the count after incrementing for the failure.
 */
export function jobBackoffMs(attempts: number): number {
  const exponent = Math.max(0, Math.min(attempts - 1, 10));
  return Math.min(30_000 * 2 ** exponent, 30 * 60_000);
}

export type JobOutcome =
  | { status: "done"; finishedAt: Date; lastError: null }
  | { status: "pending"; runAt: Date; lastError: string }
  | { status: "failed"; finishedAt: Date; lastError: string };

/** Next state after a handler throws: retry with backoff or give up. */
export function jobFailureOutcome(
  job: Pick<JobRow, "attempts" | "maxAttempts">,
  error: unknown,
  now: Date = new Date(),
): JobOutcome {
  const attempts = job.attempts + 1;
  const lastError = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  if (attempts >= job.maxAttempts) return { status: "failed", finishedAt: now, lastError };
  return { status: "pending", runAt: new Date(now.getTime() + jobBackoffMs(attempts)), lastError };
}

/** Messages due for scheduler publication (scheduled, not yet published). */
export function selectDueScheduledMessages<
  T extends { scheduledAt?: Date | string | null; publishedAt?: Date | string | null; deletedAt?: Date | string | null },
>(messages: readonly T[], now: Date = new Date()): T[] {
  return messages.filter((message) => {
    if (message.deletedAt || message.publishedAt) return false;
    const scheduledAt = toTime(message.scheduledAt);
    return scheduledAt !== null && scheduledAt <= now.getTime();
  });
}

/** Posts due for scheduler publication (scheduledAt in the past). */
export function selectDueScheduledPosts<T extends { scheduledAt?: Date | string | null }>(
  posts: readonly T[],
  now: Date = new Date(),
): T[] {
  return posts.filter((post) => {
    const scheduledAt = toTime(post.scheduledAt);
    return scheduledAt !== null && scheduledAt <= now.getTime();
  });
}

/** Expired disappearing messages (expiresAt reached), oldest first. */
export function selectExpiredMessages<T extends { expiresAt?: Date | string | null }>(
  messages: readonly T[],
  now: Date = new Date(),
): T[] {
  return messages
    .filter((message) => {
      const expiresAt = toTime(message.expiresAt);
      return expiresAt !== null && expiresAt <= now.getTime();
    })
    .sort((a, b) => (toTime(a.expiresAt) ?? 0) - (toTime(b.expiresAt) ?? 0));
}

/**
 * Enqueue a job. With a dedupeKey, a second enqueue of the same key is a
 * no-op (returns the existing row). Best-effort by design at call sites
 * that must not fail the user mutation when the queue table is missing
 * (migration not applied yet) — those wrap this in try/catch.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function enqueueJob(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  input: {
    type: JobType;
    payload?: Record<string, unknown>;
    runAt?: Date;
    dedupeKey?: string;
    maxAttempts?: number;
  },
) {
  const data = {
    type: input.type,
    payload: input.payload ?? {},
    runAt: input.runAt ?? new Date(),
    dedupeKey: input.dedupeKey ?? null,
    maxAttempts: input.maxAttempts ?? 5,
  };
  if (!input.dedupeKey) return db.job.create({ data });
  return db.job.upsert({
    where: { dedupeKey: input.dedupeKey },
    create: data,
    update: {},
  });
}

/**
 * Queue reference-checked deletion of one uploaded object (the worker's
 * s3-delete handler keeps objects that are still referenced). Unlike a
 * plain deduped enqueue, a finished job is re-queued: the first run may
 * have kept the object because content still referenced it, and that
 * content expiring later must be able to ask again. Pending/running
 * jobs are left alone, so repeat calls stay idempotent.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function enqueueObjectDeletion(db: any, key: string): Promise<void> {
  const dedupeKey = `s3-delete:${key}`;
  const existing = await db.job.findUnique({
    where: { dedupeKey }, select: { id: true, status: true },
  });
  if (!existing) {
    await enqueueJob(db, { type: "s3-delete", payload: { key }, dedupeKey });
    return;
  }
  if (existing.status === "done" || existing.status === "failed") {
    // Conditional update: only resurrect a job that is still finished,
    // never one another instance just claimed.
    await db.job.updateMany({
      where: { id: existing.id, status: { in: ["done", "failed"] } },
      data: {
        status: "pending", attempts: 0, runAt: new Date(),
        finishedAt: null, lastError: null, lockedAt: null, lockedBy: null,
      },
    });
  }
}
