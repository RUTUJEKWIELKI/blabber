import { parseMentions } from "./text";

export type NotificationKind = "LIKE" | "REPLY" | "FOLLOW" | "MENTION";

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
    findMany: (args: {
      where: { username: { in: string[] } };
      select: { id: true };
    }) => Promise<Array<{ id: string }>>;
  };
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
  await db.notification.createMany({
    data: recipientIds.map((recipientId) => ({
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
