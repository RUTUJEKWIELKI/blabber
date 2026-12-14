import { normalizeHashtag, parseHashtags } from "./text";

// Pure helpers for the extras router (stories/notes/events/interests,
// Common Ground, custom feeds, wrapped, creator stats). No DB access here —
// the router fetches rows and these functions score/shape them, which keeps
// the matching logic unit-testable with fake rows (see extras.test.ts).

// ---------------------------------------------------------------------------
// Interest catalog
// ---------------------------------------------------------------------------

/** Fixed catalog of interest slugs. The UI translates slugs for display. */
export const INTEREST_SLUGS = [
  "music",
  "film",
  "books",
  "gaming",
  "tech",
  "sport",
  "cooking",
  "travel",
  "photography",
  "art",
  "science",
  "history",
  "nature",
  "fitness",
  "fashion",
  "cars",
  "anime",
  "coding",
  "design",
  "business",
  "education",
  "pets",
  "gardening",
  "podcasts",
] as const;

export type InterestSlug = (typeof INTEREST_SLUGS)[number];

export const MAX_INTERESTS = 12;

const CATALOG = new Set<string>(INTEREST_SLUGS);

export function isInterestSlug(value: string): value is InterestSlug {
  return CATALOG.has(value);
}

/**
 * Validate user-supplied slugs against the catalog.
 * Returns the deduped valid slugs (input order kept, capped at MAX_INTERESTS)
 * and the invalid entries so the router can reject with a clear message.
 */
export function validateInterestSlugs(input: readonly string[]): {
  slugs: InterestSlug[];
  invalid: string[];
} {
  const slugs: InterestSlug[] = [];
  const invalid: string[] = [];
  for (const raw of input) {
    const slug = raw.trim().toLowerCase();
    if (!slug) continue;
    if (!isInterestSlug(slug)) {
      if (!invalid.includes(slug)) invalid.push(slug);
      continue;
    }
    if (!slugs.includes(slug) && slugs.length < MAX_INTERESTS) slugs.push(slug);
  }
  return { slugs, invalid };
}

/** Intersection of two slug lists, in catalog order (stable explanations). */
export function sharedInterests(
  mine: readonly string[],
  theirs: readonly string[],
): InterestSlug[] {
  const mineSet = new Set(mine);
  const theirsSet = new Set(theirs);
  return INTEREST_SLUGS.filter((slug) => mineSet.has(slug) && theirsSet.has(slug));
}

/**
 * Common Ground score, 0–100.
 * 70 points for covering my interests, 30 for overall similarity (Jaccard),
 * so someone sharing 2 of my 2 interests outranks someone sharing 2 of 12
 * even when the shared count is identical. 0 when nothing is shared.
 */
export function scoreSharedInterests(
  mine: readonly string[],
  theirs: readonly string[],
): number {
  const shared = sharedInterests(mine, theirs).length;
  if (shared === 0 || mine.length === 0) return 0;
  const union = new Set([...mine, ...theirs]).size;
  const coverage = shared / mine.length;
  const jaccard = union === 0 ? 0 : shared / union;
  return Math.round(coverage * 70 + jaccard * 30);
}

export type RankedPerson<T> = T & { shared: InterestSlug[]; score: number };

/**
 * Rank candidates by shared interests with me. Candidates with no shared
 * interest are dropped. Ties break on shared count, then follower count,
 * then id, so ordering is deterministic.
 */
export function rankPeople<T extends { id: string; slugs: readonly string[]; followerCount?: number }>(
  mine: readonly string[],
  candidates: readonly T[],
  limit = 20,
): Array<RankedPerson<T>> {
  return candidates
    .map((candidate) => ({
      ...candidate,
      shared: sharedInterests(mine, candidate.slugs),
      score: scoreSharedInterests(mine, candidate.slugs),
    }))
    .filter((candidate) => candidate.shared.length > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.shared.length - a.shared.length ||
        (b.followerCount ?? 0) - (a.followerCount ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, limit);
}

/**
 * Slugs mentioned in free text (event title, group name/description, …).
 * Matches whole words and hashtags, case-insensitively, so "musical" does
 * not match "music" but "#music" and "Music!" do. Catalog order out.
 */
export function slugsInText(text: string, slugs: readonly string[]): InterestSlug[] {
  if (!text) return [];
  const wanted = new Set(slugs);
  const words = new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}_]+/u)
      .filter(Boolean),
  );
  return INTEREST_SLUGS.filter((slug) => wanted.has(slug) && words.has(slug));
}

