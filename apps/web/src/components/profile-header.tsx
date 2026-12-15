import { UserAvatar } from "@/components/user-avatar";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, Building2, Cake, CalendarDays, Link2, Lock, MapPin, MessageCircle, Share2, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { trpc } from "@/utils/trpc";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { FollowButton } from "@/components/follow-button";
import { RichText } from "@/components/rich-text";
import { formatDate, formatJoinedDate } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { safeHttpUrl } from "@/lib/safe-url";
import { profileEmbedUrl, profileShareUrl } from "@/lib/share";

import { chat } from "./chat/chat-api";
import { Profile3Sections } from "./social/profile3";
import { ShareDialog } from "./share-dialog";
import { AskProfileSection } from "./unique/ask-profile-section";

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
  website: string | null;
  bio: string | null;
  joinedAt: string;
  postCount: number;
  followerCount: number | null;
  followingCount: number;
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
export const BANNER_STYLES: Record<string, string> = {
  green: "bg-[linear-gradient(120deg,var(--accent),var(--muted)_55%,color-mix(in_oklab,var(--primary)_24%,var(--card)))]",
  clay: "bg-[#9A3B1E]",
  ink: "bg-[#26221C]",
  paper: "bg-muted",
  stripes: "bg-[repeating-linear-gradient(45deg,var(--primary)_0_12px,var(--accent)_12px_24px)]",
  dots: "bg-[radial-gradient(var(--primary)_1.5px,transparent_1.5px)] bg-[length:16px_16px] bg-accent",
};

function Stat({ label, value }: { label: string; value: number }) {
  const { formatNumber } = useI18n();
  return (
    <span className="text-sm break-words text-muted-foreground">
      <span className="font-semibold tabular-nums text-foreground">{formatNumber(value)}</span> {label}
    </span>
  );
}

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
  if (profile.isSelf) return null;
  return (
    <span className="inline-flex flex-wrap gap-2">
      <button type="button" aria-pressed={muted} disabled={mute.isPending} onClick={() => mute.mutate({ userId: profile.id })} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{muted ? t("profile.unmute") : t("profile.mute")}</button>
      <button type="button" aria-pressed={blocked} disabled={block.isPending} onClick={() => block.mutate({ userId: profile.id })} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{blocked ? t("profile.unblock") : t("profile.block")}</button>
    </span>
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
  if (profile.isSelf) return null;
  return (
    <button
      type="button"
      disabled={createDm.isPending}
      onClick={() => createDm.mutate({ userId: profile.id })}
      className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
    >
      <MessageCircle className="size-4" aria-hidden="true" />
      {t("chat.messageAction")}
    </button>
  );
}

