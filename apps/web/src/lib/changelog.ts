import { z } from "zod";

export const CHANGELOG_URL = "/changelog.json";

const notes = z.object({
  title: z.string().min(1),
  items: z.array(z.string().min(1)).min(1),
});
const feed = z.object({
  schemaVersion: z.literal(1),
  entries: z.array(z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/),
    date: z.iso.date(),
    version: z.string().min(1).optional(),
    pullRequests: z.array(z.number().int().positive()).optional(),
    translations: z.object({ en: notes }).catchall(notes),
  })),
});
export type ChangelogEntry = z.infer<typeof feed>["entries"][number];

export function localizeEntry(entry: ChangelogEntry, language: string) {
  const locale = Object.hasOwn(entry.translations, language) ? language : "en";
  return { locale, notes: entry.translations[locale] };
}

export async function fetchChangelog(signal?: AbortSignal): Promise<ChangelogEntry[]> {
  const response = await fetch(CHANGELOG_URL, { signal, credentials: "omit" });
  if (!response.ok) throw new Error("changelog_unavailable");
  return feed.parse(await response.json()).entries;
}
