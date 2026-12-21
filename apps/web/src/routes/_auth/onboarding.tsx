import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { AccentPresets } from "@/components/accent-presets";
import { PreferenceLanguageSelect } from "@/components/preference-language-select";
import { BrandWordmark } from "@/components/brand-wordmark";
import { RichText } from "@/components/rich-text";
import { EmptyState } from "@/components/empty-state";
import { chipCls, inputCls, labelCls, useInterestName } from "@/components/extras/shared";
import { FollowButton } from "@/components/follow-button";
import { PeopleSkeleton } from "@/components/skeletons";
import { useTheme } from "@/components/theme-provider";
import { UserAvatar } from "@/components/user-avatar";
import {
  getOnboardingState,
  ONBOARDING_STEPS,
  setOnboardingState,
} from "@/lib/design-v3";
import { translate, useI18n } from "@/lib/i18n";
import type { PersonSummary } from "@/lib/person";
import {
  getAccent,
  getLanguage,
  setAccent,
  type AccentPreference,
} from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/onboarding")({
  component: OnboardingPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "design.onboardingTitle") }] }),
});

/**
 * Onboarding (Design v3): interests (Common Ground), profile, people to
 * follow, language/theme. Every step is skippable, progress is saved to
 * localStorage, and finishing or dismissing writes the flag the shell
 * checks before ever redirecting here again.
 */
