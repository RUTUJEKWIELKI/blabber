import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Hash } from "lucide-react";
import { toast } from "sonner";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/tags/$tag")({
  component: TagPage,
  head: () => ({ meta: [{ title: "Hashtag | Incommon" }] }),
});
function TagPage() {
  const { tag } = Route.useParams();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const safety = useQuery(trpc.safety.state.queryOptions());
  const following = (safety.data?.followedHashtags ?? []).includes(tag.toLowerCase());
  const toggle = useMutation(trpc.safety.toggleFollowHashtag.mutationOptions({
    onSuccess: async (r) => { toast.success(r.following ? `Following #${r.tag} — it now feeds your Following tab` : `Unfollowed #${r.tag}`); await queryClient.invalidateQueries(); },
    onError: (e) => toast.error(e.message),
  }));
  return (
    <SocialAppShell activePage="explore">
      <section className="py-6 sm:py-8">
        <Link to="/explore" className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><ArrowLeft className="size-4" aria-hidden="true" /> Explore</Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl"><Hash className="size-7 text-primary" aria-hidden="true" />{tag}</h1>
          <Button type="button" variant={following ? "outline" : "default"} className="min-h-11" aria-pressed={following} disabled={toggle.isPending} onClick={() => toggle.mutate({ tag })}>{following ? "Following hashtag" : "Follow hashtag"}</Button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Posts with #{tag}. Followed hashtags also appear in your Following feed.</p>
        <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
          <PostFeed currentUserId={user.id} hashtag={tag} emptyTitle={`No posts with #${tag} yet`} emptyDescription="Write the first one from Home." />
        </div>
      </section>
    </SocialAppShell>
  );
}
