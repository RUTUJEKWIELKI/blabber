import { useMediaQuery } from "@blabber/ui/components/overlay";
import { Switch } from "@blabber/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell, Check, ChevronRight, Clock3, Contrast, Languages, Monitor, Moon, Sparkles, Sun, Type, type LucideIcon } from "lucide-react";
import { useReducer, useState } from "react";
import { toast } from "sonner";

import { AccentPresets } from "@/components/accent-presets";
import { PreferenceLanguageSelect } from "@/components/preference-language-select";
import { useTheme } from "@/components/theme-provider";
import { WallpaperSettings } from "@/components/wallpaper-settings";
import { personalizationThemeFingerprint } from "@/lib/beta5";
import { normalizeHexColor } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  accentPresetForHex,
  getAccent, getContrast, getFeedDensity, getReduceMotion, getSoundNotifications, getTextSize, getTimeFormat,
  isPersonalizationThemeSuppressed,
  setAccent, setContrast, setFeedDensity, setReduceMotion, setSoundNotifications, setTextSize, setTimeFormat,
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
    <span aria-hidden="true" className="pointer-events-none relative block w-full overflow-hidden rounded-md border border-border">
      {(["light", "dark"] as const).map((tone) => mode !== "system" && mode !== tone ? null : (
        <svg
          key={tone}
          viewBox="0 0 160 76"
          className={`block w-full ${tone === "dark" ? "bg-slate-900 text-slate-100" : "bg-white text-slate-900"} ${mode === "system" && tone === "dark" ? "absolute inset-0 [clip-path:inset(0_0_0_50%)]" : ""}`}
          fill="currentColor"
        >
          <rect width="160" height="76" fill="var(--primary)" opacity={tone === "light" ? .13 : .08} />
          {tone === "light" ? (
            <g className="theme-sky" fill="var(--primary)">
              <circle cx="48" cy="27" r="21" opacity=".14" />
              <circle cx="48" cy="27" r="14" />
            </g>
          ) : (
            <g className="theme-sky">
              <path d="M104 10a14 14 0 1 0 17 18 15 15 0 0 1-17-18Z" />
              {[[18, 19], [49, 31], [72, 12], [87, 22], [135, 14], [146, 34]].map(([x, y]) =>
                <path key={x} transform={`translate(${x} ${y})`} d="M0-3 1-1 3 0 1 1 0 3-1 1-3 0-1-1Z" />)}
            </g>
          )}
          <g fill="var(--primary)">
            <path d="M0 48Q24 28 59 44T122 43T160 36V76H0Z" opacity=".28" />
            <path d="M0 57C49 70 89 21 160 55V76H0Z" opacity=".55" />
            <path d="M0 54C50 37 96 87 160 56V76H0Z" opacity=".92" />
          </g>
        </svg>
      ))}
    </span>
  );
}

const tile = "relative flex min-h-11 min-w-0 cursor-pointer items-center rounded-xl border border-border font-medium hover:bg-muted/60 has-checked:border-ring has-checked:bg-accent has-checked:text-primary-text has-checked:ring-1 has-checked:ring-ring has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring";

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
    ? normalizeHexColor(synced.theme.primary)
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
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="theme-title" className="v3-section-title">{t("wallpaper.theme")}</h2>
        <Link to="/personalize" className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-sm font-medium text-primary-text hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {t("beta5.navPersonalize")} <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
        </Link>
      </header>
      <fieldset aria-labelledby="theme-title" className="mt-2 grid min-w-0 grid-cols-3 gap-1.5 @sm:gap-3">
        {modes.map(({ id, label, icon: Icon }) => (
          <label key={id} data-theme-option={id} className={`${tile} flex-col justify-start gap-1.5 p-1.5 text-xs @sm:gap-2 @sm:p-2 @sm:text-sm`}>
            <input type="radio" name="theme" value={id} checked={theme === id}
              className="absolute inset-0 size-full opacity-0" onChange={() => setTheme(id)} />
            <ThemePreview mode={id} />
            <span className="flex min-w-0 items-center gap-2 text-center wrap-anywhere">
              <Icon className="hidden size-4 shrink-0 @md:block" aria-hidden="true" />
              {t(label)}
            </span>
            {theme === id && <Check aria-hidden="true" strokeWidth={3} className="pointer-events-none absolute start-2 top-2 size-4 rounded-full bg-card p-0.5 text-primary-text shadow-sm @sm:start-3 @sm:top-3 @sm:size-5" />}
          </label>
        ))}
      </fieldset>
      <section aria-labelledby="accent-title" className="mt-4 space-y-2.5 border-t border-border pt-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="accent-title" className="text-sm font-semibold">{t("settings.accent")}</h3>
          {accentValue === "custom" && syncedPrimary && (
            <p className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-xs">
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4">
                <circle cx="8" cy="8" r="7" stroke="currentColor" strokeOpacity=".25" fill={syncedPrimary} />
              </svg>
              {t("settings.accentCustom")} <code dir="ltr" translate="no">{syncedPrimary}</code>
            </p>
          )}
        </header>
        <AccentPresets
          value={accentValue}
          onChange={value => void chooseAccent(value)}
          disabled={clearCustomAccent.isPending || (personalizationQuery.isPending && !personalizationQuery.isPaused)}
          busy={clearCustomAccent.isPending}
          describedBy="accent-description"
        />
        <p id="accent-description" className="max-w-prose text-sm leading-5 text-muted-foreground">
          {t(syncedPrimary ? "settings.accentSynced" : "settings.accentLocal")}
        </p>
      </section>
    </section>
  );
}

