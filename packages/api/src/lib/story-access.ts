import { TRPCError } from "@trpc/server";

import type { Context } from "../context";
import { accountSelect, peopleAccess } from "./people-privacy";
import { canViewStory } from "./social";

type Db = Context["db"];
type StoryReader = Pick<Db, "user" | "storyMeta" | "friendship"> & Parameters<typeof peopleAccess>[0];
type Entry = { id: string; userId: string; expiresAt: Date };
type Meta = Awaited<ReturnType<Db["storyMeta"]["findMany"]>>[number];

type StoryAccessOptions = {
  surface?: "feed" | "active" | "ownerHistory" | "highlight" | "invitation";
  previewAsOther?: boolean;
};

export function storyCoAuthors(value: unknown): Array<{ userId: string; status: string }> {
  if (!Array.isArray(value)) return [];
  return value.filter((row) => row && typeof row === "object" &&
    typeof row.userId === "string" && typeof row.status === "string");
}

/**
 * Only a confirmed absent metadata row means a legacy story. A policy-read
 * failure is not an empty audience. All decisions are scoped to this request.
 * Content is returned separately by each caller, only for keys in this map.
 */
export async function visibleStoryMetas(
  db: StoryReader, viewerId: string, rows: Entry[], options: StoryAccessOptions = {},
): Promise<Map<string, Meta | null>> {
  const visible = new Map<string, Meta | null>();
  if (!viewerId || !rows.length) return visible;
  const ids = [...new Set(rows.map(row => row.userId))];
  const [accounts, metas] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids } }, select: accountSelect }),
    db.storyMeta.findMany({ where: { storyId: { in: rows.map(row => row.id) } } }),
  ]);
  const surface = options.surface ?? "active";
  const closeCandidates = [...new Set(metas.filter(m => m.audience === "closeFriends").map(m => m.authorId))];
  const [access, friends] = await Promise.all([
    peopleAccess(db, viewerId, accounts, {
      discovery: surface === "feed" || surface === "invitation",
      previewAsOther: options.previewAsOther,
    }),
    options.previewAsOther || !closeCandidates.length ? [] :
      db.friendship.findMany({
        where: { status: "accepted", OR: [
          { userAId: viewerId, userBId: { in: closeCandidates }, closeByB: true },
          { userBId: viewerId, userAId: { in: closeCandidates }, closeByA: true },
        ] }, select: { userAId: true, userBId: true },
      }),
  ]);
  const close = new Set(friends.map(f => f.userAId === viewerId ? f.userBId : f.userAId));
  const privateIds = new Set(accounts.filter(a => a.isPrivate).map(a => a.id));
  const byId = new Map(metas.map(m => [m.storyId, m]));
  const now = Date.now();
  for (const row of rows) {
    const viewer = access.get(row.userId);
    if (!viewer || (!viewer.isSelf && privateIds.has(row.userId) && !viewer.viewerFollowsOwner)) continue;
    const meta = byId.get(row.id) ?? null;
    if (meta && (meta.authorId !== row.userId || !["everyone", "closeFriends", "custom"].includes(meta.audience))) continue;
    // A highlight is the only public surface that can outlive the 24h window.
    if (surface === "highlight") {
      if (!meta?.highlightId || (meta.archived && !viewer.isSelf)) continue;
    } else if (surface !== "ownerHistory" || !viewer.isSelf) {
      if (meta?.archived || row.expiresAt.getTime() <= now) continue;
    }
    const coAuthors = storyCoAuthors(meta?.coAuthors);
    if (surface === "invitation") {
      if (!coAuthors.some(c => c.userId === viewerId && c.status === "invited")) continue;
    } else if (!canViewStory({
      viewerId: options.previewAsOther ? "" : viewerId, authorId: row.userId,
      audience: meta?.audience, customAudience: meta?.customAudience,
      closeFriendAuthorIds: close,
      coAuthorIds: !options.previewAsOther && surface !== "highlight"
        ? new Set(coAuthors.filter(c => c.status === "accepted").map(c => c.userId)) : undefined,
    })) continue;
    visible.set(row.id, meta);
  }
  return visible;
}

export async function requireVisibleStory(db: Db, viewerId: string, id: string, options?: StoryAccessOptions) {
  // The row, its audience and all relationships must describe the same database instant.
  return db.$transaction(tx => requireStoryInSnapshot(tx, viewerId, id, options), { isolationLevel: "RepeatableRead" });
}

export async function requireStoryInSnapshot(
  tx: StoryReader & Pick<Db, "story">, viewerId: string, id: string, options?: StoryAccessOptions,
) {
  const story = await tx.story.findUnique({ where: { id } });
  if (story) {
    const visible = await visibleStoryMetas(tx, viewerId, [story], options);
    if (visible.has(id)) return { story, meta: visible.get(id) ?? null };
  }
  throw new TRPCError({ code: "NOT_FOUND", message: "That story is gone" });
}

/** Keep side-table writes from racing the parent story's expiry or explicit deletion. */
export async function lockStoryForAccess(tx: Pick<Db, "$queryRaw">, id: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "story" WHERE id = ${id} FOR KEY SHARE`;
  if (!rows.length) throw new TRPCError({ code: "NOT_FOUND", message: "That story is gone" });
}