function OnboardingPage() {
  const { t, tError, formatNumber } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const interestName = useInterestName();
  const { theme, setTheme } = useTheme();

  const [step, setStep] = useState(() => getOnboardingState().step);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) {
      // Navigation lives below the form. Bring keyboard and touch users to the
      // new heading rather than leaving them at the foot of the next step.
      titleRef.current?.focus();
      previousStep.current = step;
    }
  }, [step]);

  // Interests
  const catalog = useQuery(trpc.unique.interestCatalog2.queryOptions());
  const mine = useQuery(trpc.unique.myInterests2.queryOptions());
  const [selected, setSelected] = useState<string[] | null>(null);
  useEffect(() => {
    if (mine.data && selected === null) setSelected(mine.data.slugs);
  }, [mine.data, selected]);
  const saveInterests = useMutation(trpc.unique.setMyInterests2.mutationOptions({}));

  // Profile
  const [name, setName] = useState(user.name ?? "");
  const [bio, setBio] = useState(user.bio ?? "");
  const saveProfile = useMutation(trpc.user.updateProfile.mutationOptions({}));

  // People
  // Do not fetch a popularity list while the new user is still choosing
  // interests. Recheck access every time the People step opens.
  const suggestions = useQuery(trpc.user.suggestions.queryOptions(
    { basis: "interests", limit: 6 },
    { enabled: step === 2, staleTime: 0, gcTime: 0 },
  ));

  // Preferences (applied immediately, like Settings)
  const [accent, setAccentState] = useState<AccentPreference>(() => getAccent());

  const maxInterests = catalog.data?.max ?? 16;
  const currentInterests = selected ?? [];

  function goTo(next: number) {
    const clamped = Math.min(Math.max(next, 0), ONBOARDING_STEPS.length - 1);
    setStep(clamped);
    setOnboardingState({ status: "pending", step: clamped });
  }

  function finish(status: "done" | "dismissed") {
    setOnboardingState({ status, step });
    if (status === "done") toast.success(t("design.onboardingSaved"));
    void navigate({ to: "/home" });
  }

  async function continueFromStep() {
    setBusy(true);
    try {
      if (step === 0 && selected !== null) {
        const before = mine.data?.slugs ?? [];
        const dirty =
          selected.length !== before.length || selected.some((slug) => !before.includes(slug));
        if (dirty) {
          await saveInterests.mutateAsync({ slugs: selected });
          await queryClient.invalidateQueries(trpc.unique.myInterests2.queryFilter());
        }
      }
      if (step === 1) {
        const trimmedName = name.trim();
        if (trimmedName.length < 2) {
          // Silently skipping would drop the bio edit too and look saved.
          toast.error(t("validation.nameMin"));
          setBusy(false);
          return;
        }
        if (trimmedName !== user.name || bio !== (user.bio ?? "")) {
          await saveProfile.mutateAsync({ name: trimmedName, bio: bio.trim() || null });
        }
      }
    } catch (error) {
      toast.error(tError(error));
      setBusy(false);
      return;
    }
    setBusy(false);
    if (step >= ONBOARDING_STEPS.length - 1) finish("done");
    else goTo(step + 1);
  }

  const stepTitles = [
    t("design.onboardingInterests"),
    t("design.onboardingProfile"),
    t("design.onboardingPeople"),
    t("design.onboardingPreferences"),
  ];
  const stepBodies = [
    t("design.onboardingInterestsBody"),
    t("design.onboardingProfileBody"),
    t("design.onboardingPeopleBody"),
    t("design.onboardingPreferencesBody"),
  ];

  const choiceCls = (active: boolean) =>
    `${chipCls} ${active ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground hover:text-foreground"}`;

  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <span className="text-2xl text-foreground">
          <BrandWordmark />
        </span>
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 text-muted-foreground rounded-full font-semibold"
          disabled={busy}
          onClick={() => finish("dismissed")}
        >
          {t("design.onboardingSkipAll")}
        </Button>
      </div>

      <h1 className="mt-5 sm:mt-8 text-[21px] leading-7 font-[650] tracking-[-0.01em]">{t("design.onboardingTitle")}</h1>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t("design.onboardingSubtitle")}</p>

      <div className="mt-5 sm:mt-7">
        <p className="text-sm font-medium text-muted-foreground" aria-live="polite">
          {t("design.onboardingStep", { current: formatNumber(step + 1), total: formatNumber(ONBOARDING_STEPS.length) })}
        </p>
        <div
          role="progressbar"
          aria-label={t("design.onboardingProgress")}
          aria-valuemin={1}
          aria-valuemax={ONBOARDING_STEPS.length}
          aria-valuenow={step + 1}
          className="mt-2 flex gap-1.5"
        >
          {ONBOARDING_STEPS.map((id, index) => (
            <span
              key={id}
              aria-hidden="true"
              className={`h-1.5 flex-1 rounded-full ${index <= step ? "bg-primary" : "bg-border"}`}
            />
          ))}
        </div>
      </div>

      <section aria-labelledby="onboarding-step-title" className="mt-5 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5 sm:p-7" key={step}>
        <h2 id="onboarding-step-title" ref={titleRef} tabIndex={-1} className="scroll-mt-4 rounded-sm focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring text-[21px] leading-7 font-[650] tracking-[-0.01em]">
          {stepTitles[step]}
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{stepBodies[step]}</p>

        <div className="mt-6">
          {step === 0 && (
            catalog.isPending || mine.isPending ? (
              <PeopleSkeleton />
            ) : catalog.isError || mine.isError ? (
              <p className="text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
            ) : (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t("extras.interestsTitle")}>
                {(catalog.data?.all ?? []).map((slug) => {
                  const active = currentInterests.includes(slug);
                  return (
                    <button
                      key={slug}
                      type="button"
                      aria-pressed={active}
                      disabled={busy || (!active && currentInterests.length >= maxInterests)}
                      onClick={() =>
                        setSelected((previous) => {
                          const list = previous ?? [];
                          return list.includes(slug)
                            ? list.filter((item) => item !== slug)
                            : [...list, slug];
                        })
                      }
                      className={`${choiceCls(active)} disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {interestName(slug)}
                    </button>
                  );
                })}
              </div>
            )
          )}

          {step === 1 && (
            <div className="space-y-4">
              <label className={labelCls}>
                {t("common.name")}
                <input
                  value={name}
                  maxLength={50}
                  onChange={(event) => setName(event.target.value)}
                  className={inputCls}
                  autoComplete="name"
                />
              </label>
              <label className={labelCls}>
                {t("common.bio")}
                <textarea
                  value={bio}
                  maxLength={160}
                  rows={3}
                  onChange={(event) => setBio(event.target.value)}
                  className={`${inputCls} py-2`}
                />
              </label>
            </div>
          )}

          {step === 2 && (
            suggestions.isPending || suggestions.fetchStatus !== "idle" ? (
              <PeopleSkeleton />
            ) : suggestions.isError ? (
              <p className="text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
            ) : !suggestions.data?.length ? (
              <EmptyState
                illustration="people"
                title={t("shell.noSuggestions")}
              />
            ) : (
              <ul className="divide-y divide-border">
                {(suggestions.data as unknown as PersonSummary[]).map((person) => (
                  <li key={person.id} className="flex min-w-0 items-center gap-3 py-3">
                    <UserAvatar name={person.name} image={person.image} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{person.name}</span>
                      {person.username && (
                        <span className="block truncate text-sm text-muted-foreground">
                          @{person.username}
                        </span>
                      )}
                      {person.bio && (
                        <span className="mt-0.5 line-clamp-2 block text-sm text-muted-foreground">
                          <RichText content={person.bio} mode="snippet" />
                        </span>
                      )}
                    </span>
                    <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />
                  </li>
                ))}
              </ul>
            )
          )}

          {step === 3 && (
            <section className="@container min-w-0 space-y-6 wrap-anywhere">
              <section className="grid min-w-0 gap-2">
                <label htmlFor="onboarding-language" className={labelCls}>{t("settings.language")}</label>
                <PreferenceLanguageSelect id="onboarding-language" />
              </section>
              <div>
                <p className="text-sm font-medium">{t("design.onboardingTheme")}</p>
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("design.onboardingTheme")}>
                  {(
                    [
                      ["light", t("common.themeLight")],
                      ["dark", t("common.themeDark")],
                      ["system", t("common.themeSystem")],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={theme === value}
                      onClick={() => setTheme(value)}
                      className={choiceCls(theme === value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <section className="space-y-2">
                <p className="text-sm font-medium">{t("settings.accent")}</p>
                <AccentPresets
                  value={accent}
                  onChange={value => {
                    setAccentState(value);
                    setAccent(value);
                  }}
                />
              </section>
            </section>
          )}
        </div>
      </section>

      <div className="mt-5 grid grid-cols-2 items-stretch gap-2 sm:flex sm:flex-wrap sm:items-center">
        {step > 0 && (
          <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={busy} onClick={() => goTo(step - 1)}>
            {t("design.onboardingBack")}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 text-muted-foreground rounded-full font-semibold"
          disabled={busy}
          onClick={() => (step >= ONBOARDING_STEPS.length - 1 ? finish("dismissed") : goTo(step + 1))}
        >
          {t("design.onboardingSkip")}
        </Button>
        <Button
          type="button"
          className={`min-h-11 rounded-full font-semibold sm:ms-auto ${step > 0 ? "max-sm:col-span-2" : ""}`}
          disabled={busy}
          onClick={() => void continueFromStep()}
        >
          {busy
            ? t("common.saving")
            : step >= ONBOARDING_STEPS.length - 1
              ? t("design.onboardingFinish")
              : t("design.onboardingNext")}
        </Button>
      </div>
    </main>
  );
}
