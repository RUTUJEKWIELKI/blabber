import { deletionDue } from "./account";
import { enqueueJob, jobFailureOutcome, JOB_LOCK_TIMEOUT_MS } from "./jobs";
import { readVapidConfig, sendPush } from "./push";
import { publish } from "./realtime";
import { deleteObject, extractUploadKey, isSafeUploadKey } from "./s3";

/**
 * Background execution for Etap 1: scheduled publication (messages +
 * posts), expired-message cleanup, S3 object deletion and Web Push —
 * driven by the interval worker in apps/server/src/worker.ts and by the
 * durable Job queue. Every step is idempotent and safe to run from
 * several instances at once (atomic updateMany claims).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type WorkerLog = (message: string, meta?: Record<string, unknown>) => void;

const defaultLog: WorkerLog = (message, meta) =>
  console.log(`[worker] ${message}`, meta ? JSON.stringify(meta) : "");

/* ------------------------------------------------------------------ */
/* Scheduled publication                                               */
/* ------------------------------------------------------------------ */

async function publishOneMessage(db: Db, message: Db, now: Date, log: WorkerLog): Promise<boolean> {
  // Claim: exactly one worker flips publishedAt from null (or creates the
  // meta row for pre-etap1 messages). Losers see count 0 / unique error.
  const meta = await db.messageMeta.findUnique({ where: { messageId: message.id } });
  if (meta?.publishedAt) return false;
  if (meta) {
    const claimed = await db.messageMeta.updateMany({
      where: { messageId: message.id, publishedAt: null },
      data: { publishedAt: now },
    });
    if (claimed.count === 0) return false;
  } else {
    try {
      await db.messageMeta.create({
        data: {
          messageId: message.id,
          conversationId: message.conversationId,
          senderId: message.senderId,
          publishedAt: now,
        },
      });
    } catch {
      return false; // another instance claimed it first
    }
  }
  await db.conversation.update({
    where: { id: message.conversationId },
    data: { lastMessageAt: now },
  });
  const recipients = await db.conversationParticipant.findMany({
    where: {
      conversationId: message.conversationId,
      status: { in: ["active", "request"] },
      userId: { not: message.senderId },
    },
    select: { userId: true },
  });
  const recipientIds = recipients.map((row: Db) => row.userId);
  publish(recipientIds, {
    type: "message",
    conversationId: message.conversationId,
    userId: message.senderId,
    message: {
      id: message.id,
      conversationId: message.conversationId,
      sender: message.sender,
      content: message.content,
      mediaUrl: message.mediaUrl,
      mediaType: message.mediaType,
      mediaName: message.mediaName,
      sticker: message.sticker,
      scheduledAt: message.scheduledAt?.toISOString() ?? null,
      createdAt: message.createdAt.toISOString(),
      mine: false,
    },
  });
  if (recipientIds.length) {
    await enqueueJob(db, {
      type: "push-send",
      dedupeKey: `push-message:${message.id}`,
      payload: {
        userIds: recipientIds,
        title: message.sender?.name ?? "incommon",
        body: (message.content ?? "").slice(0, 120) || "…",
        url: `/messages/${message.conversationId}`,
        tag: `conversation:${message.conversationId}`,
      },
    }).catch(() => undefined);
  }
  log("published scheduled message", { messageId: message.id });
  return true;
}

export async function publishDueMessages(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<number> {
  const due = await db.message.findMany({
    where: { scheduledAt: { lte: now }, deletedAt: null },
    include: { sender: { select: { id: true, name: true, username: true, image: true } } },
    orderBy: { scheduledAt: "asc" },
    take: 100,
  });
  let published = 0;
  for (const message of due) {
    if (await publishOneMessage(db, message, now, log)) published += 1;
  }
  return published;
}

export async function publishDuePosts(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<number> {
  const due = await db.post.findMany({
    where: { scheduledAt: { lte: now } },
    select: { id: true, authorId: true },
    orderBy: { scheduledAt: "asc" },
    take: 100,
  });
  let published = 0;
  for (const post of due) {
    // Claim + publish in one atomic update (mirrors post.publishNow:
    // scheduledAt cleared, createdAt bumped so it lands at the top).
    const claimed = await db.post.updateMany({
      where: { id: post.id, scheduledAt: { lte: now } },
      data: { scheduledAt: null, createdAt: now },
    });
    if (claimed.count === 0) continue;
    published += 1;
    const followers = await db.follow.findMany({
      where: { followingId: post.authorId },
      select: { followerId: true },
      take: 1000,
    });
    publish(
      [post.authorId, ...followers.map((row: Db) => row.followerId)],
      { type: "post-published", userId: post.authorId, payload: { postId: post.id } },
    );
    log("published scheduled post", { postId: post.id });
  }
  return published;
}

/* ------------------------------------------------------------------ */
/* Cleanup                                                             */
/* ------------------------------------------------------------------ */

export async function cleanupExpired(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<{ messages: number; stories: number; notes: number; s3Jobs: number }> {
  const expired = await db.message.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true, mediaUrl: true },
    orderBy: { expiresAt: "asc" },
    take: 200,
  });
  let s3Jobs = 0;
  if (expired.length) {
    const ids = expired.map((row: Db) => row.id);
    const metas = await db.messageMeta.findMany({
      where: { messageId: { in: ids } },
      select: { mediaKey: true },
    });
    const keys = new Set<string>();
    for (const meta of metas) if (isSafeUploadKey(meta.mediaKey)) keys.add(meta.mediaKey);
    for (const row of expired) {
      const key = extractUploadKey(row.mediaUrl);
      if (key) keys.add(key);
    }
    await db.channelComment.deleteMany({ where: { messageId: { in: ids } } });
    await db.messageMeta.deleteMany({ where: { messageId: { in: ids } } });
    await db.message.deleteMany({ where: { id: { in: ids } } });
    for (const key of keys) {
      await enqueueJob(db, {
        type: "s3-delete",
        payload: { key },
        dedupeKey: `s3-delete:${key}`,
      }).catch(() => undefined);
      s3Jobs += 1;
    }
  }
  const stories = await db.story.deleteMany({ where: { expiresAt: { lte: now } } });
  const notes = await db.note.deleteMany({ where: { expiresAt: { lte: now } } });
  const result = {
    messages: expired.length,
    stories: stories.count,
    notes: notes.count,
    s3Jobs,
  };
  if (result.messages || result.stories || result.notes) log("cleanup-expired", result);
  return result;
}

