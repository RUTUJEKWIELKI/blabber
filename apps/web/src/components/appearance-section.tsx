import { Select } from "@blabber/ui/components/select";
import { Switch } from "@blabber/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell, Check, ChevronRight, Clock3, Contrast, Languages, Monitor, Moon, Sparkles, Sun, Type, type LucideIcon } from "lucide-react";
import { useReducer, useState } from "react";
import { toast } from "sonner";

import { useTheme } from "@/components/theme-provider";
import { WallpaperSettings } from "@/components/wallpaper-settings";
import { personalizationThemeFingerprint } from "@/lib/beta5";
import { useI18n } from "@/lib/i18n";
import {
  ACCENT_PRESET_HEX, LANGUAGE_NAMES, SUPPORTED_LANGUAGES, accentPresetForHex,
  getAccent, getContrast, getFeedDensity, getLanguage, getReduceMotion, getSoundNotifications, getTextSize, getTimeFormat,
  isPersonalizationThemeSuppressed, isSupportedLanguage,
  setAccent, setContrast, setFeedDensity, setLanguage, setReduceMotion, setSoundNotifications, setTextSize, setTimeFormat,
  type AccentPreference,
} from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

const modes = [
  { id: "light", label: "common.themeLight", icon: Sun },
  { id: "dark", label: "common.themeDark", icon: Moon },
  { id: "system", label: "common.themeSystem", icon: Monitor },
] as const;

// These are miniature illustrations of the two palettes, not nested themes.
// The selected accent, unlike the preview surfaces, follows the actual UI.
function ThemePreview({ mode }: { mode: typeof modes[number]["id"] }) {
  return (
    <span aria-hidden="true" className="pointer-events-none relative block w-20 shrink-0 overflow-hidden rounded-md border border-border @xs:w-full">
      {(["light", "dark"] as const).map((tone) => mode !== "system" && mode !== tone ? null : (
        <svg
          key={tone}
          viewBox="0 0 160 76"
          className={`block w-full ${tone === "dark" ? "bg-slate-900 text-slate-100" : "bg-white text-slate-900"} ${mode === "system" && tone === "dark" ? "absolute inset-0 [clip-path:inset(0_0_0_50%)]" : ""}`}
          fill="currentColor"
        >
          <path d="M0 0h38v76H0z" opacity=".06" />
          <circle cx="11" cy="12" r="4" fill="var(--primary)" />
          {[24, 34, 44].map((y) => <rect key={y} x="7" y={y} width="23" height="3" rx="1.5" opacity=".28" />)}
          <rect x="7" y="59" width="23" height="9" rx="4.5" fill="var(--primary)" />
          {[10, 43].map((y) => (
            <g key={y} transform={`translate(47 ${y})`}>
              <circle cx="6" cy="6" r="6" fill={y === 10 ? "var(--primary)" : "currentColor"} opacity={y === 10 ? 1 : 0.3} />
              <rect x="18" y="2" width="30" height="4" rx="2" opacity=".65" />
              <rect x="18" y="11" width="84" height="3" rx="1.5" opacity=".22" />
              <rect x="18" y="18" width={y === 10 ? 65 : 45} height="3" rx="1.5" opacity=".22" />
            </g>
          ))}
        </svg>
      ))}
    </span>
  );
}

const tile = "relative flex min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-border p-2 text-sm font-medium hover:bg-muted/60 has-checked:border-ring has-checked:bg-accent has-checked:text-primary-text has-checked:ring-1 has-checked:ring-ring has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-ring";

