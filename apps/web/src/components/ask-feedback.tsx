import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { toast } from "sonner";

import { formatRelativeTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

// Mount on demand, not on every Explore visit. Re-entering a tab needs
// fresh disclosure checks even when the previous account read the same URL.
export function AskFeedbackList({ mode }: { mode: "mine" | "respond" }) {
  const { t, tError, language } = useI18n();
  const client = useQueryClient();
  const query = useQuery({
    ...trpc.social.askFeedback.queryOptions({ mode }),
    gcTime: 0, staleTime: 0, refetchOnMount: "always",
  });
  const clear = useMutation(trpc.social.pinBestReply.mutationOptions({
    onSuccess: async () => { await client.invalidateQueries(); },
    onError: error => toast.error(tError(error)),
  }));

  if (query.isPaused) return <p role="status">{t("offline.heading")}</p>;
  if (query.isError) return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      {t("extras.loadError")}
      <button type="button" className="min-h-11 font-medium text-primary-text" onClick={() => void query.refetch()}>
        {t("common.tryAgain")}
      </button>
    </div>
  );
  if (!query.isSuccess || !query.isFetchedAfterMount) return <p role="status">{t("common.loading")}</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm leading-6 text-muted-foreground">
        {mode === "mine" ? t("askFeed.mineHint") : t("askFeed.respondHint")}
      </p>
      {!query.data.items.length ? <p role="status" className="py-4 text-sm">{t("askFeed.empty")}</p> : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {query.data.items.map(item => (
            <li key={item.id}>
              <Link to="/posts/$postId" params={{ postId: item.id }}
                className="flex items-center gap-3 rounded-xl p-4 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
                    <bdi className="font-semibold text-foreground [overflow-wrap:anywhere]">{item.authorName}</bdi>
                    <time dateTime={item.createdAt}>{formatRelativeTime(item.createdAt, language)}</time>
                  </div>
                  <p dir="auto" className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{item.content}</p>
                </div>
                <ArrowUpRight aria-hidden="true" className="size-5 shrink-0 text-primary-text" />
              </Link>
              {mode === "mine" && item.staleSelection && (
                <button type="button" className="mx-4 min-h-11 text-sm font-medium text-primary-text"
                  disabled={clear.isPending} onClick={() => clear.mutate({ postId: item.id, replyId: null })}>
                  {t("askFeed.clearUnavailable")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
