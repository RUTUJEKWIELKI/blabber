export function parseSearchOperators(query: string) {
  let rest = ` ${query.trim()} `;
  let fromUsername: string | null = null;
  let hashtag: string | null = null;
  rest = rest.replace(/\sfrom:@?([a-zA-Z0-9_]{3,20})\s/i, (_m, name) => { fromUsername = String(name).toLowerCase(); return " "; });
  rest = rest.replace(/\s#([\p{L}\p{N}_]{1,50})\s/u, (_m, tag) => { hashtag = String(tag).toLowerCase(); return " "; });
  return { text: rest.trim().replace(/\s+/g, " "), fromUsername, hashtag };
}
export function containsMutedWord(content: string, mutedWords: string[]) {
  const haystack = content.toLowerCase();
  return mutedWords.some((word) => word.trim() && haystack.includes(word.trim().toLowerCase()));
}
export function pollPercent(votes: number, total: number) {
  return total <= 0 ? 0 : Math.round((votes / total) * 100);
}
/**
 * Account relations relevant to this viewer. Callers with an existing page
 * of candidates should not materialize the viewer's entire account graph.
 */
export async function excludedActorIds(db: any, viewerId: string, authors?: string[]): Promise<string[]> {
  if (authors?.length === 0) return [];
  const scope = (field: string) => authors ? { AND: { [field]: { in: authors } } } : {};
  const [muted, blocked, blockedBy] = await Promise.all([
    db.mutedUser.findMany({ where: { muterId: viewerId, ...scope("mutedId") }, select: { mutedId: true } }),
    db.blockedUser.findMany({ where: { blockerId: viewerId, ...scope("blockedId") }, select: { blockedId: true } }),
    db.blockedUser.findMany({ where: { blockedId: viewerId, ...scope("blockerId") }, select: { blockerId: true } }),
  ]);
  const ids = new Set<string>([
    ...muted.map((row: { mutedId: string }) => row.mutedId),
    ...blocked.map((row: { blockedId: string }) => row.blockedId),
    ...blockedBy.map((row: { blockerId: string }) => row.blockerId),
  ]);
  ids.delete(viewerId);
  return [...ids];
}

type ExclusionScope = {
  authorIds: string[];
  postIds: string[];
  // A follow is relevant to the visibility check only for private accounts.
  privateAuthorIds: string[];
};

export async function viewerExclusions(db: any, viewerId: string, scope?: ExclusionScope) {
  const [authorIds, hidden, me, follows] = await Promise.all([
    excludedActorIds(db, viewerId, scope?.authorIds),
    db.hiddenPost.findMany({
      where: { userId: viewerId, ...(scope ? { postId: { in: scope.postIds } } : {}) },
      select: { postId: true },
    }),
    db.user.findUnique({ where: { id: viewerId }, select: { mutedWords: true } }),
    scope?.privateAuthorIds.length === 0 ? [] : db.follow.findMany({
      where: { followerId: viewerId, ...(scope ? { followingId: { in: scope.privateAuthorIds } } : {}) },
      select: { followingId: true },
    }),
  ]);
  return {
    authorIds,
    hiddenPostIds: hidden.map((x: { postId: string }) => x.postId),
    mutedWords: me?.mutedWords ?? [],
    followingIds: follows.map((x: { followingId: string }) => x.followingId),
  };
}
