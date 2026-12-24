/**
 * Shared presentation rules for feed / rail / explore / messages
 * (audit A17–A23). One place decides thresholds and counters so the
 * rail, Explore and Search cannot disagree with each other.
 */

/**
 * A hashtag only counts as "trending" with at least this many posts.
 * Below the threshold every surface shows the same empty message
 * instead of sometimes listing a 1-post tag (A17/A20).
 */
export const MIN_TRENDING_POSTS = 2;

export function trendingTags<T extends { count: number }>(tags: readonly T[] | undefined | null): T[] {
  return (tags ?? []).filter((tag) => tag.count >= MIN_TRENDING_POSTS);
}

/**
 * Views shown on a post card (A23): the viewer is looking at the post,
 * so the counter never reads 0 next to likes/replies — and never goes
 * negative if the server sends a stale value.
 */
export function displayViewCount(viewCount: number | undefined | null): number {
  return Math.max(1, viewCount ?? 0);
}

/** Like/repost counters clamp at 0 during optimistic updates (A23). */
export function clampCount(value: number): number {
  return Math.max(0, value);
}

/**
 * Task views where the right rail only steals working width (A17):
 * messages (master–detail needs the room) and settings.
 */
export function isTaskViewPath(pathname: string): boolean {
  return (
    pathname === "/messages" ||
    pathname.startsWith("/messages/") ||
    pathname.startsWith("/bots/") ||
    /^\/apps\/?$/.test(pathname) ||
    pathname === "/developers" ||
    pathname.startsWith("/developers/") ||
    ["/admin", "/studio", "/media", "/live", "/projects", "/boards", "/events", "/play"].some((route) => pathname === route || pathname.startsWith(route + "/")) ||
    pathname === "/personalize" ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/")
  );
}

/**
 * Conversation folder filters are proportional to the list (A18):
 * with a handful of conversations the chips collapse behind one
 * toggle; they stay visible when there is something to filter, when
 * custom folders exist, or while a non-default folder is active (so
 * the user can always get back to "all").
 */
export function conversationFiltersExpandedByDefault({
  total,
  customFolders,
  folder,
}: {
  total: number;
  customFolders: number;
  folder: string;
}): boolean {
  return total > 5 || customFolders > 0 || folder !== "all";
}
