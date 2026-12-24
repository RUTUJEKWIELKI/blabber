import { parseHashtags, plainTextSnippet } from "./text";
import { ALL_INTEREST_SLUGS } from "./unique";

type TopicPost = {
  content: string;
  _social?: { spoiler?: boolean; contentWarning?: string | null } | null;
};

type Rankable = TopicPost & {
  id: string;
  authorId: string;
  createdAt: Date;
  _count: { likes: number; reposts: number };
};

const catalog = new Set(ALL_INTEREST_SLUGS);

// Explicit hashtag aliases only. They are hints for interest affinity,
// never automatic subscriptions or permission to view a post.
const hashtagAliases = new Map<string, readonly string[]>([
  ["gamedev", ["gaming", "coding"]],
  ["robloxdev", ["gaming", "coding"]],
  ["roblox", ["gaming"]],
  ["playtest", ["gaming"]],
  ["playtesting", ["gaming"]],
  ["indiegame", ["gaming"]],
]);

type Topics = {
  tags: string[];
  words: string[];
  fingerprint: string | null;
};

/** Only primary, visible text: no embedded quote, hidden body, mention
 * or URL target should influence which interests we look up. */
function extractTopics(post: TopicPost): Topics {
  if (post._social?.spoiler || post._social?.contentWarning) {
    return { tags: [], words: [], fingerprint: null };
  }
  const text = plainTextSnippet(post.content).normalize("NFC").toLowerCase();
  const body = text.replace(/(?:https?:\/\/|www\.|@)\S+/gu, " ");
  // Keep the full token intact: neither #gaming_news nor gaming2
  // should match gaming. Short words such as "art" require a hashtag.
  const words = new Set(body.split(/[^\p{L}\p{M}\p{N}_]+/u)
    .filter((word) => word.length >= 4 && catalog.has(word)));
  return {
    tags: parseHashtags(body),
    words: [...words],
    fingerprint: text.length >= 24 ? text : null,
  };
}

/** An indexed/coarse scan may include these aliases but must exact-check after policy. */
export function recommendationInterestAliases(interests: ReadonlySet<string>) {
  return [...hashtagAliases].flatMap(([tag, slugs]) =>
    slugs.some((slug) => interests.has(slug)) ? [tag] : []);
}

export function matchRecommendationTopic(
  post: TopicPost,
  followedTags: ReadonlySet<string>,
  interests: ReadonlySet<string> | undefined,
  prepared?: Topics,
) {
  const { tags, words, fingerprint } = prepared ?? extractTopics(post);
  const followedTag = tags.find((tag) => followedTags.has(tag));
  const selected = (slug: string) => interests?.has(slug);
  const selectedTag = tags.find((tag) => selected(tag) || hashtagAliases.get(tag)?.some(selected));
  const selectedWord = words.find(selected);
  const primary = followedTag ?? selectedTag ?? selectedWord ?? tags[0] ?? null;
  const aliases = primary ? hashtagAliases.get(primary) : undefined;
  return {
    followedTag: Boolean(followedTag),
    matchedInterest: Boolean(selectedTag || selectedWord),
    affinity: followedTag ? 1 : selectedTag ? 0.75 : selectedWord ? 0.35 : 0,
    topic: aliases?.find(selected) ?? aliases?.[0] ?? primary,
    fingerprint,
  };
}

/** Extract once, after visibility checks. Downstream reads are limited
 * to distinct tags and catalog keys that actually occur on this page. */
export function prepareRecommendations(posts: readonly Rankable[]) {
  const signals = new Map<string, Topics>();
  const tags = new Set<string>();
  const interests = new Set<string>();
  for (const post of posts) {
    const topics = extractTopics(post);
    signals.set(post.id, topics);
    for (const tag of topics.tags) {
      tags.add(tag);
      if (catalog.has(tag)) interests.add(tag);
      for (const slug of hashtagAliases.get(tag) ?? []) interests.add(slug);
    }
    for (const word of topics.words) interests.add(word);
  }
  return { signals, tags: [...tags], interests: [...interests] };
}

type RankingOptions =
  | { mode: "weekly"; now: Date }
  | {
      mode: "recommended";
      now: Date;
      followingIds: ReadonlySet<string>;
      followedTags: ReadonlySet<string>;
      interests?: ReadonlySet<string>;
      signals?: ReadonlyMap<string, Topics>;
      preferenceDeltas?: ReadonlyMap<string, number>;
    };

function score(post: Rankable, options: RankingOptions) {
  const ageHours = Math.max(0, options.now.getTime() - post.createdAt.getTime()) / 3_600_000;
  // Diminishing returns; neither repeated views nor private bookmarks
  // influence placement. A repost carries more weight than a like.
  const engagement = Math.log2(1 + post._count.likes + 2 * post._count.reposts);
  if (options.mode === "weekly") {
    return { base: Math.min(12, engagement) - ageHours / 36, topic: null, fingerprint: null };
  }

  const followedAuthor = options.followingIds.has(post.authorId);
  // One affinity boost and one primary topic per post. Adding more
  // hashtags neither stacks boosts nor suppresses all their topics.
  const { affinity, topic, fingerprint } = matchRecommendationTopic(
    post, options.followedTags, options.interests, options.signals?.get(post.id),
  );
  return {
    base: Math.min(3, engagement / 2) + (followedAuthor ? 2 : 0) + affinity - ageHours / 6 +
      (options.preferenceDeltas?.get(post.id) ?? 0),
    topic,
    fingerprint,
  };
}

/**
 * Reorder only a bounded, already-visible window. All penalties are soft:
 * no post disappears from a sparse feed, even for one author or topic.
 * Keep the input order untouched: pagination must use the original boundary.
 */
export function rankFeed<T extends Rankable>(posts: readonly T[], options: RankingOptions): T[] {
  const remaining = posts.map((post) => ({ post, ...score(post, options) }));
  const ranked: T[] = [];
  const appearances = new Map<string, number>();
  const topicCounts = new Map<string, number>();
  const seenText = new Set<string>();
  while (remaining.length) {
    const lastAuthor = ranked.at(-1)?.authorId;
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (const [index, candidate] of remaining.entries()) {
      const { post, topic, fingerprint } = candidate;
      const authorPenalty = Math.min(2, (appearances.get(post.authorId) ?? 0) * 0.5)
        + (post.authorId === lastAuthor ? 1.5 : 0);
      const topicPenalty = topic ? Math.min(2, Math.max(0, (topicCounts.get(topic) ?? 0) - 1)) : 0;
      const repeatPenalty = fingerprint && seenText.has(fingerprint) ? 2 : 0;
      const adjusted = candidate.base - authorPenalty - topicPenalty - repeatPenalty;
      const best = remaining[bestIndex]!.post;
      if (adjusted > bestScore || (adjusted === bestScore &&
        (post.createdAt > best.createdAt ||
          (post.createdAt.getTime() === best.createdAt.getTime() && post.id > best.id)))) {
        bestIndex = index;
        bestScore = adjusted;
      }
    }
    const { post, topic, fingerprint } = remaining.splice(bestIndex, 1)[0]!;
    ranked.push(post);
    appearances.set(post.authorId, (appearances.get(post.authorId) ?? 0) + 1);
    if (topic) topicCounts.set(topic, (topicCounts.get(topic) ?? 0) + 1);
    if (fingerprint) seenText.add(fingerprint);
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
