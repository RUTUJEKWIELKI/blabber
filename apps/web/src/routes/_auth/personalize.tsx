import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, UserRound } from "lucide-react";

import { Personalize } from "@/components/beta5/personalize";
import "@/components/appearance-workbench.css";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { appearanceWorkbenchCopy } from "@/lib/i18n/appearance-workbench";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/personalize")({
  component: PersonalizePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "beta5.titlePersonalize") }] }),
});

function PersonalizePage() {
  const { t, language } = useI18n();
  const copy = appearanceWorkbenchCopy(language);
  return (
    <SocialAppShell activePage="personalize">
      <section className="personalize-page min-w-0 space-y-4 py-3 wrap-anywhere sm:py-5">
        <header className="min-w-0 space-y-2">
          <Link to="/settings" search={{ section: "appearance" }}
            className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            <ArrowLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
            {t("settingsPage.appearance")}
          </Link>
          <div className="personalize-header">
            <p className="personalize-scope"><UserRound aria-hidden="true" />{copy.account}</p>
            <h1 className="text-2xl leading-tight font-bold tracking-tight sm:text-3xl">{t("beta5.persTitle")}</h1>
            <p className="max-w-prose text-sm leading-6 text-muted-foreground">{t("beta5.persSubtitle")}</p>
          </div>
        </header>
        <Personalize />
      </section>
    </SocialAppShell>
  );
}
