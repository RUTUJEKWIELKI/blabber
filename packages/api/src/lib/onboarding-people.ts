import type { Context } from "../context";
import { personSelect, projectPeople } from "./people-privacy";
import { isBaseInterestSlug, isExtraInterestSlug } from "./unique";

/**
 * Server-owned selections only. Never accept arbitrary interests or an
 * account ID from the caller. Custom/free-text interests are not used.
 */
export async function onboardingPeople(db: Context["db"], viewerId: string, limit: number) {
  const [base, extra] = await Promise.all([
    db.userInterest.findMany({ where: { userId: viewerId }, select: { slug: true } }),
    db.userInterestExt.findMany({ where: { userId: viewerId }, select: { slug: true } }),
  ]);
  const baseSlugs = base.map(row => row.slug).filter(isBaseInterestSlug);
  const extraSlugs = extra.map(row => row.slug).filter(isExtraInterestSlug);
  // With no selections, use only eligible popular accounts. Never guess
  // interests from country, locale, biography or browsing history.
  // A small, stable window per catalog. Include less-followed accounts
  // outside the normal popularity window without reading all members.
  const window = (slugs: string[]) => ({
    where: { userId: { not: viewerId }, slug: { in: slugs } },
    orderBy: [{ userId: "asc" as const }, { slug: "asc" as const }],
    select: { userId: true, slug: true },
    take: 100,
  });
  const eligible = {
    isPrivate: false,
    followers: { none: { followerId: viewerId } },
  };
  const [regular, extended, popular] = await Promise.all([
    baseSlugs.length ? db.userInterest.findMany(window(baseSlugs)) : [],
    extraSlugs.length ? db.userInterestExt.findMany(window(extraSlugs)) : [],
    db.user.findMany({
      where: { ...eligible, id: { not: viewerId } },
      select: { id: true },
      orderBy: [{ followers: { _count: "desc" } }, { createdAt: "asc" }, { id: "asc" }],
      take: limit * 3,
    }),
  ]);
  const overlaps = [...regular, ...extended];
  const ids = [...new Set([...overlaps.map(row => row.userId), ...popular.map(row => row.id)])];
  if (!ids.length) return [];

  // A missing or unreadable policy must never become consent. An
  // already-followed account is ineligible, so followers-only never matches.
  const prefs = await db.userUniquePrefs.findMany({
    where: { userId: { in: ids } },
    select: { userId: true, hideFromMatches: true, interestsVisibility: true },
  });
  const allowed = new Set(prefs.filter(row =>
    row.hideFromMatches === false && row.interestsVisibility === "everyone",
  ).map(row => row.userId));
  if (!allowed.size) return [];
  const users = await db.user.findMany({
    where: { ...eligible, id: { in: [...allowed], not: viewerId } },
    select: personSelect,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const shared = new Map<string, Set<string>>();
  for (const { userId, slug } of overlaps) {
    if (!allowed.has(userId)) continue;
    const slugs = shared.get(userId) ?? new Set<string>();
    slugs.add(slug);
    shared.set(userId, slugs);
  }
  const position = new Map(popular.map(({ id }, index) => [id, index]));
  // Give projectPeople the ordered candidates so it can fill gaps after
  // policy checks and count public posts only for the final small set.
  // Never send the comparison, raw slugs or match scores to the client.
  users.sort((a, b) =>
    (shared.get(b.id)?.size ?? 0) - (shared.get(a.id)?.size ?? 0) ||
    (position.get(a.id) ?? popular.length) - (position.get(b.id) ?? popular.length),
  );
  const cards = await projectPeople(db, viewerId, users, { publicOnly: true, limit });
  return cards.filter(card => !card.isFollowing && !card.isSelf && allowed.has(card.id));
}
