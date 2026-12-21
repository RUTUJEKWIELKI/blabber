import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { Shield } from "lucide-react";
import { toast } from "sonner";
import { contentPreferencesKey, useContentPreferences } from "@/lib/content-preferences";
import { useI18n } from "@/lib/i18n";
import { warningLabels } from "@/lib/i18n/content-warnings";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import { SettingsChoiceRow } from "./settings-choice-row";

export function ContentPreferenceSettings({ viewerId }: { viewerId: string }) {
  const { t, tError, language } = useI18n();
  const labels = warningLabels(language);
  const title = useId();
  const cache = useQueryClient();
  const prefs = useContentPreferences(viewerId);
  const save = useMutation(trpc.account.setContentPreferences.mutationOptions({
    onSuccess: async (next) => {
      await cache.cancelQueries({ queryKey: contentPreferencesKey(viewerId), exact: true });
      const current = cachedViewer(cache);
      if (current !== undefined && current !== viewerId) return;
      cache.setQueryData(contentPreferencesKey(viewerId), next);
      void cache.invalidateQueries({ queryKey: trpc.post.list.pathKey() });
      void cache.invalidateQueries({ queryKey: trpc.post.newSince.pathKey() });
      void cache.invalidateQueries({ queryKey: trpc.post.byId.pathKey() });
    },
    onError: (error) => toast.error(tError(error)),
  }));
  const data = prefs.data;
  return (
    <section aria-labelledby={title} className="space-y-2">
      <h3 id={title} className="flex items-center gap-2 font-semibold"><Shield className="size-4 text-primary-text" aria-hidden="true" />{labels.title}</h3>
      <p className="text-sm leading-6 text-muted-foreground">{labels.explanation}</p>
      {prefs.isPending ? <p role="status">{t("settings.loadingSafety")}</p> : prefs.isError || !data ? (
        <p role="alert" className="text-sm text-destructive">{t("settings.couldNotLoadSafety")} <button type="button" className="min-h-11 underline" onClick={() => void prefs.refetch()}>{t("common.tryAgain")}</button></p>
      ) : <>
        <SettingsChoiceRow label={labels.display} value={data.display} disabled={save.isPending}
          options={[{ value: "blur", label: labels.cover }, { value: "hide", label: labels.hide }]}
          onChange={display => { if (display !== data.display) save.mutate({ display, recommendations: data.recommendations }); }} />
        <SettingsChoiceRow label={t("home.forYou")} value={data.recommendations} disabled={save.isPending}
          options={[{ value: "less", label: labels.less }, { value: "standard", label: labels.standard }]}
          onChange={recommendations => { if (recommendations !== data.recommendations) save.mutate({ display: data.display, recommendations }); }} />
      </>}
    </section>
  );
}
