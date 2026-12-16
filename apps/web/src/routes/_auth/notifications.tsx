import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AtSign, Bell, Heart, MessageCircle, Quote, Repeat2, Trophy, UserCheck, UserPlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { chat, useChatEvents } from "@/components/chat/chat-api";
import { EmptyState } from "@/components/empty-state";
import { MessagesSkeleton } from "@/components/skeletons";
import { NotificationCenter } from "@/components/beta5/notification-center";
import { CreateDisclosure } from "@/components/create-disclosure";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { formatRelativeTime } from "@/lib/format";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc, trpcClient } from "@/utils/trpc";
import { RichText } from "@/components/rich-text";

export const Route = createFileRoute("/_auth/notifications")({
  component: NotificationsPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.notifications") }] }),
});

const TYPE_META = {
  LIKE: { icon: Heart, verb: "notifications.likedPost" },
  REPLY: { icon: MessageCircle, verb: "notifications.repliedPost" },
  HELPFUL: { icon: Trophy, verb: "askFeed.alert" },
  FOLLOW: { icon: UserPlus, verb: "notifications.startedFollowing" },
  MENTION: { icon: AtSign, verb: "notifications.mentionedYou" },
  QUOTE: { icon: Quote, verb: "notifications.quotedPost" },
  REPOST: { icon: Repeat2, verb: "notifications.repostedPost" },
  FOLLOW_REQUEST: { icon: UserPlus, verb: "notifications.requestedFollow" },
  FOLLOW_ACCEPTED: { icon: UserCheck, verb: "notifications.acceptedFollow" },
} as const;

