import { deletionDue } from "./account";
import { runSearchAlerts, runWeeklyDigests } from "./beta5";
import { enqueueJob, jobFailureOutcome, JOB_LOCK_TIMEOUT_MS } from "./jobs";
import { readVapidConfig, sendPush } from "./push";
import { publish } from "./realtime";
import { trashPurgeCutoff } from "./post-visibility";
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
    where: { scheduledAt: { lte: now }, deletedAt: null, moderation: { is: null } },
    select: { id: true, authorId: true },
    orderBy: { scheduledAt: "asc" },
    take: 100,
  });
  let published = 0;
  for (const post of due) {
    // Claim + publish in one atomic update (mirrors post.publishNow:
    // scheduledAt cleared, createdAt bumped so it lands at the top).
    const claimed = await db.post.updateMany({
      where: { id: post.id, scheduledAt: { lte: now }, deletedAt: null },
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
  // Beta 1: expired stories also release their media to S3 GC (the
  // reference check keeps objects still used by highlights/boards/...).
  const expiredStories = await Promise.resolve()
    .then(() =>
      db.story.findMany({
        where: { expiresAt: { lte: now } },
        select: { id: true, mediaUrl: true },
        take: 200,
      }),
    )
    .catch(() => []);
  const stories = await db.story.deleteMany({ where: { expiresAt: { lte: now } } });
  for (const story of expiredStories) {
    const key = extractUploadKey(story.mediaUrl);
    if (!key) continue;
    await enqueueJob(db, {
      type: "s3-delete",
      payload: { key },
      dedupeKey: `s3-delete:${key}`,
    }).catch(() => undefined);
    s3Jobs += 1;
  }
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
 * Beta 1: every place an uploaded object (`uploads/...` key) can be
 * referenced. `countObjectReferences` checks ALL of them before the GC
 * deletes anything; a source that errors counts as referenced (never
 * delete on uncertainty). Only keys under `uploads/` are ever deleted
 * (isSafeUploadKey), so external URLs sharing a suffix are safe.
 */
const S3_REFERENCE_SOURCES: Array<{
  name: string;
  count: (db: Db, key: string) => Promise<number>;
}> = [
  { name: "messageMeta.mediaKey", count: (db, key) => db.messageMeta.count({ where: { mediaKey: key } }) },
  { name: "sticker.imageKey", count: (db, key) => db.sticker.count({ where: { imageKey: key } }) },
  { name: "sticker.imageUrl", count: (db, key) => db.sticker.count({ where: { imageUrl: { contains: key } } }) },
  {
    name: "message.mediaUrl/sticker",
    count: (db, key) =>
      db.message.count({
        where: {
          deletedAt: null,
          OR: [{ mediaUrl: { contains: key } }, { sticker: { contains: key } }],
        },
      }),
  },
  {
    // Trashed posts included on purpose: media must survive the trash
    // window so a restore brings the image back.
    name: "post.imageUrl/linkImage/content",
    count: (db, key) =>
      db.post.count({
        where: {
          OR: [
            { imageUrl: { contains: key } },
            { linkImage: { contains: key } },
            { content: { contains: key } },
          ],
        },
      }),
  },
  {
    name: "user.image/bannerUrl",
    count: (db, key) =>
      db.user.count({
        where: { OR: [{ image: { contains: key } }, { bannerUrl: { contains: key } }] },
      }),
  },
  { name: "story.mediaUrl", count: (db, key) => db.story.count({ where: { mediaUrl: { contains: key } } }) },
  { name: "storyHighlight.coverUrl", count: (db, key) => db.storyHighlight.count({ where: { coverUrl: { contains: key } } }) },
  { name: "boardItem.imageUrl", count: (db, key) => db.boardItem.count({ where: { imageUrl: { contains: key } } }) },
  { name: "conversation.imageUrl", count: (db, key) => db.conversation.count({ where: { imageUrl: { contains: key } } }) },
  { name: "conversationParticipant.wallpaper", count: (db, key) => db.conversationParticipant.count({ where: { wallpaper: { contains: key } } }) },
  { name: "event.imageUrl", count: (db, key) => db.event.count({ where: { imageUrl: { contains: key } } }) },
  { name: "project.coverUrl", count: (db, key) => db.project.count({ where: { coverUrl: { contains: key } } }) },
  { name: "projectUpdate.mediaUrl", count: (db, key) => db.projectUpdate.count({ where: { mediaUrl: { contains: key } } }) },
  { name: "projectFile.url", count: (db, key) => db.projectFile.count({ where: { url: { contains: key } } }) },
  {
    name: "timeCapsule.mediaUrls/audioUrl",
    count: async (db, key) => {
      const rows = await db.timeCapsule.findMany({
        select: { mediaUrls: true, audioUrl: true },
        take: 1000,
      });
      return rows.filter(
        (row: Db) =>
          (row.mediaUrls ?? []).some((url: string) => url.includes(key)) ||
          (row.audioUrl ?? "").includes(key),
      ).length;
    },
  },
  // JSON columns: scanned in batches, stringified containment check.
  { name: "postMetaSocial.gallery", count: (db, key) => scanJsonReferences(db.postMetaSocial, "gallery", key) },
  { name: "profileMeta.featuredMedia", count: (db, key) => scanJsonReferences(db.profileMeta, "featuredMedia", key) },
  { name: "storyMeta.elements", count: (db, key) => scanJsonReferences(db.storyMeta, "elements", key) },
  { name: "user.profileLinks", count: (db, key) => scanJsonReferences(db.user, "profileLinks", key) },
];

/** Count rows whose JSON column mentions `key` (batched scan). */
async function scanJsonReferences(delegate: Db, field: string, key: string): Promise<number> {
  if (!delegate?.findMany) return 0;
  let found = 0;
  for (let skip = 0; ; skip += 500) {
    const rows = await delegate.findMany({
      select: { [field]: true },
      skip,
      take: 500,
    });
    if (!rows.length) break;
    for (const row of rows) {
      const value = row[field];
      if (value != null && JSON.stringify(value).includes(key)) found += 1;
    }
    if (rows.length < 500) break;
  }
  return found;
}

export async function countObjectReferences(
  db: Db,
  key: string,
): Promise<{ total: number; bySource: Record<string, number>; errors: string[] }> {
  const bySource: Record<string, number> = {};
  const errors: string[] = [];
  await Promise.all(
    S3_REFERENCE_SOURCES.map(async (source) => {
      try {
        const count = await source.count(db, key);
        if (count > 0) bySource[source.name] = count;
      } catch {
        errors.push(source.name);
      }
    }),
  );
  const total = Object.values(bySource).reduce((sum, count) => sum + count, 0);
  return { total, bySource, errors };
}

/**
 * Delete an S3 object only when nothing references it any more (see
 * S3_REFERENCE_SOURCES). Unsafe keys and unconfigured buckets finish
 * without retry. Dry-run (option or S3_GC_DRY_RUN=true) only logs what
 * would happen — use it after enabling GC on an existing bucket.
 */
export async function deleteUnreferencedObject(
  db: Db,
  key: string,
  log: WorkerLog = defaultLog,
  options: { dryRun?: boolean } = {},
): Promise<"deleted" | "referenced" | "skipped" | "dry-run"> {
  if (!isSafeUploadKey(key)) {
    log("s3-delete skipped unsafe key", { key });
    return "skipped";
  }
  const { total, bySource, errors } = await countObjectReferences(db, key);
  if (total > 0 || errors.length) {
    log("s3-delete kept referenced object", { key, references: total, bySource, errors });
    return "referenced";
  }
  const dryRun = options.dryRun ?? process.env.S3_GC_DRY_RUN === "true";
  if (dryRun) {
    log("s3-delete dry-run: would delete unreferenced object", { key });
    return "dry-run";
  }
  const deleted = await deleteObject({ key });
  log(deleted ? "s3-delete deleted object" : "s3-delete not configured, skipped", { key });
  return deleted ? "deleted" : "skipped";
}

/* ------------------------------------------------------------------ */
/* Beta 1: time capsules, story countdowns, trash purge                */
/* ------------------------------------------------------------------ */

async function notifyUnique(
  db: Db,
  userIds: string[],
  kind: string,
  payload: Record<string, unknown>,
): Promise<void> {
  for (const userId of new Set(userIds)) {
    await db.uniqueNotification
      ?.create({ data: { userId, kind, payload } })
      .catch(() => undefined);
  }
}

/**
 * Open due time capsules from the scheduler (previously lazy on read):
 * stamps openedAt exactly once (atomic claim), notifies author +
 * recipients in-app, realtime and push. The lazy read path stays as a
 * safety net and shares the same claim, so nobody is notified twice.
 */
export async function openDueCapsules(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<number> {
  if (!db.timeCapsule) return 0;
  let due: Db[];
  try {
    due = await db.timeCapsule.findMany({
      where: { opensAt: { lte: now }, openedAt: null },
      include: { recipients: true },
      orderBy: { opensAt: "asc" },
      take: 100,
    });
  } catch {
    return 0; // table not migrated yet
  }
  let opened = 0;
  for (const capsule of due) {
    const claim = await db.timeCapsule.updateMany({
      where: { id: capsule.id, openedAt: null },
      data: { openedAt: now },
    });
    if (!claim.count) continue;
    opened += 1;
    const recipientIds: string[] = (capsule.recipients ?? []).map((row: Db) => row.userId);
    const audience = [...new Set([capsule.authorId, ...recipientIds])];
    await db.capsuleRecipient
      ?.updateMany({
        where: { capsuleId: capsule.id, notifiedAt: null },
        data: { notifiedAt: now },
      })
      .catch(() => undefined);
    await notifyUnique(db, audience, "capsule_opened", {
      capsuleId: capsule.id,
      actorId: capsule.authorId,
    });
    publish(audience, {
      type: "capsule-opened",
      userId: capsule.authorId,
      payload: { capsuleId: capsule.id },
    });
    await enqueueJob(db, {
      type: "push-send",
      dedupeKey: `push-capsule:${capsule.id}`,
      payload: {
        userIds: audience,
        title: "incommon",
        body: capsule.title ? `Time capsule opened: ${capsule.title}` : "A time capsule opened",
        url: "/time-capsule",
        tag: `capsule:${capsule.id}`,
      },
    }).catch(() => undefined);
    log("capsule opened", { capsuleId: capsule.id, audience: audience.length });
  }
  return opened;
}

type CountdownElement = { id?: string; type?: string; label?: string; endsAt?: string };

/**
 * Notify story countdown subscribers ("remind" interactions) once the
 * element's endsAt passes. notifiedAt is the atomic claim; interactions
 * whose story/element is gone are stamped silently so they never retry.
 */
export async function notifyDueCountdowns(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<number> {
  if (!db.storyInteraction || !db.storyMeta) return 0;
  let pending: Db[];
  try {
    pending = await db.storyInteraction.findMany({
      where: { kind: "countdown", value: "remind", notifiedAt: null },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
  } catch {
    return 0; // notifiedAt column not migrated yet
  }
  if (!pending.length) return 0;
  const storyIds = [...new Set(pending.map((row: Db) => row.storyId))];
  const metas = await db.storyMeta
    .findMany({ where: { storyId: { in: storyIds } } })
    .catch(() => []);
  const metaByStory = new Map<string, Db>(metas.map((meta: Db) => [meta.storyId, meta]));
  let notified = 0;
  for (const row of pending) {
    const meta = metaByStory.get(row.storyId);
    const elements: CountdownElement[] = Array.isArray(meta?.elements) ? meta.elements : [];
    const element = elements.find(
      (entry) => entry?.type === "countdown" && entry?.id === row.elementId,
    );
    const endsAt = element?.endsAt ? new Date(element.endsAt) : null;
    if (element && endsAt && !Number.isNaN(endsAt.getTime()) && endsAt > now) continue;
    // Due (or the element/story vanished): claim exactly once.
    const claim = await db.storyInteraction.updateMany({
      where: { id: row.id, notifiedAt: null },
      data: { notifiedAt: now },
    });
    if (!claim.count || !element) continue;
    notified += 1;
    const label = typeof element.label === "string" ? element.label : null;
    await notifyUnique(db, [row.userId], "story_countdown_ended", {
      storyId: row.storyId,
      elementId: row.elementId,
      label,
      actorId: meta?.authorId ?? null,
    });
    publish([row.userId], {
      type: "story-countdown-ended",
      userId: meta?.authorId,
      payload: { storyId: row.storyId, elementId: row.elementId, label },
    });
    await enqueueJob(db, {
      type: "push-send",
      dedupeKey: `push-countdown:${row.id}`,
      payload: {
        userIds: [row.userId],
        title: "incommon",
        body: label ? `Countdown ended: ${label}` : "A story countdown ended",
        url: "/home",
        tag: `countdown:${row.storyId}:${row.elementId}`,
      },
    }).catch(() => undefined);
    log("story countdown notified", { storyId: row.storyId, userId: row.userId });
  }
  return notified;
}

/**
 * Hard-delete posts whose 30-day trash window expired. Media keys are
 * handed to S3 GC (reference-checked there). Note the existing FK
 * cascade: purging a trashed parent also removes its replies, exactly
 * like the old hard delete did.
 */
export async function purgeTrashedPosts(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<{ purged: number; s3Jobs: number }> {
  let due: Db[];
  try {
    due = await db.post.findMany({
      where: { deletedAt: { lte: trashPurgeCutoff(now) } },
      select: { id: true, imageUrl: true, linkImage: true },
      orderBy: { deletedAt: "asc" },
      take: 100,
    });
  } catch {
    return { purged: 0, s3Jobs: 0 }; // deletedAt not migrated yet
  }
  if (!due.length) return { purged: 0, s3Jobs: 0 };
  const keys = new Set<string>();
  for (const post of due) {
    for (const url of [post.imageUrl, post.linkImage]) {
      const key = extractUploadKey(url);
      if (key) keys.add(key);
    }
  }
  const result = await db.post.deleteMany({
    where: { id: { in: due.map((post: Db) => post.id) }, deletedAt: { not: null } },
  });
  let s3Jobs = 0;
  for (const key of keys) {
    await enqueueJob(db, {
      type: "s3-delete",
      payload: { key },
      dedupeKey: `s3-delete:${key}`,
    }).catch(() => undefined);
    s3Jobs += 1;
  }
  log("trash-purge", { purged: result.count, s3Jobs });
  return { purged: result.count, s3Jobs };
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
    case "capsule-open":
      await openDueCapsules(db, now, log);
      return;
    case "story-countdown":
      await notifyDueCountdowns(db, now, log);
      return;
    case "trash-purge":
      await purgeTrashedPosts(db, now, log);
      return;
    case "weekly-digest":
      await runWeeklyDigests(db, now, log);
      return;
    case "search-alerts":
      await runSearchAlerts(db, now, log);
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
  // Beta 1: capsules/countdowns are time-sensitive, run them inline;
  // the trash purge is a periodic sweep via the job queue.
  await openDueCapsules(db, now, log).catch(() => 0);
  await notifyDueCountdowns(db, now, log).catch(() => 0);
  await enqueueJob(db, {
    type: "trash-purge",
    dedupeKey: `trash-purge:${Math.floor(now.getTime() / 3_600_000)}`,
  }).catch(() => undefined);
  const bucket = Math.floor(now.getTime() / (10 * 60_000));
  await enqueueJob(db, {
    type: "cleanup-expired",
    dedupeKey: `cleanup-expired:${bucket}`,
  }).catch(() => undefined);
  await enqueueJob(db, {
    type: "weekly-digest",
    dedupeKey: `weekly-digest:${Math.floor(now.getTime() / 3_600_000)}`,
  }).catch(() => undefined);
  await enqueueJob(db, {
    type: "search-alerts",
    dedupeKey: `search-alerts:${Math.floor(now.getTime() / 3_600_000)}`,
  }).catch(() => undefined);
  await enqueueJob(db, {
    type: "account-delete",
    dedupeKey: `account-delete-sweep:${Math.floor(now.getTime() / 3_600_000)}`,
  }).catch(() => undefined);
  const jobs = await runJobsOnce(db, { workerId: options?.workerId, now, log });
  return { messages, posts, jobs };
}
