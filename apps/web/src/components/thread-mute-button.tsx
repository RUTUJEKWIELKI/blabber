import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

export function ThreadMuteButton({ postId }: { postId: string }) {
  const { t, tError } = useI18n();
  const client = useQueryClient();
  const state = useQuery({
    ...trpc.beta5.notifThreadState.queryOptions({ postId }),
    refetchOnMount: "always", staleTime: 0, gcTime: 0,
  });
  const update = useMutation(trpc.beta5.notifMuteThread.mutationOptions({
    onError: error => toast.error(tError(error)),
    // A lost response can follow a successful write. Re-read authoritative
    // state, including related roots, without refreshing the entire feed.
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries(trpc.beta5.notifThreadState.queryFilter()),
        client.invalidateQueries(trpc.beta5.notifCenter.queryFilter()),
        client.invalidateQueries(trpc.notification.pathFilter()),
      ]);
    },
  }));
  if (!state.isFetchedAfterMount || state.isError || typeof state.data?.muted !== "boolean") return null;
  const muted = state.data.muted;
  const Icon = muted ? Volume2 : VolumeX;
  return (
    <Button
      type="button" variant="ghost" size="sm"
      className="min-h-11 max-w-full gap-2 rounded-full whitespace-normal text-muted-foreground"
      disabled={update.isPending || state.isFetching}
      onClick={() => update.mutate({ threadKey: postId, muted: !muted })}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {t(muted ? "beta5.notifUnmuteThread" : "beta5.notifMuteThread")}
    </Button>
  );
}