/**
 * Delete an S3 object only when nothing references it any more. Checks
 * message meta, legacy mediaUrl, stickers, post images and avatars/
 * banners. Unsafe keys and unconfigured buckets finish without retry.
 */
export async function deleteUnreferencedObject(
  db: Db,
  key: string,
  log: WorkerLog = defaultLog,
): Promise<"deleted" | "referenced" | "skipped"> {
  if (!isSafeUploadKey(key)) {
    log("s3-delete skipped unsafe key", { key });
    return "skipped";
  }
  const [meta, sticker, message, post, user] = await Promise.all([
    db.messageMeta.count({ where: { mediaKey: key } }),
    db.sticker.count({ where: { imageKey: key } }),
    db.message.count({ where: { mediaUrl: { contains: key }, deletedAt: null } }),
    db.post.count({ where: { imageUrl: { contains: key } } }),
    db.user.count({
      where: { OR: [{ image: { contains: key } }, { bannerUrl: { contains: key } }] },
    }),
  ]);
  const references = meta + sticker + message + post + user;
  if (references > 0) {
    log("s3-delete kept referenced object", { key, references });
    return "referenced";
  }
  const deleted = await deleteObject({ key });
  log(deleted ? "s3-delete deleted object" : "s3-delete not configured, skipped", { key });
  return deleted ? "deleted" : "skipped";
}

/* ------------------------------------------------------------------ */
/* Push                                                                */
/* ------------------------------------------------------------------ */

export async function runPushSend(
  db: Db,
  payload: { userIds?: string[]; title?: string; body?: string; url?: string; tag?: string },
  log: WorkerLog = defaultLog,
): Promise<{ sent: number; gone: number; failed: number }> {
  const userIds = [...new Set(payload.userIds ?? [])];
  if (!userIds.length) return { sent: 0, gone: 0, failed: 0 };
  if (!readVapidConfig()) {
    log("push-send skipped: VAPID not configured", { userIds: userIds.length });
    return { sent: 0, gone: 0, failed: 0 };
  }
  const subscriptions = await db.pushSubscription.findMany({
    where: { userId: { in: userIds } },
  });
  let sent = 0;
  let gone = 0;
  let failed = 0;
  for (const subscription of subscriptions) {
    const result = await sendPush(subscription, {
      title: payload.title ?? "incommon",
      body: payload.body ?? "",
      url: payload.url,
      tag: payload.tag,
    });
    if (result.ok) sent += 1;
    else if (result.gone) {
      gone += 1;
      await db.pushSubscription.delete({ where: { id: subscription.id } }).catch(() => undefined);
    } else failed += 1;
  }
  log("push-send", { sent, gone, failed });
  // Retry the job only when nothing got through (transient provider error).
  if (failed > 0 && sent === 0 && gone === 0) throw new Error("all push sends failed");
  return { sent, gone, failed };
}

/* ------------------------------------------------------------------ */
/* Job runner + tick                                                   */
/* ------------------------------------------------------------------ */

/**
 * Account deletion after the 30-day grace (Etap 5). Sweeps every due,
 * uncancelled request (not just the job payload), so a lost enqueue can
 * never strand a deletion. Hard-deletes the user row; relations cascade
 * (posts, sessions, accounts, messages...). Plain-id side tables from
 * later etaps may keep orphaned rows — documented in docs/account.md.
 */
