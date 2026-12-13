import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bookmark, Heart, MessageCircle, Pencil, Pin, Share2, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { formatRelativeTime } from "@/lib/format";
import { trpc } from "@/utils/trpc";

import { postEmbedUrl, postShareUrl } from "@/lib/share";

import { RichText } from "./rich-text";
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
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.content);
  const [liked, setLiked] = useState(post.likedByMe);
  const [likeCount, setLikeCount] = useState(post.likeCount);
  const [bookmarked, setBookmarked] = useState(Boolean(post.bookmarkedByMe));
  const [shareOpen, setShareOpen] = useState(false);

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
        toast.error(error.message);
      },
    }),
  );

  const bookmarkMutation = useMutation(
    trpc.post.toggleBookmark.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.bookmarked ? "Saved to bookmarks" : "Removed from bookmarks");
        await invalidate();
      },
      onError: (error) => {
        setBookmarked(Boolean(post.bookmarkedByMe));
        toast.error(error.message);
      },
    }),
  );

  const pinMutation = useMutation(
    trpc.post.togglePin.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.pinned ? "Post pinned to your profile" : "Post unpinned");
        await invalidate();
      },
      onError: (error) => toast.error(error.message),
    }),
  );

  const updateMutation = useMutation(
    trpc.post.update.mutationOptions({
      onSuccess: async () => {
        toast.success("Post updated");
        setEditing(false);
        await invalidate();
      },
      onError: (error) => toast.error(error.message),
    }),
  );

  const deleteMutation = useMutation(
    trpc.post.delete.mutationOptions({
      onSuccess: async () => {
        toast.success("Post deleted");
        setConfirmingDelete(false);
        await invalidate();
      },
      onError: (error) => {
        toast.error(error.message);
        setConfirmingDelete(false);
      },
    }),
  );

  const authorHandle = post.author.username ? `@${post.author.username}` : null;
  const isOwnPost = post.author.id === currentUserId;
  const remaining = 280 - draft.length;


  const actionClass = "min-h-11 gap-1.5 px-2 text-sm font-medium";

  return (
    <article
      className={cn("post-card flex min-w-0 gap-3 px-4 sm:px-5", className)}
      aria-labelledby={`post-${post.id}-author`}
    >
      <Link
        to="/users/$userId"
        params={{ userId: post.author.id }}
        className="mt-0.5 h-fit rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label={`View ${post.author.name}'s profile`}
      >
        <UserAvatar name={post.author.name} image={post.author.image} />
      </Link>

      <div className="min-w-0 flex-1">
        {post.pinnedAt && (
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-primary uppercase">
            <Pin className="size-3.5" aria-hidden="true" />
            Pinned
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
            title={new Date(post.createdAt).toLocaleString("en-GB")}
          >
            {formatRelativeTime(post.createdAt)}
          </time>
          {post.editedAt && (
            <span
              className="text-xs text-muted-foreground"
              title={`Edited ${new Date(post.editedAt).toLocaleString("en-GB")}`}
            >
              Edited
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
              Edit post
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
                {remaining} {remaining === 1 ? "character" : "characters"} left
              </span>
              <Button type="submit" size="sm" className="min-h-11" disabled={!draft.trim() || updateMutation.isPending}>
                {updateMutation.isPending ? "Saving..." : "Save"}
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
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <p className="mt-1.5 text-[0.9375rem] leading-6 whitespace-pre-wrap break-words text-foreground sm:text-base sm:leading-7">
            <RichText content={post.content} />
          </p>
        )}

        <div className="mt-1 flex flex-wrap items-center gap-0.5 text-muted-foreground">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, liked ? "text-primary" : "text-muted-foreground")}
            aria-pressed={liked}
            aria-label={liked ? `Unlike post by ${post.author.name}` : `Like post by ${post.author.name}`}
            disabled={likeMutation.isPending}
            onClick={() => {
              setLiked(!liked);
              setLikeCount((count) => count + (liked ? -1 : 1));
              likeMutation.mutate({ id: post.id });
            }}
          >
            <Heart className={cn("size-4", liked && "fill-current")} aria-hidden="true" />
            <span className="tabular-nums">{likeCount}</span>
          </Button>

          <Link
            to="/posts/$postId"
            params={{ postId: post.id }}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label={`Reply to post by ${post.author.name}`}
          >
            <MessageCircle className="size-4" aria-hidden="true" />
            <span className="tabular-nums">{post.replyCount}</span>
            <span className="sr-only">replies</span>
          </Link>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, bookmarked ? "text-primary" : "text-muted-foreground")}
            aria-pressed={bookmarked}
            aria-label={bookmarked ? "Remove bookmark" : "Bookmark post"}
            disabled={bookmarkMutation.isPending}
            onClick={() => {
              setBookmarked(!bookmarked);
              bookmarkMutation.mutate({ id: post.id });
            }}
          >
            <Bookmark className={cn("size-4", bookmarked && "fill-current")} aria-hidden="true" />
            <span className="hidden sm:inline">{bookmarked ? "Saved" : "Save"}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(actionClass, "text-muted-foreground")}
            aria-label="Share post"
            onClick={() => setShareOpen(true)}
          >
            <Share2 className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">Share</span>
          </Button>

          {linkToPost && (
            <Link
              to="/posts/$postId"
              params={{ postId: post.id }}
              className="inline-flex min-h-11 items-center rounded-control px-2 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Open post
            </Link>
          )}

          {isOwnPost && !editing && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={cn(actionClass, "text-muted-foreground")}
                aria-label="Edit post"
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">Edit</span>
              </Button>
              {!post.parentId && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn(actionClass, post.pinnedAt ? "text-primary" : "text-muted-foreground")}
                  aria-pressed={Boolean(post.pinnedAt)}
                  aria-label={post.pinnedAt ? "Unpin post" : "Pin post to profile"}
                  disabled={pinMutation.isPending}
                  onClick={() => pinMutation.mutate({ id: post.id })}
                >
                  <Pin className={cn("size-4", post.pinnedAt && "fill-current")} aria-hidden="true" />
                  <span className="hidden sm:inline">{post.pinnedAt ? "Unpin" : "Pin"}</span>
                </Button>
              )}
              {confirmingDelete ? (
                <div className="flex items-center gap-1" role="group" aria-label="Confirm deleting post">
                  <span className="px-1 text-xs text-muted-foreground">Delete?</span>
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    className="min-h-11"
                    disabled={deleteMutation.isPending}
                    aria-label="Confirm delete post"
                    onClick={() => deleteMutation.mutate({ id: post.id })}
                  >
                    {deleteMutation.isPending ? "Deleting..." : "Delete"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="min-h-11"
                    onClick={() => setConfirmingDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="min-h-11 min-w-11 text-muted-foreground"
                  aria-label="Delete post"
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        heading="Share post"
        text={post.content}
        shareUrl={postShareUrl(post.id)}
        postId={post.id}
        embedUrl={(theme) => postEmbedUrl(post.id, theme)}
      />
    </article>
  );
}
