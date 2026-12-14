import { createFileRoute } from "@tanstack/react-router";

import { Personalize } from "@/components/beta5/personalize";
import { PageHeader } from "@/components/extras/shared";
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
      <section className="py-6 sm:py-8">
        <PageHeader title={t("beta5.persTitle")} subtitle={t("beta5.persSubtitle")} />
        <div className="mt-6">
          <Personalize />
        </div>
      </section>
    </SocialAppShell>
  );
}