function FeedDensitySettings() {
  const { t, language } = useI18n();
  const [density, setDensity] = useState(getFeedDensity);

  return (
    <section className="settings-panel @container" aria-labelledby="feed-density-title">
      <h2 id="feed-density-title" className="v3-section-title">{t("settingsPage.feedDensity")}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground" id="feed-density-body">{t("settingsPage.densityBody")}</p>
      <fieldset aria-labelledby="feed-density-title" aria-describedby="feed-density-body"
        className="mt-3 grid min-w-0 grid-cols-2 gap-2 @sm:gap-3">
        {([
          ["comfortable", t("settingsPage.densityComfortable")],
          ["compact", t("settingsPage.densityCompact")],
        ] as const).map(([id, label]) => (
          <label key={id} className={`${tile} flex-col justify-start gap-2 px-2 py-3 text-center text-sm @lg:flex-row @lg:px-3 @lg:text-start`}>
            <input type="radio" className="absolute inset-0 size-full opacity-0" name="feed-density" value={id} checked={density === id}
              onChange={() => {
                setDensity(id);
                setFeedDensity(id);
                toast.success(t("settingsPage.densityToast", { label: label.toLocaleLowerCase(language) }));
              }} />
            <span aria-hidden="true" className="pointer-events-none flex h-10 w-16 shrink-0 flex-col justify-between">
              {(id === "compact" ? [0, 1, 2] : [0, 1]).map((i) => (
                <span key={i} className="flex items-center gap-1.5">
                  <span className={`rounded-full bg-current opacity-65 ${id === "compact" ? "size-2.5" : "size-3.5"}`} />
                  <span className={`density-line h-1 rounded-full bg-current opacity-30 ${i === 1 ? "w-8" : "w-11"}`} />
                </span>
              ))}
            </span>
            <span className="min-w-0 wrap-anywhere @lg:ms-2 @lg:me-auto">{label}</span>
            <span className="pointer-events-none absolute end-2 top-2 grid size-4 shrink-0 place-items-center rounded-full border border-control-border @lg:static" aria-hidden="true">
              {density === id && <span className="size-2.5 rounded-full bg-primary-text" />}
            </span>
          </label>
        ))}
      </fieldset>
    </section>
  );
}

const row = "grid min-h-14 min-w-0 items-center gap-2 py-3 text-sm font-medium @lg:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]";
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
      <fieldset aria-label={label} className="appearance-segments grid min-w-0 auto-cols-fr grid-flow-col gap-1 rounded-xl bg-muted p-1">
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
  const systemReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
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
          <PreferenceLanguageSelect id="appearance-language" />
        </li>
        <Segments icon={Clock3} label={t("settings.postTime")} value={getTimeFormat()}
          options={[["relative", t("settings.timeRelative")], ["absolute", t("settings.timeAbsolute")]]}
          onChange={value => { setTimeFormat(value); refresh(); }} />
        <li className="flex min-h-14 items-center justify-between gap-3 text-sm font-medium">
          <label className={rowTitle} htmlFor="reduced-motion"><Sparkles aria-hidden="true" />{t("settings.reduceMotion")}</label>
          <Switch id="reduced-motion" checked={getReduceMotion(systemReduced)} onCheckedChange={value => { setReduceMotion(value); refresh(); }} />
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
