import { Button, IconButton, buttonVariants } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRight, BadgeCheck, Ban, Bell, BellOff, Building2, Cake, CalendarDays, ChevronDown, Link2,
  Lock, Mail, MapPin, MessageCircle, Music2, Pencil, Share2, ShieldCheck, Users,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { FollowButton } from "@/components/follow-button";
import { ProfileBanner } from "@/components/profile-banner";
import { ProfileStats } from "@/components/profile-stats";
import { RichText } from "@/components/rich-text";
import { UserAvatar } from "@/components/user-avatar";
import { formatDate, formatJoinedDate } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { safeHttpUrl } from "@/lib/safe-url";
import { profileEmbedUrl, profileShareUrl } from "@/lib/share";
import { trpc } from "@/utils/trpc";

import { chat } from "./chat/chat-api";
import { verificationLabels } from "@/lib/i18n/verification";
import { VerificationRequest } from "./social/verification-request";
import { Profile3Sections } from "./social/profile3";
import { ShareDialog } from "./share-dialog";
import { AskProfileSection } from "./unique/ask-profile-section";

export { BANNER_STYLES, ProfileBanner } from "./profile-banner";

const profileLinkClass = "inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
  isBusiness?: boolean;
  verified?: boolean;
  website: string | null;
  bio: string | null;
  joinedAt: string;
  postCount: number | null;
  followerCount: number | null;
  followingCount: number | null;
  isSelf: boolean;
  isFollowing: boolean;
  isPrivate?: boolean;
  bannerStyle?: string | null;
  bannerUrl?: string | null;
  statusText?: string | null;
  region?: string | null;
  musicStatus?: string | null;
  profileLinks?: Array<{ label: string; url: string }>;
  birthday?: { day: number; month: number } | null;
  birthdayDay?: number | null;
  birthdayMonth?: number | null;
  showBirthday?: boolean;
  followRequested?: boolean;
  mutualFollowers?: Array<{ id: string; name: string; username: string | null; image: string | null }>;
};

const GENDER_KEYS: Record<string, MessageKey> = {
  Female: "auth.genderFemale",
  Male: "auth.genderMale",
  "Non-binary": "auth.genderNonBinary",
  Other: "auth.genderOther",
  "Prefer not to say": "auth.genderPreferNot",
};

