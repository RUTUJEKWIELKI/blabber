import { Button } from "@blabber/ui/components/button";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { PostComposer } from "@/components/post-composer";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";

export const Route = createFileRoute("/_auth/home")({
  component: HomePage,
  head: () => ({ meta: [{ title: "Home | Incommon" }] }),
});

const TABS = [
  { id: "for-you", label: "For you" },
  { id: "following", label: "Following" },
] as const;

function HomePage() {
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("for-you");
  const [sort, setSort] = useState<"latest" | "top">("latest");
  const [refreshing, setRefreshing] = useState(false);

  async function refreshFeed() {
    setRefreshing(true);
    try {
      await queryClient.invalidateQueries();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <SocialAppShell activePage="home">
      <section className="py-6 sm:py-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Home</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Short thoughts from people on incommon.
        </p>

        <PostComposer currentUser={user} className="mt-6" />

        <div
          className="mt-6 flex items-center gap-1 border-b border-border"
          role="tablist"
          aria-label="Feed"
        >
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`feed-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="feed-panel"
              onClick={() => setTab(id)}
              className={`min-h-11 cursor-pointer rounded-t-control px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
                tab === id
                  ? "border-b-2 border-primary text-foreground"
                  : "border-b-2 border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1 pb-1">
            <label htmlFor="feed-sort" className="sr-only">
              Sort posts
            </label>
            <select
              id="feed-sort"
              value={sort}
              onChange={(event) => setSort(event.target.value as "latest" | "top")}
              className="min-h-11 rounded-control border border-control-border bg-card px-2 text-sm text-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <option value="latest">Latest</option>
              <option value="top">Top</option>
            </select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 gap-1.5 text-muted-foreground"
              disabled={refreshing}
              onClick={() => void refreshFeed()}
            >
              <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
              {refreshing ? "Refreshing..." : "Refresh"}
            </Button>
          </div>
        </div>

        <div
          id="feed-panel"
          role="tabpanel"
          aria-labelledby={`feed-tab-${tab}`}
          className="rounded-b-panel border border-t-0 border-border bg-card"
        >
          <PostFeed
            key={`${tab}-${sort}`}
            currentUserId={user.id}
            following={tab === "following"}
            sort={sort}
            emptyTitle={tab === "following" ? "Your following feed is quiet" : "No posts yet"}
            emptyDescription={
              tab === "following" ? (
                <>
                  Follow a few people and their posts will show up here.{" "}
                  <Link
                    to="/search"
                    className="font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    Find people to follow
                  </Link>
                  .
                </>
              ) : (
                "Be the first to post something. Write a few words above and hit Post."
              )
            }
          />
        </div>
      </section>
    </SocialAppShell>
  );
}
