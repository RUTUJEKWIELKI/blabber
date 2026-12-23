import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Keyboard, Palette, PanelLeft, Undo2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { LoadingLine } from "@/components/extras/shared";
import { useTheme } from "@/components/theme-provider";
import {
  applyPersonalization, downloadJson, parsePersonalizationImport,
  personalizationThemeFingerprint, type Personalization,
} from "@/lib/beta5";
import { normalizeHexColor } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  accentPresetForHex, getAccent, getAccountScope, isPersonalizationThemeSuppressed,
  markPersonalizationThemeApplied, setAccent,
} from "@/lib/preferences";
import { validateCustomShortcuts } from "@/lib/shortcuts";
import { trpc } from "@/utils/trpc";

import { DEFAULT_PAGES, NavigationEditor, ShortcutEditor } from "./personalize-navigation";
import { invalidColor, ThemeEditor } from "./personalize-theme";

// Legacy field in the API. New menu choices are stored in sidebar.hidden.
export const SIDEBAR_MODULES = [
  "home", "explore", "search", "notifications", "messages", "bookmarks",
  "drafts", "profile", "live", "daily", "projects", "friends", "common",
  "media", "personalize", "settings",
] as const;

export { DEFAULT_PAGES };

// Keep feedback clear of the mobile Save / Discard actions.
const notice = { position: "top-center" } as const;

function payload(prefs: Personalization) {
  return {
    theme: {
      primary: normalizeHexColor(prefs.theme.primary) ?? undefined,
      background: normalizeHexColor(prefs.theme.background) ?? undefined,
      radius: prefs.theme.radius,
    },
    autoTheme: prefs.autoTheme,
    lightStartMin: prefs.lightStartMin,
    darkStartMin: prefs.darkStartMin,
    sidebar: { order: prefs.sidebar.order ?? [], hidden: prefs.sidebar.hidden ?? [] },
    defaultPage: prefs.defaultPage as (typeof DEFAULT_PAGES)[number],
    hiddenModules: prefs.hiddenModules as (typeof SIDEBAR_MODULES)[number][],
    shortcuts: prefs.shortcuts,
  };
}

// Validate the original JSON before the permissive legacy decoder strips
// malformed values. A bad file must never replace a valid in-progress draft.
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const minute = z.number().int().min(0).max(1439);
const links = z.array(z.string().min(1).max(40)).max(20);
const importSchema = z.strictObject({
  theme: z.strictObject({
    primary: color, background: color, radius: z.number().int().min(0).max(24),
  }).partial(),
  autoTheme: z.boolean(),
  lightStartMin: minute,
  darkStartMin: minute,
  sidebar: z.strictObject({ order: links, hidden: links }).partial(),
  defaultPage: z.enum(DEFAULT_PAGES),
  hiddenModules: z.array(z.enum(SIDEBAR_MODULES)).max(16),
  shortcuts: z.record(z.string().min(1).max(40), z.string().min(1).max(3).regex(/\S/)),
}).partial();

function validImport(source: Record<string, unknown>) {
  return Object.keys(source).length > 0 && importSchema.safeParse(source).success;
}

