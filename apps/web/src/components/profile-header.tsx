import { UserAvatar } from "@/components/user-avatar";
import { Link } from "@tanstack/react-router";
import { Cake, CalendarDays, Link2, Lock, MapPin, Share2, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { trpc } from "@/utils/trpc";
import { useState } from "react";
import type { ReactNode } from "react";

import { FollowButton } from "@/components/follow-button";
import { RichText } from "@/components/rich-text";
import { formatJoinedDate } from "@/lib/format";
import { profileEmbedUrl, profileShareUrl } from "@/lib/share";

import { ShareDialog } from "./share-dialog";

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
  isPrivate?: boolean;
  bannerStyle?: string | null;
  statusText?: string | null;
  profileLinks?: Array<{ label: string; url: string }>;
  birthday?: { day: number; month: number } | null;
  birthdayDay?: number | null;
  birthdayMonth?: number | null;
  showBirthday?: boolean;
  followRequested?: boolean;
  mutualFollowers?: Array<{ id: string; name: string; username: string | null; image: string | null }>;
};
export const BANNER_STYLES: Record<string, string> = {
  green: "bg-primary",
  clay: "bg-[#9A3B1E]",
  ink: "bg-foreground",
  paper: "bg-accent",
  stripes: "bg-[repeating-linear-gradient(45deg,var(--primary)_0_12px,var(--accent)_12px_24px)]",
  dots: "bg-[radial-gradient(var(--primary)_1.5px,transparent_1.5px)] bg-[length:16px_16px] bg-accent",
};

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <span className="text-sm text-muted-foreground">
      <span className="font-semibold tabular-nums text-foreground">{value}</span> {label}
    </span>
  );
}

function SafetyActions({ profile }: { profile: Profile }) {
  const queryClient = useQueryClient();
  const safety = useQuery(trpc.safety.state.queryOptions());
  const muted = (safety.data?.muted ?? []).some((person: any) => person.id === profile.id);
  const blocked = (safety.data?.blocked ?? []).some((person: any) => person.id === profile.id);
  const mute = useMutation(trpc.safety.toggleMute.mutationOptions({ onSuccess: async (r) => { toast.success(r.muted ? `Muted ${profile.name}` : `Unmuted ${profile.name}`); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(e.message) }));
  const block = useMutation(trpc.safety.toggleBlock.mutationOptions({ onSuccess: async (r) => { toast.success(r.blocked ? `Blocked ${profile.name}` : `Unblocked ${profile.name}`); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(e.message) }));
  if (profile.isSelf) return null;
  return (
    <span className="inline-flex flex-wrap gap-2">
      <button type="button" aria-pressed={muted} disabled={mute.isPending} onClick={() => mute.mutate({ userId: profile.id })} className="inline-flex min-h-11 cursor-pointer items-center rounded-control border border-border px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">{muted ? "Unmute" : "Mute"}</button>
      <button type="button" aria-pressed={blocked} disabled={block.isPending} onClick={() => block.mutate({ userId: profile.id })} className="inline-flex min-h-11 cursor-pointer items-center rounded-control border border-border px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring">{blocked ? "Unblock" : "Block"}</button>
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
  const location = [profile.city, profile.country].filter(Boolean).join(", ");
  const [shareOpen, setShareOpen] = useState(false);

  return (
    <section
      aria-label={`${profile.name}'s profile`}
      className="overflow-hidden rounded-panel border border-border bg-card p-5 sm:p-6"
    >
      <div aria-hidden="true" className={`-mx-5 -mt-5 mb-5 h-20 sm:-mx-6 sm:-mt-6 ${BANNER_STYLES[profile.bannerStyle ?? "green"] ?? BANNER_STYLES.green}`} />
      <div className="flex min-w-0 flex-wrap items-start gap-4">
        <UserAvatar
          name={profile.name}
          image={profile.image}
          size="lg"
          label={`Initials for ${profile.name}`}
        />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl font-semibold tracking-tight wrap-break-word">{profile.name}</h2>
          {profile.username && (
            <p className="break-all text-sm text-muted-foreground">@{profile.username}</p>
          )}
          {profile.statusText && <p className="mt-1 inline-flex rounded-control bg-accent px-2 py-1 text-sm font-medium text-foreground">{profile.statusText}</p>}
          {profile.isPrivate && <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase"><Lock className="size-3.5" aria-hidden="true" /> Private account</p>}
          {profile.bio && (
            <p className="mt-2 max-w-prose text-sm leading-6 break-words whitespace-pre-wrap text-foreground">
              <RichText content={profile.bio} />
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {profile.username && (
            <button
              type="button"
              aria-label={`Share ${profile.name}'s profile`}
              onClick={() => setShareOpen(true)}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-control border border-border px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Share2 className="size-4" aria-hidden="true" />
              Share
            </button>
          )}
          {action ??
            (!profile.isSelf && (
              <FollowButton userId={profile.id} name={profile.name} isFollowing={profile.isFollowing} requested={profile.followRequested} />
            ))}
          <SafetyActions profile={profile} />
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

      {Boolean(profile.profileLinks?.length) && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {profile.profileLinks!.slice(0, 3).map((link) => (
            <li key={link.url}><a href={link.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"><Link2 className="size-3.5" aria-hidden="true" />{link.label}</a></li>
          ))}
        </ul>
      )}
      {profile.birthday && <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><Cake className="size-4" aria-hidden="true" /> Birthday: {profile.birthday.day}.{profile.birthday.month}</p>}
      {Boolean(profile.mutualFollowers?.length) && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Users className="size-4" aria-hidden="true" /> Followed by {profile.mutualFollowers!.map((person) => person.name).join(", ")}</p>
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
      {profile.username && (
        <ShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          heading="Share profile"
          text={profile.bio ?? `${profile.name} (@${profile.username}) on incommon`}
          shareUrl={profileShareUrl(profile.username)}
          username={profile.username}
          embedUrl={(theme) => profileEmbedUrl(profile.username!, theme)}
        />
      )}
    </section>
  );
}