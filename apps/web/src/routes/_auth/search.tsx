import { Skeleton } from "@blabber/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/search")({
  component: SearchPage,
  head: () => ({ meta: [{ title: "Search | Incommon" }] }),
});

function SearchPage() {
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const [term, setTerm] = useState("");
  const deferredTerm = useDeferredValue(term.trim());
  const hasQuery = deferredTerm.length > 0;

  const peopleQuery = useQuery({
    ...trpc.user.search.queryOptions({ query: deferredTerm }),
    enabled: hasQuery,
  });

  return (
    <SocialAppShell activePage="search">
      <section className="py-6 sm:py-8">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Search</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Find people and posts across incommon.
        </p>

        <div className="relative mt-6">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search people or posts"
            aria-label="Search people or posts"
            className="min-h-12 w-full rounded-panel border border-control-border bg-card py-3 pl-11 pr-4 text-base text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
        </div>

        {!hasQuery ? (
          <p className="mt-8 rounded-panel border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
            Type a name, username, or a word from a post to start searching.
          </p>
        ) : (
          <>
            <div className="mt-8">
              <h2 className="text-lg font-semibold">People</h2>
              <div className="mt-3 overflow-hidden rounded-panel border border-border bg-card">
                {peopleQuery.isPending ? (
                  <div className="space-y-3 p-4" role="status" aria-label="Searching people">
                    <Skeleton className="h-11 w-56" />
                    <Skeleton className="h-11 w-44" />
                  </div>
                ) : peopleQuery.isError ? (
                  <p className="px-4 py-6 text-sm text-destructive" role="alert">
                    Could not search people right now.
                  </p>
                ) : peopleQuery.data.length === 0 ? (
                  <p className="px-4 py-6 text-sm text-muted-foreground">
                    No people match “{deferredTerm}”.
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {peopleQuery.data.map((person) => (
                      <li key={person.id}>
                        <Link
                          to="/users/$userId"
                          params={{ userId: person.id }}
                          className="flex min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                        >
                          <UserAvatar name={person.name} image={person.image} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-foreground">
                              {person.name}
                            </span>
                            {person.username && (
                              <span className="block truncate text-sm text-muted-foreground">
                                @{person.username}
                              </span>
                            )}
                            {person.bio && (
                              <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                                {person.bio}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {person.followerCount}{" "}
                            {person.followerCount === 1 ? "follower" : "followers"}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="mt-8">
              <h2 className="text-lg font-semibold">Posts</h2>
              <div className="mt-3 overflow-hidden rounded-panel border border-border bg-card">
                <PostFeed
                  key={deferredTerm}
                  currentUserId={user.id}
                  query={deferredTerm}
                  emptyTitle="No posts match your search"
                  emptyDescription="Try a different word or check the spelling."
                />
              </div>
            </div>
          </>
        )}
      </section>
    </SocialAppShell>
  );
}
