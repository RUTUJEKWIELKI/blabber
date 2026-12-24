import { liveFeedPreferences } from "@/lib/feed-preview";
import { pageScroller } from "@/lib/page-scroll";
import { Button } from "@blabber/ui/components/button";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

import { useI18n } from "@/lib/i18n";
import { shouldRetryQuery } from "@/lib/query-retry";
import { trpc } from "@/utils/trpc";

import { EmptyState } from "./empty-state";
import { useFeedReading } from "./feed-reading";
import { PostCard } from "./post-card";
import { FeedSkeleton } from "./skeletons";
import { useQuiet, useQuietUsageTracker, useQuietUsedMinutes } from "./unique/quiet";

export type FeedSort = "latest" | "top" | "recommended" | "discovery";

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
  homeStream,
  refreshRef,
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
  homeStream?: string;
  refreshRef?: Ref<() => Promise<void>>;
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
        // Never paint a cached home card on return before rechecking access.
        ...(homeStream && { refetchOnMount: "always" as const }),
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
  const fresh = useMemo(() => {
    const seen = new Set<string>();
    return pages?.flatMap((page) => page.items.filter((post) => {
      if (seen.has(post.id)) return false;
      seen.add(post.id);
      return true;
    })) ?? [];
  }, [pages]);

  // A soft refresh can keep cards confirmed in this mount. A failed
  // revalidation on return, or any denial, must not reveal stale bodies.
  const [confirmed, setConfirmed] = useState(false);
  const verified = !homeStream || confirmed || (feedQuery.isFetchedAfterMount && feedQuery.isSuccess);
  useEffect(() => {
    if (!homeStream) return;
    if (feedQuery.isFetchedAfterMount && feedQuery.isSuccess) setConfirmed(true);
    else if (isError && !shouldRetryQuery(0, feedQuery.error)) setConfirmed(false);
  }, [homeStream, feedQuery.isFetchedAfterMount, feedQuery.isSuccess, isError, feedQuery.error]);

  // A fully filtered window can still have a cursor. In that case leave
  // the next scan to the reader instead of pulling unbounded empty pages.
  const autoLoad = verified && infiniteScroll && hasNextPage && !isFetching && !isError &&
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
  const preferenceFiltered = !following && effectiveSort === "recommended" && liveFeedPreferences();
  const allowNew = Boolean(homeStream) && !preferenceFiltered && effectiveSort !== "top" &&
    effectiveSort !== "discovery" && mediaFilter === "all";
  const canKeepPosts = verified && Boolean(feedQuery.data) && shouldRetryQuery(0, feedQuery.error);
  const reading = useFeedReading({
    stream: homeStream, viewer: currentUserId, fresh, newest: newestAt ?? "",
    ranked: (effectiveSort === "recommended" || effectiveSort === "discovery") && !following,
    deferNew: allowNew, verified: verified && (!isError || canKeepPosts),
  });
  const { posts, since } = reading;
  const checkNew = verified && !isError && allowNew && Boolean(since);
  const newQuery = useQuery({
    ...trpc.post.newSince.queryOptions({ since: since || new Date(0).toISOString(), following }),
    enabled: checkNew,
    refetchInterval: 60_000,
  });
  const count = Math.max(reading.held, newQuery.data?.count ?? 0);
  async function refresh(scroll: boolean) {
    const node = reading.list.current;
    const result = await feedQuery.refetch();
    if (!result.isSuccess || !node?.isConnected || node !== reading.list.current) return;
    reading.reset();
    if (scroll) pageScroller().scrollTo({ top: 0, behavior: "instant" });
  }
  useImperativeHandle(refreshRef, () => () => refresh(false));
  if (feedQuery.isPending || (!verified && !isError)) {
    return (
      <div className={className}>
        <FeedSkeleton />
      </div>
    );
  }

  // Keep the list mounted on transient network failures, but do not
  // keep rendering cached posts after an authorization/visibility error.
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
      {checkNew && count > 0 && (
        <aside className="pointer-events-none sticky top-16 z-(--layer-sticky) flex h-0 justify-center">
          <button
            type="button"
            disabled={isFetching}
            onClick={() => void refresh(true)}
            data-feed-arrival={!quiet.active || undefined}
            className="pointer-events-auto relative flex min-h-11 cursor-pointer items-center justify-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground shadow-md hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            {t("count.newPosts", { count })}
          </button>
        </aside>
      )}
      {quiet.prefs.quietDailyLimitMin !== null &&
        quietUsedMinutes >= quiet.prefs.quietDailyLimitMin && (
          <p className="mb-3 rounded-[12px] bg-accent px-4 py-2.5 text-center text-sm font-medium" role="status">
            {t("unique.quietLimitReached")}
          </p>
        )}
      <div className="space-y-2.5" ref={reading.list}
        onClickCapture={homeStream ? event => reading.remember(event.target) : undefined}>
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
