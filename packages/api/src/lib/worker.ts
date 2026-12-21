import { violatesContentPolicy } from "@blabber/auth/content-policy";
import { deletionDue, latestDeletionOrder } from "./account";
import { canWriteInConversation, pushRecipientIds } from "./chat";
import { expireBetaInvites } from "./beta";
import { runSearchAlerts, runWeeklyDigests } from "./beta5";
import { runEmailJob, scrubEmailPayload, type EmailSendFn } from "./email";
import { enqueueJob, jobBackoffMs, jobFailureOutcome, JOB_LOCK_TIMEOUT_MS } from "./jobs";
import { readVapidConfig, sendPush, type PushSender, type VapidConfig } from "./push";
import { allowedNotifications, notifyPostPublished } from "./notifications";
import { publish } from "./realtime";
import { trashPurgeCutoff } from "./post-visibility";
import { deleteObject, extractUploadKey, isSafeUploadKey } from "./s3";
import { plainTextSnippet } from "./text";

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

async function publishOneMessage(db: Db, messageId: string, now: Date, log: WorkerLog): Promise<boolean> {
  const claimed = await db.$transaction(async (tx: Db) => {
    // The scan is not a claim. Re-read under a row lock, including for
    // legacy messages without metadata. A failed enqueue rolls back the
    // claim, and no realtime event is sent until the commit succeeds.
    const rows = await tx.$queryRaw`
      SELECT id FROM "message"
      WHERE id = ${messageId} AND "scheduledAt" <= ${now} AND "deletedAt" IS NULL
        AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
      FOR UPDATE SKIP LOCKED
    `;
    if (!rows.length) return null;
    const meta = await tx.messageMeta.findUnique({ where: { messageId } });
    if (meta?.publishedAt) return null;
    const message = await tx.message.findUniqueOrThrow({
      where: { id: messageId },
      include: {
        sender: { select: { id: true, name: true, username: true, image: true } },
        conversation: { select: { type: true } },
      },
    });
    const { conversationId, senderId } = message;
    if (meta) {
      const updated = await tx.messageMeta.updateMany({
        where: { messageId, publishedAt: null },
        data: { publishedAt: now },
      });
      if (!updated.count) return null;
    } else {
      await tx.messageMeta.create({ data: { messageId, conversationId, senderId, publishedAt: now } });
    }

    // History becomes due by timestamp. Never replay a notification later
    // if the sender has since left or the DM was blocked before delivery.
    const participants = await tx.conversationParticipant.findMany({
      where: { conversationId, status: { in: ["active", "request"] } },
      select: { userId: true, mutedUntil: true, role: true, status: true },
    });
    const sender = participants.find((row: Db) => row.userId === senderId);
    if (!canWriteInConversation(message.conversation.type, sender?.role, sender?.status)) return null;
    const recipients = participants.filter((row: Db) => row.userId !== senderId);
    if (message.conversation.type === "dm") {
      if (recipients.length !== 1) return null;
      const peer = recipients[0].userId;
      if (await tx.blockedUser.findFirst({
        where: { OR: [{ blockerId: peer, blockedId: senderId }, { blockerId: senderId, blockedId: peer }] },
        select: { blockerId: true },
      })) return null;
    }
    await tx.conversation.updateMany({
      where: { id: conversationId, OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: now } }] },
      data: { lastMessageAt: now },
    });
    const pushIds = pushRecipientIds(recipients, now);
    if (pushIds.length) {
      await enqueueJob(tx, {
        type: "push-send",
        dedupeKey: `push-message:${messageId}`,
        payload: {
          userIds: pushIds,
          title: message.sender?.name ?? "incommon",
          body: plainTextSnippet(message.content ?? "", 120) || "…",
          url: `/messages/${conversationId}`,
          tag: `conversation:${conversationId}`,
        },
      });
    }
    return { message, recipientIds: recipients.map((row: Db) => row.userId) };
  });
  if (!claimed) return false;
  const { message, recipientIds } = claimed;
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
  log("published scheduled message", { messageId: message.id });
  return true;
}

