import { cn } from "@blabber/ui/lib/utils";
import { buttonVariants } from "@blabber/ui/components/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@blabber/ui/components/tabs";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bookmark, Heart, MessageCircle, Newspaper, Repeat2 } from "lucide-react";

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
    <Tabs key={isSelf ? "owner" : "visitor"} defaultValue="posts" className="@container mt-3 gap-3">
      <h2 className="border-t border-border pt-3 text-sm font-semibold text-muted-foreground">{t("profile.contentLabel")}</h2>
      <TabsList
        activateOnFocus
        aria-label={t("profile.contentLabel")}
        className={cn(
          "sticky top-12 z-(--layer-sticky) grid items-stretch gap-1 rounded-xl border border-border bg-card p-1 @md:flex @md:flex-wrap lg:top-0",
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
                "profile-content-tab min-w-0 max-w-full flex-auto cursor-pointer rounded-lg px-1 py-2 text-sm leading-tight wrap-anywhere whitespace-normal hover:bg-muted focus-visible:-outline-offset-2 data-active:bg-accent data-active:text-primary-text after:inset-x-0 after:bottom-1 after:mx-auto after:w-5 after:scale-x-0 after:bg-current after:opacity-0 data-active:after:scale-x-100 data-active:after:bg-current data-active:after:opacity-100 [&_svg]:size-5",
                isSelf && (id === "bookmarks" || id === "reposts" ? "col-span-3" : "col-span-2"),
              )}
            >
              <Icon aria-hidden="true" className="hidden size-4 @2xl:block" />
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
        <TabsContent value="bookmarks">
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
