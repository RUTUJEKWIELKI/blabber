import type { Context } from "../context";
import { fieldVisibleTo, normalizeFieldVisibility, type FieldVisibilityMap } from "./account";

type Db = Context["db"];

export const accountSelect = { id: true, isPrivate: true, suspendedUntil: true } as const;

export const personSelect = {
  ...accountSelect,
  name: true,
  username: true,
  image: true,
  bio: true,
  _count: { select: { followers: true } },
} as const;

type Account = { id: string; isPrivate: boolean; suspendedUntil: Date | null };
type Person = Account & {
  name: string;
  username: string | null;
  image: string | null;
  bio: string | null;
  _count: { followers: number };
};

type Access = {
  isSelf: boolean;
  viewerFollowsOwner: boolean;
  fieldVisibility: FieldVisibilityMap;
};

export function canReadNetwork(account: Account, access: Access) {
  return (access.isSelf || !account.isPrivate || access.viewerFollowsOwner)
    && fieldVisibleTo(access.fieldVisibility, "followers", access);
}

/**
 * Side tables have no User relations. Read only the bounded candidate set,
 * in batches, before matching or serializing it. A missing state row means
 * defaults; a failed policy lookup must never be treated as a missing row.
 * Muting suppresses discovery, not an intentional direct profile visit.
 */
export async function peopleAccess(
  db: Pick<Db, "accountState" | "accountDeletion" | "blockedUser" | "mutedUser" | "follow">,
  viewerId: string,
  accounts: Account[],
  { discovery = false, previewAsOther = false } = {},
) {
  const access = new Map<string, Access>();
  if (!accounts.length) return access;
  const ids = accounts.map(({ id }) => id);
  const [states, deletions, blocks, mutes, follows] = await Promise.all([
    db.accountState.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, deactivatedAt: true, fieldVisibility: true },
    }),
    db.accountDeletion.findMany({
      where: { userId: { in: ids }, cancelledAt: null, completedAt: null },
      select: { userId: true },
    }),
    db.blockedUser.findMany({
      where: { OR: [
        { blockerId: viewerId, blockedId: { in: ids } },
        { blockedId: viewerId, blockerId: { in: ids } },
      ] },
      select: { blockerId: true, blockedId: true },
    }),
    discovery ? db.mutedUser.findMany({
      where: { muterId: viewerId, mutedId: { in: ids } },
      select: { mutedId: true },
    }) : [],
    previewAsOther ? [] : db.follow.findMany({
      where: { followerId: viewerId, followingId: { in: ids } },
      select: { followingId: true },
    }),
  ]);

  const statesById = new Map(states.map(state => [state.userId, state]));
  const excluded = new Set([
    ...deletions.map(row => row.userId),
    ...blocks.map(row => row.blockerId === viewerId ? row.blockedId : row.blockerId),
    ...mutes.map(row => row.mutedId),
  ]);
  const following = new Set(follows.map(row => row.followingId));
  const now = new Date();
  for (const { id, suspendedUntil } of accounts) {
    const state = statesById.get(id);
    if (excluded.has(id) || state?.deactivatedAt || (suspendedUntil && suspendedUntil > now)) continue;
    access.set(id, {
      isSelf: !previewAsOther && id === viewerId,
      viewerFollowsOwner: following.has(id),
      fieldVisibility: normalizeFieldVisibility(state?.fieldVisibility),
    });
  }
  return access;
}

/** Never count missing/mismatched audience metadata or queued posts. */
export async function publicPostCounts(db: Db, ids: string[], viewerId: string | null) {
  if (!ids.length) return new Map<string, number>();
  const rows = await db.$queryRaw<{ authorId: string; total: number }[]>`
    SELECT p."authorId", COUNT(*)::int AS total
    FROM "post" p
    JOIN "user" u ON u."id" = p."authorId" AND u."isPrivate" = false
    JOIN "post_meta_social" m ON m."postId" = p."id" AND m."authorId" = p."authorId"
    WHERE p."authorId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
      AND m."visibility" = 'public'
      AND p."parentId" IS NULL AND p."deletedAt" IS NULL AND p."scheduledAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "post_moderation" h WHERE h."postId" = p."id")
      AND NOT EXISTS (SELECT 1 FROM "hidden_post" h WHERE h."postId" = p."id" AND h."userId" = ${viewerId})
    GROUP BY p."authorId"
  `;
  return new Map(rows.map(row => [row.authorId, row.total]));
}

type Options = {
  publicOnly?: boolean;
  previewAsOther?: boolean;
  match?: (person: { name: string; username: string | null; bio: string | null }) => boolean;
  limit?: number;
  hidePrivateNetwork?: boolean;
};

export async function peopleCards(db: Db, viewerId: string, candidates: Person[], options: Options = {}) {
  const access = await peopleAccess(db, viewerId, candidates, {
    discovery: true,
    previewAsOther: options.previewAsOther,
  });
  const people = [];
  for (const person of candidates) {
    const { id, name, username, image, isPrivate } = person;
    const viewer = access.get(id);
    if (!viewer || (options.publicOnly && isPrivate)) continue;
    const network = canReadNetwork(person, viewer);
    if (options.hidePrivateNetwork && !network) continue;
    const bio = !isPrivate || viewer.isSelf || viewer.viewerFollowsOwner ? person.bio : null;
    // Search only the fields we can actually return.
    if (options.match && !options.match({ name, username, bio })) continue;
    people.push({
      id, name, username, image, bio,
      followerCount: network ? person._count.followers : null,
      isSelf: viewer.isSelf,
      isFollowing: viewer.viewerFollowsOwner,
    });
    if (people.length === options.limit) break;
  }
  return people;
}

export async function projectPeople(db: Db, viewerId: string, candidates: Person[], options: Options = {}) {
  const people = await peopleCards(db, viewerId, candidates, options);
  const privateIds = new Set(candidates.filter(person => person.isPrivate).map(({ id }) => id));
  const counts = await publicPostCounts(
    db, people.map(({ id }) => id).filter(id => !privateIds.has(id)), options.previewAsOther ? null : viewerId,
  );
  return people.map(person => ({
    ...person, postCount: privateIds.has(person.id) ? null : counts.get(person.id) ?? 0,
  }));
}
