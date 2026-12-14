import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { FollowButton } from "@/components/follow-button";
import { PostCard } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import { PeopleSkeleton } from "@/components/skeletons";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";
import type { PersonSummary } from "@/lib/person";
import { trpc } from "@/utils/trpc";

type ProfileTab = "posts" | "replies" | "likes" | "bookmarks" | "reposts";
type PeopleList = "followers" | "following";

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
  const [tab, setTab] = useState<ProfileTab>("posts");
  const [peopleList, setPeopleList] = useState<PeopleList | null>(null);
  const [peopleOffset, setPeopleOffset] = useState(0);

  const pinnedQuery = useQuery(
    trpc.post.list.queryOptions({ limit: 1, authorId: profileId, pinnedOnly: true }),
  );
  const pinnedPost = pinnedQuery.data?.items[0];

  const followersQuery = useQuery({
    ...trpc.user.followers.queryOptions({ userId: profileId, limit: 20, offset: peopleOffset }),
    enabled: peopleList === "followers",
  });
  const followingQuery = useQuery({
    ...trpc.user.following.queryOptions({ userId: profileId, limit: 20, offset: peopleOffset }),
    enabled: peopleList === "following",
  });
  const peopleQuery = peopleList === "followers" ? followersQuery : followingQuery;

  const tabs: Array<{ id: ProfileTab; label: string }> = [
    { id: "posts", label: t("profile.tabsPosts") },
    { id: "replies", label: t("profile.tabsReplies") },
    { id: "likes", label: t("profile.tabsLikes") },
    { id: "reposts", label: t("profile.tabsReposts") },
    ...(isSelf ? [{ id: "bookmarks" as const, label: t("profile.tabsBookmarks") }] : []),
  ];

  return (
    <div className="mt-8">
      {pinnedPost && tab === "posts" && (
        <div className="mb-4 overflow-hidden rounded-panel border border-primary/40 bg-card">
          <PostCard post={pinnedPost} currentUserId={currentUserId} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-border" role="tablist" aria-label={t("profile.contentLabel")}>
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`profile-tab-${id}`}
            aria-selected={tab === id}
            aria-controls="profile-panel"
            onClick={() => setTab(id)}
            className={`min-h-11 cursor-pointer rounded-t-control px-3 text-sm font-medium transition-colors sm:px-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
              tab === id
                ? "border-b-2 border-primary text-foreground"
                : "border-b-2 border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex flex-wrap gap-1">
          {(["followers", "following"] as const).map((list) => (
            <button
              key={list}
              type="button"
              aria-expanded={peopleList === list}
              onClick={() => {
                setPeopleOffset(0);
                setPeopleList(peopleList === list ? null : list);
              }}
              className="min-h-11 cursor-pointer rounded-control px-3 text-sm font-medium text-muted-foreground capitalize transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {list === "followers" ? t("profile.followersTitle") : t("profile.followingTitle")}
            </button>
          ))}
        </div>
      </div>

      {peopleList && (
        <section aria-label={peopleList === "followers" ? t("profile.followersTitle") : t("profile.followingTitle")} className="mt-4 overflow-hidden rounded-panel border border-border bg-card">
          <h3 className="border-b border-border px-4 py-3 font-display text-base font-semibold capitalize sm:px-5">
            {peopleList === "followers" ? t("profile.followersTitle") : t("profile.followingTitle")}
          </h3>
          {peopleQuery.isPending ? (
            <div className="px-4 py-4 sm:px-5">
              <PeopleSkeleton />
            </div>
          ) : peopleQuery.isError ? (
            <p className="px-4 py-6 text-sm text-destructive" role="alert">
              {t("profile.couldNotLoadList")}
            </p>
          ) : peopleQuery.data.items.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              {peopleList === "followers"
                ? t("profile.noFollowers")
                : t("profile.notFollowingAnyone", { name: isSelf ? t("profile.youAre") : t("profile.is", { name: profileName }) })}
            </p>
          ) : (
            <>
              <ul className="divide-y divide-border">
                {(peopleQuery.data.items as PersonSummary[]).map((person) => (
                  <li key={person.id} className="flex min-w-0 items-center gap-3 px-4 py-3 sm:px-5">
                    <Link
                      to="/users/$userId"
                      params={{ userId: person.id }}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <UserAvatar name={person.name} image={person.image} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-foreground">{person.name}</span>
                        {person.username && (
                          <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>
                        )}
                        {person.bio && (
                          <span className="mt-0.5 block truncate text-sm text-muted-foreground">{person.bio}</span>
                        )}
                      </span>
                    </Link>
                    {!person.isSelf && (
                      <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />
                    )}
                  </li>
                ))}
              </ul>
              {peopleQuery.data.nextOffset !== null && (
                <div className="border-t border-border px-4 py-3 text-center">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => setPeopleOffset(peopleQuery.data.nextOffset ?? 0)}
                  >
                    {t("profile.showMorePeople")}
                  </Button>
                </div>
              )}
              {peopleOffset > 0 && (
                <div className="border-t border-border px-4 py-3 text-center">
                  <Button type="button" variant="ghost" className="min-h-11" onClick={() => setPeopleOffset(0)}>
                    {t("profile.backToStart")}
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <div
        id="profile-panel"
        role="tabpanel"
        aria-labelledby={`profile-tab-${tab}`}
        className="mt-4 overflow-hidden rounded-panel border border-border bg-card"
      >
        {tab === "posts" && (
          <PostFeed
            key="posts"
            currentUserId={currentUserId}
            authorId={profileId}
            emptyTitle={isSelf ? t("profile.youNotPosted") : t("profile.noPostsYet")}
            emptyDescription={
              isSelf
                ? t("profile.firstPostHint")
                : t("profile.hasNotPosted", { name: profileName })
            }
            emptyAction={
              isSelf ? (
                <Button render={<Link to="/home" />} className="min-h-11">
                  {t("composer.writePost")}
                </Button>
              ) : undefined
            }
          />
        )}
        {tab === "replies" && (
          <PostFeed
            key="replies"
            currentUserId={currentUserId}
            repliesByAuthorId={profileId}
            emptyTitle={t("profile.noRepliesYet")}
            emptyDescription={isSelf ? t("profile.repliesHint") : t("profile.hasNotReplied", { name: profileName })}
          />
        )}
        {tab === "likes" && (
          <PostFeed
            key="likes"
            currentUserId={currentUserId}
            likedById={profileId}
            emptyTitle={t("profile.noLikedYet")}
            emptyDescription={isSelf ? t("profile.likedHint") : t("profile.hasNotLiked", { name: profileName })}
          />
        )}
        {tab === "reposts" && (
          <PostFeed key="reposts" currentUserId={currentUserId} repostedById={profileId} emptyTitle={t("profile.noRepostsYet")} emptyDescription={isSelf ? t("profile.repostsHint") : t("profile.hasNotReposted", { name: profileName })} />
        )}
        {tab === "bookmarks" && isSelf && (
          <PostFeed
            key="bookmarks"
            currentUserId={currentUserId}
            bookmarkedOnly
            emptyTitle={t("profile.noBookmarksYet")}
            emptyDescription={t("profile.bookmarksHint")}
          />
        )}
      </div>
    </div>
  );
}
