import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, MessagesSquare } from "lucide-react";
import { useEffect, useRef } from "react";

import { CreatorDeskHeader } from "@/components/creator-desk";
import { PostCard, type FeedPost } from "@/components/post-card";
import { PostComposer } from "@/components/post-composer";
import { ThreadMuteButton } from "@/components/thread-mute-button";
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

  // A link may be opened after a block or audience change. A cached
  // detail response is not authority to render either participant's card.
  const postQuery = useQuery({
    ...trpc.post.byId.queryOptions({ id: postId }),
    refetchOnMount: "always",
    staleTime: 0,
    gcTime: 0,
  });

  return (
    <SocialAppShell activePage="home">
      <section className="creator-desk">
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t("common.backHome")}
        </Link>
        {postQuery.isSuccess && postQuery.isFetchedAfterMount && <CreatorDeskHeader icon={MessagesSquare}
          title={t("postPage.discussion")} actions={<ThreadMuteButton key={"mute:" + postId} postId={postId} />} />}

        {postQuery.isPaused && !postQuery.isFetchedAfterMount ? (
          <p role="status" className="mt-4 text-sm text-muted-foreground">{t("offline.heading")}</p>
        ) : postQuery.isPending || !postQuery.isFetchedAfterMount ? (
          <div className="mt-4 space-y-3 rounded-[14px] border border-border bg-card p-4">
            <Skeleton className="size-10 rounded-full" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : postQuery.isError ? (
          <div
            className="mt-4 rounded-[16px] border border-destructive/40 bg-destructive/5 px-4 py-6 text-center"
            role="alert"
          >
            <h1 className="text-lg font-semibold text-foreground">{t("postPage.notAvailable")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("postPage.notAvailableBody")}
            </p>
            <Button render={<Link to="/home" />} className="mt-4 min-h-11 rounded-full bg-primary px-5 font-bold text-primary-foreground hover:bg-primary/90">
              {t("common.goHome")}
            </Button>
          </div>
        ) : postQuery.data.post.parentId ? (
          <FocusedReply
            key={postId}
            parent={postQuery.data.parent}
            reply={postQuery.data.post}
            currentUserId={user.id}
          />
        ) : (
          <>
            <div className="mt-4">
              <PostCard
                post={postQuery.data.post}
                currentUserId={user.id}
                linkToPost={false}
              />
            </div>

            <div className="mt-6">
              <h2 className="text-lg font-bold tracking-tight">
                {t("count.replies", { count: postQuery.data.post.replyCount })}
              </h2>
              <PostComposer
                key={postId}
                currentUser={user}
                parentId={postQuery.data.post.id}
                placeholder={t("postPage.replyTo", { name: postQuery.data.post.author.name })}
                className="mt-3"
              />
            </div>

            <div className="mt-4">
              {postQuery.data.replies.length === 0 ? (
                <p className="rounded-[14px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                  {t("postPage.noReplies")}
                </p>
              ) : (
                <div className="creator-replies">
                  {(postQuery.data.replies as FeedPost[]).map((reply) => (
                    <PostCard
                      key={reply.id}
                      post={reply}
                      currentUserId={user.id}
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

function FocusedReply({ parent, reply, currentUserId }: {
  parent: FeedPost | null;
  reply: FeedPost;
  currentUserId: string;
}) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // An article or media above the target may fill the viewport. Focus
    // the selected reply, not the keyboard-opening composer of its parent.
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "center" });
  }, []);

  return (
    <section className="mt-4 space-y-3" aria-labelledby="selected-reply">
      {parent && <PostCard post={parent} currentUserId={currentUserId} />}
      <h1 id="selected-reply" ref={heading} tabIndex={-1}
        className="scroll-mt-20 rounded-lg text-sm font-semibold text-primary-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {t("postPage.highlightedReply")}
      </h1>
      <PostCard post={reply} currentUserId={currentUserId} linkToPost={false}
        className="border-primary/50 ring-2 ring-primary/15" />
      {reply.parentId && (
        <Link to="/posts/$postId" params={{ postId: reply.parentId }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-primary-text hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <MessagesSquare className="size-4" aria-hidden="true" />
          {t("postPage.discussion")}
        </Link>
      )}
    </section>
  );
}
