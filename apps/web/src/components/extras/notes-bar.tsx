import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { useInvalidate, type PersonUser } from "./shared";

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
    <section aria-label={t("extras.notesTitle")} className="mt-2 rounded-[14px] border border-border bg-card px-3.5 py-2.5 shadow-[0_2px_6px_rgba(16,24,40,0.035)]">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setNote.mutate({ text: draft.trim() || undefined });
        }}
      >
        <h2 className="text-sm font-semibold">{t("extras.notesTitle")}</h2>
        <UserAvatar name={currentUser.name} image={currentUser.image} size="sm" className="size-8 text-[11px]" />
        <label className="min-w-[min(12rem,100%)] flex-1">
          <span className="sr-only">{t("extras.yourNote")}</span>
          <input
            value={draft}
            maxLength={120}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t("extras.notePlaceholder")}
            className="min-h-11 w-full rounded-[10px] border border-border bg-card px-3 text-base text-foreground outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
        </label>
        <Button type="submit" size="sm" className="min-h-11 rounded-[10px] px-3.5 font-semibold" disabled={setNote.isPending}>
          {t("extras.setNote")}
        </Button>
        {myNote && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 rounded-[10px] px-3.5 font-semibold"
            disabled={setNote.isPending}
            onClick={() => setNote.mutate({ text: undefined })}
          >
            {t("extras.clearNote")}
          </Button>
        )}
      </form>
      {items.length > 0 && (
        <ul className="mt-2.5 flex gap-3 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((item) => (
            <li key={item.user.id} className="w-32 shrink-0">
              <p className="rounded-[12px] bg-muted px-2.5 py-1.5 text-[13px] leading-5 break-words">{item.text}</p>
              <Link
                to="/users/$userId"
                params={{ userId: item.user.id }}
                className="mt-1.5 flex items-center gap-1.5 rounded-[8px] focus-visible:outline-2 focus-visible:outline-ring"
              >
                <UserAvatar name={item.user.name} image={item.user.image} size="sm" className="size-7 text-[10px]" />
                <span className="min-w-0 truncate text-xs font-medium">
                  {item.mine ? t("common.you") : item.user.name}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
