import { isRestrictedPostLabel, violatesContentPolicy } from "@blabber/auth/content-policy";
import type { Database } from "@blabber/db";

export type PublicReader = Pick<Database, "$transaction">;
export type PublicAccessDb = Pick<Database, "accountState" | "accountDeletion" | "postMetaSocial">;
export type PublicSnapshot = PublicAccessDb & Pick<Database, "$queryRaw" | "post" | "user" | "like" | "repost" | "pollVote">;

/**
 * Account state and post audiences live in side tables. Never mix private
 * content from one revision with a public audience from another. Read a
 * fresh, consistent snapshot per request and let any lookup failure abort it.
 */
export function readPublic<T>(db: PublicReader, project: (tx: PublicSnapshot) => Promise<T>) {
  return db.$transaction((tx) => project(tx), { isolationLevel: "RepeatableRead" });
}

type Candidate = {
  id: string;
  isPrivate: boolean;
  suspendedUntil: Date | null;
  name?: string;
  username?: string | null;
  image?: string | null;
  bio?: string | null;
  website?: string | null;
};

export async function publicAccounts(
  db: PublicAccessDb,
  candidates: Candidate[],
  now = new Date(),
  withVisibility = false,
) {
  const available = new Map<string, Record<string, unknown>>();
  for (const user of candidates) {
    if (!user?.id || user.isPrivate !== false) continue;
    if (user.suspendedUntil !== null && !(user.suspendedUntil <= now)) continue;
    if (violatesContentPolicy(user.name, user.username, user.image, user.bio, user.website)) continue;
    available.set(user.id, {});
  }
  if (!available.size) return available;
  const userId = { in: [...available.keys()] };
  const [states, deletions] = await Promise.all([
    db.accountState.findMany({
      where: { userId },
      select: { userId: true, deactivatedAt: true, fieldVisibility: withVisibility },
    }),
    db.accountDeletion.findMany({
      where: { userId, cancelledAt: null, completedAt: null },
      select: { userId: true },
    }),
  ]);
  for (const state of states) {
    if (state.deactivatedAt !== null) available.delete(state.userId);
    else if (withVisibility && available.has(state.userId) && state.fieldVisibility !== null) {
      if (typeof state.fieldVisibility !== "object" || Array.isArray(state.fieldVisibility)) {
        available.delete(state.userId);
      } else {
        available.set(state.userId, state.fieldVisibility as Record<string, unknown>);
      }
    }
  }
  for (const deletion of deletions) available.delete(deletion.userId);
  return available;
}

export const publicationSelect = {
  id: true,
  content: true,
  parentId: true,
  imageUrl: true,
  imageAlt: true,
  linkUrl: true,
  linkTitle: true,
  linkDescription: true,
  linkImage: true,
  scheduledAt: true,
  deletedAt: true,
  moderation: { select: { postId: true } },
  author: { select: { id: true, name: true, username: true, image: true, isPrivate: true, suspendedUntil: true } },
  pollOptions: { select: { label: true } },
} as const;

export type Publication = {
  id: string;
  content: string;
  parentId: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  linkUrl: string | null;
  linkTitle?: string | null;
  linkDescription?: string | null;
  linkImage?: string | null;
  scheduledAt: Date | null;
  deletedAt: Date | null;
  moderation: { postId: string } | null;
  author: Required<Omit<Candidate, "bio" | "website">>;
  pollOptions?: Array<{ label: string }> | null;
};

/** No preview may bypass a restricted audience, spoiler or content warning. */
export async function publicPostIds(db: PublicAccessDb, rows: Publication[], now = new Date(), parentId: string | null = null) {
  const candidates = rows.filter((row) =>
    row.parentId === parentId && row.deletedAt === null && row.moderation === null &&
    row.scheduledAt === null && !isRestrictedPostLabel(row) &&
    !violatesContentPolicy(row.content, row.imageUrl, row.imageAlt, row.linkUrl, row.linkTitle, row.linkDescription, row.linkImage) &&
    !row.pollOptions?.some(({ label }) => violatesContentPolicy(label)),
  );
  if (!candidates.length) return new Set<string>();
  const [accounts, metadata] = await Promise.all([
    publicAccounts(db, candidates.map((row) => row.author), now),
    db.postMetaSocial.findMany({
      where: { postId: { in: candidates.map((row) => row.id) } },
      select: {
        postId: true, authorId: true, visibility: true, spoiler: true, contentWarning: true,
        threadId: true, threadPosition: true, title: true,
      },
    }),
  ]);
  const allowed = new Map(metadata
    .filter((meta) => meta.visibility === "public" && meta.spoiler === false && meta.contentWarning === null && !isRestrictedPostLabel(meta) && !violatesContentPolicy(meta.title))
    // Thread parts are stored as top-level posts. Only the root can be
    // exported anonymously; later parts require the signed-in root gate.
    .filter((meta) => (meta.threadId === null && meta.threadPosition === null) ||
      (meta.threadId === meta.postId && meta.threadPosition === 1))
    .map((meta) => [meta.postId, meta.authorId]));
  return new Set(candidates
    .filter((row) => accounts.has(row.author.id) && allowed.get(row.id) === row.author.id)
    .map((row) => row.id));
}

