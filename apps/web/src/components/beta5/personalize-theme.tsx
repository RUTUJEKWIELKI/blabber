import { Button, IconButton } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Switch } from "@blabber/ui/components/switch";
import { Bookmark, Check, Heart, MessageCircle, Moon, RotateCcw, Sun, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useTheme } from "@/components/theme-provider";
import {
  accentForeground, autoThemeAt, localMinute, minuteToTime, timeToMinute,
  type Personalization,
} from "@/lib/beta5";
import { normalizeHexColor } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { ACCENT_PRESET_HEX, accentPresetForHex, getAccent, getContrast } from "@/lib/preferences";

const presets = [
  ["blue", "settings.accentGreen"],
  ["clay", "settings.accentClay"],
  ["ink", "settings.accentInk"],
] as const;

export function invalidColor(value: string | undefined) {
  return Boolean(value && !normalizeHexColor(value));
}

function ColorField({ label, value, fallback, onChange }: {
  label: string;
  value?: string;
  fallback?: string;
  onChange: (value: string | undefined) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const color = normalizeHexColor(value);
  const invalid = invalidColor(value);
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <section className="flex items-center gap-2">
        <input type="color" aria-label={t("beta5.persPick", { name: label })}
          value={(color || fallback || ACCENT_PRESET_HEX.blue).toLowerCase()}
          className="size-11 shrink-0 cursor-pointer rounded-control border border-input bg-card p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onChange={event => onChange(event.target.value)} />
        <Input aria-label={label} aria-invalid={invalid || undefined} aria-describedby={invalid ? id : undefined}
          autoComplete="off" spellCheck={false} dir="ltr" className="min-w-0 font-mono"
          value={value ?? ""} placeholder={fallback?.toUpperCase()}
          onChange={event => onChange(event.target.value || undefined)}
          onBlur={() => { if (color && color !== value) onChange(color); }} />
        <IconButton type="button" variant="ghost" className="disabled:invisible" disabled={!value} label={t("beta5.persClear", { name: label })}
          onClick={() => onChange(undefined)}>
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      </section>
      {invalid && <p id={id} role="alert" className="mt-1 text-sm text-destructive">{t("beta5.persInvalidColor")}</p>}
    </fieldset>
  );
}

