import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Hash, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";

import { chat, type ConversationSummary } from "./chat-api";

export function ChannelCatalog() {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSubmittedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const searching = submittedQuery !== query.trim();
  const catalog = useQuery({
    ...chat.channelCatalog.queryOptions(submittedQuery ? { query: submittedQuery } : {}),
    refetchInterval: 60_000,
  });
  const invalidate = async (conversationId: string) => {
    // Refresh subscription-dependent chat state, not unrelated feeds or profiles.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: chat.channelCatalog.queryOptions({}).queryKey.slice(0, 1) }),
      queryClient.invalidateQueries({ queryKey: chat.listConversations.queryOptions({}).queryKey.slice(0, 1) }),
      queryClient.invalidateQueries({ queryKey: chat.getConversation.queryOptions({ conversationId }).queryKey, exact: true }),
    ]);
  };
  const subscribe = useMutation(
    chat.subscribe.mutationOptions({
      onSuccess: async (_data, variables) => {
        toast.success(t("chat.subscribedToast"));
        await invalidate(variables.conversationId);
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const unsubscribe = useMutation(
    chat.unsubscribe.mutationOptions({
      onSuccess: async (_data, variables) => {
        toast.success(t("chat.unsubscribedToast"));
        await invalidate(variables.conversationId);
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );

  const items = (catalog.data?.items ?? catalog.data ?? []) as (ConversationSummary & {
    description?: string | null;
    subscribers?: number;
    subscribed?: boolean;
  })[];

  return (
    <section aria-label={t("chat.catalog")} className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 start-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          maxLength={100}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("chat.catalogSearch")}
          aria-label={t("chat.catalogSearch")}
          className="min-h-12 w-full rounded-xl border border-border bg-card py-3 pe-4 ps-11 text-base outline-none transition-[border-color,box-shadow,background-color] duration-150 motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:bg-card focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
        />
      </div>
      <div aria-busy={searching || catalog.isPending} className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
        {searching || catalog.isPending ? (
          <div className="space-y-3 p-4" role="status" aria-label={t("chat.loading")}>
            <Skeleton className="h-11 w-full max-w-64" />
            <Skeleton className="h-11 w-full max-w-52" />
          </div>
        ) : catalog.isError ? (
          <div className="px-4 py-8 text-center">
            <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
            <Button type="button" variant="outline" className="mt-3 min-h-11 rounded-full font-semibold" onClick={() => void catalog.refetch()}>
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="grid place-items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground"><span className="grid size-12 place-items-center rounded-xl bg-muted text-primary-text"><Hash className="size-6" aria-hidden="true" /></span><p>{t("chat.catalogEmpty")}</p></div>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => {
              const isSubscribed = Boolean(item.subscribed ?? item.myRole);
              const count = item.subscribers ?? item.participants?.length ?? 0;
              const name = item.name || t("contentUi.unnamedChannel");
              return (
                <li key={item.id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
                  <span className="relative shrink-0">
                    <UserAvatar name={name} image={item.imageUrl} className="rounded-xl" />
                    <span className="absolute -end-1 -bottom-1 flex size-5 items-center justify-center rounded-full border-2 border-card bg-muted text-primary-text">
                      <Hash className="size-3" aria-hidden="true" />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link
                      to="/messages/$conversationId"
                      params={{ conversationId: item.id }}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-sm text-base font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span><ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                    {item.description && (
                      <span className="block text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{item.description}</span>
                    )}
                    <span className="mt-1 block text-xs text-muted-foreground">{t("chat.subscribers", { count })}</span>
                  </span>
                  {isSubscribed && item.myRole === "owner" ? null : isSubscribed ? (
                    <Button type="button" variant="outline" className="col-start-2 min-h-11 w-fit max-w-full whitespace-normal rounded-lg font-semibold [overflow-wrap:anywhere] sm:col-start-3" aria-label={`${t("chat.unsubscribe")}: ${name}`} disabled={unsubscribe.isPending || subscribe.isPending} onClick={() => unsubscribe.mutate({ conversationId: item.id })}>
                      {t("chat.unsubscribe")}
                    </Button>
                  ) : (
                    <Button type="button" className="col-start-2 min-h-11 w-fit max-w-full whitespace-normal rounded-lg bg-foreground text-background font-semibold [overflow-wrap:anywhere] hover:bg-foreground/90 active:bg-foreground/90 sm:col-start-3" aria-label={`${t("chat.subscribe")}: ${name}`} disabled={subscribe.isPending || unsubscribe.isPending} onClick={() => subscribe.mutate({ conversationId: item.id })}>
                      {t("chat.subscribe")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