/**
 * Shared interests with a group, from its members' slug lists.
 * A slug counts as shared when at least one other member has it; the score
 * rewards slugs held by more members (capped per slug so one huge group
 * cannot drown out a small, focused one).
 */
export function groupSharedInterests(
  mine: readonly string[],
  memberSlugLists: readonly (readonly string[])[],
): { shared: InterestSlug[]; score: number } {
  const mineSet = new Set(mine);
  const memberCounts = new Map<string, number>();
  for (const list of memberSlugLists) {
    for (const slug of new Set(list)) {
      if (mineSet.has(slug)) memberCounts.set(slug, (memberCounts.get(slug) ?? 0) + 1);
    }
  }
  const shared = INTEREST_SLUGS.filter((slug) => memberCounts.has(slug));
  const score = shared.reduce(
    (sum, slug) => sum + Math.min(memberCounts.get(slug) ?? 0, 5),
    0,
  );
  return { shared, score };
}

// ---------------------------------------------------------------------------
// Custom feeds
// ---------------------------------------------------------------------------

export type CustomFeedDef = {
  hashtags: string[];
  words: string[];
  authorIds: string[];
};

export const CUSTOM_FEED_LIMITS = { hashtags: 20, words: 20, authorIds: 50 } as const;

/** Normalize a custom-feed definition: lowercase, dedupe, cap each list. */
export function normalizeCustomFeedDef(input: {
  hashtags?: readonly string[];
  words?: readonly string[];
  authorIds?: readonly string[];
}): CustomFeedDef {
  const hashtags: string[] = [];
  for (const raw of input.hashtags ?? []) {
    const tag = normalizeHashtag(raw);
    if (tag && !hashtags.includes(tag) && hashtags.length < CUSTOM_FEED_LIMITS.hashtags) {
      hashtags.push(tag);
    }
  }
  const words: string[] = [];
  for (const raw of input.words ?? []) {
    const word = raw.trim().toLowerCase();
    if (word && !words.includes(word) && words.length < CUSTOM_FEED_LIMITS.words) {
      words.push(word);
    }
  }
  const authorIds: string[] = [];
  for (const raw of input.authorIds ?? []) {
    const id = raw.trim();
    if (id && !authorIds.includes(id) && authorIds.length < CUSTOM_FEED_LIMITS.authorIds) {
      authorIds.push(id);
    }
  }
  return { hashtags, words, authorIds };
}

export function isEmptyCustomFeed(def: CustomFeedDef): boolean {
  return def.hashtags.length === 0 && def.words.length === 0 && def.authorIds.length === 0;
}

/**
 * Does a post belong in a custom feed? Any single criterion is enough:
 * author match, exact hashtag match (#music does not match #musical),
 * or a case-insensitive word/phrase substring.
 */
