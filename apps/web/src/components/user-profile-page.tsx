import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ProfilePageFrame } from "@/components/profile-folio";
import { ProfileTabs } from "@/components/profile-tabs";
import { ProfileHeader } from "@/components/profile-header";
import { ProfileSkeleton } from "@/components/skeletons";
import SocialAppShell from "@/components/social-app-shell";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

export function UserProfilePage({ profileId, viewerId }: { profileId: string; viewerId: string }) {
  const { t } = useI18n();
  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId: profileId }));

  return (
    <SocialAppShell activePage="profile">
      <ProfilePageFrame backHome hasContent={profileQuery.isSuccess}>
        <div className="min-w-0 wrap-anywhere">
          {profileQuery.isPending ? (
            <div className="rounded-2xl border border-border bg-card px-4 text-card-foreground shadow-(--shadow-card) sm:px-5">
              <ProfileSkeleton />
            </div>
          ) : profileQuery.isError ? (
            <div
              className="rounded-[16px] border border-destructive/40 bg-destructive/5 px-4 py-6 text-center"
              role="alert"
            >
              <h2 className="text-lg font-semibold text-foreground">{t("users.profileNotFound")}</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {t("users.notExistBody")}
              </p>
              <Button render={<Link to="/search" />} className="mt-4 min-h-11 rounded-full bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90">
                {t("common.findPeople")}
              </Button>
            </div>
          ) : (
            <ProfileHeader
              key={profileQuery.data.id}
              profile={profileQuery.data}
              showProfileLink={false}
            />
          )}
        </div>

        {profileQuery.isSuccess && (
          <ProfileTabs
            key={profileQuery.data.id}
            profileId={profileQuery.data.id}
            profileName={profileQuery.data.name}
            currentUserId={viewerId}
            isSelf={false}
          />
        )}
      </ProfilePageFrame>
    </SocialAppShell>
  );
}