export function ProfileHeader({
  profile,
  action,
  showPrivateDetails = false,
  showProfileLink = true,
  previewAsOther = false,
  onPreviewAsOtherChange,
}: {
  profile: Profile;
  action?: ReactNode;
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
  const [shareOpen, setShareOpen] = useState(false);
  const shareButtonRef = useRef<HTMLButtonElement>(null);

  return (
    <section
      aria-label={t("common.profileOf", { name: profile.name })}
      className="space-y-3"
    >
      <div className="overflow-hidden rounded-[16px] border border-border bg-card text-card-foreground shadow-(--shadow-card)">
      {profile.bannerUrl ? (
        <img src={profile.bannerUrl} alt="" aria-hidden="true" className="h-28 w-full rounded-t-[16px] object-cover sm:h-36" />
      ) : (
        <div aria-hidden="true" className={`h-28 w-full rounded-t-[16px] sm:h-36 ${BANNER_STYLES[profile.bannerStyle ?? "green"] ?? BANNER_STYLES.green}`} />
      )}
      <div className="px-4 pb-5 sm:px-5">
      <div className="flex min-w-0 flex-wrap items-start gap-3">
        <UserAvatar
          name={profile.name}
          image={profile.image}
          size="lg"
          label={t("common.initialsFor", { name: profile.name })}
          className="relative -mt-10 size-20 shrink-0 text-2xl ring-4 ring-card sm:-mt-14 sm:size-28 sm:text-4xl"
        />
        <div className="flex min-w-0 flex-1 flex-wrap justify-end gap-2 pt-3">
          {profile.username && (
            <button
              ref={shareButtonRef}
              type="button"
              aria-label={t("profile.shareProfileOf", { name: profile.name })}
              aria-haspopup="dialog"
              aria-expanded={shareOpen}
              onClick={() => setShareOpen((value) => !value)}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Share2 className="size-4" aria-hidden="true" />
              {t("common.share")}
            </button>
          )}
          {previewAsOther
            ? null
            : (action ??
              (!profile.isSelf && (
                <FollowButton userId={profile.id} name={profile.name} isFollowing={profile.isFollowing} requested={profile.followRequested} />
              )))}
          {!previewAsOther && <MessageButton profile={profile} />}
          {!previewAsOther && <SafetyActions profile={profile} />}
        </div>
      </div>
      <div className="mt-2 min-w-0">
        <h2 className="text-[20px] leading-6 font-[650] tracking-[-0.01em] wrap-break-word">{profile.name}</h2>
        {profile.isBusiness && (
          <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <Building2 className="size-4" aria-hidden="true" />{t("kind.badge")}
          </p>
        )}
        {profile.username && (
          <p className="text-sm leading-5 break-all text-muted-foreground">@{profile.username}</p>
        )}
        {profile.statusText && <p className="mt-2 inline-flex max-w-full rounded-full bg-accent px-2.5 py-1 text-[13px] font-medium break-words text-primary-text">{profile.statusText}</p>}
        {profile.musicStatus && <p className="mt-1 text-sm break-words text-muted-foreground">{t("extras.musicStatusLabel")}: {profile.musicStatus}</p>}
        {profile.region && <p className="mt-1 text-sm text-muted-foreground">{t("extras.localRegionIs", { region: profile.region })}</p>}
        {profile.isPrivate && <p className="mt-1 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground"><Lock className="size-3.5" aria-hidden="true" /> {t("common.privateAccount")}</p>}
        {profile.bio && (
          <div className="mt-2 max-w-prose text-[15px] leading-[1.45] font-normal break-words text-foreground">
            <RichText content={profile.bio} />
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Stat label={t("profile.statsPosts")} value={profile.postCount} />
        <Stat label={t("profile.statsFollowing")} value={profile.followingCount} />
        {profile.followerCount !== null && <Stat label={t("profile.statsFollowers")} value={profile.followerCount} />}
        <span className="text-sm text-muted-foreground">
          <CalendarDays className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
          {t("common.joined")} {formatJoinedDate(profile.joinedAt, language)}
        </span>
      </div>

      {(location || websiteUrl) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {location && (
            <span>
              <MapPin className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
              {location}
            </span>
          )}
          {websiteUrl && profile.isBusiness && (
            <a href={websiteUrl} target="_blank" rel="noopener noreferrer nofollow ugc"
              className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full bg-accent px-4 font-semibold break-all text-primary-text hover:underline">
              {new URL(websiteUrl).host}
              <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
            </a>
          )}
          {websiteUrl && !profile.isBusiness && (
            <a
              href={websiteUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 max-w-full items-center break-all rounded-sm font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Link2 className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
              {websiteUrl}
            </a>
          )}
        </div>
      )}

      {profileLinks.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {profileLinks.slice(0, 3).map((link) => (
            <li key={link.url}><a href={link.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 max-w-full items-center gap-1 font-medium break-all text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"><Link2 className="size-3.5 shrink-0" aria-hidden="true" />{link.label}</a></li>
          ))}
        </ul>
      )}
      {profile.birthday && <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><Cake className="size-4" aria-hidden="true" /> {t("common.birthday")} {formatDate(new Date(2000, profile.birthday.month - 1, profile.birthday.day), language, { day: "numeric", month: "long" })}</p>}
      {/* Email reaches this DTO only when the owner's visibility
          setting allows this viewer (server-filtered); the owner
          view shows it in the private-details block instead. */}
      {profile.email && !profile.isSelf && (
        <p className="mt-1 text-sm break-all text-muted-foreground">
          <span className="font-medium">{t("common.email")}:</span> {profile.email}
        </p>
      )}
      {Boolean(profile.mutualFollowers?.length) && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Users className="size-4" aria-hidden="true" /> {t("common.followedBy")} {profile.mutualFollowers!.map((person) => person.name).join(", ")}</p>
      )}
      {showPrivateDetails && !previewAsOther && profile.email && (
        <dl className="mt-4 grid gap-x-8 gap-y-3 rounded-[14px] bg-background p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">{t("common.email")}</dt>
            <dd className="mt-0.5 break-all font-medium text-foreground">{profile.email}</dd>
          </div>
          {profile.dateOfBirth && (
            <div>
              <dt className="text-muted-foreground">{t("common.dateOfBirth")}</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {formatDate(profile.dateOfBirth, language, { day: "numeric", month: "long", year: "numeric" })}
              </dd>
            </div>
          )}
          {profile.gender && (
            <div>
              <dt className="text-muted-foreground">{t("common.gender")}</dt>
              <dd className="mt-0.5 font-medium text-foreground">{GENDER_KEYS[profile.gender] ? t(GENDER_KEYS[profile.gender]!) : profile.gender}</dd>
            </div>
          )}
          {profile.phoneNumber && (
            <div>
              <dt className="text-muted-foreground">{t("common.phoneNumber")}</dt>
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
            className="inline-flex min-h-11 items-center rounded-sm font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("common.viewFullProfile")}
          </Link>
        </p>
      )}
      </div>
      </div>
      <Profile3Sections
        profile={profile}
        isOwner={isOwner}
        previewAsOther={onPreviewAsOtherChange ? previewAsOther : undefined}
        onPreviewAsOtherChange={onPreviewAsOtherChange}
      />
      <AskProfileSection userId={profile.id} isSelf={profile.isSelf} previewAsOther={previewAsOther} />
      {profile.username && (
        <ShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          heading={t("profile.shareProfile")}
          text={profile.bio ?? t("common.onIncommon", { name: `${profile.name} (@${profile.username})` })}
          shareUrl={
            profile.isPrivate
              ? `${window.location.origin}/users/${encodeURIComponent(profile.id)}`
              : profileShareUrl(profile.username)
          }
          username={profile.username}
          embedUrl={(theme) => profileEmbedUrl(profile.username!, theme)}
          anchorRef={shareButtonRef}
          isPublic={!profile.isPrivate}
          onShareViaMessage={() => void navigate({ to: "/messages" })}
        />
      )}
    </section>
  );
}