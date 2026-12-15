import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useState } from "react";

import { useTheme } from "@/components/theme-provider";
import { useI18n } from "@/lib/i18n";
import { getWallpaper, isWallpaperEnabled, setWallpaper, setWallpaperEnabled, WALLPAPERS } from "@/lib/preferences";

const modes = [
  { id: "light", label: "common.themeLight", icon: Sun },
  { id: "dark", label: "common.themeDark", icon: Moon },
  { id: "system", label: "common.themeSystem", icon: Monitor },
] as const;

export function WallpaperSettings() {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [enabled, setEnabled] = useState(isWallpaperEnabled);
  const [selected, select] = useState(getWallpaper);

  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-(--shadow-card) sm:p-6">
      <fieldset aria-describedby="wallpaper-local">
        <legend className="w-full">
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
            <span className="v3-section-title">{t("wallpaper.title")}</span>
            <input type="checkbox" role="switch" className="peer sr-only" checked={enabled}
              aria-describedby="wallpaper-local"
              onChange={event => {
                setWallpaperEnabled(event.target.checked);
                setEnabled(event.target.checked);
              }} />
            <span aria-hidden="true" className="flex h-6 w-11 shrink-0 items-center rounded-full bg-muted-foreground p-1 peer-checked:justify-end peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
              <span className="size-4 rounded-full bg-white shadow-sm" />
            </span>
          </label>
        </legend>
        <p id="wallpaper-local" className="mt-1 text-sm leading-5 text-muted-foreground">
          {t("wallpaper.local")}
        </p>
        {enabled && <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {WALLPAPERS.map(value => (
            <label key={value} className="wallpaper-option" data-wallpaper={value}>
              <input
                type="radio"
                className="sr-only"
                name="wallpaper"
                value={value}
                checked={selected === value}
                onChange={() => {
                  setWallpaper(value);
                  select(value);
                }}
              />
              {selected === value && <Check className="absolute top-2 right-2 size-6 rounded-full bg-card p-1 text-foreground shadow-sm" strokeWidth={3} aria-hidden="true" />}
              {t(`wallpaper.${value}`)}
              {value === WALLPAPERS[0] && <small className="text-xs font-normal text-muted-foreground">{t("wallpaper.default")}</small>}
            </label>
          ))}
        </section>}
      </fieldset>
      <fieldset className="mt-5 border-t border-border pt-4">
        <legend className="float-left flex min-h-11 items-center pr-3 text-sm font-semibold">{t("wallpaper.theme")}</legend>
        <section className="flex flex-wrap justify-end gap-1">
          {modes.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} aria-pressed={theme === id} onClick={() => setTheme(id)}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-3 text-sm font-medium text-muted-foreground hover:bg-muted aria-pressed:bg-accent aria-pressed:text-primary-text">
              <Icon className="size-4" aria-hidden="true" />
              {t(label)}
            </button>
          ))}
        </section>
      </fieldset>
    </section>
  );
}
