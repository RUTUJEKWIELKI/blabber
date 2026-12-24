import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { postReferenceId } from "@/lib/creator-desk";
import { creatorDeskCopy } from "@/lib/i18n/creator-desk";
import { SimpleDialog } from "@/components/post-extras";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { UserSearchPicker, inputCls, labelCls, panelCls, useInvalidate, type PersonUser } from "./shared";

const STATUS_LABELS: Record<string, MessageKey> = {
  accepted: "extras.coAuthorAccepted",
  invited: "extras.coAuthorPending",
  declined: "extras.coAuthorDeclined",
};

/**
 * Co-authors for one post. The list is fetched lazily, only when the
 * dialog opens — never for every post in a feed. The post author can
 * invite more people from here.
 */
export function CoAuthorsDialog({
  postId,
  isOwnPost,
  open,
  onClose,
}: {
  postId: string;
  isOwnPost: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const query = useQuery({
    ...trpc.extras.listCoAuthors.queryOptions({ postId }),
    enabled: open,
  });
  const [invitedName, setInvitedName] = useState("");
  const invite = useMutation(
    trpc.extras.inviteCoAuthor.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.coAuthorInvited", { name: invitedName }));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const items = (query.data?.items ?? []) as Array<{ user: PersonUser; status: string }>;

  return (
    <SimpleDialog open={open} title={t("extras.coAuthorsTitle")} onClose={onClose}>
      <div className="space-y-4">
        {query.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("common.loading")}
          </p>
        ) : query.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {t("extras.loadError")}
          </p>
        ) : !items.length ? (
          <p className="text-sm text-muted-foreground">{t("extras.coAuthorNone")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.user.id} className="flex items-center gap-3 py-2">
                <Link
                  to="/users/$userId"
                  params={{ userId: item.user.id }}
                  className="flex min-w-0 flex-1 items-center gap-3 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <UserAvatar name={item.user.name} image={item.user.image} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{item.user.name}</span>
                    {item.user.username && (
                      <span className="block truncate text-sm text-muted-foreground">@{item.user.username}</span>
                    )}
                  </span>
                </Link>
                <span className="text-xs font-medium text-muted-foreground">
                  {t(STATUS_LABELS[item.status] ?? "extras.coAuthorPending")}
                </span>
              </li>
            ))}
          </ul>
        )}
        {isOwnPost && (
          <UserSearchPicker
            label={t("extras.coAuthorInvite")}
            placeholder={t("extras.coAuthorSearch")}
            excludeIds={items.map((item) => item.user.id)}
            onPick={(user) => {
              setInvitedName(user.name);
              invite.mutate({ postId, userId: user.id });
            }}
          />
        )}
      </div>
    </SimpleDialog>
  );
}

/**
 * Responding to a co-author invite. The API has no list of my pending
 * invites, so this takes the post ID from the invitation itself.
 */
export function CoAuthorRespondSection() {
  const { t, tError, language } = useI18n();
  const invalidate = useInvalidate();
  const [postId, setPostId] = useState("");
  const id = postReferenceId(postId, window.location.origin);
  const respond = useMutation(
    trpc.extras.respondCoAuthor.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.coAuthorResponded"));
        setPostId("");
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  return (
    <section className={`${panelCls} mt-8`} aria-label={t("extras.coAuthorRespondTitle")}>
      <h2 className="text-[17px] leading-6 font-semibold">{t("extras.coAuthorRespondTitle")}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("extras.coAuthorRespondBody")}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className={`${labelCls} min-w-48 flex-1`}>
          {creatorDeskCopy(language).postReference}
          <input value={postId} onChange={(event) => setPostId(event.target.value)} className={inputCls} />
        </label>
        <Button
          type="button"
          size="sm"
          className="min-h-11 rounded-full font-semibold"
          disabled={!id || respond.isPending}
          onClick={() => id && respond.mutate({ postId: id, accept: true })}
        >
          {t("extras.coAuthorAccept")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 rounded-full font-semibold"
          disabled={!id || respond.isPending}
          onClick={() => id && respond.mutate({ postId: id, accept: false })}
        >
          {t("extras.coAuthorDecline")}
        </Button>
      </div>
    </section>
  );
}
