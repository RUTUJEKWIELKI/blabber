import { createFileRoute } from "@tanstack/react-router";
import { ContentTabs } from "@/components/content-tabs";
import { z } from "zod";
import { optionalEnumParam } from "@/lib/search-params";

import { CommonJournal, CommonRewind } from "@/components/beta5/common-journal";
import { CommonChallenges, CommonMap, CommonPolls, GoalsProgress } from "@/components/beta5/common-social";
import { PageHeader } from "@/components/extras/shared";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

const TABS = ["goals", "polls", "map", "journal", "challenges", "rewind"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_auth/common")({
  component: CommonPage,
  validateSearch: z.object({ tab: optionalEnumParam(TABS) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "beta5.titleCommon") }] }),
});

function CommonPage() {
  const { t } = useI18n();
  const { tab: tabParam } = Route.useSearch();
  const navigate = Route.useNavigate();
  const tab = tabParam ?? "goals";
  const labels: Record<Tab, string> = {
    goals: t("beta5.tabGoals"),
    polls: t("beta5.tabPolls"),
    map: t("beta5.tabMap"),
    journal: t("beta5.tabJournal"),
    challenges: t("beta5.tabChallenges"),
    rewind: t("beta5.tabRewind"),
  };
  return (
    <SocialAppShell activePage="common">
      <section className="py-6 sm:py-8">
        <PageHeader title={t("beta5.commonTitle")} subtitle={t("beta5.commonSubtitle")} />
        <ContentTabs
          label={t("beta5.commonTitle")}
          tabs={TABS.map((id) => ({ id, label: labels[id] }))}
          active={tab}
          onChange={(id) => void navigate({ search: { tab: id }, replace: true })}
          panelId="common-content"
          className="mt-5"
        />
        <div role="tabpanel" id="common-content" aria-labelledby={`common-content-${tab}`} tabIndex={0} className="mt-5 rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
          {tab === "goals" && <GoalsProgress />}
          {tab === "polls" && <CommonPolls />}
          {tab === "map" && <CommonMap />}
          {tab === "journal" && <CommonJournal />}
          {tab === "challenges" && <CommonChallenges />}
          {tab === "rewind" && <CommonRewind />}
        </div>
      </section>
    </SocialAppShell>
  );
}
