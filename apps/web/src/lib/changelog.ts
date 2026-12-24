import { z } from "zod";
import type { LanguagePreference } from "./preferences";

export const SOURCE_LABEL: Record<LanguagePreference, string> = {
  en: "Sources", pl: "Źródła", de: "Quellen", es: "Fuentes", fr: "Sources", uk: "Джерела",
  it: "Fonti", "pt-BR": "Fontes", nl: "Bronnen", cs: "Zdroje", sv: "Källor", tr: "Kaynaklar",
  ja: "出典", ko: "출처", id: "Sumber", vi: "Nguồn", th: "แหล่งที่มา", hi: "स्रोत",
  ro: "Surse", el: "Πηγές", hu: "Források", da: "Kilder", fi: "Lähteet", nb: "Kilder",
  "zh-Hans": "来源", "zh-Hant": "來源",
};
export const CHANGELOG_URL = "/changelog.json";
const REPOSITORY_URL = "https://github.com/RUTUJEKWIELKI/blabber";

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
    commits: z.array(z.string().regex(/^[a-f0-9]{40}$/)).optional(),
    translations: z.object({ en: notes }).catchall(notes),
  })),
});
export type ChangelogEntry = z.infer<typeof feed>["entries"][number];

/** Source URLs come from this repository only, never from arbitrary JSON hrefs. */
export function changelogSources(entry: ChangelogEntry) {
  return [
    ...(entry.pullRequests ?? []).map((id) => ({ label: `#${id}`, href: `${REPOSITORY_URL}/pull/${id}` })),
    ...(entry.commits ?? []).map((sha) => ({ label: sha.slice(0, 7), href: `${REPOSITORY_URL}/commit/${sha}` })),
  ];
}

export function localizeEntry(entry: ChangelogEntry, language: string) {
  const locale = Object.hasOwn(entry.translations, language) ? language : "en";
  return { locale, notes: entry.translations[locale] };
}

export async function fetchChangelog(signal?: AbortSignal): Promise<ChangelogEntry[]> {
  const response = await fetch(CHANGELOG_URL, { signal, credentials: "omit" });
  if (!response.ok) throw new Error("changelog_unavailable");
  return feed.parse(await response.json()).entries;
}
