import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { declaredThreadTransport, retainThreadTransport, readStoredThreadTransport, storeClosedThreadTransport, THREAD_TRANSPORT_EVENT } from "@/lib/e2ee/native-thread-transport";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { conversationCutoverBuild } from "@/lib/e2ee/pilot-config";
import { beginPrivateConversation, nativeRequiredCreationBuild, nativeRequiredCreationInput } from "@/lib/e2ee/private-entry";
import { Button } from "@blabber/ui/components/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@blabber/ui/components/dropdown-menu";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive, ArchiveRestore, BellOff, Check, ChevronDown, Hash, MessageSquarePlus, MoreHorizontal, Pin, PinOff, Plus,
  Radio, Search, SquareArrowOutUpRight, Users, X,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/user-avatar";
import {
  conversationFolders, conversationTimeKind, filterConversations, formatClockTime,
  previewKind, sortConversations,
} from "@/lib/chat-ui";
import { formatDate } from "@/lib/format";
import { conversationFiltersExpandedByDefault } from "@/lib/feed-ui";
import { useI18n } from "@/lib/i18n";
import { useModal } from "@/lib/use-modal";
import { EmptyState } from "@/components/empty-state";
import { MessagesSkeleton } from "@/components/skeletons";
import { undoToast } from "@/components/undo-toast";
import { trpc } from "@/utils/trpc";
import { groupInviteInboxCopy } from "@/lib/i18n/group-invite-inbox";
import { GroupFileNotice } from "./group-file-notice";
import { GroupInvitations } from "./group-invitations";
import { OfficialConversationRow } from "./official-inbox";
import { officialInboxCopy } from "@/lib/i18n/official-inbox";
import { ConversationListAvatar } from "./conversation-list-avatar";
import { conversationAvatarKey, conversationImagesScopeKey } from "./conversation-images";

import { RichText } from "@/components/rich-text";
import { richTextSnippet } from "@/lib/rich-text/parser";
import {
  chat, conversationImage, conversationName, openMiniChat, pollIntervalMs, useChatEvents,
  useRealtimeConnected,
  type ChatMessage, type ConversationSummary,
} from "./chat-api";

type FolderFilter = "all" | "archived" | "requests" | string;

type PersonHit = { id: string; name: string; username: string | null; image: string | null };

function usePeopleSearch(query: string) {
  const result = useQuery({
    ...trpc.user.search.queryOptions({ query, sort: "newest" }),
    enabled: query.trim().length >= 2,
  });
  return { ...result, data: (result.data ?? []) as unknown as PersonHit[] };
}

