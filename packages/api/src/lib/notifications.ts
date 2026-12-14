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
  };
  user: {
    findMany: (args: any) => Promise<Array<{ id: string }>>;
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
