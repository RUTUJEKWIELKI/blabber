import { Button } from "@blabber/ui/components/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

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
    <Button
      type="button"
      variant={isFollowing || requested ? "outline" : "default"}
      size="sm"
      className={
        isFollowing || requested
          ? "min-h-11 shrink-0 rounded-full border-border bg-transparent px-4 text-sm font-bold text-foreground hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive"
          : "min-h-11 shrink-0 rounded-full border-transparent bg-foreground px-4 text-sm font-bold text-background hover:bg-foreground/90 hover:text-background"
      }
      aria-pressed={isFollowing || requested}
      aria-label={requested ? t("follow.cancelRequestName", { name }) : isFollowing ? t("follow.unfollowName", { name }) : t("follow.followName", { name })}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate({ userId })}
    >
      {mutation.isPending ? t("follow.updating") : requested ? t("follow.requested") : isFollowing ? t("follow.following") : t("follow.follow")}
    </Button>
  );
}
