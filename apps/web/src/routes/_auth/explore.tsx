import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowDown, CalendarDays, CalendarHeart, ChevronDown, Compass, FolderKanban, Hash, Hourglass, LayoutGrid, MapPin, MessageCircleQuestion, Orbit, Rss, Sparkles, Users, UsersRound } from "lucide-react";
import { z } from "zod";
import { optionalEnumParam } from "@/lib/search-params";
import { toast } from "sonner";
import { AskFeedbackList } from "@/components/ask-feedback";
import { ContentTabs } from "@/components/content-tabs";
import { FollowAction, FollowButton } from "@/components/follow-button";
import { PersonRow, type PersonUser } from "@/components/extras/shared";
import { PostCard, type FeedPost } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import { WorkspaceHeading } from "@/components/workspace-heading";
import SocialAppShell from "@/components/social-app-shell";
import { FeedSkeleton, PeopleSkeleton } from "@/components/skeletons";
import { useQuiet } from "@/components/unique/quiet";
import { UserAvatar } from "@/components/user-avatar";
import { trendingTags } from "@/lib/feed-ui";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/explore")({
  validateSearch: z.object({ tab: optionalEnumParam(["top", "latest", "respond", "mine"]) }),
  component: ExplorePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.explore") }] }),
});

function ExplorePage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const explicitTab = Route.useSearch().tab;
  const [resultsFirst] = useState(explicitTab !== undefined);
  const tab = explicitTab ?? "top";
  const navigate = Route.useNavigate();
  const setTab = (next: typeof tab) => {
    void navigate({ search: { tab: next }, replace: true, resetScroll: false });
  };
  const quiet = useQuiet();
  const quietNoRecs = quiet.active && quiet.prefs.quietNoRecommendations;
  const effectiveTab = quietNoRecs && (tab === "top" || tab === "respond") ? "latest" : tab;
  const trending = useQuery({ ...trpc.post.trendingHashtags.queryOptions({ limit: 10 }), enabled: !quietNoRecs });
  const people = useQuery({ ...trpc.user.trendingPeople.queryOptions({ limit: 8 }), enabled: !quietNoRecs });
  const topWeek = useQuery({ ...trpc.post.topWeek.queryOptions({ limit: 10 }), enabled: effectiveTab === "top" });
  const safety = useQuery({ ...trpc.safety.state.queryOptions(), enabled: !quietNoRecs });
  const discover = useQuery({ ...trpc.extras.discoverPeople.queryOptions({ limit: 6 }), enabled: !quietNoRecs });
  const toggleTag = useMutation(trpc.safety.toggleFollowHashtag.mutationOptions({
    onSuccess: async (r) => { toast.success(r.following ? t("explore.followingTag", { tag: r.tag }) : t("explore.unfollowedTag", { tag: r.tag })); await queryClient.invalidateQueries(); },
    onError: (e) => toast.error(tError(e)),
  }));
  const followedTags = new Set(safety.data?.followedHashtags ?? []);
  // One trending threshold everywhere (A17/A20); empty sections hide
  // instead of stacking "nothing here" cards (A20).
  const trendingList = trendingTags(trending.data);
  const showDiscover = !quietNoRecs && (discover.isPending || discover.isError || Boolean(discover.data?.people.length));
  const showTrendingTags = !quietNoRecs && (trending.isPending || trending.isError || trendingList.length > 0);
  const showTrendingPeople = !quietNoRecs && (people.isPending || people.isError || Boolean(people.data?.length));
  // Keep the initial layout stable when people switch tabs in-place.
  // A shared tab URL opens with the requested results above the directory.
  const directory = (
    <div className="room-directory min-w-0 overflow-hidden rounded-2xl">
      <h2 className="text-lg font-semibold tracking-tight">{t("extras.exploreTitle")}</h2>
      {([
        {
          heading: "ia.community",
          tiles: [
            { to: "/common-ground", label: "extras.commonGroundTitle", desc: "extras.commonGroundSubtitle", icon: Sparkles, priority: true },
            { to: "/common", label: "beta5.navCommon", desc: "beta5.commonSubtitle", icon: UsersRound, priority: true },
            { to: "/events", label: "extras.eventsTitle", desc: "extras.eventsSubtitle", icon: CalendarDays, priority: true },
            { to: "/local", label: "extras.localTitle", desc: "extras.localSubtitle", icon: MapPin, priority: false },
            { to: "/spaces", label: "extras.spacesTitle", desc: "extras.spacesSubtitle", icon: Orbit, priority: false },
          ],
        },
        {
          heading: "ia.createCollect",
          tiles: [
            { to: "/feeds", label: "extras.feedsTitle", desc: "extras.feedsSubtitle", icon: Rss, priority: false },
            { to: "/boards", label: "extras.boardsTitle", desc: "extras.boardsSubtitle", icon: LayoutGrid, priority: false },
            { to: "/studio", label: "extras.studioTitle", desc: "extras.studioSubtitle", icon: Users, priority: false },
            { to: "/projects", label: "unique.navProjects", desc: "unique.projectsSubtitle", icon: FolderKanban, priority: false },
          ],
        },
        {
          heading: "ia.everyDay",
          tiles: [
            { to: "/daily", label: "unique.navDaily", desc: "unique.dailySubtitle", icon: CalendarHeart, priority: false },
            { to: "/time-capsule", label: "unique.navCapsule", desc: "unique.capsuleSubtitle", icon: Hourglass, priority: false },
            { to: "/ask", label: "unique.navAsk", desc: "unique.askSubtitle", icon: MessageCircleQuestion, priority: false },
          ],
        },
      ] as const).map((group) => (
        <details key={group.heading} open={group.heading === "ia.community"} className="group/directory mt-2 border-t border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-1 text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <h3 id={`explore-group-${group.heading}`} className="flex w-full items-center justify-between gap-3">
              {t(group.heading)}
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open/directory:rotate-180" />
            </h3>
          </summary>
          <nav aria-labelledby={`explore-group-${group.heading}`} className="room-directory-links gap-2 pb-3 sm:grid-cols-2">
            {group.tiles.map(({ to, label, desc, icon: Icon, priority }) => (
              <Link key={to} to={to} className="flex min-h-11 min-w-0 items-start gap-2 rounded-xl border border-border bg-background/50 px-3 py-2.5 text-start wrap-anywhere hover:border-primary/40 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring">
                <Icon className={`mt-0.5 size-8 shrink-0 rounded-lg p-1.5 ${priority ? "bg-accent text-primary-text" : "bg-muted text-muted-foreground"}`} aria-hidden="true" />
                <span className="min-w-0">
                  <span className={`block font-semibold break-words ${priority ? "text-base" : "text-[15px]"}`}>{t(label)}</span>
                  <span className="mt-0.5 line-clamp-2 text-sm leading-5 text-muted-foreground sm:line-clamp-none">{t(desc)}</span>
                </span>
              </Link>
            ))}
          </nav>
        </details>
      ))}
    </div>
  );
  return (
    <SocialAppShell activePage="explore">
      <section className="py-4 sm:py-6">
        <WorkspaceHeading title={t("explore.title")} subtitle={t("explore.subtitle")} icon={Compass} actions={!resultsFirst && <a href="#explore-posts-title" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-primary-text hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowDown className="size-4" aria-hidden="true" />{t("explore.postsLabel")}
        </a>} />
        {!resultsFirst && directory}

        <h2 id="explore-posts-title" tabIndex={-1} className="mt-6 scroll-mt-24 text-lg font-semibold tracking-tight">{t("explore.postsLabel")}</h2>
        <ContentTabs
          label={t("explore.postsLabel")}
          panelId="explore-posts"
          active={effectiveTab}
          onChange={setTab}
          className="sticky top-12 z-(--layer-sticky) mt-2 lg:top-0"
          tabs={[
            { id: "top", label: t("explore.topWeek"), disabled: quietNoRecs },
            { id: "latest", label: t("common.latest") },
            { id: "respond", label: t("askFeed.respond"), disabled: quietNoRecs },
            { id: "mine", label: t("askFeed.mine") },
          ]}
        />
        <div className="mt-4" id="explore-posts" role="tabpanel" aria-labelledby={`explore-posts-${effectiveTab}`}>
          {effectiveTab === "respond" || effectiveTab === "mine" ? <AskFeedbackList key={user.id + effectiveTab} mode={effectiveTab} />
          : effectiveTab === "latest" ? <PostFeed currentUserId={user.id} sort="latest" emptyTitle={t("explore.nothingYet")} emptyDescription={t("explore.nothingBody")} />
          : topWeek.isPending ? <FeedSkeleton />
          : topWeek.isError ? <p className="rounded-[14px] border border-border bg-card px-4 py-8 text-center text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : !topWeek.data?.length ? <p className="rounded-[14px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{t("explore.noPostsWeek")}</p>
          : <div className="space-y-3">{(topWeek.data as unknown as FeedPost[]).map((post) => <PostCard key={post.id} post={post} currentUserId={user.id} />)}</div>}
        </div>

        {resultsFirst && directory}

        {showDiscover && (<>
        <h2 className="mt-6 scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("extras.discoverTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("extras.discoverSubtitle")}</p>
        <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-(--shadow-card) text-card-foreground">
          {discover.isPending ? <div className="px-4 py-4"><PeopleSkeleton /></div>
          : discover.isError ? <p className="px-4 py-6 text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : <ul className="divide-y divide-border">{(discover.data.people as Array<{ user: PersonUser; shared: string[]; score: number }>).map((person) => (
            <PersonRow key={person.user.id} user={person.user} shared={person.shared} score={person.score} />
          ))}</ul>}
        </div>
        </>)}
        {showTrendingTags && (
        <section aria-labelledby="explore-trending" className="xl:hidden">
        <h2 id="explore-trending" className="mt-6 scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("explore.trendingHashtags")}</h2>
        <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-(--shadow-card) text-card-foreground">
          {trending.isPending ? <p className="px-4 py-6 text-sm text-muted-foreground" role="status">{t("shell.loadingHashtags")}</p>
          : trending.isError ? <p className="px-4 py-6 text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : <ul className="divide-y divide-border">{trendingList.map(({ tag, count }) => (
            <li key={tag} className="flex items-center gap-2 px-4 py-2 transition-colors hover:bg-muted/50">
              <Link to="/tags/$tag" params={{ tag }} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[12px] text-[15px] focus-visible:outline-2 focus-visible:outline-ring"><Hash className="size-4 shrink-0 text-primary-text" aria-hidden="true" /><span className="min-w-0 flex-1 truncate font-semibold" title={tag}>{tag}</span><span className="text-[13px] tabular-nums text-muted-foreground">{t("count.posts", { count })}</span></Link>
              <FollowAction
                kind="topic"
                aria-pressed={followedTags.has(tag)}
                aria-label={followedTags.has(tag) ? t("follow.unfollowName", { name: `#${tag}` }) : t("follow.followName", { name: `#${tag}` })}
                disabled={toggleTag.isPending}
                pending={toggleTag.isPending && toggleTag.variables?.tag === tag}
                onClick={() => toggleTag.mutate({ tag })}
              >
                {followedTags.has(tag) ? t("follow.following") : t("follow.follow")}
              </FollowAction>
            </li>))}</ul>}
        </div>
        </section>
        )}
        {showTrendingPeople && (<>
        <h2 className="mt-6 scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("explore.trendingPeople")}</h2>
        <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-(--shadow-card) text-card-foreground">
          {people.isPending ? <div className="px-4 py-4"><PeopleSkeleton /></div>
          : people.isError ? <p className="px-4 py-6 text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : <ul className="divide-y divide-border">{(people.data as unknown as any[]).map((person: any) => (
            <li key={person.id} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50">
              <Link to="/users/$userId" params={{ userId: person.id }} className="flex min-w-0 flex-1 items-center gap-3 rounded-[12px] focus-visible:outline-2 focus-visible:outline-ring"><UserAvatar name={person.name} image={person.image} className="size-10 text-sm" /><span className="min-w-0"><span className="block truncate text-[15px] leading-5 font-semibold">{person.name}</span>{person.username && <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>}</span></Link>
              {!person.isSelf && <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />}
            </li>))}</ul>}
        </div>

        </>)}

      </section>
    </SocialAppShell>
  );
}
