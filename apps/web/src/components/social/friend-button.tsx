import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Star, UserMinus, UserPlus, X } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

/**
 * Friendship action for a profile (Etap 3): add / accept / decline /
 * cancel / remove, plus the close-friend toggle once friends. Separate
 * from FollowButton: friendship is two-sided and independent of follow.
 */
export function FriendButton({ userId, name }: { userId: string; name: string }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const state = useQuery(trpc.social.friendshipState.queryOptions({ userId }));
  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };
  const request = useMutation(
    trpc.social.requestFriend.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.state === "friends" ? t("social.friendsNow", { name }) : t("social.friendRequestSent"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const respond = useMutation(
    trpc.social.respondFriend.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.state === "friends" ? t("social.friendsNow", { name }) : t("social.friendRequestDeclined"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const remove = useMutation(
    trpc.social.removeFriend.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.friendRemoved", { name }));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const close = useMutation(
    trpc.social.setCloseFriend.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.closeFriend ? t("social.closeFriendOn", { name }) : t("social.closeFriendOff", { name }));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  if (!state.data || state.data.state === "self") return null;
  const pending = request.isPending || respond.isPending || remove.isPending || close.isPending;

  if (state.data.state === "none") {
    return (
      <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={pending} onClick={() => request.mutate({ userId })}>
        <UserPlus className="size-4" aria-hidden="true" /> {t("social.addFriend")}
      </Button>
    );
  }
  if (state.data.state === "outgoing") {
    return (
      <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={pending} onClick={() => remove.mutate({ userId })}>
        <X className="size-4" aria-hidden="true" /> {t("social.cancelRequest")}
      </Button>
    );
  }
  if (state.data.state === "incoming") {
    return (
      <span className="inline-flex flex-wrap gap-2">
        <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" disabled={pending} onClick={() => respond.mutate({ userId, accept: true })}>
          <Check className="size-4" aria-hidden="true" /> {t("social.acceptFriend")}
        </Button>
        <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={pending} onClick={() => respond.mutate({ userId, accept: false })}>
          {t("social.declineFriend")}
        </Button>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap gap-2">
      <Button
        type="button"
        size="sm"
        variant={state.data.closeFriend ? "default" : "outline"}
        className="min-h-11 rounded-full font-semibold"
        aria-pressed={state.data.closeFriend}
        disabled={pending}
        onClick={() => close.mutate({ userId, close: !state.data!.closeFriend })}
      >
        <Star className={`size-4 ${state.data.closeFriend ? "fill-current" : ""}`} aria-hidden="true" />
        {t("social.closeFriend")}
      </Button>
      <Button type="button" size="sm" variant="ghost" className="min-h-11 text-muted-foreground rounded-full font-semibold" disabled={pending} onClick={() => remove.mutate({ userId })}>
        <UserMinus className="size-4" aria-hidden="true" /> {t("social.removeFriend")}
      </Button>
    </span>
  );
}
