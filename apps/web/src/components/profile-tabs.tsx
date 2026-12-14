import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { FollowButton } from "@/components/follow-button";
import { PostCard } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import { UserAvatar } from "@/components/user-avatar";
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
    { id: "posts", label: "Posts" },
    { id: "replies", label: "Replies" },
    { id: "likes", label: "Likes" },
    { id: "reposts", label: "Reposts" },
    ...(isSelf ? [{ id: "bookmarks" as const, label: "Bookmarks" }] : []),
  ];

  return (
    <div className="mt-8">
      {pinnedPost && tab === "posts" && (
        <div className="mb-4 overflow-hidden rounded-panel border border-primary/40 bg-card">
          <PostCard post={pinnedPost} currentUserId={currentUserId} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-border" role="tablist" aria-label="Profile content">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`profile-tab-${id}`}
            aria-selected={tab === id}
            aria-controls="profile-panel"
            onClick={() => setTab(id)}
            className={`min-h-11 cursor-pointer rounded-t-control px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
              tab === id
                ? "border-b-2 border-primary text-foreground"
                : "border-b-2 border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex gap-1">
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
              {list}
            </button>
          ))}
        </div>
      </div>

      {peopleList && (
        <section aria-label={peopleList === "followers" ? "Followers" : "Following"} className="mt-4 overflow-hidden rounded-panel border border-border bg-card">
          <h3 className="border-b border-border px-4 py-3 font-display text-base font-semibold capitalize sm:px-5">
            {peopleList}
          </h3>
          {peopleQuery.isPending ? (
            <p className="px-4 py-6 text-sm text-muted-foreground" role="status">
              Loading people...
            </p>
          ) : peopleQuery.isError ? (
            <p className="px-4 py-6 text-sm text-destructive" role="alert">
              Could not load this list. Try again in a moment.
            </p>
          ) : peopleQuery.data.items.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              {peopleList === "followers"
                ? `No followers yet.`
                : `${isSelf ? "You are" : `${profileName} is`} not following anyone yet.`}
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
                    Show more people
                  </Button>
                </div>
              )}
              {peopleOffset > 0 && (
                <div className="border-t border-border px-4 py-3 text-center">
                  <Button type="button" variant="ghost" className="min-h-11" onClick={() => setPeopleOffset(0)}>
                    Back to the start of the list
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
            emptyTitle={isSelf ? "You have not posted yet" : "No posts yet"}
            emptyDescription={
              isSelf
                ? "Share your first short post from the Home page."
                : `${profileName} has not posted anything yet.`
            }
            emptyAction={
              isSelf ? (
                <Button render={<Link to="/home" />} className="min-h-11">
                  Write a post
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
            emptyTitle="No replies yet"
            emptyDescription={isSelf ? "Replies you write will show up here." : `${profileName} has not replied to anyone yet.`}
          />
        )}
        {tab === "likes" && (
          <PostFeed
            key="likes"
            currentUserId={currentUserId}
            likedById={profileId}
            emptyTitle="No liked posts yet"
            emptyDescription={isSelf ? "Posts you like will show up here." : `${profileName} has not liked any posts yet.`}
          />
        )}
        {tab === "reposts" && (
          <PostFeed key="reposts" currentUserId={currentUserId} repostedById={profileId} emptyTitle="No reposts yet" emptyDescription={isSelf ? "Posts you repost will show up here." : `${profileName} has not reposted anything yet.`} />
        )}
        {tab === "bookmarks" && isSelf && (
          <PostFeed
            key="bookmarks"
            currentUserId={currentUserId}
            bookmarkedOnly
            emptyTitle="No bookmarks yet"
            emptyDescription="Save a post with the bookmark button and it will wait for you here."
          />
        )}
      </div>
    </div>
  );
}
