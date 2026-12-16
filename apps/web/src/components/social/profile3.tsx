import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BadgeCheck, BookOpen, ChevronDown, Eye, Globe, Music, QrCode, Sparkles, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { SimpleDialog } from "@/components/post-extras";
import { UserAvatar } from "@/components/user-avatar";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { qrSvg } from "@/lib/qr";
import { profileShareUrl } from "@/lib/share";
import { trpc } from "@/utils/trpc";

import { inputCls, labelCls, useInterestName } from "../extras/shared";
import { FriendButton } from "./friend-button";
import { StoryElements } from "./story-elements";
import { STORY_BACKGROUND_CLASSES, type SocialStory } from "./types";

const THEME_CLASSES: Record<string, string> = {
  green: "bg-primary",
  clay: "bg-destructive/70",
  ink: "bg-foreground",
  paper: "bg-accent",
};

/**
 * Profile 3.0 sections rendered at the bottom of ProfileHeader (Etap 3):
 * friend action, badges, verified domain, pronouns, about me, favorite
 * music, featured media, interests, story highlights, guestbook, profile
 * QR and a "view as someone else" preview that hides owner-only controls.
 */
export function Profile3Sections({
  profile,
  isOwner = profile.isSelf,
  previewAsOther: controlledPreview,
  onPreviewAsOtherChange,
}: {
  profile: { id: string; name: string; username: string | null; isSelf: boolean };
  /** True owner even in preview, where the server DTO has isSelf false. */
  isOwner?: boolean;
  previewAsOther?: boolean;
  onPreviewAsOtherChange?: (preview: boolean) => void;
}) {
  const { t, tError, language } = useI18n();
  const interestName = useInterestName();
  const queryClient = useQueryClient();
  const [internalPreview, setInternalPreview] = useState(false);
  const previewAsOther = controlledPreview ?? internalPreview;
  const setPreviewAsOther = (next: boolean | ((value: boolean) => boolean)) => {
    const value = typeof next === "function" ? next(previewAsOther) : next;
    if (controlledPreview === undefined) setInternalPreview(value);
    onPreviewAsOtherChange?.(value);
  };
  const [qrOpen, setQrOpen] = useState(false);
  const [guestbookBody, setGuestbookBody] = useState("");
  const [highlightOpen, setHighlightOpen] = useState<{ title: string; stories: SocialStory[] } | null>(null);

  // In preview the server returns the stranger representation of the
  // meta too (no hidden guestbook entries, no domain token).
  const meta = useQuery(
    trpc.social.profileMeta.queryOptions({ userId: profile.id, previewAsOther: previewAsOther || undefined }),
  );
  const highlights = useQuery(
    trpc.social.listHighlights.queryOptions({ userId: profile.id, previewAsOther: previewAsOther || undefined }),
  );
  const data = meta.data;
  const ownerView = isOwner && !previewAsOther;

  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };
  const sign = useMutation(
    trpc.social.signGuestbook.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.guestbookSigned"));
        setGuestbookBody("");
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const moderate = useMutation(
    trpc.social.moderateGuestbook.mutationOptions({
      onSuccess: invalidate,
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const qr = useMemo(() => {
    if (!qrOpen || !profile.username) return "";
    try {
      return qrSvg(profileShareUrl(profile.username), t("social.profileQrTitle", { name: profile.name }));
    } catch {
      return "";
    }
  }, [qrOpen, profile.username, profile.name, t]);

  if (!data) {
    // Meta failing to load must not take the friend action (and the
    // whole section) down with it.
    return (
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {!isOwner && <FriendButton userId={profile.id} name={profile.name} />}
          {isOwner && (
            <Button
              type="button"
              size="sm"
              variant={previewAsOther ? "default" : "outline"}
              className="min-h-11 rounded-full font-medium"
              aria-pressed={previewAsOther}
              onClick={() => setPreviewAsOther((v) => !v)}
            >
              <Eye className="size-4" aria-hidden="true" /> {t("social.previewAsOther")}
            </Button>
          )}
          {meta.isError && (
            <p className="text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
          )}
      </div>
    );
  }
  const guestbook = ownerView ? data.guestbook : data.guestbook.filter((entry: any) => entry.status === "visible");

  return (
    <div className="space-y-3">
      {data.colorTheme && THEME_CLASSES[data.colorTheme] && (
        <div aria-hidden="true" className={`h-1.5 rounded-full ${THEME_CLASSES[data.colorTheme]}`} />
      )}

      {/* empty:hidden — no white strip while FriendButton loads or
          when nothing in this card applies (A29). */}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {!isOwner && <FriendButton userId={profile.id} name={profile.name} />}
        {isOwner && (
          <>
            {ownerView && (
              <Link
                to="/friends"
                title={t("social.friendsTitle")}
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring @xl:px-3.5"
              >
                <Users className="size-4" aria-hidden="true" /> <span className="sr-only @xl:not-sr-only">{t("social.friendsTitle")}</span>
              </Link>
            )}
            <Button
              type="button"
              size="sm"
              variant={previewAsOther ? "default" : "outline"}
              className="min-w-0 flex-1 px-2 font-medium @xl:flex-none @xl:px-4"
              aria-pressed={previewAsOther}
              onClick={() => setPreviewAsOther((v) => !v)}
            >
              <Eye className="size-4" aria-hidden="true" /> {t("social.previewAsOther")}
            </Button>
          </>
        )}
        {profile.username && (
          <Button type="button" size="sm" variant="outline" title={t("social.profileQr")} className="min-w-11 px-2 font-medium @xl:px-4" onClick={() => setQrOpen(true)}>
            <QrCode className="size-4" aria-hidden="true" /> <span className="sr-only @xl:not-sr-only">{t("social.profileQr")}</span>
          </Button>
        )}
        {data.pronouns && <span className="text-sm text-muted-foreground">{data.pronouns}</span>}
        {data.domainVerified && data.domain && (
          <span className="inline-flex max-w-full items-center gap-1 text-sm font-medium text-primary-text [&>svg]:shrink-0">
            <BadgeCheck className="size-4" aria-hidden="true" />
            <Globe className="size-4" aria-hidden="true" /> {data.domain}
          </span>
        )}
      </div>
      {previewAsOther && (
        <p className="rounded-[14px] bg-accent px-3.5 py-2.5 text-sm" role="status">
          {t("social.previewAsOtherHint")}
        </p>
      )}

      <div className="space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-(--shadow-card) empty:hidden @md:px-5">
        {data.badges.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label={t("social.badges")}>
            {data.badges.map((badge) => (
              <li
                key={badge.slug}
                title={badge.description ?? undefined}
                className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-meta font-medium"
              >
                {badge.icon && <span aria-hidden="true">{badge.icon}</span>}
                {badge.name}
              </li>
            ))}
          </ul>
        )}

        {data.aboutMe && (
          <section aria-label={t("social.aboutMe")}>
            <h3 className="text-body font-semibold">{t("social.aboutMe")}</h3>
            <p className="mt-1.5 max-w-prose text-body leading-[1.45] font-normal whitespace-pre-wrap break-words">{data.aboutMe}</p>
          </section>
        )}

        {data.favoriteMusic && (
          <p className="flex items-center gap-2 text-sm">
            <Music className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
            <span className="font-medium">{t("social.favoriteMusic")}:</span> {data.favoriteMusic}
          </p>
        )}

        {data.interestsSection && data.interests.length > 0 && (
          <section aria-label={t("social.interestsSection")}>
            <h3 className="text-body font-semibold">{t("social.interestsSection")}</h3>
            <ul className="mt-2 flex flex-wrap gap-2">
              {data.interests.map((slug: string) => (
                <li key={slug} className="rounded-full bg-muted px-3 py-1 text-meta font-medium text-foreground">
                  {interestName(slug)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {data.featuredMedia.length > 0 && (
        <section aria-label={t("social.featuredMedia")} className="rounded-[16px] border border-border bg-card text-card-foreground shadow-(--shadow-card) p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold">
            <Sparkles className="size-[18px] text-primary-text" aria-hidden="true" /> {t("social.featuredMedia")}
          </h3>
          <ul className={`mt-2 grid gap-2 ${data.layout === "gallery" ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-3"}`}>
            {data.featuredMedia.map((url: string, index: number) => (
              <li key={`${url}-${index}`}>
                <img src={url} alt="" className="aspect-square w-full rounded-[14px] object-cover" loading="lazy" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {(highlights.data?.items.length ?? 0) > 0 && (
        <section aria-label={t("social.highlights")} className="rounded-[16px] border border-border bg-card text-card-foreground shadow-(--shadow-card) p-4 sm:p-5">
          <h3 className="text-[15px] font-semibold">{t("social.highlights")}</h3>
          <ul className="mt-2 flex flex-wrap gap-3">
            {highlights.data!.items.map((highlight: any) => (
              <li key={highlight.id}>
                <button
                  type="button"
                  className="flex w-16 cursor-pointer flex-col items-center gap-1 focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => setHighlightOpen({ title: highlight.title, stories: highlight.stories as SocialStory[] })}
                >
                  {highlight.coverUrl || highlight.stories[0]?.mediaUrl ? (
                    <img
                      src={highlight.coverUrl ?? highlight.stories[0]!.mediaUrl!}
                      alt=""
                      className="size-14 rounded-avatar border-2 border-primary object-cover"
                    />
                  ) : (
                    <span className="flex size-14 items-center justify-center rounded-avatar border-2 border-primary bg-accent text-lg font-semibold">
                      {highlight.title.slice(0, 1)}
                    </span>
                  )}
                  <span className="w-full truncate text-center text-xs text-muted-foreground">{highlight.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.guestbookEnabled && (
        <details className="group rounded-2xl border border-border bg-card px-4 text-card-foreground shadow-(--shadow-card) open:pb-4 @md:px-5">
          <summary className="cursor-pointer list-none rounded-lg focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <h3 className="flex min-h-12 items-center gap-2 text-body font-semibold">
              <BookOpen className="size-4 text-primary-text" aria-hidden="true" />
              {t("social.guestbook")}
              <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
            </h3>
          </summary>
          {guestbook.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t("social.guestbookEmpty")}</p>
          ) : (
            <ul className="mt-2 space-y-3">
              {guestbook.map((entry: any) => (
                <li key={entry.id} className="rounded-[14px] bg-background p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <UserAvatar name={entry.author!.name} image={entry.author!.image} size="sm" />
                    <span className="min-w-0 flex-1 basis-20 truncate text-sm font-semibold">{entry.author!.name}</span>
                    <time dateTime={entry.createdAt} className="text-xs text-muted-foreground">
                      {formatDateTime(entry.createdAt, language)}
                    </time>
                    {ownerView && entry.status === "hidden" && (
                      <span className="text-xs font-medium text-destructive">{t("social.guestbookHidden")}</span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm leading-6 whitespace-pre-wrap break-words">{entry.body}</p>
                  {ownerView && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="min-h-11 rounded-full font-medium"
                        disabled={moderate.isPending}
                        onClick={() => moderate.mutate({ entryId: entry.id, action: entry.status === "hidden" ? "show" : "hide" })}
                      >
                        {entry.status === "hidden" ? t("social.guestbookShow") : t("social.guestbookHide")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="min-h-11 rounded-full font-medium text-muted-foreground hover:text-destructive"
                        disabled={moderate.isPending}
                        onClick={() => moderate.mutate({ entryId: entry.id, action: "delete" })}
                      >
                        {t("common.delete")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!isOwner && (
            <form
              className="mt-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (guestbookBody.trim()) sign.mutate({ profileUserId: profile.id, body: guestbookBody.trim() });
              }}
            >
              <label className={labelCls}>
                {t("social.guestbookSign")}
                <textarea
                  value={guestbookBody}
                  maxLength={500}
                  rows={2}
                  onChange={(event) => setGuestbookBody(event.target.value)}
                  placeholder={t("social.guestbookPlaceholder")}
                  className={`${inputCls} min-h-16 resize-none py-2`}
                />
              </label>
              <Button type="submit" size="sm" className="mt-2 min-h-11 rounded-full font-semibold" disabled={!guestbookBody.trim() || sign.isPending}>
                {t("social.guestbookSign")}
              </Button>
            </form>
          )}
        </details>
      )}

      <SimpleDialog open={qrOpen} title={t("social.profileQrTitle", { name: profile.name })} onClose={() => setQrOpen(false)}>
        <div className="space-y-3 text-center">
          {qr && (
            <div
              className="mx-auto w-48 rounded-[14px] bg-card p-3 text-foreground [&>svg]:h-auto [&>svg]:w-full"
              // qrSvg output is generated locally from the profile URL only.
              dangerouslySetInnerHTML={{ __html: qr }}
            />
          )}
          <p className="text-sm break-all text-muted-foreground">{profile.username ? profileShareUrl(profile.username) : ""}</p>
          <p className="text-sm text-muted-foreground">{t("social.profileQrHint")}</p>
        </div>
      </SimpleDialog>

      <SimpleDialog
        open={Boolean(highlightOpen)}
        title={highlightOpen?.title ?? t("social.highlights")}
        onClose={() => setHighlightOpen(null)}
      >
        <div className="space-y-4">
          {(highlightOpen?.stories ?? []).map((story) => (
            <div
              key={story.id}
              className={`relative flex aspect-[4/5] max-h-[24rem] w-full items-center justify-center overflow-hidden rounded-[14px] ${
                story.mediaUrl ? "bg-muted" : (STORY_BACKGROUND_CLASSES[story.background ?? "green"] ?? STORY_BACKGROUND_CLASSES.green)
              }`}
            >
              {story.mediaUrl && story.mediaType === "video" ? (
                <video src={story.mediaUrl} className="absolute inset-0 h-full w-full object-cover" controls playsInline />
              ) : story.mediaUrl ? (
                <img src={story.mediaUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
              ) : (
                <p className="p-6 text-center text-2xl font-semibold break-words whitespace-pre-wrap">{story.text}</p>
              )}
              <StoryElements story={story} />
            </div>
          ))}
          {(highlightOpen?.stories.length ?? 0) === 0 && (
            <p className="text-sm text-muted-foreground">{t("social.highlightEmpty")}</p>
          )}
        </div>
      </SimpleDialog>
    </div>
  );
}
