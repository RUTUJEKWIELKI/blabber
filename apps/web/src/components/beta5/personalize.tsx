import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls, LoadingLine, panelCls } from "@/components/extras/shared";
import {
  applyPersonalization, DEFAULT_PERSONALIZATION, downloadJson, minuteToTime,
  parsePersonalizationImport, personalizationThemeFingerprint, timeToMinute,
  type Personalization,
} from "@/lib/beta5";
import {
  accentPresetForHex, isPersonalizationThemeSuppressed,
  markPersonalizationThemeApplied, setAccent,
} from "@/lib/preferences";
import { normalizeHexColor } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { CUSTOMIZABLE_SHORTCUTS, validateCustomShortcuts } from "@/lib/shortcuts";
import { trpc } from "@/utils/trpc";
import { useTheme } from "@/components/theme-provider";

export const SIDEBAR_MODULES = [
  "home", "explore", "search", "notifications", "messages", "bookmarks",
  "drafts", "profile", "live", "daily", "projects", "friends", "common",
  "media", "personalize", "settings",
] as const;
export const DEFAULT_PAGES = [
  "home", "explore", "search", "notifications", "messages", "bookmarks",
  "profile", "common", "media",
] as const;

const moduleLabelKey = (module: string): MessageKey =>
  (module === "common" ? "beta5.navCommon"
    : module === "media" ? "beta5.navMedia"
    : module === "personalize" ? "beta5.navPersonalize"
    : module === "home" ? "nav.homeShort"
    : `nav.${module}`) as MessageKey;