function SafetyActions({ profile }: { profile: Profile }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const safety = useQuery(trpc.safety.state.queryOptions());
  const muted = (safety.data?.muted ?? []).some((person: any) => person.id === profile.id);
  const blocked = (safety.data?.blocked ?? []).some((person: any) => person.id === profile.id);
  const mute = useMutation(trpc.safety.toggleMute.mutationOptions({ onSuccess: async (r) => { toast.success(r.muted ? t("profile.muted", { name: profile.name }) : t("profile.unmuted", { name: profile.name })); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const block = useMutation(trpc.safety.toggleBlock.mutationOptions({ onSuccess: async (r) => { toast.success(r.blocked ? t("profile.blocked", { name: profile.name }) : t("profile.unblocked", { name: profile.name })); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const MuteIcon = muted ? Bell : BellOff;
  const BlockIcon = blocked ? ShieldCheck : Ban;
  return (
    <footer className="flex flex-wrap justify-end gap-x-1 border-t border-border px-2 py-1 @md:px-4">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={muted}
        disabled={mute.isPending || !safety.data}
        onClick={() => mute.mutate({ userId: profile.id })}
        className="px-3 text-muted-foreground aria-pressed:text-primary-text"
      >
        <MuteIcon aria-hidden="true" />{muted ? t("profile.unmute") : t("profile.mute")}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={blocked}
        disabled={block.isPending || !safety.data}
        onClick={() => block.mutate({ userId: profile.id })}
        className="px-3 text-muted-foreground hover:bg-destructive/5 hover:text-destructive aria-pressed:text-destructive"
      >
        <BlockIcon aria-hidden="true" />{blocked ? t("profile.unblock") : t("profile.block")}
      </Button>
      {safety.isError && <Button type="button" size="sm" variant="outline" onClick={() => void safety.refetch()}>{t("common.tryAgain")}</Button>}
    </footer>
  );
}

function MessageButton({ profile }: { profile: Profile }) {
  const { t, tError } = useI18n();
  const navigate = useNavigate();
  const createDm = useMutation(
    chat.createDm.mutationOptions({
      onSuccess: (result: { conversationId: string; requestPending?: boolean }) => {
        if (result.requestPending) toast.info(t("chat.requestPending"));
        void navigate({
          to: "/messages/$conversationId",
          params: { conversationId: result.conversationId },
        });
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      title={t("chat.messageAction")}
      disabled={createDm.isPending}
      onClick={() => createDm.mutate({ userId: profile.id })}
      className="min-w-11 px-2 @md:px-4"
    >
      <MessageCircle className="size-4" aria-hidden="true" />
      <span className="sr-only @md:not-sr-only">{t("chat.messageAction")}</span>
    </Button>
  );
}

export function ProfileHeader({
  profile,
  showPrivateDetails = false,
  showProfileLink = true,
  previewAsOther = false,
  onPreviewAsOtherChange,
}: {
  profile: Profile;
  showPrivateDetails?: boolean;
  showProfileLink?: boolean;
  /**
   * Owner previewing their own profile as a stranger. The profile DTO
   * already comes privacy-filtered from the server (isSelf false);
   * this flag additionally suppresses owner controls and interactive
   * other-person actions that would be dead buttons for the owner
   * (follow/message/block/ask/guestbook signing).
   */
  previewAsOther?: boolean;
  onPreviewAsOtherChange?: (preview: boolean) => void;
}) {
  const isOwner = profile.isSelf || previewAsOther;
  const { t, language } = useI18n();
  const navigate = useNavigate();
  const location = [profile.city, profile.country].filter(Boolean).join(", ");
  // Stored values can bypass tRPC validation via Better Auth
  // additionalFields; only http(s) may become a clickable href.
  const websiteUrl = safeHttpUrl(profile.website);
  const profileLinks = (profile.profileLinks ?? []).flatMap((link) => {
    const url = safeHttpUrl(link.url);
    return url ? [{ label: link.label, url }] : [];
  });
  // Only public handles have a preview endpoint. Other profiles are
  // shareable by their in-app URL, which keeps the same viewer checks.
  const publicUsername = profile.isPrivate === false && profile.username ? profile.username : null;
  const shareUrl = publicUsername
    ? profileShareUrl(publicUsername)
    : new URL(`/profile/${encodeURIComponent(profile.id)}`, window.location.origin).href;
  const displayName = profile.username ? `${profile.name} (@${profile.username})` : profile.name;
  const shareText = (publicUsername ? profile.bio : undefined) ?? t("common.onIncommon", { name: displayName });
  const [privateDetailsOpen, setPrivateDetailsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const shareButtonRef = useRef<HTMLButtonElement>(null);

  return (
    <section
      aria-label={t("common.profileOf", { name: profile.name })}
      className="@container min-w-0 space-y-3 wrap-anywhere"
    >
      <article className="overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-(--shadow-card)">
        <ProfileBanner bannerUrl={profile.bannerUrl} bannerStyle={profile.bannerStyle} compactFallback className="profile-cover" />
        <header className="grid min-w-0 gap-x-5 gap-y-3 px-4 pt-3 pb-2 @2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @lg:px-6">
          <div className="flex min-w-0 items-start gap-3 @lg:gap-4">
            <UserAvatar
              name={profile.name}
              image={profile.image}
              size="lg"
              label={t("common.initialsFor", { name: profile.name })}
              className="relative -mt-8 size-14 rounded-avatar ring-4 ring-card @lg:-mt-10 @lg:size-18 @lg:text-2xl"
            />
            <hgroup className="min-w-0 flex-1">
              <h2 className="wrap-anywhere font-sans text-2xl leading-tight font-bold tracking-tight @lg:text-3xl">{profile.name}</h2>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground empty:hidden">
                {profile.username && <span>@{profile.username}</span>}
                {profile.verified === true && (
                  <span className="inline-flex items-center gap-1 font-medium text-primary-text">
                    <BadgeCheck aria-hidden="true" className="size-4 shrink-0" />
                    {verificationLabels(language).verified}
                  </span>
                )}
                {profile.isBusiness && (
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="size-4 shrink-0" aria-hidden="true" />{t("kind.badge")}
                  </span>
                )}
                {profile.isPrivate && (
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="size-3.5 shrink-0" aria-hidden="true" />{t("common.privateAccount")}
                  </span>
                )}
              </p>
            </hgroup>
          </div>
          <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden @2xl:col-start-2 @2xl:row-start-1 @2xl:justify-end">
            <IconButton
              ref={shareButtonRef}
              type="button"
              variant="outline"
              label={t("profile.shareProfileOf", { name: profile.name })}
              title={t("common.share")}
              aria-haspopup="dialog"
              aria-expanded={shareOpen}
              onClick={() => setShareOpen((value) => !value)}
            >
              <Share2 className="size-4" aria-hidden="true" />
            </IconButton>
            {!isOwner && <MessageButton profile={profile} />}
            {!previewAsOther && (
              profile.isSelf ? (
                <Link to="/settings" search={{ section: "profile" }} className={buttonVariants({ variant: "outline", size: "sm", className: "bg-muted/40 hover:bg-accent" })}>
                  <Pencil className="hidden size-4 @sm:inline" aria-hidden="true" />
                  {t("profilePage.editProfile")}
                </Link>
              ) : (
                <FollowButton userId={profile.id} name={profile.name} isFollowing={profile.isFollowing} requested={profile.followRequested} />
              )
            )}
          </div>
          <section aria-label={t("social.profile3Title")} className="min-w-0 space-y-2 @2xl:col-span-2">
            {profile.statusText && (
              <p className="w-fit max-w-full border-s-2 border-primary ps-2 py-0.5 text-meta font-medium text-primary-text">
                {profile.statusText}
              </p>
            )}
            {profile.bio && (
              <div className="max-w-prose text-body leading-relaxed text-foreground">
                <RichText content={profile.bio} />
              </div>
            )}
            {profile.musicStatus && (
              <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Music2 className="size-4 shrink-0" aria-hidden="true" />
                {t("extras.musicStatusLabel")}: {profile.musicStatus}
              </p>
            )}

            <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
              {location && (
                <li className="flex items-center gap-1.5">
                  <MapPin className="size-4 shrink-0" aria-hidden="true" />
                  {location}
                </li>
              )}
              {profile.region && <li>{t("extras.localRegionIs", { region: profile.region })}</li>}
              {profile.birthday && (
                <li className="flex items-center gap-1.5">
                  <Cake className="size-4 shrink-0" aria-hidden="true" />
                  {t("common.birthday")} {formatDate(new Date(2000, profile.birthday.month - 1, profile.birthday.day), language, { day: "numeric", month: "long" })}
                </li>
              )}
              <li className="flex items-center gap-1.5">
                <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
                {t("common.joined")} {formatJoinedDate(profile.joinedAt, language)}
              </li>
              {/* Visitors see only the server-filtered public email. */}
              {profile.email && !profile.isSelf && (
                <li className="flex items-center gap-1.5">
                  <Mail className="size-4 shrink-0" aria-hidden="true" />
                  {t("common.email")}: {profile.email}
                </li>
              )}
            </ul>

            {(websiteUrl || profileLinks.length > 0) && (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {websiteUrl && (
                  <li className="min-w-0 max-w-full">
                    <a
                      href={websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow ugc"
                      className={cn(
                        profileLinkClass,
                        profile.isBusiness && "rounded-full bg-accent px-4 font-semibold",
                      )}
                    >
                      {profile.isBusiness ? (
                        <>{new URL(websiteUrl).host}<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" /></>
                      ) : (
                        <><Link2 className="size-4 shrink-0" aria-hidden="true" />{websiteUrl}</>
                      )}
                    </a>
                  </li>
                )}
                {profileLinks.slice(0, 3).map((link, index) => (
                  <li key={index} className="min-w-0 max-w-full">
                    <a href={link.url} target="_blank" rel="noopener noreferrer nofollow ugc" className={profileLinkClass}>
                      <Link2 className="size-4 shrink-0" aria-hidden="true" />{link.label}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {profile.mutualFollowers && profile.mutualFollowers.length > 0 && (
              <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                <Users className="size-4 shrink-0" aria-hidden="true" />
                {t("common.followedBy")} {new Intl.ListFormat(language, { type: "conjunction" }).format(profile.mutualFollowers.map((person) => person.name))}
              </p>
            )}
          </section>
        </header>

        <ProfileStats profile={profile} previewAsOther={previewAsOther} />

        {showPrivateDetails && profile.isSelf && !previewAsOther && profile.email && (
          <details className="group border-t border-border text-sm" onToggle={(event) => setPrivateDetailsOpen(event.currentTarget.open)}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 font-medium text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @md:px-6 [&::-webkit-details-marker]:hidden">
              <Lock className="size-4" aria-hidden="true" />
              {t("social.profile3Title")}
              <ChevronDown className="profile-chevron ml-auto size-4 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <dl className="grid gap-x-6 gap-y-3 px-4 pt-1 pb-4 @md:grid-cols-2 @md:px-6">
              <div>
                <dt className="text-muted-foreground">{t("common.email")}</dt>
                <dd className="mt-0.5 font-medium">{profile.email}</dd>
              </div>
              {profile.dateOfBirth && (
                <div>
                  <dt className="text-muted-foreground">{t("common.dateOfBirth")}</dt>
                  <dd className="mt-0.5 font-medium">
                    {formatDate(profile.dateOfBirth, language, { day: "numeric", month: "long", year: "numeric" })}
                  </dd>
                </div>
              )}
              {profile.gender && (
                <div>
                  <dt className="text-muted-foreground">{t("common.gender")}</dt>
                  <dd className="mt-0.5 font-medium">{GENDER_KEYS[profile.gender] ? t(GENDER_KEYS[profile.gender]!) : profile.gender}</dd>
                </div>
              )}
              {profile.phoneNumber && (
                <div>
                  <dt className="text-muted-foreground">{t("common.phoneNumber")}</dt>
                  <dd className="mt-0.5 font-medium">{profile.phoneNumber}</dd>
                </div>
              )}
            </dl>
            {privateDetailsOpen && !profile.verified && <VerificationRequest userId={profile.id} />}
          </details>
        )}
        {!isOwner && <SafetyActions profile={profile} />}
        {!profile.isSelf && showProfileLink && (
          <Link
            to="/users/$userId"
            params={{ userId: profile.id }}
            className="flex min-h-11 items-center justify-center border-t border-border text-sm font-medium text-primary-text hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            {t("common.viewFullProfile")}
          </Link>
        )}
      </article>
      <Profile3Sections
        profile={profile}
        profileUrl={shareUrl}
        hasPublicProfileUrl={Boolean(publicUsername)}
        isOwner={isOwner}
        previewAsOther={onPreviewAsOtherChange ? previewAsOther : undefined}
        onPreviewAsOtherChange={onPreviewAsOtherChange}
      />
      <AskProfileSection userId={profile.id} isSelf={profile.isSelf} previewAsOther={previewAsOther} />
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        heading={t("profile.shareProfile")}
        text={shareText}
        shareUrl={shareUrl}
        username={publicUsername ?? undefined}
        embedUrl={(theme) => publicUsername ? profileEmbedUrl(publicUsername, theme) : shareUrl}
        anchorRef={shareButtonRef}
        isPublic={Boolean(publicUsername)}
        onShareViaMessage={() => void navigate({ to: "/messages" })}
      />
    </section>
  );
}
