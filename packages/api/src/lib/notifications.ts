import type { Context } from "../context";
import { excludedActorIds } from "./features";
import { readablePostPreviews } from "./social";
import { parseMentions, plainTextSnippet } from "./text";

export type NotificationKind = "LIKE" | "REPLY" | "FOLLOW" | "MENTION" | "QUOTE" | "REPOST" | "FOLLOW_REQUEST" | "FOLLOW_ACCEPTED" | "HELPFUL";

type NotificationDb = Pick<Context["db"], "user" | "post" | "notification" | "threadMute"> & {
  postMetaSocial?: Pick<Context["db"]["postMetaSocial"], "findUnique">;
};

export async function mutedThreadKeys(db: NotificationDb, userId: string, keys: string[]) {
  if (!keys.length) return new Set<string>();
  const matches = await db.threadMute.findMany({
    where: { userId, threadKey: { in: [...new Set(keys)] } }, select: { threadKey: true },
  });
  return new Set(matches.map(row => row.threadKey));
}
type Target = { type: string; actorId: string; postId: string | null };
const accountEvents = new Set(["FOLLOW", "FOLLOW_REQUEST", "FOLLOW_ACCEPTED"]);

/**
 * A notification is a pointer, never proof that its recipient may still see
 * the actor or post. Use current policy for every inbox, count and export.
 * For likes/reposts the actor is not the author, so check both separately.
 */
async function notificationAccess<T extends Target>(
  db: NotificationDb, viewerId: string, rows: readonly T[], history = false,
) {
  const postIds = [...new Set(rows.flatMap(row => row.postId ? [row.postId] : []))];
  // Actor eligibility and post eligibility are independent: a like's actor
  // need not be the author. Do not pass an actor-only set as post policy.
  const actorIds = [...new Set(rows.map(({ actorId }) => actorId).filter(Boolean))];
  const [excluded, previews] = await Promise.all([
    excludedActorIds(db, viewerId, actorIds),
    readablePostPreviews(db, viewerId, postIds),
  ]);
  const blocked = new Set(excluded);
  // Mutes are delivery preferences, not grants. Account events and
  // independent quote posts are not replies in the muted discussion.
  const muted = history ? new Set<string>() :
    await mutedThreadKeys(db, viewerId, [...previews.values()].flatMap(p => p.threadKeys));
  const allowed = rows.filter(row => {
    if (!row.actorId || blocked.has(row.actorId)) return false;
    if (accountEvents.has(row.type)) return row.postId === null;
    const post = row.postId && previews.get(row.postId);
    return post && !post.threadKeys.some(key => muted.has(key));
  });
  return { allowed, previews };
}

export async function allowedNotifications<T extends Target>(
  db: NotificationDb, viewerId: string, rows: readonly T[],
): Promise<T[]> {
  if (!rows.length) return [];
  return (await notificationAccess(db, viewerId, rows)).allowed;
}

/** An account export is own history, not a notification delivery surface. */
export async function authorizedNotificationHistory<T extends Target>(
  db: NotificationDb, viewerId: string, rows: readonly T[],
): Promise<T[]> {
  if (!rows.length) return [];
  return (await notificationAccess(db, viewerId, rows, true)).allowed;
}

/** Never use post text from the notification query or from a stored digest. */
export async function notificationPreviews<T extends Target>(
  db: NotificationDb, viewerId: string, rows: readonly T[],
  // Only the explicit muted-history tab includes pre-mute rows.
  mutedHistory?: ReadonlySet<string>,
) {
  if (!rows.length) return [];
  const { allowed, previews } = await notificationAccess(db, viewerId, rows, !!mutedHistory);
  return allowed.map(row => {
    const post = row.postId ? previews.get(row.postId) : null;
    return {
      ...row,
      threadKey: post ? post.threadKeys.find(key => mutedHistory?.has(key)) ?? post.threadKeys.at(-1)! : null,
      post: post ? { id: post.id, parentId: post.parentId, content: plainTextSnippet(post.content, 280) } : null,
    };
  });
}

export async function notify(
  db: NotificationDb,
  input: {
    recipientIds: Array<string | null | undefined>;
    actorId: string;
    type: NotificationKind;
    postId?: string | null;
  },
) {
  const recipientIds = [...new Set(input.recipientIds.filter(Boolean) as string[])].filter(
    (id) => id !== input.actorId,
  );
  if (recipientIds.length === 0) return;
  const target = { actorId: input.actorId, type: input.type, postId: input.postId ?? null };
  const allowed: string[] = [];
  // Bound in-flight policy reads for posts mentioning several people.
  // An unavailable policy store must never turn into permission to notify.
  for (let i = 0; i < recipientIds.length; i += 4) {
    const batch = recipientIds.slice(i, i + 4);
    const decisions = await Promise.all(batch.map(async recipientId => {
      const rows = await allowedNotifications(db, recipientId, [target]).catch(() => []);
      return rows.length > 0;
    }));
    allowed.push(...batch.filter((_, index) => decisions[index]));
  }
  if (allowed.length === 0) return;
  await db.notification.createMany({
    data: allowed.map((recipientId) => ({
      recipientId,
      actorId: input.actorId,
      type: input.type,
      postId: input.postId ?? null,
    })),
  });
}

