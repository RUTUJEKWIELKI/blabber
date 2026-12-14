import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { inputCls, panelCls, useInvalidate, type PersonUser } from "./shared";

type NoteItem = { user: PersonUser; text: string; mine: boolean };

export function NotesBar({ currentUser }: { currentUser: { id: string; name: string; image?: string | null } }) {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const query = useQuery(trpc.extras.listNotes.queryOptions());
  const items = (query.data?.items ?? []) as NoteItem[];
  const myNote = items.find((item) => item.mine);
  const [draft, setDraft] = useState("");
  useEffect(() => {
    setDraft(myNote?.text ?? "");
  }, [myNote?.text]);

  const setNote = useMutation(
    trpc.extras.setNote.mutationOptions({
      onSuccess: async (result) => {
        toast.success(result.text ? t("extras.noteSaved") : t("extras.noteCleared"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  return (
    <section aria-label={t("extras.notesTitle")} className={`${panelCls} mt-4`}>
      <h2 className="text-[17px] leading-6 font-semibold">{t("extras.notesTitle")}</h2>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setNote.mutate({ text: draft.trim() || undefined });
        }}
      >
        <UserAvatar name={currentUser.name} image={currentUser.image} size="sm" />
        <label className="min-w-[min(12rem,100%)] flex-1 text-sm font-medium">
          {t("extras.yourNote")}
          <input
            value={draft}
            maxLength={120}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t("extras.notePlaceholder")}
            className={inputCls}
          />
        </label>
        <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={setNote.isPending}>
          {t("extras.setNote")}
        </Button>
        {myNote && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 rounded-full font-semibold"
            disabled={setNote.isPending}
            onClick={() => setNote.mutate({ text: undefined })}
          >
            {t("extras.clearNote")}
          </Button>
        )}
      </form>
      {items.length ? (
        <ul className="mt-4 flex gap-4 overflow-x-auto overscroll-x-contain pb-1">
          {items.map((item) => (
            <li key={item.user.id} className="w-36 shrink-0">
              <p className="rounded-2xl bg-muted px-3 py-2 text-sm leading-5 break-words">{item.text}</p>
              <Link
                to="/users/$userId"
                params={{ userId: item.user.id }}
                className="mt-2 flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <UserAvatar name={item.user.name} image={item.user.image} size="sm" />
                <span className="min-w-0 truncate text-xs font-medium">
                  {item.mine ? t("common.you") : item.user.name}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        !query.isPending && <p className="mt-3 text-sm text-muted-foreground">{t("extras.noNotes")}</p>
      )}
    </section>
  );
}
