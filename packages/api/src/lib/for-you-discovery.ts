import type { Database } from "@blabber/db";
import type { FeedPreferences } from "./feed-preferences";
import { matchesFeedLanguage } from "./feed-preferences";
import { prepareRecommendations, matchRecommendationTopic } from "./feed-ranking";
import { plainTextSnippet } from "./text";

type Card = {
  id: string; authorId: string; content: string; createdAt: Date; parentId?: string | null;
  quotedPostId?: string | null; author: { isPrivate: boolean };
  _count: { likes: number; reposts: number };
  _social?: {
    visibility: string; threadId?: string | null; threadPosition?: number | null;
    spoiler: boolean; contentWarning?: string | null; language?: string | null;
  } | null;
};

// Gate for extra placement, NOT a read permission. Input MUST have passed visiblePostCards.
function publicRoot(row: Card) {
  const m = row._social;
  return row.author.isPrivate === false && row.parentId === null && m?.visibility === "public" &&
    m.spoiler === false && !m.contentWarning && ((!m.threadId && !m.threadPosition) ||
      (m.threadId === row.id && m.threadPosition === 1));
}

export function acceptsDiscoveryLanguage(row: Card, prefs: FeedPreferences) {
  return !publicRoot(row) || matchesFeedLanguage(row._social?.language, prefs);
}

// Only a cohort membership bit ever leaves PostgreSQL. At most 50 indexed seeks;
// stop at follower 51 (no COUNT, social graph export, or per-creator query).
export async function publicSmallCreators(db: Pick<Database, "$queryRaw">, authors: string[], now: Date, viewerId: string) {
  const ids = [...new Set(authors)].slice(0, 50);
  if (!ids.length) return new Set<string>();
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT u."id" FROM "user" u LEFT JOIN "account_state" s ON s."userId" = u."id"
    WHERE u."id" = ANY(${ids}::text[]) AND NOT u."isPrivate"
      AND u."createdAt" <= ${new Date(+now - 86_400_000)}
      AND (u."suspendedUntil" IS NULL OR u."suspendedUntil" <= ${now})
      AND s."deactivatedAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId" = u."id"
        AND d."completedAt" IS NULL AND d."cancelledAt" IS NULL)
      AND NOT EXISTS (SELECT 1 FROM "blocked_user" b WHERE
        (b."blockerId" = ${viewerId} AND b."blockedId" = u."id") OR
        (b."blockerId" = u."id" AND b."blockedId" = ${viewerId}))
      AND NOT EXISTS (SELECT 1 FROM "muted_user" m WHERE m."muterId" = ${viewerId} AND m."mutedId" = u."id")
      AND COALESCE(s."fieldVisibility"->>'followers', 'everyone') = 'everyone'
      AND NOT EXISTS (SELECT 1 FROM "follow" f WHERE f."followingId" = u."id" LIMIT 1 OFFSET 50)
  `;
  return new Set(rows.map(({ id }) => id));
}

type Options = {
  now: Date; viewer: string; following: ReadonlySet<string>; tags: ReadonlySet<string>;
  interests: ReadonlySet<string>; prefs?: FeedPreferences; signals: ReturnType<typeof prepareRecommendations>["signals"];
};

export function discoveryPlan<T extends Card>(rows: readonly T[], opt: Options) {
  const more = new Set(opt.prefs?.more);
  const less = new Set(opt.prefs?.less);
  const choices = new Map<string, number>();
  const candidates = new Map<string, string>();
  const fingerprints = new Map<string, number>();
  const bodies = new Map<string, string>();
  for (const row of rows) {
    if (!publicRoot(row)) continue;
    // Ignore target URLs, handles and tags for near-identical pitch detection.
    const normalized = plainTextSnippet(row.content).normalize("NFKC").toLowerCase()
      .replace(/(?:https?:\/\/|www\.|@|#)\S+/gu, " ").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
    bodies.set(row.id, normalized);
    fingerprints.set(normalized, 1 + (fingerprints.get(normalized) ?? 0));
  }
  for (const row of rows) {
    if (!publicRoot(row)) continue;
    const tokens = opt.signals.get(row.id);
    // Negative choice wins even if a different tag occurs first.
    const matches = (slugs: ReadonlySet<string>) => slugs.size > 0 &&
      matchRecommendationTopic(row, new Set(), slugs, tokens).matchedInterest;
    const negative = matches(less);
    const positive = !negative && matches(more);
    if (positive || negative) choices.set(row.id, negative ? -3 : 1.25);
    const affinity = matchRecommendationTopic(row, opt.tags, opt.interests, tokens).affinity;
    const age = +opt.now - +row.createdAt;
    const body = bodies.get(row.id)!;
    if (!negative && (positive || affinity > 0) && row.authorId !== opt.viewer &&
        !opt.following.has(row.authorId) && !row.quotedPostId && age >= 0 && age <= 86_400_000 &&
        body.length >= 12 && fingerprints.get(body) === 1 && (tokens?.tags.length ?? 0) <= 3 &&
        (row.content.match(/(?:https?:\/\/|www\.)\S+/giu)?.length ?? 0) <= 1) {
      candidates.set(row.id, row.authorId);
    }
  }
  return { choices, candidates };
}

/** Slots 5 and 15 per 20. Never promote past the top four; never repeat a
 * creator already shown. Candidates keep baseline order, ties and pagination. */
export function surfaceSmallCreators<T extends { id: string; authorId: string; createdAt: Date }>(
  ranked: readonly T[], candidates: ReadonlyMap<string, string>, small: ReadonlySet<string>,
) {
  const result = [...ranked];
  const seen = new Set<string>();
  for (let i = 0; i < result.length; i++) {
    if (i % 10 === 4) {
      const index = result.findIndex((row, j) => j >= i && j <= i + 10 &&
        +row.createdAt + 6 * 3_600_000 >= +result[i]!.createdAt && candidates.get(row.id) === row.authorId &&
        small.has(row.authorId) && !seen.has(row.authorId));
      if (index > i) result.splice(i, 0, result.splice(index, 1)[0]!);
    }
    seen.add(result[i]!.authorId);
  }
  return result;
}
