/**
 * Beta 5+6 pure helpers + job runners (docs/beta5-6.md).
 * No DB access in the pure part; runners take `db: any` like lib/worker.
 */
import { allowedNotifications } from "./notifications";
import { readablePostIds } from "./social";
import { VISIBLE_POST_WHERE } from "./post-visibility";

export const DAY_MS = 24 * 60 * 60 * 1000;

/* ---------------- Notification Center 2.0 ---------------- */

/** Local minutes-of-day window; end < start wraps past midnight. */
export function inMinuteWindow(minute: number, start: number | null, end: number | null): boolean {
  if (start === null || end === null || start === end) return false;
  const m = ((minute % 1440) + 1440) % 1440;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

export function isQuietNow(
  pref: { quietStartMin: number | null; quietEndMin: number | null },
  localMinute: number,
): boolean {
  return inMinuteWindow(localMinute, pref.quietStartMin, pref.quietEndMin);
}

export type NotifRow = {
  id: string;
  type: string;
  createdAt: Date | string;
  readAt?: Date | string | null;
  postId?: string | null;
  threadKey?: string | null;
};

export type NotifGroup<T extends NotifRow> = {
  key: string;
  type: string;
  day: string;
  count: number;
  unread: number;
  latestAt: string;
  items: T[];
};

/** Group notifications by type + UTC day, newest group first. */
export function groupNotifications<T extends NotifRow>(rows: readonly T[]): NotifGroup<T>[] {
  const groups = new Map<string, NotifGroup<T>>();
  for (const row of rows) {
    const at = new Date(row.createdAt);
    const day = at.toISOString().slice(0, 10);
    const key = `${row.type}:${day}`;
    const group = groups.get(key) ?? {
      key, type: row.type, day, count: 0, unread: 0,
      latestAt: at.toISOString(), items: [] as T[],
    };
    group.count += 1;
    if (!row.readAt) group.unread += 1;
    if (at.toISOString() > group.latestAt) group.latestAt = at.toISOString();
    group.items.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.latestAt.localeCompare(a.latestAt));
}

/** Split rows into visible / snoozed / muted-thread buckets. */
export function partitionNotifications<T extends NotifRow>(
  rows: readonly T[],
  opts: { snoozedUntil: ReadonlyMap<string, Date | string>; mutedThreads: ReadonlySet<string>; now?: Date },
): { visible: T[]; snoozed: T[]; muted: T[] } {
  const now = (opts.now ?? new Date()).getTime();
  const visible: T[] = []; const snoozed: T[] = []; const muted: T[] = [];
  for (const row of rows) {
    const until = opts.snoozedUntil.get(row.id);
    if (until && new Date(until).getTime() > now) { snoozed.push(row); continue; }
    const thread = row.threadKey ?? row.postId ?? null;
    if (thread && opts.mutedThreads.has(thread)) { muted.push(row); continue; }
    visible.push(row);
  }
  return { visible, snoozed, muted };
}

export function digestSummary(rows: readonly { type: string; postId?: string | null }[]) {
  const byType: Record<string, number> = {};
  const postCounts = new Map<string, number>();
  for (const row of rows) {
    byType[row.type] = (byType[row.type] ?? 0) + 1;
    if (row.postId) postCounts.set(row.postId, (postCounts.get(row.postId) ?? 0) + 1);
  }
  const topPostId = [...postCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { total: rows.length, byType, topPostId };
}

/** Start (UTC) of the 7-day digest period ending at `now`'s UTC midnight. */
export function digestPeriod(now: Date): { periodStart: Date; periodEnd: Date } {
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { periodStart: new Date(periodEnd.getTime() - 7 * DAY_MS), periodEnd };
}

/* ---------------- Search 2.0 ---------------- */

export function levenshtein(a: string, b: string): number {
  const s = a.toLowerCase(); const t = b.toLowerCase();
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= t.length; j += 1) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[t.length]!;
}

/**
 * "Did you mean" candidates: closest terms within an edit-distance budget
 * scaled by query length; exact/prefix matches are not corrections.
 */
export function didYouMean(query: string, candidates: readonly string[], limit = 3): string[] {
  const q = query.trim().replace(/^[@#]/, "").toLowerCase();
  if (q.length < 3) return [];
  const budget = q.length <= 4 ? 1 : q.length <= 7 ? 2 : 3;
  const seen = new Set<string>();
  return candidates
    .map((c) => c.replace(/^[@#]/, ""))
    .filter((c) => {
      const key = c.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return key !== q && !key.startsWith(q);
    })
    .map((c) => ({ c, d: levenshtein(q, c) }))
    .filter(({ d }) => d <= budget)
    .sort((a, b) => a.d - b.d || a.c.localeCompare(b.c))
    .slice(0, limit)
    .map(({ c }) => c);
}

/** Split text into highlighted / plain segments for a query (case-insensitive). */
export function highlightSegments(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim().replace(/^[@#]/, "");
  if (!q) return [{ text, hit: false }];
  const lower = text.toLowerCase(); const needle = q.toLowerCase();
  const out: { text: string; hit: boolean }[] = [];
  let i = 0;
  for (;;) {
    const at = lower.indexOf(needle, i);
    if (at === -1) { if (i < text.length) out.push({ text: text.slice(i), hit: false }); break; }
    if (at > i) out.push({ text: text.slice(i, at), hit: false });
    out.push({ text: text.slice(at, at + needle.length), hit: true });
    i = at + needle.length;
  }
  return out.length ? out : [{ text, hit: false }];
}

export function extractHashtags(content: string): string[] {
  return [...content.matchAll(/#([\p{L}\p{N}_]{2,50})/gu)].map((m) => m[1]!.toLowerCase());
}

/* ---------------- Personalization / media ---------------- */

export const DEFAULT_PAGES = ["home", "explore", "search", "notifications", "messages", "bookmarks", "profile", "common", "media"] as const;
export const SIDEBAR_MODULES = ["home", "explore", "search", "notifications", "messages", "bookmarks", "drafts", "profile", "live", "daily", "projects", "friends", "common", "media", "personalize", "settings"] as const;

export function sanitizeHexColor(value: unknown): string | null {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : null;
}

/** Which theme auto-mode picks at a local minute-of-day. */
export function autoThemeAt(localMinute: number, lightStartMin: number, darkStartMin: number): "light" | "dark" {
  return inMinuteWindow(localMinute, lightStartMin, darkStartMin) ? "light" : "dark";
}

export function clampSpeed(value: number): number {
  return Math.min(2, Math.max(0.5, Math.round(value * 4) / 4));
}

/** Validate a gallery reorder is a permutation of the current urls. */
export function isPermutation(current: readonly string[], next: readonly string[]): boolean {
  if (current.length !== next.length) return false;
  const counts = new Map<string, number>();
  for (const url of current) counts.set(url, (counts.get(url) ?? 0) + 1);
  for (const url of next) {
    const left = counts.get(url) ?? 0;
    if (!left) return false;
    counts.set(url, left - 1);
  }
  return true;
}

/* ---------------- Common Polls / Challenges / Goals ---------------- */

export type PollVoteRow = { optionId: string; userId: string; rank?: number | null };

/**
 * Tally a poll. single/multi: vote counts. ranked: Borda score
 * (rank 1 of N options scores N, rank 2 scores N-1, ...).
 */
export function tallyPoll(
  mode: string,
  optionIds: readonly string[],
  votes: readonly PollVoteRow[],
): { optionId: string; votes: number; score: number; percent: number }[] {
  const n = optionIds.length;
  const voters = new Set(votes.map((v) => v.userId)).size;
  return optionIds.map((optionId) => {
    const mine = votes.filter((v) => v.optionId === optionId);
    const score = mode === "ranked"
      ? mine.reduce((sum, v) => sum + Math.max(0, n - ((v.rank ?? n) - 1)), 0)
      : mine.length;
    return {
      optionId, votes: mine.length, score,
      percent: voters ? Math.round((mine.length / voters) * 100) : 0,
    };
  });
}

export function validateBallot(
  mode: string,
  optionIds: readonly string[],
  ballot: readonly { optionId: string; rank?: number | null }[],
): string | null {
  if (!ballot.length) return "empty";
  const ids = ballot.map((b) => b.optionId);
  if (new Set(ids).size !== ids.length) return "duplicate";
  if (ids.some((id) => !optionIds.includes(id))) return "unknown-option";
  if (mode === "single" && ballot.length !== 1) return "single-only";
  if (mode === "ranked") {
    const ranks = ballot.map((b) => b.rank ?? 0).sort((a, b) => a - b);
    if (ranks.some((rank, i) => rank !== i + 1)) return "bad-ranks";
  }
  return null;
}

export function challengeState(
  challenge: { startsAt: Date | string; endsAt: Date | string; goalCount: number },
  progress: number,
  now: Date = new Date(),
): { phase: "upcoming" | "active" | "ended"; percent: number; done: boolean } {
  const t = now.getTime();
  const phase = t < new Date(challenge.startsAt).getTime() ? "upcoming"
    : t > new Date(challenge.endsAt).getTime() ? "ended" : "active";
  const percent = challenge.goalCount > 0
    ? Math.min(100, Math.round((progress / challenge.goalCount) * 100)) : 0;
  return { phase, percent, done: progress >= challenge.goalCount && challenge.goalCount > 0 };
}

/** Average of latest check-in progress per member (0 when none). */
export function goalProgress(checkins: readonly { userId: string; progress: number; createdAt: Date | string }[]): number {
  const latest = new Map<string, { progress: number; at: number }>();
  for (const c of checkins) {
    const at = new Date(c.createdAt).getTime();
    if (!latest.has(c.userId) || at > latest.get(c.userId)!.at) {
      latest.set(c.userId, { progress: Math.min(100, Math.max(0, c.progress)), at });
    }
  }
  if (!latest.size) return 0;
  const sum = [...latest.values()].reduce((s, v) => s + v.progress, 0);
  return Math.round(sum / latest.size);
}

/* ---------------- Common Map / Journal ---------------- */

/** Aggregate opt-ins by region; regions under `minCount` fold into "other"
 *  so a lone person in a small region is not singled out in counts. */
export function aggregateRegions(
  rows: readonly { region: string }[],
  minCount = 1,
): { region: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const region = row.region.trim();
    if (region) counts.set(region, (counts.get(region) ?? 0) + 1);
  }
  const out: { region: string; count: number }[] = [];
  let other = 0;
  for (const [region, count] of counts) {
    if (count >= minCount) out.push({ region, count });
    else other += count;
  }
  if (other) out.push({ region: "", count: other });
  return out.sort((a, b) => b.count - a.count || a.region.localeCompare(b.region));
}

export function canReadJournal(
  entry: { userId: string; visibility: string; sharedWith: readonly string[] },
  viewerId: string,
  viewerFollowsAuthor: boolean,
): boolean {
  if (entry.userId === viewerId) return true;
  if (entry.sharedWith.includes(viewerId)) return true;
  if (entry.visibility === "public") return true;
  if (entry.visibility === "followers") return viewerFollowsAuthor;
  return false;
}

/* ---------------- Common Rewind ---------------- */

export function rewindRange(kind: "month" | "year", year: number, month?: number): { gte: Date; lt: Date } {
  if (kind === "year") return { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) };
  const m = Math.min(11, Math.max(0, (month ?? 1) - 1));
  return { gte: new Date(Date.UTC(year, m, 1)), lt: new Date(Date.UTC(year, m + 1, 1)) };
}

export function aggregateRewind(input: {
  posts: readonly { id: string; content: string; createdAt: Date | string; likeCount: number }[];
  activityDates: readonly (Date | string)[];
}) {
  const hashtags = new Map<string, number>();
  const days = new Set<string>();
  const byMonth = new Map<string, number>();
  let mostLiked: { id: string; content: string; likeCount: number } | null = null;
  for (const post of input.posts) {
    for (const tag of extractHashtags(post.content)) hashtags.set(tag, (hashtags.get(tag) ?? 0) + 1);
    const at = new Date(post.createdAt);
    days.add(at.toISOString().slice(0, 10));
    const monthKey = at.toISOString().slice(0, 7);
    byMonth.set(monthKey, (byMonth.get(monthKey) ?? 0) + 1);
    if (!mostLiked || post.likeCount > mostLiked.likeCount) {
      mostLiked = { id: post.id, content: post.content, likeCount: post.likeCount };
    }
  }
  for (const date of input.activityDates) days.add(new Date(date).toISOString().slice(0, 10));
  return {
    posts: input.posts.length,
    activeDays: days.size,
    topHashtags: [...hashtags.entries()].map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count).slice(0, 5),
    postsByMonth: [...byMonth.entries()].map(([month, count]) => ({ month, count }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    mostLikedPost: mostLiked,
  };
}

/* ---------------- Job runners (weekly digest, search alerts) ---------------- */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** Recompute on delivery too: a stored digest may predate a block, audience change or deletion. */
export async function visibleDigest(db: Db, userId: string, periodStart: Date, periodEnd: Date) {
  const rows = await db.notification.findMany({
    where: { recipientId: userId, createdAt: { gte: periodStart, lt: periodEnd } },
    select: { actorId: true, type: true, postId: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 2000,
  });
  return digestSummary(await allowedNotifications(db, userId, rows));
}

/**
 * Weekly digest job: for every user with weeklyDigest on whose digestDay
 * matches today's UTC day (or when forced), summarize the last 7 days of
 * notifications into NotificationDigest (unique per period, idempotent).
 */
export async function runWeeklyDigests(
  db: Db,
  now: Date = new Date(),
  log: (m: string, meta?: Record<string, unknown>) => void = () => undefined,
): Promise<{ created: number }> {
  if (!db.notificationPref || !db.notificationDigest) return { created: 0 };
  let prefs: Db[];
  try {
    prefs = await db.notificationPref.findMany({ where: { weeklyDigest: true }, take: 500 });
  } catch { return { created: 0 }; } // table not migrated yet
  const { periodStart, periodEnd } = digestPeriod(now);
  let created = 0;
  for (const pref of prefs) {
    if (pref.digestDay !== now.getUTCDay()) continue;
    const summary = await visibleDigest(db, pref.userId, periodStart, periodEnd);
    try {
      await db.notificationDigest.create({
        data: { userId: pref.userId, periodStart, periodEnd, summary },
      });
      created += 1;
    } catch { /* already digested this period */ }
  }
  if (created) log("weekly-digest", { created });
  return { created };
}

type AlertSearch = { userId: string; query: string; filters: unknown; createdAt: Date };

async function matchedPostIds(db: Db, search: AlertSearch, since: Date, until: Date): Promise<string[]> {
  const term = search.query.replace(/^#/, "").trim();
  if (!term) return [];
  const filters = (search.filters ?? {}) as { mediaOnly?: boolean };
  const rows = await db.post.findMany({
    where: {
      ...VISIBLE_POST_WHERE, createdAt: { gt: since, lte: until }, scheduledAt: null,
      authorId: { not: search.userId }, content: { contains: term, mode: "insensitive" },
      ...(filters.mediaOnly ? { imageUrl: { not: null } } : {}),
    },
    select: { id: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 500,
  });
  return rows.map((row: { id: string }) => row.id);
}

/**
 * Old alerts only store a count, not the matching IDs. Rebuild each time
 * window from the saved search and the preceding alert, then authorize the
 * combined candidates in one batch. Never return the stored count verbatim.
 */
export async function visibleSearchAlerts(db: Db, userId: string) {
  const alerts: { id: string; savedSearchId: string; createdAt: Date; query: string }[] =
    await db.searchAlert.findMany({
      where: { userId, readAt: null }, orderBy: { createdAt: "desc" }, take: 20,
    }).catch(() => []);
  if (!alerts.length) return [];
  const searches: (AlertSearch & { id: string })[] = await db.savedSearch.findMany({
    where: { id: { in: alerts.map(alert => alert.savedSearchId) }, userId, alertEnabled: true },
  });
  const byId = new Map(searches.map(search => [search.id, search]));
  const windows = await Promise.all(alerts.map(async alert => {
    const search = byId.get(alert.savedSearchId);
    if (!search || search.query !== alert.query) return [];
    const previous = await db.searchAlert.findFirst({
      where: { userId, savedSearchId: search.id, createdAt: { lt: alert.createdAt } },
      select: { createdAt: true }, orderBy: { createdAt: "desc" },
    });
    return matchedPostIds(db, search, previous?.createdAt ?? search.createdAt, alert.createdAt);
  }));
  const visible = await readablePostIds(db, userId, windows.flat(), { requirePreview: true });
  return alerts.flatMap((alert, index) => {
    const newCount = windows[index]!.filter(id => visible.has(id)).length;
    return newCount ? [{ id: alert.id, query: alert.query, newCount, createdAt: alert.createdAt.toISOString() }] : [];
  });
}

/**
 * Search-alerts job: for each alert-enabled saved search, count posts
 * matching the query created since lastAlertAt (or creation); write a
 * SearchAlert when there are new matches and advance lastAlertAt.
 */
export async function runSearchAlerts(
  db: Db,
  now: Date = new Date(),
  log: (m: string, meta?: Record<string, unknown>) => void = () => undefined,
): Promise<{ alerts: number }> {
  if (!db.savedSearch || !db.searchAlert) return { alerts: 0 };
  let saved: Db[];
  try {
    saved = await db.savedSearch.findMany({ where: { alertEnabled: true }, take: 500 });
  } catch { return { alerts: 0 }; }
  let alerts = 0;
  for (const search of saved) {
    const since: Date = search.lastAlertAt ?? search.createdAt;
    const ids = await matchedPostIds(db, search, since, now);
    const newCount = (await readablePostIds(db, search.userId, ids, { requirePreview: true })).size;
    await db.savedSearch.update({ where: { id: search.id }, data: { lastAlertAt: now } });
    if (newCount > 0) {
      await db.searchAlert.create({
        data: { userId: search.userId, savedSearchId: search.id, query: search.query, newCount, createdAt: now },
      });
      alerts += 1;
    }
  }
  if (alerts) log("search-alerts", { alerts });
  return { alerts };
}
