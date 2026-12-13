import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { trpc } from "@/utils/trpc";

export const MAX_POST_LENGTH = 280;

function draftKey(parentId?: string) {
  return parentId ? `incommon:draft:reply:${parentId}` : "incommon:draft:post";
}

function readDraft(parentId?: string) {
  try {
    return window.localStorage.getItem(draftKey(parentId)) ?? "";
  } catch {
    return "";
  }
}

export function PostComposer({
  currentUser,
  parentId,
  placeholder = "What's on your mind?",
  autoFocus = false,
  onPosted,
  className,
}: {
  currentUser: { id: string; name: string; image?: string | null };
  parentId?: string;
  placeholder?: string;
  autoFocus?: boolean;
  onPosted?: (post: unknown) => void;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const fieldId = useId();
  const [content, setContent] = useState(() => readDraft(parentId));
  const [error, setError] = useState<string | null>(null);
  const restoredDraft = useRef(content.length > 0);

  useEffect(() => {
    try {
      if (content) window.localStorage.setItem(draftKey(parentId), content);
      else window.localStorage.removeItem(draftKey(parentId));
    } catch {
      // Drafts are a convenience; posting must work without storage.
    }
  }, [content, parentId]);

  const createPost = useMutation(
    trpc.post.create.mutationOptions({
      onSuccess: async (post) => {
        setContent("");
        restoredDraft.current = false;
        setError(null);
        toast.success(parentId ? "Reply posted" : "Post published");
        await queryClient.invalidateQueries();
        onPosted?.(post);
      },
      onError: (mutationError) => {
        setError(mutationError.message);
      },
    }),
  );

  const remaining = MAX_POST_LENGTH - content.length;
  const canSubmit = content.trim().length > 0 && content.length <= MAX_POST_LENGTH;
  const progress = Math.min(content.length / MAX_POST_LENGTH, 1);
  const circumference = 2 * Math.PI * 9;

  function submit() {
    if (!canSubmit || createPost.isPending) return;
    setError(null);
    createPost.mutate({ content: content.trim(), parentId: parentId ?? null });
  }

  return (
    <form
      className={cn("rounded-panel border border-border bg-card p-4 sm:p-5", className)}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex min-w-0 gap-3">
        <UserAvatar name={currentUser.name} image={currentUser.image} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <label htmlFor={fieldId} className="sr-only">
            {parentId ? "Write a reply" : "Write a post"}
          </label>
          <textarea
            id={fieldId}
            data-post-composer={!parentId ? true : undefined}
            value={content}
            autoFocus={autoFocus}
            maxLength={MAX_POST_LENGTH}
            rows={3}
            placeholder={placeholder}
            onChange={(event) => setContent(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            className="min-h-20 w-full resize-none bg-transparent font-display text-lg leading-7 text-foreground outline-none placeholder:text-muted-foreground"
            aria-describedby={error ? `${fieldId}-error` : `${fieldId}-hint`}
            aria-invalid={Boolean(error)}
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p id={`${fieldId}-hint`} className="flex items-center gap-2 text-xs text-muted-foreground">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="-rotate-90">
                <circle cx="12" cy="12" r="9" fill="none" stroke="var(--border)" strokeWidth="2.5" />
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  stroke={remaining <= 20 ? "var(--destructive)" : "var(--primary)"}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={circumference * (1 - progress)}
                />
              </svg>
              <span aria-live="polite" aria-atomic="true">
                {remaining} {remaining === 1 ? "character" : "characters"} left
              </span>
              {content.length > 0 && (
                <span className="hidden sm:inline">
                  &middot; {restoredDraft.current ? "Draft restored" : "Draft saved"}
                </span>
              )}
              <span className="hidden lg:inline">&middot; Ctrl + Enter to post</span>
            </p>
            <Button type="submit" className="min-h-11 px-4" disabled={!canSubmit || createPost.isPending}>
              {createPost.isPending ? (
                "Posting..."
              ) : (
                <>
                  <Send className="size-4" aria-hidden="true" />
                  {parentId ? "Reply" : "Post"}
                </>
              )}
            </Button>
          </div>

          {error && (
            <p id={`${fieldId}-error`} className="mt-3 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </form>
  );
}
