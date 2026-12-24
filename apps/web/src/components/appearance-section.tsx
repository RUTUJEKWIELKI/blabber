import { useMediaQuery } from "@blabber/ui/components/overlay";
import { Switch } from "@blabber/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell, Check, ChevronRight, Clock3, Contrast, Languages, Monitor, Moon, Palette, Sparkles, Sprout, Sun, Type, type LucideIcon } from "lucide-react";
import { useReducer, useState } from "react";
import { toast } from "sonner";

import { AccentPresets } from "@/components/accent-presets";
import { PreferenceLanguageSelect } from "@/components/preference-language-select";
import { useTheme } from "@/components/theme-provider";
import { WallpaperSettings } from "@/components/wallpaper-settings";
import { personalizationThemeFingerprint } from "@/lib/beta5";
import { normalizeHexColor } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { appearanceWorkbenchCopy } from "@/lib/i18n/appearance-workbench";
import {
  accentPresetForHex,
  getAccent, getAccountScope, getContrast, getFeedDensity, getReduceMotion, getSoundNotifications, getTextSize, getTimeFormat,
  isPersonalizationThemeSuppressed,
  setAccent, setContrast, setFeedDensity, setReduceMotion, setSoundNotifications, setTextSize, setTimeFormat,
  type AccentPreference,
} from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

import "./appearance-workbench.css";

const modes = [
  { id: "light", label: "common.themeLight", icon: Sun },
  { id: "dark", label: "common.themeDark", icon: Moon },
  { id: "system", label: "common.themeSystem", icon: Monitor },
] as const;

// These are ordinary app tokens rather than a static image. Root text size,
// contrast, wallpaper and accent changes are visible without a second save.
function ReadingSample() {
  const { language } = useI18n();
  const copy = appearanceWorkbenchCopy(language);
  return (
    <figure className="appearance-reading">
      <figcaption>{copy.preview}</figcaption>
      <div className="appearance-reading-paper post-card">
        <span className="appearance-reading-byline">
          <span className="appearance-reading-stamp"><Sprout aria-hidden="true" /></span>
          <strong>{copy.byline}</strong>
        </span>
        <p>{copy.sample}</p>
      </div>
    </figure>
  );
}

const tile = "relative flex min-h-11 min-w-0 cursor-pointer items-center rounded-xl border border-border font-medium hover:bg-muted/60 has-checked:border-ring has-checked:bg-accent has-checked:text-primary-text has-checked:ring-1 has-checked:ring-ring has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring";