export function matchesCustomFeed(
  post: { content: string; authorId: string },
  def: CustomFeedDef,
): boolean {
  if (isEmptyCustomFeed(def)) return false;
  if (def.authorIds.includes(post.authorId)) return true;
  if (def.hashtags.length) {
    const tags = new Set(parseHashtags(post.content));
    if (def.hashtags.some((tag) => tags.has(tag))) return true;
  }
  if (def.words.length) {
    const haystack = post.content.toLowerCase();
    if (def.words.some((word) => haystack.includes(word))) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------

export type StoryRow = {
  id: string;
  userId: string;
  mediaUrl: string | null;
  text: string | null;
  background: string | null;
  createdAt: Date;
  expiresAt: Date;
};

/**
 * Group story rows by author: my group first, then groups with unseen
 * stories, then most recent activity. Stories inside a group are oldest
 * first (playback order).
 */
export function groupStories<T extends StoryRow>(
  rows: readonly T[],
  meId: string,
  seenStoryIds: ReadonlySet<string>,
): Array<{ userId: string; stories: Array<T & { seen: boolean; mine: boolean }> }> {
  const byUser = new Map<string, Array<T & { seen: boolean; mine: boolean }>>();
  for (const row of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const story = { ...row, seen: seenStoryIds.has(row.id), mine: row.userId === meId };
    const group = byUser.get(row.userId);
    if (group) group.push(story);
    else byUser.set(row.userId, [story]);
  }
  return [...byUser.entries()]
    .map(([userId, stories]) => ({ userId, stories }))
    .sort((a, b) => {
      if (a.userId === meId) return -1;
      if (b.userId === meId) return 1;
      const aUnseen = a.stories.some((s) => !s.seen) ? 0 : 1;
      const bUnseen = b.stories.some((s) => !s.seen) ? 0 : 1;
      if (aUnseen !== bUnseen) return aUnseen - bUnseen;
      const aLatest = a.stories.at(-1)?.createdAt.getTime() ?? 0;
      const bLatest = b.stories.at(-1)?.createdAt.getTime() ?? 0;
      return bLatest - aLatest;
    });
}

// ---------------------------------------------------------------------------
// Wrapped + creator stats aggregation
// ---------------------------------------------------------------------------

export type WrappedPostRow = {
  id: string;
  content: string;
  parentId: string | null;
  createdAt: Date;
  likeCount: number;
};

export type WrappedStats = {
  /** Top-level posts published in the year. */
  posts: number;
  topHashtags: Array<{ tag: string; count: number }>;
  mostLikedPost: { id: string; content: string; createdAt: Date; likeCount: number } | null;
  /** Distinct UTC days with any activity (posts, replies, likes given, …). */
  activeDays: number;
};

/**
 * Aggregate the post-derived part of a yearly Wrapped from raw rows.
 * Rows outside `year` (UTC) are ignored, so callers may pass a superset.
 * `activityDates` adds non-post activity (likes given, reposts, …) to the
 * active-days count.
 */
export function aggregateWrapped(input: {
  year: number;
  posts: readonly WrappedPostRow[];
  activityDates?: readonly Date[];
  topHashtagLimit?: number;
}): WrappedStats {
  const inYear = (date: Date) => date.getUTCFullYear() === input.year;
  const rows = input.posts.filter((post) => inYear(post.createdAt));
  const topLevel = rows.filter((post) => !post.parentId);

  const tagCounts = new Map<string, number>();
  for (const post of topLevel) {
    for (const tag of parseHashtags(post.content)) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const topHashtags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, input.topHashtagLimit ?? 5);

  let mostLikedPost: WrappedStats["mostLikedPost"] = null;
  for (const post of topLevel) {
    if (
      !mostLikedPost ||
      post.likeCount > mostLikedPost.likeCount ||
      (post.likeCount === mostLikedPost.likeCount &&
        post.createdAt.getTime() < mostLikedPost.createdAt.getTime())
    ) {
      mostLikedPost = {
        id: post.id,
        content: post.content,
        createdAt: post.createdAt,
        likeCount: post.likeCount,
      };
    }
  }
  const days = new Set<string>();
  for (const post of rows) days.add(post.createdAt.toISOString().slice(0, 10));
  for (const date of input.activityDates ?? []) {
    if (inYear(date)) days.add(date.toISOString().slice(0, 10));
  }

  return { posts: topLevel.length, topHashtags, mostLikedPost, activeDays: days.size };
}

/**
 * Bucket post/like timestamps into the last `days` UTC calendar days ending
 * today (oldest first), zero-filled — the creator-stats mini chart series.
 */
export function bucketByDay(input: {
  postDates: readonly Date[];
  likeDates: readonly Date[];
  days?: number;
  now?: Date;
}): Array<{ date: string; posts: number; likes: number }> {
  const days = input.days ?? 14;
  const now = input.now ?? new Date();
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const buckets: Array<{ date: string; posts: number; likes: number }> = [];
  const byDate = new Map<string, { date: string; posts: number; likes: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const key = new Date(start - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const bucket = { date: key, posts: 0, likes: 0 };
    buckets.push(bucket);
    byDate.set(key, bucket);
  }
  for (const date of input.postDates) {
    const bucket = byDate.get(date.toISOString().slice(0, 10));
    if (bucket) bucket.posts += 1;
  }
  for (const date of input.likeDates) {
    const bucket = byDate.get(date.toISOString().slice(0, 10));
    if (bucket) bucket.likes += 1;
  }
  return buckets;
}

/** Normalize bookmark tags: trim, lowercase, dedupe, cap count and length. */
export function normalizeTags(input: readonly string[], max = 10): string[] {
  const tags: string[] = [];
  for (const raw of input) {
    const tag = raw.trim().toLowerCase().slice(0, 30);
    if (tag && !tags.includes(tag) && tags.length < max) tags.push(tag);
  }
  return tags;
}