export async function publishDueMessages(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<number> {
  // Publication does not clear scheduledAt. Filter out published rows
  // *before* LIMIT, otherwise the first hundred starve every later page.
  const due = await db.$queryRaw`
    SELECT m.id FROM "message" m
    LEFT JOIN "message_meta" meta ON meta."messageId" = m.id
    WHERE m."scheduledAt" <= ${now} AND m."deletedAt" IS NULL
      AND (m."expiresAt" IS NULL OR m."expiresAt" > ${now})
      AND meta."publishedAt" IS NULL
    ORDER BY m."scheduledAt", m.id
    LIMIT 100
  `;
  let published = 0;
  let failures = 0;
  for (const { id } of due) {
    try {
      if (await publishOneMessage(db, id, now, log)) published += 1;
    } catch {
      failures += 1;
    }
  }
  if (failures) throw new Error(`publish-messages: ${failures} transaction(s) failed`);
  return published;
}

export async function publishDuePosts(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<number> {
  const due = await db.post.findMany({
    where: { scheduledAt: { lte: now }, deletedAt: null, moderation: { is: null } },
    select: { id: true, authorId: true, content: true, parentId: true, quotedPostId: true },
    orderBy: { scheduledAt: "asc" },
    take: 100,
  });
  let published = 0;
  for (const post of due) {
    // Claim + publish in one atomic update (mirrors post.publishNow:
    // scheduledAt cleared, createdAt bumped so it lands at the top).
    const claimed = await db.post.updateMany({
      where: { id: post.id, scheduledAt: { lte: now }, deletedAt: null, moderation: { is: null } },
      data: { scheduledAt: null, createdAt: now },
    });
    if (claimed.count === 0) continue;
    published += 1;
    // Deferred REPLY/QUOTE/MENTION notifications: scheduling must not
    // leak the unpublished post, so they go out only now that it is
    // live. Idempotent against publishNow and pre-split scheduled posts.
    await notifyPostPublished(db, post).catch((error: unknown) => {
      log("scheduled post notify failed", {
        postId: post.id,
        error: error instanceof Error ? error.message : String(error),
      });
    });
    // A follow is not an audience grant. The owner gets a refresh hint;
    // other clients discover this post only via authorized reads.
    publish([post.authorId], { type: "post-published" });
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
  // Delete only the scanned batch. Commit the media cleanup handoff
  // with the deletion so queue outages cannot orphan the stored files.
  const stories = await db.$transaction(async (tx: Db) => {
    const rows = await tx.$queryRaw`
      SELECT id, "mediaUrl" FROM "story" WHERE "expiresAt" <= ${now}
      ORDER BY "expiresAt", id LIMIT 200 FOR UPDATE SKIP LOCKED
    `;
    if (!rows.length) return { count: 0, queued: 0 };
    const keys = new Set<string>();
    for (const row of rows) {
      const key = extractUploadKey(row.mediaUrl);
      if (key) keys.add(key);
    }
    const queued = keys.size ? await tx.job.createMany({
      data: [...keys].map(key => ({
        type: "s3-delete", payload: { key }, dedupeKey: `s3-delete:${key}`,
      })),
      skipDuplicates: true,
    }) : { count: 0 };
    const removed = await tx.story.deleteMany({
      where: { id: { in: rows.map((row: Db) => row.id) }, expiresAt: { lte: now } },
    });
    return { count: removed.count, queued: queued.count };
  });
  s3Jobs += stories.queued;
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
        body: plainTextSnippet(capsule.title ? `Time capsule opened: ${capsule.title}` : "A time capsule opened"),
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
        body: plainTextSnippet(label ? `Countdown ended: ${label}` : "A story countdown ended"),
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
    where: { id: { in: due.map((post: Db) => post.id) }, deletedAt: { lte: trashPurgeCutoff(now) } },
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

export const PUSH_MAX_ATTEMPTS = 5;

export type PushJobPayload = {
  userIds?: string[];
  /** Internal pointer only. Never copy into the payload sent to a device. */
  notificationId?: string;
  /** RC1 targeted retry: only these subscriptions are re-attempted. */
  subscriptionIds?: string[];
  pushAttempt?: number;
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
};

/**
 * A queued job may outlive its audience. Only the existing non-post
 * producers may supply snippets. Unknown and post jobs (including retries)
 * are content-free hints: the client must read an authorized inbox.
 */
function pushDisplay(payload: PushJobPayload) {
  const { tag = "", url = "" } = payload;
  const conversation = tag.startsWith("conversation:") && /^\/messages\/[a-zA-Z0-9_-]+$/.test(url) &&
    tag === "conversation:" + url.slice("/messages/".length);
  if (conversation || (tag.startsWith("capsule:") && url === "/time-capsule") ||
      (tag.startsWith("countdown:") && url === "/home") || (tag === "test" && url === "/messages")) {
    return { title: payload.title ?? "incommon", body: plainTextSnippet(payload.body ?? ""), url, tag };
  }
  return { title: "incommon", body: "…", url: "/notifications", tag: "notifications" };
}

/**
 * Deliver a push job. Dead subscriptions (404/410) are deleted;
 * transient failures are re-queued as a new push-send job addressed to
 * ONLY the failed subscriptions (backoff, capped at PUSH_MAX_ATTEMPTS),
 * so a partial failure never re-notifies people who already got it —
 * the pre-RC1 code silently dropped partial failures. If the retry
 * enqueue itself fails, the error propagates and the job queue retries
 * the whole job (possible duplicates, but nothing is lost).
 */
export async function runPushSend(
  db: Db,
  payload: PushJobPayload,
  log: WorkerLog = defaultLog,
  deps: { config?: VapidConfig | null; send?: PushSender; now?: Date } = {},
): Promise<{ sent: number; gone: number; failed: number; retryQueued: boolean }> {
  const userIds = [...new Set(payload.userIds ?? [])];
  if (!userIds.length || violatesContentPolicy(payload.title, payload.body, payload.url)) {
    return { sent: 0, gone: 0, failed: 0, retryQueued: false };
  }
  const config = deps.config === undefined ? readVapidConfig() : deps.config;
  if (!config) {
    log("push-send skipped: VAPID not configured", { userIds: userIds.length });
    return { sent: 0, gone: 0, failed: 0, retryQueued: false };
  }
  let recipients = userIds;
  const isPostHint = payload.tag?.startsWith("post:") || payload.tag === "notifications" ||
    /^\/(?:posts?|notifications)(?:[/?#]|$)/.test(payload.url ?? "");
  if (payload.notificationId !== undefined || isPostHint) {
    // No active post push producer today. Never replay a legacy post hint
    // without an inbox pointer, or trust a recipient bound at enqueue time.
    const skipped = { sent: 0, gone: 0, failed: 0, retryQueued: false };
    if (!payload.notificationId) return skipped;
    const event = await db.notification.findFirst({
      where: { id: payload.notificationId, recipientId: { in: userIds }, readAt: null },
      select: { recipientId: true, postId: true, type: true, actorId: true },
    });
    if (!event?.postId || !(await allowedNotifications(db, event.recipientId, [event])).length) return skipped;
    recipients = [event.recipientId];
  }
  const display = pushDisplay(payload.notificationId ? {} : payload);
  const subscriptions = await db.pushSubscription.findMany({
    where: {
      userId: { in: recipients },
      ...(payload.subscriptionIds?.length ? { id: { in: payload.subscriptionIds } } : {}),
    },
  });
  let sent = 0;
  let gone = 0;
  const failedIds: string[] = [];
  for (const subscription of subscriptions) {
    const result = await sendPush(
      subscription,
      display,
      { config, send: deps.send },
    );
    if (result.ok) sent += 1;
    else if (result.gone) {
      gone += 1;
      await db.pushSubscription.delete({ where: { id: subscription.id } }).catch(() => undefined);
    } else failedIds.push(subscription.id);
  }
  const failed = failedIds.length;
  const attempt = payload.pushAttempt ?? 1;
  let retryQueued = false;
  if (failed > 0 && attempt < PUSH_MAX_ATTEMPTS) {
    const now = deps.now ?? new Date();
    await enqueueJob(db, {
      type: "push-send",
      runAt: new Date(now.getTime() + jobBackoffMs(attempt)),
      maxAttempts: PUSH_MAX_ATTEMPTS,
      payload: {
        userIds: recipients,
        ...(payload.notificationId ? { notificationId: payload.notificationId } : {}),
        subscriptionIds: failedIds,
        pushAttempt: attempt + 1,
        ...display,
      },
    });
    retryQueued = true;
  } else if (failed > 0) {
    log("push-send giving up after max attempts", { failed, attempt });
  }
  log("push-send", { sent, gone, failed, retryQueued });
  return { sent, gone, failed, retryQueued };
}

/** RC1 scheduler sweep: beta reservations + invites expiry (lib/beta). */
export async function runBetaExpire(
  db: Db,
  now: Date = new Date(),
  log: WorkerLog = defaultLog,
): Promise<{ reservationsExpired: number; invitesExpired: number; waitlistReset: number }> {
  const result = await expireBetaInvites(db, now);
  if (result.reservationsExpired || result.invitesExpired || result.waitlistReset) {
    log("beta-expire", result);
  }
  return result;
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
  const due = await db.accountDeletion.findMany({
    where: { cancelledAt: null, completedAt: null, deleteAfter: { lte: now } },
    orderBy: [{ deleteAfter: "asc" }, { id: "asc" }],
    take: 50,
  });
  let deleted = 0;
  let failures = 0;
  for (const row of due) {
    try {
      const removed = await db.$transaction(async (tx: Db) => {
        // Use the same lock order as request/cancel. The initial scan may
        // be stale by the time we run, including for legacy duplicates.
        await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${row.userId} FOR UPDATE`;
        const latest = await tx.accountDeletion.findFirst({
          where: { userId: row.userId },
          orderBy: latestDeletionOrder(),
        });
        if (!latest) return false;
        const active = { userId: row.userId, cancelledAt: null, completedAt: null };
        if (!deletionDue(latest, now)) {
          // A newer request gets its full grace period. A cancellation
          // wins even when legacy requests have identical timestamps.
          await tx.accountDeletion.updateMany({
            where: {
              ...active,
              requestedAt: latest.cancelledAt || latest.completedAt
                ? { lte: latest.requestedAt } : { lt: latest.requestedAt },
            },
            data: { cancelledAt: now },
          });
          return false;
        }
        const claim = await tx.accountDeletion.updateMany({
          where: { ...active, id: latest.id, deleteAfter: { lte: now } },
          data: { completedAt: now },
        });
        if (!claim.count) return false;
        await tx.accountDeletion.updateMany({
          where: { ...active, requestedAt: { lte: latest.requestedAt } },
          data: { completedAt: now },
        });
        // Verification requests use the private staff queue, a legacy table
        // without a User foreign key. Clear these along with the account.
        await tx.feedback.deleteMany({ where: { userId: row.userId, category: "verification" } });
        // An already-absent user is reconciled, not counted as deleted.
        // Any actual database failure rolls back the completion stamp.
        return (await tx.user.deleteMany({ where: { id: row.userId } })).count === 1;
      });
      if (removed) {
        deleted += 1;
        log("account-delete", { userId: row.userId });
      }
    } catch {
      failures += 1;
    }
  }
  // One broken row must not stop other accounts from being processed.
  if (failures) throw new Error(`account-delete: ${failures} transaction(s) failed`);
  return { deleted };
}

export type JobHandlerDeps = {
  emailSend?: EmailSendFn;
  emailEnv?: Record<string, string | undefined>;
  pushSend?: PushSender;
  pushConfig?: VapidConfig | null;
  /** Test seam: replace a handler by job type. */
  handlers?: Record<string, (db: Db, job: Db) => Promise<void>>;
};

async function runJobHandler(
  db: Db,
  job: Db,
  now: Date,
  log: WorkerLog,
  deps: JobHandlerDeps = {},
): Promise<void> {
  const override = deps.handlers?.[job.type as string];
  if (override) return override(db, job);
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  switch (job.type) {
    case "cleanup-expired":
      await cleanupExpired(db, now, log);
      return;
    case "s3-delete":
      await deleteUnreferencedObject(db, String(payload.key ?? ""), log);
      return;
    case "push-send":
      await runPushSend(db, payload as never, log, {
        send: deps.pushSend,
        config: deps.pushConfig,
        now,
      });
      return;
    case "email": {
      const result = await runEmailJob(payload, { send: deps.emailSend, env: deps.emailEnv });
      log("email-send", { sent: result.sent, skipped: result.skipped });
      return;
    }
    case "beta-expire":
      await runBetaExpire(db, now, log);
      return;
    case "publish-message":
      await publishOneMessage(db, String(payload.messageId ?? ""), now, log);
      return;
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

/**
 * Drain claimable jobs once. Multi-instance + restart safety (RC1):
 * - claim is one conditional updateMany (pending-and-due, or running
 *   with a stale/absent lease), so two instances racing the same job
 *   produce exactly one winner;
 * - the lease (lockedAt/lockedBy) is renewed by heartbeat while the
 *   handler runs, so a long job is not stolen, while a crashed
 *   worker's job becomes claimable after the lease timeout;
 * - completion/failure writes are fenced on lockedBy: a worker that
 *   lost its lease cannot overwrite the new owner's outcome;
 * - terminal email jobs have their payload scrubbed (no reset links
 *   left sitting in the job table).
 */
export async function runJobsOnce(
  db: Db,
  options?: {
    workerId?: string;
    limit?: number;
    now?: Date;
    log?: WorkerLog;
    leaseMs?: number;
    deps?: JobHandlerDeps;
  },
): Promise<{ claimed: number; done: number; retried: number; failed: number; leaseLost: number }> {
  const now = options?.now ?? new Date();
  const log = options?.log ?? defaultLog;
  const limit = options?.limit ?? 20;
  const workerId = options?.workerId ?? "worker";
  const leaseMs = options?.leaseMs ?? JOB_LOCK_TIMEOUT_MS;
  const staleBefore = new Date(now.getTime() - leaseMs);
  const claimable = {
    OR: [
      { status: "pending", runAt: { lte: now } },
      { status: "running", lockedAt: { lte: staleBefore } },
      { status: "running", lockedAt: null },
    ],
  };
  const candidates = await db.job.findMany({
    where: claimable,
    orderBy: { runAt: "asc" },
    take: limit,
  });
  let claimed = 0;
  let done = 0;
  let retried = 0;
  let failed = 0;
  let leaseLost = 0;
  for (const job of candidates) {
    if (job.attempts >= job.maxAttempts) {
      const exhausted = await db.job.updateMany({
        where: { id: job.id, ...claimable },
        data: {
          status: "failed",
          finishedAt: now,
          lastError: "attempts exhausted",
          lockedAt: null,
          lockedBy: null,
          ...(job.type === "email" ? { payload: scrubEmailPayload(job.payload) } : {}),
        },
      });
      if (exhausted.count === 1) failed += 1;
      continue;
    }
    const claim = await db.job.updateMany({
      where: { id: job.id, ...claimable },
      data: {
        status: "running",
        lockedAt: now,
        lockedBy: workerId,
        attempts: { increment: 1 },
      },
    });
    if (claim.count === 0) continue; // another instance won
    claimed += 1;

    const heartbeat = setInterval(() => {
      void db.job
        .updateMany({
          where: { id: job.id, status: "running", lockedBy: workerId },
          data: { lockedAt: new Date() },
        })
        .catch(() => undefined);
    }, Math.max(1_000, Math.floor(leaseMs / 3)));
    heartbeat.unref?.();

    const finish = async (data: Record<string, unknown>): Promise<boolean> => {
      const written = await db.job.updateMany({
        where: { id: job.id, status: "running", lockedBy: workerId },
        data: { ...data, lockedAt: null, lockedBy: null },
      });
      return written.count === 1;
    };

    try {
      await runJobHandler(db, job, now, log, options?.deps);
      const ok = await finish({
        status: "done",
        finishedAt: now,
        lastError: null,
        ...(job.type === "email" ? { payload: scrubEmailPayload(job.payload) } : {}),
      });
      if (ok) done += 1;
      else {
        leaseLost += 1;
        log("job lease lost before completion write", { jobId: job.id, type: job.type });
      }
    } catch (error) {
      const outcome = jobFailureOutcome(job, error, now);
      const ok = await finish({
        ...outcome,
        ...(job.type === "email" && outcome.status === "failed"
          ? { payload: scrubEmailPayload(job.payload) }
          : {}),
      }).catch(() => false);
      if (!ok) {
        leaseLost += 1;
        log("job lease lost before failure write", { jobId: job.id, type: job.type });
      } else if (outcome.status === "failed") failed += 1;
      else retried += 1;
      log("job failed", { jobId: job.id, type: job.type, outcome: outcome.status });
    } finally {
      clearInterval(heartbeat);
    }
  }
  return { claimed, done, retried, failed, leaseLost };
}

/**
 * One scheduler+queue tick: publish what's due, enqueue periodic sweeps
 * (deduped per bucket), then drain the job queue. Each step is isolated:
 * one failing sweep (or a DB blip in one table) logs and the rest of the
 * tick still runs; the next tick retries whatever was missed.
 */
export async function workerTick(
  db: Db,
  options?: { workerId?: string; now?: Date; log?: WorkerLog; deps?: JobHandlerDeps },
): Promise<{ messages: number; posts: number; jobs: Awaited<ReturnType<typeof runJobsOnce>> }> {
  const now = options?.now ?? new Date();
  const log = options?.log ?? defaultLog;
  const step = async <T>(name: string, work: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      log(`tick step failed: ${name}`, {
        error: error instanceof Error ? error.message : String(error),
      });
      return fallback;
    }
  };
  const messages = await step("publish-messages", () => publishDueMessages(db, now, log), 0);
  const posts = await step("publish-posts", () => publishDuePosts(db, now, log), 0);
  // Beta 1: capsules/countdowns are time-sensitive, run them inline;
  // the trash purge is a periodic sweep via the job queue.
  await step("capsules", () => openDueCapsules(db, now, log), 0);
  await step("countdowns", () => notifyDueCountdowns(db, now, log), 0);
  const hour = Math.floor(now.getTime() / 3_600_000);
  const tenMinutes = Math.floor(now.getTime() / (10 * 60_000));
  for (const [type, dedupeKey] of [
    ["trash-purge", `trash-purge:${hour}`],
    ["cleanup-expired", `cleanup-expired:${tenMinutes}`],
    ["weekly-digest", `weekly-digest:${hour}`],
    ["search-alerts", `search-alerts:${hour}`],
    ["account-delete", `account-delete-sweep:${hour}`],
    // RC1: reservation/invite expiry is time-sensitive (15m claim TTL),
    // so it rides the 10-minute bucket, not the hourly one.
    ["beta-expire", `beta-expire:${tenMinutes}`],
  ] as const) {
    await enqueueJob(db, { type, dedupeKey }).catch(() => undefined);
  }
  const jobs = await runJobsOnce(db, {
    workerId: options?.workerId,
    now,
    log,
    deps: options?.deps,
  });
  return { messages, posts, jobs };
}
