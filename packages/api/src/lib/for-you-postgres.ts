import type { Database } from "@blabber/db";

import { applyFeedPreferences, readFeedPreferences } from "./feed-preferences";
import { matchRecommendationTopic, recommendationInterestAliases } from "./feed-ranking";
import { FOR_YOU_SOURCE_LIMITS, rankForYouOffline, type CandidateSource, type EligibleFeatures } from "./for-you-offline";
import { filterPostsByVisibility } from "./social";
import { normalizeHashtag } from "./text";

const DAY_MS = 86_400_000;
const RECENCY_DAYS = 30;
const CANDIDATE_SCAN = 640;
const MAX_AUTHOR_SEEKS = 200;
const POSTS_PER_SEEK = 12;
const MAX_TERMS = 24;
const limits = FOR_YOU_SOURCE_LIMITS;

type CandidateRow = { id: string; source: CandidateSource; graphRelation: boolean };
type QueryTransaction = Pick<Database, "$queryRaw">;

const timestamp = (ms: number) => new Date(ms).toISOString().slice(0, -1);
const pattern = (term: string) => "%" + term.replace(/[\\%_]/g, "\\$&") + "%";

/**
 * Coarse bounded SQL. Text predicates run only on a materialized recent
 * ring, not an unrestricted OR/ILIKE over history. Never use these rows as
 * viewer authorization; exact topic and audience checks happen separately.
 */
