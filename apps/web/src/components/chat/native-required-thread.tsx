import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@blabber/ui/components/button";
import { ArrowLeft, Users, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/user-avatar";
import { ConfirmAccountAction } from "@/components/account/confirm-account-action";
import { useI18n } from "@/lib/i18n";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { canShowNativeLegacyArchive } from "@/lib/e2ee/native-thread-transport";
import { NativeLegacyArchiveDisclosure } from "./native-closed-thread";
import { NativeHeldSchedulesDisclosure } from "./native-held-schedules";
import { groupInviteInboxCopy } from "@/lib/i18n/group-invite-inbox";
import { nativeDevicePath, nativeGroupEnabled, nativeGroupWide16Enabled } from "@/lib/e2ee/native-dm-config";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import { chat, conversationName, type ConversationDetail } from "./chat-api";
import { GroupFileNotice } from "./group-file-notice";
import { groupCanRetireEncryptedFiles } from "@/lib/i18n/group-file-notice";
import { NativeCutoverGate } from "./native-cutover-gate";

type Props = {
  ownerId: string;
  conversationId: string;
  conversation: ConversationDetail;
  showBack?: boolean;
  policyMode?: boolean;
  onChanged: () => void;
};

// An authenticated detail GET can advertise wider capacity without exposing
// keys or granting write authority. A closed converted group may still ask the
// separately signed V3 endpoint for its actual capacity if the hint is absent.
function setupLimit(conversation: ConversationDetail): 4 | 8 {
  return nativeGroupWide16Enabled() && conversation.transport === "native-policy-required" &&
    conversation.nativePolicyConverted === true && conversation.plaintextWritesClosed === true &&
    conversation.type === "group" && conversation.isPublic !== true ? 8 : 4;
}
function memberLimit(conversation: ConversationDetail): 4 | 8 {
  return conversation.nativeWide16Available === true ? setupLimit(conversation) : 4;
}

// This management disclosure only touches group membership metadata. It must
// never mount legacy settings, composer, message searches, calls or media writes.
function RequiredMembers({ ownerId, conversation, onChanged, frozen }: Pick<Props, "ownerId" | "conversation" | "onChanged"> & {frozen:boolean}) {
  const { t, tError, language } = useI18n();
  const copy = nativeRequiredCopy(language), invite = groupInviteInboxCopy(language);
  const id = useId();
  const cache = useQueryClient(), navigate = useNavigate();
  const [query, setQuery] = useState("");
  const noticeId = groupCanRetireEncryptedFiles(conversation) ? id + "-file-notice" : undefined;
  const active = conversation.participants.filter(person => person.status === "active");
  const admin = conversation.myRole === "owner" || conversation.myRole === "admin";
  const owner = conversation.myRole === "owner";
  const canInvite = !frozen && active.length < memberLimit(conversation) &&
    (admin || conversation.myRole === "moderator");
  const current = () => cachedViewer(cache) === ownerId;
  // Metadata UI may lag; server independently enforces the current role,
  // membership limits and recipient privacy before creating an invitation.
  const people = useQuery({
    ...trpc.user.search.queryOptions({ query: query.trim(), sort: "newest" }),
    enabled: canInvite && query.trim().length >= 2 && current(),
  });
  const errors = (error: unknown) => { if (current()) toast.error(tError(error)); };
  const invited = useMutation(chat.addMembers.mutationOptions({
    onSuccess: () => { if (current()) { toast.success(invite.delivery); setQuery(""); onChanged(); } },
    onError: errors,
  }));
  const remove = useMutation(chat.removeMember.mutationOptions({
    onSuccess: () => { if (current()) { toast.success(t("chat.memberRemoved")); onChanged(); } },
    onError: errors,
  }));
  const role = useMutation(chat.setRole.mutationOptions({
    onSuccess: () => { if (current()) { toast.success(t("chat.roleUpdated")); onChanged(); } },
    onError: errors,
  }));
  const leave = useMutation(chat.leave.mutationOptions({
    onSuccess: () => { if (current()) { onChanged(); void navigate({ to: "/messages" }); } },
    onError: errors,
  }));
  const busy = invited.isPending || remove.isPending || role.isPending || leave.isPending;
  return <section className="space-y-3 p-3 sm:p-4" aria-label={t("chat.members", { count: active.length })}>
    <p className="text-sm text-muted-foreground">{copy.restartBoundary}</p>
    {noticeId && <GroupFileNotice id={noticeId} />}
    <ul className="divide-y divide-border">
      {active.map(person => <li className="flex flex-col gap-2 py-2 sm:flex-row sm:items-start" key={person.id}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <UserAvatar name={person.name} image={person.image} size="sm"/>
          <div className="min-w-0">
            <p className="break-words text-sm font-medium"><bdi>{person.nickname || person.name}</bdi>{person.id === ownerId && <span className="text-muted-foreground"> ({t("common.you")})</span>}</p>
            <p className="text-xs text-muted-foreground">{person.role === "owner" ? t("chat.roleOwner") : person.role === "admin" ? t("chat.roleAdmin") : person.role === "moderator" ? t("admin.roleModerator") : t("chat.roleMember")}</p>
          </div>
        </div>
        {admin && person.id !== ownerId && person.role !== "owner" && <div className="flex flex-wrap gap-2">
          {owner && !frozen && <Button type="button" variant="outline" className="min-h-11" disabled={busy} aria-describedby={noticeId} onClick={() => current() && role.mutate({ conversationId: conversation.id, userId: person.id, role: person.role === "admin" ? "member" : "admin" })}>{person.role === "admin" ? t("chat.makeMember") : t("chat.makeAdmin")}</Button>}
          <ConfirmAccountAction label={t("chat.removeMember")} question={t("contentUi.removeMember", {name: person.name})} descriptionId={noticeId} disabled={busy} onConfirm={() => { if(current()) remove.mutate({conversationId: conversation.id, userId: person.id}); }}/>
        </div>}
      </li>)}
    </ul>
    {canInvite && <div className="space-y-2 border-t border-border pt-3">
      <label htmlFor={id} className="text-sm font-semibold">{invite.invitePeople}</label>
      <p className="text-xs text-muted-foreground" id={id + "-consent"}>{invite.consent} {copy.invitation}</p>
      <input id={id} aria-describedby={[id + "-consent",noticeId].filter(Boolean).join(" ")} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("chat.searchPeople")} className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base"/>
      {query.trim().length >= 2 && people.isPending && <p role="status" className="text-sm">{t("common.loading")}</p>}
      {query.trim().length >= 2 && people.isError && <p role="alert" className="text-sm text-destructive">{t("chat.loadError")}</p>}
      <ul className="divide-y divide-border">
        {query.trim().length >= 2 && (people.data ?? []).filter(person => person.id !== ownerId && !conversation.participants.some(member => member.id === person.id)).slice(0,6).map(person => <li className="flex flex-wrap items-center gap-2 py-2" key={person.id}>
          <UserAvatar name={person.name} image={person.image} size="sm"/>
          <span className="min-w-0 flex-1 break-words text-sm"><bdi>{person.name}</bdi></span>
          <Button type="button" variant="outline" className="min-h-11" disabled={busy} aria-label={invite.invitePeople + ": " + person.name} aria-describedby={noticeId} onClick={() => current() && canInvite && invited.mutate({ conversationId: conversation.id, userIds: [person.id] })}>{invite.invitePeople}</Button>
        </li>)}
      </ul>
    </div>}
    <ConfirmAccountAction label={t("chat.leave")} question={t("chat.leaveConfirm")} descriptionId={noticeId} disabled={busy} onConfirm={() => {if(current()) leave.mutate({ conversationId: conversation.id }); }}/>
  </section>;
}

