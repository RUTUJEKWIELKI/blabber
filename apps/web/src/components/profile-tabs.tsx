import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { FollowButton } from "@/components/follow-button";
import { PostCard } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import { RichText } from "@/components/rich-text";
import { PeopleSkeleton } from "@/components/skeletons";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";
import type { PersonSummary } from "@/lib/person";
import { profileTabIds, type ProfileTabId } from "@/lib/profile-form";
import { trpc } from "@/utils/trpc";

type ProfileTab = ProfileTabId;
type PeopleList = "followers" | "following";

export function ProfileTabs({
  profileId,
  profileName,
  currentUserId,
  isSelf,
  followersVisible = true,
  previewAsOther = false,
}: {
  profileId: string;
  profileName: string;
  currentUserId: string;
  isSelf: boolean;
  /** False when the owner's followers visibility hides the list. */
  followersVisible?: boolean;
  previewAsOther?: boolean;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ProfileTab>("posts");
  const [peopleList, setPeopleList] = useState<PeopleList | null>(null);
  const [peopleOffset, setPeopleOffset] = useState(0);
  // Toggling into preview while bookmarks/followers are open must not
  // leave a private panel (or a blank one) behind.
  const effectiveTab: ProfileTab = tab === "bookmarks" && !isSelf ? "posts" : tab;
  const effectivePeopleList: PeopleList | null =
    peopleList === "followers" && !followersVisible ? null : peopleList;

  const pinnedQuery = useQuery(
    trpc.post.list.queryOptions({ limit: 1, authorId: profileId, pinnedOnly: true }),
  );
  const pinnedPost = pinnedQuery.data?.items[0];

  const followersQuery = useQuery({
    ...trpc.user.followers.queryOptions({ userId: profileId, limit: 20, offset: peopleOffset, previewAsOther: previewAsOther || undefined }),
    enabled: effectivePeopleList === "followers",
  });
  const followingQuery = useQuery({
    ...trpc.user.following.queryOptions({ userId: profileId, limit: 20, offset: peopleOffset }),
    enabled: effectivePeopleList === "following",
  });
  const peopleQuery = effectivePeopleList === "followers" ? followersQuery : followingQuery;

  const tabLabels: Record<ProfileTab, string> = {
    posts: t("profile.tabsPosts"),
    replies: t("profile.tabsReplies"),
    likes: t("profile.tabsLikes"),
    reposts: t("profile.tabsReposts"),
    bookmarks: t("profile.tabsBookmarks"),
  };
  const tabs = profileTabIds(isSelf).map((id) => ({ id, label: tabLabels[id] }));
  const peopleLists = (["followers", "following"] as const).filter(
    (list) => list !== "followers" || followersVisible,
  );

  return (
    <div className="mt-3">
      {pinnedPost && effectiveTab === "posts" && (
        <div className="mb-3">
          <PostCard post={pinnedPost} currentUserId={currentUserId} />
        </div>
      )}

      <div className="sticky top-0 z-(--layer-sticky) flex items-center gap-1 overflow-x-auto rounded-[16px] border border-border bg-card px-2 shadow-(--shadow-card) [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label={t("profile.contentLabel")}>
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`profile-tab-${id}`}
            aria-selected={effectiveTab === id}
            aria-controls="profile-panel"
            onClick={() => setTab(id)}
            className={`relative min-h-11 shrink-0 cursor-pointer px-3.5 text-[15px] whitespace-nowrap transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
              effectiveTab === id
                ? "font-semibold text-foreground after:bg-primary"
                : "font-medium text-muted-foreground after:bg-transparent hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex shrink-0 gap-1 py-1 pl-2">
          {peopleLists.map((list) => (
            <button
              key={list}
              type="button"
              aria-expanded={effectivePeopleList === list}
              onClick={() => {
                setPeopleOffset(0);
                setPeopleList(effectivePeopleList === list ? null : list);
              }}
              className={`min-h-11 shrink-0 cursor-pointer rounded-full border px-3.5 text-sm font-medium whitespace-nowrap capitalize transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                effectivePeopleList === list
                  ? "border-primary/40 bg-accent text-primary-text"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {list === "followers" ? t("profile.followersTitle") : t("profile.followingTitle")}
            </button>
          ))}
        </div>
      </div>

      {effectivePeopleList && (
        <section aria-label={effectivePeopleList === "followers" ? t("profile.followersTitle") : t("profile.followingTitle")} className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card text-card-foreground shadow-(--shadow-card)">
          <h3 className="px-4 pt-4 pb-1 text-[15px] font-semibold capitalize sm:px-5">
            {effectivePeopleList === "followers" ? t("profile.followersTitle") : t("profile.followingTitle")}
          </h3>
          {peopleQuery.isPending ? (
            <div className="px-4 py-4">
              <PeopleSkeleton />
            </div>
          ) : peopleQuery.isError ? (
            <p className="px-4 py-6 text-sm text-destructive" role="alert">
              {t("profile.couldNotLoadList")}
            </p>
          ) : peopleQuery.data.items.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              {effectivePeopleList === "followers"
                ? t("profile.noFollowers")
                : t("profile.notFollowingAnyone", { name: isSelf ? t("profile.youAre") : t("profile.is", { name: profileName }) })}
            </p>
          ) : (
            <>
              <ul className="space-y-1 px-2 pb-2">
                {(peopleQuery.data.items as PersonSummary[]).map((person) => (
                  <li key={person.id} className="flex min-w-0 items-center gap-3 rounded-[12px] px-2 py-2.5 transition-colors hover:bg-muted/50">
                    <Link
                      to="/users/$userId"
                      params={{ userId: person.id }}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <UserAvatar name={person.name} image={person.image} className="size-10 text-sm" />
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] leading-5 font-semibold text-foreground">{person.name}</span>
                        {person.username && (
                          <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>
                        )}
                        {person.bio && (
                          <span className="mt-0.5 block truncate text-sm text-muted-foreground"><RichText content={person.bio} mode="snippet" /></span>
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
                <div className="px-4 py-3 text-center">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 rounded-full border-border bg-card px-5 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text"
                    onClick={() => setPeopleOffset(peopleQuery.data.nextOffset ?? 0)}
                  >
                    {t("profile.showMorePeople")}
                  </Button>
                </div>
              )}
              {peopleOffset > 0 && (
                <div className="px-4 py-3 text-center">
                  <Button type="button" variant="ghost" className="min-h-11 rounded-full px-4 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text" onClick={() => setPeopleOffset(0)}>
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
        aria-labelledby={`profile-tab-${effectiveTab}`}
        className="mt-3"
      >
        {effectiveTab === "posts" && (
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
                <Button render={<Link to="/home" />} className="min-h-11 rounded-full bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90">
                  {t("composer.writePost")}
                </Button>
              ) : undefined
            }
          />
        )}
        {effectiveTab === "replies" && (
          <PostFeed
            key="replies"
            currentUserId={currentUserId}
            repliesByAuthorId={profileId}
            emptyTitle={t("profile.noRepliesYet")}
            emptyDescription={isSelf ? t("profile.repliesHint") : t("profile.hasNotReplied", { name: profileName })}
          />
        )}
        {effectiveTab === "likes" && (
          <PostFeed
            key="likes"
            currentUserId={currentUserId}
            likedById={profileId}
            emptyTitle={t("profile.noLikedYet")}
            emptyDescription={isSelf ? t("profile.likedHint") : t("profile.hasNotLiked", { name: profileName })}
          />
        )}
        {effectiveTab === "reposts" && (
          <PostFeed key="reposts" currentUserId={currentUserId} repostedById={profileId} emptyTitle={t("profile.noRepostsYet")} emptyDescription={isSelf ? t("profile.repostsHint") : t("profile.hasNotReposted", { name: profileName })} />
        )}
        {effectiveTab === "bookmarks" && isSelf && (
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
