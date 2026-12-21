import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ProfileTabs } from "@/components/profile-tabs";
import { UserProfilePage } from "@/components/user-profile-page";
import { ProfileHeader, type Profile } from "@/components/profile-header";
import { ProfileSkeleton } from "@/components/skeletons";
import SocialAppShell from "@/components/social-app-shell";
import { authClient, leaveViewerSession } from "@/lib/auth-client";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/profile/$profileId")({
  component: ProfilePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.profile") }] }),
});

function ProfilePage() {
  const { profileId } = Route.useParams();
  const { session } = Route.useRouteContext();
  const viewerId = session.data!.user.id;
  // Only an exact match to the signed-in identity can render owner data.
  if (viewerId === profileId) return <OwnProfilePage key={viewerId} />;
  return <UserProfilePage key={profileId} profileId={profileId} viewerId={viewerId} />;
}

function OwnProfilePage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const [signOutError, setSignOutError] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [previewAsOther, setPreviewAsOther] = useState(false);

  // Preview is a different server representation (privacy-filtered,
  // isSelf false), not the owner DTO with fields hidden client-side.
  const profileQuery = useQuery(
    trpc.user.profile.queryOptions({ userId: user.id, previewAsOther: previewAsOther || undefined }),
  );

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

  // The session fallback carries the owner's email/private fields, so
  // it may only stand in for the owner view — never in preview, where
  // showing it while the preview query loads would flash exactly the
  // private data the preview exists to hide.
  const profile = profileQuery.data ?? (previewAsOther ? null : fallbackProfile);

  async function signOut() {
    setSignOutError(false);
    setIsSigningOut(true);
    try {
      const result = await authClient.signOut({
        fetchOptions: {
          onSuccess: () => {
            leaveViewerSession();
            return navigate({ to: "/" });
          },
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
      <section className="min-w-0 py-3 sm:py-5">
        <h1 className="text-meta font-semibold tracking-wide text-muted-foreground">{t("profilePage.title")}</h1>

        <div className="mt-3">
          {profile ? (
            <ProfileHeader
              key={previewAsOther ? "preview" : "owner"}
              profile={profile}
              showPrivateDetails={!previewAsOther}
              previewAsOther={previewAsOther}
              onPreviewAsOtherChange={setPreviewAsOther}
              showProfileLink={false}
            />
          ) : (
            <div className="rounded-[16px] border border-border bg-card px-4 text-card-foreground shadow-(--shadow-card) sm:px-5">
              <ProfileSkeleton />
            </div>
          )}
          {previewAsOther && !profile && (
            <Button
              type="button"
              variant="outline"
              aria-pressed
              className="mt-3 min-h-11 rounded-full border-border bg-card px-4 font-medium hover:bg-muted"
              onClick={() => setPreviewAsOther(false)}
            >
              {t("social.previewAsOther")}
            </Button>
          )}
          {profileQuery.isError && (
            <div
              className="mt-3 rounded-[14px] border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
              role="alert"
            >
              {t("profilePage.countsError")}
              <Button
                type="button"
                variant="outline"
                className="ml-3 min-h-11 rounded-full border-border bg-card px-4 font-medium hover:bg-muted"
                onClick={() => void profileQuery.refetch()}
              >
                {t("common.tryAgain")}
              </Button>
            </div>
          )}
        </div>

        {profile && (
          <ProfileTabs
            profileId={user.id}
            profileName={profile.name}
            currentUserId={user.id}
            isSelf={!previewAsOther}
          />
        )}

        {!previewAsOther && (
        <div className="mt-6 flex flex-col items-center">
          {signOutError && (
            <p
              className="mb-4 rounded-[14px] border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              role="alert"
            >
              {t("profilePage.signOutError")}
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 rounded-full border-border bg-card px-4 font-medium hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive disabled:cursor-not-allowed"
            disabled={isSigningOut}
            onClick={signOut}
          >
            {isSigningOut ? t("profilePage.signingOut") : t("profilePage.signOut")}
          </Button>
        </div>
        )}
      </section>
    </SocialAppShell>
  );
}
