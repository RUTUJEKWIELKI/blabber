import { AccountKind } from "@/components/account-kind";
import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { Input } from "@blabber/ui/components/input";
import { Label } from "@blabber/ui/components/label";
import { Textarea } from "@blabber/ui/components/textarea";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowUpRight, ChartNoAxesColumn, CircleAlert, Compass, Palette, ShieldCheck, UserRound, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { AccountSecuritySection } from "@/components/account/account-section";
import { BotTokensSection } from "@/components/account/bot-tokens-section";
import { PasskeySection } from "@/components/account/passkey-section";
import { TrashSection } from "@/components/account/trash-section";
import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { WallpaperSettings } from "@/components/wallpaper-settings";
import SocialAppShell from "@/components/social-app-shell";
import { AccountSection, AppearanceSection, AuthorStatsSection, DiscoverySection, ProfileExtrasSection, SafetySection } from "@/components/settings-sections";
import { getSessionCached } from "@/lib/auth-client";
import { getFeedDensity, setFeedDensity, type FeedDensity } from "@/lib/preferences";
import { profileFormValues, shouldPrefillProfileForm, type ProfileFormValues } from "@/lib/profile-form";
import { isHttpUrl } from "@/lib/safe-url";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { optionalEnumParam } from "@/lib/search-params";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

const SETTINGS_SECTIONS = [
  "profile",
  "appearance",
  "discovery",
  "safety",
  "account",
  "activity",
] as const;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

const SETTINGS_ICONS = {
  profile: UserRound, appearance: Palette, discovery: Compass,
  safety: ShieldCheck, account: Settings2, activity: ChartNoAxesColumn,
};

const SETTINGS_SECTION_LABELS: Record<SettingsSection, MessageKey> = {
  profile: "nav.profile",
  appearance: "settingsPage.appearance",
  discovery: "extras.discoverSettingsTitle",
  safety: "settings.safetyTitle",
  account: "settings.accountTitle",
  activity: "settings.statsTitle",
};

export const Route = createFileRoute("/_auth/settings")({
  component: SettingsPage,
  // A12: each settings area is linkable (?section=safety) instead of
  // one giant scroll; unknown values degrade to the profile section.
  validateSearch: z.object({ section: optionalEnumParam(SETTINGS_SECTIONS) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.settings") }] }),
});

const GENDERS = ["Female", "Male", "Non-binary", "Other", "Prefer not to say"] as const;
const GENDER_LABEL_KEYS: Record<(typeof GENDERS)[number], MessageKey> = {
  Female: "auth.genderFemale",
  Male: "auth.genderMale",
  "Non-binary": "auth.genderNonBinary",
  Other: "auth.genderOther",
  "Prefer not to say": "auth.genderPreferNot",
};

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `validation.maxChars:${max}`)
    .transform((value) => value || null);

const settingsSchema = z.object({
  name: z.string().trim().min(2, "validation.nameMin").max(50, "validation.nameLong"),
  username: z
    .string()
    .trim()
    .refine((value) => value === "" || value.length >= 3, "validation.usernameMin")
    .refine((value) => value === "" || value.length <= 20, "validation.usernameMax")
    .refine(
      (value) => value === "" || /^[a-zA-Z0-9_]+$/.test(value),
      "validation.usernameChars",
    )
    .transform((value) => (value ? value.toLowerCase() : null)),
  bio: optionalText(160),
  isBusiness: z.boolean(),
  website: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || (isHttpUrl(value) && value.length <= 200),
      "validation.website",
    )
    .transform((value) => value || null),
  country: optionalText(60),
  city: optionalText(60),
  gender: z
    .string()
    .refine(
      (value) => value === "" || (GENDERS as readonly string[]).includes(value),
      "validation.gender",
    )
    .transform((value) => value || null),
  dateOfBirth: z
    .string()
    .refine(
      (value) => value === "" || !Number.isNaN(Date.parse(value)),
      "validation.dobValid",
    )
    .refine(
      (value) => value === "" || new Date(value) <= new Date(),
      "validation.dobFuture",
    ),
});

type FormValues = z.infer<typeof settingsSchema>;