export async function runAccountDeletions(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<{ deleted: number }> {
  if (!db.accountDeletion) return { deleted: 0 };
  let due;
  try {
    due = await db.accountDeletion.findMany({
      where: { cancelledAt: null, completedAt: null, deleteAfter: { lte: now } },
      take: 50,
    });
  } catch {
    return { deleted: 0 }; // table not migrated yet
  }
  let deleted = 0;
  for (const row of due) {
    if (!deletionDue(row, now)) continue;
    await db.user.delete({ where: { id: row.userId } }).catch(() => undefined);
    await db.accountDeletion
      .update({ where: { id: row.id }, data: { completedAt: now } })
      .catch(() => undefined);
    deleted += 1;
    log("account-delete", { userId: row.userId });
  }
  return { deleted };
}

async function runJobHandler(db: Db, job: Db, now: Date, log: WorkerLog): Promise<void> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  switch (job.type) {
    case "cleanup-expired":
      await cleanupExpired(db, now, log);
      return;
    case "s3-delete":
      await deleteUnreferencedObject(db, String(payload.key ?? ""), log);
      return;
    case "push-send":
      await runPushSend(db, payload as never, log);
      return;
    case "publish-message": {
      const message = await db.message.findUnique({
        where: { id: String(payload.messageId ?? "") },
        include: { sender: { select: { id: true, name: true, username: true, image: true } } },
      });
      if (message && !message.deletedAt) await publishOneMessage(db, message, now, log);
      return;
    }
    case "publish-post":
      await publishDuePosts(db, now, log);
      return;
    case "account-delete":
      await runAccountDeletions(db, now, log);
      return;
    default:
      throw new Error(`unknown job type: ${job.type}`);
  }
}

export async function runJobsOnce(
  db: Db,
  options?: { workerId?: string; limit?: number; now?: Date; log?: WorkerLog },
): Promise<{ claimed: number; done: number; retried: number; failed: number }> {
  const now = options?.now ?? new Date();
  const log = options?.log ?? defaultLog;
  const limit = options?.limit ?? 20;
  const staleBefore = new Date(now.getTime() - JOB_LOCK_TIMEOUT_MS);
  const candidates = await db.job.findMany({
    where: {
      OR: [
        { status: "pending", runAt: { lte: now } },
        { status: "running", lockedAt: { lte: staleBefore } },
      ],
    },
    orderBy: { runAt: "asc" },
    take: limit,
  });
  let claimed = 0;
  let done = 0;
  let retried = 0;
  let failed = 0;
  for (const job of candidates) {
    if (job.attempts >= job.maxAttempts) {
      await db.job.updateMany({
        where: { id: job.id, status: { in: ["pending", "running"] } },
        data: { status: "failed", finishedAt: now, lastError: "attempts exhausted" },
      });
      failed += 1;
      continue;
    }
    const claim = await db.job.updateMany({
      where: {
        id: job.id,
        OR: [
          { status: "pending", runAt: { lte: now } },
          { status: "running", lockedAt: { lte: staleBefore } },
        ],
      },
      data: {
        status: "running",
        lockedAt: now,
        lockedBy: options?.workerId ?? "worker",
        attempts: { increment: 1 },
      },
    });
    if (claim.count === 0) continue; // another instance won
    claimed += 1;
    try {
      await runJobHandler(db, job, now, log);
      await db.job.update({
        where: { id: job.id },
        data: { status: "done", finishedAt: now, lastError: null, lockedAt: null },
      });
      done += 1;
    } catch (error) {
      const outcome = jobFailureOutcome(job, error, now);
      await db.job.update({
        where: { id: job.id },
        data: { ...outcome, lockedAt: null },
      });
      if (outcome.status === "failed") failed += 1;
      else retried += 1;
      log("job failed", { jobId: job.id, type: job.type, outcome: outcome.status });
    }
  }
  return { claimed, done, retried, failed };
}

/**
 * One scheduler+queue tick: publish what's due, enqueue periodic cleanup
 * (deduped per 10-minute bucket), then drain the job queue.
 */
export async function workerTick(
  db: Db,
  options?: { workerId?: string; now?: Date; log?: WorkerLog },
): Promise<{ messages: number; posts: number; jobs: Awaited<ReturnType<typeof runJobsOnce>> }> {
  const now = options?.now ?? new Date();
  const log = options?.log ?? defaultLog;
  const messages = await publishDueMessages(db, now, log);
  const posts = await publishDuePosts(db, now, log);
  const bucket = Math.floor(now.getTime() / (10 * 60_000));
  await enqueueJob(db, {
    type: "cleanup-expired",
    dedupeKey: `cleanup-expired:${bucket}`,
  }).catch(() => undefined);
  await enqueueJob(db, {
    type: "account-delete",
    dedupeKey: `account-delete-sweep:${Math.floor(now.getTime() / 3_600_000)}`,
  }).catch(() => undefined);
  const jobs = await runJobsOnce(db, { workerId: options?.workerId, now, log });
  return { messages, posts, jobs };
}