export async function notifyMentions(
  db: NotificationDb,
  input: { content: string; actorId: string; postId: string; excludeIds?: string[] },
) {
  const usernames = parseMentions(input.content);
  if (usernames.length === 0) return;
  const users = await db.user.findMany({
    where: { username: { in: usernames } },
    select: { id: true },
  });
  const exclude = new Set(input.excludeIds ?? []);
  await notify(db, {
    recipientIds: users.map((user) => user.id).filter((id) => !exclude.has(id)),
    actorId: input.actorId,
    type: "MENTION",
    postId: input.postId,
  });
}

/**
 * REPLY / QUOTE / MENTION notifications for a post becoming visible.
 *
 * Called at creation for immediately-published posts, and by the worker
 * (or post.publishNow) when a scheduled post goes live — never at
 * scheduling time, because the notification payload carries the post
 * content and would leak a not-yet-published post to the mentioned /
 * replied-to / quoted users.
 *
 * Idempotent: recipients who already hold a notification of the same
 * type for this post+actor are skipped, so a worker/publishNow race —
 * or a post scheduled before this split existed, whose notifications
 * already went out at creation — never double-notifies.
 */
export async function notifyPostPublished(
  db: NotificationDb,
  post: {
    id: string;
    authorId: string;
    content: string;
    parentId?: string | null;
    quotedPostId?: string | null;
    parentAuthorId?: string | null;
    quotedAuthorId?: string | null;
  },
): Promise<void> {
  // No recipients means no preview-policy or deduplication reads. A caller
  // may pass an already resolved author instead of the original post ID.
  const usernames = parseMentions(post.content ?? "");
  if (!post.parentId && !post.quotedPostId && !post.parentAuthorId && !post.quotedAuthorId && !usernames.length) return;

  // The notification inbox can show a post preview. Keep restricted
  // and warning-gated publication out of that separate visibility surface.
  if (db.postMetaSocial?.findUnique) {
    try {
      const postIds = post.parentId ? [post.id, post.parentId] : [post.id];
      const gates = await Promise.all(postIds.map((postId) => db.postMetaSocial!.findUnique({
        where: { postId },
        select: { visibility: true, spoiler: true, contentWarning: true },
      })));
      if (gates.some((meta) => meta && (meta.visibility !== "public" || meta.spoiler || meta.contentWarning))) return;
    } catch {
      return; // Cannot establish this post is safe to preview.
    }
  }
  let parentAuthorId = post.parentAuthorId ?? null;
  if (!parentAuthorId && post.parentId && db.post) {
    parentAuthorId =
      (await db.post.findUnique({ where: { id: post.parentId }, select: { authorId: true } }))
        ?.authorId ?? null;
  }
  let quotedAuthorId = post.quotedAuthorId ?? null;
  if (!quotedAuthorId && post.quotedPostId && db.post) {
    quotedAuthorId =
      (await db.post.findUnique({ where: { id: post.quotedPostId }, select: { authorId: true } }))
        ?.authorId ?? null;
  }

  const alreadySent = new Set<string>();
  try {
    const existing = (await db.notification.findMany?.({
      where: { postId: post.id, actorId: post.authorId },
      select: { recipientId: true, type: true },
    })) ?? [];
    for (const row of existing) alreadySent.add(`${row.type}:${row.recipientId}`);
  } catch {
    // Dedupe is best-effort; a failed lookup must not lose notifications.
  }
  const fresh = (type: NotificationKind, recipientId: string | null) =>
    recipientId && !alreadySent.has(`${type}:${recipientId}`) ? [recipientId] : [];

  await notify(db, {
    recipientIds: fresh("QUOTE", quotedAuthorId),
    actorId: post.authorId,
    type: "QUOTE",
    postId: post.id,
  });
  await notify(db, {
    recipientIds: fresh("REPLY", parentAuthorId),
    actorId: post.authorId,
    type: "REPLY",
    postId: post.id,
  });

  if (usernames.length) {
    const users = await db.user.findMany({
      where: { username: { in: usernames } },
      select: { id: true },
    });
    await notify(db, {
      recipientIds: users
        .map((user) => user.id)
        .filter((id) => id !== parentAuthorId && !alreadySent.has(`MENTION:${id}`)),
      actorId: post.authorId,
      type: "MENTION",
      postId: post.id,
    });
  }
}