export function Personalize() {
  const { t, tError } = useI18n();
  const { setTheme } = useTheme();
  const queryClient = useQueryClient();
  const remote = useQuery(trpc.beta5.personalization.queryOptions());
  const [prefs, setPrefs] = useState<Personalization>(DEFAULT_PERSONALIZATION);
  const [hydrated, setHydrated] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Hydrate exactly once from the saved values. Re-running on every
  // refetch used to overwrite unsaved edits (and, after Save, could
  // resurrect stale values); the form only ever shows saved values
  // plus the user's own edits on top.
  useEffect(() => {
    if (!remote.data || hydrated) return;
    setPrefs({
      theme: remote.data.theme, autoTheme: remote.data.autoTheme,
      lightStartMin: remote.data.lightStartMin, darkStartMin: remote.data.darkStartMin,
      sidebar: remote.data.sidebar, defaultPage: remote.data.defaultPage,
      hiddenModules: remote.data.hiddenModules, shortcuts: remote.data.shortcuts,
    });
    setHydrated(true);
  }, [remote.data, hydrated]);

  const save = useMutation(trpc.beta5.personalizationSave.mutationOptions({
    onSuccess: (_data, variables) => {
      // Explicit Save = re-choosing what is shown: end the redesign
      // suppression and apply exactly these values, accent included.
      markPersonalizationThemeApplied();
      const saved = variables as Personalization;
      const preset = accentPresetForHex(saved.theme.primary);
      if (preset) setAccent(preset);
      const choice = applyPersonalization(saved);
      if (choice) setTheme(choice);
      toast.success(t("beta5.persSaved"));
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(tError(error as never)),
  }));

  if (remote.isPending || (remote.data && !hydrated)) return <LoadingLine />;
  if (remote.isError || !remote.data) {
    // Never render the form with defaults over saved values: a Save
    // from that state would overwrite the account's personalization.
    return (
      <div role="alert" className={panelCls}>
        <p className="text-sm leading-6 text-muted-foreground">{t("beta5.persLoadFailed")}</p>
        <Button
          type="button"
          variant="outline"
          className="mt-3 min-h-11 rounded-full font-semibold"
          disabled={remote.isFetching}
          onClick={() => void remote.refetch()}
        >
          {t("common.tryAgain")}
        </Button>
      </div>
    );
  }
  const themeSuppressed = isPersonalizationThemeSuppressed(
    personalizationThemeFingerprint({
      ...prefs,
      theme: remote.data.theme, autoTheme: remote.data.autoTheme,
      lightStartMin: remote.data.lightStartMin, darkStartMin: remote.data.darkStartMin,
    }),
  );
  const hidden = new Set([...(prefs.sidebar.hidden ?? []), ...prefs.hiddenModules]);
  const order = [...(prefs.sidebar.order ?? []), ...SIDEBAR_MODULES]
    .filter((m, i, arr) => arr.indexOf(m) === i);

  const moveModule = (module: string, delta: number) => {
    const next = [...order];
    const index = next.indexOf(module);
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    setPrefs((p) => ({ ...p, sidebar: { ...p.sidebar, order: next } }));
  };

  const shortcutErrors = validateCustomShortcuts(prefs.shortcuts);
  const hasShortcutErrors = Object.keys(shortcutErrors).length > 0;

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({
          theme: {
            ...prefs.theme,
            primary: normalizeHexColor(prefs.theme.primary) ?? prefs.theme.primary,
            background: normalizeHexColor(prefs.theme.background) ?? prefs.theme.background,
          }, autoTheme: prefs.autoTheme,
          lightStartMin: prefs.lightStartMin, darkStartMin: prefs.darkStartMin,
          sidebar: { order: prefs.sidebar.order ?? [], hidden: prefs.sidebar.hidden ?? [] },
          defaultPage: prefs.defaultPage as (typeof DEFAULT_PAGES)[number],
          hiddenModules: prefs.hiddenModules as (typeof SIDEBAR_MODULES)[number][],
          shortcuts: prefs.shortcuts,
        });
      }}
    >
      <section className={panelCls} aria-label={t("beta5.persTheme")}>
        <h2 className="text-[17px] leading-6 font-semibold">{t("beta5.persTheme")}</h2>
        {themeSuppressed && (
          <p role="status" className="mt-2 rounded-xl border border-border bg-muted px-3 py-2 text-sm leading-6 text-muted-foreground">
            {t("beta5.persSuppressedNote")}
          </p>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className={labelCls}>{t("beta5.persPrimary")}
            <span className="mt-1 flex items-center gap-2">
              <input type="color" aria-label={t("beta5.persPrimary")}
                value={(normalizeHexColor(prefs.theme.primary) ?? "#149BF3").toLowerCase()}
                onChange={(e) => setPrefs((p) => ({ ...p, theme: { ...p.theme, primary: e.target.value } }))}
                className="min-h-11 w-14 cursor-pointer rounded-xl border border-border bg-card" />
              <input value={normalizeHexColor(prefs.theme.primary) ?? prefs.theme.primary ?? ""} placeholder="#149BF3"
                aria-label={t("beta5.persPrimary")} className={inputCls}
                onChange={(e) => setPrefs((p) => ({
                  ...p, theme: { ...p.theme, primary: e.target.value || undefined },
                }))} />
            </span>
          </label>
          <label className={labelCls}>{t("beta5.persBackground")}
            <span className="mt-1 flex items-center gap-2">
              <input type="color" aria-label={t("beta5.persBackground")}
                value={(normalizeHexColor(prefs.theme.background) ?? "#F7F8FA").toLowerCase()}
                onChange={(e) => setPrefs((p) => ({ ...p, theme: { ...p.theme, background: e.target.value } }))}
                className="min-h-11 w-14 cursor-pointer rounded-xl border border-border bg-card" />
              <input value={normalizeHexColor(prefs.theme.background) ?? prefs.theme.background ?? ""} placeholder="#F7F8FA"
                aria-label={t("beta5.persBackground")} className={inputCls}
                onChange={(e) => setPrefs((p) => ({
                  ...p, theme: { ...p.theme, background: e.target.value || undefined },
                }))} />
            </span>
          </label>
          <label className={labelCls}>{t("beta5.persRadius")}: {prefs.theme.radius ?? 12}px
            <input type="range" min={0} max={24} value={prefs.theme.radius ?? 12}
              aria-label={t("beta5.persRadius")} className="mt-1 min-h-11 w-full"
              onChange={(e) => setPrefs((p) => ({
                ...p, theme: { ...p.theme, radius: Number(e.target.value) },
              }))} />
          </label>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={prefs.autoTheme} className="size-4 accent-primary"
              onChange={(e) => setPrefs((p) => ({ ...p, autoTheme: e.target.checked }))} />
            {t("beta5.persAutoTheme")}
          </label>
          <label className={labelCls}>{t("beta5.persLightFrom")}
            <input type="time" value={minuteToTime(prefs.lightStartMin)} className={inputCls} disabled={!prefs.autoTheme}
              onChange={(e) => setPrefs((p) => ({
                ...p, lightStartMin: timeToMinute(e.target.value) ?? p.lightStartMin,
              }))} />
          </label>
          <label className={labelCls}>{t("beta5.persDarkFrom")}
            <input type="time" value={minuteToTime(prefs.darkStartMin)} className={inputCls} disabled={!prefs.autoTheme}
              onChange={(e) => setPrefs((p) => ({
                ...p, darkStartMin: timeToMinute(e.target.value) ?? p.darkStartMin,
              }))} />
          </label>
        </div>
        <label className={`${labelCls} mt-4 max-w-xs`}>{t("beta5.persDefaultPage")}
          <Select value={prefs.defaultPage} className={inputCls}
            onChange={(e) => setPrefs((p) => ({ ...p, defaultPage: e.target.value }))}>
            {DEFAULT_PAGES.map((page) => (
              <option key={page} value={page}>{t(moduleLabelKey(page))}</option>
            ))}
          </Select>
        </label>
      </section>

      <section className={panelCls} aria-label={t("beta5.persSidebar")}>
        <h2 className="text-[17px] leading-6 font-semibold">{t("beta5.persSidebar")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("beta5.persSidebarBody")}</p>
        <ul className="mt-3 divide-y divide-border rounded-2xl border border-border">
          {order.map((module, index) => (
            <li key={module} className="flex items-center gap-2 px-3 py-1">
              <label className="flex min-h-11 flex-1 items-center gap-2 text-sm">
                <input type="checkbox" checked={!hidden.has(module)} className="size-4 accent-primary"
                  onChange={(e) => setPrefs((p) => ({
                    ...p,
                    hiddenModules: e.target.checked
                      ? p.hiddenModules.filter((m) => m !== module)
                      : [...new Set([...p.hiddenModules, module])],
                    sidebar: {
                      ...p.sidebar,
                      hidden: (p.sidebar.hidden ?? []).filter((m) => m !== module),
                    },
                  }))} />
                {t(moduleLabelKey(module))}
              </label>
              <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 rounded-full font-semibold"
                aria-label={`${t("beta5.mediaMoveLeft")} ${t(moduleLabelKey(module))}`}
                disabled={index === 0} onClick={() => moveModule(module, -1)}>↑</Button>
              <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 rounded-full font-semibold"
                aria-label={`${t("beta5.mediaMoveRight")} ${t(moduleLabelKey(module))}`}
                disabled={index === order.length - 1} onClick={() => moveModule(module, 1)}>↓</Button>
            </li>
          ))}
        </ul>
      </section>

      <section className={panelCls} aria-label={t("beta5.persShortcuts")}>
        <h2 className="text-[17px] leading-6 font-semibold">{t("beta5.persShortcuts")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("beta5.persShortcutHint")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {CUSTOMIZABLE_SHORTCUTS.map((destination) => {
            const error = shortcutErrors[destination.id];
            const errorId = `shortcut-error-${destination.id}`;
            return (
              <label key={destination.id} className={labelCls}>
                g + {t(destination.labelKey)}
                <input
                  value={prefs.shortcuts[destination.id] ?? ""} maxLength={1}
                  aria-label={`g + ${t(destination.labelKey)}`}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  placeholder={destination.defaultKey} className={inputCls}
                  onChange={(e) => setPrefs((p) => ({
                    ...p,
                    shortcuts: { ...p.shortcuts, [destination.id]: e.target.value.toLowerCase() },
                  }))}
                />
                {error && (
                  <span id={errorId} role="alert" className="mt-1 block text-sm font-normal text-destructive">
                    {error.kind === "invalid"
                      ? t("beta5.persShortcutInvalid")
                      : t("beta5.persShortcutConflict", {
                          key: error.key,
                          name: t(error.conflictsWith.labelKey),
                        })}
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={save.isPending || hasShortcutErrors}>
          {save.isPending ? t("common.saving") : t("common.save")}
        </Button>
        <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold"
          onClick={() => downloadJson("incommon-personalization.json", prefs)}>
          <Download className="size-4" aria-hidden="true" /> {t("beta5.persExport")}
        </Button>
        <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold"
          onClick={() => fileRef.current?.click()}>
          <Upload className="size-4" aria-hidden="true" /> {t("beta5.persImport")}
        </Button>
        <input
          ref={fileRef} type="file" accept="application/json" className="sr-only"
          aria-label={t("beta5.persImport")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            void file.text().then((text) => {
              const parsed = parsePersonalizationImport(text);
              if (!parsed) { toast.error(t("beta5.persImportError")); return; }
              setPrefs(parsed);
              // Import only fills the form; it is not saved/applied yet.
              toast.info(t("beta5.persImportReady"));
            });
            e.target.value = "";
          }}
        />
      </div>
    </form>
  );
}
