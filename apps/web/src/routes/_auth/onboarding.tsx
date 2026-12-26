import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { AccentPresets } from "@/components/accent-presets";
import { PreferenceLanguageSelect } from "@/components/preference-language-select";
import { BrandWordmark } from "@/components/brand-wordmark";
import { RichText } from "@/components/rich-text";
import { OnboardingSpacePicks } from "@/components/onboarding-space-picks";
import { isQuietActive, quietPrefsFromServer, setQuietPrefs, useQuiet } from "@/components/unique/quiet";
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
import { onboardingDiscoveryCopy } from "@/lib/i18n/onboarding-discovery";
import { cachedViewer } from "@/lib/viewer-cache";
import type { PersonSummary } from "@/lib/person";
import {
  getAccent,
  getAccountScope,
  getFeedTab,
  setFeedTab,
  syncAccountScope,
  getLanguage,
  setAccent,
  type AccentPreference,
} from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { nativeDmEnabled, nativeProductionBuild, nativeProductionDmEnabled, nativeDevicePath } from "@/lib/e2ee/native-dm-config";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { PrivateMessagingSetup } from "@/components/chat/private-messaging-setup";
import { NativeOnboardingDevice } from "@/components/chat/native-onboarding-device";
import { managedSecurePilot, pilotHomeserver, SECURE_INBOX_PATH } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";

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
  const { t, tError, formatNumber, language } = useI18n();
  const copy = onboardingDiscoveryCopy(language);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const interestName = useInterestName();
  const { theme, setTheme } = useTheme();

  const [step, setStep] = useState(() => getOnboardingState(user.id).step);
  const [firstFeed, setFirstFeed] = useState<"following" | "for-you" | null>(null);
  const quiet = useQuiet();
  const localQuiet = getAccountScope() === user.id && quiet.active && quiet.prefs.quietNoRecommendations;
  const policy = useQuery(trpc.unique.prefs.queryOptions(undefined, {
    enabled: step >= 2 && !localQuiet, staleTime: 0, gcTime: 0,
  }));
  const policyFresh = Boolean(policy.isSuccess && policy.fetchStatus === "idle" && typeof policy.data?.quietEnabled === "boolean");
  const remoteQuiet = policyFresh && policy.data && isQuietActive(quietPrefsFromServer(policy.data)) && policy.data.quietNoRecommendations;
  const quietNoRecs = Boolean(localQuiet || remoteQuiet);
  const allowDiscovery = policyFresh && !quietNoRecs;
  const visibleFeed = quietNoRecs ? "following" : firstFeed ?? (getAccountScope() === user.id ? getFeedTab() : "for-you");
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
    { enabled: step === 2 && allowDiscovery, staleTime: 0, gcTime: 0 },
  ));

  // Preferences (applied immediately, like Settings)
  const [accent, setAccentState] = useState<AccentPreference>(() => getAccent());

  const maxInterests = catalog.data?.max ?? 16;
  const currentInterests = selected ?? [];

  function goTo(next: number) {
    const clamped = Math.min(Math.max(next, 0), ONBOARDING_STEPS.length - 1);
    setStep(clamped);
    setOnboardingState(user.id, { status: "pending", step: clamped });
  }

  function finish(status: "done" | "dismissed", secure: boolean | "native" | "production-account" | "production-device" = false) {
    if (cachedViewer(queryClient) !== user.id) return;
    if (remoteQuiet && policy.data) {
      syncAccountScope(user.id);
      setQuietPrefs(quietPrefsFromServer(policy.data), user.id);
    }
    if (status === "done" && firstFeed && allowDiscovery) {
      syncAccountScope(user.id);
      setFeedTab(firstFeed);
      // Returning readers may have a cached tab; keep their filters and sort.
      const key = ["home-selection", user.id];
      const prior = queryClient.getQueryData<Record<string, unknown>>(key);
      if (prior) queryClient.setQueryData(key, { ...prior, tab: firstFeed });
    }
    setOnboardingState(user.id, { status, step });
    if (status === "done") toast.success(t("design.onboardingSaved"));
    // A real navigation is required for the scoped crypto/WASM CSP.
    if (secure === "production-account" && nativeProductionDmEnabled()) void navigate({to:"/settings", search:{section:"account"}, hash:"settings-account-e2ee"});
    else if (secure === "production-device" && nativeProductionDmEnabled()) window.location.assign(nativeDevicePath);
    else if (secure === "native" && !nativeProductionBuild && nativeDmEnabled()) window.location.assign(nativeDevicePath);
    else if (secure === true && managedSecurePilot && pilotHomeserver()) window.location.assign(SECURE_INBOX_PATH);
    else void navigate({ to: "/home" });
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
          if (cachedViewer(queryClient) !== user.id) return;
          await Promise.all([
            queryClient.invalidateQueries(trpc.unique.myInterests2.queryFilter()),
            // A cached Home created before registration/setup must not mask
            // the newly chosen topics. Fetch when the reader opens Home.
            queryClient.invalidateQueries({ queryKey: trpc.post.list.pathKey(), refetchType: "none" }),
          ]);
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

          {step === 2 && allowDiscovery && (
            suggestions.isPending || suggestions.fetchStatus !== "idle" ? (
              <PeopleSkeleton />
            ) : suggestions.isError ? (
              <p className="text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
            ) : !suggestions.data?.length ? (
              <EmptyState
                illustration="people"
                title={t("shell.noSuggestions")}
                action={<Link to="/search" search={{ tab: "people" }}
                  className="inline-flex min-h-11 items-center rounded-full px-4 font-semibold text-primary-text hover:bg-muted">{t("nav.search")}</Link>}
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

          {step === 2 && (quietNoRecs
            ? <p className="text-sm text-muted-foreground">{t("unique.quietNoRecommendations")}</p>
            : allowDiscovery ? <OnboardingSpacePicks interests={mine.data?.slugs ?? []} />
            : policy.isError || policy.fetchStatus === "paused" ? <p role="alert" className="text-sm text-muted-foreground">
              {t("extras.loadError")} <button type="button" className="min-h-11 px-2 font-semibold text-primary-text" onClick={() => void policy.refetch()}>{t("common.tryAgain")}</button>
            </p> : <PeopleSkeleton />)}

          {step === 3 && (
            <section className="@container min-w-0 space-y-6 wrap-anywhere">
              <fieldset className="grid min-w-0 gap-2">
                <legend className="mb-1 text-sm font-semibold">{copy.feed}</legend>
                {(["for-you", "following"] as const).map(tab => (
                  <label key={tab} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 py-2 has-checked:border-primary has-checked:bg-primary/5">
                    <input type="radio" name="onboarding-first-feed" value={tab} disabled={!allowDiscovery}
                      checked={visibleFeed === tab} onChange={() => setFirstFeed(tab)} className="size-4 shrink-0 accent-primary" />
                    <strong className="text-sm font-semibold">{t(tab === "for-you" ? "home.forYou" : "home.followingTab")}</strong>
                  </label>
                ))}
                <p className="text-sm leading-5 text-muted-foreground">{quietNoRecs ? t("unique.quietNoRecommendations")
                  : visibleFeed === "following" ? t("home.followingHint") : copy.discover}</p>
              </fieldset>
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
              {nativeProductionDmEnabled() && <PrivateMessagingSetup ownerId={user.id} placement="onboarding" disabled={busy} onOpenSettings={()=>finish("done","production-account")} onOpenDevice={()=>finish("done","production-device")} optional={<section className="space-y-2 rounded-xl border border-border bg-card p-4">
                <h3 className="font-semibold">{nativeDmAccountCopy(language).title}</h3>
                <p className="text-sm leading-5 text-muted-foreground">{nativeDmAccountCopy(language).scope}</p>
                <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => finish("done", "production-account")}>{nativeDmAccountCopy(language).setup}</Button>
              </section>}/>}
              {!nativeProductionBuild && nativeDmEnabled() && <NativeOnboardingDevice ownerId={user.id} busy={busy} onSetup={() => finish("done", "native")} />}
              {managedSecurePilot && pilotHomeserver() && <section className="space-y-2 rounded-xl border border-border bg-card p-4">
                <h3 className="font-semibold">{secureInboxCopy(language).title}</h3>
                <p className="text-sm leading-5 text-muted-foreground">{secureRecoveryCopy(language).contentBoundary}</p>
                <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => finish("done", true)}>
                  {secureRecoveryCopy(language).setup}
                </Button>
              </section>}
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
          className={`min-h-11 rounded-full bg-foreground text-background font-semibold hover:bg-foreground/90 active:bg-foreground/90 sm:ms-auto ${step > 0 ? "max-sm:col-span-2" : ""}`}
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
