import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, BookmarkPlus, ChevronLeft, ChevronRight, Eye, Plus, Send, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { SimpleDialog } from "@/components/post-extras";
import { StoryEditorDialog } from "@/components/social/story-editor";
import { StoryElements } from "@/components/social/story-elements";
import { STORY_BACKGROUND_CLASSES, type SocialStory } from "@/components/social/types";
import { UserAvatar } from "@/components/user-avatar";
import { formatDate, formatRelativeTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { isTypingTarget, useModal } from "@/lib/use-modal";
import { trpc } from "@/utils/trpc";

import { inputCls, labelCls, useInvalidate, type PersonUser } from "./shared";

type StoryGroup = { user: PersonUser; stories: SocialStory[] };

const REACTIONS = ["❤️", "🔥", "😂", "👏", "😮", "😢"];

function StoryViewer({
  groups,
  groupIndex,
  onClose,
  onGroupChange,
}: {
  groups: StoryGroup[];
  groupIndex: number;
  onClose: () => void;
  onGroupChange: (index: number) => void;
}) {
  const { t, tError, language } = useI18n();
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();
  const [storyIndex, setStoryIndex] = useState(0);
  const [reply, setReply] = useState("");
  const [viewersOpen, setViewersOpen] = useState(false);
  const [highlightTitle, setHighlightTitle] = useState("");
  const group = groups[groupIndex];
  const story = group?.stories[Math.min(storyIndex, (group?.stories.length ?? 1) - 1)];

  const view = useMutation(trpc.extras.viewStory.mutationOptions({ onSuccess: invalidate }));
  const remove = useMutation(
    trpc.extras.deleteStory.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.storyDeleted"));
        onClose();
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const react = useMutation(
    trpc.social.reactStory.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.storyReactionSent"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const replyMutation = useMutation(
    trpc.social.replyStory.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.storyReplySent"));
        setReply("");
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const archive = useMutation(
    trpc.social.archiveStory.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.storyArchived"));
        onClose();
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const setAudience = useMutation(
    trpc.social.setStoryAudience.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.storyAudienceSaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const createHighlight = useMutation(trpc.social.createHighlight.mutationOptions({ onError: (error) => toast.error(tError(error)) }));
  const addToHighlight = useMutation(
    trpc.social.addStoryToHighlight.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.storyHighlighted"));
        setHighlightTitle("");
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const viewers = useQuery({
    ...trpc.social.storyViewers.queryOptions({ storyId: story?.id ?? "" }),
    enabled: viewersOpen && Boolean(story?.mine),
  });
  const interactions = useQuery({
    ...trpc.social.storyInteractions.queryOptions({ storyId: story?.id ?? "" }),
    enabled: viewersOpen && Boolean(story?.mine),
  });

  useEffect(() => {
    setStoryIndex(0);
  }, [groupIndex]);

  // Drafts belong to one story: carrying a reply/highlight title to the
  // next story would send it to the wrong author.
  useEffect(() => {
    setReply("");
    setHighlightTitle("");
    setViewersOpen(false);
  }, [story?.id]);

  useEffect(() => {
    if (story && !story.mine && !story.seen) view.mutate({ storyId: story.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id]);

  const dialogRef = useModal(true, onClose);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Arrows move the caret / change the select / seek the video
      // while the user is interacting with a control, not the story.
      if (isTypingTarget(event.target)) return;
      if ((event.target as HTMLElement | null)?.tagName === "VIDEO") return;
      if (event.key === "ArrowRight") next();
      if (event.key === "ArrowLeft") previous();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  if (!group || !story) return null;

  function next() {
    if (storyIndex < group!.stories.length - 1) setStoryIndex(storyIndex + 1);
    else if (groupIndex < groups.length - 1) onGroupChange(groupIndex + 1);
    else onClose();
  }
  function previous() {
    if (storyIndex > 0) setStoryIndex(storyIndex - 1);
    else if (groupIndex > 0) onGroupChange(groupIndex - 1);
  }

  return (
    <OverlayPortal>
    <div className="fixed inset-0 z-(--layer-overlay) flex items-center justify-center bg-black/60 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("extras.viewStory", { name: group.user.name })}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-dialog) sm:max-h-[92dvh]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 gap-1 px-4 pt-4" aria-hidden="true">
          {group.stories.map((item, index) => (
            <span
              key={item.id}
              className={`h-1 flex-1 rounded-full ${index <= storyIndex ? "bg-primary" : "bg-muted"}`}
            />
          ))}
        </div>
        <p className="sr-only" role="status">
          {t("extras.storyProgress", { current: storyIndex + 1, total: group.stories.length })}
        </p>
        <div className="flex shrink-0 items-center gap-3 px-4 py-3">
          <UserAvatar name={group.user.name} image={group.user.image} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{group.user.name}</span>
            <span className="block text-xs text-muted-foreground">
              {formatRelativeTime(story.createdAt, language)}
              {story.audience !== "everyone" && ` · ${t(story.audience === "closeFriends" ? "social.audienceCloseFriends" : "social.audienceCustom")}`}
              {story.myCoAuthorStatus === "accepted" && ` · ${t("social.storyCoAuthored")}`}
            </span>
          </span>
          {story.mine && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="min-h-11 min-w-11 text-muted-foreground rounded-full font-semibold"
                aria-label={t("social.storyViewers")}
                onClick={() => setViewersOpen((v) => !v)}
              >
                <Eye className="size-4" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="min-h-11 min-w-11 text-muted-foreground rounded-full font-semibold"
                aria-label={t("social.storyArchive")}
                disabled={archive.isPending}
                onClick={() => archive.mutate({ storyId: story.id, archived: true })}
              >
                <Archive className="size-4" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive rounded-full font-semibold"
                aria-label={t("extras.deleteStory")}
                disabled={remove.isPending}
                onClick={() => remove.mutate({ storyId: story.id })}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="min-h-11 min-w-11 rounded-full font-semibold"
            aria-label={t("common.closeDialog")}
            onClick={onClose}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div
          className={`relative flex min-h-80 items-center justify-center overflow-hidden ${
            story.mediaUrl ? "bg-muted" : (STORY_BACKGROUND_CLASSES[story.background ?? "green"] ?? STORY_BACKGROUND_CLASSES.green)
          }`}
        >
          {story.mediaUrl && story.mediaType === "video" ? (
            <video aria-label={t("extras.viewStory", { name: group.user.name })} src={story.mediaUrl} className="max-h-[60dvh] w-full object-cover" controls autoPlay playsInline />
          ) : story.mediaUrl ? (
            <img
              src={story.mediaUrl}
              alt={t("extras.storyPhotoAlt", { name: group.user.name })}
              className="max-h-[60dvh] w-full object-cover"
            />
          ) : (
            <p className="p-6 text-center text-2xl font-semibold break-words whitespace-pre-wrap">
              {story.text}
            </p>
          )}
          <StoryElements story={story} />
        </div>
        {story.mediaUrl && story.text && (
          <p className="px-4 py-3 text-sm break-words whitespace-pre-wrap">{story.text}</p>
        )}

        {!story.mine && (
          <div className="space-y-2 px-4 py-3">
            <div className="flex flex-wrap gap-1" role="group" aria-label={t("social.storyReact")}>
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={t("contentUi.react", { emoji })}
                  disabled={react.isPending}
                  className="min-h-11 min-w-11 cursor-pointer rounded-full text-2xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                  onClick={() => react.mutate({ storyId: story.id, emoji })}
                >
                  {emoji}
                </button>
              ))}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (reply.trim()) replyMutation.mutate({ storyId: story.id, text: reply.trim() });
              }}
            >
              <label className="sr-only" htmlFor="story-reply">
                {t("social.storyReplyPlaceholder", { name: group.user.name })}
              </label>
              <input
                id="story-reply"
                value={reply}
                maxLength={1000}
                onChange={(event) => setReply(event.target.value)}
                placeholder={t("social.storyReplyPlaceholder", { name: group.user.name })}
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-base"
              />
              <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={!reply.trim() || replyMutation.isPending}>
                <Send className="size-4" aria-hidden="true" /> {t("social.storySendAnswer")}
              </Button>
            </form>
          </div>
        )}

        {story.mine && (
          <div className="space-y-3 px-4 py-3">
            <label className={labelCls}>
              {t("social.storyAudience")}
              <Select
                value={story.audience}
                disabled={setAudience.isPending}
                onChange={(event) =>
                  setAudience.mutate({
                    storyId: story.id,
                    audience: event.target.value as "everyone" | "closeFriends" | "custom",
                    customAudienceIds: story.customAudience,
                  })
                }
                className={inputCls}
              >
                <option value="everyone">{t("social.audienceEveryone")}</option>
                <option value="closeFriends">{t("social.audienceCloseFriends")}</option>
                <option value="custom">{t("social.audienceCustom")}</option>
              </Select>
            </label>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!highlightTitle.trim()) return;
                const highlight = await createHighlight.mutateAsync({
                  title: highlightTitle.trim(),
                  coverUrl: story.mediaType === "image" ? story.mediaUrl : null,
                });
                addToHighlight.mutate({ storyId: story.id, highlightId: highlight.id });
              }}
            >
              <label className={`${labelCls} min-w-[min(12rem,100%)] flex-1`}>
                {t("social.storyAddToHighlight")}
                <input
                  value={highlightTitle}
                  maxLength={40}
                  onChange={(event) => setHighlightTitle(event.target.value)}
                  placeholder={t("social.highlightTitlePlaceholder")}
                  className={inputCls}
                />
              </label>
              <Button type="submit" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={!highlightTitle.trim() || createHighlight.isPending}>
                <BookmarkPlus className="size-4" aria-hidden="true" /> {t("social.storyHighlightSave")}
              </Button>
            </form>
            {viewersOpen && (
              <div className="rounded-2xl border border-border p-3">
                <h3 className="text-sm font-semibold">{t("social.storyViewers")}</h3>
                {viewers.isPending ? (
                  <p className="mt-1 text-sm text-muted-foreground" role="status">{t("common.loading")}</p>
                ) : !viewers.data?.items.length ? (
                  <p className="mt-1 text-sm text-muted-foreground">{t("social.storyNoViewers")}</p>
                ) : (
                  <ul className="mt-2 space-y-1">
                    {viewers.data.items.map((row: any) => (
                      <li key={row.user!.id} className="flex items-center gap-2 text-sm">
                        <UserAvatar name={row.user!.name} image={row.user!.image} size="sm" />
                        {row.user!.name}
                      </li>
                    ))}
                  </ul>
                )}
                {(interactions.data?.items.length ?? 0) > 0 && (
                  <>
                    <h3 className="mt-3 text-sm font-semibold">{t("social.storyAnswers")}</h3>
                    <ul className="mt-1 space-y-1 text-sm">
                      {interactions.data!.items.map((row: any) => (
                        <li key={row.id}>
                          <span className="font-medium">{row.user?.name ?? ""}</span>: {row.value}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        </div>
        <div className="flex shrink-0 items-center justify-between border-t border-border px-2 py-2">
          <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full font-semibold" onClick={previous}>
            <ChevronLeft className="size-4" aria-hidden="true" /> {t("extras.storyPrevious")}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full font-semibold" onClick={next}>
            {t("extras.storyNext")} <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
    </OverlayPortal>
  );
}

function CoAuthorInvites() {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const invites = useQuery(trpc.social.coAuthorInvites.queryOptions());
  const respond = useMutation(
    trpc.social.respondCoAuthor.mutationOptions({
      onSuccess: async () => {
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  if (!invites.data?.items.length) return null;
  return (
    <ul className="mb-4 space-y-2">
      {invites.data.items.map((invite: any) => (
        <li key={invite.story.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">{t("social.storyCoAuthorInvite", { name: invite.author.name })}</span>
          <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ storyId: invite.story.id, accept: true })}>
            {t("social.acceptFriend")}
          </Button>
          <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ storyId: invite.story.id, accept: false })}>
            {t("social.declineFriend")}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function ArchiveDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, tError, language } = useI18n();
  const invalidate = useInvalidate();
  const archive = useQuery({ ...trpc.social.myStoryArchive.queryOptions(), enabled: open });
  const unarchive = useMutation(
    trpc.social.archiveStory.mutationOptions({
      onSuccess: async () => {
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  return (
    <SimpleDialog open={open} title={t("social.storyArchiveTitle")} onClose={onClose}>
      {archive.isPending ? (
        <p className="text-sm text-muted-foreground" role="status">{t("common.loading")}</p>
      ) : !archive.data?.items.length ? (
        <p className="text-sm text-muted-foreground">{t("social.storyArchiveEmpty")}</p>
      ) : (
        <ul className="space-y-3">
          {archive.data.items.map((story: SocialStory) => (
            <li key={story.id} className="flex items-center gap-3 rounded-2xl border border-border p-3">
              {story.mediaUrl && story.mediaType === "image" ? (
                <img src={story.mediaUrl} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
              ) : (
                <span className={`flex size-14 shrink-0 items-center justify-center rounded-xl p-1 text-center text-xs font-semibold ${STORY_BACKGROUND_CLASSES[story.background ?? "green"]}`}>
                  {story.text?.slice(0, 24) ?? ""}
                </span>
              )}
              <span className="min-w-0 flex-1 text-sm text-muted-foreground">
                {formatDate(story.createdAt, language)}
                {story.archived ? ` · ${t("social.storyArchivedBadge")}` : ""}
              </span>
              {story.archived && new Date(story.expiresAt) > new Date() && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11 shrink-0 rounded-full font-semibold"
                  disabled={unarchive.isPending}
                  onClick={() => unarchive.mutate({ storyId: story.id, archived: false })}
                >
                  {t("social.storyUnarchive")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SimpleDialog>
  );
}

export function StoriesBar({ currentUser }: { currentUser: { id: string; name: string; image?: string | null } }) {
  const { t } = useI18n();
  const query = useQuery(trpc.social.listStories2.queryOptions());
  const [viewerGroup, setViewerGroup] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const groups = (query.data?.items ?? []) as StoryGroup[];
  const mineIndex = groups.findIndex((group) => group.user.id === currentUser.id);
  const others = groups.filter((group) => group.user.id !== currentUser.id);

  return (
    <section aria-label={t("extras.storiesTitle")} className="mt-2.5">
      <h2 className="sr-only">{t("extras.storiesTitle")}</h2>
      <CoAuthorInvites />
      <ul className="flex gap-3 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <li className="flex w-14 shrink-0 flex-col items-center gap-1">
          <span className="relative">
            <button
              type="button"
              className="cursor-pointer rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              aria-label={mineIndex >= 0 ? t("extras.viewStory", { name: currentUser.name }) : t("extras.addStory")}
              onClick={() => (mineIndex >= 0 ? setViewerGroup(mineIndex) : setAdding(true))}
            >
              <span
                className={`block rounded-avatar p-0.5 ${mineIndex >= 0 ? "bg-primary" : "border-2 border-dashed border-control-border"}`}
              >
                <UserAvatar name={currentUser.name} image={currentUser.image} size="lg" className="size-12 text-base" />
              </span>
            </button>
            <button
              type="button"
              aria-label={t("social.storyArchiveTitle")}
              title={t("social.storyArchiveTitle")}
              onClick={() => setArchiveOpen(true)}
              className="absolute -top-3 -left-3 flex size-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex size-6 items-center justify-center rounded-full border border-border bg-card">
                <Archive className="size-3.5" aria-hidden="true" />
              </span>
            </button>
            <button
              type="button"
              aria-label={t("extras.addStory")}
              onClick={() => setAdding(true)}
              className="absolute -right-3 -bottom-3 flex size-11 cursor-pointer items-center justify-center rounded-full text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex size-6 items-center justify-center rounded-full border-2 border-background bg-primary">
                <Plus className="size-3.5" aria-hidden="true" />
              </span>
            </button>
          </span>
          <span className="w-full truncate text-center text-[11px] leading-4 text-muted-foreground">{t("extras.yourStory")}</span>
        </li>
        {others.map((group) => {
          const unseen = group.stories.some((story) => !story.seen);
          const index = groups.indexOf(group);
          return (
            <li key={group.user.id} className="flex w-16 shrink-0 flex-col items-center gap-1">
              <button
                type="button"
                className="cursor-pointer rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label={`${t("extras.viewStory", { name: group.user.name })}${unseen ? ` (${t("extras.storyUnseen")})` : ""}`}
                onClick={() => setViewerGroup(index)}
              >
                <span className={`block rounded-avatar p-0.5 ${unseen ? "bg-primary" : "bg-muted"}`}>
                  <UserAvatar name={group.user.name} image={group.user.image} size="lg" className="size-12 text-base" />
                </span>
              </button>
              <span className="w-full truncate text-center text-[11px] leading-4 text-muted-foreground" title={group.user.name}>{group.user.name}</span>
            </li>
          );
        })}
      </ul>
      {viewerGroup !== null && groups[viewerGroup] && (
        <StoryViewer
          groups={groups}
          groupIndex={viewerGroup}
          onClose={() => setViewerGroup(null)}
          onGroupChange={setViewerGroup}
        />
      )}
      <StoryEditorDialog open={adding} onClose={() => setAdding(false)} />
      <ArchiveDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} />
    </section>
  );
}
