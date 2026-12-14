import { Skeleton } from "@blabber/ui/components/skeleton";
import { Button } from "@blabber/ui/components/button";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { PostCard } from "./post-card";

function FeedSkeleton() {
  const { t } = useI18n();
  return (
    <div className="divide-y divide-border" role="status" aria-label={t("feed.loadingPostsLabel")}>
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex gap-3 px-4 py-4 sm:px-5">
          <Skeleton className="size-11 shrink-0 rounded-avatar" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
      ))}
      <span className="sr-only">{t("feed.loadingPosts")}</span>
    </div>
  );
}

export function PostFeed({
  currentUserId,
  following = false,
  authorId,
  query,
  hashtag,
  likedById,
  bookmarkedOnly = false,
  repliesByAuthorId,
  sort = "latest",
  pinnedOnly = false,
  mediaFilter = "all",
  collectionId,
  repostedById,
  scheduledOnly = false,
  showNewBanner = false,
  emptyTitle,
  emptyDescription,
  emptyAction,
  className,
}: {
  currentUserId: string;
  following?: boolean;
  authorId?: string;
  query?: string;
  hashtag?: string;
  likedById?: string;
  bookmarkedOnly?: boolean;
  repliesByAuthorId?: string;
  sort?: "latest" | "top";
  pinnedOnly?: boolean;
  mediaFilter?: "all" | "image" | "poll" | "hashtag";
  collectionId?: string;
  repostedById?: string;
  scheduledOnly?: boolean;
  showNewBanner?: boolean;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  className?: string;
}) {
  const { t } = useI18n();
  const feedQuery = useInfiniteQuery(
    trpc.post.list.infiniteQueryOptions(
      {
        limit: 20,
        following,
        authorId: authorId ?? null,
        query: query || undefined,
        hashtag: hashtag || undefined,
        likedById: likedById ?? null,
        bookmarkedOnly,
        repliesByAuthorId: repliesByAuthorId ?? null,
        sort,
        pinnedOnly,
        mediaFilter,
        collectionId: collectionId ?? null,
        repostedById: repostedById ?? null,
        scheduledOnly,
      },
      {
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
      },
    ),
  );
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feedQuery;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const firstPostAt = feedQuery.data?.pages[0]?.items[0]?.createdAt;
  const [bannerDismissedAt, setBannerDismissedAt] = useState<string | null>(null);
  const newQuery = useQuery({
    ...trpc.post.newSince.queryOptions({ since: firstPostAt ?? new Date().toISOString(), following }),
    enabled: showNewBanner && Boolean(firstPostAt) && bannerDismissedAt !== firstPostAt,
    refetchInterval: 60_000,
  });
  if (feedQuery.isPending) {
    return (
      <div className={className}>
        <FeedSkeleton />
      </div>
    );
  }

  if (feedQuery.isError) {
    return (
      <div className={className}>
        <div className="px-4 py-8 text-center sm:px-5">
          <p className="rounded-control border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
            {t("feed.loadError")}
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-4 min-h-11"
            onClick={() => void feedQuery.refetch()}
            disabled={feedQuery.isRefetching}
          >
            {feedQuery.isRefetching ? t("feed.tryingAgain") : t("common.tryAgain")}
          </Button>
        </div>
      </div>
    );
  }

  const posts = feedQuery.data.pages.flatMap((page) => page.items);

  if (posts.length === 0) {
    return (
      <div className={className}>
        <div className="flex flex-col items-center px-4 py-12 text-center sm:px-5">
          <span className="flex size-12 items-center justify-center rounded-avatar bg-muted text-muted-foreground">
            <MessageSquare className="size-6" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-base font-semibold text-foreground">{emptyTitle ?? t("feed.noPostsYet")}</h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
            {emptyDescription ?? t("feed.noPostsBody")}
          </p>
          {emptyAction && <div className="mt-4">{emptyAction}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className={className}>
      {showNewBanner && (newQuery.data?.count ?? 0) > 0 && (
        <button type="button" onClick={() => { setBannerDismissedAt(firstPostAt ?? null); void feedQuery.refetch(); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          className="flex min-h-11 w-full cursor-pointer items-center justify-center border-b border-border bg-accent px-4 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {t("count.newPosts", { count: newQuery.data!.count })}
        </button>
      )}
      <div className="divide-y divide-border">
        {posts.map((post) => (
          <PostCard key={post.id} post={post} currentUserId={currentUserId} />
        ))}
      </div>
      <div ref={sentinelRef} aria-hidden="true" />
      {feedQuery.hasNextPage && (
        <div className="border-t border-border px-4 py-4 text-center sm:px-5">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={feedQuery.isFetchingNextPage}
            onClick={() => void feedQuery.fetchNextPage()}
          >
            {feedQuery.isFetchingNextPage ? t("feed.loadingMore") : t("feed.loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}
