import { pageScroller } from "@/lib/page-scroll";
import { Button } from "@blabber/ui/components/button";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, type ReactNode } from "react";

import { useI18n } from "@/lib/i18n";
import { shouldRetryQuery } from "@/lib/query-retry";
import { trpc } from "@/utils/trpc";

import { EmptyState } from "./empty-state";
import { PostCard } from "./post-card";
import { FeedSkeleton } from "./skeletons";
import { useQuiet, useQuietUsageTracker, useQuietUsedMinutes } from "./unique/quiet";

export type FeedSort = "latest" | "top" | "recommended";

export function PostFeed({
  currentUserId,
  following = false,
  authorId,
  query,
  hashtag,
  searchRange,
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
  searchRange?: { author?: string; from?: string; to?: string };
  likedById?: string;
  bookmarkedOnly?: boolean;
  repliesByAuthorId?: string;
  sort?: FeedSort;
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
        ...searchRange,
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
        getNextPageParam: (lastPage, _pages, _lastParam, pageParams) => {
          const cursor = lastPage.nextCursor;
          return cursor && !pageParams.includes(cursor) ? cursor : undefined;
        },
      },
    ),
  );
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetching, isError, isFetchNextPageError, fetchNextPage } = feedQuery;
  const pages = feedQuery.data?.pages;
  // A post can cross a cursor boundary as rankings change. Keep its first
  // position and let a refresh (not a later page) reorder visible cards.
  const posts = useMemo(() => {
    const seen = new Set<string>();
    return pages?.flatMap((page) => page.items.filter((post) => {
      if (seen.has(post.id)) return false;
      seen.add(post.id);
      return true;
    })) ?? [];
  }, [pages]);

  // A fully filtered window can still have a cursor. In that case leave
  // the next scan to the reader instead of pulling unbounded empty pages.
  const autoLoad = infiniteScroll && hasNextPage && !isFetching && !isError &&
    Boolean(pages?.at(-1)?.items.length);
  useEffect(() => {
    const node = sentinelRef.current;
    if (!autoLoad || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchNextPage({ cancelRefetch: false });
        }
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [autoLoad, fetchNextPage]);

  // Recommendations reorder a chronological window. Its highest-ranked
  // post is not necessarily the newest one. Top and media filters have
  // no matching newSince count; never show that badge for them.
  const newestAt = pages?.[0]?.items.reduce<string>((latest, post) =>
    post.createdAt > latest ? post.createdAt : latest, "");
  const checkNew = showNewBanner && Boolean(newestAt) && effectiveSort !== "top" && mediaFilter === "all";
  const newQuery = useQuery({
    ...trpc.post.newSince.queryOptions({ since: newestAt || new Date(0).toISOString(), following }),
    enabled: checkNew,
    refetchInterval: 60_000,
  });
  if (feedQuery.isPending) {
    return (
      <div className={className}>
        <FeedSkeleton />
      </div>
    );
  }

  // Keep the list mounted on transient network failures, but do not
  // keep rendering cached posts after an authorization/visibility error.
  const canKeepPosts = feedQuery.data && shouldRetryQuery(0, feedQuery.error);
  const retryPage = isFetchNextPageError && canKeepPosts;
  const retry = isError && (
    <div className="px-4 py-4 text-center sm:px-5">
      <p className="rounded-[14px] border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
        {t("feed.loadError")}
      </p>
      <Button
        type="button"
        variant="outline"
        className="mt-4 min-h-11 rounded-full border-border bg-card px-5 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text"
        disabled={isFetching}
        onClick={() => void (retryPage ? fetchNextPage() : feedQuery.refetch())}
      >
        {isFetching ? t("feed.tryingAgain") : t("common.tryAgain")}
      </Button>
    </div>
  );
  if (isError && !canKeepPosts) {
    return <div className={className}>{retry}</div>;
  }

  if (!posts.length && !hasNextPage && !isError) {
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
      {!retryPage && retry}
      {checkNew && !isError && (newQuery.data?.count ?? 0) > 0 && (
        <button
          type="button"
          disabled={isFetching}
          onClick={() => {
            void feedQuery.refetch();
            pageScroller().scrollTo({ top: 0, behavior: "smooth" });
          }}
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
      {retryPage && retry}
      {!hasNextPage && !isError && (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground" role="status">
          {t("feed.endOfFeed")}
        </p>
      )}
      {hasNextPage && !isError && (
        <div className="px-4 py-4 text-center sm:px-5">
          {!posts.length && !isFetching && (
            <p role="status" className="mb-3 text-sm text-muted-foreground">{t("feed.noMatchesYet")}</p>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 rounded-full border-border bg-card px-5 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text"
            disabled={isFetching}
            onClick={() => void fetchNextPage({ cancelRefetch: false })}
          >
            {feedQuery.isFetchingNextPage ? t("feed.loadingMore") : t("feed.loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}
