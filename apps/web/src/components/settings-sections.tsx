import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, KeyRound, MonitorSmartphone, Shield } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ImageUploadButton } from "@/components/image-upload-button";
import { InterestPicker } from "@/components/extras/interest-picker";
import { QuietSettingsSection } from "@/components/unique/quiet-settings";
import { inputCls, labelCls } from "@/components/extras/shared";
import { BANNER_STYLES, ProfileHeader, type Profile } from "@/components/profile-header";
import { UserAvatar } from "@/components/user-avatar";
import { authClient } from "@/lib/auth-client";
import { uploadErrorKey, uploadImage, type UploadPurpose } from "@/lib/upload";
import {
  accentPresetForHex, getAccent, getContrast, getLanguage, getReduceMotion, getSoundNotifications, getTextSize, getTimeFormat,
  setAccent, setContrast, setLanguage, setReduceMotion, setSoundNotifications, setTextSize, setTimeFormat,
  type AccentPreference,
} from "@/lib/preferences";
import { formatDate, formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mt-6 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5 sm:p-6">
      <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{title}</h2>
      {description && <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map((option) => (
          <Button key={option.value} type="button" size="sm" variant={value === option.value ? "default" : "outline"} className="min-h-11 rounded-full font-semibold" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</Button>
        ))}
      </span>
    </div>
  );
}
function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <span className="text-sm font-medium">{label}</span>
      <Button type="button" size="sm" variant={checked ? "default" : "outline"} className="min-h-11 rounded-full font-semibold" aria-pressed={checked} onClick={() => onChange(!checked)}>{checked ? t("common.on") : t("common.off")}</Button>
    </div>
  );
}

export function AppearanceSection() {
  const { t, tError } = useI18n();
  const [, force] = useState(0);
  const refresh = () => force((n) => n + 1);
  // One accent source of truth: a custom accent saved in Personalize
  // (synced theme.primary) overrides the preset below, so the choice
  // shown here must reflect it ("Custom") instead of claiming Blue
  // while buttons are turquoise. Picking a preset clears the synced
  // custom colour on the server too, so it cannot come back on
  // refresh.
  const personalizationQuery = useQuery({
    ...trpc.beta5.personalization.queryOptions(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const queryClient = useQueryClient();
  const clearCustomAccent = useMutation(
    trpc.beta5.personalizationSave.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(tError(error as never)),
    }),
  );
  const syncedPrimary = personalizationQuery.data?.theme.primary;
  const syncedPreset = accentPresetForHex(syncedPrimary);
  const accentValue: AccentPreference | "custom" = syncedPrimary
    ? (syncedPreset ?? "custom")
    : getAccent();
  const chooseAccent = (value: AccentPreference | "custom") => {
    if (value === "custom") return; // indicator only; edit it in Personalize
    setAccent(value);
    refresh();
    const remote = personalizationQuery.data;
    if (remote?.theme.primary) {
      clearCustomAccent.mutate({
        theme: { ...remote.theme, primary: undefined },
        autoTheme: remote.autoTheme,
        lightStartMin: remote.lightStartMin,
        darkStartMin: remote.darkStartMin,
        sidebar: { order: remote.sidebar.order ?? [], hidden: remote.sidebar.hidden ?? [] },
        defaultPage: remote.defaultPage as never,
        hiddenModules: remote.hiddenModules as never,
        shortcuts: remote.shortcuts,
      });
    }
  };
  return (
    <Section title={t("settings.a11yTitle")} description={t("settings.a11yBody")}>
      <Choice label={t("settings.contrast")} value={getContrast()} options={[{ value: "normal", label: t("settings.contrastNormal") }, { value: "high", label: t("settings.contrastHigh") }]} onChange={(v) => { setContrast(v); refresh(); }} />
      <Choice label={t("settings.textSize")} value={getTextSize()} options={[{ value: "s", label: t("settings.textSizeS") }, { value: "m", label: t("settings.textSizeM") }, { value: "l", label: t("settings.textSizeL") }]} onChange={(v) => { setTextSize(v); refresh(); }} />
      <Choice label={t("settings.accent")} value={accentValue} options={[{ value: "blue", label: t("settings.accentGreen") }, { value: "clay", label: t("settings.accentClay") }, { value: "ink", label: t("settings.accentInk") }, ...(accentValue === "custom" ? [{ value: "custom" as const, label: t("settings.accentCustom") }] : [])]} onChange={chooseAccent} />
      <Choice label={t("settings.language")} value={getLanguage()} options={SUPPORTED_LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))} onChange={(v) => { setLanguage(v); refresh(); }} />
      <Choice label={t("settings.postTime")} value={getTimeFormat()} options={[{ value: "relative", label: t("settings.timeRelative") }, { value: "absolute", label: t("settings.timeAbsolute") }]} onChange={(v) => { setTimeFormat(v); refresh(); }} />
      <Toggle label={t("settings.reduceMotion")} checked={getReduceMotion()} onChange={(v) => { setReduceMotion(v); refresh(); }} />
      <Toggle label={t("settings.notificationSound")} checked={getSoundNotifications()} onChange={(v) => { setSoundNotifications(v); refresh(); }} />
    </Section>
  );
}

