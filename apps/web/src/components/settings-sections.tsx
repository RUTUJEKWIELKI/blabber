import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Ban, Check, ChevronDown, Columns2, Compass, GalleryHorizontal, KeyRound, LayoutList, LoaderCircle, MapPin, Music2, Palette, Plus, Shield, SlidersHorizontal, Trash2, UserRound, Users, VolumeX, type LucideIcon } from "lucide-react";
import "./settings-sections.css";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ContentPreferenceSettings } from "./content-preference-settings";
import { DomainSettings } from "@/components/social/domain-proof";
import { ProfileEditorMedia } from "@/components/profile-editor-media";
import { FeedPreferencePanel } from "./feed-preferences";
import { previewFeedPreferences } from "@/lib/feed-preview";
import { InterestPicker } from "@/components/extras/interest-picker";
import { QuietSettingsSection } from "@/components/unique/quiet-settings";
import { inputCls, labelCls } from "@/components/extras/shared";
import type { Profile } from "@/components/profile-header";
import { authClient, getSessionCached } from "@/lib/auth-client";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { formatDateOnly } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

function Section({ title, description, children, icon: Icon, anchor }: {
  title: string; description?: string; children: React.ReactNode; icon: LucideIcon; anchor?: string;
}) {
  return (
    <section aria-label={title} className="settings-panel settings-detail-sheet">
      <header className="settings-detail-heading">
        <span className="settings-detail-symbol" aria-hidden="true"><Icon /></span>
        <hgroup>
          <h2 id={anchor} tabIndex={anchor ? -1 : undefined} className="v3-section-title">{title}</h2>
          {description && <p>{description}</p>}
        </hgroup>
      </header>
      <div className="settings-detail-body">{children}</div>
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
      <p className="settings-option-grid">
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant="ghost"
            className="settings-detail-option"
            aria-pressed={value === option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
            {option.label}
            {value === option.value && <Check className="settings-option-check" aria-hidden="true" />}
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
      className="settings-detail-switch"
    >
      {label}
      <span
        aria-hidden="true"
        className="settings-switch-track"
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
      <Section icon={UserRound} anchor="settings-profile-extras" title={t("settings.extrasTitle")} description={t("settings.extrasBody")}>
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
            <legend id="settings-profile-links" tabIndex={-1} className="settings-detail-label">{t("settings.profileLinks")}</legend>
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

          <fieldset className="settings-born-grid">
            <legend className="settings-detail-label">{t("social.birthdays")}</legend>
            <label className={labelCls}>{t("settings.birthdayDay")}
              <input type="number" min={1} max={31} disabled={disabled} value={birthdayDay} onChange={(e) => setBirthdayDay(e.target.value)} className={`${inputCls} min-w-0`} />
            </label>
            <label className={labelCls}>{t("settings.birthdayMonth")}
              <input type="number" min={1} max={12} disabled={disabled} value={birthdayMonth} onChange={(e) => setBirthdayMonth(e.target.value)} className={`${inputCls} min-w-0`} />
            </label>
          </fieldset>
          <fieldset className="settings-switch-list">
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
    // First load only: later invalidations must not overwrite edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.data?.layout]);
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
  const birthdayPrefs = useMutation(
    trpc.social.setBirthdayReminders.mutationOptions({ onSuccess: invalidate, onError: (e) => toast.error(tError(e)) }),
  );
  const disabled = !meta.data || save.isPending;
  const layouts = [
    { value: "classic", label: t("social.layoutClassic"), icon: <LayoutList aria-hidden="true" /> },
    { value: "compact", label: t("social.layoutCompact"), icon: <Columns2 aria-hidden="true" /> },
    { value: "gallery", label: t("social.layoutGallery"), icon: <GalleryHorizontal aria-hidden="true" /> },
  ];
  const themes = [
    { value: "", label: t("social.themeNone") },
    { value: "green", label: t("settings.profileAccent"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-primary" /> },
    { value: "clay", label: t("settings.accentClay"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-destructive/70" /> },
    { value: "ink", label: t("settings.accentInk"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-foreground" /> },
    { value: "paper", label: t("social.themePaper"), icon: <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-control-border bg-accent" /> },
  ];
  return (
    <Section icon={Palette} title={t("social.profile3Title")} description={t("social.profile3Body")}>
      <section className="@container min-w-0 space-y-5 [overflow-wrap:anywhere]">
        {meta.isError && (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {t("extras.loadError")}
            <Button type="button" size="sm" variant="outline" onClick={() => void meta.refetch()}>{t("common.tryAgain")}</Button>
          </p>
        )}
        <details className="settings-detail-fold settings-profile-style">
          <summary className="settings-detail-summary">
            <Palette aria-hidden="true" />
            <strong>{t("settingsPage.appearance")}<small className="settings-detail-note">
              {[layouts.find(choice => choice.value === layout)?.label, themes.find(choice => choice.value === colorTheme)?.label].filter(Boolean).join(" · ")}
            </small></strong>
            <ChevronDown className="settings-fold-arrow" aria-hidden="true" />
          </summary>
          <div className="settings-profile-style-options">
            <Choice
              label={t("social.profileLayout")}
              value={layout}
              options={layouts}
              disabled={disabled}
              onChange={setLayout}
            />
            <Choice
              label={t("social.colorTheme")}
              value={colorTheme}
              options={themes}
              disabled={disabled}
              onChange={setColorTheme}
            />
          </div>
        </details>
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
        <fieldset className="settings-switch-list">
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
        <section className="settings-hint-row">
          <Toggle
            label={t("social.birthdayReminders")}
            checked={Boolean(overview.data?.birthdayReminders)}
            disabled={!overview.data || birthdayPrefs.isPending}
            onChange={(v) => birthdayPrefs.mutate({ enabled: v })}
          />
          <p className="text-sm leading-5 text-muted-foreground">{t("social.birthdayRemindersHint")}</p>
        </section>
        <div id="settings-profile-domain" tabIndex={-1}><DomainSettings key={user.id} userId={user.id} data={meta.isError ? undefined : meta.data} /></div>
      </section>
    </Section>
  );
}

type SafetyPerson = { id: string; name: string; username?: string | null };
function PersonIdentity({ person }: { person: SafetyPerson }) {
  return <span className="settings-person-identity">
    <strong><bdi>{person.name}</bdi></strong>
    {person.username && <bdi dir="ltr">@{person.username}</bdi>}
  </span>;
}
function SafetyRoster({ anchor, title, action, empty, people, pending, icon: Icon, run }: {
  anchor: string; title: string; action: string; empty: string; people: SafetyPerson[]; pending: boolean;
  icon: LucideIcon; run: (id: string) => void;
}) {
  const { formatNumber } = useI18n();
  return <details className="settings-detail-fold">
    <summary id={anchor} className="settings-detail-summary">
      <Icon aria-hidden="true" /><strong>{title}</strong><span className="settings-detail-count">{formatNumber(people.length)}</span><ChevronDown className="settings-fold-arrow" aria-hidden="true" />
    </summary>
    {people.length === 0 ? <p className="settings-detail-note">{empty}</p> : <ul className="settings-person-list">
      {people.map(person => <li key={person.id}>
        <PersonIdentity person={person} />
        <Button type="button" size="sm" variant="outline" aria-label={`${action}: ${person.name}`} className="min-h-11" disabled={pending} onClick={() => run(person.id)}>{action}</Button>
      </li>)}
    </ul>}
  </details>;
}

export function SafetySection({ viewerId }: { viewerId: string }) {
  const { t, tError, formatNumber } = useI18n();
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
    <Section icon={Shield} title={t("settings.safetyTitle")} description={t("settings.safetyBody")}>
      <div className="settings-detail-stack">
        <div id="settings-safety-content" tabIndex={-1}><ContentPreferenceSettings key={viewerId} viewerId={viewerId} /></div>
        {state.isPending ? <p role="status" className="settings-detail-note">{t("settings.loadingSafety")}</p> : state.isError ? (
          <p role="alert" className="settings-detail-alert">{t("settings.couldNotLoadSafety")} <Button type="button" variant="outline" size="sm" onClick={() => void state.refetch()}>{t("common.tryAgain")}</Button></p>
        ) : <>
          <section aria-labelledby="settings-safety-requests" className="settings-detail-group">
            <h3 id="settings-safety-requests" tabIndex={-1} className="settings-detail-label"><Users aria-hidden="true" />{t("settings.followRequests")}
              <span className="settings-detail-count">{formatNumber(state.data.followRequests.length)}</span>
            </h3>
            {!state.data.followRequests.length ? <p className="settings-detail-note">{t("settings.noPendingRequests")}</p> : <ul className="settings-person-list">
              {state.data.followRequests.map((person: SafetyPerson) => <li key={person.id}>
                <PersonIdentity person={person} />
                <span className="settings-row-actions">
                  <Button type="button" size="sm" className="min-h-11" aria-label={`${t("settings.accept")}: ${person.name}`} disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: true })}>{t("settings.accept")}</Button>
                  <Button type="button" size="sm" className="min-h-11" variant="outline" aria-label={`${t("settings.reject")}: ${person.name}`} disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: false })}>{t("settings.reject")}</Button>
                </span>
              </li>)}
            </ul>}
          </section>
          <form className="settings-detail-group settings-edit-row" onSubmit={(e) => {e.preventDefault(); saveWords.mutate({ words: words.split(",").map(w => w.trim()).filter(Boolean) });}}>
            <label id="settings-safety-words" tabIndex={-1} className={labelCls}>{t("settings.mutedWords")}
              <textarea rows={2} value={words} onChange={(e) => setWords(e.target.value)} placeholder={t("settings.mutedWordsPlaceholder")} className={`${inputCls} min-h-16 resize-y py-2`} />
            </label>
            <Button type="submit" size="sm" className="min-h-11" disabled={saveWords.isPending}>{t("settings.saveMutedWords")}</Button>
          </form>
          <section className="settings-roster-list">
            <SafetyRoster anchor="settings-safety-muted" title={t("settings.mutedPeople")} empty={t("settings.nobodyMuted")} icon={VolumeX}
              people={state.data.muted} action={t("profile.unmute")} pending={unmute.isPending} run={id => unmute.mutate({userId:id})} />
            <SafetyRoster anchor="settings-safety-blocked" title={t("settings.blockedPeople")} empty={t("settings.nobodyBlocked")} icon={Ban}
              people={state.data.blocked} action={t("profile.unblock")} pending={unblock.isPending} run={id => unblock.mutate({userId:id})} />
          </section>
        </>}
      </div>
    </Section>
  );
}

export function AccountSection() {
  const { t, tError } = useI18n();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !currentPassword || newPassword.length < 12) return;
    setBusy(true);
    try {
      const result = await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
      if (result?.error) throw new Error(result.error.message ?? t("settings.failed"));
      toast.success(t("settings.passwordChanged"));
      setCurrentPassword(""); setNewPassword("");
    } catch (error) { toast.error(tError(error, "settings.couldNotChangePassword")); }
    finally { setBusy(false); }
  }
  return <Section icon={KeyRound} anchor="settings-account-password" title={t("settings.changePassword")} description={t("settings.passwordChangeRevokesTokens")}>
    <form onSubmit={changePassword} className="settings-password-form">
      <label className={labelCls}>{t("settings.currentPassword")}
        <input type="password" autoComplete="current-password" required value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} className={inputCls} />
      </label>
      <label className={labelCls}>{t("settings.newPassword")}
        <input type="password" autoComplete="new-password" required minLength={12} aria-describedby="settings-password-requirements" value={newPassword} onChange={e => setNewPassword(e.target.value)} className={inputCls} />
      </label>
      <p id="settings-password-requirements" className="settings-detail-note">{t("auth.passwordHint")}</p>
      <Button type="submit" className="min-h-11" disabled={busy || !currentPassword || newPassword.length < 12}>{busy ? t("common.saving") : t("settings.changePassword")}</Button>
    </form>
  </Section>;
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
    <Section icon={Activity} title={t("settings.statsTitle")} description={t("settings.statsBody")}>
      {stats.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("settings.loadingStats")}</p>
      : stats.isError ? <p role="alert" className="settings-detail-alert">{t("settings.couldNotLoadStats")} <Button type="button" size="sm" variant="outline" onClick={() => void stats.refetch()}>{t("common.tryAgain")}</Button></p>
      : !days.length ? <p className="settings-detail-note">{t("beta5.journalEmpty")}</p> : <>
        <ul className="settings-metric-strip">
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
          <figure className="settings-stats-chart">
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
      </>}
      <details className="settings-detail-fold settings-stats-history">
          <summary id="settings-stats-history" className="settings-detail-summary"><Activity aria-hidden="true" /><strong>{t("post.history")}</strong><ChevronDown className="settings-fold-arrow" aria-hidden="true" /></summary>
          {stats.isPending || stats.isError || !days.length ? <p className="settings-detail-note">{t(stats.isPending ? "settings.loadingStats" : stats.isError ? "settings.couldNotLoadStats" : "beta5.journalEmpty")}</p> : <table><caption className="sr-only">{t("settings.statsTitle")}</caption>
            <thead><tr><th scope="col">{t("beta5.journalDate")}</th>{metrics.map(metric => <th scope="col" key={metric.key}>{metric.label}</th>)}</tr></thead>
            <tbody>{days.map(day => <tr key={day.date}><th scope="row">{formatDateOnly(day.date, language)}</th>{metrics.map(metric => <td key={metric.key}>{formatNumber(day[metric.key])}</td>)}</tr>)}</tbody>
          </table>}
      </details>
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
    <Section icon={Compass} title={t("extras.discoverSettingsTitle")} description={t("extras.discoverSettingsBody")}>
      <div className="settings-detail-stack">
        <section className="settings-detail-group">
          <h3 id="settings-discover-interests" tabIndex={-1} className="settings-detail-label"><SlidersHorizontal aria-hidden="true" />{t("extras.interestsTitle")}</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("extras.interestsBody")}</p>
          <div className="mt-3"><InterestPicker /></div>
        </section>
        {profileQuery.isError && <p role="alert" className="settings-detail-alert">{t("extras.loadError")} <Button type="button" variant="outline" size="sm" onClick={() => void profileQuery.refetch()}>{t("common.tryAgain")}</Button></p>}
        <form className="settings-detail-group settings-edit-row" onSubmit={(e) => { e.preventDefault(); saveRegion.mutate({ region: region.trim() || undefined }); }}>
          <label id="settings-discover-region" tabIndex={-1} className={labelCls}><span className="settings-detail-label"><MapPin aria-hidden="true" />{t("extras.localRegionLabel")}</span>
            <input value={region} maxLength={80} disabled={!profileLoaded} onChange={(e) => setRegion(e.target.value)} placeholder={t("extras.localRegionPlaceholder")} className={inputCls} /></label>
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={saveRegion.isPending || !profileLoaded}>{t("extras.localRegionSave")}</Button>
        </form>
        <form className="settings-detail-group settings-edit-row" onSubmit={(e) => { e.preventDefault(); saveMusic.mutate({ text: musicStatus.trim() || undefined }); }}>
          <label id="settings-discover-music" tabIndex={-1} className={labelCls}><span className="settings-detail-label"><Music2 aria-hidden="true" />{t("extras.musicStatusLabel")}</span>
            <input value={musicStatus} maxLength={120} disabled={!profileLoaded} onChange={(e) => setMusicStatus(e.target.value)} placeholder={t("extras.musicStatusPlaceholder")} className={inputCls} /></label>
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={saveMusic.isPending || !profileLoaded}>{t("extras.musicStatusSave")}</Button>
        </form>
        {previewFeedPreferences() && <FeedPreferencePanel key={user.id} viewerId={user.id} />}
        <QuietSettingsSection />
      </div>
    </Section>
  );
}