function ThemeSettings() {
  const { t, tError, language } = useI18n();
  const copy = appearanceWorkbenchCopy(language);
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
  const accentValue: AccentPreference | "custom" = !synced || personalizationQuery.isError ? "custom" : syncedPrimary
    ? (syncedPreset ?? "custom")
    : getAccent();
  async function chooseAccent(value: AccentPreference) {
    // Don't repaint the app or mark a new choice until the account override
    // is cleared. Local choices never have to rewrite a suppressed theme.
    if (!synced || personalizationQuery.isError) return;
    const account = getAccountScope();
    if (syncedPrimary) {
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
        if (account === getAccountScope()) toast.error(tError(error));
        return;
      }
      if (account !== getAccountScope()) return;
      const queryKey = trpc.beta5.personalization.queryKey();
      queryClient.setQueryData(queryKey, current => current === synced ? { ...synced, theme } : current);
      void queryClient.invalidateQueries({ queryKey });
    }
    setAccent(value);
    refresh();
  }
  return (
    <section aria-labelledby="theme-title" className="settings-panel appearance-workbench @container">
      <header className="appearance-workbench-heading">
        <h2 id="theme-title" tabIndex={-1} className="v3-section-title">{t("wallpaper.theme")}</h2>
        <small><Monitor aria-hidden="true" />{copy.device}</small>
      </header>
      <div className="appearance-workbench-body">
        <fieldset aria-labelledby="theme-title" className="appearance-mode-picker">
          {modes.map(({ id, label, icon: Icon }) => (
            <label key={id} data-theme-option={id}>
              <input type="radio" name="theme" value={id} checked={theme === id}
                onChange={() => setTheme(id)} />
              <Icon aria-hidden="true" />
              <span>{t(label)}</span>
              {theme === id && <Check className="appearance-mode-check" aria-hidden="true" />}
            </label>
          ))}
        </fieldset>
        <ReadingSample />
      </div>
      <section aria-labelledby="accent-title" className="mt-4 space-y-2.5 border-t border-border pt-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="accent-title" tabIndex={-1} className="text-sm font-semibold">{t("settings.accent")}</h3>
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
          disabled={clearCustomAccent.isPending || !synced || personalizationQuery.isError}
          busy={clearCustomAccent.isPending || personalizationQuery.isFetching}
          describedBy="accent-description"
        />
        {(personalizationQuery.isError || (personalizationQuery.isPaused && !synced)) && (
          <div role="alert" className="appearance-load-error">
            {t("beta5.persLoadFailed")}
            <button type="button" disabled={personalizationQuery.isFetching}
              onClick={() => void personalizationQuery.refetch()}>{t("common.tryAgain")}</button>
          </div>
        )}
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
      <h2 id="feed-density-title" tabIndex={-1} className="v3-section-title">{t("settingsPage.feedDensity")}</h2>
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

function Segments<T extends string>({ id, icon: Icon, label, value, options, onChange }: {
  id: string;
  icon: LucideIcon;
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <li className={row} id={id} tabIndex={-1}>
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
      <h2 id="accessibility-title" tabIndex={-1} className="v3-section-title">{t("settings.a11yTitle")}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("settings.a11yBody")}</p>
      <ul className="mt-2 divide-y divide-border">
        <Segments id="appearance-text-size" icon={Type} label={t("settings.textSize")} value={getTextSize()}
          options={[["s", t("settings.textSizeS")], ["m", t("settings.textSizeM")], ["l", t("settings.textSizeL")]]}
          onChange={value => { setTextSize(value); refresh(); }} />
        <Segments id="appearance-contrast" icon={Contrast} label={t("settings.contrast")} value={getContrast()}
          options={[["normal", t("settings.contrastNormal")], ["high", t("settings.contrastHigh")]]}
          onChange={value => { setContrast(value); refresh(); }} />
        <li className={row}>
          <label htmlFor="appearance-language" className={rowTitle}><Languages aria-hidden="true" />{t("settings.language")}</label>
          <PreferenceLanguageSelect id="appearance-language" />
        </li>
        <Segments id="appearance-post-time" icon={Clock3} label={t("settings.postTime")} value={getTimeFormat()}
          options={[["relative", t("settings.timeRelative")], ["absolute", t("settings.timeAbsolute")]]}
          onChange={value => { setTimeFormat(value); refresh(); }} />
        <li id="reduced-motion" tabIndex={-1} className="flex min-h-14 items-center justify-between gap-3 text-sm font-medium">
          <label className={rowTitle} htmlFor="reduced-motion-control"><Sparkles aria-hidden="true" />{t("settings.reduceMotion")}</label>
          <Switch id="reduced-motion-control" checked={getReduceMotion(systemReduced)} onCheckedChange={value => { setReduceMotion(value); refresh(); }} />
        </li>
        <li id="notification-sound" tabIndex={-1} className="flex min-h-14 items-center justify-between gap-3 text-sm font-medium">
          <label className={rowTitle} htmlFor="notification-sound-control"><Bell aria-hidden="true" />{t("settings.notificationSound")}</label>
          <Switch id="notification-sound-control" checked={getSoundNotifications()} onCheckedChange={value => { setSoundNotifications(value); refresh(); }} />
        </li>
      </ul>
    </section>
  );
}

export function AppearanceSection() {
  const { t, language } = useI18n();
  const copy = appearanceWorkbenchCopy(language);
  return (
    <div className="appearance-sheet">
      <ThemeSettings />
      <FeedDensitySettings />
      <AccessibilitySettings />
      <WallpaperSettings />
      <Link id="appearance-personalize" to="/personalize" className="appearance-account-link"
        aria-label={t("beta5.navPersonalize")} aria-describedby="appearance-account-hint">
        <span className="appearance-account-glyph"><Palette aria-hidden="true" /></span>
        <span>
          <small>{copy.account}</small>
          <strong>{t("beta5.navPersonalize")}</strong>
          <span id="appearance-account-hint">{t("beta5.persSubtitle")}</span>
        </span>
        <ChevronRight className="rtl:rotate-180" aria-hidden="true" />
      </Link>
    </div>
  );
}
