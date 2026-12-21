import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Hash } from "lucide-react";
import { toast } from "sonner";
import { FollowAction } from "@/components/follow-button";
import { RoomHeading } from "@/components/room-heading";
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
      <section className="py-4 sm:py-6">
        <Link to="/explore" className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"><ArrowLeft className="size-4" aria-hidden="true" /> {t("explore.title")}</Link>
        <RoomHeading
          title={tag}
          subtitle={t("tags.postsWith", { tag })}
          icon={Hash}
          actions={(
            <FollowAction kind="topic" aria-pressed={following} pending={toggle.isPending} onClick={() => toggle.mutate({ tag })}>
              {following ? t("tags.followingHashtag") : t("tags.followHashtag")}
            </FollowAction>
          )}
        />
        <div className="mt-4">
          <PostFeed currentUserId={user.id} hashtag={tag} emptyTitle={t("tags.noPosts", { tag })} emptyDescription={t("tags.writeFirst")} />
        </div>
      </section>
    </SocialAppShell>
  );
}
