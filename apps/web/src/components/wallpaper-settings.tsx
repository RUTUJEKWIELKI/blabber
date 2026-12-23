import { Switch } from "@blabber/ui/components/switch";
import { Check, Image, ImagePlus, Trash2 } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { useI18n } from "@/lib/i18n";
import { deletePhoto, PHOTO_SLOTS, readPhoto, savePhoto, type PhotoSlot } from "@/lib/local-wallpaper";
import { getWallpaper, isWallpaperEnabled, setWallpaper, setWallpaperEnabled, WALLPAPERS } from "@/lib/preferences";

function savedSlots() {
  return PHOTO_SLOTS.filter(id => readPhoto(id));
}

export function WallpaperSettings() {
  const { t, formatNumber } = useI18n();
  const [enabled, setEnabled] = useState(isWallpaperEnabled);
  const [selected, select] = useState(getWallpaper);

  const [photos, setPhotos] = useState(savedSlots);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function add(file: File) {
    setFailed(false);
    setBusy(true);
    try {
      const slot = await savePhoto(file);
      setPhotos(savedSlots());
      setWallpaper(slot);
      select(slot);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function remove(slot: PhotoSlot) {
    try {
      deletePhoto(slot);
      if (selected === slot) {
        setWallpaper(WALLPAPERS[0]);
        select(WALLPAPERS[0]);
      }
      setPhotos(savedSlots());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return (
    <section className="settings-panel @container" aria-labelledby="wallpaper-title">
      <header className="flex min-h-11 items-center justify-between gap-4">
        <h2 className="v3-section-title" id="wallpaper-title" tabIndex={-1}>
          <label className="inline-flex items-center gap-2" htmlFor="wallpaper-enabled"><Image aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />{t("wallpaper.title")}</label>
        </h2>
        <Switch id="wallpaper-enabled" checked={enabled} disabled={busy}
          aria-describedby="wallpaper-local" aria-labelledby="wallpaper-title"
          onCheckedChange={value => {
            setWallpaperEnabled(value);
            setEnabled(value);
          }} />
      </header>
      <p id="wallpaper-local" className="mt-1 text-sm leading-6 text-muted-foreground">
        {t("wallpaper.local")}
      </p>
      {enabled && (
        <>
          <fieldset aria-labelledby="wallpaper-title" className="mt-4 grid min-w-0 grid-cols-2 gap-x-3 gap-y-4 @sm:grid-cols-3 @3xl:grid-cols-6">
            {WALLPAPERS.map(value => (
              <label key={value} className="wallpaper-option @max-xs:text-xs!" data-wallpaper={value}>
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
                {value === WALLPAPERS[0] && <small className="rounded bg-muted px-1 text-[.6875rem] font-normal text-muted-foreground">{t("wallpaper.default")}</small>}
              </label>
            ))}
            {photos.map((slot, index) => {
              const name = `${t("wallpaper.photo")} ${formatNumber(index + 1)}`;
              return (
                <div key={slot} className="relative">
                  <label className="wallpaper-option @max-xs:text-xs!" style={{ "--wallpaper": `url("${readPhoto(slot)}")` } as CSSProperties}>
                    <input type="radio" name="wallpaper" className="sr-only" checked={selected === slot}
                      onChange={() => { setWallpaper(slot); select(slot); }} />
                    {selected === slot && <Check className="absolute top-2 left-2 size-6 rounded-full bg-card p-1 text-foreground" aria-hidden="true" />}
                    {name}
                  </label>
                  <button type="button" disabled={busy} aria-label={`${t("common.delete")} · ${name}`}
                    onClick={() => remove(slot)} className="absolute top-1 right-1 grid size-11 cursor-pointer place-items-center rounded-full bg-card text-destructive shadow-sm">
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </fieldset>
          <footer className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-4 text-sm text-muted-foreground">
            {photos.length < PHOTO_SLOTS.length ? <>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border px-4 font-medium text-primary-text hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
                <ImagePlus className="size-4" aria-hidden="true" />
                {busy ? t("common.loading") : t("wallpaper.add")}
                <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void add(file);
                  }} />
              </label>
              <span>{t("wallpaper.formats")}</span>
            </> : <span>{t("wallpaper.full")}</span>}
            <span className="ms-auto rounded-full bg-muted px-2.5 py-1 text-xs tabular-nums">{formatNumber(photos.length)} / {formatNumber(PHOTO_SLOTS.length)}</span>
          </footer>
          {failed && <p role="alert" className="mt-2 text-sm text-destructive">{t("wallpaper.error")}</p>}
        </>
      )}
    </section>
  );
}