function MemberPicker({
  selected,
  onToggle,
  maxSelected,
}: {
  selected: { id: string; name: string }[];
  onToggle: (person: { id: string; name: string }) => void;
  maxSelected?:number;
}) {
  const { t, language,formatNumber } = useI18n();
  const copy = groupInviteInboxCopy(language);
  const [query, setQuery] = useState("");
  const people = usePeopleSearch(query);
  return (
    <div>
      <label className="block text-sm font-medium" htmlFor="chat-member-search">{copy.invitePeople}{maxSelected!=null && <span className="ms-2 tabular-nums text-muted-foreground">{formatNumber(selected.length)}/{formatNumber(maxSelected)}</span>}</label>
      <p className="mt-1 text-xs text-muted-foreground" id="chat-member-consent">{copy.consent}</p>
      <input
        id="chat-member-search"
        aria-describedby="chat-member-consent"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("chat.searchPeople")}
        className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
      />
      {selected.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-1">
          {selected.map((person) => (
            <button
              key={person.id}
              type="button"
              aria-label={t("contentUi.deselect", { name: person.name })}
              onClick={() => onToggle(person)}
              className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1 rounded-xl bg-accent px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="truncate">{person.name}</span> <X className="size-3 shrink-0" aria-hidden="true" />
            </button>
          ))}
        </p>
      )}
      {query.trim().length >= 2 && people.isPending && (
        <p className="mt-2 text-sm text-muted-foreground" role="status">{t("common.loading")}</p>
      )}
      {query.trim().length >= 2 && people.isError && (
        <p className="mt-2 text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
      )}
      {query.trim().length >= 2 && !people.isPending && !people.isError && people.data.length === 0 && (
        <p className="mt-2 text-sm text-muted-foreground">{t("chat.noResults")}</p>
      )}
      <ul className="mt-1 divide-y divide-border">
        {(people.data ?? []).slice(0, 6).map((person) => {
          const isSelected = selected.some((p) => p.id === person.id);
          return (
            <li key={person.id}>
              <button
                type="button"
                aria-pressed={isSelected}
                disabled={!isSelected && maxSelected!=null && selected.length>=maxSelected}
                onClick={() => onToggle({ id: person.id, name: person.name })}
                className="flex min-h-11 w-full cursor-pointer items-center gap-3 py-2 text-left hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <UserAvatar name={person.name} image={person.image} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{person.name}</span>
                  {person.username && <span className="block truncate text-xs text-muted-foreground">@{person.username}</span>}
                </span>
                {isSelected && <Check className="size-5 text-primary-text" aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CreateDialog({
  kind,
  onClose,
}: {
  kind: "group" | "channel";
  onClose: () => void;
}) {
  const { t, tError, language } = useI18n();
  const nativeRequired=kind==="group"&&nativeRequiredCreationBuild;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const modalRef = useModal<HTMLFormElement>(true, onClose);

  const create = useMutation(
    (kind === "group" ? chat.createGroup : chat.createChannel).mutationOptions({
      onSuccess: async (result: { conversationId?: string; id?: string }) => {
        toast.success(t("chat.created"));
        await queryClient.invalidateQueries();
        onClose();
        const id = result.conversationId ?? result.id;
        if (id) void navigate({ to: "/messages/$conversationId", params: { conversationId: id } });
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );

  function submit() {
    if (create.isPending) return;
    if (!name.trim()) {
      toast.error(t("chat.nameRequired"));
      return;
    }
    if (kind === "group") {
      create.mutate({ name: name.trim(), description: description.trim() || undefined, memberIds: members.map((m) => m.id), ...nativeRequiredCreationInput() });
    } else {
      create.mutate({ name: name.trim(), description: description.trim() || undefined, isPublic });
    }
  }

  return (
    <OverlayPortal>
    <div
      className="fixed inset-0 z-(--layer-overlay) flex items-end justify-center bg-black/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
      role="presentation"
      onClick={onClose}
    >
      <form
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label={kind === "group" ? t("chat.newGroup") : t("chat.newChannel")}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-dialog) sm:max-h-[92dvh]"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); submit(); }}
      >
        <div className="flex shrink-0 items-center justify-between px-5 pt-5 pb-3">
          <h3 className="text-[17px] leading-6 font-semibold">{kind === "group" ? t("chat.newGroup") : t("chat.newChannel")}</h3>
          <button type="button" aria-label={t("common.close")} onClick={onClose} className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-5">
          <div>
            <label className="block text-sm font-medium" htmlFor="chat-create-name">
              {kind === "group" ? t("chat.groupName") : t("chat.channelName")}
            </label>
            <input id="chat-create-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} autoFocus className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15" />
          </div>
          <div>
            <label className="block text-sm font-medium" htmlFor="chat-create-description">{t("chat.description")}</label>
            <textarea id="chat-create-description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder={t("chat.descriptionPlaceholder")} rows={2} className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15" />
          </div>
          {kind === "channel" ? (
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
              <span>{t("chat.publicChannel")}</span>
              <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="size-5 accent-[var(--primary)]" />
            </label>
          ) : (
            <>
              {nativeRequired && <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">{nativeRequiredCopy(language).newGroup}</p>}
              <MemberPicker
              selected={members}
              maxSelected={nativeRequired?3:conversationCutoverBuild?7:undefined}
              onToggle={(person) =>
                setMembers((current) =>
                  current.some((p) => p.id === person.id)
                    ? current.filter((p) => p.id !== person.id)
                    : (nativeRequired && current.length>=3) || (conversationCutoverBuild && current.length>=7) ? current : [...current, person],
                )
              }
            /></>
          )}
        </div>
        <div className="flex shrink-0 gap-2 border-t border-border px-5 py-3">
          <Button type="submit" className="min-h-11 rounded-full bg-foreground font-semibold text-background hover:bg-foreground/90" disabled={create.isPending || !name.trim()}>
            {create.isPending ? t("chat.creating") : t("chat.create")}
          </Button>
          <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </div>
      </form>
    </div>
    </OverlayPortal>
  );
}

export function ConversationList({
  activeId,
  officialSelected = false,
  myId,
  initialInvite,
}: {
  activeId?: string;
  officialSelected?: boolean;
  myId?: string;
  initialInvite?: string;
}) {
  const { t, tError, language, formatNumber } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [folder, setFolder] = useState<FolderFilter>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [createKind, setCreateKind] = useState<"group" | "channel" | null>(null);
  const joinNoticeId = useId();
  const [inviteCode, setInviteCode] = useState(initialInvite ?? "");
  const [showInvite, setShowInvite] = useState(Boolean(initialInvite));
  const [filtersOpen, setFiltersOpen] = useState<boolean | null>(null);
  const [transportRevision,bumpTransportRevision]=useState(0);
  const transportFor=(item:ConversationSummary)=>retainThreadTransport(myId?readStoredThreadTransport(myId,item.id):"legacy",declaredThreadTransport(item));
  useEffect(()=>{
    const changed=(event:Event)=>{if(event.type==="storage"){const key=(event as StorageEvent).key;if(key!==null&&(!key.startsWith("incommon:thread-closed:v1:")||key.endsWith(":probe")))return;}bumpTransportRevision(value=>value+1);};
    window.addEventListener("storage",changed);window.addEventListener(THREAD_TRANSPORT_EVENT,changed);
    return()=>{window.removeEventListener("storage",changed);window.removeEventListener(THREAD_TRANSPORT_EVENT,changed);};
  },[]);

  const listInput =
    folder === "archived"
      ? { archived: true }
      : folder !== "all" && folder !== "requests"
        ? { folder }
        : {};
  const realtimeConnected = useRealtimeConnected();
  const listQuery = useQuery({
    ...chat.listConversations.queryOptions(listInput),
    refetchInterval: pollIntervalMs(realtimeConnected, 5000, 60_000),
    enabled: folder !== "requests",
  });
  const allQuery = useQuery({
    ...chat.listConversations.queryOptions({}),
    // Same query key as listQuery in the "all" folder: a second
    // interval would just double-trigger the same fetch.
    refetchInterval: folder === "all" ? false : pollIntervalMs(realtimeConnected, 30_000, 60_000),
  });
  const requestsQuery = useQuery({
    ...chat.listRequests.queryOptions(),
    enabled: folder === "requests",
    refetchInterval: pollIntervalMs(realtimeConnected, 5000, 30_000),
  });
  const globalSearch = useQuery({
    ...chat.searchMessages.queryOptions({ query: query.trim() }),
    enabled: !unreadOnly && query.trim().length >= 2,
  });

  useChatEvents((event) => {
    if (event.type === "conversation") {
      // Another admin's image edit, a rename, or a membership change all
      // share this event. Reset only this row's avatar (the thread owns
      // the full-image key); a hidden row re-reads lazily when shown.
      if (myId && event.conversationId) {
        void queryClient.resetQueries({
          queryKey: conversationAvatarKey(myId, event.conversationId),
          exact: true,
        });
      }
      void queryClient.invalidateQueries({ queryKey: [["chat"]] });
      return;
    }
    if (event.type === "resync" && myId) {
      // Events missed during the drop may include image changes; visible
      // rows re-read now, hidden rows lazily on show.
      void queryClient.resetQueries({ queryKey: conversationImagesScopeKey(myId) });
    }
    if (["message", "read", "reaction", "live", "resync"].includes(event.type)) {
      void queryClient.invalidateQueries({ queryKey: [["chat"]] });
    }
  }, myId);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: [["chat"]] });
  };
  const mySettings = useMutation(
    chat.updateMySettings.mutationOptions({
      onSuccess: invalidate,
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const respondRequest = useMutation(
    chat.respondRequest.mutationOptions({
      onSuccess: async (_result: unknown, variables: { accept: boolean }) => {
        toast.success(variables.accept ? t("chat.requestAccepted") : t("chat.requestDeclined"));
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const joinByInvite = useMutation(
    chat.joinByInvite.mutationOptions({
      onSuccess: async (result: { conversationId: string }) => {
        toast.success(t("chat.joined"));
        await invalidate();
        void navigate({ to: "/messages/$conversationId", params: { conversationId: result.conversationId } });
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );

  useEffect(()=>{
    if(!myId)return;
    for(const item of [...((listQuery.data?.items??[]) as ConversationSummary[]),...((allQuery.data?.items??[]) as ConversationSummary[]),...((requestsQuery.data?.items??requestsQuery.data??[]) as ConversationSummary[])]){
      const mode=declaredThreadTransport(item);
      if(mode!=="legacy")storeClosedThreadTransport(myId,item.id,mode);
    }
  },[myId,listQuery.data,allQuery.data,requestsQuery.data]);
  const items = useMemo(() => {
    const raw = (listQuery.data?.items ?? []) as ConversationSummary[];
    const matching = filterConversations(raw, query).map(item=>transportFor(item)!=="legacy"?{...item,lastMessage:null,lastMessageAt:null,unreadCount:0}:item);
    return sortConversations(unreadOnly ? matching.filter(item => item.unreadCount > 0) : matching);
  // Re-evaluate the non-secret closure watermark on either tab's closure event.
  }, [listQuery.data, query, unreadOnly, myId, transportRevision]);
  const folders = useMemo(
    () => conversationFolders((allQuery.data?.items ?? []) as ConversationSummary[]),
    [allQuery.data],
  );
  const requests = (requestsQuery.data?.items ?? requestsQuery.data ?? []) as ConversationSummary[];
  const searchHits = ((globalSearch.data?.items ?? globalSearch.data ?? []) as (ChatMessage & { conversationId:string })[]).filter(hit=>{
    const item=((allQuery.data?.items??[]) as ConversationSummary[]).find(candidate=>candidate.id===hit.conversationId);
    const known=myId?readStoredThreadTransport(myId,hit.conversationId):"legacy";
    return retainThreadTransport(known,declaredThreadTransport(item))==="legacy";
  });

  // The system thread is not a DM and has no unread, archived or folder
  // state. Never synthesize a user, unread badge, timestamp or presence.
  const officialQuery = query.trim().replace(/^@/, "").toLocaleLowerCase(language);
  const showOfficial = Boolean(myId) && folder === "all" && !unreadOnly &&
    officialInboxCopy[language][0].toLocaleLowerCase(language).includes(officialQuery);

  const timeLabel = (iso: string | null) => {
    const info = conversationTimeKind(iso);
    if (!info || !iso) return "";
    if (info.kind === "today") return formatClockTime(iso, language);
    if (info.kind === "yesterday") return t("chat.yesterday");
    if (info.kind === "week") return formatDate(iso, language, { weekday: "short" });
    return formatDate(iso, language, { day: "numeric", month: "short" });
  };

  const preview = (item: ConversationSummary) => {
    const mode=transportFor(item);
    if(mode==="native-policy-required")return item.nativePolicyConverted===true&&item.transport==="native-policy-required"?nativeRequiredCopy(language).required:nativeRequiredLegacyCopy(language).frozen;
    if(mode==="native-required")return nativeRequiredCopy(language).required;
    if(mode==="native")return nativeCutoverCopy(language).list;
    if(mode==="matrix"){
      const copy=secureContinuationCopy(language);
      return item.plaintextWritesClosed&&item.legacyArchiveVisible?copy.archive:copy.title;
    }
    if(mode!=="legacy")return t("chat.loadError");
    const kind = previewKind(item.lastMessage);
    const text =
      kind === "text"
        ? richTextSnippet(item.lastMessage?.content ?? "", { spoilerPlaceholder: t("format.spoilerHidden") })
        : kind === "photo"
          ? t("chat.previewPhoto")
          : kind === "video"
            ? t("chat.previewVideo")
            : kind === "audio"
              ? t("chat.previewAudio")
              : kind === "file"
                ? t("chat.previewFile")
                : kind === "sticker"
                  ? t("chat.previewSticker")
                  : kind === "poll"
                    ? t("chat.previewPoll")
                    : t("chat.previewEmpty");
    if (item.lastMessage && item.lastMessage.senderId === myId) return t("chat.youPrefix", { text });
    if (item.type !== "dm" && item.lastMessage) {
      const sender = item.participants.find((p) => p.id === item.lastMessage?.senderId);
      if (sender) return `${sender.nickname || sender.name}: ${text}`;
    }
    return text;
  };

  const chip = (value: FolderFilter, label: string) => (
    <button
      key={value}
      type="button"
      aria-pressed={folder === value}
      onClick={() => setFolder(value)}
      className={cn(
        "min-h-11 shrink-0 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
        folder === value ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground",
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-col">
      {myId && <GroupInvitations key={myId} viewerId={myId} />}
      {showInvite && (
        <form
          className="mb-3 flex flex-wrap items-center gap-x-2 px-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (inviteCode.trim()) joinByInvite.mutate({ token: inviteCode.trim() });
          }}
        >
          <input
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            placeholder={t("chat.inviteCode")}
            aria-label={t("chat.inviteCode")}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 font-mono text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          <Button type="submit" aria-describedby={inviteCode.trim() ? joinNoticeId : undefined} className="min-h-11 shrink-0 rounded-full bg-foreground font-semibold text-background hover:bg-foreground/90" disabled={joinByInvite.isPending || !inviteCode.trim()}>
            {t("chat.join")}
          </Button>
          {inviteCode.trim() && <GroupFileNotice id={joinNoticeId} kind="beforeJoin" fullRow />}
        </form>
      )}

      <div className="flex min-w-0 flex-wrap items-stretch gap-2 px-1">
        <div className="relative min-w-0 flex-[1_1_8rem]">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search.title")}
            aria-label={t("chat.searchPlaceholder")}
            className="min-h-11 w-full rounded-xl border border-border bg-secondary py-2 ps-9 pe-3 text-base outline-none transition-colors duration-150 motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" aria-label={t("chat.create")} title={t("chat.create")}
            className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-card hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" />}>
            <Plus className="size-5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="max-w-[calc(100vw-2rem)]">
            <DropdownMenuItem className="min-h-11" onClick={() => beginPrivateConversation(() => setCreateKind("group"))}><Users aria-hidden="true" />{t("chat.newGroup")}</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onClick={() => setCreateKind("channel")}><Radio aria-hidden="true" />{t("chat.newChannel")}</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onClick={() => setShowInvite(v => !v)}><MessageSquarePlus aria-hidden="true" />{t("chat.joinByInvite")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {folder !== "requests" && (
          <button
            type="button"
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly(value => !value)}
            className="min-h-11 min-w-11 max-w-full rounded-xl border border-border bg-card px-3 text-sm font-medium [overflow-wrap:anywhere] hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary-text"
          >
            {t("chat.unread")}
          </button>
        )}
      </div>

      {(() => {
        // Filters proportional to the list (A18): a few conversations
        // get one toggle instead of a row of chips; the chips stay
        // reachable (requests/archived/custom folders) either way.
        const expanded =
          filtersOpen ??
          conversationFiltersExpandedByDefault({
            total: (allQuery.data?.items ?? []).length,
            customFolders: folders.length,
            folder,
          });
        return (
          <div className="px-1 py-2">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls="conversation-folders"
              onClick={() => setFiltersOpen(!expanded)}
              className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              {t("chat.foldersLabel")}
              <ChevronDown className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
            {expanded && (
              <div id="conversation-folders" className="mt-1 flex gap-1 overflow-x-auto overscroll-x-contain" role="group" aria-label={t("chat.foldersLabel")}>
                {chip("all", t("chat.folderAll"))}
                {chip("requests", t("chat.folderRequests"))}
                {chip("archived", t("chat.folderArchived"))}
                {folders.map((name) => chip(name, name))}
              </div>
            )}
          </div>
        );
      })()}

      {!unreadOnly && query.trim().length >= 2 && searchHits.length > 0 && (
        <section className="mb-3 rounded-2xl border border-border bg-card shadow-(--shadow-card)" aria-label={t("chat.searchResults")}>
          <h3 className="border-b border-border px-4 py-2 text-sm font-semibold">{t("chat.searchResults")}</h3>
          <ul className="divide-y divide-border">
            {searchHits.slice(0, 10).map((hit) => (
              <li key={hit.id}>
                <Link
                  to="/messages/$conversationId"
                  params={{ conversationId: hit.conversationId }}
                  className="block px-4 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="font-semibold">{hit.sender?.name}</span>
                  <span className="block truncate text-muted-foreground">{hit.content ? <RichText content={hit.content} mode="snippet" /> : null}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="min-h-0 overflow-y-auto rounded-2xl border border-border bg-card shadow-(--shadow-card)">
        {folder === "requests" ? (
          requestsQuery.isPending ? (
            <MessagesSkeleton />
          ) : requests.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t("chat.requestsEmpty")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {requests.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <UserAvatar name={conversationName(item, myId) || "?"} image={conversationImage(item, myId)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{conversationName(item, myId) || t("contentUi.unnamedConversation")}</span>
                    <span className="block truncate text-sm text-muted-foreground">{preview(item)}</span>
                    <span className="block text-xs text-muted-foreground">{t("chat.requestFrom")}</span>
                    {(transportFor(item)==="native-required"||transportFor(item)==="native-policy-required") && <span className="block text-xs text-muted-foreground">{nativeRequiredCopy(language).invitation}</span>}
                  </span>
                  <span className="ml-auto flex shrink-0 flex-wrap gap-1">
                    <Button type="button" className="min-h-11 rounded-full font-semibold" disabled={respondRequest.isPending||(transportFor(item)==="native-policy-required"&&(item.transport!=="native-policy-required"||item.nativePolicyConverted!==true||item.plaintextWritesClosed!==true))} onClick={() => respondRequest.mutate({ conversationId: item.id, accept: true })}>
                      {t("chat.accept")}
                    </Button>
                    <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={respondRequest.isPending} onClick={() => respondRequest.mutate({ conversationId: item.id, accept: false })}>
                      {t("chat.decline")}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )
        ) : <>
          {listQuery.isPending ? (
            <MessagesSkeleton />
          ) : listQuery.isError ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
              <Button type="button" variant="outline" className="mt-3 min-h-11 rounded-full font-semibold" onClick={() => void listQuery.refetch()}>
                {t("common.tryAgain")}
              </Button>
            </div>
          ) : items.length === 0 && !showOfficial ? (
            <EmptyState
              illustration="messages"
              title={query ? t("chat.noResults") : unreadOnly ? t("room.noUnread") : t("chat.emptyTitle")}
              body={query || unreadOnly ? undefined : t("chat.emptyBody")}
            />
          ) : null}
          <ul className="divide-y divide-border empty:hidden">
            {!listQuery.isPending && !listQuery.isError && items.map((item) => {
              const name = conversationName(item, myId) || t("contentUi.unnamedConversation");
              const mode=transportFor(item);
              const unread = mode==="legacy"&&item.unreadCount > 0;
              return (
                <li key={item.id} className={cn(activeId === item.id && "bg-primary/5")}>
                  <div className="group flex items-center gap-1 px-2 py-1">
                    <Link
                      to="/messages/$conversationId"
                      params={{ conversationId: item.id }}
                      aria-current={activeId === item.id ? "page" : undefined}
                      aria-label={`${name}${mode!=="legacy" ? `, ${preview(item)}` : ""}${unread ? `, ${t("chat.unread")}` : ""}`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="relative shrink-0">
                        <ConversationListAvatar conversation={item} name={name} viewerId={myId} />
                        {item.type === "channel" && (
                          <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full bg-accent text-primary-text ring-1 ring-border">
                            <Hash className="size-3" aria-hidden="true" />
                          </span>
                        )}
                        {item.type === "group" && (
                          <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full bg-accent text-primary-text ring-1 ring-border">
                            <Users className="size-3" aria-hidden="true" />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className={cn("min-w-0 flex-1 truncate text-sm", unread ? "font-semibold" : "font-medium")} title={name}>{name}</span>
                          {item.pinned && <Pin className="size-3.5 shrink-0 text-primary-text" aria-label={t("chat.pinnedConversation")} />}
                          {item.muted && <BellOff className="size-3.5 shrink-0 text-muted-foreground" aria-label={t("chat.muted")} />}
                          <time className={cn("shrink-0 text-xs tabular-nums", unread ? "font-semibold text-primary-text" : "text-muted-foreground")}>
                            {mode==="legacy" && timeLabel(item.lastMessageAt ?? item.lastMessage?.createdAt ?? null)}
                          </time>
                        </span>
                        <span className="flex items-center gap-2">
                          <span className={cn("min-w-0 flex-1 truncate text-sm", unread ? "font-medium text-foreground" : "text-muted-foreground")}>
                            {preview(item)}
                          </span>
                          {unread && (
                            <span className="flex min-h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-foreground px-1 text-[0.625rem] font-semibold tabular-nums text-background">
                              {item.unreadCount > 99 ? `${formatNumber(99)}+` : formatNumber(item.unreadCount)}
                            </span>
                          )}
                        </span>
                      </span>
                    </Link>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <button
                            type="button"
                            aria-label={`${t("chat.conversationActions")}: ${name}`}
                            title={t("chat.conversationActions")}
                            className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                          />
                        }
                      >
                        <MoreHorizontal className="size-5" aria-hidden="true" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" sideOffset={8} className="w-56">
                        {(mode==="legacy"||mode==="matrix")&&<DropdownMenuItem className="min-h-11 cursor-pointer text-sm" onClick={() => {
                          if (window.matchMedia("(width < 48rem)").matches) {
                            toast.info(t("room.miniChatPhone"));
                            void navigate({ to: "/messages/$conversationId", params: { conversationId: item.id } });
                          } else {
                            openMiniChat(item.id, myId);
                          }
                        }}>
                          <SquareArrowOutUpRight className="size-[18px]" aria-hidden="true" />
                          {t("chat.miniChat")}
                        </DropdownMenuItem>}
                        <DropdownMenuCheckboxItem
                          className="min-h-11 cursor-pointer text-sm"
                          checked={Boolean(item.pinned)}
                          disabled={mySettings.isPending}
                          onCheckedChange={() => mySettings.mutate({ conversationId: item.id, pinned: !item.pinned })}
                        >
                          {item.pinned ? <PinOff className="size-[18px]" aria-hidden="true" /> : <Pin className="size-[18px]" aria-hidden="true" />}
                          {item.pinned ? t("chat.unpinConversation") : t("chat.pinConversation")}
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuCheckboxItem
                          className="min-h-11 cursor-pointer text-sm"
                          checked={Boolean(item.archived)}
                          disabled={mySettings.isPending}
                          onCheckedChange={() => {
                            const nextArchived = !item.archived;
                            mySettings.mutate(
                              { conversationId: item.id, archived: nextArchived },
                              {
                                onSuccess: () =>
                                  undoToast({
                                    message: t(nextArchived ? "design.conversationArchived" : "design.conversationUnarchived"),
                                    undoLabel: t("design.undo"),
                                    onUndo: () =>
                                      mySettings.mutate({ conversationId: item.id, archived: item.archived }),
                                  }),
                              },
                            );
                          }}
                        >
                          {item.archived ? <ArchiveRestore className="size-[18px]" aria-hidden="true" /> : <Archive className="size-[18px]" aria-hidden="true" />}
                          {item.archived ? t("chat.unarchive") : t("chat.archive")}
                        </DropdownMenuCheckboxItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              );
            })}
            {showOfficial && <OfficialConversationRow selected={officialSelected} />}
          </ul>
        </>}
      </div>

      {createKind && <CreateDialog kind={createKind} onClose={() => setCreateKind(null)} />}
    </div>
  );
}