/** Bio editor with the shared formatting toolbar and a live preview. */
function BioEditor({
  value,
  onChange,
  onBlur,
  disabled,
  hasErrors,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  disabled: boolean;
  hasErrors: boolean;
}) {
  const { t } = useI18n();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editor = useRichTextEditor({ value, onChange, textareaRef });
  const fullscreen = useFullscreen<HTMLDivElement>();
  return (
    <div
      ref={fullscreen.ref}
      className={`${fullscreen.className} ${fullscreen.isFullscreen ? "overflow-y-auto bg-card p-4" : ""}`}
    >
      <RichTextToolbar
        editor={editor}
        disabled={disabled}
        className="-ml-2"
        fullscreen={{ isFullscreen: fullscreen.isFullscreen, onToggle: () => void fullscreen.toggle() }}
      />
      <Textarea
        id="settings-bio"
        name="bio"
        ref={textareaRef}
        className="min-h-24 px-3 py-2 text-base placeholder:italic placeholder:opacity-60"
        placeholder={t("auth.bioPlaceholder")}
        maxLength={160}
        disabled={disabled}
        aria-invalid={hasErrors}
        aria-describedby={hasErrors ? "settings-bio-error" : undefined}
        value={value}
        onBlur={onBlur}
        onChange={(event) => editor.onValueChange(event.target.value)}
        onKeyDown={(event) => editor.handleKeyDown(event)}
      />
      {value.trim() && (
        <div className="mt-2 rounded-[12px] bg-muted/50 px-3 py-2 text-[15px] leading-[1.45]" aria-label={t("social.preview")}>
          <RichText content={value} mode="inline" />
        </div>
      )}
    </div>
  );
}

