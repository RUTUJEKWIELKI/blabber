import { viewerExclusions } from "./features";
import { filterPostsByVisibility, readablePostIds } from "./social";

type Exclusions = Awaited<ReturnType<typeof viewerExclusions>>;
type PostIdentity = { id: string; authorId: string; content: string };
type Card = PostIdentity & {
  quotedPost: PostIdentity | null;
  _count: { replies: number; quotes: number };
};

/** Only disclose interactions by accounts the reader may see. */
export function interactionWhere(viewerId: string) {
  return {
    user: {
      blockedBy: { none: { blockerId: viewerId } },
      blocking: { none: { blockedId: viewerId } },
      mutedBy: { none: { muterId: viewerId } },
      OR: [
        { id: viewerId },
        { isPrivate: false },
        { followers: { some: { followerId: viewerId } } },
      ],
    },
  };
}

/**
 * Post cards in the feed, boards, collections and local discovery share
 * the same rules. A quoted target is a separate preview, not a permission
 * granted by the quoting author. Never return unfiltered relation counts.
 */
export async function visiblePostCards<T extends Card>(
  db: any,
  posts: T[],
  viewerId: string,
  snapshot?: Exclusions,
  scheduledOnly = false,
  recommended = false,
) {
  if (!posts.length) return [];
  const exclusions = snapshot ?? await viewerExclusions(db, viewerId);
  const visible = await filterPostsByVisibility(db, posts, viewerId, {
    exclusions, recommended,
    scheduledOwnerIds: scheduledOnly ? new Set(posts.map(({ id }) => id)) : undefined,
  });
  const targets = visible.flatMap(({ quotedPost }) => quotedPost ? [quotedPost] : []);
  const counted = visible.filter(({ _count }) => _count.replies || _count.quotes).map(({ id }) => id);
  const [quoted, counts] = await Promise.all([
    filterPostsByVisibility(db, targets, viewerId, { exclusions, requirePreview: true }),
    childCounts(db, counted, viewerId, exclusions),
  ]);
  const allowed = new Set(quoted.map(({ id }) => id));
  return visible.map((post) => ({
    ...post,
    quotedPost: post.quotedPost && allowed.has(post.quotedPost.id) ? post.quotedPost : null,
    _count: { ...post._count, ...counts.get(post.id) },
  }));
}

export async function childCounts(
  db: any,
  ids: string[],
  viewerId: string,
  exclusions: Exclusions,
  { requirePreview = false } = {},
) {
  const counts = new Map(ids.map((id) => [id, { replies: 0, quotes: 0 }]));
  if (!ids.length) return counts;
  // Bound the extra work on popular posts. This is a conservative count
  // of visible rows, not a fallback to raw totals when the cap is hit.
  const rows: { id: string; parentId: string | null; quotedPostId: string | null }[] = await db.post.findMany({
    where: { OR: [{ parentId: { in: ids } }, { quotedPostId: { in: ids } }] },
    select: { id: true, parentId: true, quotedPostId: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1000,
  });
  const readable = await readablePostIds(db, viewerId, rows.map(({ id }) => id), { exclusions, requirePreview });
  for (const row of rows) {
    if (!readable.has(row.id)) continue;
    const parent = row.parentId && counts.get(row.parentId);
    const target = row.quotedPostId && counts.get(row.quotedPostId);
    if (parent) parent.replies++;
    if (target) target.quotes++;
  }
  return counts;
}
