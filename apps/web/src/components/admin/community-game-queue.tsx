import { Button } from "@blabber/ui/components/button";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { CommunityGameLaunch, gameDestination } from "@/components/play/community-game-launch";
import { formatDateOnly } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { communityGameReviewCopy } from "@/lib/i18n/community-game-review";
import { gameReportCopy, gameReportReasons } from "@/lib/i18n/community-game-reports";
import { trpc, trpcClient } from "@/utils/trpc";

import { ConfirmButton, EmptyLine, ErrorLine, LoadingLine, panelCls } from "./shared";

type QueueStatus = "pending" | "approved" | "reported";
type Decision = "approve" | "reject" | "remove";

export function CommunityGameQueue({ viewerId }: { viewerId: string }) {
  return <PrivateGameQueue key={viewerId} viewerId={viewerId} />;
}

function PrivateGameQueue({ viewerId }: { viewerId: string }) {
  const { t, tError, language } = useI18n();
  const [intro, pending, published, approve, remove, own, more] = communityGameReviewCopy[language];
  const [status, setStatus] = useState<QueueStatus>("pending");
  const [notice, setNotice] = useState("");
  const cache = useQueryClient();
  const reviewStatus = status === "reported" ? "pending" : status;
  const queue = useInfiniteQuery({
    queryKey: ["community-game-review", viewerId, reviewStatus], enabled: status !== "reported",
    initialPageParam: null as string | null, staleTime: 0, gcTime: 0,
    queryFn: ({ pageParam, signal }) => trpcClient.communityGames.queue.query(
      pageParam ? {status: reviewStatus, cursor: pageParam} : {status: reviewStatus}, {signal}),
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const review = useMutation(trpc.communityGames.review.mutationOptions({
    onSuccess: () => setNotice(t("admin.done")),
    // A concurrent decision can also cause a conflict. Reconcile with
    // authoritative data rather than leaving stale review controls active.
    onSettled: async () => {
      await Promise.all([
        cache.invalidateQueries(trpc.communityGames.pathFilter()),
        cache.invalidateQueries({queryKey: ["community-game-review", viewerId]}),
        cache.invalidateQueries({queryKey: ["community-game-reports", viewerId]}),
        cache.invalidateQueries({queryKey: ["community-games", "directory"]}),
      ]);
    },
  }));
  function decide(id: string, decision: Decision) {
    if (review.isPending) return;
    setNotice("");
    review.mutate({ id, decision });
  }
  function changeStatus(value: QueueStatus) {
    setStatus(value);
    setNotice("");
    review.reset();
  }
  const items = queue.data?.pages.flatMap(page => page.items) ?? [];

  return <section className="space-y-4">
    <p className="text-sm leading-6 text-muted-foreground">{intro}</p>
    <div role="group" aria-label={t("admin.colStatus")} className="flex flex-wrap gap-2">
      {([["pending", pending], ["approved", published], ["reported", t("admin.tabReports")]] as const).map(([value, name]) =>
        <Button type="button" size="sm" key={value} aria-pressed={status === value}
          variant={status === value ? "default" : "outline"} disabled={review.isPending}
          onClick={() => changeStatus(value)}>{name}</Button>)}
    </div>
    {review.isError && <p role="alert" className="text-sm text-destructive">{tError(review.error)}</p>}
    <span role="status" aria-live="polite" className="sr-only">{notice}</span>
    {status === "reported" ? <ReportedGames viewerId={viewerId} busy={review.isPending} remove={remove}
      more={more} onRemove={id => decide(id, "remove")} /> : <>
    {queue.isPending && <LoadingLine />}
    {queue.isError && <div className="space-y-2"><ErrorLine />
      <Button type="button" size="sm" variant="outline" onClick={() => void queue.refetch()}>{t("common.tryAgain")}</Button></div>}
    {queue.isSuccess && !items.length && <EmptyLine />}
    {!queue.isError && !!items.length && <ul className="space-y-3">
      {items.map(item => {
        const destination = gameDestination(item.url);
        const valid = !!destination && destination.host === item.host;
        return <li key={item.id} className={panelCls}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 dir="auto" className="min-w-0 text-base font-semibold wrap-anywhere">{item.title}</h3>
            <time className="text-xs text-muted-foreground" dateTime={item.createdAt}>
              {formatDateOnly(item.createdAt, language)}
            </time>
          </div>
          <p dir="auto" className="mt-1 text-sm leading-6 wrap-anywhere">{item.description}</p>
          <div className="mt-3"><CommunityGameLaunch title={item.title} url={item.url} host={item.host} /></div>
          <div role="group" aria-label={item.title} className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
            {status === "pending" ? <>
              {item.ownerId === viewerId
                ? <p className="text-sm text-muted-foreground">{own}</p>
                : <Button type="button" size="sm" disabled={!valid || review.isPending}
                    onClick={() => decide(item.id, "approve")}>{approve}</Button>}
              <ConfirmButton label={t("admin.actionReject")} disabled={review.isPending}
                onConfirm={() => decide(item.id, "reject")} />
            </> : <ConfirmButton label={remove} disabled={review.isPending}
              onConfirm={() => decide(item.id, "remove")} />}
          </div>
        </li>;
      })}
    </ul>}
    {queue.hasNextPage && !queue.isError && <Button type="button" variant="outline" size="sm"
      disabled={queue.isFetchingNextPage || review.isPending}
      onClick={() => void queue.fetchNextPage()}>{more}</Button>}
    </>}
  </section>;
}

function ReportedGames({ viewerId, remove, more, busy, onRemove }: {
  viewerId: string; remove: string; more: string; busy: boolean; onRemove: (id: string) => void;
}) {
  const { t, language, formatNumber } = useI18n();
  const copy = gameReportCopy(language, t("extras.reasonSpam"), t("extras.reasonOther"));
  const queue = useInfiniteQuery({
    queryKey: ["community-game-reports", viewerId],
    initialPageParam: null as string | null, staleTime: 0, gcTime: 0,
    queryFn: ({ pageParam, signal }) => trpcClient.communityGameReports.queue.query(pageParam ? {cursor: pageParam} : {}, {signal}),
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const items = queue.data?.pages.flatMap(page => page.items) ?? [];
  if (queue.isPending) return <LoadingLine />;
  if (queue.isError) return <div className="space-y-2"><ErrorLine />
    <Button type="button" variant="outline" size="sm" onClick={() => void queue.refetch()}>{t("common.tryAgain")}</Button></div>;
  if (!items.length && !queue.hasNextPage) return <EmptyLine />;
  return <>
    <ul className="space-y-3">{items.map(item => <li key={item.id} className={panelCls}>
      <h3 dir="auto" className="wrap-anywhere text-base font-semibold">{item.title}</h3>
      <p dir="auto" className="mt-1 wrap-anywhere text-sm">{item.description}</p>
      <p dir="ltr" className="mt-1 break-all font-mono text-xs text-muted-foreground">{item.host}</p>
      <p className="mt-3 text-sm font-medium">{t("admin.colReports")}: {formatNumber(item.reportCount)}</p>
      <ul className="mt-1 space-y-1 text-sm">{gameReportReasons.filter(reason => (item.reasons[reason] ?? 0) > 0).map(reason =>
        <li key={reason}>{copy.reasons[reason]}: {formatNumber(item.reasons[reason] ?? 0)}</li>
      )}</ul>
      <p className="mt-2 text-xs text-muted-foreground">{copy.lastReported}: <time dateTime={item.lastReportedAt}>
        {formatDateOnly(item.lastReportedAt, language)}</time></p>
      <div role="group" aria-label={item.title} className="mt-3 border-t border-border pt-3">
        <ConfirmButton label={remove} disabled={busy} onConfirm={() => onRemove(item.id)} />
      </div>
    </li>)}</ul>
    {queue.hasNextPage && <Button type="button" size="sm" variant="outline" disabled={queue.isFetchingNextPage || busy}
      onClick={() => void queue.fetchNextPage()}>{more}</Button>}
  </>;
}
