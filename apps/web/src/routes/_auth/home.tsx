import { Button } from "@blabber/ui/components/button";
import { Switch } from "@blabber/ui/components/switch";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RefreshCw, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CommonRoomMasthead } from "@/components/common-room-masthead";
import { moveContentTab } from "@/components/content-tabs";
import { NotesBar } from "@/components/extras/notes-bar";
import { StoriesBar } from "@/components/extras/stories-bar";
import { FollowingStarter } from "@/components/following-starter";
import { PostComposer } from "@/components/post-composer";
import { PostFeed, type FeedSort } from "@/components/post-feed";
import { isQuietActive, quietPrefsFromServer, setQuietPrefs, useQuiet } from "@/components/unique/quiet";
import SocialAppShell from "@/components/social-app-shell";
import { swipeDirection, swipeTabIndex, type SwipePoint } from "@/lib/design-v3";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import { getAccountScope, getCommonRoomHeaderVisible, getFeedTab, getLanguage, setCommonRoomHeaderVisible, setFeedTab } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/home")({
  component: HomePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.home") }] }),
});

const TABS = [
  { id: "for-you", label: "home.forYou" },
  { id: "following", label: "home.followingTab" },
] as const;

function HomePage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const [headerChoice, setHeaderChoice] = useState<{ viewerId: string; visible: boolean } | null>(null);
  const showRoomHeader = headerChoice?.viewerId === user.id
    ? headerChoice.visible
    : getCommonRoomHeaderVisible(user.id);
  const [panel, setPanel] = useState<"stories" | "notes" | "filters" | null>(null);
  type Tab = (typeof TABS)[number]["id"];
  type Selection = { tab: Tab; mediaFilter: "all" | "image" | "poll" | "hashtag"; sorts: Record<Tab, FeedSort> };
  const [prior] = useState(() => queryClient.getQueryData<Selection>(["home-selection", user.id]));
  const [tab, setTab] = useState<Tab>(() => prior?.tab ??
    (getAccountScope() === user.id && getFeedTab() === "following" ? "following" : "for-you"));
  const [mediaFilter, setMediaFilter] = useState<Selection["mediaFilter"]>(prior?.mediaFilter ?? "all");
  // Remember deliberate choices across detail visits, never Quiet's overrides.
  const [sorts, setSorts] = useState<Selection["sorts"]>(prior?.sorts ?? {
    "for-you": "recommended",
    following: "latest",
  });
  useEffect(() => { setFeedTab(tab); }, [tab]);
  useEffect(() => () => {
    if (cachedViewer(queryClient) === user.id) {
      queryClient.setQueryData<Selection>(["home-selection", user.id], { tab, mediaFilter, sorts });
    }
  }, [queryClient, user.id, tab, mediaFilter, sorts]);
  const quiet = useQuiet();
  const scheduledQuiet = isQuietActive({ ...quiet.prefs, quietEnabled: false });
  const exitQuiet = useMutation(trpc.unique.setPrefs.mutationOptions({
    onSuccess: (saved) => {
      if (getAccountScope() !== user.id) return;
      setQuietPrefs(quietPrefsFromServer(saved), user.id);
      queryClient.setQueryData(trpc.unique.prefs.queryKey(), saved);
    },
  }));
  const quietNoRecs = quiet.active && quiet.prefs.quietNoRecommendations;
  const effectiveTab = quietNoRecs ? "following" : tab;
  const forceLatest = quietNoRecs || (quiet.active && quiet.prefs.quietChronological);
  const sort = forceLatest ? "latest" : sorts[effectiveTab];
  const defaultSort = forceLatest || effectiveTab === "following" ? "latest" : "recommended";
  const stream = `${effectiveTab}-${sort}-${mediaFilter}-${quiet.active ? "quiet" : "normal"}`;
  const refresh = useRef<() => Promise<void>>(null);
  const [refreshing, setRefreshing] = useState(false);
  const touchStart = useRef<SwipePoint | null>(null);

  async function refreshFeed() {
    setRefreshing(true);
    try {
      await refresh.current?.();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <SocialAppShell activePage="home">
      <section className="home-stream" data-room-header-hidden={!showRoomHeader || undefined}>
        {showRoomHeader ? <CommonRoomMasthead /> : <h1 className="sr-only">{t("nav.home")}</h1>}
        <header className="stream-toolbar sticky top-0 z-(--layer-sticky) flex items-center border-b border-border bg-card">
          <nav className="flex min-w-0 flex-1 items-center flex-wrap">
            <section className="flex min-w-0 flex-wrap"
              role="tablist"
              onKeyDown={moveContentTab}
              aria-label={t("home.feedLabel")}
            >
              {TABS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`feed-tab-${id}`}
                  aria-selected={effectiveTab === id}
                  tabIndex={effectiveTab === id ? 0 : -1}
                  disabled={quietNoRecs && id === "for-you"}
                  aria-controls="feed-panel"
                  onClick={() => { setTab(id); setPanel(null); }}
                  className={`relative min-h-14 shrink-0 cursor-pointer px-3.5 text-sm whitespace-nowrap transition-colors after:absolute after:inset-x-3.5 after:bottom-0 after:h-[3px] after:rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
                    effectiveTab === id
                      ? "font-semibold text-foreground after:bg-primary"
                      : "font-medium text-muted-foreground after:bg-transparent hover:text-foreground"
                  }`}
                >
                  {t(label as MessageKey)}
                </button>
              ))}
            </section>
            {(["stories", "notes"] as const).map(item => (
              <button key={item} type="button" aria-expanded={panel === item}
                onClick={() => setPanel(panel === item ? null : item)}
                className="min-h-14 shrink-0 cursor-pointer px-3.5 text-sm font-medium hover:bg-muted aria-expanded:text-primary-text">
                {t(item === "stories" ? "extras.storiesTitle" : "extras.notesTitle")}
              </button>
            ))}
          </nav>
          <button type="button" aria-label={t("home.filterPosts")} title={t("home.filterPosts")}
            aria-expanded={panel === "filters"} onClick={() => setPanel(panel === "filters" ? null : "filters")}
            className={`grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-muted ${panel === "filters" || mediaFilter !== "all" || sort !== defaultSort ? "text-primary-text" : "text-muted-foreground"}`}>
            <SlidersHorizontal className="size-4" aria-hidden="true" />
          </button>
          <Button type="button" variant="ghost" size="icon" className="mr-1 size-11 rounded-full text-muted-foreground"
            aria-label={refreshing ? t("home.refreshing") : t("home.refresh")} title={t("home.refresh")} disabled={refreshing} onClick={() => void refreshFeed()}>
            <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          </Button>
        </header>
        <section hidden={panel !== "stories"}><StoriesBar currentUser={user} /></section>
        <section hidden={panel !== "notes"}><NotesBar currentUser={user} /></section>
        {panel === "filters" && (
          <section className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <label htmlFor="feed-filter" className="sr-only">{t("home.filterPosts")}</label>
            <Select id="feed-filter" value={mediaFilter} onChange={(e) => setMediaFilter(e.target.value as typeof mediaFilter)} className="min-h-11 w-auto max-w-36 cursor-pointer rounded-[10px] border border-border bg-card px-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              <option value="all">{t("home.filterAll")}</option><option value="image">{t("home.filterImage")}</option><option value="poll">{t("home.filterPoll")}</option><option value="hashtag">{t("home.filterHashtag")}</option>
            </Select>
            {!forceLatest && (<>
            <label htmlFor="feed-sort" className="sr-only">
              {t("home.sortPosts")}
            </label>
            <Select
              id="feed-sort"
              value={sort}
              onValueChange={(value) => {
                if (value === "latest" || value === "top" || (value === "recommended" && effectiveTab === "for-you")) {
                  setSorts({ ...sorts, [effectiveTab]: value });
                }
              }}
              className="min-h-11 w-auto max-w-36 cursor-pointer rounded-[10px] border border-border bg-card px-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {effectiveTab === "for-you" && (
                <option value="recommended">{t("home.recommended")}</option>
              )}
              <option value="latest">{t("common.latest")}</option>
              <option value="top">{t("common.top")}</option>
            </Select>
            </>)}
            <label htmlFor="show-common-room-header" className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 text-sm font-medium sm:w-auto">
              <span>{t("room.showHeader")}</span>
              <Switch
                id="show-common-room-header"
                checked={showRoomHeader}
                onCheckedChange={(visible) => {
                  setCommonRoomHeaderVisible(user.id, visible);
                  setHeaderChoice({ viewerId: user.id, visible });
                }}
              />
            </label>
          </section>
        )}

        {effectiveTab === "following" && (
          <p className="mt-2.5 text-sm text-muted-foreground" role="note">
            {t("home.followingHint")}
          </p>
        )}

        <PostComposer currentUser={user} className="stream-composer mt-3" />

        <div
          id="feed-panel"
          role="tabpanel"
          aria-labelledby={`feed-tab-${effectiveTab}`}
          aria-label={t("design.feedSwipe")}
          className="mt-2.5"
          onTouchStart={(event) => {
            const touch = event.touches[0];
            touchStart.current = touch
              ? { x: touch.clientX, y: touch.clientY, at: Date.now() }
              : null;
          }}
          onTouchEnd={(event) => {
            const start = touchStart.current;
            const touch = event.changedTouches[0];
            touchStart.current = null;
            if (!start || !touch || quietNoRecs) return;
            const direction = swipeDirection(start, {
              x: touch.clientX,
              y: touch.clientY,
              at: Date.now(),
            });
            const current = TABS.findIndex((item) => item.id === tab);
            const next = swipeTabIndex(current, TABS.length, direction);
            if (next !== current) setTab(TABS[next]!.id);
          }}
        >
          {quiet.active && (
            <div className="mb-2.5 rounded-[12px] bg-accent px-4 py-2 text-sm font-medium">
              <div className="flex flex-wrap items-center justify-between gap-x-4">
                <p role="status">{t("unique.quietActiveNote")}</p>
                {scheduledQuiet ? (
                  <Link to="/settings" search={{ section: "discovery" }} hash="quiet-mode"
                    className="inline-flex min-h-11 items-center rounded-sm text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                    {t("unique.quietSchedule")}
                  </Link>
                ) : (
                  <Button type="button" variant="outline" className="min-h-11" disabled={exitQuiet.isPending}
                    onClick={() => exitQuiet.mutate({ quietEnabled: false })}>
                    {t("unique.quietExit")}
                  </Button>
                )}
              </div>
              {exitQuiet.error && <p role="alert" className="mt-1 text-destructive">{tError(exitQuiet.error)}</p>}
            </div>
          )}
          <PostFeed
            key={`${user.id}-${stream}`}
            currentUserId={user.id}
            following={effectiveTab === "following"}
            sort={sort}
            mediaFilter={mediaFilter}
            homeStream={stream}
            refreshRef={refresh}
            emptyAction={
              effectiveTab === "following" && sort === "latest" && mediaFilter === "all" && !quiet.active
                ? <FollowingStarter key={user.id} />
                : undefined
            }
            emptyTitle={effectiveTab === "following" ? t("home.followingQuiet") : t("feed.noPostsYet")}
            emptyDescription={
              effectiveTab === "following" ? (
                <>
                  {t("home.followingQuietBody")}{" "}
                  <Link
                    to="/search"
                    className="rounded-sm font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