function ThemeSettings() {
  const { t, tError } = useI18n();
  const { theme, setTheme } = useTheme();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  // Personalize can override a device preset. Show the effective color,
  // not a legacy primary suppressed by the one-time theme migration.
  const personalizationQuery = useQuery({
    ...trpc.beta5.personalization.queryOptions(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const queryClient = useQueryClient();
  const clearCustomAccent = useMutation(trpc.beta5.personalizationSave.mutationOptions());
  const synced = personalizationQuery.data;
  const syncedPrimary = synced && !isPersonalizationThemeSuppressed(personalizationThemeFingerprint(synced))
    ? synced.theme.primary
    : undefined;
  const syncedPreset = accentPresetForHex(syncedPrimary);
  const accentValue: AccentPreference | "custom" = syncedPrimary
    ? (syncedPreset ?? "custom")
    : getAccent();
  async function chooseAccent(value: AccentPreference) {
    // Don't repaint the app or mark a new choice until the account override
    // is cleared. Local choices never have to rewrite a suppressed theme.
    if (synced && syncedPrimary) {
      const theme = { ...synced.theme, primary: undefined };
      try {
        await clearCustomAccent.mutateAsync({
          theme,
          autoTheme: synced.autoTheme,
          lightStartMin: synced.lightStartMin,
          darkStartMin: synced.darkStartMin,
          sidebar: { order: synced.sidebar.order ?? [], hidden: synced.sidebar.hidden ?? [] },
          defaultPage: synced.defaultPage as never,
          hiddenModules: synced.hiddenModules as never,
          shortcuts: synced.shortcuts,
        });
      } catch (error) {
        toast.error(tError(error));
        return;
      }
      const queryKey = trpc.beta5.personalization.queryKey();
      queryClient.setQueryData(queryKey, current => current === synced ? { ...synced, theme } : current);
      void queryClient.invalidateQueries({ queryKey });
    }
    setAccent(value);
    refresh();
  }
  return (
    <section aria-labelledby="theme-title" className="settings-panel @container">
      <header className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 id="theme-title" className="v3-section-title">{t("wallpaper.theme")}</h2>
        <Link to="/personalize" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium rounded-control text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {t("beta5.navPersonalize")} <ChevronRight className="size-4" aria-hidden="true" />
        </Link>
      </header>
      <fieldset aria-labelledby="theme-title" className="mt-2 grid min-w-0 gap-3 @xs:grid-cols-3">
        {modes.map(({ id, label, icon: Icon }) => (
          <label key={id} className={`${tile} @xs:flex-col @xs:justify-start`}>
            <input type="radio" name="theme" value={id} checked={theme === id}
              className="absolute inset-0 size-full opacity-0" onChange={() => setTheme(id)} />
            <ThemePreview mode={id} />
            <span className="flex min-w-0 items-center gap-2 wrap-anywhere">
              <Icon className="hidden size-4 shrink-0 @md:block" aria-hidden="true" />
              {t(label)}
            </span>
            {theme === id && <Check aria-hidden="true" strokeWidth={3} className="pointer-events-none ml-auto size-5 shrink-0 rounded-full bg-card p-0.5 text-primary-text shadow-sm @xs:absolute @xs:top-3 @xs:right-3" />}
          </label>
        ))}
      </fieldset>
      <section aria-labelledby="accent-title" className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <header className="flex flex-wrap items-center gap-2">
          <h3 id="accent-title" className="text-sm font-semibold">{t("settings.accent")}</h3>
          {accentValue === "custom" && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-xs">
              <span className="size-3 rounded-full border border-foreground/20" style={{ backgroundColor: syncedPrimary }} />
              {t("settings.accentCustom")}
            </span>
          )}
        </header>
        <fieldset aria-labelledby="accent-title" className="grid w-full min-w-0 grid-cols-3 gap-2 @md:w-auto" aria-busy={clearCustomAccent.isPending}>
          {([
            ["blue", t("settings.accentGreen")],
            ["clay", t("settings.accentClay")],
            ["ink", t("settings.accentInk")],
          ] as const).map(([id, label]) => (
            <button type="button" key={id} aria-pressed={accentValue === id} onClick={() => void chooseAccent(id)}
              disabled={clearCustomAccent.isPending || (personalizationQuery.isPending && !personalizationQuery.isPaused)}
              className="flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-control border border-border px-0.5 py-1.5 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 aria-pressed:border-ring aria-pressed:bg-accent aria-pressed:text-primary-text @sm:flex-row @sm:gap-2 @sm:px-3 @sm:text-sm">
              <span className="grid size-5 shrink-0 place-items-center rounded-full border border-foreground/20" style={{ backgroundColor: ACCENT_PRESET_HEX[id] }}>
                {accentValue === id && <Check className="size-3.5 text-white" strokeWidth={3} aria-hidden="true" />}
              </span>
              {label}
            </button>
          ))}
        </fieldset>
      </section>
    </section>
  );
}

function FeedDensitySettings() {
  const { t } = useI18n();
  const [density, setDensity] = useState(getFeedDensity);

  return (
    <section className="settings-panel @container" aria-labelledby="feed-density-title">
      <h2 id="feed-density-title" className="v3-section-title">{t("settingsPage.feedDensity")}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground" id="feed-density-body">{t("settingsPage.densityBody")}</p>
      <fieldset aria-labelledby="feed-density-title" aria-describedby="feed-density-body"
        className="mt-4 grid min-w-0 gap-3 @xs:grid-cols-2">
        {([
          ["comfortable", t("settingsPage.densityComfortable")],
          ["compact", t("settingsPage.densityCompact")],
        ] as const).map(([id, label]) => (
          <label key={id} className={`${tile} justify-between px-3 py-3 @xs:flex-col @lg:flex-row`}>
            <input type="radio" className="absolute inset-0 size-full opacity-0" name="feed-density" value={id} checked={density === id}
              onChange={() => {
                setDensity(id);
                setFeedDensity(id);
                toast.success(t("settingsPage.densityToast", { label: label.toLocaleLowerCase() }));
              }} />
            <span aria-hidden="true" className="pointer-events-none flex h-10 w-16 shrink-0 flex-col justify-between">
              {(id === "compact" ? [0, 1, 2] : [0, 1]).map((i) => (
                <span key={i} className="flex items-center gap-1.5">
                  <span className={`rounded-full bg-current opacity-65 ${id === "compact" ? "size-2.5" : "size-3.5"}`} />
                  <span className={`h-1 rounded-full bg-current opacity-30 ${i === 1 ? "w-8" : "w-11"}`} />
                </span>
              ))}
            </span>
            <span className="min-w-0 wrap-anywhere @lg:mr-auto @lg:ml-2">{label}</span>
            <span className="pointer-events-none grid size-4 shrink-0 place-items-center rounded-full border border-control-border @xs:absolute @xs:top-2 @xs:right-2 @lg:static" aria-hidden="true">
              {density === id && <span className="size-2.5 rounded-full bg-primary-text" />}
            </span>
          </label>
        ))}
      </fieldset>
    </section>
  );
}

const row = "grid min-h-14 items-center gap-2 py-3 text-sm font-medium @md:grid-cols-[1fr_16rem]";
const rowTitle = "flex min-w-0 items-center gap-2.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

function Segments<T extends string>({ icon: Icon, label, value, options, onChange }: {
  icon: LucideIcon;
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <li className={row}>
      <span className={rowTitle}><Icon aria-hidden="true" />{label}</span>
      <fieldset aria-label={label} className="grid min-w-0 auto-cols-fr grid-flow-col gap-1 rounded-xl bg-muted p-1">
        {options.map(([id, text]) => (
          <label key={id} className="relative grid min-h-11 place-items-center rounded-control p-1 text-center text-muted-foreground wrap-anywhere hover:text-foreground has-checked:bg-card has-checked:font-semibold has-checked:text-primary-text has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-ring">
            <input className="absolute inset-0 size-full opacity-0" type="radio" name={label} value={id} checked={value === id} onChange={() => onChange(id)} />
            {text}
          </label>
        ))}
      </fieldset>
    </li>
  );
}

function AccessibilitySettings() {
  const { t } = useI18n();
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  return (
    <section className="settings-panel @container" aria-labelledby="accessibility-title">
      <h2 id="accessibility-title" className="v3-section-title">{t("settings.a11yTitle")}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("settings.a11yBody")}</p>
      <ul className="mt-2 divide-y divide-border">
        <Segments icon={Type} label={t("settings.textSize")} value={getTextSize()}
          options={[["s", t("settings.textSizeS")], ["m", t("settings.textSizeM")], ["l", t("settings.textSizeL")]]}
          onChange={value => { setTextSize(value); refresh(); }} />
        <Segments icon={Contrast} label={t("settings.contrast")} value={getContrast()}
          options={[["normal", t("settings.contrastNormal")], ["high", t("settings.contrastHigh")]]}
          onChange={value => { setContrast(value); refresh(); }} />
        <li className={row}>
          <label htmlFor="appearance-language" className={rowTitle}><Languages aria-hidden="true" />{t("settings.language")}</label>
          <Select id="appearance-language" value={getLanguage()} aria-label={t("settings.language")}
            options={SUPPORTED_LANGUAGES.map(value => ({ value, label: <span lang={value}>{LANGUAGE_NAMES[value]}</span> }))}
            onValueChange={value => { if (isSupportedLanguage(value)) setLanguage(value); }} />
        </li>
        <Segments icon={Clock3} label={t("settings.postTime")} value={getTimeFormat()}
          options={[["relative", t("settings.timeRelative")], ["absolute", t("settings.timeAbsolute")]]}
          onChange={value => { setTimeFormat(value); refresh(); }} />
        <li className="flex min-h-14 items-center justify-between gap-3 text-sm font-medium">
          <label className={rowTitle} htmlFor="reduced-motion"><Sparkles aria-hidden="true" />{t("settings.reduceMotion")}</label>
          <Switch id="reduced-motion" checked={getReduceMotion()} onCheckedChange={value => { setReduceMotion(value); refresh(); }} />
        </li>
        <li className="flex min-h-14 items-center justify-between gap-3 text-sm font-medium">
          <label className={rowTitle} htmlFor="notification-sound"><Bell aria-hidden="true" />{t("settings.notificationSound")}</label>
          <Switch id="notification-sound" checked={getSoundNotifications()} onCheckedChange={value => { setSoundNotifications(value); refresh(); }} />
        </li>
      </ul>
    </section>
  );
}

export function AppearanceSection() {
  return (
    <>
      <ThemeSettings />
      <WallpaperSettings />
      <FeedDensitySettings />
      <AccessibilitySettings />
    </>
  );
}
