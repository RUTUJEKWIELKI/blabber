import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bookmark, Download, Eye, EyeOff, Flag, Heart, History, Languages, Lock, MessageCircle, MessageSquareOff, Pencil, Pin, Quote, Repeat2, Share2, Trash2, Trophy, Users } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { formatDateTime, formatRelativeTime, formatShortDateTime } from "@/lib/format";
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
import { undoToast } from "./undo-toast";
import { EditHistoryDialog, LikersDialog, PollView, PostMedia, QuotedPost, ReportDialog, downloadPostCard } from "./post-extras";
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
  };
  likeCount: number;
  replyCount: number;
  likedByMe: boolean;
  bookmarkedByMe?: boolean;
  hashtags?: string[];
  scheduledAt?: string | null;
  viewCount?: number;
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
};

// Memoized: feed pages append/re-render often; a card only re-renders
// when its post object or viewer changes (local like/bookmark state is
// internal and unaffected).
export const PostCard = memo(function PostCard({
  post,
  currentUserId,
  linkToPost = true,
  className,
}: {
  post: FeedPost;
  currentUserId: string;
  linkToPost?: boolean;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const { t, tError, language, formatNumber } = useI18n();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.content);
  const [liked, setLiked] = useState(post.likedByMe);
  const [likeCount, setLikeCount] = useState(post.likeCount);
  const [bookmarked, setBookmarked] = useState(Boolean(post.bookmarkedByMe));
  const [shareOpen, setShareOpen] = useState(false);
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
  const [diffOpen, setDiffOpen] = useState(false);
  const [articleExpanded, setArticleExpanded] = useState(false);
  const [translated, setTranslated] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [read, setRead] = useState(() => isPostRead(post.id));
  const absoluteTime = getTimeFormat() === "absolute";
  const quiet = useQuiet();
  const hideStats = quiet.active && quiet.prefs.quietHideStats;

  useEffect(() => {
    setLiked(post.likedByMe);
    setLikeCount(post.likeCount);
    setBookmarked(Boolean(post.bookmarkedByMe));
    if (!editing) setDraft(post.content);
  }, [post.likedByMe, post.likeCount, post.bookmarkedByMe, post.content, editing]);

  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };

  const likeMutation = useMutation(
    trpc.post.toggleLike.mutationOptions({
      onSuccess: invalidate,
      onError: (error) => {
        setLiked(post.likedByMe);
        setLikeCount(post.likeCount);
        toast.error(tError(error));
      },
    }),
  );

  const bookmarkMutation = useMutation(
    trpc.post.toggleBookmark.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.bookmarked ? t("post.savedBookmarks") : t("post.removedBookmarks"));
        await invalidate();
      },
      onError: (error) => {
        setBookmarked(Boolean(post.bookmarkedByMe));
        toast.error(tError(error));
      },
    }),
  );

  const pinMutation = useMutation(
    trpc.post.togglePin.mutationOptions({
      onSuccess: async (result) => {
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

  const repostMutation = useMutation(trpc.post.toggleRepost.mutationOptions({ onSuccess: async (r) => { toast.success(r.reposted ? t("post.reposted") : t("post.repostRemoved")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const hideMutation = useMutation(trpc.post.hide.mutationOptions({ onSuccess: () => { setHidden(true); undoToast({ message: t("post.hiddenToast"), undoLabel: t("design.undo"), onUndo: () => unhideMutation.mutate({ id: post.id }) }); }, onError: (e) => toast.error(tError(e)) }));
  const publishNowMutation = useMutation(trpc.post.publishNow.mutationOptions({ onSuccess: async () => { toast.success(t("post.publishedNow")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const cancelScheduledMutation = useMutation(trpc.post.cancelScheduled.mutationOptions({ onSuccess: async () => { toast.success(t("post.scheduledCancelled")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const unhideMutation = useMutation(trpc.post.unhide.mutationOptions({ onSuccess: async () => { setHidden(false); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const social = post.social ?? null;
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
        toast.success(t("social.bestReplySaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const authorHandle = post.author.username ? `@${post.author.username}` : null;
  const isOwnPost = post.author.id === currentUserId;
  const remaining = 280 - draft.length;


  const actionClass =
    "min-h-11 gap-1 rounded-full px-2 text-[13px] font-medium tabular-nums transition-colors";
  const accentAction = "text-muted-foreground hover:bg-primary/10 hover:text-primary";

  if (pendingDelete) return null;

  return (
    <article
      data-post-card={post.id}
      data-read={read || undefined}
      tabIndex={-1}
      className={cn(
        "post-card flex min-w-0 flex-wrap gap-3 rounded-[16px] border border-border bg-card px-4 py-4 text-card-foreground shadow-[0_2px_6px_rgba(16,24,40,0.035)] outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring sm:px-5",
        className,
      )}
      aria-labelledby={`post-${post.id}-author`}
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
        {post.pinnedAt && (
          <p className="mb-1 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
            <Pin className="size-3.5" aria-hidden="true" />
            {t("common.pinned")}
          </p>
        )}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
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
          <time
            dateTime={post.createdAt}
            className="text-[13px] leading-5 whitespace-nowrap text-muted-foreground"
            title={formatDateTime(post.createdAt, language)}
          >
            {absoluteTime ? formatShortDateTime(post.createdAt, language) : formatRelativeTime(post.createdAt, language)}
          </time>
          {post.editedAt && (
            <span
              className="text-[13px] text-muted-foreground"
              title={t("common.editedAt", { date: formatDateTime(post.editedAt, language) })}
            >
              {t("common.edited")}
            </span>
          )}
        </div>

        {editing ? (
          <form
            className="mt-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (draft.trim() && draft.length <= 280) {
                updateMutation.mutate({ id: post.id, content: draft.trim() });
              }
            }}
          >
            <label htmlFor={`edit-post-${post.id}`} className="sr-only">
              {t("post.editPost")}
            </label>
            <textarea
              id={`edit-post-${post.id}`}
              value={draft}
              autoFocus
              rows={3}
              maxLength={280}
              onChange={(event) => setDraft(event.target.value)}
              className="min-h-20 w-full resize-none rounded-[12px] border border-border bg-card px-3 py-2 text-[15px] leading-[1.45] font-normal text-foreground outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="mr-auto text-[13px] tabular-nums text-muted-foreground" aria-live="polite">
                {t("count.charactersLeft", { count: remaining })}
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
                <span>{t("social.threadPosition", { position: social.threadPosition, total: social.threadTotal ?? social.threadPosition })}</span>
              )}
              {social?.kind === "article" && <span>{t("social.readingTime", { count: readingTimeMinutes(post.content) })}</span>}
              {post.isBestReply && (
                <span className="inline-flex items-center gap-1 text-primary">
                  <Trophy className="size-3.5" aria-hidden="true" /> {t("social.bestReply")}
                </span>
              )}
              {social?.discussionClosed && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquareOff className="size-3.5" aria-hidden="true" /> {t("social.discussionClosed")}
                </span>
              )}
            </p>
          ) : null}
          {(social?.contentWarning || social?.spoiler) && !revealed ? (
            <div className="mt-2 rounded-[14px] bg-muted/60 p-4">
              <p className="text-sm font-medium">
                {social.contentWarning ? t("social.contentWarningLabel", { warning: social.contentWarning }) : t("social.spoilerLabel")}
              </p>
              <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11 rounded-full border-border bg-card px-4 font-medium hover:bg-muted" onClick={() => setRevealed(true)}>
                <Eye className="size-4" aria-hidden="true" /> {t("social.revealContent")}
              </Button>
            </div>
          ) : (
            <>
              {social?.kind === "article" ? (
                <div className="mt-1.5">
                  {social.title && <h3 className="mb-2 text-[17px] leading-6 font-semibold tracking-[-0.01em] break-words">{social.title}</h3>}
                  <div className={articleExpanded ? "text-[15px] leading-[1.45] font-normal" : "line-clamp-[12] text-[15px] leading-[1.45] font-normal"}>
                    <MarkdownLite source={translated && !showOriginal ? translated : post.content} />
                  </div>
                  {post.content.length > 900 && (
                    <Button type="button" size="sm" variant="ghost" className="mt-1 min-h-11 rounded-full px-3 font-medium text-primary hover:bg-primary/10 hover:text-primary" aria-expanded={articleExpanded} onClick={() => setArticleExpanded((v) => !v)}>
                      {articleExpanded ? t("social.articleCollapse") : t("social.articleExpand")}
                    </Button>
                  )}
                </div>
              ) : (
                <p className="mt-0.5 text-[15px] leading-[1.45] font-normal whitespace-pre-wrap break-words text-foreground">
                  {translated && !showOriginal ? translated : <RichText content={post.content} />}
                </p>
              )}
              {translated && (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                  {t("social.translatedNote")}
                  <button type="button" className="min-h-11 cursor-pointer font-medium text-primary underline-offset-4 hover:underline" onClick={() => setShowOriginal((v) => !v)}>
                    {showOriginal ? t("social.showTranslation") : t("social.showOriginal")}
                  </button>
                </p>
              )}
              {social?.gallery && social.gallery.length > 0 ? (
                <ul className={`mt-3 grid gap-2 ${social.gallery.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                  {social.gallery.map((url) => (
                    <li key={url}>
                      <img src={url} alt={post.imageAlt ?? ""} className="max-h-80 w-full rounded-[14px] border border-border object-cover" loading="lazy" />
                    </li>
                  ))}
                </ul>
              ) : (
                <PostMedia post={post} />
              )}
            </>
          )}
          {post.quotedPost && <QuotedPost post={post.quotedPost} />}
          <PollView post={post} />
          {post.scheduledAt && new Date(post.scheduledAt) > new Date() && <div className="mt-2 flex flex-wrap items-center gap-2"><p className="text-[13px] font-medium text-primary">{t("post.scheduledFor", { date: formatDateTime(post.scheduledAt, language) })}</p>{isOwnPost && <><Button type="button" size="sm" className="min-h-11 rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90" disabled={publishNowMutation.isPending} onClick={() => publishNowMutation.mutate({ id: post.id })}>{t("post.publishNow")}</Button><Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full border-border bg-card px-4 font-medium hover:bg-muted" disabled={cancelScheduledMutation.isPending} onClick={() => cancelScheduledMutation.mutate({ id: post.id })}>{t("post.cancelScheduled")}</Button></>}</div>}
          {post.bookmarkNote && <p className="mt-2 rounded-[12px] bg-muted/60 px-3 py-2 text-[13px] text-muted-foreground">{t("post.yourNote")} {post.bookmarkNote}</p>}
          </>
        )}

        <div className="-ml-2 mt-1 flex flex-wrap items-center gap-x-0.5 text-muted-foreground">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, liked ? "text-destructive hover:bg-destructive/10 hover:text-destructive" : "text-muted-foreground hover:bg-destructive/10 hover:text-destructive")}
            aria-pressed={liked}
            aria-label={liked ? t("post.unlikeBy", { name: post.author.name }) : t("post.likeBy", { name: post.author.name })}
            disabled={likeMutation.isPending}
            onClick={() => {
              setLiked(!liked);
              setLikeCount((count) => count + (liked ? -1 : 1));
              likeMutation.mutate({ id: post.id });
            }}
          >
            <Heart className={cn("size-[18px]", liked && "fill-current")} aria-hidden="true" />
            {!hideStats && <span className="tabular-nums">{formatNumber(likeCount)}</span>}
          </Button>

          <Link
            to="/posts/$postId"
            params={{ postId: post.id }}
            className="inline-flex min-h-11 items-center gap-1 rounded-full px-2 text-[13px] font-medium tabular-nums text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label={t("post.replyToBy", { name: post.author.name })}
            onClick={() => { setRead(true); markPostRead(post.id); }}
          >
            <MessageCircle className="size-[18px]" aria-hidden="true" />
            {!hideStats && <span className="tabular-nums">{formatNumber(post.replyCount)}</span>}
            <span className="sr-only">{t("post.repliesLabel")}</span>
          </Link>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, bookmarked ? "text-primary hover:bg-primary/10 hover:text-primary" : accentAction)}
            aria-pressed={bookmarked}
            aria-label={bookmarked ? t("post.removeBookmark") : t("post.bookmarkPost")}
            disabled={bookmarkMutation.isPending}
            onClick={() => {
              setBookmarked(!bookmarked);
              bookmarkMutation.mutate({ id: post.id });
            }}
          >
            <Bookmark className={cn("size-[18px]", bookmarked && "fill-current")} aria-hidden="true" />
            <span className="hidden sm:inline">{bookmarked ? t("post.saved") : t("common.save")}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, accentAction)}
            aria-label={t("post.sharePost")}
            onClick={() => setShareOpen(true)}
          >
            <Share2 className="size-[18px]" aria-hidden="true" />
            <span className="hidden sm:inline">{t("common.share")}</span>
          </Button>

          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, post.repostedByMe ? "text-primary hover:bg-primary/10 hover:text-primary" : "text-muted-foreground hover:bg-primary/10 hover:text-primary")} aria-pressed={Boolean(post.repostedByMe)} aria-label={t("post.repost")} disabled={repostMutation.isPending} onClick={() => repostMutation.mutate({ id: post.id })}>
            <Repeat2 className="size-[18px]" aria-hidden="true" />{!hideStats && <span className="tabular-nums">{post.repostCount ?? 0}</span>}
          </Button>
          {(isOwnPost || social?.quotePolicy !== "nobody") && (
          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, accentAction)} aria-label={t("post.quotePost")} onClick={() => setQuoting((v) => !v)}>
            <Quote className="size-[18px]" aria-hidden="true" /><span className="hidden sm:inline">{t("post.quote")}</span>{!hideStats && Boolean(post.quoteCount) && <span className="tabular-nums">{post.quoteCount}</span>}
          </Button>
          )}
          {translationStatus.data?.configured && (
            <Button type="button" variant="ghost" size="sm" className={cn(actionClass, accentAction)} aria-label={t("social.translatePost")} disabled={translateMutation.isPending} onClick={() => translateMutation.mutate({ postId: post.id, target: language })}>
              <Languages className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{t("social.translatePost")}</span>
            </Button>
          )}
          {post.parentId && post.parentAuthorId === currentUserId && (
            <Button type="button" variant="ghost" size="sm" className={cn(actionClass, post.isBestReply ? "text-primary hover:bg-primary/10 hover:text-primary" : accentAction)} aria-pressed={Boolean(post.isBestReply)} disabled={bestReplyMutation.isPending} onClick={() => bestReplyMutation.mutate({ postId: post.parentId!, replyId: post.isBestReply ? null : post.id })}>
              <Trophy className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{post.isBestReply ? t("social.bestReplyUnpin") : t("social.bestReplyPin")}</span>
            </Button>
          )}
          {isOwnPost && !post.parentId && (
            <Button type="button" variant="ghost" size="sm" className={cn(actionClass, accentAction)} aria-pressed={Boolean(social?.discussionClosed)} disabled={closeDiscussionMutation.isPending} onClick={() => closeDiscussionMutation.mutate({ postId: post.id, closed: !social?.discussionClosed })}>
              <MessageSquareOff className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{social?.discussionClosed ? t("social.discussionOpen") : t("social.discussionClose")}</span>
            </Button>
          )}
          {!hideStats && (<span className="inline-flex min-h-11 items-center gap-1 px-2 text-[13px] tabular-nums text-muted-foreground" aria-label={t("count.views", { count: post.viewCount ?? 0 })}><Eye className="size-4" aria-hidden="true" /><span className="tabular-nums">{post.viewCount ?? 0}</span></span>)}
          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, accentAction)} aria-label={t("post.whoLiked")} onClick={() => setLikersOpen(true)}><span className="hidden sm:inline">{t("post.likers")}</span><Users className="size-4 sm:hidden" aria-hidden="true" /></Button>
          {post.editedAt && <Button type="button" variant="ghost" size="sm" className={cn(actionClass, accentAction)} aria-label={t("post.editHistory")} onClick={() => setHistoryOpen(true)}><History className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{t("post.history")}</span></Button>}
          {post.editedAt && <Button type="button" variant="ghost" size="sm" className={cn(actionClass, accentAction)} onClick={() => setDiffOpen(true)}>{t("social.editDiff")}</Button>}
          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, accentAction)} aria-label={t("extras.coAuthorsTitle")} onClick={() => setCoAuthorsOpen(true)}>
            <Users className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{t("extras.coAuthorsTitle")}</span>
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" className="min-h-11 min-w-11 rounded-full text-muted-foreground hover:bg-primary/10 hover:text-primary" aria-label={t("post.downloadCard")} onClick={() => downloadPostCard(post)}><Download className="size-4" aria-hidden="true" /></Button>
          {!isOwnPost && <Button type="button" variant="ghost" size="icon-sm" className="min-h-11 min-w-11 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("post.hideFromFeed")} disabled={hideMutation.isPending} onClick={() => hideMutation.mutate({ id: post.id })}><EyeOff className="size-4" aria-hidden="true" /></Button>}
          {!isOwnPost && <Button type="button" variant="ghost" size="icon-sm" className="min-h-11 min-w-11 rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={t("post.reportPost")} onClick={() => setReportOpen(true)}><Flag className="size-4" aria-hidden="true" /></Button>}
          {linkToPost && (
            <Link
              to="/posts/$postId"
              params={{ postId: post.id }}
              className="inline-flex min-h-11 items-center rounded-full px-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("common.openPost")}
            </Link>
          )}

          {isOwnPost && !editing && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={cn(actionClass, accentAction)}
                aria-label={t("post.editPost")}
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t("common.edit")}</span>
              </Button>
              {!post.parentId && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn(actionClass, post.pinnedAt ? "text-primary hover:bg-primary/10 hover:text-primary" : accentAction)}
                  aria-pressed={Boolean(post.pinnedAt)}
                  aria-label={post.pinnedAt ? t("post.unpinPost") : t("post.pinToProfile")}
                  disabled={pinMutation.isPending}
                  onClick={() => pinMutation.mutate({ id: post.id })}
                >
                  <Pin className={cn("size-4", post.pinnedAt && "fill-current")} aria-hidden="true" />
                  <span className="hidden sm:inline">{post.pinnedAt ? t("post.unpin") : t("post.pin")}</span>
                </Button>
              )}
              {confirmingDelete ? (
                <div className="flex items-center gap-1" role="group" aria-label={t("post.confirmDeleting")}>
                  <span className="px-1 text-[13px] text-muted-foreground">{t("post.deleteQuestion")}</span>
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    className="min-h-11 rounded-full px-3 font-medium"
                    disabled={deleteMutation.isPending}
                    aria-label={t("post.confirmDelete")}
                    onClick={requestDelete}
                  >
                    {deleteMutation.isPending ? t("common.deleting") : t("common.delete")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="min-h-11 rounded-full px-3 font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => setConfirmingDelete(false)}
                  >
                    {t("common.cancel")}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="min-h-11 min-w-11 rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  aria-label={t("post.deletePost")}
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      {hidden && <div className="flex basis-full flex-wrap items-center gap-3 rounded-[12px] bg-muted/60 px-3 py-2 text-sm text-muted-foreground"><span>{t("post.hidden")}</span><Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full px-3 font-medium text-primary hover:bg-primary/10 hover:text-primary" disabled={unhideMutation.isPending} onClick={() => unhideMutation.mutate({ id: post.id })}>{t("post.undo")}</Button></div>}
      {quoting && <div className="mt-2 min-w-0 basis-full"><PostComposer currentUser={{ id: currentUserId, name: t("common.you") }} quotedPost={post} placeholder={t("post.addComment")} autoFocus onPosted={() => setQuoting(false)} /></div>}
      <LikersDialog post={post} open={likersOpen} onClose={() => setLikersOpen(false)} />
      <EditHistoryDialog post={post} open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <EditDiffDialog postId={post.id} open={diffOpen} onClose={() => setDiffOpen(false)} />
      <ReportDialog post={post} open={reportOpen} onClose={() => setReportOpen(false)} />
      <CoAuthorsDialog postId={post.id} isOwnPost={isOwnPost} open={coAuthorsOpen} onClose={() => setCoAuthorsOpen(false)} />
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        heading={t("post.sharePost")}
        text={post.content}
        shareUrl={postShareUrl(post.id)}
        postId={post.id}
        embedUrl={(theme) => postEmbedUrl(post.id, theme)}
      />
    </article>
  );
});
