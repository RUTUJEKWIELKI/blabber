import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Columns2, Download, GalleryHorizontal, KeyRound, LayoutList, LoaderCircle, MonitorSmartphone, Plus, Shield, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ProfileEditorMedia } from "@/components/profile-editor-media";
import { InterestPicker } from "@/components/extras/interest-picker";
import { QuietSettingsSection } from "@/components/unique/quiet-settings";
import { inputCls, labelCls } from "@/components/extras/shared";
import type { Profile } from "@/components/profile-header";
import { authClient, getSessionCached } from "@/lib/auth-client";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { formatDateOnly, formatDateTime, formatDeviceName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="settings-panel">
      <header className="border-b border-border pb-4">
        <h2 className="v3-section-title">{title}</h2>
        {description && <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>}
      </header>
      <div className="mt-5">{children}</div>
    </section>
  );
}
function Choice<T extends string>({
  label, value, options, onChange, disabled,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; icon?: React.ReactNode }>;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <p className={`grid gap-1 rounded-2xl bg-muted p-1 ${options.length === 3 ? "grid-cols-1 @xs:grid-cols-3" : "grid-cols-2 @lg:grid-cols-5"}`}>
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant="ghost"
            className="min-w-0 rounded-xl px-2 py-2 text-muted-foreground hover:bg-card/70 aria-pressed:border-border aria-pressed:bg-card aria-pressed:text-primary-text aria-pressed:shadow-sm"
            aria-pressed={value === option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
            {option.label}
          </Button>
        ))}
      </p>
    </fieldset>
  );
}

function Toggle({
  label, checked, onChange, disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 py-3 text-left text-sm font-medium [overflow-wrap:anywhere] hover:text-primary-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60"
    >
      {label}
      <span
        aria-hidden="true"
        className="flex h-6 w-11 shrink-0 items-center rounded-full bg-muted-foreground p-1 after:size-4 after:rounded-full after:bg-white after:transition-transform after:duration-(--duration-fast) group-aria-checked:bg-ring group-aria-checked:after:translate-x-5 motion-reduce:after:transition-none"
      />
    </button>
  );
}

export { AppearanceSection } from "./appearance-section";

