import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { PostFeed } from "@/components/post-feed";
import { ProfileHeader } from "@/components/profile-header";
import SocialAppShell from "@/components/social-app-shell";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/users/$userId")({
  component: UserProfilePage,
  head: () => ({ meta: [{ title: "Profile | Incommon" }] }),
});

function UserProfilePage() {
  const { userId } = Route.useParams();
  const { session } = Route.useRouteContext();
  const viewer = session.data!.user;

  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId }));

  return (
    <SocialAppShell activePage="profile">
      <section className="py-6 sm:py-8">
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Home
        </Link>

        <div className="mt-4">
          {profileQuery.isPending ? (
            <div className="space-y-3 rounded-panel border border-border bg-card p-5 sm:p-6">
              <Skeleton className="h-16 w-16 rounded-avatar" />
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-64" />
            </div>
          ) : profileQuery.isError ? (
            <div
              className="rounded-panel border border-destructive/40 bg-destructive/5 px-4 py-6 text-center"
              role="alert"
            >
              <h1 className="text-lg font-semibold text-foreground">Profile not found</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                This account may no longer exist, or the link is wrong.
              </p>
              <Button render={<Link to="/search" />} className="mt-4 min-h-11">
                Find people
              </Button>
            </div>
          ) : (
            <ProfileHeader profile={profileQuery.data} showProfileLink={false} />
          )}
        </div>

        {profileQuery.isSuccess && (
          <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
            <PostFeed
              currentUserId={viewer.id}
              authorId={profileQuery.data.id}
              emptyTitle="No posts yet"
              emptyDescription={`${profileQuery.data.name} has not posted anything yet.`}
            />
          </div>
        )}
      </section>
    </SocialAppShell>
  );
}
