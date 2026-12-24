import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Compass } from "lucide-react";

import { useInterestName } from "@/components/extras/shared";
import { useI18n } from "@/lib/i18n";
import { onboardingDiscoveryCopy } from "@/lib/i18n/onboarding-discovery";
import { starterSpaces } from "@/lib/onboarding-spaces";
import { trpc } from "@/utils/trpc";

export function OnboardingSpacePicks({ interests }: { interests: readonly string[] }) {
  const { t, language } = useI18n();
  const copy = onboardingDiscoveryCopy(language);
  const label = useInterestName();
  // Unmounting and reopening asks the authenticated directory again. Never
  // show yesterday's suggestions after a privacy change or a failed fetch.
  const spaces = useQuery(trpc.extras.listSpaces.queryOptions({ discoverableOnly: true }, { staleTime: 0, gcTime: 0 }));
  const picks = spaces.data?.items ? starterSpaces(spaces.data.items, interests, label, language) : [];
  return (
    <section aria-labelledby="onboarding-space-title" className="mt-6 border-t border-border pt-5">
      <h3 id="onboarding-space-title" className="flex items-center gap-2 text-base font-semibold">
        <Compass aria-hidden="true" size={18} /> {copy.spaces}
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">{copy.preview}</p>
      {spaces.isPending || spaces.fetchStatus === "fetching" ? (
        <p role="status" className="my-3 text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : spaces.isError || spaces.fetchStatus === "paused" ? (
        <p role="alert" className="my-3 text-sm text-muted-foreground">{t("extras.loadError")}{" "}
          <button type="button" className="min-h-11 px-2 font-semibold text-primary-text" onClick={() => void spaces.refetch()}>{t("common.tryAgain")}</button>
        </p>
      ) : picks.length ? (
        <ul className="mt-2 divide-y divide-border">
          {picks.map(space => (
            <li key={space.id}>
              <Link to="/spaces" search={{ space: space.id }}
                className="flex min-h-11 items-center gap-3 rounded-md py-2 text-foreground hover:bg-muted focus-visible:outline-ring">
                <section className="min-w-0 flex-1">
                  <strong dir="auto" className="block truncate text-sm">{space.name}</strong>
                  {space.description && <small dir="auto" className="line-clamp-2 text-muted-foreground">{space.description}</small>}
                </section>
                <ChevronRight size={16} aria-hidden="true" className="shrink-0 rtl:rotate-180" />
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 text-sm text-muted-foreground">{copy.empty}</p>}
      <Link to="/spaces" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-text hover:underline">{copy.browse}</Link>
    </section>
  );
}
