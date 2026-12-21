import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import { invitePreviewLabels } from "@/lib/i18n/invite-preview-setting";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import type { ConversationDetail } from "./chat-api";

type Props = { conversation: ConversationDetail; viewerId: string; hasInvite: boolean };

export function InvitePreviewSetting(props: Props) {
  const { conversation, viewerId } = props;
  if (!viewerId || !(conversation.type === "group" || conversation.type === "channel") ||
    conversation.myStatus !== "active" || !(conversation.myRole === "owner" || conversation.myRole === "admin")) return null;
  return <Setting key={JSON.stringify([viewerId, conversation.id])} {...props} />;
}

function Setting({ conversation, viewerId, hasInvite }: Props) {
  const { t, language } = useI18n();
  const labels = invitePreviewLabels(language);
  const cache = useQueryClient();
  const actualViewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache), () => undefined);
  const description = useId();
  const missing = useId();
  const inFlight = useRef(false);
  const key = trpc.chat.getConversation.queryKey({ conversationId: conversation.id });
  const enabled = conversation.publicInvitePreview === true;
  const save = useMutation(trpc.chat.setPublicInvitePreview.mutationOptions({
    onSuccess: async ({ enabled: confirmed }) => {
      await cache.cancelQueries({ queryKey: key, exact: true });
      const current = cachedViewer(cache);
      if (current !== undefined && current !== viewerId) return;
      cache.setQueryData(key, data => data ? { ...data, publicInvitePreview: confirmed } : data);
      await cache.invalidateQueries({ queryKey: key, exact: true });
    },
    onSettled: () => { inFlight.current = false; },
  }));
  if (actualViewer !== undefined && actualViewer !== viewerId) return null;
  const requiresLink = !hasInvite && !enabled;
  const disabled = save.isPending || requiresLink;
  return (
    <div className="mt-3 rounded-xl border border-border bg-muted/30 px-3 py-2">
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
        <span className="min-w-0 flex-1 wrap-anywhere">{labels.title}</span>
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          disabled={disabled}
          aria-describedby={requiresLink ? `${description} ${missing}` : description}
          className="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full border border-border bg-muted before:absolute before:start-0.5 before:top-0.5 before:size-4 before:rounded-full before:bg-muted-foreground checked:border-primary checked:bg-primary checked:before:start-[22px] checked:before:bg-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-65 forced-colors:appearance-auto forced-colors:before:hidden"
          onChange={event => {
            const requested = event.currentTarget.checked;
            if (inFlight.current || requested === enabled || (requested && !hasInvite)) return;
            const current = cachedViewer(cache);
            if (current !== undefined && current !== viewerId) return;
            inFlight.current = true;
            save.mutate({ conversationId: conversation.id, viewerId, enabled: requested });
          }}
        />
      </label>
      <p id={description} className="text-sm leading-5 text-muted-foreground">{labels.warning}</p>
      {requiresLink && <p id={missing} className="mt-1 text-sm font-medium text-muted-foreground">{labels.linkMissing}</p>}
      {save.isPending && <p role="status" className="mt-1 text-sm text-muted-foreground">{t("common.saving")}</p>}
      {save.isError && <p role="alert" className="mt-1 text-sm text-destructive">{labels.saveError}</p>}
    </div>
  );
}
