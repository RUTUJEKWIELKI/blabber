import { parseHashtags } from "./text";

type Rankable = {
  id: string;
  authorId: string;
  createdAt: Date;
  content: string;
  _count: { likes: number; reposts: number };
};

type RankingOptions =
  | { mode: "weekly"; now: Date }
  | {
      mode: "recommended";
      now: Date;
      followingIds: ReadonlySet<string>;
      followedTags: ReadonlySet<string>;
    };

function score(post: Rankable, options: RankingOptions): number {
  const ageHours = Math.max(0, options.now.getTime() - post.createdAt.getTime()) / 3_600_000;
  // Diminishing returns; neither repeated views nor private bookmarks
  // influence placement. A repost carries more weight than a like.
  const engagement = Math.log2(1 + post._count.likes + 2 * post._count.reposts);
  if (options.mode === "weekly") return Math.min(12, engagement) - ageHours / 36;

  const followedAuthor = options.followingIds.has(post.authorId);
  const followedTopic = parseHashtags(post.content).some((tag) => options.followedTags.has(tag));
  // One bonus per signal, not per matching tag. Together with engagement
  // they are worth at most 36 hours before the author-diversity penalty.
  return Math.min(3, engagement / 2) + (followedAuthor ? 2 : 0) + (followedTopic ? 1 : 0) - ageHours / 6;
}

/**
 * Reorder only a bounded, already-visible window. A soft penalty spreads
 * authors out without discarding posts or leaving single-author feeds empty.
 * Keep the input order untouched: pagination must use the original boundary.
 */
export function rankFeed<T extends Rankable>(posts: readonly T[], options: RankingOptions): T[] {
  const remaining = posts.map((post) => ({ post, score: score(post, options) }));
  const ranked: T[] = [];
  const appearances = new Map<string, number>();
  while (remaining.length) {
    const lastAuthor = ranked.at(-1)?.authorId;
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (const [index, candidate] of remaining.entries()) {
      const { post } = candidate;
      const penalty = Math.min(2, (appearances.get(post.authorId) ?? 0) * 0.5)
        + (post.authorId === lastAuthor ? 1.5 : 0);
      const adjusted = candidate.score - penalty;
      const best = remaining[bestIndex]!.post;
      if (adjusted > bestScore || (adjusted === bestScore &&
        (post.createdAt > best.createdAt ||
          (post.createdAt.getTime() === best.createdAt.getTime() && post.id > best.id)))) {
        bestIndex = index;
        bestScore = adjusted;
      }
    }
    const winner = remaining.splice(bestIndex, 1)[0]!.post;
    ranked.push(winner);
    appearances.set(winner.authorId, (appearances.get(winner.authorId) ?? 0) + 1);
  }
  return ranked;
}

/** Prefer topics discussed by more people; keep the UI's actual post count. */
export function rankTrendingTags(posts: readonly { content: string; authorId: string }[]) {
  const topics = new Map<string, { count: number; authors: Set<string> }>();
  for (const post of posts) {
    for (const tag of parseHashtags(post.content)) {
      const topic = topics.get(tag) ?? { count: 0, authors: new Set<string>() };
      topic.count++;
      topic.authors.add(post.authorId);
      topics.set(tag, topic);
    }
  }
  return [...topics.entries()]
    .sort(([a, x], [b, y]) =>
      y.authors.size - x.authors.size || y.count - x.count || (a < b ? -1 : a > b ? 1 : 0))
    .map(([tag, { count }]) => ({ tag, count }));
}
