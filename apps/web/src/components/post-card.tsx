import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bookmark, Download, Eye, EyeOff, Flag, Heart, History, MessageCircle, Pencil, Pin, Quote, Repeat2, Share2, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { formatDateTime, formatRelativeTime, formatShortDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { getTimeFormat, isPostRead, markPostRead } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

import { postEmbedUrl, postShareUrl } from "@/lib/share";

import { CoAuthorsDialog } from "./extras/co-authors";
import { RichText } from "./rich-text";
import { EditHistoryDialog, LikersDialog, PollView, PostMedia, QuotedPost, ReportDialog, downloadPostCard } from "./post-extras";
import { PostComposer } from "./post-composer";
import { ShareDialog } from "./share-dialog";
import { UserAvatar } from "./user-avatar";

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
};

export function PostCard({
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
  const [read, setRead] = useState(() => isPostRead(post.id));
  const absoluteTime = getTimeFormat() === "absolute";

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
        toast.success(t("post.deleted"));
        setConfirmingDelete(false);
        await invalidate();
      },
      onError: (error) => {
        toast.error(tError(error));
        setConfirmingDelete(false);
      },
    }),
  );

  const repostMutation = useMutation(trpc.post.toggleRepost.mutationOptions({ onSuccess: async (r) => { toast.success(r.reposted ? t("post.reposted") : t("post.repostRemoved")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const hideMutation = useMutation(trpc.post.hide.mutationOptions({ onSuccess: () => { setHidden(true); toast.success(t("post.hiddenToast")); }, onError: (e) => toast.error(tError(e)) }));
  const publishNowMutation = useMutation(trpc.post.publishNow.mutationOptions({ onSuccess: async () => { toast.success(t("post.publishedNow")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const cancelScheduledMutation = useMutation(trpc.post.cancelScheduled.mutationOptions({ onSuccess: async () => { toast.success(t("post.scheduledCancelled")); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const unhideMutation = useMutation(trpc.post.unhide.mutationOptions({ onSuccess: async () => { setHidden(false); await invalidate(); }, onError: (e) => toast.error(tError(e)) }));
  const authorHandle = post.author.username ? `@${post.author.username}` : null;
  const isOwnPost = post.author.id === currentUserId;
  const remaining = 280 - draft.length;


  const actionClass = "min-h-11 gap-1.5 px-2 text-sm font-medium";

  return (
    <article
      data-post-card={post.id}
      data-read={read || undefined}
      tabIndex={-1}
      className={cn("post-card flex min-w-0 gap-3 px-4 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5", read && "opacity-70", className)}
      aria-labelledby={`post-${post.id}-author`}
    >
      <Link
        to="/users/$userId"
        params={{ userId: post.author.id }}
        className="mt-0.5 h-fit rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label={t("common.viewProfile", { name: post.author.name })}
      >
        <UserAvatar name={post.author.name} image={post.author.image} />
      </Link>

      <div className="min-w-0 flex-1">
        {post.pinnedAt && (
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-primary uppercase">
            <Pin className="size-3.5" aria-hidden="true" />
            {t("common.pinned")}
          </p>
        )}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <Link
            id={`post-${post.id}-author`}
            to="/users/$userId"
            params={{ userId: post.author.id }}
            className="min-w-0 break-words text-sm font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {post.author.name}
          </Link>
          {authorHandle && (
            <span className="break-all text-sm text-muted-foreground">{authorHandle}</span>
          )}
          <span aria-hidden="true" className="text-sm text-muted-foreground">
            &middot;
          </span>
          <time
            dateTime={post.createdAt}
            className="text-sm text-muted-foreground"
            title={formatDateTime(post.createdAt, language)}
          >
            {absoluteTime ? formatShortDateTime(post.createdAt, language) : formatRelativeTime(post.createdAt, language)}
          </time>
          {post.editedAt && (
            <span
              className="text-xs text-muted-foreground"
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
              className="min-h-20 w-full resize-none rounded-control border border-control-border bg-background px-3 py-2 text-base leading-7 text-foreground outline-none focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="mr-auto text-xs tabular-nums text-muted-foreground" aria-live="polite">
                {t("count.charactersLeft", { count: remaining })}
              </span>
              <Button type="submit" size="sm" className="min-h-11" disabled={!draft.trim() || updateMutation.isPending}>
                {updateMutation.isPending ? t("common.saving") : t("common.save")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11"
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
          <p className="mt-1.5 text-[0.9375rem] leading-6 whitespace-pre-wrap break-words text-foreground sm:text-base sm:leading-7">
            <RichText content={post.content} />
          </p>
          <PostMedia post={post} />
          {post.quotedPost && <QuotedPost post={post.quotedPost} />}
          <PollView post={post} />
          {post.scheduledAt && new Date(post.scheduledAt) > new Date() && <div className="mt-2 flex flex-wrap items-center gap-2"><p className="text-xs font-medium text-primary">{t("post.scheduledFor", { date: formatDateTime(post.scheduledAt, language) })}</p>{isOwnPost && <><Button type="button" size="sm" className="min-h-11" disabled={publishNowMutation.isPending} onClick={() => publishNowMutation.mutate({ id: post.id })}>{t("post.publishNow")}</Button><Button type="button" size="sm" variant="outline" className="min-h-11" disabled={cancelScheduledMutation.isPending} onClick={() => cancelScheduledMutation.mutate({ id: post.id })}>{t("post.cancelScheduled")}</Button></>}</div>}
          {post.bookmarkNote && <p className="mt-2 rounded-control bg-muted px-3 py-2 text-sm text-muted-foreground">{t("post.yourNote")} {post.bookmarkNote}</p>}
          </>
        )}

        <div className="mt-1 flex flex-wrap items-center gap-0.5 text-muted-foreground">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, liked ? "text-primary" : "text-muted-foreground")}
            aria-pressed={liked}
            aria-label={liked ? t("post.unlikeBy", { name: post.author.name }) : t("post.likeBy", { name: post.author.name })}
            disabled={likeMutation.isPending}
            onClick={() => {
              setLiked(!liked);
              setLikeCount((count) => count + (liked ? -1 : 1));
              likeMutation.mutate({ id: post.id });
            }}
          >
            <Heart className={cn("size-4", liked && "fill-current")} aria-hidden="true" />
            <span className="tabular-nums">{formatNumber(likeCount)}</span>
          </Button>

          <Link
            to="/posts/$postId"
            params={{ postId: post.id }}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label={t("post.replyToBy", { name: post.author.name })}
            onClick={() => { setRead(true); markPostRead(post.id); }}
          >
            <MessageCircle className="size-4" aria-hidden="true" />
            <span className="tabular-nums">{formatNumber(post.replyCount)}</span>
            <span className="sr-only">{t("post.repliesLabel")}</span>
          </Link>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, bookmarked ? "text-primary" : "text-muted-foreground")}
            aria-pressed={bookmarked}
            aria-label={bookmarked ? t("post.removeBookmark") : t("post.bookmarkPost")}
            disabled={bookmarkMutation.isPending}
            onClick={() => {
              setBookmarked(!bookmarked);
              bookmarkMutation.mutate({ id: post.id });
            }}
          >
            <Bookmark className={cn("size-4", bookmarked && "fill-current")} aria-hidden="true" />
            <span className="hidden sm:inline">{bookmarked ? t("post.saved") : t("common.save")}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, "text-muted-foreground")}
            aria-label={t("post.sharePost")}
            onClick={() => setShareOpen(true)}
          >
            <Share2 className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t("common.share")}</span>
          </Button>

          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, post.repostedByMe ? "text-primary" : "text-muted-foreground")} aria-pressed={Boolean(post.repostedByMe)} aria-label={t("post.repost")} disabled={repostMutation.isPending} onClick={() => repostMutation.mutate({ id: post.id })}>
            <Repeat2 className="size-4" aria-hidden="true" /><span className="tabular-nums">{post.repostCount ?? 0}</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, "text-muted-foreground")} aria-label={t("post.quotePost")} onClick={() => setQuoting((v) => !v)}>
            <Quote className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{t("post.quote")}</span>{Boolean(post.quoteCount) && <span className="tabular-nums">{post.quoteCount}</span>}
          </Button>
          <span className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm text-muted-foreground" aria-label={t("count.views", { count: post.viewCount ?? 0 })}><Eye className="size-4" aria-hidden="true" /><span className="tabular-nums">{post.viewCount ?? 0}</span></span>
          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, "text-muted-foreground")} aria-label={t("post.whoLiked")} onClick={() => setLikersOpen(true)}>{t("post.likers")}</Button>
          {post.editedAt && <Button type="button" variant="ghost" size="sm" className={cn(actionClass, "text-muted-foreground")} aria-label={t("post.editHistory")} onClick={() => setHistoryOpen(true)}><History className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{t("post.history")}</span></Button>}
          <Button type="button" variant="ghost" size="sm" className={cn(actionClass, "text-muted-foreground")} aria-label={t("extras.coAuthorsTitle")} onClick={() => setCoAuthorsOpen(true)}>
            <Users className="size-4" aria-hidden="true" /><span className="hidden sm:inline">{t("extras.coAuthorsTitle")}</span>
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" className="min-h-11 min-w-11 text-muted-foreground" aria-label={t("post.downloadCard")} onClick={() => downloadPostCard(post)}><Download className="size-4" aria-hidden="true" /></Button>
          {!isOwnPost && <Button type="button" variant="ghost" size="icon-sm" className="min-h-11 min-w-11 text-muted-foreground" aria-label={t("post.hideFromFeed")} disabled={hideMutation.isPending} onClick={() => hideMutation.mutate({ id: post.id })}><EyeOff className="size-4" aria-hidden="true" /></Button>}
          {!isOwnPost && <Button type="button" variant="ghost" size="icon-sm" className="min-h-11 min-w-11 text-muted-foreground" aria-label={t("post.reportPost")} onClick={() => setReportOpen(true)}><Flag className="size-4" aria-hidden="true" /></Button>}
          {linkToPost && (
            <Link
              to="/posts/$postId"
              params={{ postId: post.id }}
              className="inline-flex min-h-11 items-center rounded-control px-2 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
                className={cn(actionClass, "text-muted-foreground")}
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
                  className={cn(actionClass, post.pinnedAt ? "text-primary" : "text-muted-foreground")}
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
                  <span className="px-1 text-xs text-muted-foreground">{t("post.deleteQuestion")}</span>
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    className="min-h-11"
                    disabled={deleteMutation.isPending}
                    aria-label={t("post.confirmDelete")}
                    onClick={() => deleteMutation.mutate({ id: post.id })}
                  >
                    {deleteMutation.isPending ? t("common.deleting") : t("common.delete")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="min-h-11"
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
                  className="min-h-11 min-w-11 text-muted-foreground"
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
      {hidden && <div className="mt-3 flex flex-wrap items-center gap-3 rounded-control bg-muted px-3 py-2 text-sm text-muted-foreground"><span>{t("post.hidden")}</span><Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={unhideMutation.isPending} onClick={() => unhideMutation.mutate({ id: post.id })}>{t("post.undo")}</Button></div>}
      {quoting && <div className="mt-3"><PostComposer currentUser={{ id: currentUserId, name: t("common.you") }} quotedPost={post} placeholder={t("post.addComment")} autoFocus onPosted={() => setQuoting(false)} /></div>}
      <LikersDialog post={post} open={likersOpen} onClose={() => setLikersOpen(false)} />
      <EditHistoryDialog post={post} open={historyOpen} onClose={() => setHistoryOpen(false)} />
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
}
