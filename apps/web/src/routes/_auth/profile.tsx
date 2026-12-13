import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { PostFeed } from "@/components/post-feed";
import { ProfileHeader, type Profile } from "@/components/profile-header";
import SocialAppShell from "@/components/social-app-shell";
import { authClient } from "@/lib/auth-client";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/profile")({
  component: ProfilePage,
  head: () => ({ meta: [{ title: "Profile | Incommon" }] }),
});

function ProfilePage() {
  const navigate = useNavigate();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const [signOutError, setSignOutError] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId: user.id }));

  function safeIso(value: string | Date | null | undefined) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  const fallbackProfile: Profile = {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image ?? null,
    username: user.username ?? null,
    dateOfBirth: safeIso(user.dateOfBirth),
    gender: user.gender ?? null,
    phoneNumber: user.phoneNumber ?? null,
    country: user.country ?? null,
    city: user.city ?? null,
    website: user.website ?? null,
    bio: user.bio ?? null,
    joinedAt: safeIso(user.createdAt) ?? new Date().toISOString(),
    postCount: 0,
    followerCount: 0,
    followingCount: 0,
    isSelf: true,
    isFollowing: false,
  };

  const profile = profileQuery.data ?? fallbackProfile;

  async function signOut() {
    setSignOutError(false);
    setIsSigningOut(true);
    try {
      const result = await authClient.signOut({
        fetchOptions: {
          onSuccess: () => navigate({ to: "/" }),
          onError: () => setSignOutError(true),
        },
      });
      if (result && typeof result === "object" && "error" in result && result.error) {
        setSignOutError(true);
      }
    } catch {
      setSignOutError(true);
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <SocialAppShell activePage="profile">
      <section className="py-6 sm:py-8">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          This is how other people see you on incommon.
        </p>

        <div className="mt-6">
          <ProfileHeader
            profile={profile}
            showPrivateDetails
            action={
              <Button render={<Link to="/settings" />} variant="outline" className="min-h-11">
                Edit profile
              </Button>
            }
          />
          {profileQuery.isError && (
            <div
              className="mt-3 rounded-control border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
              role="alert"
            >
              We could not refresh your profile counts.
              <Button
                type="button"
                variant="outline"
                className="ml-3 min-h-11"
                onClick={() => void profileQuery.refetch()}
              >
                Try again
              </Button>
            </div>
          )}
        </div>

        <div className="mt-8">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-semibold">Your posts</h2>
            <span className="text-sm text-muted-foreground">Newest first</span>
          </div>
          <div className="mt-4 overflow-hidden rounded-panel border border-border bg-card">
            <PostFeed
              currentUserId={user.id}
              authorId={user.id}
              emptyTitle="You have not posted yet"
              emptyDescription="Share your first short post from the Home page."
              emptyAction={
                <Button render={<Link to="/home" />} className="min-h-11">
                  Write a post
                </Button>
              }
            />
          </div>
        </div>

        <div className="mt-10 border-t border-border pt-6">
          {signOutError && (
            <p
              className="mb-4 rounded-control border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              role="alert"
            >
              Could not sign out. Please try again.
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 disabled:cursor-not-allowed"
            disabled={isSigningOut}
            onClick={signOut}
          >
            {isSigningOut ? "Signing out..." : "Sign out"}
          </Button>
        </div>
      </section>
    </SocialAppShell>
  );
}
