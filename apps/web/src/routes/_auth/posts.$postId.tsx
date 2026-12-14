import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { PostCard, type FeedPost } from "@/components/post-card";
import { PostComposer } from "@/components/post-composer";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/posts/$postId")({
  component: PostPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.post") }] }),
});

function PostPage() {
  const { t } = useI18n();
  const { postId } = Route.useParams();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;

  const postQuery = useQuery(trpc.post.byId.queryOptions({ id: postId }));

  return (
    <SocialAppShell activePage="home">
      <section className="py-6 sm:py-8">
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t("common.backHome")}
        </Link>

        {postQuery.isPending ? (
          <div className="mt-4 space-y-3 rounded-panel border border-border bg-card p-5">
            <Skeleton className="h-11 w-11 rounded-avatar" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : postQuery.isError ? (
          <div
            className="mt-4 rounded-panel border border-destructive/40 bg-destructive/5 px-4 py-6 text-center"
            role="alert"
          >
            <h1 className="text-lg font-semibold text-foreground">{t("postPage.notAvailable")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("postPage.notAvailableBody")}
            </p>
            <Button render={<Link to="/home" />} className="mt-4 min-h-11">
              {t("common.goHome")}
            </Button>
          </div>
        ) : (
          <>
            <article className="mt-4 rounded-panel border border-border bg-card">
              <PostCard
                post={postQuery.data.post}
                currentUserId={user.id}
                linkToPost={false}
              />
            </article>

            <div className="mt-6">
              <h2 className="font-display text-lg font-semibold">
                {t("count.replies", { count: postQuery.data.post.replyCount })}
              </h2>
              <PostComposer
                currentUser={user}
                parentId={postQuery.data.post.id}
                placeholder={t("postPage.replyTo", { name: postQuery.data.post.author.name })}
                className="mt-3"
                autoFocus
              />
            </div>

            <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
              {postQuery.data.replies.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">
                  {t("postPage.noReplies")}
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {(postQuery.data.replies as FeedPost[]).map((reply) => (
                    <PostCard
                      key={reply.id}
                      post={reply}
                      currentUserId={user.id}
                      linkToPost={false}
                    />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </SocialAppShell>
  );
}
