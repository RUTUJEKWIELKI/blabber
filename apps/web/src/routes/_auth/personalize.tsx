import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { Personalize } from "@/components/beta5/personalize";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/personalize")({
  component: PersonalizePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "beta5.titlePersonalize") }] }),
});

function PersonalizePage() {
  const { t } = useI18n();
  return (
    <SocialAppShell activePage="personalize">
      <section className="space-y-5 py-3 wrap-anywhere sm:py-5">
        <header className="settings-panel">
          <Link to="/settings" search={{ section: "appearance" }}
            className="-mt-2 mb-1 inline-flex min-h-11 items-center gap-2 rounded-control text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
            {t("settingsPage.appearance")}
          </Link>
          <h1 className="v3-title">{t("beta5.persTitle")}</h1>
          <p className="v3-subtitle">{t("beta5.persSubtitle")}</p>
        </header>
        <Personalize />
      </section>
    </SocialAppShell>
  );
}
