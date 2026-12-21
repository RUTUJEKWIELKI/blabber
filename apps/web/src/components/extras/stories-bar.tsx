import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, BookmarkPlus, ChevronLeft, ChevronRight, Eye, Plus, Send, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { SimpleDialog } from "@/components/post-extras";
import { StoryEditorDialog } from "@/components/social/story-editor";
import { StoryElements } from "@/components/social/story-elements";
import { STORY_BACKGROUND_CLASSES, type SocialStory } from "@/components/social/types";
import { UserAvatar } from "@/components/user-avatar";
import { formatDate, formatRelativeTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useModal } from "@/lib/use-modal";
import { trpc } from "@/utils/trpc";

import { inputCls, labelCls, useInvalidate, type PersonUser } from "./shared";

type StoryGroup = { user: PersonUser; stories: SocialStory[] };

const REACTIONS = ["❤️", "🔥", "😂", "👏", "😮", "😢"];

function StoryViewer({
  groups,
  initialStoryId,
  onClose,
}: {
  groups: StoryGroup[];
  initialStoryId: string;
  onClose: () => void;
}) {
  const { t, tError, language } = useI18n();
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();
  // listStories2 reorders authors as soon as the last unseen story is read.
  // Freeze only the reading order, never the stories or their visibility.
  const [openingOrder] = useState(() => groups.flatMap((group) => group.stories.map((item) => item.id)));
  const [storyId, setStoryId] = useState(initialStoryId);
  const sessionOrder = useMemo(() => new Set(openingOrder), [openingOrder]);
  const visible = useMemo(() => new Map(groups.flatMap((group) => group.stories.map((item) => [item.id, group] as const))), [groups]);
  const order = useMemo(() => openingOrder.filter((id) => visible.has(id)), [openingOrder, visible]);
  const position = order.indexOf(storyId);
  const group = visible.get(storyId);
  const authorStories = group?.stories.filter((item) => sessionOrder.has(item.id)) ?? [];
  const storyIndex = authorStories.findIndex((item) => item.id === storyId);
  const story = authorStories[storyIndex];
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const reply = replies[storyId] ?? "";
  const highlightTitle = titles[storyId] ?? "";
  const [viewersFor, setViewersFor] = useState<string | null>(null);
  // Choosing "custom" opens a picker first; nothing is saved until at
  // least one person is picked, so the story can never end up visible
  // to nobody.
  const [customDraft, setCustomDraft] = useState<{ storyId: string; ids: string[] } | null>(null);
  const viewersOpen = viewersFor === storyId;
  const touch = useRef<{ id: number; x: number; y: number } | null>(null);

  // A read receipt changes the story tray, not the entire active feed.
  const view = useMutation(trpc.extras.viewStory.mutationOptions({
    onSuccess: () => queryClient.invalidateQueries({ queryKey: trpc.social.listStories2.queryKey() }),
  }));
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
      onSuccess: async (_, sent) => {
        toast.success(t("social.storyReplySent"));
        setReplies((current) => current[sent.storyId]?.trim() === sent.text ? { ...current, [sent.storyId]: "" } : current);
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
  const createHighlight = useMutation(
    trpc.social.createHighlight.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.storyHighlighted"));
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const overview = useQuery({
    ...trpc.social.friendsOverview.queryOptions(),
    enabled: Boolean(story?.mine),
  });
  const friends = overview.data?.friends ?? [];
  const viewers = useQuery({
    ...trpc.social.storyViewers.queryOptions({ storyId: story?.id ?? "" }),
    enabled: viewersOpen && Boolean(story?.mine),
  });
  const interactions = useQuery({
    ...trpc.social.storyInteractions.queryOptions({ storyId: story?.id ?? "" }),
    enabled: viewersOpen && Boolean(story?.mine),
  });

  useEffect(() => {
    // Removed/expired stories must disappear rather than falling through to
    // the same numeric position (and potentially another author).
    if (!story) onClose();
  }, [story, onClose]);

  useEffect(() => {
    if (story && !story.mine && !story.seen) view.mutate({ storyId: story.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id]);

  const dialogRef = useModal(true, onClose);
  if (!group || !story) return null;

  function move(direction: 1 | -1) {
    touch.current = null;
    const target = order[position + direction];
    if (target) {
      setStoryId(target);
      setViewersFor(null);
      setCustomDraft(null);
    } else if (direction === 1) onClose();
  }
  const swipeEnabled = story.mediaType !== "video" &&
    !story.elements.some((item) => ["poll", "quiz", "question", "countdown"].includes(item.type));
  const last = position === order.length - 1;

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
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target) ||
              event.target.closest('input, textarea, select, video, [contenteditable="true"], [data-story-elements]')) return;
          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            event.preventDefault();
            move(event.key === "ArrowRight" ? 1 : -1);
          }
        }}
      >
        <div className="flex shrink-0 gap-1 px-4 pt-4" aria-hidden="true">
          {authorStories.map((item, index) => (
            <span
              key={item.id}
              className={`h-1 flex-1 rounded-full ${index <= storyIndex ? "bg-primary" : "bg-muted"}`}
            />
          ))}
        </div>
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
                aria-expanded={viewersOpen}
                onClick={() => setViewersFor(viewersOpen ? null : storyId)}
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
        <div key={story.id} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div
          onTouchStart={(event) => {
            touch.current = null;
            if (!swipeEnabled || event.touches.length !== 1) return;
            const finger = event.touches[0]!;
            touch.current = { id: finger.identifier, x: finger.clientX, y: finger.clientY };
          }}
          onTouchMove={(event) => {
            const start = touch.current;
            if (!start) return;
            const finger = event.touches[0];
            if (event.touches.length !== 1 || !finger || finger.identifier !== start.id ||
                (Math.abs(finger.clientY - start.y) > 18 && Math.abs(finger.clientY - start.y) > Math.abs(finger.clientX - start.x))) {
              touch.current = null;
            }
          }}
          onTouchCancel={() => { touch.current = null; }}
          onTouchEnd={(event) => {
            const start = touch.current;
            touch.current = null;
            const end = event.changedTouches[0];
            if (!start || !end || end.identifier !== start.id || event.touches.length) return;
            const dx = end.clientX - start.x;
            const dy = end.clientY - start.y;
            // Deliberate horizontal gestures only. Leave taps, vertical scroll,
            // zoom and selection native. Close the last story explicitly.
            if (Math.abs(dx) < 48 || Math.abs(dx) < 2 * Math.abs(dy) || window.getSelection()?.toString()) return;
            if (dx > 0 && position > 0) move(-1);
            if (dx < 0 && !last) move(1);
          }}
          className={`relative mx-auto flex aspect-[4/5] w-[min(100%,20rem,36dvh)] items-center justify-center overflow-hidden rounded-2xl ${
            story.mediaUrl ? "bg-muted" : (STORY_BACKGROUND_CLASSES[story.background ?? "green"] ?? STORY_BACKGROUND_CLASSES.green)
          }`}
        >
          {story.mediaUrl && story.mediaType === "video" ? (
            <video aria-label={t("extras.viewStory", { name: group.user.name })} src={story.mediaUrl} className="absolute inset-0 h-full w-full object-cover" controls autoPlay playsInline />
          ) : story.mediaUrl ? (
            <img
              src={story.mediaUrl}
              alt={t("extras.storyPhotoAlt", { name: group.user.name })}
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <p className="p-6 text-center text-2xl font-semibold break-words whitespace-pre-wrap">
              {story.text}
            </p>
          )}
          <div className="contents" data-story-elements><StoryElements story={story} /></div>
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
                onChange={(event) => setReplies({ ...replies, [storyId]: event.target.value })}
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
                value={customDraft?.storyId === story.id ? "custom" : story.audience}
                disabled={setAudience.isPending}
                onChange={(event) => {
                  const audience = event.target.value as "everyone" | "closeFriends" | "custom";
                  if (audience === "custom") {
                    setCustomDraft({ storyId: story.id, ids: story.customAudience });
                  } else {
                    setCustomDraft(null);
                    setAudience.mutate({ storyId: story.id, audience });
                  }
                }}
                className={inputCls}
              >
                <option value="everyone">{t("social.audienceEveryone")}</option>
                <option value="closeFriends">{t("social.audienceCloseFriends")}</option>
                <option value="custom">{t("social.audienceCustom")}</option>
              </Select>
            </label>
            {customDraft?.storyId === story.id && (
              <fieldset>
                <legend className="text-sm font-medium">{t("social.audiencePickPeople")}</legend>
                {friends.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">{t("social.noFriendsYet")}</p>
                ) : (
                  <ul className="mt-2 space-y-1">
                    {friends.map((friend: any) => (
                      <li key={friend.user.id}>
                        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={customDraft.ids.includes(friend.user.id)}
                            onChange={(event) =>
                              setCustomDraft((draft) => draft && ({
                                ...draft,
                                ids: event.target.checked
                                  ? [...draft.ids, friend.user.id]
                                  : draft.ids.filter((id) => id !== friend.user.id),
                              }))
                            }
                            className="size-5 accent-primary"
                          />
                          {friend.user.name}
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                {customDraft.ids.length === 0 && (
                  <p role="status" className="mt-1 text-sm text-muted-foreground">
                    {t("social.audiencePickAtLeastOne")}
                  </p>
                )}
                <Button
                  type="button"
                  size="sm"
                  className="mt-2 min-h-11 rounded-full font-semibold"
                  disabled={customDraft.ids.length === 0 || setAudience.isPending}
                  onClick={() =>
                    setAudience.mutate(
                      { storyId: story.id, audience: "custom", customAudienceIds: customDraft.ids },
                      { onSuccess: () => setCustomDraft(null) },
                    )
                  }
                >
                  {t("common.save")}
                </Button>
              </fieldset>
            )}
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!highlightTitle.trim()) return;
                try {
                  // One atomic create-and-attach: retrying after a failure
                  // or a lost response cannot leave empty or duplicate
                  // highlights behind.
                  await createHighlight.mutateAsync({
                    title: highlightTitle.trim(),
                    coverUrl: story.mediaType === "image" ? story.mediaUrl : null,
                    storyId: story.id,
                  });
                  setTitles((current) => current[story.id]?.trim() === highlightTitle.trim() ? { ...current, [story.id]: "" } : current);
                } catch {
                  // The mutation's error handler shows the localized failure. Keep the draft for retry.
                }
              }}
            >
              <label className={`${labelCls} min-w-[min(12rem,100%)] flex-1`}>
                {t("social.storyAddToHighlight")}
                <input
                  value={highlightTitle}
                  maxLength={40}
                  onChange={(event) => setTitles({ ...titles, [storyId]: event.target.value })}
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
          <Button type="button" variant="ghost" size="sm" className="h-auto min-h-11 min-w-0 rounded-full whitespace-normal text-center font-semibold" disabled={position <= 0} onClick={() => move(-1)}>
            <ChevronLeft className="size-4" aria-hidden="true" /> {t("extras.storyPrevious")}
          </Button>
          <span className="shrink-0 px-1 text-xs text-muted-foreground tabular-nums" role="status">
            <span className="sr-only">{t("extras.storyProgress", { current: storyIndex + 1, total: authorStories.length })}</span>
            <span aria-hidden="true">{storyIndex + 1} / {authorStories.length}</span>
          </span>
          <Button type="button" variant="ghost" size="sm" className="h-auto min-h-11 min-w-0 rounded-full whitespace-normal text-center font-semibold" onClick={() => move(1)}>
            {last ? t("common.close") : t("extras.storyNext")}
            {last ? <X className="size-4" aria-hidden="true" /> : <ChevronRight className="size-4" aria-hidden="true" />}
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
  const [viewerStory, setViewerStory] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const groups = (query.data?.items ?? []) as StoryGroup[];
  const ownStories = groups.find((group) => group.user.id === currentUser.id);
  const others = groups.filter((group) => group.user.id !== currentUser.id);

  function openViewer(group: StoryGroup) {
    const start = group.stories.find((item) => !item.seen) ?? group.stories[0];
    if (start) setViewerStory(start.id);
  }

  return (
    <section aria-label={t("extras.storiesTitle")} className="mt-2.5">
      <h2 className="sr-only">{t("extras.storiesTitle")}</h2>
      <CoAuthorInvites />
      <div className="flex min-w-0 items-start gap-2">
        <ul className="flex min-w-0 flex-1 snap-x snap-proximity gap-3 overflow-x-auto overscroll-x-contain px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <li className="w-16 shrink-0 snap-start">
            <button
              type="button"
              aria-label={t("extras.addStory")}
              onClick={() => setAdding(true)}
              className="group flex w-full cursor-pointer flex-col items-center gap-1 rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <span className="grid size-13 place-items-center rounded-avatar border border-dashed border-control-border bg-accent text-primary group-hover:border-primary">
                <Plus className="size-5" aria-hidden="true" />
              </span>
              <span className="w-full truncate text-center text-[11px] leading-4 text-muted-foreground" aria-hidden="true">
                {t("extras.addStory")}
              </span>
            </button>
          </li>
          {ownStories && (
            <li className="w-16 shrink-0 snap-start">
              <button
                type="button"
                aria-label={t("extras.viewStory", { name: currentUser.name })}
                onClick={() => openViewer(ownStories)}
                className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="block rounded-avatar bg-primary p-0.5">
                  <UserAvatar name={currentUser.name} image={currentUser.image} size="lg" className="size-12 text-base" />
                </span>
                <span className="w-full truncate text-center text-[11px] leading-4 text-muted-foreground" aria-hidden="true">
                  {t("extras.yourStory")}
                </span>
              </button>
            </li>
          )}
          {others.map((group) => {
            const unseen = group.stories.some((story) => !story.seen);
            return (
              <li key={group.user.id} className="w-16 shrink-0 snap-start">
                <button
                  type="button"
                  className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  aria-label={`${t("extras.viewStory", { name: group.user.name })}${unseen ? ` (${t("extras.storyUnseen")})` : ""}`}
                  onClick={() => openViewer(group)}
                >
                  <span className={`block rounded-avatar p-0.5 ${unseen ? "bg-primary" : "bg-muted"}`}>
                    <UserAvatar name={group.user.name} image={group.user.image} size="lg" className="size-12 text-base" />
                  </span>
                  <span className="w-full truncate text-center text-[11px] leading-4 text-muted-foreground" title={group.user.name} aria-hidden="true">{group.user.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          aria-label={t("social.storyArchiveTitle")}
          title={t("social.storyArchiveTitle")}
          onClick={() => setArchiveOpen(true)}
          className="mt-1 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Archive className="size-4" aria-hidden="true" />
        </button>
      </div>
      {viewerStory !== null && (
        <StoryViewer
          groups={groups}
          initialStoryId={viewerStory}
          onClose={() => setViewerStory(null)}
        />
      )}
      <StoryEditorDialog open={adding} onClose={() => setAdding(false)} />
      <ArchiveDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} />
    </section>
  );
}