/** Follow-back / open-conversation actions, straight from the list. */
function NotificationActions({ actor, showFollowBack }: {
  actor: { id: string; name: string };
  showFollowBack: boolean;
}) {
  const { t, tError } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const profile = useQuery({
    ...trpc.user.profile.queryOptions({ userId: actor.id }),
    enabled: showFollowBack,
    staleTime: 60_000,
  });
  const follow = useMutation(
    trpc.user.toggleFollow.mutationOptions({
      onSuccess: async () => { await queryClient.invalidateQueries(); },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const createDm = useMutation(
    chat.createDm.mutationOptions({
      onSuccess: (result: { conversationId: string; requestPending?: boolean }) => {
        if (result.requestPending) toast.info(t("chat.requestPending"));
        void navigate({
          to: "/messages/$conversationId",
          params: { conversationId: result.conversationId },
        });
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  return (
    <>
      {showFollowBack && profile.data && !profile.data.isSelf && !profile.data.isFollowing && (
        <Button
          type="button"
          size="sm"
          className="min-h-11 rounded-full font-semibold"
          disabled={follow.isPending}
          aria-label={t("follow.followName", { name: actor.name })}
          onClick={() => follow.mutate({ userId: actor.id })}
        >
          {t("design.followBack")}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 text-muted-foreground rounded-full font-semibold"
        disabled={createDm.isPending}
        aria-label={t("design.messagePerson", { name: actor.name })}
        onClick={() => createDm.mutate({ userId: actor.id })}
      >
        {t("chat.messageAction")}
      </Button>
    </>
  );
}

// Only combine API-authorized rows already on screen. Page-local totals
// cannot describe a group that spans cursors or repeated likes by one person.
function groupLikes<T extends {
  id: string; type: string; actor: { id: string }; post: { id: string } | null; readAt: string | null;
}>(items: T[]) {
  type Group = { item: T; actors: Set<string>; unreadIds: string[] };
  const groups: Group[] = [];
  const likes = new Map<string, Group>();
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const key = item.type === "LIKE" ? item.post?.id : null;
    let group = key ? likes.get(key) : undefined;
    if (!group) {
      group = { item, actors: new Set(), unreadIds: [] };
      groups.push(group);
      if (key) likes.set(key, group);
    }
    group.actors.add(item.actor.id);
    if (!item.readAt) group.unreadIds.push(item.id);
  }
  return groups;
}

function NotificationsPage() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const [typeFilter, setTypeFilter] = useState<"all" | keyof typeof TYPE_META>("all");
  const viewerId = Route.useRouteContext().session.data!.user.id;
  const unreadCount = useQuery({
    ...trpc.notification.unreadCount.queryOptions(),
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const notificationsQuery = useInfiniteQuery(
    trpc.notification.list.infiniteQueryOptions(
      { limit: 20, ...(typeFilter !== "all" ? { type: typeFilter } : {}) },
      {
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
        refetchOnWindowFocus: "always",
        refetchOnReconnect: "always",
      },
    ),
  );

  const refreshInbox = async () => {
    await Promise.all([
      queryClient.invalidateQueries(trpc.notification.pathFilter()),
      queryClient.invalidateQueries(trpc.beta5.notifCenter.queryFilter()),
    ]);
  };
  // A grouped read or a busy post can generate many change events. The
  // shell refreshes the badge; coalesce list work and let focus catch up
  // hidden tabs. A lost stream has no replay, so resync the whole inbox.
  const pendingRefresh = useRef<number | null>(null);
  useEffect(() => () => {
    if (pendingRefresh.current !== null) window.clearTimeout(pendingRefresh.current);
  }, []);
  useChatEvents((event) => {
    if (document.visibilityState === "hidden") return;
    if (event.type === "resync") void refreshInbox();
    if (event.type !== "notifications-changed" || pendingRefresh.current !== null) return;
    pendingRefresh.current = window.setTimeout(() => {
      pendingRefresh.current = null;
      if (document.visibilityState === "hidden" || cachedViewer(queryClient) !== viewerId) return;
      void queryClient.invalidateQueries(trpc.notification.list.infiniteQueryFilter());
      void queryClient.invalidateQueries(trpc.beta5.notifCenter.queryFilter());
    }, 1_000);
  });
  const markRead = useMutation({
    networkMode: "always",
    mutationFn: async (ids: string[]) => {
      for (let i = 0; i < ids.length; i += 50) {
        if (cachedViewer(queryClient) !== viewerId) return;
        const alsoLikeIds = ids.slice(i + 1, i + 50);
        await trpcClient.notification.markRead.mutate({
          id: ids[i]!, ...(alsoLikeIds.length ? { alsoLikeIds } : {}),
        });
      }
    },
    // Even a failed second batch may have committed the first one.
    onSettled: refreshInbox,
    onError: (error) => toast.error(tError(error)),
  });
  const markAllRead = useMutation(
    trpc.notification.markAllRead.mutationOptions({
      networkMode: "always",
      onSuccess: (result) => {
        toast.success(result.updated ? t("notifications.allMarkedRead") : t("notifications.nothingUnread"));
      },
      onSettled: refreshInbox,
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const displayItems = useMemo(
    () => groupLikes(notificationsQuery.data?.pages.flatMap(page => page.items) ?? []),
    [notificationsQuery.data],
  );
  const hasUnread = (unreadCount.data?.count ?? 0) > 0 || displayItems.some(group => group.unreadIds.length);

  return (
    <SocialAppShell activePage="notifications">
      <section className="py-6 sm:py-8">
        <div className="sticky top-0 z-(--layer-sticky) bg-background/90 py-3 backdrop-blur-sm flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[21px] leading-7 font-[650] tracking-[-0.01em]">
              {t("notifications.title")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("notifications.subtitle")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 rounded-full font-semibold"
            disabled={!hasUnread || markAllRead.isPending || markRead.isPending}
            onClick={() => markAllRead.mutate()}
          >
            {markAllRead.isPending ? t("notifications.marking") : t("notifications.markAllRead")}
          </Button>
        </div>

        <div className="mt-4 flex max-w-full gap-1 overflow-x-auto overscroll-x-contain rounded-2xl border border-border bg-card p-1 shadow-(--shadow-card)" role="group" aria-label={t("notifications.filterLabel")}>
          {([
            ["all", "notifications.filterAll"],
            ["LIKE", "notifications.filterLikes"],
            ["REPLY", "notifications.filterReplies"],
            ["HELPFUL", "askFeed.helpful"],
            ["FOLLOW", "notifications.filterFollows"],
            ["MENTION", "notifications.filterMentions"],
            ["QUOTE", "notifications.filterQuotes"],
            ["REPOST", "notifications.filterReposts"],
            ["FOLLOW_REQUEST", "notifications.filterRequests"],
          ] as const).map(([value, key]) => {
            const Icon = value === "all" ? Bell : TYPE_META[value].icon;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={typeFilter === value}
                onClick={() => setTypeFilter(value)}
                className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-primary-text motion-reduce:transition-none"
              >
                <Icon className="size-4" aria-hidden="true" />
                {t(key)}
              </button>
            );
          })}
        </div>
        <div className="mt-4 overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
          {notificationsQuery.isPending ? (
            <MessagesSkeleton />
          ) : notificationsQuery.isError ? (
            <div className="px-4 py-8 text-center sm:px-5">
              <p className="text-sm text-destructive" role="alert">
                {t("notifications.loadError")}
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-4 min-h-11 rounded-full font-semibold"
                onClick={() => void notificationsQuery.refetch()}
              >
                {t("common.tryAgain")}
              </Button>
            </div>
          ) : displayItems.length === 0 ? (
            <EmptyState
              illustration="bell"
              title={t("notifications.emptyTitle")}
              body={t("notifications.emptyBody")}
              action={
                <Link
                  to="/explore"
                  className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t("design.emptyNotificationsAction")}
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-border">
              {displayItems.map(({ item, actors, unreadIds }) => {
                const meta = TYPE_META[item.type];
                const Icon = meta.icon;
                const unread = unreadIds.length > 0;
                const target = item.post
                  ? ({ to: "/posts/$postId", params: { postId: item.post.id } } as const)
                  : ({ to: "/users/$userId", params: { userId: item.actor.id } } as const);
                return (
                  <li key={item.id} className={cn(unread && "bg-primary/5")}>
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
                        <p className="text-sm leading-6 wrap-anywhere text-foreground">
                          <Icon className="mr-1.5 inline size-4 align-[-2px] text-primary-text" aria-hidden="true" />
                          <Link
                            to="/users/$userId"
                            params={{ userId: item.actor.id }}
                            className="font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            {item.actor.name}
                          </Link>{" "}
                          {item.type === "LIKE" && actors.size > 1 ? t("count.othersLiked", { count: actors.size - 1 }) : t(meta.verb as MessageKey)}
                          <span className="text-muted-foreground">
                            {" "}
                            &middot; {formatRelativeTime(item.createdAt, language)}
                          </span>
                          {unread && <span className="sr-only"> {t("notifications.unread")}</span>}
                        </p>
                        {item.post && (
                          <p className="mt-0.5 line-clamp-2 text-sm leading-6 break-words text-muted-foreground">
                            <RichText content={item.post.content} mode="snippet" />
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Link
                            {...target}
                            className="inline-flex min-h-11 items-center rounded-xl px-2 text-sm font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            onClick={() => {
                              if (unread) markRead.mutate(unreadIds);
                            }}
                          >
                            {item.post ? t("common.openPost") : t("notifications.viewProfile")}
                          </Link>
                          <NotificationActions
                            actor={item.actor}
                            showFollowBack={item.type === "FOLLOW" || item.type === "FOLLOW_ACCEPTED"}
                          />
                          {unread && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="min-h-11 text-muted-foreground rounded-full font-semibold"
                              disabled={markRead.isPending || markAllRead.isPending}
                              onClick={() => markRead.mutate(unreadIds)}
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
                className="min-h-11 rounded-full font-semibold"
                disabled={notificationsQuery.isFetchingNextPage}
                onClick={() => void notificationsQuery.fetchNextPage()}
              >
                {notificationsQuery.isFetchingNextPage ? t("feed.loadingMore") : t("notifications.loadMore")}
              </Button>
            </div>
          )}
        </div>

        <CreateDisclosure label={t("beta5.notifCenter")} className="mt-6">
          <NotificationCenter />
        </CreateDisclosure>
      </section>
    </SocialAppShell>
  );
}
