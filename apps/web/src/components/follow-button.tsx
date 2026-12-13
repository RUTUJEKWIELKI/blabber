import { Button } from "@blabber/ui/components/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { trpc } from "@/utils/trpc";

export function FollowButton({
  userId,
  name,
  isFollowing,
}: {
  userId: string;
  name: string;
  isFollowing: boolean;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation(
    trpc.user.toggleFollow.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.following ? `You follow ${name}` : `You unfollowed ${name}`);
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(error.message),
    }),
  );
  return (
    <Button
      type="button"
      variant={isFollowing ? "outline" : "default"}
      size="sm"
      className="min-h-11 shrink-0"
      aria-pressed={isFollowing}
      aria-label={isFollowing ? `Unfollow ${name}` : `Follow ${name}`}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate({ userId })}
    >
      {mutation.isPending ? "Updating..." : isFollowing ? "Following" : "Follow"}
    </Button>
  );
}
