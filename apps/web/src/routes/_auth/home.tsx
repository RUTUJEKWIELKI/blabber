import { Button } from "@blabber/ui/components/button";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { NotesBar } from "@/components/extras/notes-bar";
import { StoriesBar } from "@/components/extras/stories-bar";
import { PostComposer } from "@/components/post-composer";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getFeedTab, getLanguage, getScrollPosition, setFeedTab, setScrollPosition } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/home")({
  component: HomePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.home") }] }),
});

const TABS = [
  { id: "for-you", label: "home.forYou" },
  { id: "following", label: "home.followingTab" },
] as const;

function HomePage() {
  const { t } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>(() => (getFeedTab() === "following" ? "following" : "for-you"));
  const [mediaFilter, setMediaFilter] = useState<"all" | "image" | "poll" | "hashtag">("all");
  useEffect(() => { setFeedTab(tab); }, [tab]);
  useEffect(() => {
    const y = getScrollPosition("home"); if (y > 0) window.scrollTo(0, y);
    const onScroll = () => { setScrollPosition("home", window.scrollY); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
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
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{t("home.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("home.subtitle")}
        </p>

        <StoriesBar currentUser={user} />
        <NotesBar currentUser={user} />

        <PostComposer currentUser={user} className="mt-6" />

        <div
          className="mt-6 flex items-center gap-1 border-b border-border"
          role="tablist"
          aria-label={t("home.feedLabel")}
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
              {t(label as MessageKey)}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1 pb-1">
            <label htmlFor="feed-filter" className="sr-only">{t("home.filterPosts")}</label>
            <select id="feed-filter" value={mediaFilter} onChange={(e) => setMediaFilter(e.target.value as typeof mediaFilter)} className="min-h-11 rounded-control border border-control-border bg-card px-2 text-sm text-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              <option value="all">{t("home.filterAll")}</option><option value="image">{t("home.filterImage")}</option><option value="poll">{t("home.filterPoll")}</option><option value="hashtag">{t("home.filterHashtag")}</option>
            </select>
            <label htmlFor="feed-sort" className="sr-only">
              {t("home.sortPosts")}
            </label>
            <select
              id="feed-sort"
              value={sort}
              onChange={(event) => setSort(event.target.value as "latest" | "top")}
              className="min-h-11 rounded-control border border-control-border bg-card px-2 text-sm text-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <option value="latest">{t("common.latest")}</option>
              <option value="top">{t("common.top")}</option>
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
              {refreshing ? t("home.refreshing") : t("home.refresh")}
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
            key={`${tab}-${sort}-${mediaFilter}`}
            currentUserId={user.id}
            following={tab === "following"}
            sort={sort}
            mediaFilter={mediaFilter}
            showNewBanner
            emptyTitle={tab === "following" ? t("home.followingQuiet") : t("feed.noPostsYet")}
            emptyDescription={
              tab === "following" ? (
                <>
                  {t("home.followingQuietBody")}{" "}
                  <Link
                    to="/search"
                    className="font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {t("home.findPeopleToFollow")}
                  </Link>
                  .
                </>
              ) : (
                t("home.beFirst")
              )
            }
          />
        </div>
      </section>
    </SocialAppShell>
  );
}
