import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AtSign, Bell, Heart, MessageCircle, Quote, Repeat2, UserCheck, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { chat } from "@/components/chat/chat-api";
import { EmptyState } from "@/components/empty-state";
import { MessagesSkeleton } from "@/components/skeletons";
import { NotificationCenter } from "@/components/beta5/notification-center";
import { CreateDisclosure } from "@/components/create-disclosure";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { formatRelativeTime } from "@/lib/format";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { RichText } from "@/components/rich-text";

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
            disabled={!hasUnread || markAllRead.isPending}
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
              {displayItems.map((item) => {
                const meta = TYPE_META[item.type];
                const Icon = meta.icon;
                const unread = !item.readAt;
                const target = item.post
                  ? ({ to: "/posts/$postId", params: { postId: item.post.parentId ?? item.post.id } } as const)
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
                          {item.type === "LIKE" && (item.groupCount ?? 1) > 1 ? t("count.othersLiked", { count: (item.groupCount ?? 1) - 1 }) : t(meta.verb as MessageKey)}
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
                              if (unread) markRead.mutate({ id: item.id });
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
