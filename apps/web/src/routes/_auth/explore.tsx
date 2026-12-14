import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarDays, CalendarHeart, Compass, FolderKanban, Hash, Hourglass, LayoutGrid, MapPin, MessageCircleQuestion, Orbit, Rss, Sparkles, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FollowButton } from "@/components/follow-button";
import { PersonRow, type PersonUser } from "@/components/extras/shared";
import { PostCard, type FeedPost } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
import { FeedSkeleton, PeopleSkeleton } from "@/components/skeletons";
import { useQuiet } from "@/components/unique/quiet";
import { UserAvatar } from "@/components/user-avatar";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/explore")({
  component: ExplorePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.explore") }] }),
});

function ExplorePage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"top" | "latest">("top");
  const quiet = useQuiet();
  const quietNoRecs = quiet.active && quiet.prefs.quietNoRecommendations;
  const effectiveTab = quietNoRecs ? "latest" : tab;
  const trending = useQuery(trpc.post.trendingHashtags.queryOptions({ limit: 10 }));
  const people = useQuery(trpc.user.trendingPeople.queryOptions({ limit: 8 }));
  const topWeek = useQuery(trpc.post.topWeek.queryOptions({ limit: 10 }));
  const safety = useQuery(trpc.safety.state.queryOptions());
  const discover = useQuery(trpc.extras.discoverPeople.queryOptions({ limit: 6 }));
  const toggleTag = useMutation(trpc.safety.toggleFollowHashtag.mutationOptions({
    onSuccess: async (r) => { toast.success(r.following ? t("explore.followingTag", { tag: r.tag }) : t("explore.unfollowedTag", { tag: r.tag })); await queryClient.invalidateQueries(); },
    onError: (e) => toast.error(tError(e)),
  }));
  const followedTags = new Set(safety.data?.followedHashtags ?? []);
  return (
    <SocialAppShell activePage="explore">
      <section className="py-4 sm:py-6">
        <h1 className="flex items-center gap-2 text-[21px] leading-7 font-[650] tracking-[-0.01em]"><Compass className="size-6 text-primary" aria-hidden="true" /> {t("explore.title")}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">{t("explore.subtitle")}</p>

        <h2 className="mt-6 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("extras.exploreTitle")}</h2>
        <nav aria-label={t("extras.exploreTitle")} className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {([
            { to: "/common-ground", label: "extras.commonGroundTitle", icon: Sparkles },
            { to: "/events", label: "extras.eventsTitle", icon: CalendarDays },
            { to: "/local", label: "extras.localTitle", icon: MapPin },
            { to: "/spaces", label: "extras.spacesTitle", icon: Orbit },
            { to: "/feeds", label: "extras.feedsTitle", icon: Rss },
            { to: "/boards", label: "extras.boardsTitle", icon: LayoutGrid },
            { to: "/studio", label: "extras.studioTitle", icon: Users },
            { to: "/daily", label: "unique.navDaily", icon: CalendarHeart },
            { to: "/projects", label: "unique.navProjects", icon: FolderKanban },
            { to: "/time-capsule", label: "unique.navCapsule", icon: Hourglass },
            { to: "/ask", label: "unique.navAsk", icon: MessageCircleQuestion },
          ] as const).map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to} className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-[16px] border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] px-4 py-3 text-[15px] font-semibold break-words transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" /> {t(label)}
            </Link>
          ))}
        </nav>

        {!quietNoRecs && (<>
        <h2 className="mt-6 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("extras.discoverTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("extras.discoverSubtitle")}</p>
        <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] text-card-foreground">
          {discover.isPending ? <div className="px-4 py-4"><PeopleSkeleton /></div>
          : discover.isError ? <p className="px-4 py-6 text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : !discover.data?.people.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{t("extras.discoverEmpty")}</p>
          : <ul className="divide-y divide-border">{(discover.data.people as Array<{ user: PersonUser; shared: string[]; score: number }>).map((person) => (
            <PersonRow key={person.user.id} user={person.user} shared={person.shared} score={person.score} />
          ))}</ul>}
        </div>

        <h2 className="mt-6 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("explore.trendingHashtags")}</h2>
        <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] text-card-foreground">
          {trending.isPending ? <p className="px-4 py-6 text-sm text-muted-foreground" role="status">{t("shell.loadingHashtags")}</p>
          : trending.isError ? <p className="px-4 py-6 text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : !trending.data?.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{t("explore.noHashtags")}</p>
          : <ul className="divide-y divide-border">{trending.data.map(({ tag, count }) => (
            <li key={tag} className="flex items-center gap-2 px-4 py-2 transition-colors hover:bg-muted/50">
              <Link to="/tags/$tag" params={{ tag }} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[12px] text-[15px] focus-visible:outline-2 focus-visible:outline-ring"><Hash className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0 flex-1 truncate font-semibold" title={tag}>{tag}</span><span className="text-[13px] tabular-nums text-muted-foreground">{t("count.posts", { count })}</span></Link>
              <Button type="button" size="sm" variant={followedTags.has(tag) ? "outline" : "default"} className={followedTags.has(tag) ? "min-h-11 rounded-full border-border bg-card px-4 font-semibold text-foreground hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive" : "min-h-11 rounded-full px-4 font-semibold"} aria-pressed={followedTags.has(tag)} disabled={toggleTag.isPending} onClick={() => toggleTag.mutate({ tag })}>{followedTags.has(tag) ? t("follow.following") : t("follow.follow")}</Button>
            </li>))}</ul>}
        </div>

        <h2 className="mt-6 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("explore.trendingPeople")}</h2>
        <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] text-card-foreground">
          {people.isPending ? <div className="px-4 py-4"><PeopleSkeleton /></div>
          : people.isError ? <p className="px-4 py-6 text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : !people.data?.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{t("explore.noTrendingPeople")}</p>
          : <ul className="divide-y divide-border">{(people.data as unknown as any[]).map((person: any) => (
            <li key={person.id} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50">
              <Link to="/users/$userId" params={{ userId: person.id }} className="flex min-w-0 flex-1 items-center gap-3 rounded-[12px] focus-visible:outline-2 focus-visible:outline-ring"><UserAvatar name={person.name} image={person.image} className="size-10 text-sm" /><span className="min-w-0"><span className="block truncate text-[15px] leading-5 font-semibold">{person.name}</span>{person.username && <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>}</span></Link>
              {!person.isSelf && <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />}
            </li>))}</ul>}
        </div>

        </>)}
        <div className="sticky top-0 z-20 mt-6 flex items-center gap-1 border-b border-border bg-background/90 backdrop-blur-sm" role="tablist" aria-label={t("explore.postsLabel")}>
          {([["top", t("explore.topWeek")], ["latest", t("common.latest")]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={effectiveTab === id} onClick={() => setTab(id)} className={`min-h-11 min-w-[7rem] flex-1 cursor-pointer rounded-t-[12px] px-3 text-[15px] font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${effectiveTab === id ? "border-b-2 border-primary text-foreground" : "border-b-2 border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}>{label}</button>
          ))}
        </div>
        <div className="mt-4">
          {effectiveTab === "latest" ? <PostFeed currentUserId={user.id} sort="latest" emptyTitle={t("explore.nothingYet")} emptyDescription={t("explore.nothingBody")} />
          : topWeek.isPending ? <FeedSkeleton />
          : topWeek.isError ? <p className="rounded-[14px] border border-border bg-card px-4 py-8 text-center text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          : !topWeek.data?.length ? <p className="rounded-[14px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{t("explore.noPostsWeek")}</p>
          : <div className="space-y-3">{(topWeek.data as unknown as FeedPost[]).map((post) => <PostCard key={post.id} post={post} currentUserId={user.id} />)}</div>}
        </div>
      </section>
    </SocialAppShell>
  );
}
