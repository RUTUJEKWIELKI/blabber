import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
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
  const [tab, setTab] = useState<Tab>(tabParam ?? "goals");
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
        <div className="mt-6 flex flex-wrap gap-1 border-b border-border" role="tablist"
          aria-label={t("beta5.commonTitle")}>
          {TABS.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id}
              onClick={() => {
                setTab(id);
                void navigate({ search: { tab: id }, replace: true });
              }}
              className={`min-h-11 cursor-pointer rounded-t-control px-4 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${tab === id ? "border-b-2 border-primary text-foreground" : "border-b-2 border-transparent text-muted-foreground"}`}>
              {labels[id]}
            </button>
          ))}
        </div>
        <div className="mt-6">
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