/** Aggregate without fetching contents or counting restricted/private posts. */
export async function publicPostCount(db: Pick<Database, "$queryRaw">, scope: "profile" | "replies", id: string) {
  const [row] = await db.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*) AS "count" FROM "post" p
      JOIN "user" u ON u."id" = p."authorId"
      JOIN "post_meta_social" m ON m."postId" = p."id" AND m."authorId" = p."authorId"
     WHERE ((${scope === "profile"} AND p."authorId" = ${id} AND p."parentId" IS NULL)
            OR (${scope === "replies"} AND p."parentId" = ${id}))
       AND m."visibility" = 'public' AND NOT m."spoiler" AND m."contentWarning" IS NULL
       AND p."deletedAt" IS NULL AND p."scheduledAt" IS NULL
       AND NOT EXISTS (SELECT 1 FROM "post_moderation" h WHERE h."postId" = p."id")
       AND NOT u."isPrivate" AND (u."suspendedUntil" IS NULL OR u."suspendedUntil" <= NOW())
       AND NOT EXISTS (SELECT 1 FROM "account_state" s WHERE s."userId" = u."id" AND s."deactivatedAt" IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1 FROM "account_deletion" d
          WHERE d."userId" = u."id"
            AND d."cancelledAt" IS NULL
            AND d."completedAt" IS NULL
       )
       AND ((m."threadId" IS NULL AND m."threadPosition" IS NULL)
            OR (m."threadId" = p."id" AND m."threadPosition" = 1))
  `;
  return Number(row?.count ?? 0);
}

/** Bound anonymous card work instead of falling back to an unsafe raw total.
 * A count beyond this verification budget is unknown and omitted. */
export const PUBLIC_ENGAGEMENT_LIMIT = 1000;

const publicActorSelect = {
  id: true, name: true, username: true, image: true, isPrivate: true, suspendedUntil: true,
} as const;

/** Anonymous interactions include only accounts an anonymous reader may see.
 * Side-table account state, restricted identity fields and reply audiences
 * are evaluated under the same repeatable-read snapshot as the parent. */
export async function publicPostEngagement(db: PublicSnapshot, postId: string, pollOptionIds: string[], now = new Date()) {
  const countLimit = PUBLIC_ENGAGEMENT_LIMIT;
  const eligibleUser = { isPrivate: false, OR: [{ suspendedUntil: null }, { suspendedUntil: { lte: now } }] };
  const [likes, reposts, replies, votes] = await Promise.all([
    db.like.findMany({ where: { postId, user: eligibleUser }, select: { user: { select: publicActorSelect } }, take: countLimit + 1 }),
    db.repost.findMany({ where: { postId, user: eligibleUser }, select: { user: { select: publicActorSelect } }, take: countLimit + 1 }),
    db.post.findMany({ where: { parentId: postId, deletedAt: null, scheduledAt: null, moderation: { is: null }, author: eligibleUser },
      select: publicationSelect, take: countLimit + 1 }),
    pollOptionIds.length ? db.pollVote.findMany({
      where: { postId, optionId: { in: pollOptionIds }, user: eligibleUser },
      select: { optionId: true, user: { select: publicActorSelect } }, take: countLimit + 1,
    }) : Promise.resolve([]),
  ]);
  const [actors, visibleReplies] = await Promise.all([
    publicAccounts(db, [
      ...(likes.length <= countLimit ? likes : []),
      ...(reposts.length <= countLimit ? reposts : []),
      ...(votes.length <= countLimit ? votes : []),
    ].map(row => row.user), now),
    replies.length <= countLimit ? publicPostIds(db, replies, now, postId) : Promise.resolve(null),
  ]);
  const countActors = (rows: typeof likes) => rows.length > countLimit
    ? null : rows.reduce((count, row) => count + Number(actors.has(row.user.id)), 0);
  const pollVotes = votes.length > countLimit ? null : new Map(pollOptionIds.map(id => [id, 0]));
  if (pollVotes) for (const vote of votes) {
    if (actors.has(vote.user.id) && pollVotes.has(vote.optionId)) {
      pollVotes.set(vote.optionId, pollVotes.get(vote.optionId)! + 1);
    }
  }
  return {
    likeCount: countActors(likes),
    repostCount: countActors(reposts),
    replyCount: visibleReplies === null ? null : visibleReplies.size,
    pollVotes,
  };
}
