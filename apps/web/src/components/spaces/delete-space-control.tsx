import { Button } from "@blabber/ui/components/button";
import { ModalOverlay } from "@blabber/ui/components/overlay";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls } from "@/components/extras/shared";
import { useI18n } from "@/lib/i18n";
import { spaceDeletionCopy } from "@/lib/i18n/space-deletion-copy";
import { trpc } from "@/utils/trpc";

export function DeleteSpaceControl({ spaceId, name, onExit }: {
  spaceId: string;
  name: string;
  onExit: () => void;
}) {
  const { language } = useI18n();
  const copy = spaceDeletionCopy(language);
  const client = useQueryClient();
  const titleId = useId();
  const helpId = useId();
  const fieldId = useId();
  const submitted = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const remove = useMutation(trpc.extras.deleteSpace.mutationOptions({
    retry: false,
    onSuccess: () => {
      client.setQueryData(trpc.extras.listSpaces.queryKey(), (old) =>
        old ? { ...old, items: old.items.filter((item: { id: string }) => item.id !== spaceId) } : old,
      );
      // A detached discussion still exists in the inbox. Refresh its association,
      // but never send a delete request for a conversation or its messages.
      void client.invalidateQueries(trpc.chat.listConversations.queryFilter());
      void client.invalidateQueries(trpc.chat.getConversation.queryFilter());
      toast.success(copy.success);
      onExit();
    },
    onError: (error) => {
      if (error.data?.code === "NOT_FOUND") {
        // The Space may no longer be ours, or a previous response may have been lost.
        // Refresh from the server; neither case proves our request deleted it.
        toast.error(copy.failure);
        onExit();
      }
    },
    onSettled: () => {
      submitted.current = false;
      void client.invalidateQueries(trpc.extras.listSpaces.queryFilter());
      void client.invalidateQueries({ ...trpc.extras.getSpace.queryFilter({ id: spaceId }), refetchType: "none" });
    },
  }));

  // A name stored in one Unicode normalization (e.g. NFD from another
  // device) must match the same name typed in another (NFC).
  const matches = Boolean(name) &&
    confirmation.normalize("NFC") === name.normalize("NFC");

  function close() {
    if (submitted.current || remove.isPending) return;
    setOpen(false);
  }

  return (
    <footer className="mt-6 border-t border-border pt-4">
      <Button type="button" variant="destructive" aria-haspopup="dialog" onClick={() => {
        setConfirmation("");
        remove.reset();
        setOpen(true);
      }}>
        <Trash2 aria-hidden="true" /> {copy.trigger}
      </Button>
      <ModalOverlay open={open} onClose={close} aria-labelledby={titleId}
        className="max-w-md rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-(--shadow-card)">
        <form aria-busy={remove.isPending} onSubmit={(event) => {
          event.preventDefault();
          if (!matches || submitted.current || remove.isPending) return;
          // Keep focus inside the modal while both action buttons become disabled.
          field.current?.focus({ preventScroll: true });
          submitted.current = true;
          remove.mutate({ spaceId, confirmation: confirmation.normalize("NFC") });
        }}>
          <h2 id={titleId} className="text-xl font-semibold">{copy.title}</h2>
          <p id={helpId} className="mt-2 text-sm leading-6 text-muted-foreground">{copy.body}</p>
          <label htmlFor={fieldId} className={`${labelCls} mt-5`}>
            {copy.confirmLabel} <bdi className="[overflow-wrap:anywhere] font-semibold">{name}</bdi>
          </label>
          <input ref={field} id={fieldId} data-overlay-autofocus="" aria-describedby={helpId} dir="auto"
            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} readOnly={remove.isPending}
            className={inputCls} value={confirmation}
            onChange={(event) => { setConfirmation(event.target.value); if (remove.isError) remove.reset(); }} />
          {remove.isError && <p role="alert" className="mt-2 text-sm text-destructive">{copy.failure}</p>}
          <footer className="mt-5 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={close} disabled={remove.isPending}>{copy.cancel}</Button>
            <Button type="submit" variant="destructive" disabled={!matches || remove.isPending}>
              {remove.isPending ? copy.pending : copy.confirmAction}
            </Button>
          </footer>
        </form>
      </ModalOverlay>
    </footer>
  );
}
