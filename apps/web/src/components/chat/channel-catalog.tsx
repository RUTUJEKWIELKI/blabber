import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Hash, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";

import { chat, type ConversationSummary } from "./chat-api";

export function ChannelCatalog() {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const catalog = useQuery({
    ...chat.channelCatalog.queryOptions(query.trim() ? { query: query.trim() } : {}),
    refetchInterval: 60_000,
  });
  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };
  const subscribe = useMutation(
    chat.subscribe.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.subscribedToast"));
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const unsubscribe = useMutation(
    chat.unsubscribe.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.unsubscribedToast"));
        await invalidate();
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
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("chat.catalogSearch")}
          aria-label={t("chat.catalogSearch")}
          className="min-h-12 w-full rounded-full border border-border bg-secondary py-3 pr-4 pl-11 text-base outline-none transition-[border-color,box-shadow,background-color] duration-150 motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:bg-card focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
        />
      </div>
      <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
        {catalog.isPending ? (
          <div className="space-y-3 p-4" role="status" aria-label={t("chat.loading")}>
            <Skeleton className="h-11 w-64" />
            <Skeleton className="h-11 w-52" />
          </div>
        ) : catalog.isError ? (
          <div className="px-4 py-8 text-center">
            <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
            <Button type="button" variant="outline" className="mt-3 min-h-11 rounded-full font-semibold" onClick={() => void catalog.refetch()}>
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t("chat.catalogEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => {
              const isSubscribed = Boolean(item.subscribed ?? item.myRole);
              const count = item.subscribers ?? item.participants?.length ?? 0;
              return (
                <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="relative shrink-0">
                    <UserAvatar name={item.name || t("contentUi.unnamedChannel")} image={item.imageUrl} />
                    <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Hash className="size-3" aria-hidden="true" />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link
                      to="/messages/$conversationId"
                      params={{ conversationId: item.id }}
                      className="block truncate text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {item.name || t("contentUi.unnamedChannel")}
                    </Link>
                    {item.description && (
                      <span className="block truncate text-sm text-muted-foreground">{item.description}</span>
                    )}
                    <span className="block text-xs text-muted-foreground">{t("chat.subscribers", { count })}</span>
                  </span>
                  {isSubscribed && item.myRole === "owner" ? null : isSubscribed ? (
                    <Button type="button" variant="outline" className="min-h-11 shrink-0 rounded-full font-semibold" disabled={unsubscribe.isPending} onClick={() => unsubscribe.mutate({ conversationId: item.id })}>
                      {t("chat.unsubscribe")}
                    </Button>
                  ) : (
                    <Button type="button" className="min-h-11 shrink-0 rounded-full font-semibold" disabled={subscribe.isPending} onClick={() => subscribe.mutate({ conversationId: item.id })}>
                      {t("chat.subscribe")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