export function NativeRequiredThread({ ownerId, conversationId, conversation, showBack, onChanged, policyMode = false }: Props) {
  const { t, tError, language } = useI18n();
  const copy = nativeRequiredCopy(language), old = nativeRequiredLegacyCopy(language, setupLimit(conversation)), cutover = nativeCutoverCopy(language);
  const cache = useQueryClient(), navigate = useNavigate();
  const [membersOpen, setMembersOpen] = useState(false);
  const current = () => cachedViewer(cache) === ownerId;
  const exact = policyMode
    ? conversation.transport === "native-policy-required" &&
      typeof conversation.nativePolicyConverted === "boolean" &&
      (conversation.nativePolicyConverted === false || conversation.plaintextWritesClosed === true)
    : conversation.transport === "native-required" && conversation.plaintextWritesClosed === true;
  const frozen = policyMode && conversation.nativePolicyConverted !== true;
  const usable = exact && !frozen;
  const mayReadArchive = policyMode && canShowNativeLegacyArchive("native-policy-required",conversation);
  const respond = useMutation(chat.respondRequest.mutationOptions({
    onSuccess: (_result: unknown, variables: {accept:boolean}) => {
      if(!current()) return;
      toast.success(t(variables.accept ? "chat.requestAccepted" : "chat.requestDeclined"));
      onChanged();
      if(!variables.accept) void navigate({to:"/messages"});
    },
    onError: (error: unknown) => {if(current()) toast.error(tError(error));},
  }));
  const active = exact && conversation.myStatus === "active";
  const request = exact && conversation.type === "dm" && conversation.myStatus === "request";
  const activeCount = conversation.participants.filter(person => person.status === "active").length;
  const enough = activeCount >= 2;
  const group = active && conversation.type === "group" && conversation.isPublic !== true;
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-native-required-thread="true" data-native-policy-required={policyMode?"true":undefined}>
    <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
      {showBack && <Link to="/messages" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-primary-text focus-visible:outline-2 focus-visible:outline-ring lg:hidden" aria-label={t("chat.backToList")}><ArrowLeft className="size-5" aria-hidden="true"/></Link>}
      <ShieldAlert className="size-5 shrink-0 text-muted-foreground" aria-hidden="true"/>
      <div className="min-w-0 flex-1"><h2 className="truncate font-semibold">{conversationName(conversation,ownerId)||t("contentUi.unnamedConversation")}</h2><p className="text-xs text-muted-foreground">{policyMode&&frozen?old.frozen:copy.required}</p></div>
    </header>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4">
      {!exact || (!active && !request) ? <p role="alert" className="rounded-xl border border-border p-3 text-sm text-muted-foreground">{policyMode?old.unavailable:copy.unavailable}</p>
        : request ? <section className="space-y-3 rounded-xl border border-border bg-card p-4"><h3 className="font-semibold">{t("chat.requestFrom")}</h3><p className="text-sm text-muted-foreground">{copy.invitation}</p>{frozen&&<p role="status" className="text-sm text-muted-foreground">{old.unavailable}</p>}<div className="flex flex-wrap gap-2"><Button type="button" className="min-h-11" disabled={respond.isPending||!usable} onClick={() => current() && usable && respond.mutate({conversationId,accept:true})}>{t("chat.accept")}</Button><Button type="button" variant="outline" className="min-h-11" disabled={respond.isPending} onClick={() => current() && respond.mutate({conversationId,accept:false})}>{t("chat.decline")}</Button></div></section>
         : frozen ? <section className="space-y-2 rounded-xl border border-border bg-card p-4"><p role="status" className="text-sm text-muted-foreground">{old.unavailable}</p><Button type="button" variant="outline" className="min-h-11" onClick={onChanged}>{t("common.tryAgain")}</Button></section>
        : activeCount > setupLimit(conversation) ? <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{old.tooLarge}</p>
        : !enough ? <section className="space-y-2 rounded-xl border border-border bg-card p-4"><h3 className="font-semibold">{copy.pending}</h3><p role="status" className="text-sm text-muted-foreground">{copy.waiting}</p>{!policyMode&&<p className="text-sm text-muted-foreground">{copy.boundary}</p>}<Button type="button" variant="outline" className="min-h-11" onClick={onChanged}>{t("common.tryAgain")}</Button></section>
        : <NativeCutoverGate ownerId={ownerId} conversationId={conversationId} participants={conversation.participants} closedNative requiredPending={!policyMode} requiredLegacy={policyMode} onCutoverChanged={onChanged}/>}
      {usable && active && nativeGroupEnabled() && <a href={nativeDevicePath} className="inline-flex min-h-11 max-w-full items-center rounded-lg border border-border px-3 text-sm font-medium text-primary-text">{copy.deviceTitle}</a>}
      {group && <details className="rounded-xl border border-border bg-card" open={membersOpen} onToggle={event=>setMembersOpen(event.currentTarget.open)}><summary className="flex min-h-11 cursor-pointer items-center gap-2 p-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring"><Users className="size-4" aria-hidden="true"/>{t("chat.members",{count:conversation.participants.filter(person=>person.status==="active").length})}</summary>{membersOpen && <RequiredMembers ownerId={ownerId} conversation={conversation} onChanged={onChanged} frozen={frozen}/>}</details>}
      {exact && !policyMode && <p className="text-xs text-muted-foreground">{copy.noLegacy}</p>}
      {usable && policyMode && active && <>
        <p className="text-sm text-muted-foreground">{old.boundary}</p>
        {mayReadArchive ? <>
          <NativeLegacyArchiveDisclosure ownerId={ownerId} conversationId={conversationId}/>
          <NativeHeldSchedulesDisclosure ownerId={ownerId} conversationId={conversationId}/>
        </> : <p className="rounded-lg border border-border p-3 text-sm text-muted-foreground">{cutover.archiveUnavailable}</p>}
      </>}
    </div>
  </section>;
}
