import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { cn } from "@blabber/ui/lib/utils";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AtSign, Bell, Heart, MessageCircle, Quote, Repeat2, UserCheck, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { formatRelativeTime } from "@/lib/format";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/notifications")({
  component: NotificationsPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.notifications") }] }),
});

const TYPE_META = {
  LIKE: { icon: Heart, verb: "notifications.likedPost" },
  REPLY: { icon: MessageCircle, verb: "notifications.repliedPost" },
  FOLLOW: { icon: UserPlus, verb: "notifications.startedFollowing" },
  MENTION: { icon: AtSign, verb: "notifications.mentionedYou" },
  QUOTE: { icon: Quote, verb: "notifications.quotedPost" },
  REPOST: { icon: Repeat2, verb: "notifications.repostedPost" },
  FOLLOW_REQUEST: { icon: UserPlus, verb: "notifications.requestedFollow" },
  FOLLOW_ACCEPTED: { icon: UserCheck, verb: "notifications.acceptedFollow" },
} as const;

function NotificationsPage() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const notificationsQuery = useInfiniteQuery(
    trpc.notification.list.infiniteQueryOptions(
      { limit: 20, ...(typeFilter !== "all" ? { type: typeFilter as any } : {}) },
      { getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined },
    ),
  );

  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };
  const markRead = useMutation(
    trpc.notification.markRead.mutationOptions({
      onSuccess: invalidate,
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const markAllRead = useMutation(
    trpc.notification.markAllRead.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.updated ? t("notifications.allMarkedRead") : t("notifications.nothingUnread"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  type NotificationItem = {
    id: string;
    type: keyof typeof TYPE_META;
    actor: { id: string; name: string; username: string | null; image: string | null };
    post: { id: string; content: string; parentId: string | null } | null;
    readAt: string | null;
    createdAt: string;
    groupCount?: number;
    groupActorNames?: string[];
  };
  const items = (notificationsQuery.data?.pages.flatMap((page) => page.items) ?? []) as NotificationItem[];
  const hasUnread = items.some((item) => !item.readAt);
  const seenLikePosts = new Set<string>();
  const displayItems = items.filter((item) => {
    if (item.type !== "LIKE" || !item.post) return true;
    if (seenLikePosts.has(item.post.id)) return false;
    seenLikePosts.add(item.post.id);
    return true;
  });

  return (
    <SocialAppShell activePage="notifications">
      <section className="py-6 sm:py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              {t("notifications.title")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("notifications.subtitle")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={!hasUnread || markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
          >
            {markAllRead.isPending ? t("notifications.marking") : t("notifications.markAllRead")}
          </Button>
        </div>

        <div className="mt-6 flex flex-wrap gap-1" role="group" aria-label={t("notifications.filterLabel")}>
          {[["all",t("notifications.filterAll")],["LIKE",t("notifications.filterLikes")],["REPLY",t("notifications.filterReplies")],["FOLLOW",t("notifications.filterFollows")],["MENTION",t("notifications.filterMentions")],["QUOTE",t("notifications.filterQuotes")],["REPOST",t("notifications.filterReposts")],["FOLLOW_REQUEST",t("notifications.filterRequests")]].map(([value,label]) => (
            <button key={value} type="button" aria-pressed={typeFilter === value} onClick={() => setTypeFilter(value)} className={`min-h-11 cursor-pointer rounded-control border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${typeFilter === value ? "border-primary bg-accent text-foreground" : "border-border bg-card text-muted-foreground"}`}>{label}</button>
          ))}
        </div>
        <div className="mt-4 overflow-hidden rounded-panel border border-border bg-card">
          {notificationsQuery.isPending ? (
            <div className="space-y-3 p-4 sm:p-5" role="status" aria-label={t("notifications.loading")}>
              <Skeleton className="h-11 w-64" />
              <Skeleton className="h-11 w-52" />
              <Skeleton className="h-11 w-72" />
            </div>
          ) : notificationsQuery.isError ? (
            <div className="px-4 py-8 text-center sm:px-5">
              <p className="text-sm text-destructive" role="alert">
                {t("notifications.loadError")}
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-4 min-h-11"
                onClick={() => void notificationsQuery.refetch()}
              >
                {t("common.tryAgain")}
              </Button>
            </div>
          ) : displayItems.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-12 text-center sm:px-5">
              <span className="flex size-12 items-center justify-center rounded-avatar bg-muted text-muted-foreground">
                <Bell className="size-6" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-foreground">{t("notifications.emptyTitle")}</h2>
              <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
                {t("notifications.emptyBody")}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {displayItems.map((item) => {
                const meta = TYPE_META[item.type];
                const Icon = meta.icon;
                const unread = !item.readAt;
                const target = item.post
                  ? ({ to: "/posts/$postId", params: { postId: item.post.parentId ?? item.post.id } } as const)
                  : ({ to: "/users/$userId", params: { userId: item.actor.id } } as const);
                return (
                  <li key={item.id} className={cn(unread && "bg-accent/60")}>
                    <div className="flex min-w-0 items-start gap-3 px-4 py-3 sm:px-5">
                      <Link
                        to="/users/$userId"
                        params={{ userId: item.actor.id }}
                        className="mt-0.5 h-fit rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        aria-label={t("common.viewProfile", { name: item.actor.name })}
                      >
                        <UserAvatar name={item.actor.name} image={item.actor.image} />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-6 text-foreground">
                          <Icon className="mr-1.5 inline size-4 align-[-2px] text-primary" aria-hidden="true" />
                          <Link
                            to="/users/$userId"
                            params={{ userId: item.actor.id }}
                            className="font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            {item.actor.name}
                          </Link>{" "}
                          {item.type === "LIKE" && (item.groupCount ?? 1) > 1 ? t("count.othersLiked", { count: (item.groupCount ?? 1) - 1 }) : t(meta.verb as MessageKey)}
                          <span className="text-muted-foreground">
                            {" "}
                            &middot; {formatRelativeTime(item.createdAt, language)}
                          </span>
                          {unread && <span className="sr-only"> {t("notifications.unread")}</span>}
                        </p>
                        {item.post && (
                          <p className="mt-0.5 line-clamp-2 text-sm leading-6 break-words text-muted-foreground">
                            {item.post.content}
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Link
                            {...target}
                            className="inline-flex min-h-11 items-center rounded-control px-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            onClick={() => {
                              if (unread) markRead.mutate({ id: item.id });
                            }}
                          >
                            {item.post ? t("common.openPost") : t("notifications.viewProfile")}
                          </Link>
                          {unread && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="min-h-11 text-muted-foreground"
                              disabled={markRead.isPending}
                              onClick={() => markRead.mutate({ id: item.id })}
                            >
                              {t("notifications.markAsRead")}
                            </Button>
                          )}
                        </div>
                      </div>
                      {unread && (
                        <span aria-hidden="true" className="mt-2 size-2.5 shrink-0 rounded-full bg-primary" />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {notificationsQuery.hasNextPage && (
            <div className="border-t border-border px-4 py-4 text-center">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={notificationsQuery.isFetchingNextPage}
                onClick={() => void notificationsQuery.fetchNextPage()}
              >
                {notificationsQuery.isFetchingNextPage ? t("feed.loadingMore") : t("notifications.loadMore")}
              </Button>
            </div>
          )}
        </div>
      </section>
    </SocialAppShell>
  );
}
