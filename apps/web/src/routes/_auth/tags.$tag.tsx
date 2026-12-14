import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Hash } from "lucide-react";
import { toast } from "sonner";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/tags/$tag")({
  component: TagPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.hashtag") }] }),
});
function TagPage() {
  const { t, tError } = useI18n();
  const { tag } = Route.useParams();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const safety = useQuery(trpc.safety.state.queryOptions());
  const following = (safety.data?.followedHashtags ?? []).includes(tag.toLowerCase());
  const toggle = useMutation(trpc.safety.toggleFollowHashtag.mutationOptions({
    onSuccess: async (r) => { toast.success(r.following ? t("tags.followingToast", { tag: r.tag }) : t("explore.unfollowedTag", { tag: r.tag })); await queryClient.invalidateQueries(); },
    onError: (e) => toast.error(tError(e)),
  }));
  return (
    <SocialAppShell activePage="explore">
      <section className="py-6 sm:py-8">
        <Link to="/explore" className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><ArrowLeft className="size-4" aria-hidden="true" /> {t("explore.title")}</Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl"><Hash className="size-7 text-primary" aria-hidden="true" />{tag}</h1>
          <Button type="button" variant={following ? "outline" : "default"} className="min-h-11" aria-pressed={following} disabled={toggle.isPending} onClick={() => toggle.mutate({ tag })}>{following ? t("tags.followingHashtag") : t("tags.followHashtag")}</Button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("tags.postsWith", { tag })}</p>
        <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
          <PostFeed currentUserId={user.id} hashtag={tag} emptyTitle={t("tags.noPosts", { tag })} emptyDescription={t("tags.writeFirst")} />
        </div>
      </section>
    </SocialAppShell>
  );
}
