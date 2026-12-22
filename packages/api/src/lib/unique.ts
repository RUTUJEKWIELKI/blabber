/**
 * Etap 4 — funkcje unikalne (docs/unique.md). Pure helpers only: the
 * unique router fetches rows and these functions score/shape/guard them,
 * so the rules (answer similarity, sealed capsules, quiet schedule, ask
 * permissions) are unit-tested with fake rows in unique.test.ts.
 */
import { INTEREST_SLUGS } from "./extras";

/* ------------------------------------------------------------------ */
/* Interest catalog 2.0                                                */
/* ------------------------------------------------------------------ */

/**
 * Extended catalog on top of the base 24 slugs (lib/extras). Extended
 * slugs are stored in UserInterestExt, base slugs in UserInterest —
 * extras.setInterests replaces UserInterest wholesale and would wipe
 * extended picks if they lived there. Labels: interest.<slug> i18n keys.
 */
export const EXTRA_INTEREST_SLUGS = [
  "hiking",
  "cycling",
  "running",
  "swimming",
  "climbing",
  "yoga",
  "boardgames",
  "chess",
  "comics",
  "theatre",
  "dance",
  "crafts",
  "writing",
  "poetry",
  "astronomy",
  "philosophy",
  "psychology",
  "languages",
  "finance",
  "startups",
  "ecology",
  "camping",
  "fishing",
  "esports",
] as const;

export const ALL_INTEREST_SLUGS: readonly string[] = [
  ...INTEREST_SLUGS,
  ...EXTRA_INTEREST_SLUGS,
];

const BASE_SET = new Set<string>(INTEREST_SLUGS);
const EXTRA_SET = new Set<string>(EXTRA_INTEREST_SLUGS);

export const MAX_INTERESTS_V2 = 16;
export const MAX_CUSTOM_INTERESTS = 8;

export function isBaseInterestSlug(slug: string): boolean {
  return BASE_SET.has(slug);
}
export function isExtraInterestSlug(slug: string): boolean {
  return EXTRA_SET.has(slug);
}

/** Split a v2 selection into base/extended storage buckets. */
export function splitInterestSelection(input: readonly string[]): {
  base: string[];
  extra: string[];
  invalid: string[];
} {
  const base: string[] = [];
  const extra: string[] = [];
  const invalid: string[] = [];
  for (const raw of input) {
    const slug = raw.trim().toLowerCase();
    if (!slug) continue;
    if (BASE_SET.has(slug)) {
      if (!base.includes(slug)) base.push(slug);
    } else if (EXTRA_SET.has(slug)) {
      if (!extra.includes(slug)) extra.push(slug);
    } else if (!invalid.includes(slug)) {
      invalid.push(slug);
    }
  }
  return { base, extra, invalid };
}

/**
 * Normalize a user-typed custom interest into a matchable slug:
 * lowercase, diacritics stripped (ł handled explicitly, NFD misses it),
 * non-alphanumerics collapsed to single dashes.
 */