// The sample gets the same preset / high-contrast variants as the app.
// Only valid custom values enter the SVG. Editing never mutates <html>.
function ThemeSample({ theme, dark, onBackground }: {
  theme: Personalization["theme"];
  dark: boolean;
  onBackground: (value: string) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const contrast = getContrast();
  const hex = normalizeHexColor(theme.primary);
  const preset = hex ? accentPresetForHex(hex) : getAccent();
  const custom = hex && !preset ? hex : null;
  const accent = custom ?? "var(--primary)";
  const ink = custom ? accentForeground(custom) : "var(--primary-foreground)";
  const radius = theme.radius ?? 12;
  // Read the unmodified token, even if a saved account background is
  // currently applied inline to the document root.
  useEffect(() => {
    if (svg.current) onBackground(getComputedStyle(svg.current).getPropertyValue("--background").trim());
  }, [dark, contrast, onBackground]);
  return (
    <figure className="mx-auto w-full max-w-sm self-start rounded-xl border border-border bg-muted/40 p-2.5 @sm:p-3 @xl:order-last">
      <figcaption className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-1 text-sm font-semibold wrap-anywhere">
        {t("settings.livePreview")}
        <small className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          {dark ? <Moon className="size-4" aria-hidden="true" /> : <Sun className="size-4" aria-hidden="true" />}
          {t(dark ? "common.themeDark" : "common.themeLight")}
        </small>
      </figcaption>
      <svg ref={svg} role="img" aria-label={t("settings.livePreview")} viewBox="0 0 320 224"
        data-theme-preview="" data-accent={preset ?? undefined} data-contrast={contrast}
        className={`w-full rounded-xl border border-border ${dark ? "dark" : ""}`}>
        <rect width="320" height="224" fill={normalizeHexColor(theme.background) ?? "var(--background)"} />
        <rect x="22" y="18" width="276" height="188" rx={radius} stroke="var(--border)" fill="var(--card)" />
        <circle cx="54" cy="50" r="16" fill={accent} />
        <path d="M47 54l5-8 4 5 3-4 4 7" fill="none" stroke={ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <g fill="var(--foreground)">
          <rect x="80" y="40" width="78" height="7" rx="3.5" opacity=".8" />
          <rect x="80" y="54" width="52" height="5" rx="2.5" opacity=".35" />
        </g>
        <rect x="224" y="38" width="58" height="24" rx={Math.min(radius, 12)} fill={accent} />
        <path d="M247 50h12m-6-6v12" fill="none" stroke={ink} strokeWidth="2" strokeLinecap="round" />
        <clipPath id={id}><rect x="38" y="78" width="244" height="82" rx={radius} /></clipPath>
        <g clipPath={`url(#${id})`} fill={accent}>
          <path d="M38 78h244v82H38z" opacity=".12" />
          <circle cx="206" cy="110" r="19" opacity=".6" />
          <path d="M38 109Q68 85 109 111T196 119T282 99V160H38Z" opacity=".28" />
          <path d="M38 138Q84 102 151 126T254 122L282 111V160H38Z" opacity=".56" />
          <path d="M38 129Q83 151 118 144T202 143Q241 148 282 122V160H38Z" />
          <path d="M135 96q3 0 5 3 2-3 5-3m-25 7q3 0 5 3 2-3 5-3" stroke="var(--foreground)" opacity=".6" strokeWidth="1.5" fill="none" strokeLinecap="round" />
        </g>
        <Heart x="38" y="175" width="16" height="16" color={accent} fill={accent} />
        <MessageCircle x="71" y="175" width="16" height="16" color="var(--muted-foreground)" />
        <Bookmark x="266" y="175" width="16" height="16" color="var(--muted-foreground)" />
      </svg>
    </figure>
  );
}

export function ThemeEditor({ prefs, update, suppressed }: {
  prefs: Personalization;
  update: (changes: Partial<Personalization>) => void;
  suppressed: boolean;
}) {
  const { t, formatNumber } = useI18n();
  const { resolvedTheme } = useTheme();
  const [background, setBackground] = useState("");
  const { theme, autoTheme, lightStartMin, darkStartMin } = prefs;
  const mode = autoTheme ? autoThemeAt(localMinute(), lightStartMin, darkStartMin) : resolvedTheme;
  const preset = accentPresetForHex(normalizeHexColor(theme.primary));
  const radius = theme.radius ?? 12;
  const radiusLabel = t("beta5.persRadiusValue", { size: formatNumber(radius) });
  const change = (patch: Personalization["theme"]) => update({ theme: { ...theme, ...patch } });
  const sameTimes = autoTheme && lightStartMin === darkStartMin;
  return (
    <section className="settings-panel @container" aria-labelledby="color-title">
      <header className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="v3-section-title" id="color-title" tabIndex={-1}>{t("beta5.persTheme")}</h2>
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground"
          onClick={() => update({ theme: {} })}>
          <RotateCcw aria-hidden="true" /> {t("beta5.persResetTheme")}
        </Button>
      </header>
      {suppressed && (
        <p role="status" className="mt-2 rounded-xl bg-muted p-3 text-sm leading-6">
          {t("beta5.persSuppressedNote")}
        </p>
      )}
      <section className="mt-3 grid min-w-0 gap-4 @xl:grid-cols-2 @2xl:gap-8">
        <ThemeSample theme={theme} dark={mode === "dark"} onBackground={setBackground} />
        <section className="min-w-0 space-y-4">
          <fieldset className="min-w-0">
            <legend className="mb-2 flex w-full flex-wrap items-center justify-between gap-1 text-sm font-medium">
              {t("beta5.persPresets")}
              {!theme.primary && <small className="text-xs text-muted-foreground">{t("beta5.persDevice")}</small>}
            </legend>
            <section className="grid min-w-0 grid-cols-3 gap-1.5 @sm:gap-2">
              {presets.map(([value, name]) => (
                <label key={value} className="relative flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-border px-1 py-2 text-center text-xs font-medium wrap-anywhere hover:bg-muted has-checked:border-ring has-checked:bg-accent has-checked:text-primary-text has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring @2xl:gap-2 @2xl:text-sm">
                  <input type="radio" name="accent" value={value} checked={preset === value}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    onChange={() => change({ primary: ACCENT_PRESET_HEX[value].toUpperCase() })} />
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 rounded-full ring-1 ring-foreground/30">
                    <circle cx="12" cy="12" r="11" fill={ACCENT_PRESET_HEX[value]} />
                    {preset === value && <Check x="3" y="3" width="18" height="18" strokeWidth="3" color="white" />}
                  </svg>
                  {t(name)}
                </label>
              ))}
            </section>
          </fieldset>
          <ColorField label={t("beta5.persPrimary")} value={theme.primary}
            fallback={ACCENT_PRESET_HEX[getAccent()]} onChange={primary => change({ primary })} />
          <ColorField label={t("beta5.persBackground")} value={theme.background}
            fallback={background} onChange={background => change({ background })} />
          <label className="block text-sm font-medium">
            <small aria-hidden="true" className="float-end rounded-md bg-muted px-2 py-0.5 font-mono text-xs tabular-nums">{radiusLabel}</small>
            {t("beta5.persRadius")}
            <input type="range" min={0} max={24} value={radius}
              aria-label={t("beta5.persRadius")} aria-valuetext={radiusLabel} className="block min-h-11 w-full cursor-pointer accent-primary"
              onChange={event => change({ radius: event.target.valueAsNumber })} />
          </label>
        </section>
      </section>
      <section className="mt-3 border-t border-border pt-3">
        <header className="flex min-h-11 items-center justify-between gap-4">
          <label htmlFor="schedule" className="inline-flex items-center gap-2 text-sm font-semibold">
            <Moon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {t("beta5.persAutoTheme")}
          </label>
          <Switch id="schedule" checked={autoTheme} onCheckedChange={autoTheme => update({ autoTheme })} />
        </header>
        {autoTheme && (
          <fieldset className="mt-2 grid min-w-0 gap-3 @xs:grid-cols-2">
            {([["lightStartMin", "beta5.persLightFrom"], ["darkStartMin", "beta5.persDarkFrom"]] as const).map(([field, key]) => (
              <label className="min-w-0 space-y-1.5 text-sm font-medium" key={field}>
                {t(key)}
                <Input type="time" required value={minuteToTime(prefs[field])}
                  aria-invalid={sameTimes || undefined} aria-describedby={sameTimes ? "time-error" : undefined}
                  onChange={event => update({ [field]: timeToMinute(event.target.value) ?? prefs[field] })} />
              </label>
            ))}
            {sameTimes && <p role="alert" id="time-error" className="col-span-full text-sm text-destructive">{t("beta5.persTimes")}</p>}
          </fieldset>
        )}
      </section>
    </section>
  );
}
