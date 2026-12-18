import { matchQuery, type Query, type QueryClient, type QueryKey } from "@tanstack/react-query";

import { cachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import type { FeedPost } from "./post-card";

type Reaction = "like" | "bookmark" | "repost";

function matches(keys: QueryKey[]) {
  return (query: Query) => keys.some(queryKey => matchQuery({ queryKey }, query));
}

// The server already returned the new button state and count. Don't wait for
// another feed read, refetch the whole app, or count a fresh detail view.
// In particular, writing into post.list/byId with setQueryData could make
// stale card bodies appear freshly authorized on a subsequent route mount.
export function refreshPostReaction(
  client: QueryClient,
  viewer: string,
  post: Pick<FeedPost, "id" | "author" | "pinnedAt">,
  action: Reaction,
  stillVisible: boolean,
) {
  const cards = [
    trpc.post.list.infiniteQueryKey(), trpc.post.list.queryKey(),
    trpc.post.byId.queryKey(), trpc.post.topWeek.queryKey(),
    trpc.extras.customFeedPosts.infiniteQueryKey(), trpc.extras.getSharedCustomFeed.infiniteQueryKey(),
    trpc.extras.localFeed.infiniteQueryKey(), trpc.extras.getBoard.queryKey(),
    trpc.extras.getSharedCollection.queryKey(), trpc.extras.creatorStats.queryKey(),
    trpc.extras.wrapped.queryKey(), trpc.beta5.rewind.queryKey(), trpc.beta5.searchAll.queryKey(),
  ];
  // Only these active lists can gain/lose a member. A pinned post may also
  // be rendered twice (profile pin and timeline), so reconcile both copies.
  const refresh: QueryKey[] = action === "like" ? [
    trpc.post.list.infiniteQueryKey({ likedById: viewer }), trpc.post.likers.queryKey({ id: post.id }),
  ] : action === "repost" ? [
    trpc.post.list.infiniteQueryKey({ repostedById: viewer }),
  ] : [
    trpc.post.list.infiniteQueryKey({ bookmarkedOnly: true }),
    trpc.post.list.queryKey({ bookmarkedOnly: true }),
    trpc.safety.collections.queryKey(), trpc.extras.getSharedCollection.queryKey(),
  ];
  if (post.pinnedAt) {
    refresh.push(trpc.post.list.queryKey({ authorId: post.author.id, pinnedOnly: true }),
      trpc.post.list.infiniteQueryKey({ authorId: post.author.id }));
  }

  // Navigation during the write may have opened a different copy, even
  // one with a newer reaction. Trust the server, not a late acknowledgement.
  const affected = matches([...cards, ...refresh]);
  const needsRefresh = stillVisible ? matches(refresh) : affected;
  void client.invalidateQueries({ predicate: affected, refetchType: "none" });

  // A read already underway can return an older count *after* this write.
  // Never cancel an access denial or a page append. Recheck just that query
  // after a successful overlapping read, never after a failure or sign-out.
  for (const query of client.getQueryCache().findAll({ fetchStatus: "fetching", predicate: affected })) {
    if (query.state.fetchMeta?.fetchMore && !needsRefresh(query)) continue;
    void query.promise?.then(() => {
      if (cachedViewer(client) !== viewer || query.state.status !== "success") return;
      void client.invalidateQueries({ predicate: current => current === query }, { cancelRefetch: false });
    }, () => {});
  }
  void client.refetchQueries({ type: "active", fetchStatus: "idle", predicate: needsRefresh });
}
