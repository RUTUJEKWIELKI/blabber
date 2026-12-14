import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";

import { ProfileHeader } from "@/components/profile-header";
import { ProfileTabs } from "@/components/profile-tabs";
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
  const [previewAsOther, setPreviewAsOther] = useState(false);
  const profileQuery = useQuery(
    trpc.user.profile.queryOptions({ username, previewAsOther: previewAsOther || undefined }),
  );

  return (
    <SocialAppShell activePage="profile">
      <section className="py-4 sm:py-6">
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t("common.backHome")}
        </Link>

        <div className="mt-3">
          {profileQuery.isPending ? (
            <div className="space-y-3 rounded-[16px] border border-border bg-card text-card-foreground shadow-[0_2px_6px_rgba(16,24,40,0.035)] p-4 sm:p-5">
              <Skeleton className="size-20 rounded-full" />
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-64" />
            </div>
          ) : profileQuery.isError ? (
            <div className="rounded-[16px] border border-destructive/40 bg-destructive/5 px-4 py-6 text-center" role="alert">
              <h1 className="text-lg font-semibold text-foreground">{t("users.profileNotFound")}</h1>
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

        {profileQuery.isSuccess && (
          <ProfileTabs
            key={profileQuery.data.id}
            profileId={profileQuery.data.id}
            profileName={profileQuery.data.name}
            currentUserId={viewer.id}
            isSelf={profileQuery.data.isSelf && !previewAsOther}
            followersVisible={profileQuery.data.followerCount !== null}
            previewAsOther={previewAsOther}
          />
        )}
      </section>
    </SocialAppShell>
  );
}