function SettingsPage() {
  const { t, tMessage, tError, formatNumber } = useI18n();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { session } = Route.useRouteContext();
  const { section: sectionParam } = Route.useSearch();
  const section: SettingsSection = sectionParam ?? "profile";
  const sectionNavigate = Route.useNavigate();
  const user = session.data!.user;
  const [density, setDensity] = useState<FeedDensity>(() => getFeedDensity());

  const updateProfile = useMutation(
    trpc.user.updateProfile.mutationOptions({
      onSuccess: async (saved) => {
        toast.success(t("settingsPage.profileUpdated"));
        // Refresh the cached owner profile with the server result so
        // the rest of the app shows the saved values immediately,
        // then invalidate everything else that embeds them.
        queryClient.setQueryData(trpc.user.profile.queryKey({ userId: user.id }), saved);
        await getSessionCached({ force: true });
        await queryClient.invalidateQueries();
        await router.invalidate();
        await navigate({ to: "/profile" });
      },
    }),
  );

  // The profile query is the source of truth for prefill. Session
  // additional fields can be missing/stale (username set via the API
  // after sign-in), which left Username empty here despite the
  // account having one — and saving would have cleared it.
  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId: user.id }));
  const profileLoaded = Boolean(profileQuery.data);
  const prefilledRef = useRef(false);
  const loadedValuesRef = useRef<ProfileFormValues | null>(null);

  const form = useForm({
    // First paint only; replaced by the profile DTO once it loads.
    defaultValues: profileFormValues(user) as FormValues,
    validators: { onBlur: settingsSchema, onSubmit: settingsSchema },
    onSubmit: async ({ value }) => {
      try {
        await updateProfile.mutateAsync({
          name: value.name.trim(),
          username: value.username?.trim() || null,
          bio: value.bio,
          isBusiness: value.isBusiness,
          website: value.website,
          country: value.country,
          city: value.city,
          gender: value.gender,
          dateOfBirth: value.dateOfBirth ? `${value.dateOfBirth}T12:00:00.000Z` : null,
        });
      } catch {
        // The mutation error is surfaced below the form.
      }
    },
  });

  useEffect(() => {
    if (!profileQuery.data) return;
    const values = profileFormValues(profileQuery.data);
    if (
      shouldPrefillProfileForm({
        alreadyPrefilled: prefilledRef.current,
        profileLoaded,
        formDirty: form.state.isDirty,
      })
    ) {
      form.reset(values as FormValues);
    }
    if (!prefilledRef.current) {
      prefilledRef.current = true;
      loadedValuesRef.current = values;
    }
    // Prefill once on first load; later invalidations must not
    // overwrite edits in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLoaded]);

  const renderField = (
    name: Exclude<keyof FormValues, "isBusiness">,
    label: string,
    options: {
      type?: string;
      placeholder?: string;
      autoComplete?: string;
      maxLength?: number;
      hint?: string;
    } = {},
  ) => (
    <form.Field name={name}>
      {(field) => {
        const hasErrors = field.state.meta.errors.length > 0;
        return (
          <div className="space-y-2">
            <Label htmlFor={`settings-${name}`}>{label}</Label>
            <Input
              id={`settings-${name}`}
              name={name}
              type={options.type}
              placeholder={options.placeholder}
              autoComplete={options.autoComplete}
              maxLength={options.maxLength}
              disabled={!profileLoaded}
              className="min-h-11 text-base placeholder:italic placeholder:opacity-60"
              aria-invalid={hasErrors}
              aria-describedby={hasErrors ? `settings-${name}-error` : undefined}
              value={String(field.state.value ?? "")}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            {options.hint && (
              <p className="text-sm text-muted-foreground">{options.hint}</p>
            )}
            {hasErrors && (
              <p id={`settings-${name}-error`} className="text-sm text-destructive" role="alert">
                {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
              </p>
            )}
          </div>
        );
      }}
    </form.Field>
  );

  return (
    <SocialAppShell activePage="profile">
      <section className="settings-layout">
        <h1 className="settings-heading v3-title">{t("nav.settings")}</h1>
        <nav
            className="settings-tabs"
            role="tablist"
            aria-label={t("settingsPage.sectionsLabel")}
            onKeyDown={(event) => {
              const keys = ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"];
              if (!keys.includes(event.key)) return;
              event.preventDefault();
              const index = SETTINGS_SECTIONS.indexOf(section);
              const next =
                event.key === "Home"
                  ? SETTINGS_SECTIONS[0]
                  : event.key === "End"
                    ? SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1]
                    : SETTINGS_SECTIONS[
                        (index + (["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1) + SETTINGS_SECTIONS.length) %
                          SETTINGS_SECTIONS.length
                      ];
              void sectionNavigate({ search: { section: next }, replace: true });
              document.getElementById(`settings-tab-${next}`)?.focus();
            }}
          >
            {SETTINGS_SECTIONS.map((id) => {
              const Icon = SETTINGS_ICONS[id];
              return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`settings-tab-${id}`}
                aria-selected={section === id}
                aria-controls={`settings-panel-${id}`}
                onClick={() =>
                  void sectionNavigate({ search: { section: id }, replace: true })
                }
                tabIndex={section === id ? 0 : -1}
                className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-control px-3 text-left text-sm font-medium text-muted-foreground hover:bg-muted aria-selected:bg-accent aria-selected:font-semibold aria-selected:text-primary-text"
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {t(SETTINGS_SECTION_LABELS[id])}
              </button>
              );
            })}
          </nav>

        <div
          role="tabpanel"
          id="settings-panel-profile"
          aria-labelledby="settings-tab-profile"
          hidden={section !== "profile"}
        >
        <form
          noValidate
          className="mt-6 space-y-5 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5 sm:p-6"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <header>
            <h2 className="v3-section-title">{t("settingsPage.title")}</h2>
            <p className="v3-subtitle">{t("settingsPage.subtitle")}</p>
          </header>
          {!profileLoaded && !profileQuery.isError && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("design.loadingProfile")}
            </p>
          )}
          {profileQuery.isError && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
              <p>{t("profilePage.countsError")}</p>
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-medium" onClick={() => void profileQuery.refetch()}>
                {t("common.tryAgain")}
              </Button>
            </div>
          )}
          <form.Field name="isBusiness">
            {field => <AccountKind business={field.state.value} onChange={field.handleChange} disabled={!profileLoaded} />}
          </form.Field>
          {renderField("name", t("common.name"), { autoComplete: "name", placeholder: t("auth.namePlaceholder") })}
          {renderField("username", t("common.username"), {
            autoComplete: "username",
            placeholder: t("auth.usernamePlaceholder"),
            maxLength: 20,
            hint: t("auth.usernameHint"),
          })}

          <form.Field name="bio">
            {(field) => {
              const hasErrors = field.state.meta.errors.length > 0;
              return (
                <div className="space-y-2">
                  <Label htmlFor="settings-bio">{t("common.bio")}</Label>
                  <BioEditor
                    value={String(field.state.value ?? "")}
                    onChange={(value) => field.handleChange(value)}
                    onBlur={field.handleBlur}
                    disabled={!profileLoaded}
                    hasErrors={hasErrors}
                  />
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-muted-foreground">{t("auth.bioHint")}</p>
                    <p className="text-xs tabular-nums text-muted-foreground" aria-hidden="true">
                      {formatNumber(String(field.state.value ?? "").length)}/{formatNumber(160)}
                    </p>
                  </div>
                  {hasErrors && (
                    <p id="settings-bio-error" className="text-sm text-destructive" role="alert">
                      {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                    </p>
                  )}
                </div>
              );
            }}
          </form.Field>

          {renderField("website", t("common.website"), {
            type: "url",
            autoComplete: "url",
            placeholder: "https://example.com",
          })}

          <div className="grid gap-5 sm:grid-cols-2">
            {renderField("country", t("common.country"), {
              autoComplete: "country-name",
              placeholder: t("auth.countryPlaceholder"),
              maxLength: 60,
            })}
            {renderField("city", t("common.city"), {
              autoComplete: "address-level2",
              placeholder: t("auth.cityPlaceholder"),
              maxLength: 60,
            })}
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <form.Field name="gender">
              {(field) => {
                const hasErrors = field.state.meta.errors.length > 0;
                return (
                  <div className="space-y-2">
                    <Label htmlFor="settings-gender">{t("common.gender")}</Label>
                    <Select
                      id="settings-gender"
                      name="gender"
                      className="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-base outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none disabled:opacity-60"
                      disabled={!profileLoaded}
                      aria-invalid={hasErrors}
                      aria-describedby={hasErrors ? "settings-gender-error" : undefined}
                      value={String(field.state.value ?? "")}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                    >
                      <option value="">{t("auth.genderPreferNot")}</option>
                      {GENDERS.map((gender) => (
                        <option key={gender} value={gender}>
                          {t(GENDER_LABEL_KEYS[gender])}
                        </option>
                      ))}
                    </Select>
                    {hasErrors && (
                      <p id="settings-gender-error" className="text-sm text-destructive" role="alert">
                        {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                      </p>
                    )}
                  </div>
                );
              }}
            </form.Field>
            {renderField("dateOfBirth", t("common.dateOfBirth"), { type: "date" })}
          </div>

          {updateProfile.isError && (
            <div
              className="flex gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              role="alert"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>{tError(updateProfile.error)}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
            <form.Subscribe selector={(state) => [state.isSubmitting, state.isDirty] as const}>
              {([isSubmitting, isDirty]) => (
                <>
                  <Button
                    type="submit"
                    className="min-h-11 px-5 rounded-full font-semibold"
                    disabled={!profileLoaded || isSubmitting || updateProfile.isPending}
                  >
                    {isSubmitting || updateProfile.isPending ? t("common.saving") : t("settingsPage.saveChanges")}
                  </Button>
                  <Button
                    variant="ghost"
                    className="min-h-11 rounded-full font-semibold"
                    type="button"
                    disabled={!isDirty || isSubmitting || updateProfile.isPending}
                    onClick={() => {
                      // Cancel discards edits back to the loaded
                      // profile values (leaving is the back link).
                      if (loadedValuesRef.current) form.reset(loadedValuesRef.current as FormValues);
                    }}
                  >
                    {t("common.cancel")}
                  </Button>
                </>
              )}
            </form.Subscribe>
          </div>
        </form>

        <ProfileExtrasSection user={user} />
        </div>
        <div
          role="tabpanel"
          id="settings-panel-appearance"
          aria-labelledby="settings-tab-appearance"
          hidden={section !== "appearance"}
        >
        <WallpaperSettings />
        <section
          aria-labelledby="appearance-title"
          className="mt-6 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5 sm:p-6"
        >
          <h2 id="appearance-title" className="v3-section-title">
            {t("settingsPage.feedDensity")}
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {t("settingsPage.densityBody")}
          </p>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={t("settingsPage.feedDensity")}>
            {(
              [
                { value: "comfortable", label: t("settingsPage.densityComfortable") },
                { value: "compact", label: t("settingsPage.densityCompact") },
              ] as const
            ).map((option) => (
              <Button
                key={option.value}
                type="button"
                variant={density === option.value ? "default" : "outline"}
                className="min-h-11 rounded-full font-semibold"
                aria-pressed={density === option.value}
                onClick={() => {
                  setDensity(option.value);
                  setFeedDensity(option.value);
                  toast.success(t("settingsPage.densityToast", { label: option.label.toLocaleLowerCase() }));
                }}
              >
                {option.label}
              </Button>
            ))}
          </div>

        </section>
        <AppearanceSection />
        </div>
        <div
          role="tabpanel"
          id="settings-panel-discovery"
          aria-labelledby="settings-tab-discovery"
          hidden={section !== "discovery"}
        >
          <DiscoverySection user={user} />
        </div>
        <div
          role="tabpanel"
          id="settings-panel-safety"
          aria-labelledby="settings-tab-safety"
          hidden={section !== "safety"}
        >
          <SafetySection />
        </div>
        <div
          role="tabpanel"
          id="settings-panel-account"
          aria-labelledby="settings-tab-account"
          hidden={section !== "account"}
        >
          <Link
            to="/developers"
            className="flex min-h-11 items-center gap-3 rounded-2xl border border-border bg-card p-4 font-semibold shadow-(--shadow-card) hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Settings2 aria-hidden="true" className="size-5 shrink-0 text-primary-text" />
            {t("nav.developers")}
            <ArrowUpRight aria-hidden="true" className="ml-auto size-5 shrink-0 text-muted-foreground" />
          </Link>
          <AccountSection />
          <AccountSecuritySection user={user} />
          <PasskeySection />
          {section === "account" && (
            <BotTokensSection ownerId={user.id} isPrivate={profileQuery.data?.isPrivate} />
          )}
          <TrashSection />
        </div>
        <div
          role="tabpanel"
          id="settings-panel-activity"
          aria-labelledby="settings-tab-activity"
          hidden={section !== "activity"}
        >
          <AuthorStatsSection />
        </div>
      </section>
    </SocialAppShell>
  );
}
