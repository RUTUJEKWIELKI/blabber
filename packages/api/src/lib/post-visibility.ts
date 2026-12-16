/**
 * Beta 1: one definition of "this post may be shown" for every surface.
 *
 * A post is invisible when either:
 * - moderation hid it (`PostModeration` row exists), or
 * - the author soft-deleted it (`Post.deletedAt` set; it then lives only
 *   in the author's trash for {@link TRASH_RETENTION_DAYS} days).
 *
 * Apply {@link VISIBLE_POST_WHERE} to every post query that renders or
 * counts posts for non-admins: feeds, search, profiles, explore, extras,
 * RSS/JSON, sitemap, share/embed/OG. The only exceptions are the admin
 * panel (sees hidden posts, flagged) and the author's trash (sees own
 * soft-deleted posts). Quoted posts are nulled out via
 * {@link isPostVisible} when the quoted row carries the marker fields.
 */

import { violatesContentPolicy } from "@blabber/auth/content-policy";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** Prisma where-fragment: not admin-hidden, not soft-deleted. */
export const VISIBLE_POST_WHERE = {
  deletedAt: null,
  moderation: { is: null },
} as const;

/** Merge the visibility fragment into an existing where object. */
export function withVisiblePost<T extends Record<string, unknown>>(where: T): T {
  return { ...where, ...VISIBLE_POST_WHERE };
}

/** Days a soft-deleted post stays restorable in the author's trash. */
export const TRASH_RETENTION_DAYS = 30;
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** When a trashed post is hard-deleted by the worker. */
export function trashExpiresAt(deletedAt: Date | string): Date {
  return new Date(new Date(deletedAt).getTime() + TRASH_RETENTION_MS);
}

/** Cutoff for the purge sweep: deletedAt <= this is due for hard delete. */
export function trashPurgeCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - TRASH_RETENTION_MS);
}

type VisibilityMarkers = {
  deletedAt?: Date | string | null;
  moderation?: unknown;
  content?: string | null;
  imageUrl?: string | null;
  imageAlt?: string | null;
  linkUrl?: string | null;
  linkTitle?: string | null;
  linkDescription?: string | null;
  linkImage?: string | null;
};

/**
 * Row-level check for posts already fetched (e.g. a quoted post selected
 * alongside its parent, where Prisma cannot filter a to-one relation).
 * Missing marker fields count as visible, so callers must select
 * `deletedAt` + `moderation` for this to mean anything.
 */
export function isPostVisible(post: VisibilityMarkers | null | undefined): boolean {
  if (!post) return false;
  if (post.deletedAt) return false;
  if (post.moderation) return false;
  if (violatesContentPolicy(post.content, post.imageUrl, post.imageAlt, post.linkUrl,
    post.linkTitle, post.linkDescription, post.linkImage)) return false;
  return true;
}

/**
 * Ids from `ids` that moderation hid or the author soft-deleted.
 * Used where the main query cannot carry the where-fragment (rows fetched
 * through a join table, notification payloads, ...). Missing tables
 * (pre-migration client) fail open, matching the rest of the codebase:
 * before the Beta 1 migration nothing can be hidden/trashed yet.
 */
export async function invisiblePostIds(db: Db, ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Set();
  const invisible = new Set<string>();
  try {
    const [hidden, deleted] = await Promise.all([
      db.postModeration.findMany({
        where: { postId: { in: unique } },
        select: { postId: true },
      }),
      db.post.findMany({
        where: { id: { in: unique }, deletedAt: { not: null } },
        select: { id: true },
      }),
    ]);
    for (const row of hidden) invisible.add(row.postId);
    for (const row of deleted) invisible.add(row.id);
  } catch {
    return new Set();
  }
  return invisible;
}

/**
 * Cursor for the next feed page after post-fetch filtering (muted words,
 * friends/list visibility) shrank the scanned window.
 *
 * `scannedIds` are the rows fetched with take=limit+1, `visibleIds` the
 * survivors in order. When more survivors exist than the page holds, the
 * cursor is the last returned row so the rest is re-scanned. Otherwise
 * every scanned row was either returned or definitively filtered, so the
 * cursor advances past the whole window — using the last *visible* row
 * there re-scanned filtered rows, and an all-filtered page produced a
 * null cursor that made older posts unreachable.
 */
export function nextFeedCursor(input: {
  scannedIds: readonly string[];
  visibleIds: readonly string[];
  limit: number;
  hasMore: boolean;
}): string | null {
  if (!input.hasMore) return null;
  if (input.visibleIds.length > input.limit) {
    return input.visibleIds[input.limit - 1] ?? null;
  }
  return input.scannedIds.at(-1) ?? null;
}

/** Drop admin-hidden / soft-deleted posts from an already-fetched list. */
export async function filterVisiblePosts<T extends { id: string }>(
  db: Db,
  posts: T[],
): Promise<T[]> {
  if (!posts.length) return posts;
  // Rows that already carry the markers need no extra query.
  const needsLookup = posts.filter(
    (post) => !("deletedAt" in post) || !("moderation" in post),
  );
  const invisible = await invisiblePostIds(
    db,
    needsLookup.map((post) => post.id),
  );
  return posts.filter(
    (post) => isPostVisible(post as VisibilityMarkers) && !invisible.has(post.id),
  );
}
