import { pageScroller } from "@/lib/page-scroll";
import { Button } from "@blabber/ui/components/button";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { EmptyState } from "./empty-state";
import { PostCard } from "./post-card";
import { FeedSkeleton } from "./skeletons";
import { useQuiet, useQuietUsageTracker, useQuietUsedMinutes } from "./unique/quiet";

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
  const quiet = useQuiet();
  useQuietUsageTracker();
  const quietUsedMinutes = useQuietUsedMinutes();
  const effectiveSort = quiet.active && quiet.prefs.quietChronological ? "latest" : sort;
  const infiniteScroll = !(quiet.active && quiet.prefs.quietNoInfiniteScroll);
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
        sort: effectiveSort,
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
    if (!infiniteScroll) return;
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
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, infiniteScroll]);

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
          <p className="rounded-[14px] border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
            {t("feed.loadError")}
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-4 min-h-11 rounded-full border-border bg-card px-5 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text"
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
        <EmptyState
          illustration="feed"
          title={emptyTitle ?? t("feed.noPostsYet")}
          body={emptyDescription ?? t("feed.noPostsBody")}
          action={emptyAction}
        />
      </div>
    );
  }

  return (
    <div className={className}>
      {showNewBanner && (newQuery.data?.count ?? 0) > 0 && (
        <button type="button" onClick={() => { setBannerDismissedAt(firstPostAt ?? null); void feedQuery.refetch(); pageScroller().scrollTo({ top: 0, behavior: "smooth" }); }}
          className="mb-2.5 flex min-h-11 w-full cursor-pointer items-center justify-center rounded-[12px] bg-accent px-4 text-sm font-medium text-primary-text transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {t("count.newPosts", { count: newQuery.data!.count })}
        </button>
      )}
      {quiet.prefs.quietDailyLimitMin !== null &&
        quietUsedMinutes >= quiet.prefs.quietDailyLimitMin && (
          <p className="mb-3 rounded-[12px] bg-accent px-4 py-2.5 text-center text-sm font-medium" role="status">
            {t("unique.quietLimitReached")}
          </p>
        )}
      <div className="space-y-2.5">
        {posts.map((post) => (
          // content-visibility lets the browser skip layout/paint for
          // off-screen cards in long infinite feeds (cheap virtualization
          // without breaking find-in-page, focus or scroll restoration).
          <PostCard
            key={post.id}
            post={post}
            currentUserId={currentUserId}
            className="[content-visibility:auto] [contain-intrinsic-size:auto_20rem]"
          />
        ))}
      </div>
      <div ref={sentinelRef} aria-hidden="true" />
      {!feedQuery.hasNextPage && !feedQuery.isFetchingNextPage && (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground" role="status">
          {t("feed.endOfFeed")}
        </p>
      )}
      {feedQuery.hasNextPage && (
        <div className="px-4 py-4 text-center sm:px-5">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 rounded-full border-border bg-card px-5 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text"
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
