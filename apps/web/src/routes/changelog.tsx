import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { PublicShell } from "@/components/beta7/public-shell";
import { CHANGELOG_URL, SOURCE_LABEL, changelogSources, fetchChangelog, localizeEntry } from "@/lib/changelog";
import { formatDateOnly } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/changelog")({
  component: ChangelogPage,
  head: () => ({
    meta: [{ title: translate(getLanguage(), "beta7.titleChangelog") }],
    links: [{ rel: "alternate", type: "application/json", href: CHANGELOG_URL }],
  }),
});

function ChangelogPage() {
  const { t, language } = useI18n();
  const feed = useQuery({
    queryKey: ["public", "changelog"],
    queryFn: ({ signal }) => fetchChangelog(signal),
    staleTime: 5 * 60_000,
    retry: 1,
  });

  return (
    <PublicShell>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("beta7.changelogTitle")}</h1>
      <p className="mt-3 max-w-prose leading-7 text-muted-foreground">{t("beta7.changelogBody")}</p>
      <a className="inline-flex min-h-11 items-center text-sm text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" href={CHANGELOG_URL}>
        <code>{CHANGELOG_URL.slice(1)}</code>
      </a>

      {feed.isPending && <p role="status">{t("common.loading")}</p>}
      {feed.isError && <p role="alert">
        {t("extras.loadError")}{" "}
        <button type="button" className="min-h-11 underline" onClick={() => void feed.refetch()}>{t("common.tryAgain")}</button>
      </p>}
      {feed.data?.map((entry) => {
        const { locale, notes } = localizeEntry(entry, language);
        const sources = changelogSources(entry);
        return (
          <article id={entry.id} key={entry.id} className="scroll-mt-20 border-t border-border py-6">
            <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
              {entry.version && <code className="font-semibold text-foreground">{entry.version}</code>}
              <time dateTime={entry.date} className="tabular-nums">{formatDateOnly(entry.date, language)}</time>
            </p>
            <h2 lang={locale} className="mt-2 text-xl font-semibold tracking-tight">
              <a href={`#${entry.id}`} className="underline-offset-4 hover:underline">{notes.title}</a>
            </h2>
            <ul lang={locale} className="mt-3 list-disc space-y-1.5 pl-5 leading-7 text-muted-foreground">
              {notes.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
            {sources.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
                <span>{SOURCE_LABEL[language]}</span>
                {sources.map((source) => (
                  <a key={source.href} href={source.href} aria-label={`${SOURCE_LABEL[language]} · ${source.label} · ${notes.title}`}
                    lang={locale} className="inline-flex min-h-11 items-center font-mono text-primary-text underline underline-offset-4">
                    {source.label}
                  </a>
                ))}
              </div>
            )}
          </article>
        );
      })}
    </PublicShell>
  );
}
