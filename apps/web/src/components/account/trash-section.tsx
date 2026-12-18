import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";

import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

/**
 * Trash (Beta 1 soft delete): own deleted posts, restorable for 30
 * days, then hard-deleted by the worker. Trashed posts are invisible
 * on every other surface, including to their author.
 */
export function TrashSection() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const trash = useQuery(trpc.post.trash.queryOptions());
  const invalidate = () => queryClient.invalidateQueries();

  const restore = useMutation(
    trpc.post.restore.mutationOptions({
      onSuccess: async () => {
        toast.success(t("beta1.trashRestored"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const deleteForever = useMutation(
    trpc.post.deleteForever.mutationOptions({
      onSuccess: async () => {
        toast.success(t("beta1.trashDeletedForever"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const busy = restore.isPending || deleteForever.isPending;
  type TrashItem = { id: string; content: string; purgeAt: string; hiddenByModeration?: boolean };
  const items = (trash.data?.items ?? []) as TrashItem[];

  return (
    <section
      aria-label={t("beta1.trashTitle")}
      className="mt-6 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5 sm:p-6"
    >
      <h2 id="settings-account-trash" tabIndex={-1} className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
        <Trash2 className="size-5 text-primary-text" aria-hidden="true" />
        {t("beta1.trashTitle")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("beta1.trashBody")}</p>

      {items.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("beta1.trashEmpty")}</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{item.content}</span>
                <span className="block text-sm text-muted-foreground">
                  {t("beta1.trashPurgeAt", { date: formatDate(item.purgeAt, language) })}
                  {item.hiddenByModeration ? ` · ${t("beta1.trashHidden")}` : ""}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={busy}
                  onClick={() => restore.mutate({ id: item.id })}
                >
                  {t("beta1.trashRestore")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(t("beta1.trashConfirmForever"))) {
                      deleteForever.mutate({ id: item.id });
                    }
                  }}
                >
                  {t("beta1.trashDeleteForever")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
