import { isRestrictedPostLabel } from "@blabber/auth/content-policy";
import { useContentPreferences } from "@/lib/content-preferences";
import { warningLabels } from "@/lib/i18n/content-warnings";
import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@blabber/ui/components/dropdown-menu";
import { Download, Eye, EyeOff, Flag, History, Languages, Lock, MessageSquareOff, MoreHorizontal, Pencil, Pin, Quote, Repeat2, Share2, Trash2, Trophy, Users, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { toast } from "sonner";

import { PostActionButton } from "./post-action-button";
import { refreshPostReaction } from "./post-reactions";
import { cachedViewer } from "@/lib/viewer-cache";
import { formatCompactNumber, formatDateTime, formatRelativeTime, formatShortDateTime } from "@/lib/format";
import { clampCount, displayViewCount } from "@/lib/feed-ui";
import { findGameChallenge } from "@/lib/game-challenge";
import { useI18n } from "@/lib/i18n";
import { getTimeFormat, isPostRead, markPostRead } from "@/lib/preferences";
import { trpc, trpcClient } from "@/utils/trpc";

import { postEmbedUrl, postShareUrl } from "@/lib/share";

import { CoAuthorsDialog } from "./extras/co-authors";
import { EditDiffDialog } from "./social/edit-diff";
import { MarkdownLite, readingTimeMinutes } from "./social/markdown";
import type { PostSocialMeta } from "./social/types";
import { ProfileHoverCard } from "./profile-hover-card";
import { RichText } from "./rich-text";
import { RichTextToolbar, useRichTextEditor } from "./rich-text-toolbar";
import { useFullscreen } from "./fullscreen-overlay";
import { undoToast } from "./undo-toast";
import { EditHistoryDialog, LikersDialog, PollView, PostMedia, QuotedPost, ReportDialog, downloadPostCard } from "./post-extras";
import { PostGameChallenge } from "./post-game-challenge";
import { ReplyImage } from "./reply-image";
import { PostComposer } from "./post-composer";
import { ShareDialog } from "./share-dialog";
import { UserAvatar } from "./user-avatar";
import { useQuiet } from "./unique/quiet";

export type FeedPost = {
  id: string;
  content: string;
  parentId: string | null;
  createdAt: string;
  editedAt?: string | null;
  pinnedAt?: string | null;
  author: {
    id: string;
    name: string;
    username: string | null;
    image: string | null;
    isPrivate?: boolean;
  };
  likeCount: number;
  replyCount: number;
  likedByMe: boolean;
  bookmarkedByMe?: boolean;
  hashtags?: string[];
  scheduledAt?: string | null;
  viewCount?: number;
  hasReplyImage?: boolean;
  imageUrl?: string | null;
  imageAlt?: string | null;
  linkUrl?: string | null;
  linkTitle?: string | null;
  linkDescription?: string | null;
  linkImage?: string | null;
  quotedPost?: { id: string; content: string; createdAt: string; imageUrl?: string | null; imageAlt?: string | null; author: { id: string; name: string; username: string | null; image: string | null } } | null;
  poll?: { endsAt: string | null; totalVotes: number; myOptionId: string | null; options: Array<{ id: string; label: string; votes: number; percent: number }> } | null;
  repostCount?: number;
  quoteCount?: number;
  repostedByMe?: boolean;
  bookmarkNote?: string | null;
  bookmarkCollectionId?: string | null;
  social?: PostSocialMeta | null;
  parentAuthorId?: string | null;
  isBestReply?: boolean;
  isAskReply?: boolean;
};

// Memoized: feed pages append/re-render often; a card only re-renders
// when its post object or viewer changes (local like/bookmark state is
// internal and unaffected).
type PostCardProps = { post: FeedPost; currentUserId: string; linkToPost?: boolean; className?: string };
type Cover = "none" | "spoiler" | "blur" | "hide";
export const PostCard = memo(function PostCard(props: PostCardProps) {
  const { currentUserId, post } = props;
  const meta = post.social;
  const restricted = isRestrictedPostLabel({ content: post.content, title: meta?.title, contentWarning: meta?.contentWarning });
  // Defense in depth for stale cards; access to restricted posts is enforced
  // server-side. An ordinary spoiler does not imply adult content.
  if (restricted) return null;
  if (meta?.contentWarning) return <WarnedPostCard {...props} />;
  const cover = meta?.spoiler ? "spoiler" : "none";
  return <PostCardView key={JSON.stringify([currentUserId, post.id, post.editedAt, cover])} {...props} cover={cover} />;
});

// Only warned cards subscribe to preferences. All of them share one query per
// viewer, not a request (or an idle observer) per ordinary feed card.
function WarnedPostCard(props: PostCardProps) {
  const { currentUserId, post } = props;
  const prefs = useContentPreferences(currentUserId);
  const cover = prefs.isSuccess && prefs.data?.display === "blur" && prefs.data.canAutoShow === false ? "blur" : "hide";
  // Remount synchronously so another account or warning never inherits open
  // media, an editor, a quote or a history dialog, even for one frame.
  return <PostCardView key={JSON.stringify([currentUserId, post.id, post.editedAt, post.social?.contentWarning, cover])} {...props} cover={cover} />;
}

function PostCardView({ post, currentUserId, linkToPost = true, className, cover }: PostCardProps & { cover: Cover }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { t, tError, language, formatNumber } = useI18n();
  const compactCount = (value: number) => formatCompactNumber(value, language);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.content);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const editEditor = useRichTextEditor({ value: draft, onChange: setDraft, textareaRef: editTextareaRef });
  const editFullscreen = useFullscreen<HTMLFormElement>();
  const article = useRef<HTMLElement>(null);
  const [liked, setLiked] = useState(post.likedByMe);
  const [likeCount, setLikeCount] = useState(post.likeCount);
  const [bookmarked, setBookmarked] = useState(Boolean(post.bookmarkedByMe));
  const [bookmarkNote, setBookmarkNote] = useState(post.bookmarkNote);
  const [reposted, setReposted] = useState(Boolean(post.repostedByMe));
  const [repostCount, setRepostCount] = useState(post.repostCount ?? 0);
  const [pinned, setPinned] = useState(Boolean(post.pinnedAt));
  // Synchronous in-flight guard per action (A23): isPending only flips
  // after a render, so fast double clicks could fire a toggle twice.
  const inFlightRef = useRef(new Set<string>());
  function guardAction(key: string, run: (done: () => void) => void) {
    if (inFlightRef.current.has(key)) return;
    inFlightRef.current.add(key);
    run(() => inFlightRef.current.delete(key));
  }
  const [shareOpen, setShareOpen] = useState(false);
  const shareButtonRef = useRef<HTMLButtonElement>(null);
  const [likersOpen, setLikersOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [coAuthorsOpen, setCoAuthorsOpen] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);
  const deleteTimer = useRef<number | null>(null);
  const deleteCommitted = useRef(false);
  const [revealed, setRevealed] = useState(false);
  const visible = cover === "none" || (cover !== "hide" && revealed);
  const [diffOpen, setDiffOpen] = useState(false);
  const [articleExpanded, setArticleExpanded] = useState(false);
  const [translated, setTranslated] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [read, setRead] = useState(() => isPostRead(post.id));
  const absoluteTime = getTimeFormat() === "absolute";
  const quiet = useQuiet();
  const hideStats = quiet.active && quiet.prefs.quietHideStats;

  // A refresh of one field must not undo another pending reaction, or
  // reset a confirmed count when editing the post or changing its pin.
  useEffect(() => {
    if (inFlightRef.current.has("like")) return;
    setLiked(post.likedByMe);
    setLikeCount(post.likeCount);
  }, [post.id, post.likedByMe, post.likeCount]);
  useEffect(() => {
    if (inFlightRef.current.has("bookmark")) return;
    setBookmarked(Boolean(post.bookmarkedByMe));
    setBookmarkNote(post.bookmarkNote);
  }, [post.id, post.bookmarkedByMe, post.bookmarkNote]);
  useEffect(() => {
    if (inFlightRef.current.has("repost")) return;
    setReposted(Boolean(post.repostedByMe));
    setRepostCount(post.repostCount ?? 0);
  }, [post.id, post.repostedByMe, post.repostCount]);
  useEffect(() => { setPinned(Boolean(post.pinnedAt)); }, [post.id, post.pinnedAt]);
  useEffect(() => {
    if (!editing) setDraft(post.content);
  }, [post.id, post.content, editing]);

  function sameViewer() {
    const viewer = cachedViewer(queryClient);
    return viewer === undefined || viewer === currentUserId;
  }
  function reactionError(error: unknown) {
    if (sameViewer()) toast.error(tError(error));
  }

  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };

  const likeMutation = useMutation(
    trpc.post.toggleLike.mutationOptions({
      onSuccess: () => {
        if (!sameViewer()) return;
        refreshPostReaction(queryClient, currentUserId, post, "like", !!article.current);
      },
      onError: reactionError,
    }),
  );

  const bookmarkMutation = useMutation(
    trpc.post.toggleBookmark.mutationOptions({
      onSuccess: result => {
        if (!sameViewer()) return;
        toast.success(result.bookmarked ? t("post.saved") : t("post.removedBookmarks"), {
          id: `bookmark-${post.id}`,
          position: "bottom-center",
          duration: 1800,
        });
        refreshPostReaction(queryClient, currentUserId, post, "bookmark", !!article.current);
      },
      onError: reactionError,
    }),
  );

  const pinMutation = useMutation(
    trpc.post.togglePin.mutationOptions({
      onSuccess: async (result) => {
        setPinned(result.pinned);
        toast.success(result.pinned ? t("post.pinnedToast") : t("post.unpinnedToast"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const updateMutation = useMutation(
    trpc.post.update.mutationOptions({
      onSuccess: async () => {
        toast.success(t("post.updated"));
        setEditing(false);
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const deleteMutation = useMutation(
    trpc.post.delete.mutationOptions({
      onSuccess: async () => {
        setConfirmingDelete(false);
        await invalidate();
      },
      onError: (error) => {
        toast.error(tError(error));
        setConfirmingDelete(false);
        setPendingDelete(false);
      },
    }),
  );

  function commitDelete() {
    if (deleteCommitted.current) return;
    deleteCommitted.current = true;
    if (deleteTimer.current !== null) window.clearTimeout(deleteTimer.current);
    deleteTimer.current = null;
    deleteMutation.mutate({ id: post.id });
  }

  function requestDelete() {
    setConfirmingDelete(false);
    setPendingDelete(true);
    deleteCommitted.current = false;
    deleteTimer.current = window.setTimeout(commitDelete, 8000);
    undoToast({
      message: t("post.deleted"),
      undoLabel: t("design.undo"),
      onUndo: () => {
        if (deleteTimer.current !== null) window.clearTimeout(deleteTimer.current);
        deleteTimer.current = null;
        deleteCommitted.current = true;
        setPendingDelete(false);
      },
    });
  }

  // Navigating away during the undo window commits the delete instead
  // of silently keeping a post the user believes is gone.
  useEffect(() => {
    return () => {
      if (deleteTimer.current !== null && !deleteCommitted.current) {
        window.clearTimeout(deleteTimer.current);
        void trpcClient.post.delete.mutate({ id: post.id }).catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id]);

  const repostMutation = useMutation(trpc.post.toggleRepost.mutationOptions({
    onSuccess: result => {
      if (!sameViewer()) return;
      toast.success(result.reposted ? t("post.reposted") : t("post.repostRemoved"));
      refreshPostReaction(queryClient, currentUserId, post, "repost", !!article.current);
    },
    onError: reactionError,
  }));
  // React Query batches observer notifications. Apply the receipt after
  // prop synchronization so it wins if a pre-write snapshot and the
  // acknowledgement are delivered to React in the very same render.
  useEffect(() => {
    if (!likeMutation.data) return;
    setLiked(likeMutation.data.liked);
    setLikeCount(likeMutation.data.likeCount);
  }, [likeMutation.data]);
  useEffect(() => {
    if (!bookmarkMutation.data) return;
    setBookmarked(bookmarkMutation.data.bookmarked);
    if (!bookmarkMutation.data.bookmarked) setBookmarkNote(null);
  }, [bookmarkMutation.data]);
  useEffect(() => {
    if (!repostMutation.data) return;
    setReposted(repostMutation.data.reposted);
    setRepostCount(repostMutation.data.repostCount);
  }, [repostMutation.data]);
  const hideMutation = useMutation(trpc.post.hide.mutationOptions({ onSuccess: () => { undoToast({ message: t("post.hiddenToast"), undoLabel: t("design.undo"), onUndo: () => unhideMutation.mutate({ id: post.id }) }); }, onError: (e) => toast.error(tError(e)) }));
  const publishNowMutation = useMutation(trpc.post.publishNow.mutationOptions({ onSuccess: async () => { toast.success(t("post.publishedNow")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const cancelScheduledMutation = useMutation(trpc.post.cancelScheduled.mutationOptions({ onSuccess: async () => { toast.success(t("post.scheduledCancelled")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const unhideMutation = useMutation(trpc.post.unhide.mutationOptions({ onSuccess: async () => { setHidden(false); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const social = post.social ?? null;
  const displayedContent = translated && !showOriginal ? translated : post.content;
  const gameChallenge = useMemo(() => visible && !editing && social?.kind !== "article" && typeof window !== "undefined"
    ? findGameChallenge(post.content, window.location.origin) : null,
  [visible, editing, social?.kind, post.content]);
  const showPostText = !gameChallenge || displayedContent.trim() !== gameChallenge.href;
  const mediaPost = gameChallenge && post.linkUrl === gameChallenge.href ? { ...post, linkUrl: null } : post;
  const publicShare = post.author.isPrivate === false && !post.parentId && !post.scheduledAt &&
    social?.visibility === "public" && !social.spoiler && !social.contentWarning;
  const translationStatus = useQuery(trpc.social.translationStatus.queryOptions());
  const translateMutation = useMutation(
    trpc.social.translatePost.mutationOptions({
      onSuccess: (result) => {
        if (result.translated) {
          setTranslated(result.translated);
          setShowOriginal(false);
        }
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const closeDiscussionMutation = useMutation(
    trpc.social.setDiscussionClosed.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.meta.discussionClosed ? t("social.discussionClosedToast") : t("social.discussionOpenedToast"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const bestReplyMutation = useMutation(
    trpc.social.pinBestReply.mutationOptions({
      onSuccess: async () => {
        toast.success(post.isAskReply ? t("askFeed.saved") : t("social.bestReplySaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const replyAction = post.parentId ? t("post.replyInThread") : t("post.replyToBy", { name: post.author.name });
  const repostAction = reposted ? t("post.undoRepost") : t("post.repost");
  const authorHandle = post.author.username ? `@${post.author.username}` : null;
  const isOwnPost = post.author.id === currentUserId;
  const remaining = 280 - draft.length;


  const actionClass =
    "min-h-11 min-w-11 gap-1.5 rounded-xl px-2 text-[13px] font-semibold tabular-nums transition-colors duration-150 motion-reduce:transition-none";
  const accentAction = "text-muted-foreground hover:bg-primary/10 hover:text-primary-text";
  const menuItemClass = "min-h-11 cursor-pointer text-sm";

  function openPostFromCard(event: ReactMouseEvent<HTMLElement>) {
    if (!linkToPost || editing) return;
    const target = event.target as HTMLElement;
    if (target.closest("a, button, input, textarea, select, [role='menu'], [role='dialog']")) return;
    if (window.getSelection()?.toString()) return;
    setRead(true);
    markPostRead(post.id);
    void navigate({ to: "/posts/$postId", params: { postId: post.id } });
  }

  if (pendingDelete) return null;

  // "Hide from feed" must actually hide: previously the full post
  // stayed visible with only a banner appended below it.
  if (hidden) {
    return (
      <article
        data-post-card={post.id}
        tabIndex={-1}
        className={cn(
          "post-card flex min-w-0 flex-wrap items-center gap-3 rounded-[14px] border border-border bg-card px-4 py-3.5 text-sm text-muted-foreground shadow-(--shadow-card) outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5",
          className,
        )}
      >
        <span>{t("post.hidden")}</span>
        <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full px-3 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text" disabled={unhideMutation.isPending} onClick={() => unhideMutation.mutate({ id: post.id })}>{t("post.undo")}</Button>
      </article>
    );
  }

  return (
    <article
      ref={article}
      data-post-card={post.id}
      data-read={read || undefined}
      tabIndex={-1}
      className={cn(
        "post-card flex min-w-0 flex-wrap gap-3 rounded-[14px] border border-border bg-card px-4 py-3.5 text-card-foreground shadow-(--shadow-card) outline-none transition-colors duration-150 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring sm:px-5",
        linkToPost && !editing && "cursor-pointer",
        className,
      )}
      aria-labelledby={`post-${post.id}-author`}
      onClick={openPostFromCard}
    >
      <Link
        to="/users/$userId"
        params={{ userId: post.author.id }}
        className="h-fit shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label={t("common.viewProfile", { name: post.author.name })}
      >
        <UserAvatar name={post.author.name} image={post.author.image} className="size-10 text-sm" />
      </Link>

      <div className="min-w-0 flex-1">
        {pinned && (
          <p className="mb-1 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
            <Pin className="size-3.5" aria-hidden="true" />
            {t("common.pinned")}
          </p>
        )}
        <div className="flex items-start gap-1">
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <ProfileHoverCard userId={post.author.id} name={post.author.name}>
              <Link
                id={`post-${post.id}-author`}
                to="/users/$userId"
                params={{ userId: post.author.id }}
                className="min-w-0 rounded-sm text-[15px] leading-5 font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {post.author.name}
              </Link>
            </ProfileHoverCard>
            {authorHandle && (
              <span className="text-[13px] leading-5 break-all text-muted-foreground">{authorHandle}</span>
            )}
            <span aria-hidden="true" className="text-[13px] leading-5 text-muted-foreground">
              &middot;
            </span>
            {/* Explicit link to the post: the card-wide click is a mouse
                convenience only, keyboard/screen-reader users need a
                real interactive element (A27 nested-interactive). */}
            {linkToPost ? (
              <Link
                to="/posts/$postId"
                params={{ postId: post.id }}
                aria-label={t("post.viewPostBy", { name: post.author.name })}
                className="-my-3 inline-flex min-h-11 items-center rounded-sm text-[13px] leading-5 whitespace-nowrap text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <time dateTime={post.createdAt} title={formatDateTime(post.createdAt, language)}>
                  {absoluteTime ? formatShortDateTime(post.createdAt, language) : formatRelativeTime(post.createdAt, language)}
                </time>
              </Link>
            ) : (
              <time
                dateTime={post.createdAt}
                className="text-[13px] leading-5 whitespace-nowrap text-muted-foreground"
                title={formatDateTime(post.createdAt, language)}
              >
                {absoluteTime ? formatShortDateTime(post.createdAt, language) : formatRelativeTime(post.createdAt, language)}
              </time>
            )}
            {post.editedAt && (
              <span
                className="text-[13px] text-muted-foreground"
                title={t("common.editedAt", { date: formatDateTime(post.editedAt, language) })}
              >
                {t("common.edited")}
              </span>
            )}
            {!hideStats && (
              <span className="inline-flex items-center gap-1 text-[12px] tabular-nums text-muted-foreground" title={t("count.views", { count: displayViewCount(post.viewCount) })}>
                <Eye className="size-3.5" aria-hidden="true" />
                <span aria-hidden="true">{compactCount(displayViewCount(post.viewCount))}</span>
                <span className="sr-only">{t("count.views", { count: displayViewCount(post.viewCount) })}</span>
              </span>
            )}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn(actionClass, accentAction, "-my-2 shrink-0")}
                  aria-label={t("post.moreActions")}
                  title={t("post.moreActions")}
                />
              }
            >
              <MoreHorizontal className="size-[19px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="max-h-[min(70dvh,var(--available-height))] w-60 overflow-y-auto">
              {/* Grouped (A16): content actions / manage / hide-report-
                  delete, separated so destructive items never sit next
                  to everyday ones. Positioning (flip/shift + viewport
                  padding) comes from the shared overlay system. */}
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("post.menuContent")}</DropdownMenuLabel>
                {linkToPost && (
                  <DropdownMenuItem
                    className={menuItemClass}
                    onClick={() => { setRead(true); markPostRead(post.id); void navigate({ to: "/posts/$postId", params: { postId: post.id } }); }}
                  >
                    <Eye className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("common.openPost")}
                  </DropdownMenuItem>
                )}
                {visible && translationStatus.data?.configured && (
                  <DropdownMenuItem
                    className={menuItemClass}
                    disabled={translateMutation.isPending}
                    onClick={() =>
                      guardAction("translate", (done) =>
                        translateMutation.mutate({ postId: post.id, target: language }, { onSettled: done }),
                      )
                    }
                  >
                    <Languages className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("social.translatePost")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem className={menuItemClass} onClick={() => setLikersOpen(true)}>
                  <Users className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                  {t("post.whoLiked")}
                </DropdownMenuItem>
                {visible && isOwnPost && !post.scheduledAt && post.editedAt && (
                  <DropdownMenuItem className={menuItemClass} onClick={() => setHistoryOpen(true)}>
                    <History className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("post.editHistory")}
                  </DropdownMenuItem>
                )}
                {visible && isOwnPost && !post.scheduledAt && post.editedAt && (
                  <DropdownMenuItem className={menuItemClass} onClick={() => setDiffOpen(true)}>
                    <History className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("social.editDiff")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem className={menuItemClass} onClick={() => setCoAuthorsOpen(true)}>
                  <Users className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                  {t("extras.coAuthorsTitle")}
                </DropdownMenuItem>
                {visible && <DropdownMenuItem className={menuItemClass} onClick={() => downloadPostCard(post)}>
                  <Download className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                  {t("post.downloadCard")}
                </DropdownMenuItem>}
              </DropdownMenuGroup>
              {(isOwnPost || (post.parentId && post.parentAuthorId === currentUserId)) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t("post.menuManage")}</DropdownMenuLabel>
                    {visible && isOwnPost && !editing && (
                      <DropdownMenuItem className={menuItemClass} onClick={() => setEditing(true)}>
                        <Pencil className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                        {t("post.editPost")}
                      </DropdownMenuItem>
                    )}
                    {isOwnPost && !post.parentId && (
                      <DropdownMenuCheckboxItem
                        className={menuItemClass}
                        checked={pinned}
                        disabled={pinMutation.isPending}
                        onCheckedChange={() =>
                          guardAction("pin", (done) => {
                            const prev = pinned;
                            setPinned(!prev);
                            pinMutation.mutate(
                              { id: post.id },
                              { onError: () => setPinned(prev), onSettled: done },
                            );
                          })
                        }
                      >
                        <Pin className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                        {pinned ? t("post.unpinPost") : t("post.pinToProfile")}
                      </DropdownMenuCheckboxItem>
                    )}
                    {isOwnPost && !post.parentId && (
                      <DropdownMenuCheckboxItem
                        className={menuItemClass}
                        checked={Boolean(social?.discussionClosed)}
                        disabled={closeDiscussionMutation.isPending}
                        onCheckedChange={() =>
                          guardAction("discussion", (done) =>
                            closeDiscussionMutation.mutate(
                              { postId: post.id, closed: !social?.discussionClosed },
                              { onSettled: done },
                            ),
                          )
                        }
                      >
                        <MessageSquareOff className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                        {social?.discussionClosed ? t("social.discussionOpen") : t("social.discussionClose")}
                      </DropdownMenuCheckboxItem>
                    )}
                    {post.parentId && !post.isAskReply && post.parentAuthorId === currentUserId && (
                      <DropdownMenuCheckboxItem
                        className={menuItemClass}
                        checked={Boolean(post.isBestReply)}
                        disabled={bestReplyMutation.isPending}
                        onCheckedChange={() =>
                          guardAction("bestReply", (done) =>
                            bestReplyMutation.mutate(
                              { postId: post.parentId!, replyId: post.isBestReply ? null : post.id },
                              { onSettled: done },
                            ),
                          )
                        }
                      >
                        <Trophy className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                        {post.isBestReply ? t("social.bestReplyUnpin") : t("social.bestReplyPin")}
                      </DropdownMenuCheckboxItem>
                    )}
                  </DropdownMenuGroup>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("post.menuDanger")}</DropdownMenuLabel>
                {!isOwnPost && (
                  <DropdownMenuItem
                    className={menuItemClass}
                    disabled={hideMutation.isPending}
                    onClick={() =>
                      guardAction("hide", (done) => {
                        setHidden(true);
                        hideMutation.mutate(
                          { id: post.id },
                          { onError: () => setHidden(false), onSettled: done },
                        );
                      })
                    }
                  >
                    <EyeOff className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("post.hideFromFeed")}
                  </DropdownMenuItem>
                )}
                {!isOwnPost && (
                  <DropdownMenuItem className={menuItemClass} variant="destructive" onClick={() => setReportOpen(true)}>
                    <Flag className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("post.reportPost")}
                  </DropdownMenuItem>
                )}
                {isOwnPost && !editing && (
                  <DropdownMenuItem className={menuItemClass} variant="destructive" onClick={() => setConfirmingDelete(true)}>
                    <Trash2 className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("post.deletePost")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {editing && visible ? (
          <form
            ref={editFullscreen.ref}
            className={`mt-2 ${editFullscreen.className} ${editFullscreen.isFullscreen ? "overflow-y-auto bg-card p-4 sm:p-6 [&>*]:mx-auto [&>*]:w-full [&>*]:max-w-[720px]" : ""}`}
            onSubmit={(event) => {
              event.preventDefault();
              if (draft.trim() && draft.length <= 280) {
                guardAction("update", (done) =>
                  updateMutation.mutate({ id: post.id, content: draft.trim() }, { onSettled: done }),
                );
              }
            }}
          >
            {editFullscreen.isFullscreen && (
              <div className="mb-1 flex justify-end">
                <button
                  type="button"
                  aria-label={t("format.exitFullscreen")}
                  title={t("format.exitFullscreen")}
                  onClick={() => void editFullscreen.exit()}
                  className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
              </div>
            )}
            <label htmlFor={`edit-post-${post.id}`} className="sr-only">
              {t("post.editPost")}
            </label>
            <textarea
              id={`edit-post-${post.id}`}
              value={draft}
              autoFocus
              rows={3}
              maxLength={280}
              ref={editTextareaRef}
              onChange={(event) => editEditor.onValueChange(event.target.value)}
              onKeyDown={(event) => editEditor.handleKeyDown(event)}
              className="min-h-20 w-full resize-none rounded-[12px] border border-border bg-card px-3 py-2 text-[15px] leading-[1.45] font-normal text-foreground outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            <RichTextToolbar
              editor={editEditor}
              className="-ml-2 mt-1"
              fullscreen={{ isFullscreen: editFullscreen.isFullscreen, onToggle: () => void editFullscreen.toggle() }}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="mr-auto text-[13px] tabular-nums text-muted-foreground">
                <span aria-hidden="true" className={remaining <= 20 ? "font-semibold text-destructive" : undefined}>{formatNumber(draft.length)}/{formatNumber(280)}</span>
                <span className="sr-only" aria-live="polite">{t("count.charactersLeft", { count: remaining })}</span>
              </span>
              <Button type="submit" size="sm" className="min-h-11 rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90 disabled:border-transparent disabled:bg-primary/50 disabled:text-primary-foreground" disabled={!draft.trim() || updateMutation.isPending}>
                {updateMutation.isPending ? t("common.saving") : t("common.save")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 rounded-full px-4 font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => {
                  setDraft(post.content);
                  setEditing(false);
                }}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <>
          {(social?.visibility && social.visibility !== "public") || social?.kind === "thread" || social?.kind === "article" || post.isBestReply || social?.discussionClosed ? (
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium text-muted-foreground">
              {social?.visibility && social.visibility !== "public" && (
                <span className="inline-flex items-center gap-1">
                  <Lock className="size-3.5" aria-hidden="true" />
                  {t(`social.visibilityBadge.${social.visibility}` as never)}
                </span>
              )}
              {social?.kind === "thread" && social.threadPosition && (
                <span>{t("social.threadPosition", { position: formatNumber(social.threadPosition), total: formatNumber(social.threadTotal ?? social.threadPosition) })}</span>
              )}
              {visible && social?.kind === "article" && <span>{t("social.readingTime", { count: readingTimeMinutes(post.content) })}</span>}
              {post.isBestReply && (
                <span className="inline-flex items-center gap-1 text-primary-text">
                  <Trophy className="size-3.5" aria-hidden="true" /> {post.isAskReply ? t("askFeed.helpful") : t("social.bestReply")}
                </span>
              )}
              {social?.discussionClosed && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquareOff className="size-3.5" aria-hidden="true" /> {t("social.discussionClosed")}
                </span>
              )}
            </p>
          ) : null}
          {cover !== "none" && (
            <div className={cn("relative isolate mt-3 overflow-hidden rounded-xl border p-4", cover === "hide" ? "border-slate-800 bg-slate-950 text-white" : "border-border bg-muted text-foreground")}>
              {cover === "blur" && <span aria-hidden="true" className="pointer-events-none absolute -end-3 -top-5 -z-10 size-28 rounded-full bg-primary/15 blur-xl" />}
              <p className="flex items-center gap-2 text-sm font-medium">
                <EyeOff className="size-4 shrink-0" aria-hidden="true" />
                {cover === "hide" ? warningLabels(language).hidden : social?.contentWarning ? t("social.contentWarningLabel", { warning: social.contentWarning }) : t("social.spoilerLabel")}
              </p>
              {cover !== "hide" && <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11 rounded-full border-border bg-card px-4 font-medium hover:bg-muted" aria-expanded={revealed} onClick={() => setRevealed(v => !v)}>
                <Eye className="size-4" aria-hidden="true" /> {revealed ? t("common.close") : t("social.revealContent")}
              </Button>}
            </div>
          )}
          {visible && (
            <>
              {social?.kind === "article" ? (
                <div className="mt-1.5">
                  {social.title && <h3 className="mb-2 text-[17px] leading-6 font-semibold tracking-[-0.01em] break-words">{social.title}</h3>}
                  <div className={articleExpanded ? "text-[15px] leading-[1.45] font-normal" : "line-clamp-[12] text-[15px] leading-[1.45] font-normal"}>
                    <MarkdownLite source={displayedContent} />
                  </div>
                  {post.content.length > 900 && (
                    <Button type="button" size="sm" variant="ghost" className="mt-1 min-h-11 rounded-full px-3 font-medium text-primary-text hover:bg-primary/10 hover:text-primary-text" aria-expanded={articleExpanded} onClick={() => setArticleExpanded((v) => !v)}>
                      {articleExpanded ? t("social.articleCollapse") : t("social.articleExpand")}
                    </Button>
                  )}
                </div>
              ) : showPostText && (
                <div className="mt-0.5 text-[15px] leading-[1.45] font-normal break-words text-foreground">
                  <RichText content={displayedContent} />
                </div>
              )}
              {gameChallenge && <PostGameChallenge game={gameChallenge.game} />}
              {translated && (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                  {t("social.translatedNote")}
                  <button type="button" className="min-h-11 cursor-pointer font-medium text-primary-text underline-offset-4 hover:underline" onClick={() => setShowOriginal((v) => !v)}>
                    {showOriginal ? t("social.showTranslation") : t("social.showOriginal")}
                  </button>
                </p>
              )}
              {social?.gallery && social.gallery.length > 0 ? (
                <ul className={`mt-3 grid gap-2 ${social.gallery.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                  {social.gallery.map((url, index) => (
                    <li key={`${url}-${index}`}>
                      <img src={url} alt={index === 0 ? (post.imageAlt ?? "") : ""} className={`w-full rounded-[14px] border border-border object-cover ${social.gallery?.length === 1 ? "aspect-[16/10] max-h-80" : "aspect-square"}`} loading="lazy" decoding="async" />
                    </li>
                  ))}
                </ul>
              ) : (
                <PostMedia post={mediaPost} />
              )}
              {post.parentId && post.hasReplyImage && (
                <ReplyImage key={JSON.stringify([currentUserId, post.id])} id={post.id} viewerId={currentUserId} />
              )}
              {post.quotedPost && <QuotedPost post={post.quotedPost} />}
              <PollView post={post} />
            </>
          )}
          {post.isAskReply && post.parentId && post.parentAuthorId === currentUserId &&
            (!isOwnPost || post.isBestReply) && visible && (
            <button type="button" disabled={bestReplyMutation.isPending}
              className="mt-1 inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold text-primary-text hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              onClick={() => guardAction("bestReply", done =>
                bestReplyMutation.mutate(
                  { postId: post.parentId!, replyId: post.isBestReply ? null : post.id },
                  { onSettled: done },
                ),
              )}>
              <Trophy aria-hidden="true" className="size-4 shrink-0" />
              {post.isBestReply ? t("askFeed.reopen") : t("askFeed.mark")}
            </button>
          )}
          {post.scheduledAt && <div className="mt-2 flex flex-wrap items-center gap-2"><p className="text-[13px] font-medium text-primary-text">{t("post.scheduledFor", { date: formatDateTime(post.scheduledAt, language) })}</p>{isOwnPost && <><Button type="button" size="sm" className="min-h-11 rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90" disabled={publishNowMutation.isPending} onClick={() => guardAction("publishNow", (done) => publishNowMutation.mutate({ id: post.id }, { onSettled: done }))}>{t("post.publishNow")}</Button><Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full border-border bg-card px-4 font-medium hover:bg-muted" disabled={cancelScheduledMutation.isPending} onClick={() => guardAction("cancelScheduled", (done) => cancelScheduledMutation.mutate({ id: post.id }, { onSettled: done }))}>{t("post.cancelScheduled")}</Button></>}</div>}
          {bookmarked && bookmarkNote && <p className="mt-2 rounded-[12px] bg-muted/60 px-3 py-2 text-[13px] text-muted-foreground">{t("post.yourNote")} <RichText content={bookmarkNote} mode="snippet" /></p>}
          </>
        )}

        {confirmingDelete && (
          <div className="mt-1 flex flex-wrap items-center gap-1" role="group" aria-label={t("post.confirmDeleting")}>
            <span className="px-1 text-[13px] text-muted-foreground">{t("post.deleteQuestion")}</span>
            <Button type="button" variant="destructive" size="xs" className="min-h-11 rounded-[10px] px-3 font-medium" disabled={deleteMutation.isPending} aria-label={t("post.confirmDelete")} onClick={requestDelete}>
              {deleteMutation.isPending ? t("common.deleting") : t("common.delete")}
            </Button>
            <Button type="button" variant="ghost" size="xs" className="min-h-11 rounded-[10px] px-3 font-medium text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setConfirmingDelete(false)}>
              {t("common.cancel")}
            </Button>
          </div>
        )}
      </div>
      <div className="post-action-rail min-w-0 basis-full border-t border-border pt-1.5" data-post-actions="">
        <div className="post-action-layout">
          <div className="post-response-tools">
            <Link
              to="/posts/$postId"
              params={{ postId: post.parentId ?? post.id }}
              className="post-conversation-link inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-muted/60 px-2 text-[13px] font-semibold tabular-nums text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary-text focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring motion-reduce:transition-none"
              aria-label={replyAction}
              aria-description={hideStats ? undefined : t("count.replies", { count: post.replyCount })}
              title={replyAction}
              onClick={() => { setRead(true); markPostRead(post.id); }}
            >
              <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5.5 4.5h12A3.5 3.5 0 0 1 21 8v6a3.5 3.5 0 0 1-3.5 3.5H10L4 21v-4.1A3.5 3.5 0 0 1 2 13.7V8a3.5 3.5 0 0 1 3.5-3.5Z" />
                <path d="M7 9h9m-9 4h5" />
              </svg>
              <span className="post-conversation-label">{t("composer.reply")}</span>
              {!hideStats && post.replyCount > 0 && <span className="post-response-count">{compactCount(post.replyCount)}</span>}
            </Link>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn(actionClass, reposted ? "text-primary-text hover:bg-primary/10 hover:text-primary-text" : accentAction)}
                    aria-pressed={reposted}
                    aria-label={repostAction}
                    title={repostAction}
                    disabled={repostMutation.isPending}
                  />
                }
              >
                <Repeat2 className="post-repost-icon size-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
                {!hideStats && <span className={repostCount > 0 ? "tabular-nums" : "sr-only"}>{compactCount(clampCount(repostCount))}</span>}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-52">
                <DropdownMenuCheckboxItem
                  className={menuItemClass}
                  checked={reposted}
                  disabled={repostMutation.isPending}
                  onCheckedChange={() =>
                    guardAction("repost", (done) => {
                      const prevReposted = reposted;
                      const prevCount = repostCount;
                      setReposted(!prevReposted);
                      setRepostCount(clampCount(prevCount + (prevReposted ? -1 : 1)));
                      repostMutation.mutate(
                        { id: post.id, reposted: !prevReposted },
                        {
                          onError: () => { setReposted(prevReposted); setRepostCount(prevCount); },
                          onSettled: done,
                        },
                      );
                    })
                  }
                >
                  <Repeat2 className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                  {repostAction}
                </DropdownMenuCheckboxItem>
                {visible && (isOwnPost || social?.quotePolicy !== "nobody") && (
                  <DropdownMenuItem className={menuItemClass} onClick={() => setQuoting((v) => !v)}>
                    <Quote className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    {t("post.quote")}
                    {!hideStats && Boolean(post.quoteCount) && (
                      <span className="ml-auto text-[13px] tabular-nums text-muted-foreground">{compactCount(post.quoteCount ?? 0)}</span>
                    )}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            <PostActionButton
              action="like"
              type="button"
              variant="ghost"
              size="sm"
              className={cn(actionClass, liked ? "text-destructive hover:bg-destructive/10 hover:text-destructive" : "text-muted-foreground hover:bg-destructive/10 hover:text-destructive")}
              aria-pressed={liked}
              aria-description={hideStats ? undefined : t("count.likes", { count: clampCount(likeCount) })}
              aria-label={liked ? t("post.unlikeBy", { name: post.author.name }) : t("post.likeBy", { name: post.author.name })}
              title={liked ? t("post.unlikeBy", { name: post.author.name }) : t("post.likeBy", { name: post.author.name })}
              disabled={likeMutation.isPending}
              onClick={() =>
                guardAction("like", (done) => {
                  const prevLiked = liked;
                  const prevCount = likeCount;
                  setLiked(!prevLiked);
                  setLikeCount(clampCount(prevCount + (prevLiked ? -1 : 1)));
                  likeMutation.mutate(
                    { id: post.id },
                    {
                      onError: () => { setLiked(prevLiked); setLikeCount(prevCount); },
                      onSettled: done,
                    },
                  );
                })
              }
            >
              {!hideStats && <span className={likeCount > 0 ? "tabular-nums" : "sr-only"}>{compactCount(clampCount(likeCount))}</span>}
            </PostActionButton>
          </div>
          <div className="post-library-tools">
            <PostActionButton
              action="bookmark"
              type="button"
              variant="ghost"
              size="sm"
              className={cn(actionClass, bookmarked ? "text-primary-text hover:bg-primary/10 hover:text-primary-text" : accentAction)}
              aria-pressed={bookmarked}
              aria-label={bookmarked ? t("post.removeBookmark") : t("post.bookmarkPost")}
              title={bookmarked ? t("post.removeBookmark") : t("post.bookmarkPost")}
              disabled={bookmarkMutation.isPending}
              onClick={() =>
                guardAction("bookmark", (done) => {
                  const prev = bookmarked;
                  setBookmarked(!prev);
                  bookmarkMutation.mutate(
                    { id: post.id },
                    { onError: () => setBookmarked(prev), onSettled: done },
                  );
                })
              }
            />

            <Button
              ref={shareButtonRef}
              type="button"
              variant="ghost"
              size="sm"
              className={cn(actionClass, accentAction)}
              aria-label={t("post.sharePost")}
              aria-haspopup="dialog"
              aria-expanded={shareOpen}
              title={t("post.sharePost")}
              onClick={() => setShareOpen((value) => !value)}
            >
              <Share2 className="size-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
      {visible && quoting && <div className="mt-2 min-w-0 basis-full"><PostComposer currentUser={{ id: currentUserId, name: t("common.you") }} quotedPost={post} placeholder={t("post.addComment")} autoFocus onPosted={() => setQuoting(false)} /></div>}
      <LikersDialog post={post} open={likersOpen} onClose={() => setLikersOpen(false)} />
      {visible && isOwnPost && !post.scheduledAt && (
        <>
          <EditHistoryDialog post={post} open={historyOpen} onClose={() => setHistoryOpen(false)} />
          <EditDiffDialog postId={post.id} open={diffOpen} onClose={() => setDiffOpen(false)} />
        </>
      )}
      <ReportDialog post={post} open={reportOpen} onClose={() => setReportOpen(false)} />
      <CoAuthorsDialog postId={post.id} isOwnPost={isOwnPost} open={coAuthorsOpen} onClose={() => setCoAuthorsOpen(false)} />
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        heading={t("post.sharePost")}
        text={publicShare ? post.content : ""}
        shareUrl={
          publicShare
            ? postShareUrl(post.id)
            : `${window.location.origin}/posts/${encodeURIComponent(post.id)}`
        }
        postId={post.id}
        embedUrl={(theme) => postEmbedUrl(post.id, theme)}
        anchorRef={shareButtonRef}
        isPublic={publicShare}
        onShareViaMessage={() => void navigate({ to: "/messages" })}
      />
    </article>
  );
}
