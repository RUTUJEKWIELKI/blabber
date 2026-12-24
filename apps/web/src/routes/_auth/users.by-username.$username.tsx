import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { ProfileHeader } from "@/components/profile-header";
import { ProfilePageFrame } from "@/components/profile-folio";
import { ProfileTabs } from "@/components/profile-tabs";
import { ProfileSkeleton } from "@/components/skeletons";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/users/by-username/$username")({
  component: UserByUsernamePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.profile") }] }),
});

function UserByUsernamePage() {
  const { t } = useI18n();
  const { username } = Route.useParams();
  const { session } = Route.useRouteContext();
  const viewer = session.data!.user;
  const [previewTarget, setPreviewTarget] = useState<string | null>(null);
  const previewAsOther = previewTarget === username;
  const setPreviewAsOther = (preview: boolean) => setPreviewTarget(preview ? username : null);
  const profileQuery = useQuery(
    trpc.user.profile.queryOptions({ username, previewAsOther: previewAsOther || undefined }),
  );

  return (
    <SocialAppShell activePage="profile">
      <ProfilePageFrame backHome hasContent={profileQuery.isSuccess}>
        <div className="min-w-0 wrap-anywhere">
          {profileQuery.isPending ? (
            <div className="rounded-2xl border border-border bg-card px-4 text-card-foreground shadow-(--shadow-card) sm:px-5">
              <ProfileSkeleton />
            </div>
          ) : profileQuery.isError ? (
            <div className="rounded-[16px] border border-destructive/40 bg-destructive/5 px-4 py-6 text-center" role="alert">
              <h2 className="text-lg font-semibold text-foreground">{t("users.profileNotFound")}</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {t("users.noUsernameBody", { username })}
              </p>
              <Button render={<Link to="/search" />} className="mt-4 min-h-11 rounded-full bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90">
                {t("common.findPeople")}
              </Button>
            </div>
          ) : (
            <ProfileHeader
              key={`${profileQuery.data.id}-${previewAsOther ? "preview" : "owner"}`}
              profile={profileQuery.data}
              showProfileLink={false}
              previewAsOther={previewAsOther}
              onPreviewAsOtherChange={profileQuery.data.id === viewer.id ? setPreviewAsOther : undefined}
            />
          )}
        </div>

        {previewAsOther && !profileQuery.isSuccess && (
          <Button
            type="button"
            variant="outline"
            aria-pressed
            className="mt-3"
            onClick={() => setPreviewAsOther(false)}
          >
            {t("social.previewAsOther")}
          </Button>
        )}

        {profileQuery.isSuccess && (
          <ProfileTabs
            key={profileQuery.data.id}
            profileId={profileQuery.data.id}
            profileName={profileQuery.data.name}
            currentUserId={viewer.id}
            isSelf={profileQuery.data.isSelf && !previewAsOther}
          />
        )}
      </ProfilePageFrame>
    </SocialAppShell>
  );
}
