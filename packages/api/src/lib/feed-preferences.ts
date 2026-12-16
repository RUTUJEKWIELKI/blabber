import { randomUUID } from "node:crypto";

import type { Database } from "@blabber/db";
import { z } from "zod";

import { FEED_LANGUAGES } from "./feed-languages";
import type { EligibleFeatures } from "./for-you-offline";
import { ALL_INTEREST_SLUGS } from "./unique";

const topics = new Set(ALL_INTEREST_SLUGS);
const languages = new Set<string>(FEED_LANGUAGES);
const unique = (values: string[]) => new Set(values).size === values.length;
const topicList = z.array(z.string().max(48).refine((value) => topics.has(value))).max(topics.size).refine(unique);

export const feedPreferenceSchema = z.strictObject({
  revision: z.union([z.literal("none"), z.uuid()]),
  languages: z.array(z.enum(FEED_LANGUAGES)).max(languages.size).refine(unique),
  more: topicList,
  less: topicList,
}).refine(({ more, less }) => !more.some((topic) => less.includes(topic)));

export type FeedPreferences = z.infer<typeof feedPreferenceSchema>;
type Store = Pick<Database, "feedPreference">;
type PublicSignals = { topic: string | null; language?: string | null };
type Reason = "more" | "less" | "language";

export async function readFeedPreferences(db: Store, viewerId: string): Promise<FeedPreferences> {
  const row = await db.feedPreference.findUnique({
    where: { userId: viewerId },
    select: { revision: true, languages: true, more: true, less: true },
  });
  return row ? feedPreferenceSchema.parse(row) : { revision: "none", languages: [], more: [], less: [] };
}

/** Compare-and-swap. A reset is an empty replacement with a new revision:
 * old snapshots and stale tabs must not bring previous choices back. */
export async function saveFeedPreferences(db: Store, viewerId: string, input: FeedPreferences) {
  const { revision, ...values } = feedPreferenceSchema.parse(input);
  const next = { ...values, revision: randomUUID() };
  const write = revision === "none"
    ? await db.feedPreference.createMany({ data: [{ userId: viewerId, ...next }], skipDuplicates: true })
    : await db.feedPreference.updateMany({ where: { userId: viewerId, revision }, data: next });
  return write.count === 1 ? next : null;
}

export function matchesFeedLanguage(language: string | null | undefined, prefs: FeedPreferences): boolean {
  return !prefs.languages.length || !language || !languages.has(language) ||
    prefs.languages.some(choice => choice === language);
}

// Do not reveal raw topics or preferences in logs, shared caches or cursors.
// Call only after a fresh check for public discovery eligibility.
export function explainFeedPreference(post: PublicSignals, prefs: FeedPreferences): readonly Reason[] {
  const reasons: Reason[] = [];
  if (post.topic && topics.has(post.topic)) {
    if (prefs.more.includes(post.topic)) reasons.push("more");
    else if (prefs.less.includes(post.topic)) reasons.push("less");
  }
  if (post.language && prefs.languages.some(choice => choice === post.language)) reasons.push("language");
  return reasons;
}

/** Never adds candidates. Does not read topics or declared language on
 * graph-only posts. Unknown language stays eligible; no content profiling. */
export function applyFeedPreferences<T extends EligibleFeatures & PublicSignals>(
  eligible: ReadonlyMap<string, T>,
  prefs: FeedPreferences,
  publicDiscovery: ReadonlySet<string>,
) {
  const adjusted = new Map<string, T & { preferenceDelta: number; preferenceReasons: readonly Reason[] }>();
  for (const [id, post] of eligible) {
    const discoverable = publicDiscovery.has(id);
    const reasons = discoverable ? explainFeedPreference(post, prefs) : [];
    if (discoverable && !matchesFeedLanguage(post.language, prefs)) continue;
    const topic = reasons.includes("more") ? 0.07 : reasons.includes("less") ? -0.07 : 0;
    const preferenceDelta = topic + (reasons.includes("language") ? 0.03 : 0);
    adjusted.set(id, { ...post, preferenceDelta, preferenceReasons: reasons });
  }
  return adjusted;
}