export function Personalize() {
  const { t, tError } = useI18n();
  const { setTheme } = useTheme();
  const queryClient = useQueryClient();
  const remote = useQuery(trpc.beta5.personalization.queryOptions());
  const [draft, setDraft] = useState<Personalization | null>(null);
  const [reading, setReading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = useMutation(trpc.beta5.personalizationSave.mutationOptions({
    onMutate: () => getAccountScope(),
    onSuccess: (_data, input, account) => {
      if (account !== getAccountScope()) return;
      const saved = { ...input, theme: input.theme ?? {}, sidebar: input.sidebar ?? {} };
      // The form is a draft. Only a successful explicit save overrides a
      // suppressed legacy theme or a device-level Appearance preference.
      markPersonalizationThemeApplied();
      const preset = accentPresetForHex(saved.theme.primary);
      if (preset || !saved.theme.primary) setAccent(preset ?? getAccent());
      const choice = applyPersonalization(saved);
      if (choice) setTheme(choice);
      const queryKey = trpc.beta5.personalization.queryKey();
      queryClient.setQueryData(queryKey, current => current && { ...current, ...saved });
      setDraft(null);
      toast.success(t("beta5.persSaved"), notice);
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: error => toast.error(tError(error), notice),
  }));

  if (remote.isPending) return <LoadingLine />;
  if (remote.isError || !remote.data) {
    // Don't render writable defaults over a failed account read.
    return (
      <section role="alert" className="settings-panel">
        <p className="text-sm leading-6 text-muted-foreground">{t("beta5.persLoadFailed")}</p>
        <Button type="button" variant="outline" className="mt-3" disabled={remote.isFetching}
          onClick={() => void remote.refetch()}>
          {t("common.tryAgain")}
        </Button>
      </section>
    );
  }

  // Follow refetches only until the first edit. Discard restores the
  // latest account version, not a stale snapshot taken at mount.
  const prefs = draft ?? remote.data;
  const update = (patch: Partial<Personalization>) => setDraft(current => ({ ...(current ?? prefs), ...patch }));
  const suppressed = isPersonalizationThemeSuppressed(personalizationThemeFingerprint(remote.data))
    && Boolean(remote.data.theme.primary || remote.data.theme.background || remote.data.autoTheme);
  const errors = validateCustomShortcuts(prefs.shortcuts);
  const invalid = invalidColor(prefs.theme.primary) || invalidColor(prefs.theme.background)
    || (prefs.autoTheme && prefs.lightStartMin === prefs.darkStartMin) || Object.keys(errors).length > 0;
  const busy = save.isPending || reading;
  const dirty = draft !== null || suppressed;

  async function importFile(file: File) {
    setReading(true);
    try {
      // The schema only stores a handful of colors, times and short IDs.
      const parsed = file.size <= 256 * 1024 ? parsePersonalizationImport(await file.text(), validImport) : null;
      if (!parsed) return toast.error(t("beta5.persImportError"), notice);
      setDraft(parsed);
      toast.info(t("beta5.persImportReady"), notice);
    } catch {
      toast.error(t("beta5.persImportError"), notice);
    } finally {
      setReading(false);
    }
  }

  return (
    <form className="@container space-y-4" aria-busy={busy}
      onSubmit={event => {
        event.preventDefault();
        if (!busy && !invalid && dirty) save.mutate(payload(prefs));
      }}>
      <nav className="personalize-section-index" aria-label={t("beta5.persTitle")}>
        {([[Palette, "color-title", "beta5.persTheme"], [PanelLeft, "more-title", "beta5.persSidebar"], [Keyboard, "keys-title", "beta5.persShortcuts"]] as const).map(([Icon, id, label]) => (
          <a href={`#${id}`} key={id}><Icon aria-hidden="true" />{t(label)}</a>
        ))}
      </nav>
      {/* Reserve the mobile header, bottom navigation and sticky actions when tabbing. */}
      <fieldset disabled={busy}
        className="min-w-0 space-y-4 disabled:opacity-70 [&_:is(input,select,summary,button)]:scroll-mt-16 [&_:is(input,select,summary,button)]:scroll-mb-[calc(12rem+var(--safe-bottom))] md:[&_:is(input,select,summary,button)]:scroll-mb-24">
        <ThemeEditor prefs={prefs} update={update} suppressed={suppressed} />
        <NavigationEditor prefs={prefs} update={update} />
        <ShortcutEditor prefs={prefs} update={update} errors={errors} />
        <section className="grid min-w-0 gap-2 rounded-2xl border border-border bg-card p-2 @sm:grid-cols-2">
          <Button type="button" variant="outline" disabled={invalid}
            onClick={() => downloadJson("incommon-personalization.json", payload(prefs))}>
            <Download aria-hidden="true" /> {t("beta5.persExport")}
          </Button>
          <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
            <Upload aria-hidden="true" /> {t("beta5.persImport")}
          </Button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden
            aria-label={t("beta5.persImport")}
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importFile(file);
            }} />
        </section>
      </fieldset>
      <footer className={`flex min-w-0 flex-wrap items-center justify-end gap-2 rounded-2xl border border-border bg-card p-2 ${dirty ? "sticky bottom-[calc(4.5rem+var(--safe-bottom))] z-(--layer-sticky) shadow-(--shadow-popover) md:bottom-3" : ""}`}>
        {draft && <p role="status" className="me-auto min-w-0 basis-full px-2 text-sm text-muted-foreground wrap-anywhere @xl:basis-auto">{t("beta5.persUnsaved")}</p>}
        {draft && (
          <Button type="button" size="sm" variant="ghost" className="min-w-0 shrink px-2 @max-sm:size-11"
            aria-label={t("beta5.persDiscard")} title={t("beta5.persDiscard")}
            disabled={busy} onClick={() => setDraft(null)}>
            <Undo2 aria-hidden="true" /> <strong className="hidden font-medium @sm:inline">{t("beta5.persDiscard")}</strong>
          </Button>
        )}
        <Button type="submit" className="min-w-24 @max-sm:grow" size="sm" disabled={busy || invalid || !dirty}>
          {save.isPending ? t("common.saving") : t("common.save")}
        </Button>
      </footer>
    </form>
  );
}
