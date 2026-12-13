import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Heart, MessageCircle, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { formatRelativeTime } from "@/lib/format";
import { trpc } from "@/utils/trpc";

import { UserAvatar } from "./user-avatar";

export type FeedPost = {
  id: string;
  content: string;
  parentId: string | null;
  createdAt: string;
  author: {
    id: string;
    name: string;
    username: string | null;
    image: string | null;
  };
  likeCount: number;
  replyCount: number;
  likedByMe: boolean;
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

  const likeMutation = useMutation(
    trpc.post.toggleLike.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(error.message),
    }),
  );

  const deleteMutation = useMutation(
    trpc.post.delete.mutationOptions({
      onSuccess: async () => {
        toast.success("Post deleted");
        setConfirmingDelete(false);
        await queryClient.invalidateQueries();
      },
      onError: (error) => {
        toast.error(error.message);
        setConfirmingDelete(false);
      },
    }),
  );

  const authorHandle = post.author.username ? `@${post.author.username}` : null;
  const isOwnPost = post.author.id === currentUserId;

  return (
    <article
      className={cn("flex min-w-0 gap-3 px-4 py-4 sm:px-5", className)}
      aria-labelledby={`post-${post.id}-author`}
    >
      <Link
        to="/users/$userId"
        params={{ userId: post.author.id }}
        className="mt-0.5 rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label={`View ${post.author.name}'s profile`}
      >
        <UserAvatar name={post.author.name} image={post.author.image} />
      </Link>

      <div className="min-w-0 flex-1">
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
        </div>

        <p className="mt-1.5 whitespace-pre-wrap break-words text-[0.9375rem] leading-6 text-foreground sm:text-base sm:leading-7">
          {post.content}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-1 text-muted-foreground">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              "min-h-11 gap-2 px-2 text-sm font-medium",
              post.likedByMe ? "text-primary" : "text-muted-foreground",
            )}
            aria-pressed={post.likedByMe}
            aria-label={
              post.likedByMe
                ? `Unlike post by ${post.author.name}`
                : `Like post by ${post.author.name}`
            }
            disabled={likeMutation.isPending}
            onClick={() => likeMutation.mutate({ id: post.id })}
          >
            <Heart
              className={cn("size-4", post.likedByMe && "fill-current")}
              aria-hidden="true"
            />
            <span className="tabular-nums">{post.likeCount}</span>
          </Button>

          <Link
            to="/posts/$postId"
            params={{ postId: post.id }}
            className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label={`Reply to post by ${post.author.name}`}
          >
            <MessageCircle className="size-4" aria-hidden="true" />
            <span className="tabular-nums">{post.replyCount}</span>
            <span className="sr-only">replies</span>
          </Link>

          {linkToPost && (
            <Link
              to="/posts/$postId"
              params={{ postId: post.id }}
              className="ml-auto inline-flex min-h-11 items-center rounded-control px-2 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Open post
            </Link>
          )}

          {isOwnPost &&
            (confirmingDelete ? (
              <div
                className={cn("flex items-center gap-1", !linkToPost && "ml-auto")}
                role="group"
                aria-label="Confirm deleting post"
              >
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
                className={cn("text-muted-foreground", !linkToPost && "ml-auto")}
                aria-label="Delete post"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            ))}
        </div>
      </div>
    </article>
  );
}
