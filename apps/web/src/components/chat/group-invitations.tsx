import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { groupInviteInboxCopy } from "@/lib/i18n/group-invite-inbox";
import { groupCanRetireEncryptedFiles } from "@/lib/i18n/group-file-notice";
import { GroupFileNotice } from "./group-file-notice";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";

// A request is not a conversation. Do not fetch a thread, avatar, latest
// message or roster here; only render text intentionally sent to this viewer.
export function GroupInvitations({ viewerId }: { viewerId: string }) {
  const noticePrefix = useId();
  const cache = useQueryClient();
  const activeViewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache));
  const owner = activeViewer === viewerId;
  const { t, tError, language, formatNumber } = useI18n();
  const copy = groupInviteInboxCopy(language);
  const input = { viewerId };
  const key = trpc.groupInvitations.list.queryKey(input);
  const list = useQuery({
    ...trpc.groupInvitations.list.queryOptions(input),
    enabled: owner,
    placeholderData: undefined,
    gcTime: 0,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });
  const reply = useMutation(trpc.groupInvitations.respond.mutationOptions({
    onSuccess: async (result, variables) => {
      if (cachedViewer(cache) !== variables.viewerId) return;
      await cache.cancelQueries({ queryKey: key, exact: true });
      if (cachedViewer(cache) !== variables.viewerId) return;
      cache.setQueryData(key, data => data?.filter(item => item.id !== variables.id));
      if (variables.action === "decline") toast.success(t("chat.requestDeclined"));
      else if (result.conversationId) toast.success(t("chat.joined"));
      else toast.error(t("auth.joinUnavailable"));
      await Promise.all([
        cache.invalidateQueries({ queryKey: key, exact: true }),
        ...(result.conversationId ? [cache.invalidateQueries({ queryKey: trpc.chat.listConversations.pathKey() })] : []),
      ]);
    },
    onError: (error, variables) => {
      if (cachedViewer(cache) !== variables.viewerId) return;
      toast.error(tError(error));
      void cache.invalidateQueries({ queryKey: key, exact: true });
    },
  }));
  function respond(id: string, action: "accept" | "decline") {
    if (cachedViewer(cache) === viewerId && !reply.isPending) reply.mutate({ viewerId, id, action });
  }

  if (!owner || (!list.isError && !list.data?.length)) return null;
  return (
    <section aria-label={copy.heading} className="mb-3 min-w-0 rounded-xl border border-border bg-card px-3 py-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Mail aria-hidden="true" className="size-4 shrink-0 text-primary-text" />
        {copy.heading}{!list.isError && list.data && <span className="ms-auto text-muted-foreground">{formatNumber(list.data.length)}</span>}
      </h3>
      {list.isError ? (
        <div className="mt-2 text-sm">
          <p role="status">{t("chat.loadError")}</p>
          <Button type="button" variant="outline" className="mt-2 min-h-11" onClick={() => void list.refetch()}>{t("common.tryAgain")}</Button>
        </div>
      ) : (
        <ul className="mt-1 max-h-[45dvh] divide-y divide-border overflow-y-auto overscroll-contain">
          {list.data?.map(item => (
            <li key={item.id} className="min-w-0 py-2.5">
              <p className="text-xs text-muted-foreground">{t(item.type === "channel" ? "chat.channel" : "chat.group")}</p>
              <p className="font-semibold [overflow-wrap:anywhere]"><bdi>{item.name || t("contentUi.unnamedConversation")}</bdi></p>
              {(item.transport === "native-required" || item.transport === "native-policy-required") && <><p className="text-sm font-medium">{item.transport==="native-policy-required"&&item.nativePolicyConverted!==true?nativeRequiredLegacyCopy(language).frozen:nativeRequiredCopy(language).required}</p><p className="text-xs text-muted-foreground">{nativeRequiredCopy(language).invitation}</p></>}
              <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {copy.inviter}: <bdi>{item.inviterName}</bdi>{item.inviterUsername && <> (<bdi>@{item.inviterUsername}</bdi>)</>}
              </p>
              {groupCanRetireEncryptedFiles(item) && <GroupFileNotice id={noticePrefix + item.id} kind="beforeJoin" />}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" className="min-h-11" aria-describedby={groupCanRetireEncryptedFiles(item) ? noticePrefix + item.id : undefined} disabled={reply.isPending||(item.transport==="native-policy-required"&&item.nativePolicyConverted!==true)} onClick={() => respond(item.id, "accept")}>{t("chat.accept")}</Button>
                <Button type="button" variant="outline" className="min-h-11" disabled={reply.isPending} onClick={() => respond(item.id, "decline")}>{t("chat.decline")}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