export function ProfileExtrasSection({ user }: { user: any }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId: user.id }));
  const profile = profileQuery.data as Profile | undefined;
  const [bannerStyle, setBannerStyle] = useState("green");
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState<UploadPurpose | null>(null);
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
        await authClient.getSession();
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
  const preview: Profile | null = profile ? { ...profile, bannerStyle, bannerUrl, image: avatarUrl, statusText: statusText || null, profileLinks: links.filter((l) => l.label && l.url), isPrivate, birthday: showBirthday && birthdayDay && birthdayMonth ? { day: Number(birthdayDay), month: Number(birthdayMonth) } : null } : null;
  return (
    <Section title={t("settings.extrasTitle")} description={t("settings.extrasBody")}>
      <div className="space-y-4">
        <div>
          <span className="text-sm font-medium">{t("upload.avatar")}</span>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <UserAvatar name={profile?.name ?? user.name} image={avatarUrl} size="lg" />
            <ImageUploadButton label={t("upload.changeAvatar")} uploading={uploading === "avatar"} disabled={!profile || saving || uploading !== null} onFile={(file) => void handleUpload(file, "avatar")} />
            <span className="text-xs text-muted-foreground">{t("upload.formatsHint")}</span>
          </div>
        </div>
        <div>
          <span className="text-sm font-medium">{t("upload.bannerImage")}</span>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ImageUploadButton label={t("upload.uploadBanner")} uploading={uploading === "banner"} disabled={!profile || saving || uploading !== null} onFile={(file) => void handleUpload(file, "banner")} />
            {bannerUrl && <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full font-semibold" disabled={saving || uploading !== null} onClick={() => setBannerUrl(null)}>{t("upload.removeBanner")}</Button>}
          </div>
          {bannerUrl && <p className="mt-2 text-xs text-muted-foreground">{t("upload.bannerOverridesStyle")}</p>}
          <span role="status" className="sr-only">{uploading ? t("upload.uploading") : ""}</span>
        </div>
        <div>
          <span className="text-sm font-medium">{t("settings.banner")}</span>
          <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label={t("settings.bannerStyle")}>
            {Object.entries(BANNER_STYLES).map(([key, cls], index) => (
              <button key={key} type="button" aria-pressed={bannerStyle === key} aria-label={t("settings.bannerN", { count: index + 1 })} onClick={() => setBannerStyle(key)} className={`h-11 cursor-pointer rounded-xl border ${cls} ${bannerStyle === key ? "border-primary ring-2 ring-ring" : "border-border"}`} />
            ))}
          </div>
        </div>
        <label className="block text-sm font-medium">{t("settings.statusText")}
          <input value={statusText} maxLength={80} disabled={!profile} onChange={(e) => setStatusText(e.target.value)} placeholder={t("settings.statusPlaceholder")} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base placeholder:italic placeholder:opacity-60 disabled:opacity-60" /></label>
        <fieldset><legend className="text-sm font-medium">{t("settings.profileLinks")}</legend>
          <div className="mt-2 space-y-2">
            {links.map((link, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_2fr]">
                <input aria-label={t("settings.linkLabelN", { count: index + 1 })} value={link.label} maxLength={30} disabled={!profile} placeholder={t("settings.label")} onChange={(e) => setLinks(links.map((l, i) => i === index ? { ...l, label: e.target.value } : l))} className="min-h-11 rounded-xl border border-border bg-card px-3 text-base" />
                <input aria-label={t("settings.linkUrlN", { count: index + 1 })} value={link.url} disabled={!profile} placeholder="https://example.com" onChange={(e) => setLinks(links.map((l, i) => i === index ? { ...l, url: e.target.value } : l))} className="min-h-11 rounded-xl border border-border bg-card px-3 text-base" />
              </div>
            ))}
            {links.length < 3 && <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full font-semibold" onClick={() => setLinks([...links, { label: "", url: "" }])}>{t("settings.addLink")}</Button>}
          </div></fieldset>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">{t("settings.birthdayDay")}<input type="number" min={1} max={31} disabled={!profile} value={birthdayDay} onChange={(e) => setBirthdayDay(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base" /></label>
          <label className="text-sm font-medium">{t("settings.birthdayMonth")}<input type="number" min={1} max={12} disabled={!profile} value={birthdayMonth} onChange={(e) => setBirthdayMonth(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base" /></label>
          <div className="flex items-end"><Toggle label={t("settings.showBirthday")} checked={showBirthday} onChange={setShowBirthday} /></div>
        </div>
        <Toggle label={t("settings.privateAccount")} checked={isPrivate} onChange={setIsPrivate} />
        <Button type="button" className="min-h-11 rounded-full font-semibold" disabled={saving || uploading !== null || !profile} onClick={() => void saveAll()}>{saving ? t("common.saving") : t("settings.saveExtras")}</Button>
        {preview && <div><h3 className="mb-2 text-sm font-semibold text-muted-foreground">{t("settings.livePreview")}</h3><ProfileHeader profile={preview} showProfileLink={false} /></div>}
        <Profile3Settings user={user} />
      </div>
    </Section>
  );
}
/** Profile 3.0 settings (Etap 3): layout, about, music, featured media,
 *  theme, pronouns, section toggles, domain verification, birthday
 *  reminders. Rendered inside ProfileExtrasSection. */
export function Profile3Settings({ user }: { user: any }) {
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
  return (
    <div className="space-y-4 border-t border-border pt-5">
      <div>
        <h3 className="text-[17px] leading-6 font-semibold">{t("social.profile3Title")}</h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("social.profile3Body")}</p>
      </div>
      <Choice
        label={t("social.profileLayout")}
        value={layout}
        options={[
          { value: "classic", label: t("social.layoutClassic") },
          { value: "compact", label: t("social.layoutCompact") },
          { value: "gallery", label: t("social.layoutGallery") },
        ]}
        onChange={setLayout}
      />
      <label className={labelCls}>
        {t("social.aboutMe")}
        <textarea value={aboutMe} maxLength={1000} rows={4} disabled={!meta.data} onChange={(e) => setAboutMe(e.target.value)} placeholder={t("social.aboutMePlaceholder")} className={`${inputCls} min-h-24 resize-none py-2`} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>
          {t("social.favoriteMusic")}
          <input value={favoriteMusic} maxLength={200} disabled={!meta.data} onChange={(e) => setFavoriteMusic(e.target.value)} placeholder={t("social.favoriteMusicPlaceholder")} className={inputCls} />
        </label>
        <label className={labelCls}>
          {t("social.pronouns")}
          <input value={pronouns} maxLength={40} disabled={!meta.data} onChange={(e) => setPronouns(e.target.value)} placeholder={t("social.pronounsPlaceholder")} className={inputCls} />
        </label>
      </div>
      <label className={labelCls}>
        {t("social.featuredMedia")}
        <textarea value={featuredMedia} rows={3} disabled={!meta.data} onChange={(e) => setFeaturedMedia(e.target.value)} placeholder="https://example.com/photo.jpg" className={`${inputCls} min-h-20 resize-none py-2`} />
        <span className="mt-1 block text-xs font-normal text-muted-foreground">{t("social.featuredMediaHint")}</span>
      </label>
      <Choice
        label={t("social.colorTheme")}
        value={colorTheme}
        options={[
          { value: "", label: t("social.themeNone") },
          { value: "green", label: t("settings.accentGreen") },
          { value: "clay", label: t("settings.accentClay") },
          { value: "ink", label: t("settings.accentInk") },
          { value: "paper", label: t("social.themePaper") },
        ]}
        onChange={setColorTheme}
      />
      <Toggle label={t("social.interestsSection")} checked={interestsSection} onChange={setInterestsSection} />
      <Toggle label={t("social.guestbook")} checked={guestbookEnabled} onChange={setGuestbookEnabled} />
      <Toggle
        label={t("social.birthdayReminders")}
        checked={Boolean(overview.data?.birthdayReminders)}
        onChange={(v) => birthdayPrefs.mutate({ enabled: v })}
      />
      <Button
        type="button"
        className="min-h-11 rounded-full font-semibold"
        disabled={save.isPending || !meta.data}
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
        {save.isPending ? t("common.saving") : t("social.profile3Save")}
      </Button>

      <div className="space-y-3 border-t border-border pt-4">
        <h4 className="text-sm font-semibold">{t("social.domainTitle")}</h4>
        <p className="text-sm leading-6 text-muted-foreground">{t("social.domainBody")}</p>
        {meta.data?.domainVerified && meta.data.domain ? (
          <p className="text-sm font-medium text-primary-text">{t("social.domainVerifiedAs", { domain: meta.data.domain })}</p>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <label className={`${labelCls} min-w-[min(14rem,100%)] flex-1`}>
            {t("social.domainLabel")}
            <input value={domain} maxLength={253} disabled={!meta.data} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" className={inputCls} />
          </label>
          <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={!domain.trim() || domainStart.isPending} onClick={() => domainStart.mutate({ domain: domain.trim() })}>
            {t("social.domainStart")}
          </Button>
          {(domainInfo || meta.data?.domainToken) && (
            <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" disabled={domainVerify.isPending} onClick={() => domainVerify.mutate()}>
              {domainVerify.isPending ? t("common.loading") : t("social.domainVerify")}
            </Button>
          )}
          {(meta.data?.pendingDomain || domainInfo) && (
            <Button type="button" size="sm" variant="ghost" className="min-h-11 text-muted-foreground rounded-full font-semibold" disabled={domainRemove.isPending} onClick={() => domainRemove.mutate()}>
              {t("common.delete")}
            </Button>
          )}
        </div>
        {(domainInfo || (meta.data?.domainToken && meta.data?.pendingDomain)) && (
          <div className="space-y-2 rounded-2xl border border-border bg-background p-3 text-sm">
            <p>{t("social.domainInstructions")}</p>
            <p className="break-all">
              <span className="font-medium">{t("social.domainTxtRecord")}:</span>{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                {domainInfo?.txtValue ?? `incommon-verify=${meta.data!.domainToken}`}
              </code>
            </p>
            <p className="break-all">
              <span className="font-medium">{t("social.domainMetaTag")}:</span>{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                {domainInfo?.metaTag ?? `<meta name="incommon-verify" content="${meta.data!.domainToken}">`}
              </code>
            </p>
          </div>
        )}
      </div>
    </div>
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
        <div className="space-y-6">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Shield className="size-4 text-primary-text" aria-hidden="true" /> {t("settings.followRequests")}</h3>
            {!state.data.followRequests.length ? <p className="mt-2 text-sm text-muted-foreground">{t("settings.noPendingRequests")}</p> : (
              <ul className="mt-2 divide-y divide-border">{state.data.followRequests.map((person: any) => (
                <li key={person.id} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 text-sm break-words"><span className="font-semibold">{person.name}</span>{person.username && <span className="break-all text-muted-foreground"> @{person.username}</span>}</span>
                  <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: true })}>{t("settings.accept")}</Button>
                  <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: false })}>{t("settings.reject")}</Button></li>
              ))}</ul>)}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); saveWords.mutate({ words: words.split(",").map((w) => w.trim()).filter(Boolean) }); }}>
            <label className="block text-sm font-medium">{t("settings.mutedWords")}
              <input value={words} disabled={!state.data} onChange={(e) => setWords(e.target.value)} placeholder={t("settings.mutedWordsPlaceholder")} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base placeholder:italic placeholder:opacity-60 disabled:opacity-60" /></label>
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
      <div className="space-y-6">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><MonitorSmartphone className="size-4 text-primary-text" aria-hidden="true" /> {t("settings.activeSessions")}</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={busy} onClick={() => void loadSessions()}>{t("settings.showSessions")}</Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={busy} onClick={() => void revokeOthers()}>{t("settings.signOutOthers")}</Button>
          </div>
          {sessions && (sessions.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t("settings.noSessions")}</p> : (
            <ul className="mt-2 divide-y divide-border">{sessions.map((session: any) => (
              <li key={session.id ?? session.token} className="py-2 text-sm"><span className="font-medium">{session.userAgent || t("settings.unknownDevice")}</span><span className="block text-muted-foreground">{session.ipAddress || t("settings.unknownIp")} · {t("settings.expires", { date: session.expiresAt ? formatDateTime(session.expiresAt, language) : t("common.unknown") })}</span></li>
            ))}</ul>))}
        </div>
        <form onSubmit={(e) => void changePassword(e)} className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4 text-primary-text" aria-hidden="true" /> {t("settings.changePassword")}</h3>
          <label className="block text-sm font-medium">{t("settings.currentPassword")}<input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base" /></label>
          <label className="block text-sm font-medium">{t("settings.newPassword")}<input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base" /></label>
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
  const { t, language } = useI18n();
  const stats = useQuery(trpc.safety.authorStats.queryOptions());
  const max = Math.max(1, ...(stats.data ?? []).flatMap((d) => [d.posts, d.likes, d.followers]));
  return (
    <Section title={t("settings.statsTitle")} description={t("settings.statsBody")}>
      {stats.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("settings.loadingStats")}</p>
      : stats.isError ? <p role="alert" className="text-sm text-destructive">{t("settings.couldNotLoadStats")}</p>
      : <>
        <div className="flex h-36 items-end gap-1" role="img" aria-label={t("settings.statsChartLabel", { posts: t("count.posts", { count: stats.data.reduce((s, d) => s + d.posts, 0) }), likes: t("count.likes", { count: stats.data.reduce((s, d) => s + d.likes, 0) }), followers: t("count.followers", { count: stats.data.reduce((s, d) => s + d.followers, 0) }) })}>
          {stats.data.map((day) => (
            <div key={day.date} className="flex min-w-0 flex-1 items-end justify-center gap-px" title={t("settings.statsDayLabel", { date: formatDate(day.date, language), posts: t("count.posts", { count: day.posts }), likes: t("count.likes", { count: day.likes }), followers: t("count.followers", { count: day.followers }) })}>
              <span className="w-1/3 bg-primary" style={{ height: `${Math.max(3, (day.posts / max) * 100)}%` }} />
              <span className="w-1/3 bg-primary/40" style={{ height: `${Math.max(3, (day.likes / max) * 100)}%` }} />
              <span className="w-1/3 bg-muted-foreground" style={{ height: `${Math.max(3, (day.followers / max) * 100)}%` }} />
            </div>
          ))}
        </div>
        <p className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground"><span><span className="mr-1 inline-block size-2.5 bg-primary" />{t("profile.tabsPosts")}</span><span><span className="mr-1 inline-block size-2.5 bg-primary/40" />{t("profile.tabsLikes")}</span><span><span className="mr-1 inline-block size-2.5 bg-muted-foreground" />{t("settings.statsNewFollowers")}</span></p>
        <ul className="sr-only">{stats.data.map((day) => <li key={day.date}>{t("settings.statsDayLabel", { date: formatDate(day.date, language), posts: t("count.posts", { count: day.posts }), likes: t("count.likes", { count: day.likes }), followers: t("count.followers", { count: day.followers }) })}</li>)}</ul>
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
      <div className="space-y-6">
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
