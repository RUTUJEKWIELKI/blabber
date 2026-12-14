import { createFileRoute } from "@tanstack/react-router";

import { PublicShell } from "@/components/beta7/public-shell";
import { CHANGELOG } from "@/lib/beta7";
import { formatDate } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/changelog")({
  component: ChangelogPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "beta7.titleChangelog") }] }),
});

function ChangelogPage() {
  const { t, language } = useI18n();
  return (
    <PublicShell>
      <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">
        {t("beta7.changelogTitle")}
      </h1>
      <p className="mt-3 max-w-prose leading-7 text-muted-foreground">{t("beta7.changelogBody")}</p>

      <div className="mt-10">
        {CHANGELOG.map((entry) => (
          <article key={entry.version} className="border-t border-border py-8 first:border-t-0 first:pt-0">
            <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
              <span className="font-mono font-semibold text-foreground">{entry.version}</span>
              <time dateTime={entry.date} className="tabular-nums">
                {formatDate(new Date(`${entry.date}T12:00:00Z`), language)}
              </time>
            </p>
            <h2 className="font-display mt-2 text-2xl font-semibold tracking-tight">{t(entry.titleKey)}</h2>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-7 text-muted-foreground">
              {entry.itemKeys.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </PublicShell>
  );
}
