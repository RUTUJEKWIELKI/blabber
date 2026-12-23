import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { groupInvitePreferenceLabels } from "@/lib/i18n/group-invite-preference";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import { SettingsChoiceRow } from "./settings-choice-row";

const audiences = ["everyone", "mutuals", "nobody"] as const;

export function GroupInvitePreference({ viewerId }: { viewerId: string }) {
  const { language, t, tError } = useI18n();
  const labels = groupInvitePreferenceLabels(language);
  const cache = useQueryClient();
  const input = { userId: viewerId };
  const key = trpc.account.groupInvitePreference.queryKey(input);
  const query = useQuery(trpc.account.groupInvitePreference.queryOptions(input));
  const save = useMutation(trpc.account.setGroupInvitePreference.mutationOptions({
    onSuccess: async (result) => {
      await cache.cancelQueries({ queryKey: key, exact: true });
      const current = cachedViewer(cache);
      if (current !== undefined && current !== viewerId) return;
      cache.setQueryData(key, result);
      // A stricter policy also closes pending invitations.
      void cache.invalidateQueries({ queryKey: trpc.groupInvitations.list.pathKey() });
      toast.success(t("account.saved"));
    },
    onError: (error) => {
      if (cachedViewer(cache) === undefined || cachedViewer(cache) === viewerId) {
        toast.error(tError(error));
        void query.refetch();
      }
    },
  }));
  const data = query.data;
  return (
    <section id="settings-group-invite-preference" tabIndex={-1} aria-label={labels.title} className="min-w-0 pb-3">
      {query.isPending || query.isError || !data ? <>
        <p className="pt-3 text-sm font-medium">{labels.title}</p>
        {query.isPending ? <p role="status">{t("common.loading")}</p> : (
          <p role="alert" className="text-sm text-destructive">
            {t("settings.couldNotLoadSafety")}{" "}
            <button type="button" className="min-h-11 underline" onClick={() => void query.refetch()}>{t("common.tryAgain")}</button>
          </p>
        )}
      </> : (
        <SettingsChoiceRow label={labels.title} value={data.audience} disabled={save.isPending}
          options={audiences.map(value => ({ value, label: labels[value] }))}
          onChange={audience => { if (audience !== data.audience) save.mutate({ userId: viewerId, audience }); }} />
      )}
      <p className="pt-2 text-sm leading-5 text-muted-foreground">{labels.help}</p>
    </section>
  );
}
