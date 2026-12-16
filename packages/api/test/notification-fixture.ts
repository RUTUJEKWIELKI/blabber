/** Synthetic policy inputs shared by notification, worker and router tests. */
export function notificationFixture(ids: string[] = ["p1"], authorId = "writer") {
  const posts = ids.map(id => ({
    id, authorId, parentId: null as string | null, content: "Visible ||not in snippets||",
    scheduledAt: null as Date | null, deletedAt: null as Date | null, moderation: null,
    author: { isPrivate: false, suspendedUntil: null },
  }));
  const metadata = ids.map(postId => ({
    postId, authorId, visibility: "public", contentWarning: null as string | null, spoiler: false,
  }));
  const blocks: { blockerId: string; blockedId: string }[] = [];
  const empty = { findMany: async () => [] };
  const db = {
    post: {
      findMany: async ({ where }: any) => posts.filter(row => !where.id || where.id.in.includes(row.id)),
    },
    postMetaSocial: {
      findMany: async ({ where }: any) => metadata.filter(row => where.postId.in.includes(row.postId)),
      create: async ({ data }: { data: unknown }) => data,
    },
    user: { findUnique: async () => ({ mutedWords: [], suspendedUntil: null }) },
    threadMute: empty, accountState: empty, accountDeletion: empty, hiddenPost: empty, mutedUser: empty, follow: empty,
    friendship: empty, friendListMember: empty,
    blockedUser: {
      findMany: async ({ where }: any) => blocks.filter(row =>
        row.blockerId === where.blockerId || row.blockedId === where.blockedId),
    },
  };
  return { db, posts, metadata, blocks };
}
