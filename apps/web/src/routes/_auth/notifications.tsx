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
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/notifications")({
  component: NotificationsPage,
  head: () => ({ meta: [{ title: "Notifications | Incommon" }] }),
});

const TYPE_META = {
  LIKE: { icon: Heart, verb: "liked your post" },
  REPLY: { icon: MessageCircle, verb: "replied to your post" },
  FOLLOW: { icon: UserPlus, verb: "started following you" },
  MENTION: { icon: AtSign, verb: "mentioned you" },
  QUOTE: { icon: Quote, verb: "quoted your post" },
  REPOST: { icon: Repeat2, verb: "reposted your post" },
  FOLLOW_REQUEST: { icon: UserPlus, verb: "requested to follow you" },
  FOLLOW_ACCEPTED: { icon: UserCheck, verb: "accepted your follow request" },
} as const;

function NotificationsPage() {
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
      onError: (error) => toast.error(error.message),
    }),
  );
  const markAllRead = useMutation(
    trpc.notification.markAllRead.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.updated ? "All notifications marked as read" : "Nothing unread");
        await invalidate();
      },
      onError: (error) => toast.error(error.message),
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
              Notifications
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Likes, replies, follows, and mentions.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={!hasUnread || markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
          >
            {markAllRead.isPending ? "Marking..." : "Mark all as read"}
          </Button>
        </div>

        <div className="mt-6 flex flex-wrap gap-1" role="group" aria-label="Filter notifications">
          {[["all","All"],["LIKE","Likes"],["REPLY","Replies"],["FOLLOW","Follows"],["MENTION","Mentions"],["QUOTE","Quotes"],["REPOST","Reposts"],["FOLLOW_REQUEST","Requests"]].map(([value,label]) => (
            <button key={value} type="button" aria-pressed={typeFilter === value} onClick={() => setTypeFilter(value)} className={`min-h-11 cursor-pointer rounded-control border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${typeFilter === value ? "border-primary bg-accent text-foreground" : "border-border bg-card text-muted-foreground"}`}>{label}</button>
          ))}
        </div>
        <div className="mt-4 overflow-hidden rounded-panel border border-border bg-card">
          {notificationsQuery.isPending ? (
            <div className="space-y-3 p-4 sm:p-5" role="status" aria-label="Loading notifications">
              <Skeleton className="h-11 w-64" />
              <Skeleton className="h-11 w-52" />
              <Skeleton className="h-11 w-72" />
            </div>
          ) : notificationsQuery.isError ? (
            <div className="px-4 py-8 text-center sm:px-5">
              <p className="text-sm text-destructive" role="alert">
                We could not load notifications. Check your connection and try again.
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-4 min-h-11"
                onClick={() => void notificationsQuery.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : displayItems.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-12 text-center sm:px-5">
              <span className="flex size-12 items-center justify-center rounded-avatar bg-muted text-muted-foreground">
                <Bell className="size-6" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-foreground">Nothing here yet</h2>
              <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
                When someone likes, replies, follows, or mentions you, it will show up here.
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
                        aria-label={`View ${item.actor.name}'s profile`}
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
                          {item.type === "LIKE" && (item.groupCount ?? 1) > 1 ? `and ${(item.groupCount ?? 1) - 1} others liked your post` : meta.verb}
                          <span className="text-muted-foreground">
                            {" "}
                            &middot; {formatRelativeTime(item.createdAt)}
                          </span>
                          {unread && <span className="sr-only"> (unread)</span>}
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
                            {item.post ? "Open post" : "View profile"}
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
                              Mark as read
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
                {notificationsQuery.isFetchingNextPage ? "Loading more..." : "Load more notifications"}
              </Button>
            </div>
          )}
        </div>
      </section>
    </SocialAppShell>
  );
}
