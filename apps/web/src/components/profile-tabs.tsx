import { cn } from "@blabber/ui/lib/utils";
import { buttonVariants } from "@blabber/ui/components/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@blabber/ui/components/tabs";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bookmark, Heart, LibraryBig, LockKeyhole, MessageCircle, Newspaper, Repeat2 } from "lucide-react";

import { PostCard } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import { useI18n } from "@/lib/i18n";
import { profileTabIds } from "@/lib/profile-form";
import { trpc } from "@/utils/trpc";

export function ProfileTabs({
  profileId,
  profileName,
  currentUserId,
  isSelf,
}: {
  profileId: string;
  profileName: string;
  currentUserId: string;
  isSelf: boolean;
}) {
  const { t } = useI18n();
  const pinnedQuery = useQuery(
    trpc.post.list.queryOptions({ limit: 1, authorId: profileId, pinnedOnly: true }),
  );
  const pinnedPost = pinnedQuery.data?.items[0];
  const tabs = {
    posts: { label: t("profile.tabsPosts"), icon: Newspaper },
    replies: { label: t("profile.tabsReplies"), icon: MessageCircle },
    likes: { label: t("profile.tabsLikes"), icon: Heart },
    reposts: { label: t("profile.tabsReposts"), icon: Repeat2 },
    bookmarks: { label: t("profile.tabsBookmarks"), icon: Bookmark },
  };

  return (
    <Tabs key={isSelf ? "owner" : "visitor"} defaultValue="posts" className="@container mt-6 min-w-0 gap-3">
      <h2 id="profile-content" tabIndex={-1}
        className="flex min-w-0 scroll-mt-20 items-center gap-2 rounded-sm text-base font-semibold tracking-tight text-foreground outline-none focus-visible:outline-2 focus-visible:outline-ring after:ms-1 after:h-px after:min-w-4 after:flex-1 after:bg-border">
        <LibraryBig className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {t("profile.contentLabel")}
      </h2>
      <TabsList
        activateOnFocus
        aria-labelledby="profile-content"
        className={cn(
          "grid max-w-full items-stretch gap-1 overflow-visible rounded-xl border border-border bg-muted/50 p-1 @lg:grid-flow-col @lg:auto-cols-fr @lg:grid-cols-none",
          isSelf ? "grid-cols-6" : "grid-cols-2",
        )}
      >
        {profileTabIds(isSelf).map((id) => {
          const { icon: Icon, label } = tabs[id];
          return (
            <TabsTrigger
              key={id}
              id={`profile-tab-${id}`}
              value={id}
              title={label}
              className={cn(
                "profile-content-tab min-h-11 min-w-0 max-w-full cursor-pointer rounded-lg border border-transparent px-1.5 py-2 text-sm leading-tight wrap-anywhere whitespace-normal after:inset-x-0 after:bottom-1 after:mx-auto after:w-3 after:scale-x-0 after:bg-current after:opacity-0 hover:bg-card focus-visible:-outline-offset-2 data-active:border-border data-active:bg-card data-active:text-primary-text data-active:shadow-xs data-active:after:scale-x-100 data-active:after:bg-current data-active:after:opacity-100",
                isSelf && (id === "bookmarks" || id === "reposts" ? "col-span-3 @lg:col-auto" : "col-span-2 @lg:col-auto"),
              )}
            >
              <Icon aria-hidden="true" className="hidden size-4 @3xl:block" />
              <span>{label}</span>
            </TabsTrigger>
          );
        })}
      </TabsList>
      <TabsContent value="posts" className="space-y-3">
        {pinnedPost && <PostCard key={pinnedPost.id} post={pinnedPost} currentUserId={currentUserId} />}
        <PostFeed
          currentUserId={currentUserId}
          authorId={profileId}
          emptyTitle={isSelf ? t("profile.youNotPosted") : t("profile.noPostsYet")}
          emptyDescription={isSelf ? t("profile.firstPostHint") : t("profile.hasNotPosted", { name: profileName })}
          emptyAction={
            isSelf ? (
              <Link to="/home" className={buttonVariants({ className: "px-5" })}>
                {t("composer.writePost")}
              </Link>
            ) : undefined
          }
        />
      </TabsContent>
      <TabsContent value="replies">
        <PostFeed
          currentUserId={currentUserId}
          repliesByAuthorId={profileId}
          emptyTitle={t("profile.noRepliesYet")}
          emptyDescription={isSelf ? t("profile.repliesHint") : t("profile.hasNotReplied", { name: profileName })}
        />
      </TabsContent>
      <TabsContent value="likes">
        <PostFeed
          currentUserId={currentUserId}
          likedById={profileId}
          emptyTitle={t("profile.noLikedYet")}
          emptyDescription={isSelf ? t("profile.likedHint") : t("profile.hasNotLiked", { name: profileName })}
        />
      </TabsContent>
      <TabsContent value="reposts">
        <PostFeed
          currentUserId={currentUserId}
          repostedById={profileId}
          emptyTitle={t("profile.noRepostsYet")}
          emptyDescription={isSelf ? t("profile.repostsHint") : t("profile.hasNotReposted", { name: profileName })}
        />
      </TabsContent>
      {isSelf && (
        <TabsContent value="bookmarks" className="space-y-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 rounded-xl border border-border bg-muted/40 px-3 py-1.5">
            <p className="flex min-w-0 flex-1 basis-56 items-start gap-2 text-sm text-muted-foreground">
              <LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{t("bookmarks.subtitle")}
            </p>
            <Link to="/bookmarks" className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
              {t("bookmarks.organize")}
            </Link>
          </div>
          <PostFeed
            currentUserId={currentUserId}
            bookmarkedOnly
            emptyTitle={t("profile.noBookmarksYet")}
            emptyDescription={t("profile.bookmarksHint")}
          />
        </TabsContent>
      )}
    </Tabs>
  );
}
