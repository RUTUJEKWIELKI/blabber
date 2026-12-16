/**
 * Deterministic, offline For You prototype. No routes, storage, tracking or
 * experiment assignment call it. Its input gate is not an authorization API.
 */
export const FOR_YOU_SOURCE_LIMITS = {
  graph: 60,
  interests: 50,
  fresh: 30,
  underexposed: 20,
} as const;

const sources = ["graph", "interests", "fresh", "underexposed"] as const;
export type CandidateSource = (typeof sources)[number];
export type CandidatePools = Readonly<Record<CandidateSource, readonly string[]>>;

export const FOR_YOU_WEIGHTS = {
  interest: 0.30,
  relationship: 0.25,
  freshness: 0.20,
  usefulEngagement: 0.15,
  exploration: 0.10,
} as const;

export type EligibleFeatures = {
  authorId: string;
  publishedAtMs: number;
  topic: string | null;
  // Normalized, explicit signals; no guessed private or sensitive traits.
  interest: number;
  relationship: number;
  // Distinct eligible humans with useful public actions, with at most
  // one per actor. Caller excludes bots, self and unknown legacy actors.
  usefulEngagedPeople: number;
  preferenceDelta?: number;
};

type RankingInput = {
  pools: CandidatePools;
  asOfMs: number;
  // Must come from a batched viewer-policy check for this exact revision.
  // Missing IDs are denied before any features are read.
  eligible: ReadonlyMap<string, EligibleFeatures>;
  // Only IDs with explicit public audiences, active public origin accounts
  // and safe public roots may derive their placement from discovery pools.
  publicDiscovery: ReadonlySet<string>;
};

export type RankedForYou = {
  id: string;
  sources: readonly CandidateSource[];
  score: number;
  explorationSlot: boolean;
};

function collect(pools: CandidatePools) {
  const found = new Map<string, CandidateSource[]>();
  for (const source of sources) {
    // Bound source rows before deduplication: repeating a row consumes its
    // original budget; no pool can force a longer scan by sending repeats.
    for (const id of pools[source].slice(0, FOR_YOU_SOURCE_LIMITS[source])) {
      if (!id) continue;
      const membership = found.get(id);
      if (!membership) found.set(id, [source]);
      else if (!membership.includes(source)) membership.push(source);
    }
  }
  return found;
}

function unit(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

const DAY_MS = 86_400_000;
const PAGE_SIZE = 20;
const USEFUL_ENGAGEMENT_CAP = 15;

/** Snapshot rank, not request-time pagination. Reauthorize IDs at delivery. */
export function rankForYouOffline(input: RankingInput): RankedForYou[] {
  const { pools, asOfMs, eligible, publicDiscovery } = input;
  if (!Number.isFinite(asOfMs) || asOfMs < 0) return [];
  const remaining = [...collect(pools)].flatMap(([id, membership]) => {
    if (!eligible.has(id)) return [];
    const allowedSources = publicDiscovery.has(id)
      ? membership
      : membership.filter((source) => source === "graph");
    if (!allowedSources.length) return [];
    const post = eligible.get(id);
    if (!post?.authorId || !Number.isFinite(post.publishedAtMs) ||
      post.publishedAtMs < 0 || post.publishedAtMs > asOfMs) return [];
    const underexposed = allowedSources.includes("underexposed");
    const people = Number.isFinite(post.usefulEngagedPeople)
      ? Math.min(USEFUL_ENGAGEMENT_CAP, Math.max(0, Math.floor(post.usefulEngagedPeople)))
      : 0;
    const freshness = 2 ** (-(asOfMs - post.publishedAtMs) / DAY_MS);
    const usefulEngagement = Math.log2(1 + people) / Math.log2(1 + USEFUL_ENGAGEMENT_CAP);
    const weights = FOR_YOU_WEIGHTS;
    const delta = post.preferenceDelta ?? 0;
    const preference = publicDiscovery.has(id) && Number.isFinite(delta) ? Math.min(0.10, Math.max(-0.10, delta)) : 0;
    return [{
      id, post, sources: allowedSources, underexposed,
      explorationOnly: underexposed && allowedSources.length === 1,
      score: weights.interest * unit(post.interest) +
        weights.relationship * unit(post.relationship) +
        weights.freshness * freshness +
        weights.usefulEngagement * usefulEngagement +
        weights.exploration * Number(underexposed) + preference,
    }];
  }).sort((a, b) => b.score - a.score ||
    b.post.publishedAtMs - a.post.publishedAtMs || (a.id === b.id ? 0 : a.id > b.id ? -1 : 1));

  const result: RankedForYou[] = [];
  let lastAuthor: string | undefined;
  while (remaining.length) {
    const length = Math.min(PAGE_SIZE, remaining.length);
    const explorationPositions = new Set([Math.ceil(length / 4) - 1, Math.ceil(length * 0.75) - 1]);
    const authors = new Map<string, number>();
    const topics = new Map<string, number>();
    const reservedAuthors = new Set<string>();
    for (let position = 0; position < length; position++) {
      const nonAdjacent = remaining.filter(({ post }) => post.authorId !== lastAuthor);
      const withinCaps = position >= 10 ? nonAdjacent : nonAdjacent.filter(({ post }) =>
        (authors.get(post.authorId) ?? 0) < 2 && (!post.topic || (topics.get(post.topic) ?? 0) < 3));
      const pool = withinCaps.length ? withinCaps : nonAdjacent.length ? nonAdjacent : remaining;
      const reserved = withinCaps.length && explorationPositions.has(position)
        ? withinCaps.find((item) => item.underexposed && !reservedAuthors.has(item.post.authorId))
        : undefined;
      const selected = reserved ?? pool.find((item) => !item.explorationOnly) ?? pool[0]!;
      const { id, post, score, sources: selectedSources } = selected;
      remaining.splice(remaining.indexOf(selected), 1);
      result.push({ id, score, sources: selectedSources, explorationSlot: Boolean(reserved) });
      if (reserved) reservedAuthors.add(post.authorId);
      lastAuthor = post.authorId;
      authors.set(lastAuthor, (authors.get(lastAuthor) ?? 0) + 1);
      if (post.topic) topics.set(post.topic, (topics.get(post.topic) ?? 0) + 1);
    }
  }
  return result;
}
