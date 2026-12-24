import { Button, buttonVariants } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Award, BookOpen, Eye, Images, Layers3, Maximize2, Music2, QrCode, Tags, TextAlignStart, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ProfileDisclosure } from "@/components/profile-folio";
import { SimpleDialog } from "@/components/post-extras";
import { AskProfileSection } from "@/components/unique/ask-profile-section";
import { UserAvatar } from "@/components/user-avatar";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { inputCls, labelCls, useInterestName } from "../extras/shared";
import { ProfileDomain } from "./domain-proof";
import { FriendButton } from "./friend-button";
import { ProfileQrDialog } from "./profile-qr-dialog";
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
  profileUrl,
  hasPublicProfileUrl,
  isOwner = profile.isSelf,
  previewAsOther: controlledPreview,
  onPreviewAsOtherChange,
}: {
  profile: { id: string; name: string; isSelf: boolean };
  profileUrl: string;
  hasPublicProfileUrl: boolean;
  /** True owner even in preview, where the server DTO has isSelf false. */
  isOwner?: boolean;
  previewAsOther?: boolean;
  onPreviewAsOtherChange?: (preview: boolean) => void;
}) {
  const { t, tError, language, formatNumber } = useI18n();
  const interestName = useInterestName();
  const queryClient = useQueryClient();
  const [internalPreview, setInternalPreview] = useState(false);
  const previewAsOther = controlledPreview ?? internalPreview;
  const setPreviewAsOther = (next: boolean | ((value: boolean) => boolean)) => {
    const value = typeof next === "function" ? next(previewAsOther) : next;
    if (controlledPreview === undefined) setInternalPreview(value);
    onPreviewAsOtherChange?.(value);
  };
  const [photo, setPhoto] = useState<{ index: number; url: string } | null>(null);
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

  const guestbook = data
    ? (ownerView ? data.guestbook : data.guestbook.filter((entry: any) => entry.status === "visible"))
    : [];
  const interests = data?.interestsSection ? data.interests : [];
  const hasNotebook = Boolean(data && (data.aboutMe || data.badges.length || data.favoriteMusic || interests.length));
  // If a refetch removes or reorders a photo, never keep its old URL on screen.
  const currentPhoto = photo && !meta.isError && data?.featuredMedia[photo.index] === photo.url ? photo : null;
  const photoLabel = (index: number) => `${t("chat.previewPhoto")} ${formatNumber(index + 1)}`;
  const sectionLabel = "flex items-center gap-2 text-sm font-semibold text-foreground";
  const notebookCell = "min-w-0 border-s-2 border-border ps-3";

  return (
    <div className="@container grid min-w-0 gap-3 text-card-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-1 empty:hidden">
        {!isOwner && <FriendButton userId={profile.id} name={profile.name} />}
        {isOwner && (
          <>
            {ownerView && data && (
              <Link
                to="/friends"
                title={t("social.friendsTitle")}
                className={buttonVariants({ variant: "ghost", size: "sm", className: "min-w-11 rounded-lg px-2.5 font-medium text-muted-foreground" })}
              >
                <Users className="size-4" aria-hidden="true" /> <span className="sr-only @md:not-sr-only">{t("social.friendsTitle")}</span>
              </Link>
            )}
            <Button
              type="button"
              size="sm"
              variant={previewAsOther ? "secondary" : "ghost"}
              className="min-w-0 rounded-lg px-2.5 font-medium text-muted-foreground aria-pressed:text-foreground"
              aria-pressed={previewAsOther}
              onClick={() => setPreviewAsOther((v) => !v)}
            >
              <Eye className="size-4" aria-hidden="true" /> {t("social.previewAsOther")}
            </Button>
          </>
        )}
        {data && (
          <>
            <Button type="button" size="sm" variant="ghost" title={t("social.profileQr")} aria-haspopup="dialog"
              className="min-w-11 rounded-lg px-2.5 font-medium text-muted-foreground" onClick={() => setQrOpen(true)}>
              <QrCode className="size-4" aria-hidden="true" /> <span className="sr-only @xl:not-sr-only">{t("social.profileQr")}</span>
            </Button>
            {data.pronouns && <span className="min-w-0 rounded-md bg-muted px-2 py-1 text-sm text-muted-foreground wrap-anywhere">{data.pronouns}</span>}
            {!meta.isError && <ProfileDomain data={data} />}
          </>
        )}
        {meta.isError && <p className="text-sm text-destructive" role="alert">{t("extras.loadError")}</p>}
      </div>
      {previewAsOther && (
        <p className="rounded-[14px] bg-accent px-3.5 py-2.5 text-sm" role="status">
          {t("social.previewAsOtherHint")}
        </p>
      )}

      {data?.colorTheme && THEME_CLASSES[data.colorTheme] && !hasNotebook && (
        <div aria-hidden="true" className={`h-1 rounded-full ${THEME_CLASSES[data.colorTheme]}`} />
      )}
      {data && hasNotebook && (
        <div className="overflow-hidden rounded-xl border border-border">
          {data.colorTheme && THEME_CLASSES[data.colorTheme] && (
            <div aria-hidden="true" className={`h-1 ${THEME_CLASSES[data.colorTheme]}`} />
          )}
          <div className="grid gap-x-4 gap-y-3 bg-card px-4 py-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
            {data.aboutMe && (
              <section aria-label={t("social.aboutMe")} className={notebookCell}>
                <h3 className={sectionLabel}><TextAlignStart aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />{t("social.aboutMe")}</h3>
                <p className="mt-2 max-w-prose whitespace-pre-wrap text-body leading-relaxed wrap-anywhere">{data.aboutMe}</p>
              </section>
            )}
            {interests.length > 0 && (
              <section aria-label={t("social.interestsSection")} className={notebookCell}>
                <h3 className={sectionLabel}><Tags aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />{t("social.interestsSection")}</h3>
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                  {interests.map((slug: string) => (
                    <li key={slug} className="inline-flex max-w-full items-baseline gap-1.5 text-sm wrap-anywhere">
                      <span aria-hidden="true" className="inline-block size-1 shrink-0 self-center rounded-full bg-primary-text/65" />
                      {interestName(slug)}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(data.favoriteMusic || data.badges.length > 0) && (
              <div className={`${notebookCell} grid content-start gap-3`}>
                {data.favoriteMusic && (
                  <section aria-label={t("social.favoriteMusic")}>
                    <h3 className={sectionLabel}><Music2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{t("social.favoriteMusic")}</h3>
                    <p className="mt-2 text-sm wrap-anywhere">{data.favoriteMusic}</p>
                  </section>
                )}
                {data.badges.length > 0 && (
                  <section aria-label={t("social.badges")}>
                    <h3 className={sectionLabel}><Award className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{t("social.badges")}</h3>
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {data.badges.map((badge) => (
                        <li key={badge.slug} title={badge.description ?? undefined}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-accent px-2 py-1 text-xs font-medium text-accent-foreground wrap-anywhere">
                          {badge.icon && <span aria-hidden="true">{badge.icon}</span>}{badge.name}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {data && data.featuredMedia.length > 0 && (
        <section aria-label={t("social.featuredMedia")} className="min-w-0">
          <h3 className={sectionLabel}><Images className="size-4 text-muted-foreground" aria-hidden="true" />{t("social.featuredMedia")}</h3>
          <ul className={`mt-2 grid gap-1.5 overflow-hidden rounded-xl ${data.featuredMedia.length === 1 ? "grid-cols-1" : data.layout === "gallery" ? "grid-cols-2 @lg:grid-cols-3" : "grid-cols-3"}`}>
            {data.featuredMedia.map((url: string, index: number) => (
              <li key={`${url}-${index}`} className="min-w-0 overflow-hidden rounded-sm bg-muted">
                <button type="button" aria-label={photoLabel(index)} aria-haspopup="dialog"
                  onClick={() => setPhoto({ index, url })}
                  className="group/photo relative block min-h-11 w-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <img src={url} alt="" className={`block w-full object-cover ${data.featuredMedia.length === 1 ? "aspect-[5/2]" : "aspect-square"}`} loading="lazy" />
                  <span aria-hidden="true" className="absolute end-2 bottom-2 grid size-6 place-items-center rounded-md bg-card text-foreground opacity-0 group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100">
                    <Maximize2 className="size-3.5" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(highlights.data?.items.length ?? 0) > 0 && (
        <section aria-label={t("social.highlights")} className="min-w-0">
          <h3 className={sectionLabel}><Layers3 className="size-4 text-muted-foreground" aria-hidden="true" />{t("social.highlights")}</h3>
          <ul className="mt-2 grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(min(100%,9rem),1fr))]">
            {highlights.data!.items.map((highlight: any) => (
              <li key={highlight.id}>
                <button
                  type="button"
                  className="flex min-h-12 w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card p-1.5 text-start hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => setHighlightOpen({ title: highlight.title, stories: highlight.stories as SocialStory[] })}
                >
                  {highlight.coverUrl || highlight.stories[0]?.mediaUrl ? (
                    <img
                      src={highlight.coverUrl ?? highlight.stories[0]!.mediaUrl!}
                      alt=""
                      className="size-9 shrink-0 rounded-md object-cover"
                    />
                  ) : (
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent text-base font-semibold text-accent-foreground">
                      {highlight.title.slice(0, 1)}
                    </span>
                  )}
                  <span className="min-w-0 pe-1 text-sm font-medium wrap-anywhere">{highlight.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid items-start gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
        {data?.guestbookEnabled && (
          <ProfileDisclosure icon={BookOpen} label={t("social.guestbook")}>
            {guestbook.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t("social.guestbookEmpty")}</p>
            ) : (
              <ul className="mt-2 space-y-3">
                {guestbook.map((entry: any) => (
                  <li key={entry.id} className="border-s-2 border-border bg-muted/40 py-2 ps-3 pe-2">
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
          </ProfileDisclosure>
        )}
        <AskProfileSection userId={profile.id} isSelf={profile.isSelf} previewAsOther={previewAsOther} />
      </div>

      {currentPhoto && (
        <SimpleDialog open title={`${t("social.featuredMedia")} · ${photoLabel(currentPhoto.index)}`} onClose={() => setPhoto(null)}>
          <img src={currentPhoto.url} alt={photoLabel(currentPhoto.index)} className="mx-auto block max-h-[60dvh] max-w-full rounded-lg object-contain" />
        </SimpleDialog>
      )}

      {qrOpen && (
        <ProfileQrDialog
          name={profile.name}
          url={profileUrl}
          hasPublicProfileUrl={hasPublicProfileUrl}
          onClose={() => setQrOpen(false)}
        />
      )}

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
