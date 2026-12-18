import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { setCachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";

import { refreshPostReaction } from "./post-reactions";

const post = { id: "post-a", author: { id: "author", name: "A", username: "a", image: null } };

function lists() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  // Use real TanStack matching and tRPC keys, with every query observed and
  // fresh. Any network read must be caused by the reaction itself.
  function watch(key: QueryKey) {
    const queryFn = vi.fn(async () => []);
    const observer = new QueryObserver(client, { queryKey: key, queryFn, initialData: [] });
    observer.subscribe(() => {});
    return queryFn;
  }
  const stream = trpc.post.list.infiniteQueryKey({ following: true, limit: 20 });
  const timeline = watch(stream);
  const detail = watch(trpc.post.byId.queryKey({ id: post.id }));
  const likers = watch(trpc.post.likers.queryKey({ id: post.id, limit: 30 }));
  const likes = watch(trpc.post.list.infiniteQueryKey({ likedById: "reader", limit: 20 }));
  const saves = watch(trpc.post.list.infiniteQueryKey({ bookmarkedOnly: true, collectionId: "summer" }));
  const reposts = watch(trpc.post.list.infiniteQueryKey({ repostedById: "reader" }));
  const collections = watch(trpc.safety.collections.queryKey());
  const unrelated = watch(trpc.beta5.personalization.queryKey());
  return { client, watch, stream, timeline, detail, likers, likes, saves, reposts, collections, unrelated };
}

describe("post reaction cache scope", () => {
  it.each(["like", "bookmark", "repost"] as const)("only refreshes %s membership, without refreshing paginated feeds", action => {
    const { client, stream, timeline, detail, likers, likes, saves, reposts, collections, unrelated } = lists();
    refreshPostReaction(client, "reader", post, action, true);
    expect(likers).toHaveBeenCalledTimes(Number(action === "like"));
    expect(likes).toHaveBeenCalledTimes(Number(action === "like"));
    expect(saves).toHaveBeenCalledTimes(Number(action === "bookmark"));
    expect(collections).toHaveBeenCalledTimes(Number(action === "bookmark"));
    expect(reposts).toHaveBeenCalledTimes(Number(action === "repost"));
    expect(client.getQueryState(stream)?.isInvalidated).toBe(true);
    expect(timeline).not.toHaveBeenCalled();
    expect(detail).not.toHaveBeenCalled();
    expect(unrelated).not.toHaveBeenCalled();
    expect(client.getQueryState(trpc.beta5.personalization.queryKey())?.isInvalidated).toBe(false);
    client.clear();
  });

  it.each(["success", "denied", "unmounted"] as const)("only rechecks successful overlapping reads (%s)", async mode => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    setCachedViewer(client, "reader");
    const queryKey: QueryKey = trpc.post.list.infiniteQueryKey({ following: true });
    const read = Promise.withResolvers<number>();
    const fetch = vi.fn(async () => 7).mockReturnValueOnce(read.promise);
    const observer = new QueryObserver(client, { queryKey, queryFn: fetch, initialData: 0 });
    const unsubscribe = observer.subscribe(() => {});
    const pending = observer.refetch();
    refreshPostReaction(client, "reader", post, "like", true);
    expect(fetch).toHaveBeenCalledOnce();
    if (mode === "unmounted") unsubscribe();
    if (mode === "denied") read.reject(new Error("Forbidden"));
    else read.resolve(4);
    await pending;
    if (mode === "success") {
      await vi.waitFor(() => expect(client.getQueryData(queryKey)).toBe(7));
      expect(fetch).toHaveBeenCalledTimes(2);
    } else {
      expect(fetch).toHaveBeenCalledOnce();
      if (mode === "unmounted") expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
      else expect(client.getQueryState(queryKey)?.status).toBe("error");
    }
    unsubscribe();
    client.clear();
  });

  it("reconciles an active destination after navigation without writing the old card into it", () => {
    const { client, timeline, stream, unrelated } = lists();
    refreshPostReaction(client, "reader", post, "like", false);
    expect(timeline).toHaveBeenCalledOnce();
    expect(client.getQueryData(stream)).toEqual([]);
    expect(unrelated).not.toHaveBeenCalled();
    client.clear();
  });

  it("reconciles the two copies of a pinned post on its author profile", () => {
    const { client, watch, timeline } = lists();
    const pin = watch(trpc.post.list.queryKey({ pinnedOnly: true, authorId: "author", limit: 1 }));
    const posts = watch(trpc.post.list.infiniteQueryKey({ authorId: "author", limit: 20 }));
    refreshPostReaction(client, "reader", { ...post, pinnedAt: "2026-03-01" }, "like", true);
    expect(pin).toHaveBeenCalledOnce();
    expect(posts).toHaveBeenCalledOnce();
    expect(timeline).not.toHaveBeenCalled();
    client.clear();
  });
});