export function slugifyCustomInterest(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Conversation-starter i18n keys. The router returns {key, slug|label}
 * and the client renders unique.starterN with the interest name, so
 * starters are localized without server-side dictionaries.
 */
export const STARTER_KEYS = [
  "unique.starter1",
  "unique.starter2",
  "unique.starter3",
  "unique.starter4",
] as const;

export type ConversationStarter = {
  key: (typeof STARTER_KEYS)[number];
  slug?: string;
  label?: string;
};

/** Deterministic starters from shared interests (stable per person). */
export function conversationStarters(
  sharedSlugs: readonly string[],
  sharedCustomLabels: readonly string[] = [],
  limit = 3,
): ConversationStarter[] {
  const starters: ConversationStarter[] = [];
  const pick = (seed: string) => {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    return STARTER_KEYS[hash % STARTER_KEYS.length]!;
  };
  for (const slug of sharedSlugs) {
    if (starters.length >= limit) break;
    starters.push({ key: pick(slug), slug });
  }
  for (const label of sharedCustomLabels) {
    if (starters.length >= limit) break;
    starters.push({ key: pick(label), label });
  }
  return starters;
}

/** Common Ground 2.0 score 0–100 over catalog + custom overlap. */
export function matchScoreV2(input: {
  mySlugCount: number;
  theirSlugCount: number;
  sharedSlugCount: number;
  sharedCustomCount: number;
}): number {
  const { mySlugCount, theirSlugCount, sharedSlugCount, sharedCustomCount } = input;
  if (mySlugCount === 0 && sharedCustomCount === 0) return 0;
  const coverage = mySlugCount ? sharedSlugCount / mySlugCount : 0;
  const union = mySlugCount + theirSlugCount - sharedSlugCount;
  const jaccard = union > 0 ? sharedSlugCount / union : 0;
  const customBonus = Math.min(sharedCustomCount, 3) * 5;
  return Math.min(100, Math.round(coverage * 60 + jaccard * 25 + customBonus));
}

/* ------------------------------------------------------------------ */
/* Daily Question similarity                                           */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set([
  // Polish
  "i", "w", "na", "nie", "to", "sie", "z", "do", "jak", "ale", "jest", "sa",
  "o", "po", "za", "ze", "od", "dla", "by", "tez", "juz", "tylko", "bardzo",
  "moze", "kiedy", "gdzie", "tego", "tym", "tej", "ten", "ta", "te", "mi",
  "mnie", "moj", "moja", "moje", "byc", "mam", "ma", "maja", "bylo", "byla",
  "bedzie", "sobie", "ich", "jego", "jej", "nas", "was", "go", "mu", "jej",
  // English
  "the", "a", "an", "and", "or", "but", "is", "are", "was", "were", "be",
  "to", "of", "in", "on", "at", "for", "with", "it", "this", "that", "i",
  "my", "me", "we", "you", "they", "them", "he", "she", "his", "her",
  "not", "no", "yes", "very", "just", "when", "what", "how", "all", "so",
]);

/** Content tokens of an answer: normalized, stopwords/short words out. */
export function tokenizeAnswer(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
  const tokens = normalized.match(/[a-z0-9]+/g) ?? [];
  return [...new Set(tokens.filter((t) => t.length >= 3 && !STOPWORDS.has(t)))];
}

export type AnswerSimilarity = {
  /** 0–100. */
  score: number;
  sharedTokens: string[];
};

/**
 * Similarity of two daily answers: Jaccard over content tokens, lifted
 * by raw overlap so two short answers sharing one distinctive word still
 * register. Identical token sets score 100; no shared token scores 0.
 */
export function answerSimilarity(a: string, b: string): AnswerSimilarity {
  const tokensA = new Set(tokenizeAnswer(a));
  const tokensB = new Set(tokenizeAnswer(b));
  const sharedTokens = [...tokensA].filter((t) => tokensB.has(t)).sort();
  if (!sharedTokens.length || !tokensA.size || !tokensB.size) {
    return { score: 0, sharedTokens: [] };
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = sharedTokens.length / union;
  const overlap = sharedTokens.length / Math.min(tokensA.size, tokensB.size);
  const score = Math.round(Math.min(1, jaccard * 0.6 + overlap * 0.4) * 100);
  return { score, sharedTokens };
}

export function rankSimilarAnswers<T extends { userId: string; content: string }>(
  mine: string,
  others: readonly T[],
  limit = 10,
): Array<T & AnswerSimilarity> {
  return others
    .map((row) => ({ ...row, ...answerSimilarity(mine, row.content) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || b.sharedTokens.length - a.sharedTokens.length)
    .slice(0, limit);
}

/** UTC midnight of the day containing `date` (DailyQuestion scheduling). */
export function utcDayStart(date: Date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/* ------------------------------------------------------------------ */
/* Time Capsule                                                        */
/* ------------------------------------------------------------------ */

export type CapsuleRow = {
  id: string;
  authorId: string;
  title: string;
  body: string;
  mediaUrls: string[];
  audioUrl: string | null;
  opensAt: Date | string;
  openedAt: Date | string | null;
  createdAt: Date | string;
};

export function isCapsuleOpen(capsule: Pick<CapsuleRow, "opensAt">, now: Date = new Date()): boolean {
  return new Date(capsule.opensAt).getTime() <= now.getTime();
}

/**
 * The only shape a capsule may leave the API in. Before opensAt the
 * content fields are null/empty for everyone — author included — so a
 * sealed capsule cannot leak through list, detail or notification
 * payloads. After opensAt only author/recipients get content; the
 * router additionally refuses detail access for anyone else.
 */
/**
 * Private upload key behind a stored capsule media value (the key
 * itself, or a legacy public URL pointing at a private object), else
 * null for genuinely public/external URLs.
 */
export function capsulePrivateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.match(
    /(?:^|\/)(private\/uploads\/[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.[a-z0-9]+)$/,
  );
  return match?.[1] ?? null;
}

export function capsuleDTO(
  capsule: CapsuleRow,
  viewerId: string,
  recipientIds: readonly string[],
  now: Date = new Date(),
  resolvedPrivateUrls?: ReadonlyMap<string, string>,
) {
  const open = isCapsuleOpen(capsule, now);
  const isAuthor = capsule.authorId === viewerId;
  const isRecipient = recipientIds.includes(viewerId);
  const canRead = open && (isAuthor || isRecipient);
  // Private media leaves only as a short-lived presigned GET the router
  // resolved; the stored key / legacy public URL never reaches clients.
  const resolve = (value: string | null): string | null => {
    if (!value) return null;
    const key = capsulePrivateKey(value);
    return key ? (resolvedPrivateUrls?.get(key) ?? null) : value;
  };
  return {
    id: capsule.id,
    authorId: capsule.authorId,
    title: capsule.title,
    body: canRead ? capsule.body : null,
    mediaUrls: canRead
      ? capsule.mediaUrls.map(resolve).filter((url): url is string => Boolean(url))
      : [],
    audioUrl: canRead ? resolve(capsule.audioUrl) : null,
    opensAt: new Date(capsule.opensAt).toISOString(),
    openedAt: capsule.openedAt ? new Date(capsule.openedAt).toISOString() : null,
    createdAt: new Date(capsule.createdAt).toISOString(),
    isOpen: open,
    isAuthor,
    isRecipient,
    recipientIds: [...recipientIds],
  };
}

/* ------------------------------------------------------------------ */
/* Quiet Mode                                                          */
/* ------------------------------------------------------------------ */

export type QuietPrefs = {
  quietEnabled: boolean;
  quietHideStats: boolean;
  quietNoRecommendations: boolean;
  quietChronological: boolean;
  quietNoInfiniteScroll: boolean;
  quietStartMin: number | null;
  quietEndMin: number | null;
  quietDailyLimitMin: number | null;
};

export const DEFAULT_QUIET_PREFS: QuietPrefs = {
  quietEnabled: false,
  quietHideStats: true,
  quietNoRecommendations: true,
  quietChronological: true,
  quietNoInfiniteScroll: true,
  quietStartMin: null,
  quietEndMin: null,
  quietDailyLimitMin: null,
};

/**
 * Is `minuteOfDay` (local, 0–1439) inside the schedule window?
 * Start inclusive, end exclusive; end <= start wraps past midnight
 * (e.g. 22:00–07:00). Equal start/end means the whole day.
 */
export function minuteInQuietWindow(
  minuteOfDay: number,
  startMin: number | null,
  endMin: number | null,
): boolean {
  if (startMin === null || endMin === null) return false;
  const minute = ((minuteOfDay % 1440) + 1440) % 1440;
  if (startMin === endMin) return true;
  if (startMin < endMin) return minute >= startMin && minute < endMin;
  return minute >= startMin || minute < endMin;
}

/**
 * Quiet Mode is active when manually enabled, or when the local time
 * falls in the configured schedule window (schedule alone can turn it
 * on; the manual toggle is not required).
 */
export function isQuietActive(prefs: QuietPrefs, now: Date = new Date()): boolean {
  if (prefs.quietEnabled) return true;
  return minuteInQuietWindow(
    now.getHours() * 60 + now.getMinutes(),
    prefs.quietStartMin,
    prefs.quietEndMin,
  );
}

export function quietLimitExceeded(
  prefs: Pick<QuietPrefs, "quietDailyLimitMin">,
  usedMinutesToday: number,
): boolean {
  return prefs.quietDailyLimitMin !== null && usedMinutesToday >= prefs.quietDailyLimitMin;
}

/* ------------------------------------------------------------------ */
/* Ask Me                                                              */
/* ------------------------------------------------------------------ */

export type AskWho = "everyone" | "following" | "friends" | "nobody";

export type AskCheck =
  | { ok: true }
  | {
      ok: false;
      reason: "self" | "blocked" | "nobody" | "following" | "friends" | "anonymous-off";
    };

/**
 * May `asker` ask `recipient`? following = asker follows recipient;
 * friends = mutual follow. Blocks in either direction always refuse.
 */
export function canAsk(input: {
  isSelf: boolean;
  blockedEitherWay: boolean;
  who: AskWho;
  allowAnonymous: boolean;
  anonymous: boolean;
  askerFollowsRecipient: boolean;
  recipientFollowsAsker: boolean;
}): AskCheck {
  if (input.isSelf) return { ok: false, reason: "self" };
  if (input.blockedEitherWay) return { ok: false, reason: "blocked" };
  if (input.anonymous && !input.allowAnonymous) return { ok: false, reason: "anonymous-off" };
  switch (input.who) {
    case "nobody":
      return { ok: false, reason: "nobody" };
    case "following":
      return input.askerFollowsRecipient ? { ok: true } : { ok: false, reason: "following" };
    case "friends":
      return input.askerFollowsRecipient && input.recipientFollowsAsker
        ? { ok: true }
        : { ok: false, reason: "friends" };
    default:
      return { ok: true };
  }
}

/** Sliding-window rate limit over past event timestamps. */
export function rateLimitExceeded(
  timestamps: readonly (Date | string)[],
  now: Date,
  max: number,
  windowMs: number,
): boolean {
  const since = now.getTime() - windowMs;
  let count = 0;
  for (const ts of timestamps) {
    if (new Date(ts).getTime() > since) count += 1;
    if (count >= max) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

export type ProjectRole = "owner" | "admin" | "member";

export function canManageProject(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

export const PROJECT_COLUMNS = ["todo", "doing", "done"] as const;
export const PROJECT_STATUSES = ["open", "active", "done", "archived"] as const;

/** Normalize free-form skill tags: trimmed, deduped case-insensitively. */
export function normalizeSkills(input: readonly string[], max = 12): string[] {
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const raw of input) {
    const skill = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    const key = skill.toLowerCase();
    if (!skill || seen.has(key)) continue;
    seen.add(key);
    skills.push(skill);
    if (skills.length >= max) break;
  }
  return skills;
}
