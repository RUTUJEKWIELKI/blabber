import { parseMentions } from "./text";

export type NotificationKind = "LIKE" | "REPLY" | "FOLLOW" | "MENTION" | "QUOTE" | "REPOST" | "FOLLOW_REQUEST" | "FOLLOW_ACCEPTED";

type NotificationDb = {
  notification: {
    createMany: (args: {
      data: Array<{
        recipientId: string;
        actorId: string;
        type: NotificationKind;
        postId?: string | null;
      }>;
    }) => Promise<unknown>;
    findMany?: (args: any) => Promise<Array<{ recipientId: string; type: string }>>;
  };
  user: {
    findMany: (args: any) => Promise<Array<{ id: string }>>;
  };
  post?: {
    findUnique: (args: any) => Promise<{ authorId: string } | null>;
  };
  postMetaSocial?: {
    findUnique: (args: {
      where: { postId: string };
      select: { visibility: true; spoiler: true; contentWarning: true };
    }) => Promise<{ visibility: string; spoiler: boolean; contentWarning: string | null } | null>;
  };
  mutedUser?: { findMany: (args: any) => Promise<Array<{ muterId: string }>> };
  blockedUser?: { findMany: (args: any) => Promise<Array<{ blockerId: string; blockedId: string }>> };
};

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
  let allowed = recipientIds;
  try {
    if (db.mutedUser) {
      const muted = await db.mutedUser.findMany({ where: { mutedId: input.actorId, muterId: { in: recipientIds } }, select: { muterId: true } });
      const skip = new Set(muted.map((row) => row.muterId));
      allowed = allowed.filter((id) => !skip.has(id));
    }
    if (db.blockedUser) {
      const blocks = await db.blockedUser.findMany({ where: { OR: [{ blockerId: input.actorId, blockedId: { in: recipientIds } }, { blockedId: input.actorId, blockerId: { in: recipientIds } }] }, select: { blockerId: true, blockedId: true } });
      const skip = new Set(blocks.flatMap((row) => [row.blockerId, row.blockedId]));
      allowed = allowed.filter((id) => !skip.has(id) || id === input.actorId);
    }
  } catch { /* safety tables may not exist before migration in dev */ }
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
  // The notification inbox can show a post preview. Keep restricted
  // and warning-gated publication out of that separate visibility surface.
  if (db.postMetaSocial) {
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

  const usernames = parseMentions(post.content ?? "");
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
