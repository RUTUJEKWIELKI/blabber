import { Button } from "@blabber/ui/components/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

type FollowActionProps = {
  children: string;
  onClick: () => void;
  "aria-label"?: string;
  "aria-pressed"?: boolean;
  kind?: "person" | "topic";
  requested?: boolean;
  pending?: boolean;
  disabled?: boolean;
};

export function FollowAction({
  children,
  kind = "person",
  requested = false,
  pending = false,
  disabled = false,
  "aria-pressed": pressed,
  ...props
}: FollowActionProps) {
  return (
    <Button
      {...props}
      type="button"
      variant="outline"
      size="sm"
      className={
        pressed
          ? "min-w-11 max-w-[9rem] shrink-0 gap-1.5 rounded-lg border-control-border bg-card px-2.5 py-1.5 hover:bg-muted disabled:bg-card disabled:text-foreground disabled:hover:bg-card disabled:hover:text-foreground"
          : "min-w-11 max-w-[9rem] shrink-0 gap-1.5 rounded-lg border-control-border bg-accent px-2.5 py-1.5 text-primary-text hover:border-primary-text hover:bg-card disabled:bg-accent disabled:text-primary-text disabled:hover:bg-accent disabled:hover:text-primary-text"
      }
      aria-pressed={pressed}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
    >
      <svg
        aria-hidden="true"
        focusable="false"
        className={pending ? "size-4 motion-safe:animate-spin" : "size-4"}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {pending ? (
          <path d="M12 3.75a8.25 8.25 0 1 1-8.25 8.25" />
        ) : requested ? (
          <path d="M20.25 12a8.25 8.25 0 1 1-16.5 0 8.25 8.25 0 0 1 16.5 0ZM12 7.5v4.75l3 1.75" />
        ) : kind === "topic" ? (
          <path d={pressed ? "m5.5 12.25 4.25 4.25 8.75-9" : "M10 4 7 20M17 4l-3 16M5 9h15M4 15h15"} />
        ) : (
          <>
            <circle cx="8.5" cy="7.5" r="3" />
            <path d="M2.75 19v-1.25a4 4 0 0 1 4-4H11a4 4 0 0 1 3.25 1.65" />
            <path d={pressed ? "m15 15 2.25 2.25L21.5 13" : "M17.75 12.5v7m-3.5-3.5h7"} />
          </>
        )}
      </svg>
      {children}
    </Button>
  );
}

export function FollowButton({
  userId,
  name,
  isFollowing,
  requested = false,
}: {
  userId: string;
  name: string;
  isFollowing: boolean;
  requested?: boolean;
}) {
  const queryClient = useQueryClient();
  const { t, tError } = useI18n();
  const mutation = useMutation(
    trpc.user.toggleFollow.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.requested ? t("follow.requestSent", { name }) : result.following ? t("follow.youFollow", { name }) : t("follow.youUnfollowed", { name }));
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  return (
    <FollowAction
      requested={requested}
      pending={mutation.isPending}
      aria-pressed={isFollowing || requested}
      aria-label={requested ? t("follow.cancelRequestName", { name }) : isFollowing ? t("follow.unfollowName", { name }) : t("follow.followName", { name })}
      onClick={() => mutation.mutate({ userId })}
    >
      {requested ? t("follow.requested") : isFollowing ? t("follow.following") : t("follow.follow")}
    </FollowAction>
  );
}