export function readCandidateRows(
  db: QueryTransaction,
  { viewerId, asOfMs, followedTags, interests }: {
    viewerId: string;
    asOfMs: number;
    followedTags: ReadonlySet<string>;
    interests: ReadonlySet<string>;
  },
) {
  const tags = [...followedTags].slice(0, MAX_TERMS);
  const topicInterests = new Set([...interests].slice(0, MAX_TERMS));
  const tagPatterns = tags.map((tag) => pattern("#" + tag));
  const interestPatterns = [
    ...[...topicInterests].map(pattern),
    ...recommendationInterestAliases(topicInterests).map((tag) => pattern("#" + tag)),
  ];
  const from = timestamp(asOfMs - DAY_MS * RECENCY_DAYS);
  const asOf = timestamp(asOfMs);
  return db.$queryRaw<CandidateRow[]>`
    WITH recent AS MATERIALIZED (
      SELECT p."id", p."authorId", p."createdAt"
        FROM "post" p
       WHERE p."parentId" IS NULL AND p."scheduledAt" IS NULL AND p."deletedAt" IS NULL
         AND p."createdAt" BETWEEN ${from}::timestamp AND ${asOf}::timestamp
       ORDER BY p."createdAt" DESC, p."id" DESC
       LIMIT ${CANDIDATE_SCAN}
    ), public_recent AS MATERIALIZED (
      SELECT r.*, p."content", u."createdAt" AS creator_created
        FROM recent r
        JOIN "post" p ON p."id" = r."id"
        JOIN "user" u ON u."id" = r."authorId" AND NOT u."isPrivate"
        JOIN "post_meta_social" m ON m."postId" = r."id" AND m."authorId" = r."authorId"
       WHERE m."visibility" = 'public' AND NOT m."spoiler" AND m."contentWarning" IS NULL
         AND ((m."threadId" IS NULL AND m."threadPosition" IS NULL)
              OR (m."threadId" = r."id" AND m."threadPosition" = 1))
         AND (u."suspendedUntil" IS NULL OR u."suspendedUntil" <= now())
         AND NOT EXISTS (SELECT 1 FROM "post_moderation" x WHERE x."postId" = r."id")
         AND NOT EXISTS (SELECT 1 FROM "account_state" s WHERE s."userId" = u."id" AND s."deactivatedAt" IS NOT NULL)
         AND NOT EXISTS (
           SELECT 1 FROM "account_deletion" d
            WHERE d."userId" = u."id" AND d."completedAt" IS NULL AND d."cancelledAt" IS NULL
         )
    ), related_authors AS MATERIALIZED (
      SELECT ${viewerId}::text AS "id"
      UNION
      SELECT f."followingId" FROM (
        SELECT "followingId" FROM "follow"
         WHERE "followerId" = ${viewerId}
         ORDER BY "followingId" LIMIT ${MAX_AUTHOR_SEEKS}
      ) f
    ), related_posts AS (
      SELECT p."id", p."createdAt", true AS direct
        FROM related_authors a
        JOIN LATERAL (
          SELECT p."id", p."createdAt" FROM "post" p
           WHERE p."authorId" = a."id" AND p."parentId" IS NULL
             AND p."scheduledAt" IS NULL AND p."deletedAt" IS NULL
             AND p."createdAt" BETWEEN ${from}::timestamp AND ${asOf}::timestamp
           ORDER BY p."createdAt" DESC, p."id" DESC
           LIMIT ${POSTS_PER_SEEK}
        ) p ON true
    ), graph AS (
      SELECT "id", "createdAt", bool_or(direct) AS direct FROM (
        SELECT * FROM related_posts
        UNION ALL
        SELECT "id", "createdAt", false FROM public_recent WHERE "content" ILIKE ANY(${tagPatterns}::text[])
      ) together
      GROUP BY "id", "createdAt" ORDER BY "createdAt" DESC, "id" DESC LIMIT ${limits.graph}
    ), topic AS (
      SELECT "id", "createdAt" FROM public_recent WHERE "content" ILIKE ANY(${interestPatterns}::text[])
       ORDER BY "createdAt" DESC, "id" DESC LIMIT ${limits.interests}
    ), fresh AS (
      SELECT "id", "createdAt" FROM public_recent
       ORDER BY "createdAt" DESC, "id" DESC LIMIT ${limits.fresh}
    ), creator_recency AS (
      SELECT "id", "createdAt" FROM (
        SELECT DISTINCT ON (r."authorId") r."id", r."createdAt"
          FROM public_recent r
         WHERE r.creator_created BETWEEN ${from}::timestamp AND ${asOf}::timestamp
           AND r."authorId" <> ${viewerId}
           AND NOT EXISTS (
             SELECT 1 FROM "follow" f WHERE f."followerId" = ${viewerId} AND f."followingId" = r."authorId"
           )
         ORDER BY r."authorId", r."createdAt" DESC, r."id" DESC
      ) candidates
       ORDER BY "createdAt" DESC, "id" DESC LIMIT ${limits.underexposed}
    )
    SELECT "id", source, direct AS "graphRelation" FROM (
      SELECT "id", "createdAt", 'graph' AS source, direct FROM graph
      UNION ALL SELECT "id", "createdAt", 'interests', false FROM topic
      UNION ALL SELECT "id", "createdAt", 'fresh', false FROM fresh
      UNION ALL SELECT "id", "createdAt", 'underexposed', false FROM creator_recency
    ) ranked_input
    ORDER BY source, "createdAt" DESC, "id" DESC
  `;
}

/**
 * Offline only. A timeout or policy failure rejects the snapshot; do not
 * recover from it using these rows. Serving would have to reauthorize
 * again on delivery. Nothing in this module enables or modifies a route.
 */
export async function readForYouOffline(db: Pick<Database, "$transaction">, viewerId: string, asOf = new Date()) {
  return (await readForYouSeed(db, viewerId, asOf, false)).ranked;
}

