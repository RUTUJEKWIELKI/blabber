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
export async function viewerExclusions(db: any, viewerId: string) {
  const [muted, blocked, blockedBy, hidden, me, follows] = await Promise.all([
    db.mutedUser.findMany({ where: { muterId: viewerId }, select: { mutedId: true } }),
    db.blockedUser.findMany({ where: { blockerId: viewerId }, select: { blockedId: true } }),
    db.blockedUser.findMany({ where: { blockedId: viewerId }, select: { blockerId: true } }),
    db.hiddenPost.findMany({ where: { userId: viewerId }, select: { postId: true } }),
    db.user.findUnique({ where: { id: viewerId }, select: { mutedWords: true } }),
    db.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true } }),
  ]);
  return {
    authorIds: [...new Set([...muted.map((x:any)=>x.mutedId), ...blocked.map((x:any)=>x.blockedId), ...blockedBy.map((x:any)=>x.blockerId)])].filter((id:string)=>id!==viewerId),
    hiddenPostIds: hidden.map((x:any)=>x.postId),
    mutedWords: me?.mutedWords ?? [],
    followingIds: follows.map((x:any)=>x.followingId),
  };
}
