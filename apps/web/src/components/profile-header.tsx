import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@blabber/ui/components/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarDays, Link2, MapPin } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { formatJoinedDate } from "@/lib/format";
import { trpc } from "@/utils/trpc";

export type Profile = {
  id: string;
  name: string;
  email: string | null;
  image: string | null;
  username: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  phoneNumber: string | null;
  country: string | null;
  city: string | null;
  website: string | null;
  bio: string | null;
  joinedAt: string;
  postCount: number;
  followerCount: number;
  followingCount: number;
  isSelf: boolean;
  isFollowing: boolean;
};

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <span className="text-sm text-muted-foreground">
      <span className="font-semibold tabular-nums text-foreground">{value}</span> {label}
    </span>
  );
}

export function ProfileHeader({
  profile,
  action,
  showPrivateDetails = false,
  showProfileLink = true,
}: {
  profile: Profile;
  action?: ReactNode;
  showPrivateDetails?: boolean;
  showProfileLink?: boolean;
}) {
  const queryClient = useQueryClient();
  const location = [profile.city, profile.country].filter(Boolean).join(", ");

  const followMutation = useMutation(
    trpc.user.toggleFollow.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.following ? `You follow ${profile.name}` : `You unfollowed ${profile.name}`);
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(error.message),
    }),
  );

  return (
    <section
      aria-label={`${profile.name}'s profile`}
      className="rounded-panel border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex min-w-0 flex-wrap items-start gap-4">
        <UserAvatar
          name={profile.name}
          image={profile.image}
          size="lg"
          label={`Initials for ${profile.name}`}
        />
        <div className="min-w-0 flex-1">
          <h2 className="wrap-break-word text-xl font-semibold tracking-tight">{profile.name}</h2>
          {profile.username && (
            <p className="break-all text-sm text-muted-foreground">@{profile.username}</p>
          )}
          {profile.bio && (
            <p className="mt-2 max-w-prose whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
              {profile.bio}
            </p>
          )}
        </div>
        <div className="shrink-0">
          {action ??
            (!profile.isSelf && (
              <Button
                type="button"
                variant={profile.isFollowing ? "outline" : "default"}
                className="min-h-11"
                aria-pressed={profile.isFollowing}
                disabled={followMutation.isPending}
                onClick={() => followMutation.mutate({ userId: profile.id })}
              >
                {followMutation.isPending
                  ? "Updating..."
                  : profile.isFollowing
                    ? "Following"
                    : "Follow"}
              </Button>
            ))}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4">
        <Stat label="posts" value={profile.postCount} />
        <Stat label="following" value={profile.followingCount} />
        <Stat label="followers" value={profile.followerCount} />
        <span className="text-sm text-muted-foreground">
          <CalendarDays className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
          Joined {formatJoinedDate(profile.joinedAt)}
        </span>
      </div>

      {(location || profile.website) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {location && (
            <span>
              <MapPin className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
              {location}
            </span>
          )}
          {profile.website && (
            <a
              href={profile.website}
              target="_blank"
              rel="noreferrer"
              className="break-all font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Link2 className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
              {profile.website}
            </a>
          )}
        </div>
      )}

      {showPrivateDetails && profile.email && (
        <dl className="mt-4 grid gap-x-8 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="mt-0.5 break-all font-medium text-foreground">{profile.email}</dd>
          </div>
          {profile.dateOfBirth && (
            <div>
              <dt className="text-muted-foreground">Date of birth</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {new Date(profile.dateOfBirth).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </dd>
            </div>
          )}
          {profile.gender && (
            <div>
              <dt className="text-muted-foreground">Gender</dt>
              <dd className="mt-0.5 font-medium text-foreground">{profile.gender}</dd>
            </div>
          )}
          {profile.phoneNumber && (
            <div>
              <dt className="text-muted-foreground">Phone</dt>
              <dd className="mt-0.5 font-medium text-foreground">{profile.phoneNumber}</dd>
            </div>
          )}
        </dl>
      )}

      {!profile.isSelf && showProfileLink && (
        <p className="mt-4 text-sm text-muted-foreground">
          <Link
            to="/users/$userId"
            params={{ userId: profile.id }}
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            View full profile
          </Link>
        </p>
      )}
    </section>
  );
}