/** Only an explicitly constructed local rehearsal uses preference-aware snapshots. */
export function readForYouSeed(db: Pick<Database, "$transaction">, viewerId: string, asOf: Date, usePreferences: boolean) {
  const asOfMs = asOf.getTime();
  if (!viewerId || !Number.isFinite(asOfMs)) throw new TypeError("Invalid offline feed reader");
  return db.$transaction(async (tx) => {
    // Both constants are deliberately non-user-configurable. The local
    // PostgreSQL deadline cancels statements, not just the JS promise.
    await tx.$executeRaw`SET LOCAL statement_timeout = '350ms'`;
    const [prefs, tags, base, extra] = await Promise.all([
      usePreferences ? readFeedPreferences(tx, viewerId) : null,
      tx.followedHashtag.findMany({ where: { userId: viewerId }, select: { tag: true }, orderBy: { tag: "asc" }, take: MAX_TERMS }),
      tx.userInterest.findMany({ where: { userId: viewerId }, select: { slug: true }, orderBy: { slug: "asc" }, take: MAX_TERMS }),
      tx.userInterestExt.findMany({ where: { userId: viewerId }, select: { slug: true }, orderBy: { slug: "asc" }, take: MAX_TERMS }),
    ]);
    const followedTags = new Set(tags.map(({ tag }) => normalizeHashtag(tag).normalize("NFC")).filter(Boolean));
    const interests = new Set([...base, ...extra].map(({ slug }) => slug).slice(0, MAX_TERMS));
    // "More" can retrieve a topic but must not also award the normal
    // selected-interest bonus. The SQL pool and exact checks stay bounded.
    const retrieval = new Set([...(prefs?.more ?? []), ...interests].slice(0, MAX_TERMS));
    const sourceRows = await readCandidateRows(tx, { viewerId, asOfMs, followedTags, interests: retrieval });
    const ids = [...new Set(sourceRows.map(({ id }) => id))];
    const rows = ids.length ? await tx.post.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, authorId: true, parentId: true, createdAt: true, content: true,
        deletedAt: true, scheduledAt: true, moderation: { select: { postId: true } },
      },
    }) : [];
    const readable = await filterPostsByVisibility(tx, rows, viewerId, { includeLanguage: true });
    const allowed = new Map(readable.map((row) => [row.id, row]));
    const candidates: Record<CandidateSource, string[]> = { graph: [], interests: [], fresh: [], underexposed: [] };
    const eligible = new Map<string, EligibleFeatures & { language?: string | null }>();
    const direct = new Set(sourceRows.filter(({ graphRelation }) => graphRelation).map(({ id }) => id));
    const publicDiscovery = new Set(sourceRows.filter(({ id, source, graphRelation }) =>
      allowed.has(id) && (source !== "graph" || !graphRelation)).map(({ id }) => id));
    const topics = new Map(readable.map((row) => {
      // Restricted content may be read from a legitimate graph relationship,
      // but never mined as a topic/interest or public discovery signal.
      const meta = row._social;
      if (!publicDiscovery.has(row.id) || meta?.visibility !== "public" || meta.contentWarning !== null || meta.spoiler) {
        return [row.id, null] as const;
      }
      const match = matchRecommendationTopic(row, followedTags, interests);
      const expanded = prefs?.more.length || prefs?.less.length
        ? matchRecommendationTopic(row, followedTags, new Set([...retrieval, ...prefs.less]))
        : match;
      return [row.id, {
        ...match, topic: expanded.topic,
        matchedInterest: match.matchedInterest || Boolean(expanded.topic && prefs?.more.includes(expanded.topic)),
      }] as const;
    }));
    for (const { id, source, graphRelation } of sourceRows) {
      const post = allowed.get(id);
      if (!post) continue;
      const match = topics.get(id);
      if (source === "graph" && !graphRelation && !match?.followedTag) continue;
      if (source === "interests" && !match?.matchedInterest) continue;
      candidates[source].push(id);
      eligible.set(id, {
        authorId: post.authorId, publishedAtMs: post.createdAt.getTime(),
        interest: match?.affinity ?? 0, topic: match?.topic ?? null,
        language: match ? post._social?.language : null,
        relationship: post.authorId !== viewerId && direct.has(id) ? 1 : 0,
        // Historical writes do not reliably distinguish human/bot actions.
        // Do not repurpose raw likes, reports or view counters as verified engagement.
        usefulEngagedPeople: 0,
      });
    }
    const ranked = rankForYouOffline({
      pools: candidates, asOfMs, publicDiscovery,
      eligible: prefs ? applyFeedPreferences(eligible, prefs, publicDiscovery) : eligible,
    });
    return { ranked, direct, publicDiscovery, revision: prefs?.revision ?? "none" };
  }, { isolationLevel: "RepeatableRead", maxWait: 500, timeout: 2_500 });
}
