import { DeskLead } from "@/components/community-desk/desk";
import { createFileRoute } from "@tanstack/react-router";
import { ContentTabs } from "@/components/content-tabs";
import { z } from "zod";
import { optionalEnumParam } from "@/lib/search-params";

import { CommonJournal, CommonRewind } from "@/components/beta5/common-journal";
import { CommonChallenges, CommonMap, CommonPolls, GoalsProgress } from "@/components/beta5/common-social";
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
      <section className="cd-page">
        <DeskLead area="common" title={t("beta5.commonTitle")} description={t("beta5.commonSubtitle")} />
        <ContentTabs
          label={t("beta5.commonTitle")}
          tabs={TABS.map((id) => ({ id, label: labels[id] }))}
          active={tab}
          onChange={(id) => void navigate({ search: { tab: id }, replace: true })}
          panelId="common-content"
          className="mt-4 grid grid-cols-3 lg:grid-cols-6 [&>button]:min-w-0 [&>button]:px-1.5 [&>button]:whitespace-normal [&>button]:wrap-anywhere"
        />
        <div role="tabpanel" id="common-content" aria-labelledby={`common-content-${tab}`} tabIndex={0} className="cd-common-tab-body mt-4 rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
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
