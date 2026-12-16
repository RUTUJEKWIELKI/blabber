import { readablePostIds } from "./social";

type PostReference = { parentId: string | null; quotedPostId: string | null };
type ActivityReference = { postId: string };

/**
 * An account export includes the owner's own data, even old bookmark
 * notes and activity timestamps. It does not grant renewed access to
 * the referenced posts or disclose their IDs after access is lost.
 */
export async function exportPostReferences<
  P extends PostReference, B extends ActivityReference, L extends ActivityReference,
>(db: any, viewerId: string, posts: P[], bookmarks: B[], likes: L[]) {
  const ids = new Set<string>();
  for (const { parentId, quotedPostId } of posts) {
    if (parentId) ids.add(parentId);
    if (quotedPostId) ids.add(quotedPostId);
  }
  for (const item of bookmarks) ids.add(item.postId);
  for (const item of likes) ids.add(item.postId);
  const candidates = [...ids];
  const visible = new Set<string>();
  // Personal archives may span years of activity. Bound database parameters
  // without dropping the owner's entries or leaking raw IDs on errors.
  for (let start = 0; start < candidates.length; start += 500) {
    const allowed = await readablePostIds(db, viewerId, candidates.slice(start, start + 500));
    for (const id of allowed) visible.add(id);
  }
  const redact = (id: string | null) => id && visible.has(id) ? id : null;
  return {
    posts: posts.map(({ parentId, quotedPostId, ...own }) => ({
      ...own, parentId: redact(parentId), quotedPostId: redact(quotedPostId),
    })),
    bookmarks: bookmarks.map(({ postId, ...own }) => ({ ...own, postId: redact(postId) })),
    likes: likes.map(({ postId, ...own }) => ({ ...own, postId: redact(postId) })),
  };
}
