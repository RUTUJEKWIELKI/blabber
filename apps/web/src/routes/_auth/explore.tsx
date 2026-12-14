import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Compass, Hash } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FollowButton } from "@/components/follow-button";
import { PostCard, type FeedPost } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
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
  const trending = useQuery(trpc.post.trendingHashtags.queryOptions({ limit: 10 }));
  const people = useQuery(trpc.user.trendingPeople.queryOptions({ limit: 8 }));
  const topWeek = useQuery(trpc.post.topWeek.queryOptions({ limit: 10 }));
  const safety = useQuery(trpc.safety.state.queryOptions());
  const toggleTag = useMutation(trpc.safety.toggleFollowHashtag.mutationOptions({
    onSuccess: async (r) => { toast.success(r.following ? t("explore.followingTag", { tag: r.tag }) : t("explore.unfollowedTag", { tag: r.tag })); await queryClient.invalidateQueries(); },
    onError: (e) => toast.error(tError(e)),
  }));
  const followedTags = new Set(safety.data?.followedHashtags ?? []);
  return (
    <SocialAppShell activePage="explore">
      <section className="py-6 sm:py-8">
        <h1 className="flex items-center gap-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl"><Compass className="size-7 text-primary" aria-hidden="true" /> {t("explore.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("explore.subtitle")}</p>

        <h2 className="mt-8 font-display text-lg font-semibold">{t("explore.trendingHashtags")}</h2>
        <div className="mt-3 overflow-hidden rounded-panel border border-border bg-card">
          {trending.isPending ? <p className="px-4 py-6 text-sm text-muted-foreground" role="status">{t("shell.loadingHashtags")}</p>
          : !trending.data?.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{t("explore.noHashtags")}</p>
          : <ul className="divide-y divide-border">{trending.data.map(({ tag, count }) => (
            <li key={tag} className="flex items-center gap-2 px-4 py-2">
              <Link to="/tags/$tag" params={{ tag }} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"><Hash className="size-4 text-primary" aria-hidden="true" /><span className="flex-1 truncate font-medium">{tag}</span><span className="tabular-nums text-muted-foreground">{t("count.posts", { count })}</span></Link>
              <Button type="button" size="sm" variant={followedTags.has(tag) ? "outline" : "default"} className="min-h-11" aria-pressed={followedTags.has(tag)} disabled={toggleTag.isPending} onClick={() => toggleTag.mutate({ tag })}>{followedTags.has(tag) ? t("follow.following") : t("follow.follow")}</Button>
            </li>))}</ul>}
        </div>

        <h2 className="mt-8 font-display text-lg font-semibold">{t("explore.trendingPeople")}</h2>
        <div className="mt-3 overflow-hidden rounded-panel border border-border bg-card">
          {people.isPending ? <p className="px-4 py-6 text-sm text-muted-foreground" role="status">{t("extras.loadingPeople")}</p>
          : !people.data?.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{t("explore.noTrendingPeople")}</p>
          : <ul className="divide-y divide-border">{(people.data as unknown as any[]).map((person: any) => (
            <li key={person.id} className="flex items-center gap-3 px-4 py-3">
              <Link to="/users/$userId" params={{ userId: person.id }} className="flex min-w-0 flex-1 items-center gap-3 focus-visible:outline-2 focus-visible:outline-ring"><UserAvatar name={person.name} image={person.image} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{person.name}</span>{person.username && <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>}</span></Link>
              {!person.isSelf && <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />}
            </li>))}</ul>}
        </div>

        <div className="mt-8 flex items-center gap-1 border-b border-border" role="tablist" aria-label={t("explore.postsLabel")}>
          {([["top", t("explore.topWeek")], ["latest", t("common.latest")]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`min-h-11 cursor-pointer rounded-t-control px-4 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${tab === id ? "border-b-2 border-primary text-foreground" : "border-b-2 border-transparent text-muted-foreground"}`}>{label}</button>
          ))}
        </div>
        <div className="overflow-hidden rounded-b-panel border border-t-0 border-border bg-card">
          {tab === "latest" ? <PostFeed currentUserId={user.id} sort="latest" emptyTitle={t("explore.nothingYet")} emptyDescription={t("explore.nothingBody")} />
          : topWeek.isPending ? <p className="px-4 py-8 text-sm text-muted-foreground" role="status">{t("explore.loadingTop")}</p>
          : !topWeek.data?.length ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("explore.noPostsWeek")}</p>
          : <div className="divide-y divide-border">{(topWeek.data as unknown as FeedPost[]).map((post) => <PostCard key={post.id} post={post} currentUserId={user.id} />)}</div>}
        </div>
      </section>
    </SocialAppShell>
  );
}