export function ProfileExtrasSection({ user }: { user: { id: string; name: string } }) {
  const { t, tError, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId: user.id }));
  const profile = profileQuery.data as Profile | undefined;
  const [bannerStyle, setBannerStyle] = useState("green");
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState<"avatar" | "banner" | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [links, setLinks] = useState<Array<{ label: string; url: string }>>([{ label: "", url: "" }]);
  const [birthdayDay, setBirthdayDay] = useState("");
  const [birthdayMonth, setBirthdayMonth] = useState("");
  const [showBirthday, setShowBirthday] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const extrasPrefilledRef = useRef(false);
  useEffect(() => {
    if (!profile || extrasPrefilledRef.current) return;
    extrasPrefilledRef.current = true;
    setBannerStyle(profile.bannerStyle ?? "green");
    setBannerUrl(profile.bannerUrl ?? null);
    setAvatarUrl(profile.image ?? null);
    setStatusText(profile.statusText ?? "");
    setLinks(profile.profileLinks?.length ? profile.profileLinks : [{ label: "", url: "" }]);
    setBirthdayDay(profile.birthdayDay ? String(profile.birthdayDay) : "");
    setBirthdayMonth(profile.birthdayMonth ? String(profile.birthdayMonth) : "");
    setShowBirthday(Boolean(profile.showBirthday));
    setIsPrivate(Boolean(profile.isPrivate));
    // First load only: refetches/invalidations must not overwrite edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);
  const save = useMutation(trpc.user.updateProfile.mutationOptions({}));
  async function handleUpload(file: File, purpose: "avatar" | "banner") {
    if (uploading || saving) return;
    setUploading(purpose);
    try {
      const publicUrl = await uploadImage(file, purpose);
      if (purpose === "avatar") setAvatarUrl(publicUrl);
      else setBannerUrl(publicUrl);
    } catch (error) {
      const key = uploadErrorKey(error);
      toast.error(key ? t(key) : tError(error));
    } finally {
      setUploading(null);
    }
  }
  async function saveAll() {
    if (saving || uploading || !profile) return;
    setSaving(true);
    try {
      await save.mutateAsync({
        bannerStyle, bannerUrl, statusText: statusText.trim() || null,
        profileLinks: links.filter((l) => l.label.trim() && l.url.trim()),
        birthdayDay: birthdayDay ? Number(birthdayDay) : null,
        birthdayMonth: birthdayMonth ? Number(birthdayMonth) : null,
        showBirthday, isPrivate,
      });
    } catch (error) {
      toast.error(tError(error));
      setSaving(false);
      return;
    }
    // updateProfile does not accept an avatar; User.image goes through
    // better-auth's updateUser, the same account record the session reads.
    if (avatarUrl && avatarUrl !== (profile?.image ?? null)) {
      try {
        const result: any = await authClient.updateUser({ image: avatarUrl });
        if (result?.error) throw new Error(result.error.message);
        await getSessionCached({ force: true });
      } catch {
        toast.error(t("upload.avatarSaveFailed"));
        await queryClient.invalidateQueries();
        setSaving(false);
        return;
      }
    }
    toast.success(t("settings.extrasSaved"));
    await queryClient.invalidateQueries();
    setSaving(false);
  }
  const disabled = !profile || saving;
  const draft = {
    name: profile?.name ?? user.name,
    username: profile?.username ?? null,
    bannerStyle, bannerUrl, image: avatarUrl, statusText,
    profileLinks: links, isPrivate,
    birthday: showBirthday && birthdayDay && birthdayMonth
      ? { day: Number(birthdayDay), month: Number(birthdayMonth) }
      : null,
  };
  return (
    <>
      <Section title={t("settings.extrasTitle")} description={t("settings.extrasBody")}>
        <section className="@container min-w-0 space-y-5 [overflow-wrap:anywhere]">
          {profile ? (
            <ProfileEditorMedia
              draft={draft}
              disabled={disabled}
              uploading={uploading}
              onFile={handleUpload}
              onRemoveBanner={() => setBannerUrl(null)}
              onSelectStyle={setBannerStyle}
            />
          ) : profileQuery.isError ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
              {t("extras.loadError")}
              <Button type="button" size="sm" variant="outline" onClick={() => void profileQuery.refetch()}>{t("common.tryAgain")}</Button>
            </p>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">{t("design.loadingProfile")}</p>
          )}

          <label className={labelCls}>
            {t("settings.statusText")}
            <small aria-hidden="true" className="float-right text-xs font-normal tabular-nums text-muted-foreground">{formatNumber(statusText.length)}/{formatNumber(80)}</small>
            <input
              value={statusText}
              maxLength={80}
              disabled={disabled}
              onChange={(e) => setStatusText(e.target.value)}
              placeholder={t("settings.statusPlaceholder")}
              className={`${inputCls} min-w-0`}
            />
          </label>

          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-2 text-sm font-medium">{t("settings.profileLinks")}</legend>
            <ol className="min-w-0 space-y-3">
              {links.map((link, index) => (
                <li key={index} className="flex min-w-0 items-start gap-2">
                  <fieldset className="grid min-w-0 flex-1 gap-1 @md:grid-cols-3 @md:gap-2">
                    <input
                      aria-label={t("settings.linkLabelN", { count: index + 1 })}
                      value={link.label}
                      maxLength={30}
                      disabled={disabled}
                      placeholder={t("settings.label")}
                      onChange={(e) => setLinks(links.map((l, i) => i === index ? { ...l, label: e.target.value } : l))}
                      className={`${inputCls} min-w-0`}
                    />
                    <input
                      aria-label={t("settings.linkUrlN", { count: index + 1 })}
                      value={link.url}
                      inputMode="url"
                      autoCapitalize="none"
                      spellCheck={false}
                      disabled={disabled}
                      placeholder="https://example.com"
                      onChange={(e) => setLinks(links.map((l, i) => i === index ? { ...l, url: e.target.value } : l))}
                      className={`${inputCls} min-w-0 @md:col-span-2`}
                    />
                  </fieldset>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="mt-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    disabled={disabled || (links.length === 1 && !link.label && !link.url)}
                    aria-label={`${t("common.delete")}: ${t("settings.linkLabelN", { count: index + 1 })}`}
                    onClick={() => setLinks(links.length === 1 ? [{ label: "", url: "" }] : links.filter((_, i) => i !== index))}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ol>
            {links.length < 3 && (
              <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setLinks([...links, { label: "", url: "" }])}>
                <Plus aria-hidden="true" /> {t("settings.addLink")}
              </Button>
            )}
          </fieldset>

          <fieldset className="grid min-w-0 grid-cols-2 items-end gap-3 border-t border-border pt-5">
            <label className={labelCls}>{t("settings.birthdayDay")}
              <input type="number" min={1} max={31} disabled={disabled} value={birthdayDay} onChange={(e) => setBirthdayDay(e.target.value)} className={`${inputCls} min-w-0`} />
            </label>
            <label className={labelCls}>{t("settings.birthdayMonth")}
              <input type="number" min={1} max={12} disabled={disabled} value={birthdayMonth} onChange={(e) => setBirthdayMonth(e.target.value)} className={`${inputCls} min-w-0`} />
            </label>
          </fieldset>
          <fieldset className="min-w-0 divide-y divide-border">
            <Toggle label={t("settings.showBirthday")} checked={showBirthday} disabled={disabled} onChange={setShowBirthday} />
            <Toggle label={t("settings.privateAccount")} checked={isPrivate} disabled={disabled} onChange={setIsPrivate} />
          </fieldset>
          <footer className="flex justify-end border-t border-border pt-4">
            <Button type="button" className="w-full @sm:w-auto" disabled={disabled || uploading !== null} onClick={() => void saveAll()}>
              {saving && <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
              {saving ? t("common.saving") : t("settings.saveExtras")}
            </Button>
          </footer>
        </section>
      </Section>
      <Profile3Settings user={user} />
    </>
  );
}
/** Profile 3.0 settings (Etap 3): layout, about, music, featured media,
 *  theme, pronouns, section toggles, domain verification, birthday
 *  reminders. Rendered inside ProfileExtrasSection. */
export function Profile3Settings({ user }: { user: { id: string } }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const meta = useQuery(trpc.social.profileMeta.queryOptions({ userId: user.id }));
  const overview = useQuery(trpc.social.friendsOverview.queryOptions());
  const [layout, setLayout] = useState("classic");
  const [aboutMe, setAboutMe] = useState("");
  const [favoriteMusic, setFavoriteMusic] = useState("");
  const [featuredMedia, setFeaturedMedia] = useState("");
  const [colorTheme, setColorTheme] = useState("");
  const [pronouns, setPronouns] = useState("");
  const [interestsSection, setInterestsSection] = useState(true);
  const [guestbookEnabled, setGuestbookEnabled] = useState(true);
  const [domain, setDomain] = useState("");
  const [domainInfo, setDomainInfo] = useState<{ txtName: string; txtValue: string; metaTag: string } | null>(null);
  const metaPrefilledRef = useRef(false);
  useEffect(() => {
    if (!meta.data || metaPrefilledRef.current) return;
    metaPrefilledRef.current = true;
    setLayout(meta.data.layout);
    setAboutMe(meta.data.aboutMe ?? "");
    setFavoriteMusic(meta.data.favoriteMusic ?? "");
    setFeaturedMedia(meta.data.featuredMedia.join("\n"));
    setColorTheme(meta.data.colorTheme ?? "");
    setPronouns(meta.data.pronouns ?? "");
    setInterestsSection(meta.data.interestsSection);
    setGuestbookEnabled(meta.data.guestbookEnabled);
    setDomain(meta.data.pendingDomain ?? "");
    // First load only: later invalidations must not overwrite edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.data?.layout, meta.data?.pendingDomain]);
  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };
  const save = useMutation(
    trpc.social.updateProfileMeta.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.profile3Saved"));
        await invalidate();
      },
      onError: (e) => toast.error(tError(e)),
    }),
  );
  const domainStart = useMutation(
    trpc.social.domainStart.mutationOptions({
      onSuccess: async (result) => {
        setDomainInfo(result);
        await invalidate();
      },
      onError: (e) => toast.error(tError(e)),
    }),
  );
  const domainVerify = useMutation(
    trpc.social.domainVerify.mutationOptions({
      onSuccess: async (result) => {
        toast[result.verified ? "success" : "info"](
          result.verified ? t("social.domainVerified") : t("social.domainNotVerifiedYet"),
        );
        await invalidate();
      },
      onError: (e) => toast.error(tError(e)),
    }),
  );
  const domainRemove = useMutation(
    trpc.social.domainRemove.mutationOptions({
      onSuccess: async () => {
        setDomain("");
        setDomainInfo(null);
        await invalidate();
      },
      onError: (e) => toast.error(tError(e)),
    }),
  );
  const birthdayPrefs = useMutation(
    trpc.social.setBirthdayReminders.mutationOptions({ onSuccess: invalidate, onError: (e) => toast.error(tError(e)) }),
  );
  const disabled = !meta.data || save.isPending;
  // Always identify the host these records were issued for, not the
  // editable input, which may already contain another domain.
  const recordHost = domainInfo?.txtName ?? meta.data?.pendingDomain;
  return (
    <Section title={t("social.profile3Title")} description={t("social.profile3Body")}>
      <section className="@container min-w-0 space-y-5 [overflow-wrap:anywhere]">
        {meta.isError && (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {t("extras.loadError")}
            <Button type="button" size="sm" variant="outline" onClick={() => void meta.refetch()}>{t("common.tryAgain")}</Button>
          </p>
        )}
        <Choice
          label={t("social.profileLayout")}
          value={layout}
          options={[
            { value: "classic", label: t("social.layoutClassic"), icon: <LayoutList aria-hidden="true" /> },
            { value: "compact", label: t("social.layoutCompact"), icon: <Columns2 aria-hidden="true" /> },
            { value: "gallery", label: t("social.layoutGallery"), icon: <GalleryHorizontal aria-hidden="true" /> },
          ]}
          disabled={disabled}
          onChange={setLayout}
        />
        <Choice
          label={t("social.colorTheme")}
          value={colorTheme}
          options={[
            { value: "", label: t("social.themeNone") },
            { value: "green", label: t("settings.profileAccent"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-primary" /> },
            { value: "clay", label: t("settings.accentClay"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-destructive/70" /> },
            { value: "ink", label: t("settings.accentInk"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-foreground" /> },
            { value: "paper", label: t("social.themePaper"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-control-border bg-accent" /> },
          ]}
          disabled={disabled}
          onChange={setColorTheme}
        />
        <label className={labelCls}>
          {t("social.aboutMe")}
          <textarea value={aboutMe} maxLength={1000} rows={4} disabled={disabled} onChange={(e) => setAboutMe(e.target.value)} placeholder={t("social.aboutMePlaceholder")} className={`${inputCls} min-h-24 min-w-0 resize-y py-2`} />
        </label>
        <fieldset className="grid min-w-0 gap-4 @lg:grid-cols-2">
          <label className={labelCls}>
            {t("social.favoriteMusic")}
            <input value={favoriteMusic} maxLength={200} disabled={disabled} onChange={(e) => setFavoriteMusic(e.target.value)} placeholder={t("social.favoriteMusicPlaceholder")} className={`${inputCls} min-w-0`} />
          </label>
          <label className={labelCls}>
            {t("social.pronouns")}
            <input value={pronouns} maxLength={40} disabled={disabled} onChange={(e) => setPronouns(e.target.value)} placeholder={t("social.pronounsPlaceholder")} className={`${inputCls} min-w-0`} />
          </label>
        </fieldset>
        <label className={labelCls}>
          {t("social.featuredMedia")}
          <textarea value={featuredMedia} rows={3} disabled={disabled} onChange={(e) => setFeaturedMedia(e.target.value)} placeholder="https://example.com/photo.jpg" className={`${inputCls} min-h-20 min-w-0 resize-y py-2`} />
          <small className="mt-1 block text-xs font-normal text-muted-foreground">{t("social.featuredMediaHint")}</small>
        </label>
        <fieldset className="min-w-0 divide-y divide-border">
          <Toggle label={t("social.interestsSection")} checked={interestsSection} disabled={disabled} onChange={setInterestsSection} />
          <Toggle label={t("social.guestbook")} checked={guestbookEnabled} disabled={disabled} onChange={setGuestbookEnabled} />
        </fieldset>
        <footer className="flex justify-end border-t border-border pt-4">
          <Button
            type="button"
            className="w-full @sm:w-auto"
            disabled={disabled}
            onClick={() =>
              save.mutate({
                layout: layout as "classic" | "compact" | "gallery",
                aboutMe: aboutMe.trim() || null,
                favoriteMusic: favoriteMusic.trim() || null,
                featuredMedia: featuredMedia.split("\n").map((url) => url.trim()).filter(Boolean).slice(0, 6),
                colorTheme: (colorTheme || null) as "green" | "clay" | "ink" | "paper" | null,
                pronouns: pronouns.trim() || null,
                interestsSection,
                guestbookEnabled,
              })
            }
          >
            {save.isPending && <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
            {save.isPending ? t("common.saving") : t("social.profile3Save")}
          </Button>
        </footer>
        <section className="border-t border-border pt-2">
          <Toggle
            label={t("social.birthdayReminders")}
            checked={Boolean(overview.data?.birthdayReminders)}
            disabled={!overview.data || birthdayPrefs.isPending}
            onChange={(v) => birthdayPrefs.mutate({ enabled: v })}
          />
          <p className="text-sm leading-5 text-muted-foreground">{t("social.birthdayRemindersHint")}</p>
        </section>
        <section aria-labelledby="profile-domain-title" className="space-y-4 border-t border-border pt-5">
          <header className="space-y-1">
            <h3 id="profile-domain-title" className="text-base font-semibold">{t("social.domainTitle")}</h3>
            <p className="text-sm leading-6 text-muted-foreground">{t("social.domainBody")}</p>
          </header>
          {meta.data?.domainVerified && meta.data.domain && (
            <p className="text-sm font-medium text-primary-text">{t("social.domainVerifiedAs", { domain: meta.data.domain })}</p>
          )}
          <section className="grid min-w-0 items-end gap-2 @lg:grid-cols-[1fr_auto]">
            <label className={labelCls}>
              {t("social.domainLabel")}
              <input
                dir="ltr"
                value={domain}
                maxLength={253}
                disabled={!meta.data}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="example.com"
                className={`${inputCls} min-w-0`}
              />
            </label>
            <Button type="button" size="sm" variant="outline" disabled={!domain.trim() || domainStart.isPending} onClick={() => domainStart.mutate({ domain: domain.trim() })}>
              {t("social.domainStart")}
            </Button>
          </section>
          {recordHost && (domainInfo || meta.data?.domainToken) && (
            <section className="min-w-0 space-y-3 rounded-xl border border-border bg-muted/50 p-4 text-sm">
              <h4 className="font-semibold"><bdi dir="ltr" translate="no">{recordHost}</bdi></h4>
              <p className="leading-5 text-muted-foreground">{t("social.domainInstructions")}</p>
              <dl className="grid min-w-0 gap-1.5">
                <dt className="font-medium">{t("social.domainTxtRecord")}</dt>
                <dd className="rounded-lg border border-border bg-card p-3">
                  <code dir="ltr" translate="no" className="block font-mono text-xs leading-5 break-all select-all">
                    {domainInfo?.txtValue ?? `incommon-verify=${meta.data!.domainToken}`}
                  </code>
                </dd>
                <dt className="mt-2 font-medium">{t("social.domainMetaTag")}</dt>
                <dd className="rounded-lg border border-border bg-card p-3">
                  <code dir="ltr" translate="no" className="block font-mono text-xs leading-5 wrap-anywhere select-all">
                    {domainInfo?.metaTag ?? `<meta name="incommon-verify" content="${meta.data!.domainToken}">`}
                  </code>
                </dd>
              </dl>
            </section>
          )}
          {(domainInfo || meta.data?.pendingDomain || meta.data?.domainToken) && (
            <footer className="flex flex-wrap items-center gap-2">
              {(domainInfo || meta.data?.domainToken) && (
                <Button type="button" size="sm" disabled={domainVerify.isPending} onClick={() => domainVerify.mutate()}>
                  {domainVerify.isPending ? t("common.loading") : t("social.domainVerify")}
                </Button>
              )}
              {(meta.data?.pendingDomain || domainInfo) && (
                <Button type="button" size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={domainRemove.isPending} onClick={() => domainRemove.mutate()}>
                  {t("common.delete")}
                </Button>
              )}
            </footer>
          )}
        </section>
      </section>
    </Section>
  );
}

export function SafetySection() {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const state = useQuery(trpc.safety.state.queryOptions());
  const [words, setWords] = useState("");
  const wordsPrefilledRef = useRef(false);
  useEffect(() => {
    if (!state.data || wordsPrefilledRef.current) return;
    wordsPrefilledRef.current = true;
    setWords(state.data.mutedWords.join(", "));
  }, [state.data]);
  const invalidate = async () => { await queryClient.invalidateQueries(); };
  const saveWords = useMutation(trpc.safety.setMutedWords.mutationOptions({ onSuccess: async () => { toast.success(t("settings.mutedWordsSaved")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const respond = useMutation(trpc.safety.respondFollowRequest.mutationOptions({ onSuccess: async (r) => { toast.success(r.accepted ? t("settings.followAccepted") : t("settings.followRejected")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const unmute = useMutation(trpc.safety.toggleMute.mutationOptions({ onSuccess: invalidate, onError: (e) => toast.error(tError(e)) }));
  const unblock = useMutation(trpc.safety.toggleBlock.mutationOptions({ onSuccess: invalidate, onError: (e) => toast.error(tError(e)) }));
  return (
    <Section title={t("settings.safetyTitle")} description={t("settings.safetyBody")}>
      {state.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("settings.loadingSafety")}</p> : state.isError ? <p role="alert" className="text-sm text-destructive">{t("settings.couldNotLoadSafety")}</p> : (
        <div className="settings-groups space-y-6">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Shield className="size-4 text-primary-text" aria-hidden="true" /> {t("settings.followRequests")}</h3>
            {!state.data.followRequests.length ? <p className="mt-2 text-sm text-muted-foreground">{t("settings.noPendingRequests")}</p> : (
              <ul className="mt-2 divide-y divide-border">{state.data.followRequests.map((person: any) => (
                <li key={person.id} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 basis-full text-sm wrap-anywhere sm:flex-1"><span className="font-semibold">{person.name}</span>{person.username && <span className="break-all text-muted-foreground"> @{person.username}</span>}</span>
                  <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: true })}>{t("settings.accept")}</Button>
                  <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: false })}>{t("settings.reject")}</Button></li>
              ))}</ul>)}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); saveWords.mutate({ words: words.split(",").map((w) => w.trim()).filter(Boolean) }); }}>
            <label className="block text-sm font-medium">{t("settings.mutedWords")}
              <input value={words} disabled={!state.data} onChange={(e) => setWords(e.target.value)} placeholder={t("settings.mutedWordsPlaceholder")} className="mt-2 min-h-11 w-full rounded-control border border-input bg-card px-3 text-base disabled:opacity-60" /></label>
            <Button type="submit" size="sm" className="mt-2 min-h-11 rounded-full font-semibold" disabled={saveWords.isPending}>{t("settings.saveMutedWords")}</Button>
          </form>
          <div className="grid gap-6 sm:grid-cols-2">
            <div><h3 className="text-sm font-semibold">{t("settings.mutedPeople")}</h3>
              {!state.data.muted.length ? <p className="mt-2 text-sm text-muted-foreground">{t("settings.nobodyMuted")}</p> : <ul className="mt-2 space-y-1">{state.data.muted.map((person: any) => <li key={person.id} className="flex items-center gap-2 text-sm"><span className="min-w-0 flex-1 truncate">{person.name}</span><Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={unmute.isPending} onClick={() => unmute.mutate({ userId: person.id })}>{t("profile.unmute")}</Button></li>)}</ul>}</div>
            <div><h3 className="text-sm font-semibold">{t("settings.blockedPeople")}</h3>
              {!state.data.blocked.length ? <p className="mt-2 text-sm text-muted-foreground">{t("settings.nobodyBlocked")}</p> : <ul className="mt-2 space-y-1">{state.data.blocked.map((person: any) => <li key={person.id} className="flex items-center gap-2 text-sm"><span className="min-w-0 flex-1 truncate">{person.name}</span><Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={unblock.isPending} onClick={() => unblock.mutate({ userId: person.id })}>{t("profile.unblock")}</Button></li>)}</ul>}</div>
          </div>
        </div>
      )}
    </Section>
  );
}

export function AccountSection() {
  const { t, tError, language } = useI18n();
  const [sessions, setSessions] = useState<any[] | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const exportQuery = useQuery({ ...trpc.safety.exportData.queryOptions(), enabled: false });
  async function loadSessions() {
    setBusy(true);
    try {
      const result: any = await (authClient as any).listSessions();
      setSessions(result?.data ?? []);
    } catch { toast.error(t("settings.couldNotLoadSessions")); } finally { setBusy(false); }
  }
  async function revokeOthers() {
    setBusy(true);
    try {
      const result: any = await (authClient as any).revokeOtherSessions();
      if (result?.error) throw new Error(result.error.message ?? t("settings.failed"));
      toast.success(t("settings.otherSessionsOut"));
      await loadSessions();
    } catch (error) { toast.error(tError(error, "settings.couldNotSignOutOthers")); } finally { setBusy(false); }
  }
  async function changePassword(event: React.FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      const result: any = await (authClient as any).changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
      if (result?.error) throw new Error(result.error.message ?? t("settings.failed"));
      toast.success(t("settings.passwordChanged"));
      setCurrentPassword(""); setNewPassword("");
    } catch (error) { toast.error(tError(error, "settings.couldNotChangePassword")); } finally { setBusy(false); }
  }
  async function downloadExport() {
    const result = await exportQuery.refetch();
    if (!result.data) { toast.error(t("settings.couldNotExport")); return; }
    const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "incommon-my-data.json"; a.click();
    URL.revokeObjectURL(url);
    toast.success(t("settings.exportDownloaded"));
  }
  return (
    <Section title={t("settings.accountTitle")} description={t("settings.accountBody")}>
      <div className="settings-groups space-y-6">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><MonitorSmartphone className="size-4 text-primary-text" aria-hidden="true" /> {t("settings.activeSessions")}</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={busy} onClick={() => void loadSessions()}>{t("settings.showSessions")}</Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={busy} onClick={() => void revokeOthers()}>{t("settings.signOutOthers")}</Button>
          </div>
          {sessions && (sessions.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t("settings.noSessions")}</p> : (
            <ul className="mt-2 divide-y divide-border">{sessions.map((session: any) => (
              <li key={session.id ?? session.token} className="py-2 text-sm"><span className="font-medium">{formatDeviceName(session.userAgent, language)}</span><span className="block text-muted-foreground">{t("settings.expires", { date: session.expiresAt ? formatDateTime(session.expiresAt, language) : t("common.unknown") })}</span></li>
            ))}</ul>))}
        </div>
        <form onSubmit={(e) => void changePassword(e)} className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4 text-primary-text" aria-hidden="true" /> {t("settings.changePassword")}</h3>
          <label className="block text-sm font-medium">{t("settings.currentPassword")}<input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="mt-2 min-h-11 w-full rounded-control border border-input bg-card px-3 text-base" /></label>
          <label className="block text-sm font-medium">{t("settings.newPassword")}<input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-2 min-h-11 w-full rounded-control border border-input bg-card px-3 text-base" /></label>
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={busy || !currentPassword || newPassword.length < 8}>{t("settings.changePassword")}</Button>
        </form>
        <div>
          <h3 className="text-sm font-semibold">{t("settings.exportTitle")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t("settings.exportBody")}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11 rounded-full font-semibold" disabled={exportQuery.isFetching} onClick={() => void downloadExport()}><Download className="size-4" aria-hidden="true" /> {exportQuery.isFetching ? t("settings.preparing") : t("settings.downloadExport")}</Button>
        </div>
      </div>
    </Section>
  );
}

export function AuthorStatsSection() {
  const { t, language, formatNumber } = useI18n();
  const stats = useQuery(trpc.safety.authorStats.queryOptions());
  const days = stats.data ?? [];
  const metrics = [
    { key: "posts", label: t("profile.tabsPosts"), color: "fill-primary" },
    { key: "likes", label: t("profile.tabsLikes"), color: "fill-primary/50" },
    { key: "followers", label: t("settings.statsNewFollowers"), color: "fill-muted-foreground" },
  ] as const;
  const max = Math.max(1, ...days.flatMap(day => metrics.map(({ key }) => day[key])));
  const totals = days.reduce((sum, day) => ({
    posts: sum.posts + day.posts,
    likes: sum.likes + day.likes,
    followers: sum.followers + day.followers,
  }), { posts: 0, likes: 0, followers: 0 });
  const counts = (values: typeof totals) => ({
    posts: t("count.posts", { count: values.posts }),
    likes: t("count.likes", { count: values.likes }),
    followers: t("count.followers", { count: values.followers }),
  });
  const dayLabels = days.map(day => t("settings.statsDayLabel", {
    date: formatDateOnly(day.date, language), ...counts(day),
  }));
  const firstDay = days[0]?.date;
  const lastDay = days.at(-1)?.date;
  return (
    <Section title={t("settings.statsTitle")} description={t("settings.statsBody")}>
      {stats.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("settings.loadingStats")}</p>
      : stats.isError ? <p role="alert" className="text-sm text-destructive">{t("settings.couldNotLoadStats")}</p>
      : <>
        <ul className="mb-5 flex flex-wrap gap-x-8 gap-y-3">
          {metrics.map(({ key, label, color }) => (
            <li key={key} className="text-sm text-muted-foreground">
              <svg aria-hidden="true" viewBox="0 0 10 10" className={`mr-2 inline size-2.5 ${color}`}>
                <circle cx="5" cy="5" r="5" />
              </svg>
              {label}
              <strong className="block text-xl font-semibold text-foreground tabular-nums">{formatNumber(totals[key])}</strong>
            </li>
          ))}
        </ul>
        {firstDay && lastDay && (
          <figure>
            <svg
              role="img"
              aria-label={t("settings.statsChartLabel", counts(totals))}
              viewBox={`0 0 ${days.length * 20} 100`}
              preserveAspectRatio="none"
              className="h-36 w-full border-b border-border"
            >
              {[0, 25, 50, 75].map(y => (
                <line key={y} x1="0" x2="100%" y1={y} y2={y} className="stroke-border-light" vectorEffect="non-scaling-stroke" />
              ))}
              {days.map((day, index) => (
                <g key={day.date}>
                  <title>{dayLabels[index]}</title>
                  {metrics.map(({ key, color }, offset) => {
                    const height = 100 * day[key] / max;
                    return <rect key={key} x={index * 20 + offset * 5 + 3} y={100 - height} width="4" height={height} rx="1" className={color} />;
                  })}
                </g>
              ))}
            </svg>
            <figcaption className="mt-2 flex justify-between gap-2 text-xs text-muted-foreground">
              <time dateTime={firstDay}>{formatDateOnly(firstDay, language)}</time>
              <time dateTime={lastDay}>{formatDateOnly(lastDay, language)}</time>
            </figcaption>
          </figure>
        )}
        <ul className="sr-only">{days.map((day, index) => <li key={day.date}>{dayLabels[index]}</li>)}</ul>
      </>}
    </Section>
  );
}

export function DiscoverySection({ user }: { user: { id: string } }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [region, setRegion] = useState("");
  const [musicStatus, setMusicStatus] = useState("");
  // Prefill with the stored values: an empty-looking form whose save
  // clears the existing region/music status is a data-loss trap.
  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId: user.id }));
  const profileLoaded = Boolean(profileQuery.data);
  useEffect(() => {
    if (!profileQuery.data) return;
    setRegion(profileQuery.data.region ?? "");
    setMusicStatus(profileQuery.data.musicStatus ?? "");
    // Only the first load prefills; later invalidations must not
    // overwrite what the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLoaded]);
  const invalidate = async () => { await queryClient.invalidateQueries(); };
  const saveRegion = useMutation(trpc.extras.setRegion.mutationOptions({
    onSuccess: async () => { toast.success(t("extras.localRegionSaved")); await invalidate(); },
    onError: (e) => toast.error(tError(e)),
  }));
  const saveMusic = useMutation(trpc.extras.setMusicStatus.mutationOptions({
    onSuccess: async () => { toast.success(t("extras.musicStatusSaved")); await invalidate(); },
    onError: (e) => toast.error(tError(e)),
  }));
  return (
    <Section title={t("extras.discoverSettingsTitle")} description={t("extras.discoverSettingsBody")}>
      <div className="settings-groups space-y-6">
        <div>
          <h3 className="text-sm font-semibold">{t("extras.interestsTitle")}</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("extras.interestsBody")}</p>
          <div className="mt-3"><InterestPicker /></div>
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); saveRegion.mutate({ region: region.trim() || undefined }); }}>
          <label className={`${labelCls} min-w-[min(12rem,100%)] flex-1`}>{t("extras.localRegionLabel")}
            <input value={region} maxLength={80} disabled={!profileLoaded} onChange={(e) => setRegion(e.target.value)} placeholder={t("extras.localRegionPlaceholder")} className={inputCls} /></label>
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={saveRegion.isPending || !profileLoaded}>{t("extras.localRegionSave")}</Button>
        </form>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); saveMusic.mutate({ text: musicStatus.trim() || undefined }); }}>
          <label className={`${labelCls} min-w-[min(12rem,100%)] flex-1`}>{t("extras.musicStatusLabel")}
            <input value={musicStatus} maxLength={120} disabled={!profileLoaded} onChange={(e) => setMusicStatus(e.target.value)} placeholder={t("extras.musicStatusPlaceholder")} className={inputCls} /></label>
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={saveMusic.isPending || !profileLoaded}>{t("extras.musicStatusSave")}</Button>
        </form>
        <QuietSettingsSection />
      </div>
    </Section>
  );
}
