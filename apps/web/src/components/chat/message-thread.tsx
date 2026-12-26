import { Button } from "@blabber/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@blabber/ui/components/dropdown-menu";
import { AnchoredOverlay, OverlayPortal, useMediaQuery } from "@blabber/ui/components/overlay";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { cn } from "@blabber/ui/lib/utils";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft, CheckCheck, ChevronDown, Eye, FileDown, Images, Link2, Maximize, Megaphone, MessageSquare, Minimize, MoreHorizontal, Phone,
  Pin, Reply, Search, Settings2, SmilePlus, Video, X, type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { nativeGroupCutoverEnabled, nativeGroupEnabled, nativeGroupPath, nativeDmEnabled, nativeProductionBuild, nativeProductionDmEnabled, nativeDmPath } from "@/lib/e2ee/native-dm-config";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { privateSetupCopy } from "@/lib/i18n/private-messaging-setup";
import { nativeDmCopy } from "@/lib/i18n/native-dm";
import { productionGroupEnabled } from "@/lib/e2ee/native-production-group-admission";
import { NativeProductionGroupControls } from "./native-production-group-controls";
import { requiresProductionDmAdmission } from "@/lib/e2ee/native-production-admission";
import { NativeProductionAdmissionPanel } from "./native-production-admission-panel";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { UserAvatar } from "@/components/user-avatar";
import {
  canPostInConversation, conversationTimeKind, formatClockTime, groupMessages, isEmojiOnly,
  isModeratorRole, mergeMessages, normalizePollOptions, pollPercent,
} from "@/lib/chat-ui";
import { formatDate, formatDateTime, formatPercent } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { useModal } from "@/lib/use-modal";

import { estimateMessageHeight, messageStatus, reconcileMessages, windowRange } from "@/lib/chat-sync";

import {
  chat, conversationImage, conversationName, etap1, pollIntervalMs, startCall, useChatEvents,
  useRealtimeConnected,
  type ChatMessage, type ConversationDetail,
} from "./chat-api";
import { canReadConversationImages, conversationImagesKey, useConversationImages } from "./conversation-images";
import type { OptimisticSend } from "./composer";
import { ChannelComments } from "./etap1-panels";
import { ConversationSettings, wallpaperClass } from "./chat-settings";
import { ChatComposer } from "./composer";
import { ReactionPicker } from "./stickers";
import { ThreadViewport } from "./thread-viewport";
import { conversationCutoverBuild } from "@/lib/e2ee/pilot-config";
import { declaredThreadTransport, retainThreadTransport, readWritableThreadTransport, storeClosedThreadTransport, parseStoredThreadTransport, threadTransportStorageKey, THREAD_TRANSPORT_EVENT, type ThreadTransport } from "@/lib/e2ee/native-thread-transport";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { NativeRequiredThread } from "./native-required-thread";
import { NativeClosedThread } from "./native-closed-thread";
import { NativeCutoverGate, NativeCutoverSetup } from "./native-cutover-gate";
import { secureDocumentLoaded } from "@/lib/e2ee/document-boundary";
import { SecureContinuation, useSecureContinuation } from "./secure-continuation";
import "./thread-studio.css";

type Panel = "none" | "settings" | "gallery" | "search";

type ConversationAction = { label: string; icon: LucideIcon; run: () => void };

function ConversationActionsMenu({ actions, buttonClass }: { actions: ConversationAction[]; buttonClass: string }) {
  const { t } = useI18n();
  const label = t("chat.conversationActions");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger type="button" aria-label={label} title={label} className={buttonClass}>
        <MoreHorizontal className="size-5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={label} className="w-56">
        {actions.map(({ label: title, icon: Icon, run }) => (
          <DropdownMenuItem key={title} className="min-h-11 wrap-anywhere" onClick={run}>
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {title}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const ACCENT_HEX: Record<string, string> = {
  clay: "#9A3B1E",
  ink: "#26221C",
  plum: "#6B2D5B",
  ochre: "#8A5F0B",
};

function MessageText({ text, mine }: { text: string; mine?: boolean }) {
  return <RichText className="thread-message-text space-y-2" content={text} tone={mine ? "inherit" : "default"} />;
}

/** Inline message editor: original syntax, toolbar, undo/redo, fullscreen. */
function MessageEditForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (content: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [content, setContent] = useState(initial);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editor = useRichTextEditor({ value: content, onChange: setContent, textareaRef });
  const fullscreen = useFullscreen<HTMLDivElement>();
  return (
    <div
      ref={fullscreen.ref}
      className={`mt-1 w-64 max-w-full ${fullscreen.className} ${fullscreen.isFullscreen ? "overflow-y-auto bg-card p-4" : ""}`}
    >
      <textarea
        ref={textareaRef}
        value={content}
        onChange={(event) => editor.onValueChange(event.target.value)}
        onKeyDown={(event) => editor.handleKeyDown(event)}
        aria-label={t("chat.editMessage")}
        rows={3}
        autoFocus
        className="w-full rounded-xl border border-border bg-card px-3 py-2 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
      />
      <RichTextToolbar
        editor={editor}
        className="-ml-2 mt-1"
        fullscreen={{ isFullscreen: fullscreen.isFullscreen, onToggle: () => void fullscreen.toggle() }}
      />
      <div className="mt-1 flex gap-2">
        <Button type="button" className="min-h-11 rounded-full font-semibold" disabled={!content.trim()} onClick={() => onSave(content.trim())}>
          {t("common.save")}
        </Button>
        <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

function MessageMedia({ message }: { message: ChatMessage }) {
  const { t } = useI18n();
  if (!message.mediaUrl) return null;
  if (message.mediaType === "image" || message.mediaType === "gif" || message.mediaType === "sticker") {
    return (
      <a href={message.mediaUrl} target="_blank" rel="noreferrer noopener" className="block">
        <img src={message.mediaUrl} alt={message.mediaName ?? t("chat.previewPhoto")} className="block h-auto max-h-80 max-w-full rounded-lg object-contain" loading="lazy" decoding="async" />
      </a>
    );
  }
  if (message.mediaType === "video") {
    return <video src={message.mediaUrl} controls preload="metadata" className="block aspect-video max-h-80 w-80 max-w-full rounded-lg bg-muted" aria-label={t("chat.previewVideo")} />;
  }
  if (message.mediaType === "audio") {
    return <audio src={message.mediaUrl} controls preload="metadata" className="w-56 max-w-full" aria-label={t("chat.previewAudio")} />;
  }
  return (
    <a
      href={message.mediaUrl}
      target="_blank"
      rel="noreferrer noopener"
      className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-card-foreground underline-offset-4 hover:underline"
    >
      <FileDown className="size-5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{message.mediaName ?? t("chat.previewFile")}</span>
    </a>
  );
}

type ThreadProps = {
  conversationId: string;
  myId?: string;
  compact?: boolean;
  showBack?: boolean;
  /** Mounted only by the isolated secure route; never opens an ordinary writer. */
  isolatedNative?: boolean;
};
type ThreadRow = ChatMessage & { senderId: string; onConfirmed?: () => void };

export function MessageThread(props: ThreadProps) {
  const cache=useQueryClient();
  const viewer=useSyncExternalStore(subscribeViewer,()=>cachedViewer(cache));
  // Unmount both the full and floating writer immediately if its account
  // is lost or replaced, even before an old route has finished navigating.
  if (!props.myId || viewer!==props.myId) return null;
  // Also isolate optimistic rows, reply targets and the separate edit form.
  return <TransportThread key={JSON.stringify([props.myId, props.conversationId])} {...props} myId={props.myId} />;
}

function TransportThread(props: ThreadProps & {myId:string}) {
  const {conversationId,myId,showBack}=props;
  const {t,language}=useI18n();const queryClient=useQueryClient();const realtimeConnected=useRealtimeConnected();
  const conversationQuery=useQuery({
    ...chat.getConversation.queryOptions({conversationId}),
    ...(nativeProductionDmEnabled()?{refetchOnMount:"always" as const}:{}),
    refetchInterval:!nativeProductionBuild&&nativeGroupEnabled()?5_000:pollIntervalMs(realtimeConnected,5000,60_000),
  });
  const detail=conversationQuery.data as ConversationDetail|undefined;
  const conversation=detail?.id===conversationId?detail:undefined;
  const [observed,setObserved]=useState<ThreadTransport>(()=>readWritableThreadTransport(myId,conversationId));
  const mode=retainThreadTransport(observed,declaredThreadTransport(conversation));
  // Render-time derivation prevents a one-render resurrection from stale query
  // data. Persist this marker before child interactions, and share it across tabs.
  if(mode!==observed)setObserved(mode);
  useLayoutEffect(()=>{if(mode!=="legacy"){const persisted=storeClosedThreadTransport(myId,conversationId,mode);setObserved(previous=>retainThreadTransport(previous,persisted));}},[mode,myId,conversationId]);
  useEffect(()=>{
    const storage=(event:StorageEvent)=>{if(event.key===threadTransportStorageKey(myId,conversationId))setObserved(previous=>retainThreadTransport(previous,parseStoredThreadTransport(event.newValue)));};
    const sameDocument=(event:Event)=>{const detail=(event as CustomEvent<{ownerId?:string;conversationId?:string;mode?:string}>).detail;if(detail?.ownerId===myId&&detail.conversationId===conversationId)setObserved(previous=>retainThreadTransport(previous,parseStoredThreadTransport(detail.mode??null)));};
    window.addEventListener("storage",storage);window.addEventListener(THREAD_TRANSPORT_EVENT,sameDocument);
    return()=>{window.removeEventListener("storage",storage);window.removeEventListener(THREAD_TRANSPORT_EVENT,sameDocument);};
  },[myId,conversationId]);
  const onChanged=()=>{void conversationQuery.refetch();void queryClient.invalidateQueries({queryKey:[["chat"]]});};
  const onNativeClosed=()=>{const persisted=storeClosedThreadTransport(myId,conversationId,"native");setObserved(previous=>retainThreadTransport(previous,persisted));onChanged();};
  useChatEvents(event=>{if(mode!=="legacy"&&mode!=="matrix"&&(event.type==="resync"||(event.conversationId===conversationId&&event.type==="conversation"))){onChanged();void queryClient.invalidateQueries({queryKey:["native-legacy-archive",myId,conversationId]});void queryClient.invalidateQueries({queryKey:["native-held-schedules",myId,conversationId]});}}, myId);
  const waitingForFreshPolicy=conversation && nativeProductionDmEnabled() && (conversation.type==="dm"||conversation.type==="group") && conversation.isPublic!==true && !conversationQuery.isFetchedAfterMount && !conversationQuery.isError;
  if((waitingForFreshPolicy || conversationQuery.isPending) && conversationQuery.fetchStatus==="paused") return <p role="status" className="p-4 text-sm text-muted-foreground">{t("offline.heading")}</p>;
  if(conversationQuery.isPending || waitingForFreshPolicy)return <div className="space-y-3 p-4" role="status" aria-label={t("chat.loading")}>
    {showBack&&<Link to="/messages" aria-label={t("chat.backToList")} className="grid min-h-11 min-w-11 place-items-center rounded-lg lg:hidden"><ArrowLeft className="size-5" aria-hidden="true"/></Link>}
    <Skeleton className="h-11 w-48 max-w-full"/><Skeleton className="h-16 w-3/4"/><Skeleton className="ml-auto h-16 w-2/3"/>
  </div>;
  if(conversationQuery.isError||!conversation)return <div className="px-4 py-10 text-center"><p role="alert" className="text-sm text-destructive">{t("chat.loadError")}</p><div className="mt-4 flex flex-wrap justify-center gap-2"><Button type="button" variant="outline" className="min-h-11" onClick={()=>void conversationQuery.refetch()}>{t("common.tryAgain")}</Button>{showBack&&<Button type="button" variant="ghost" className="min-h-11 lg:hidden" render={<Link to="/messages"/>}>{t("chat.backToList")}</Button>}</div></div>;
  if (props.isolatedNative) {
    // The secure document has its own CSP. It may read canonical metadata,
    // but no ordinary composer, Matrix continuation or alternate route mounts
    // here, even for an attacker-selected channel/legacy conversation ID.
    const privateHuman=(conversation.type==="dm"||((!nativeProductionDmEnabled()||productionGroupEnabled())&&conversation.type==="group"))&&conversation.isPublic!==true;
    if (!secureDocumentLoaded() || !nativeGroupEnabled() || !privateHuman || props.compact)
      return <p role="alert" className="p-4 text-sm text-muted-foreground">{nativeRequiredCopy(language).unavailable}</p>;
    if (mode==="legacy") {
      if (conversation.transport!=="legacy" || conversation.plaintextWritesClosed!==false || conversation.myStatus!=="active" || !nativeGroupCutoverEnabled() || conversationCutoverBuild)
        return <p role="alert" className="p-4 text-sm text-muted-foreground">{nativeCutoverCopy(language).unavailable}</p>;
      return <section className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4"><h2 className="font-semibold">{conversationName(conversation,myId)||t("contentUi.unnamedConversation")}</h2><NativeCutoverGate ownerId={myId} conversationId={conversationId} productionGroup={conversation.type==="group"&&productionGroupEnabled()} participants={conversation.participants} closedNative={false} onNativeClosed={onNativeClosed} onCutoverChanged={onChanged}/></section>;
    }
    if (mode!=="native-required" && mode!=="native-policy-required" && mode!=="native")
      return <p role="alert" className="p-4 text-sm text-muted-foreground">{nativeCutoverCopy(language).unavailable}</p>;
  }
  if(props.compact&&(mode==="native-required"||mode==="native-policy-required"))return <section className="space-y-3 p-4"><p className="text-sm text-muted-foreground">{mode==="native-policy-required"&&conversation.nativePolicyConverted!==true?nativeRequiredLegacyCopy(language).frozen:nativeRequiredCopy(language).required}</p><Link to="/messages/$conversationId" params={{conversationId}} className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm text-primary-text">{nativeRequiredCopy(language).setup}</Link></section>;
  if(mode==="native-required"||mode==="native-policy-required")return <NativeRequiredThread policyMode={mode==="native-policy-required"} ownerId={myId} conversationId={conversationId} conversation={conversation} showBack={showBack} onChanged={onChanged}/>;
  // Keep the crypto engine single-surface. A compact preview links into
  // the canonical verified thread instead of opening a competing Wire writer.
  if(props.compact && mode!=="legacy")return <section className="space-y-3 p-4">
    <p className="text-sm text-muted-foreground">{mode==="native" && conversation.transport==="native" && conversation.plaintextWritesClosed===true ? nativeCutoverCopy(language).list : mode==="matrix" ? secureContinuationCopy(language).title : nativeCutoverCopy(language).unavailable}</p>
    <Link to="/messages/$conversationId" params={{conversationId}} className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm text-primary-text">{t("chat.openFull")}</Link>
  </section>;
  if(mode!=="legacy"&&mode!=="matrix")return <NativeClosedThread ownerId={myId} conversationId={conversationId} conversation={conversation} mode={mode} showBack={showBack} onChanged={onChanged}/>;
  return <ScopedThread {...props} conversationQuery={conversationQuery} forcedMatrixClosed={mode==="matrix"} onNativeClosed={onNativeClosed} onCutoverChanged={onChanged}/>;
}

function ScopedThread({
  conversationId,
  myId,
  compact,
  showBack,
  conversationQuery,
  forcedMatrixClosed,
  onNativeClosed,
  onCutoverChanged,
}: ThreadProps & { myId: string;conversationQuery:UseQueryResult<any,any>;forcedMatrixClosed:boolean;onNativeClosed:()=>void;onCutoverChanged:()=>void }) {
  const { t, tError, language, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const reducedActions = useMediaQuery("(width < 48rem), (pointer: coarse)");
  const [panel, setPanel] = useState<Panel>("none");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // Keep the anchor through dismissal so keyboard focus can return
  // to the same button even if the opening menu has already unmounted.
  const [reactionPicker, setReactionPicker] = useState<{
    messageId: string;
    opener: HTMLElement;
    fromMenu: boolean;
    open: boolean;
  } | null>(null);
  const closeReactionPicker = () => setReactionPicker(current => current?.open ? { ...current, open: false } : current);
  const actionId = useId();
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [forwardFor, setForwardFor] = useState<string | null>(null);
  const forwardModalRef = useModal(forwardFor !== null, () => setForwardFor(null));
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [galleryKind, setGalleryKind] = useState<"media" | "links" | "files">("media");
  const [searchQuery, setSearchQuery] = useState("");
  const fullscreen = useFullscreen();
  const [legacyWriterAllowed,setLegacyWriterAllowed]=useState(false);
  const [optimistic, setOptimistic] = useState<ThreadRow[]>([]);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const [scrollState, setScrollState] = useState({ scrollTop: 0, viewportHeight: 800, following: true });
  const typingTimers = useRef(new Map<string, number>());

  // SSE events invalidate these queries as they happen; polling is
  // only the fallback for a dead stream (slow safety net otherwise).
  const realtimeConnected = useRealtimeConnected();
  const conversation = conversationQuery.data as ConversationDetail | undefined;
  const observedContinuation = useSecureContinuation(myId,conversationId,conversation);
  const continuation = forcedMatrixClosed ? {...observedContinuation, closed:true,readOnly:true} : observedContinuation;
  const conversationImages = useConversationImages(myId, conversationId,
    (!compact || panel === "settings") && conversationQuery.isSuccess && canReadConversationImages(conversation));

  const messagesQuery = useInfiniteQuery({
    ...chat.messages.infiniteQueryOptions(
      { conversationId },
      { getNextPageParam: (lastPage: { nextCursor?: string | null }) => lastPage.nextCursor ?? undefined },
    ),
    refetchInterval: pollIntervalMs(realtimeConnected, 5000, 60_000),
  });
  const messages = useMemo<ThreadRow[]>(
    () =>
      mergeMessages(
        (messagesQuery.data?.pages ?? []).map(
          (page: { items: ChatMessage[] }) =>
            page.items.map((message) => ({ ...message, senderId: message.sender.id })),
        ),
      ),
    [messagesQuery.data],
  );
  const mergedMessages = useMemo(
    () => reconcileMessages(messages, optimistic),
    [messages, optimistic],
  );
  const groups = useMemo(() => groupMessages(mergedMessages), [mergedMessages]);
  // History windowing (Etap 1): long threads render only the visible
  // slice of groups, spacers keep the scroll height honest.
  const groupHeights = useMemo(
    () =>
      groups.map(
        (group) =>
          40 + group.messages.reduce((sum, message) => sum + estimateMessageHeight(message), 0),
      ),
    [groups],
  );
  const virtualized = groups.length > 40;
  const range = virtualized
    ? windowRange({
        heights: groupHeights,
        viewportHeight: scrollState.viewportHeight,
        scrollTop: scrollState.following
          ? Math.max(0, groupHeights.reduce((sum, height) => sum + height, 0) - scrollState.viewportHeight)
          : scrollState.scrollTop,
        overscan: 6,
      })
    : { start: 0, end: groups.length, topSpacer: 0, bottomSpacer: 0 };
  const visibleGroups = groups.slice(range.start, range.end);
  const pinned = messages.filter((message) => message.pinnedAt && !message.deleted);
  const syncQuery = useQuery({
    ...etap1.syncState.queryOptions({ conversationId }),
    refetchInterval: pollIntervalMs(realtimeConnected, 15_000, 60_000),
  });
  const syncItems = (syncQuery.data?.items ?? []) as {
    userId: string;
    lastDeliveredAt: string | null;
    lastReadAt: string | null;
  }[];
  const otherSync = syncItems.filter((item) => item.userId !== myId);
  const markDelivered = useMutation(
    etap1.markDelivered.mutationOptions({ onError: () => undefined }),
  );
  const retrySend = useMutation(
    chat.sendMessage.mutationOptions({
      networkMode: "always",
      retry: false,
      onSuccess: () => {
        // Keep the bubble until an authoritative thread read replaces it.
        // ACK and refetch are independent; removing it here makes it blink.
        void queryClient.invalidateQueries({ queryKey: [["chat"]] }).catch(() => undefined);
      },
      onError: (_error: unknown, variables: { clientMessageId?: string }) => {
        setOptimistic((rows) =>
          rows.map((row) =>
            row.clientMessageId === variables.clientMessageId
              ? { ...row, localStatus: "error" as const }
              : row,
          ),
        );
      },
    }),
  );

  // Scoped: a chat event/mutation must not refetch every active
  // query in the app (shell, feed, …) — that was the tRPC batch flood.
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: [["chat"]] });
    await queryClient.invalidateQueries({ queryKey: [["etap1"]] });
  };
  const mutationOptions = (success?: string) => ({
    onSuccess: async () => {
      if (success) toast.success(success);
      setMenuFor(null);
      await invalidate();
    },
    onError: (error: unknown) => toast.error(tError(error)),
  });
  const { mutate: markRead } = useMutation(chat.markRead.mutationOptions({ onError: () => undefined }));
  const acknowledgeLatest = useCallback(() => markRead({ conversationId }), [markRead, conversationId]);
  const respondRequest=useMutation(chat.respondRequest.mutationOptions({
    onSuccess: (_result:unknown,input:{accept:boolean})=>{
      if(cachedViewer(queryClient)!==myId)return;
      toast.success(t(input.accept?"chat.requestAccepted":"chat.requestDeclined"));onCutoverChanged();
    },
    onError:(error:unknown)=>{if(cachedViewer(queryClient)===myId)toast.error(tError(error));},
  }));
  const editMessage = useMutation(chat.editMessage.mutationOptions(mutationOptions(t("chat.messageEdited"))));
  const deleteMessage = useMutation(chat.deleteMessage.mutationOptions(mutationOptions(t("chat.messageDeleted"))));
  const pinMessage = useMutation(
    chat.pinMessage.mutationOptions({
      onSuccess: async (_result: unknown, variables: { pinned: boolean }) => {
        toast.success(variables.pinned ? t("chat.pinnedToast") : t("chat.unpinnedToast"));
        setMenuFor(null);
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const react = useMutation(chat.react.mutationOptions(mutationOptions()));
  const forwardMessage = useMutation(chat.forwardMessage.mutationOptions(mutationOptions(t("chat.forwardedToast"))));
  const vote = useMutation(chat.voteChatPoll.mutationOptions(mutationOptions()));
  const favorite = useMutation(chat.favoriteMessage.mutationOptions(mutationOptions(t("chat.favoriteAdded"))));
  const subscribe = useMutation(chat.subscribe.mutationOptions(mutationOptions(t("chat.subscribedToast"))));
  const unsubscribe = useMutation(chat.unsubscribe.mutationOptions(mutationOptions(t("chat.unsubscribedToast"))));

  // Drop optimistic rows the server has confirmed (same clientMessageId).
  useEffect(() => {
    const confirmed = new Set(
      messages.filter((message) => message.mine).map((message) => message.clientMessageId).filter(Boolean),
    );
    if (!confirmed.size || !optimistic.length) return;
    for (const row of optimistic) {
      if (row.clientMessageId && confirmed.has(row.clientMessageId)) row.onConfirmed?.();
    }
    setOptimistic((rows) =>
      rows.some((row) => row.clientMessageId && confirmed.has(row.clientMessageId))
        ? rows.filter((row) => !(row.clientMessageId && confirmed.has(row.clientMessageId)))
        : rows,
    );
  }, [messages, optimistic]);

  const lastMessageId = messages[messages.length - 1]?.id;
  useChatEvents((event) => {
    if (event.type === "resync") {
      // Stream reconnected after a drop: refetch everything (Etap 1).
      void invalidate();
      if(!continuation.readOnly) markDelivered.mutate({ conversationId });
      return;
    }
    if (event.conversationId !== conversationId) return;
    if (event.type === "typing") {
      const name = event.name ?? conversation?.participants.find((p) => p.id === event.userId)?.name;
      if (!name || event.userId === myId) return;
      setTypingNames((names) => (names.includes(name) ? names : [...names, name]));
      const existing = typingTimers.current.get(name);
      if (existing) window.clearTimeout(existing);
      typingTimers.current.set(
        name,
        window.setTimeout(() => setTypingNames((names) => names.filter((n) => n !== name)), 4000),
      );
    } else if (event.type === "conversation") {
      // Membership and image changes share this event. Clear any
      // previous blob immediately and recheck its read permission.
      void queryClient.resetQueries({ queryKey: conversationImagesKey(myId, conversationId), exact: true });
      void queryClient.invalidateQueries({ queryKey: chat.getConversation.queryOptions({ conversationId }).queryKey, exact: true });
    } else if (
      ["message", "message-edited", "message-deleted", "read", "delivered", "reaction", "channel-comment"].includes(
        event.type,
      )
    ) {
      if (event.type === "message" && event.userId !== myId && !continuation.readOnly) {
        markDelivered.mutate({ conversationId });
      }
      void invalidate();
    }
  }, myId);

  const galleryQuery = useQuery({
    ...chat.gallery.queryOptions({ conversationId, kind: galleryKind }),
    enabled: panel === "gallery",
  });
  const searchResults = useQuery({
    ...chat.searchMessages.queryOptions({ query: searchQuery.trim(), conversationId }),
    enabled: panel === "search" && searchQuery.trim().length >= 2,
  });
  const forwardTargets = useQuery({
    ...chat.listConversations.queryOptions({}),
    enabled: forwardFor !== null,
  });

  if (conversationQuery.isPending) {
    return (
      <div className="space-y-3 p-4" role="status" aria-label={t("chat.loading")}>
        {showBack && (
          <Link
            to="/messages"
            aria-label={t("chat.backToList")}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-primary-text hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring lg:hidden"
          >
            <ArrowLeft className="size-5" aria-hidden="true" />
          </Link>
        )}
        <Skeleton className="h-11 w-48 max-w-full" />
        <Skeleton className="h-16 w-3/4" />
        <Skeleton className="ml-auto h-16 w-2/3" />
      </div>
    );
  }
  if (conversationQuery.isError || !conversation) {
    return (
      <div className="px-4 py-10 text-center">
        <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => void conversationQuery.refetch()}>
            {t("common.tryAgain")}
          </Button>
          {showBack && (
            <Button type="button" variant="ghost" className="min-h-11 rounded-full font-semibold lg:hidden" render={<Link to="/messages" />}>
              {t("chat.backToList")}
            </Button>
          )}
        </div>
      </div>
    );
  }

  // A persistent cutover permanently closes the legacy transport, even when
  // the secure deployment is unavailable. Render only authoritative old rows
  // (not optimistic text, pending retries, write actions or the old composer).
  const continuationPanel = <SecureContinuation
    ownerId={myId} conversationId={conversationId} continuation={continuation}
    onChanged={()=>void conversationQuery.refetch()}
  />;
  if (continuation.readOnly) {
    const name=conversationName(conversation,myId) || t("contentUi.unnamedConversation");
    const archive=secureContinuationCopy(language);
    return <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        {showBack && <Link to="/messages" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-primary-text focus-visible:outline-2 focus-visible:outline-ring lg:hidden" aria-label={t("chat.backToList")}><ArrowLeft className="size-5" aria-hidden="true"/></Link>}
        <h2 className="min-w-0 truncate font-semibold">{name}</h2>
      </header>
      {continuationPanel}
      <section aria-label={archive.archive} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-4">
        {(!continuation.closed || (conversation.plaintextWritesClosed===true && conversation.legacyArchiveVisible === true)) && <>
          {messagesQuery.hasNextPage && <Button variant="outline" type="button" className="min-h-11" disabled={messagesQuery.isFetchingNextPage} onClick={()=>void messagesQuery.fetchNextPage()}>{t("chat.loadEarlier")}</Button>}
          {messagesQuery.isPending ? <p role="status">{t("common.loading")}</p> : messagesQuery.isError ? <p role="alert">{t("chat.loadError")}</p> : messages.length===0 ? <p>{t("chat.emptyThread")}</p> : null}
          {messages.filter(message=>!message.deleted).map(message=><article key={message.id} className="min-w-0 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap items-baseline gap-2 text-sm"><bdi className="font-semibold">{message.sender.name}</bdi><time className="text-xs text-muted-foreground" dateTime={message.createdAt}>{formatDateTime(message.createdAt,language)}</time></div>
            {message.content && <MessageText text={message.content}/>}
            <MessageMedia message={message}/>
            {message.poll && <p className="wrap-anywhere text-sm">{message.poll.question}</p>}
          </article>)}
        </>}
      </section>
    </section>;
  }

  const name = conversationName(conversation, myId) || t("contentUi.unnamedConversation");
  // Same rule the API enforces (canWriteInConversation): channel
  // moderators post too, subscribers and non-active members never do.
  const canPost = canPostInConversation(conversation.type, conversation.myRole, conversation.myStatus);
  const Heading = showBack ? "h1" : "h2";
  const peer = conversation.type === "dm" ? conversation.participants.find((person) => person.id !== myId) : undefined;
  // No legacy composer (including mini chat), edits or outgoing retries while
  // the account’s encrypted default is active or its read is unresolved.
  // This is a local UX guard, never a substitute for the server cutover fence.
  const requiresAdmission=requiresProductionDmAdmission(nativeProductionDmEnabled(),conversation);
  const groupAdmission=conversation.type==="group" && conversation.isPublic!==true && conversation.myStatus==="active" && productionGroupEnabled();
  // Do not flash the old composer when a stale cache/older server didn't
  // positively classify this private thread. Public channels stay independent.
  // The backend separately enforces all submission paths.
  const possiblePrivate=(conversation.type==="dm"||conversation.type==="group") && conversation.isPublic!==true;
  const required=conversation.privateMessagingRequired===true;
  const unknown=possiblePrivate && nativeProductionDmEnabled() && typeof conversation.privateMessagingRequired!=="boolean";
  const canWriteLegacy=!required && !unknown && (!(requiresAdmission||groupAdmission)||legacyWriterAllowed);
  const nativeCopy = nativeDmCopy(language);
  const subtitle = conversation.type === "dm"
    ? (peer?.username ? `@${peer.username}` : null)
    : t(conversation.type === "channel" ? "chat.subscribers" : "chat.members", { count: conversation.participants.length });
  const banner = !compact && panel === "none" ? conversationImages.banner : null;
  const announcement = panel === "none" ? conversation.announcement?.trim() : null;
  const canModerate = isModeratorRole(conversation.myRole) && conversation.myStatus === "active";
  const readers = conversation.participants.filter(
    (person) =>
      person.id !== myId &&
      person.lastReadAt &&
      messages.some((m) => m.mine && new Date(person.lastReadAt!) >= new Date(m.createdAt)),
  );
  const lastMineId = [...messages].reverse().find((m) => m.mine && !m.deleted)?.id;
  const iconButton =
    "thread-header-button flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-accent hover:text-card-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:text-card-foreground";
  const messageAction =
    "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-accent hover:text-card-foreground focus-visible:outline-2 focus-visible:outline-ring aria-expanded:bg-accent aria-expanded:text-card-foreground disabled:cursor-not-allowed disabled:opacity-40";
  const togglePanel = (next: Exclude<Panel, "none">) => setPanel(current => current === next ? "none" : next);
  const conversationActions: ConversationAction[] = [
    ...(conversation.type === "dm" ? [{ label: t("chat.videoCall"), icon: Video, run: () => startCall(conversationId, "video", name, myId) }] : []),
    { label: t("chat.searchInConversation"), icon: Search, run: () => togglePanel("search") },
    { label: t("chat.gallery"), icon: Images, run: () => togglePanel("gallery") },
    { label: fullscreen.isFullscreen ? t("chat.exitFullscreen") : t("chat.fullscreen"), icon: fullscreen.isFullscreen ? Minimize : Maximize, run: () => void fullscreen.toggle() },
    { label: t("chat.settings"), icon: Settings2, run: () => togglePanel("settings") },
  ];

  const dayLabel = (iso: string) => {
    const info = conversationTimeKind(iso);
    if (info?.kind === "today") return t("chat.today");
    if (info?.kind === "yesterday") return t("chat.yesterday");
    return formatDate(iso, language, { weekday: "long", day: "numeric", month: "long" });
  };

  return (
    <div
      ref={fullscreen.ref}
      className={cn("thread-studio flex min-h-0 min-w-0 flex-1 flex-col bg-card", fullscreen.className)}
      data-conversation-color={conversation.color && ACCENT_HEX[conversation.color] ? conversation.color : undefined}
      style={
        conversation.color && ACCENT_HEX[conversation.color]
          ? ({ "--primary": ACCENT_HEX[conversation.color], "--primary-foreground": "#FFFFFF" } as React.CSSProperties)
          : undefined
      }
    >
      <header className="@container/conversation min-w-0 shrink-0 border-b border-border bg-card" data-conversation-header>
        {banner && (
          <figure aria-hidden="true" data-conversation-cover className="relative m-0 h-12 overflow-hidden bg-muted @[31rem]/conversation:h-16 @[44rem]/conversation:h-24">
            <img src={banner} alt="" decoding="async" className="block h-full w-full object-cover" />
          </figure>
        )}
        <section data-conversation-identity className={cn(
          "relative flex min-w-0 items-center justify-between gap-1 px-2 py-1.5 @[36rem]/conversation:gap-3 @[36rem]/conversation:px-4 @[36rem]/conversation:py-2",
          banner && "border-t border-border/50",
        )}>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 @[36rem]/conversation:gap-2.5">
            {/* The list column only exists at lg+, so the back link also
                needs to stay available on tablets that show one pane. */}
            {showBack && (
              <Link to="/messages" aria-label={t("chat.backToList")} className={cn(iconButton, "shrink-0 lg:hidden")}>
                <ArrowLeft className="size-5" aria-hidden="true" />
              </Link>
            )}
            <UserAvatar name={name || "?"} image={conversationImages.avatar ?? conversationImage(conversation, myId)}
              size={banner ? "md" : "sm"} className={banner ? "-mt-4 ring-2 ring-card @[36rem]/conversation:-mt-6 @[36rem]/conversation:size-12 @[36rem]/conversation:ring-4" : undefined} />
            <div className="min-w-0 flex-1">
              <Heading className="truncate text-base leading-tight font-semibold tracking-tight @[36rem]/conversation:text-lg" title={name}>{name}</Heading>
              {subtitle && <p className="truncate text-xs leading-5 text-muted-foreground">{subtitle}</p>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {conversation.type === "dm" && !compact && (
              <button type="button" aria-label={t("chat.audioCall")} title={t("chat.audioCall")} className={iconButton} onClick={() => startCall(conversationId, "audio", name, myId)}>
                <Phone className="size-5" aria-hidden="true" />
              </button>
            )}
            {compact ? (
              <button type="button" aria-label={t("chat.settings")} title={t("chat.settings")} aria-pressed={panel === "settings"} className={iconButton} onClick={() => togglePanel("settings")}>
                <Settings2 className="size-5" aria-hidden="true" />
              </button>
            ) : (
              <>
                {!reducedActions && <button type="button" aria-label={t("chat.searchInConversation")} title={t("chat.searchInConversation")} aria-pressed={panel === "search"}
                  className={cn(iconButton, "hidden @[37rem]/conversation:flex")} onClick={() => togglePanel("search")}>
                  <Search className="size-5" aria-hidden="true" />
                </button>}
                <ConversationActionsMenu actions={conversationActions} buttonClass={iconButton} />
              </>
            )}
          </div>
        </section>

        {announcement && (
          <details data-conversation-announcement className="group mx-2 mb-2 min-w-0 rounded-lg border-s-2 border-s-primary-text bg-accent px-2.5 @[36rem]/conversation:mx-4">
            <summary className="flex min-h-11 min-w-0 cursor-pointer list-none items-center gap-2 rounded-md text-xs focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <Megaphone aria-hidden="true" className="size-4 shrink-0 text-primary-text" />
              <strong className="shrink-0 font-semibold">{t("chat.announcement")}</strong>
              <span className="min-w-0 flex-1 truncate text-muted-foreground group-open:invisible" aria-hidden="true">{announcement}</span>
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-primary-text transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <p className="max-h-24 overflow-y-auto overscroll-contain px-1 pb-2 text-sm leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{announcement}</p>
          </details>
        )}
      </header>

      {continuationPanel}
      {unknown && <section className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-4 py-2 text-sm"><p role="alert">{t("chat.loadError")}</p><Button type="button" variant="outline" className="min-h-11" disabled={conversationQuery.isFetching} onClick={()=>void conversationQuery.refetch()}>{t("common.tryAgain")}</Button></section>}
      {required&&!groupAdmission&&!requiresAdmission && <p role="status" className="border-b border-border bg-muted px-4 py-3 text-sm">{privateSetupCopy(language).blocked}</p>}
      {!unknown&&groupAdmission&&<NativeProductionGroupControls required={required} ownerId={myId} conversationId={conversationId} participants={conversation.participants} onLegacyWriterChange={setLegacyWriterAllowed}/>}
      {!unknown&&requiresAdmission&&<NativeProductionAdmissionPanel required={required} ownerId={myId} conversationId={conversationId} onLegacyWriterChange={setLegacyWriterAllowed}/>}
      {nativeGroupCutoverEnabled() && !conversationCutoverBuild && !compact && (conversation.type==="dm"||conversation.type==="group") && conversation.isPublic!==true && conversation.myStatus==="active" && <NativeCutoverSetup ownerId={myId} conversationId={conversationId} onNativeClosed={onNativeClosed} onCutoverChanged={onCutoverChanged}/>}
      {!nativeProductionBuild && !nativeGroupCutoverEnabled() && !nativeGroupEnabled() && nativeDmEnabled() && conversation.type === "dm" && conversation.myStatus === "active" && !conversation.plaintextWritesClosed && peer && (
        <aside className="space-y-1 border-b border-border px-3 py-2 text-sm">
          <a href={nativeDmPath(conversationId)} className="inline-flex min-h-11 items-center font-semibold text-primary-text underline underline-offset-2">{nativeCopy.title}</a>
          <p className="text-xs leading-relaxed text-muted-foreground">{nativeCopy.boundary}</p>
        </aside>
      )}
      {!nativeProductionBuild && !nativeGroupCutoverEnabled() && nativeGroupEnabled() && (conversation.type === "dm" || conversation.type === "group") && conversation.isPublic !== true && conversation.myStatus === "active" && !conversation.plaintextWritesClosed && (
        <aside className="space-y-1 border-b border-border px-3 py-2 text-sm">
          <a href={nativeGroupPath(conversationId)} className="inline-flex min-h-11 items-center font-semibold text-primary-text underline underline-offset-2">{nativeGroupCopy(language).title}</a>
          <p className="text-xs leading-relaxed text-muted-foreground">{nativeGroupCopy(language).boundary}</p>
        </aside>
      )}
      {pinned.length > 0 && (
        <p className="flex items-center gap-2 border-b border-border px-4 py-2 text-sm text-muted-foreground">
          <Pin className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
          <span className="min-w-0 truncate">{pinned[pinned.length - 1]?.content ? <RichText content={pinned[pinned.length - 1]!.content!} mode="snippet" /> : t("chat.previewFile")}</span>
        </p>
      )}
      {panel === "search" && (
        <div className="max-h-[42%] min-h-0 shrink-0 overflow-y-auto overscroll-contain border-b border-border px-4 py-3">
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("chat.searchInConversation")}
            aria-label={t("chat.searchInConversation")}
            autoFocus
            className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          <ul className="mt-2 divide-y divide-border">
            {((searchResults.data?.items ?? searchResults.data ?? []) as ChatMessage[]).map((message) => (
              <li key={message.id} className="py-2 text-sm">
                <span className="font-semibold">{message.sender?.name}</span>{" "}
                <span className="text-muted-foreground">{formatDateTime(message.createdAt, language)}</span>
                <span className="block break-words">{message.content ? <RichText content={message.content} mode="snippet" /> : null}</span>
              </li>
            ))}
          </ul>
          {searchQuery.trim().length >= 2 && (
            searchResults.isError ? <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => void searchResults.refetch()}>{t("common.tryAgain")}</Button>
            </div> : searchResults.isPending ? <p className="mt-2 text-sm text-muted-foreground" role="status">{t("common.loading")}</p> :
              !(searchResults.data?.items ?? searchResults.data)?.length && <p className="mt-2 text-sm text-muted-foreground">{t("chat.noResults")}</p>
          )}
        </div>
      )}

      {panel === "gallery" && (
        <div className="max-h-[42%] min-h-0 shrink-0 overflow-y-auto overscroll-contain border-b border-border px-4 py-3">
          <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1" role="group" aria-label={t("chat.gallery")}>
            {(
              [
                ["media", t("chat.galleryMedia")],
                ["links", t("chat.galleryLinks")],
                ["files", t("chat.galleryFiles")],
              ] as const
            ).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                aria-pressed={galleryKind === kind}
                onClick={() => setGalleryKind(kind)}
                className={cn(
                  "min-h-11 cursor-pointer rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
                  galleryKind === kind ? "bg-card font-semibold text-card-foreground shadow-sm" : "text-muted-foreground hover:text-card-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {galleryQuery.isError ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => void galleryQuery.refetch()}>{t("common.tryAgain")}</Button>
            </div>
          ) : galleryQuery.isPending ? (
            <p className="mt-3 text-sm text-muted-foreground" role="status">{t("common.loading")}</p>
          ) : !(galleryQuery.data?.items ?? galleryQuery.data)?.length ? (
            <p className="mt-3 text-sm text-muted-foreground">{t("chat.galleryEmpty")}</p>
          ) : galleryKind === "media" ? (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {((galleryQuery.data?.items ?? galleryQuery.data) as ChatMessage[]).map((item) =>
                item.mediaType === "video" ? (
                  <video key={item.id} aria-label={item.mediaName || t("chat.previewVideo")} src={item.mediaUrl ?? undefined} controls preload="metadata" className="aspect-square w-full rounded-2xl object-cover" />
                ) : (
                  <a key={item.id} href={item.mediaUrl ?? "#"} target="_blank" rel="noreferrer noopener">
                    <img src={item.mediaUrl ?? ""} alt={item.mediaName || t("chat.previewPhoto")} className="aspect-square w-full rounded-2xl object-cover" loading="lazy" />
                  </a>
                ),
              )}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {((galleryQuery.data?.items ?? galleryQuery.data) as (ChatMessage & { url?: string })[]).map((item) => (
                <li key={item.id}>
                  <a
                    href={item.url ?? item.mediaUrl ?? "#"}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex min-h-11 items-center gap-2 py-1 text-sm font-medium break-all underline-offset-4 hover:underline"
                  >
                    <Link2 className="size-4 shrink-0" aria-hidden="true" />
                    {item.mediaName ?? item.url ?? item.mediaUrl ?? item.content}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {panel === "settings" && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ConversationSettings conversation={conversation} myId={myId} images={conversationImages} />
        </div>
      )}
        <ThreadViewport
          active={panel !== "settings"}
          latestId={mergedMessages.at(-1)?.id}
          confirmedId={lastMessageId}
          onRead={acknowledgeLatest}
          onMetrics={setScrollState}
          wallpaper={wallpaperClass(conversation.wallpaper)}
        >
          {messagesQuery.hasNextPage && (
            <div className="mb-3 text-center">
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={messagesQuery.isFetchingNextPage} onClick={() => void messagesQuery.fetchNextPage()}>
                {t("chat.loadEarlier")}
              </Button>
            </div>
          )}
          {messagesQuery.isError && mergedMessages.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-center gap-2 text-center">
              <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => void messagesQuery.refetch()}>
                {t("common.tryAgain")}
              </Button>
            </div>
          )}
          {messagesQuery.isPending ? (
            <div className="space-y-3" role="status" aria-label={t("chat.loading")}>
              <Skeleton className="h-16 w-3/4" />
              <Skeleton className="ml-auto h-16 w-2/3" />
              <Skeleton className="h-12 w-1/2" />
            </div>
          ) : messagesQuery.isError && mergedMessages.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
              <Button type="button" variant="outline" className="mt-4 min-h-11 rounded-full font-semibold" onClick={() => void messagesQuery.refetch()}>
                {t("common.tryAgain")}
              </Button>
            </div>
          ) : mergedMessages.length === 0 ? (
            <div className="thread-empty-state">
              <MessageSquare aria-hidden="true" className="size-9 rounded-xl border border-border bg-card p-2 text-primary-text" />
              <p>{t("chat.emptyThread")}</p>
            </div>
          ) : (
            <>
              {range.topSpacer > 0 && <div aria-hidden="true" style={{ height: range.topSpacer }} />}
              {visibleGroups.map((group, visibleIndex) => {
              const groupIndex = range.start + visibleIndex;
              const first = group.messages[0]!;
              const showDay = groupIndex === 0 || groups[groupIndex - 1]?.dayKey !== group.dayKey;
              return (
                <div key={`${group.dayKey}-${first.id}`}>
                  {showDay && (
                    <p className="thread-day-rule">
                      <span>
                        {dayLabel(first.createdAt)}
                      </span>
                    </p>
                  )}
                  {group.messages.map((message, index) => {
                    const mine = message.mine;
                    const picker = reactionPicker?.messageId === message.id ? reactionPicker : null;
                    const moreId = `${actionId}-more-${message.id}`;
                    const pickerId = `${actionId}-reaction-${message.id}`;
                    // An optimistic row has a local receipt ID, not a server
                    // message ID. Keep its action targets in the same layout
                    // but do not let reply/react/menu actions use that local ID.
                    const pendingMessage = message.localStatus === "sending" || message.localStatus === "error";
                    const options = normalizePollOptions(message.poll);
                    const totalVotes = options.reduce((sum, option) => sum + option.votes, 0);
                    const stickerText = message.sticker ?? (message.content && isEmojiOnly(message.content) ? message.content : null);
                    return (
                      <div key={message.id} data-chat-message="" data-direction={mine ? "outgoing" : "incoming"} className={cn("thread-entry flex items-start gap-1.5 sm:gap-2", mine ? "flex-row-reverse" : "flex-row", index === 0 ? "mt-4" : "mt-1.5")}>
                        {!mine && conversation.type !== "dm" && (
                          <span className="w-8 shrink-0 self-end">
                            {index === group.messages.length - 1 && (
                              <UserAvatar name={message.sender.name} image={message.sender.image} size="sm" />
                            )}
                          </span>
                        )}
                        <div className="thread-entry-content">
                          {!mine && conversation.type !== "dm" && index === 0 && (
                            <p className="mb-0.5 px-1 text-xs font-semibold text-primary-text">{message.sender.name}</p>
                          )}
                          <div className="thread-envelope" data-compact-tools={reducedActions || undefined}>
                          <div
                            className={cn(
                              "thread-entry-bubble relative w-fit min-w-0 rounded-2xl px-3 py-2.5 text-[15px] leading-[1.5] [overflow-wrap:anywhere]",
                              message.deleted
                                ? "border border-dashed border-border text-muted-foreground italic"
                                : stickerText && !message.mediaUrl
                                  ? "bg-transparent px-1 text-5xl leading-tight"
                                  : mine
                                    ? "rounded-ee-md border border-primary-text/20 bg-[color-mix(in_srgb,var(--card)_90%,var(--primary))] text-card-foreground"
                                    : "rounded-es-md border border-border bg-card text-card-foreground",
                            )}
                          >
                            {message.forwarded && !message.deleted && (
                              <p className="text-xs font-medium">{t("chat.forwarded")}</p>
                            )}
                            {message.replyTo && !message.deleted && (
                              <p className="mb-1 line-clamp-2 rounded-lg border-s-2 border-primary-text/35 bg-muted px-2 py-1 text-xs break-words text-muted-foreground">
                                {message.replyTo.content ? <RichText content={message.replyTo.content} mode="snippet" /> : t("chat.previewFile")}
                              </p>
                            )}
                            {message.deleted ? (
                              t("chat.deletedMessage")
                            ) : (
                              <>
                                <MessageMedia message={message} />
                                {message.poll ? (
                                  <div className="w-56 max-w-full">
                                    <p className="font-semibold">{message.poll.question}</p>
                                    <div className="mt-2 space-y-1.5">
                                      {options.map((option, optionIndex) => (
                                        <button
                                          key={optionIndex}
                                          type="button"
                                          aria-pressed={message.myVote === optionIndex}
                                          disabled={!canWriteLegacy || vote.isPending}
                                          onClick={() => { if (canWriteLegacy) vote.mutate({ messageId: message.id, optionIndex }); }}
                                          className="relative block min-h-11 w-full cursor-pointer overflow-hidden rounded-xl border border-current/30 px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-ring"
                                        >
                                          <span
                                            aria-hidden="true"
                                            className="absolute inset-y-0 left-0 bg-current opacity-15"
                                            style={{ width: `${pollPercent(option.votes, totalVotes)}%` }}
                                          />
                                          <span className="relative flex justify-between gap-3">
                                            <span className="min-w-0 break-words">{option.text}</span>
                                            <span className="shrink-0 tabular-nums">{formatPercent(pollPercent(option.votes, totalVotes) / 100, language)}</span>
                                          </span>
                                        </button>
                                      ))}
                                    </div>
                                    <p className="mt-1 text-xs">{t("chat.votes", { count: totalVotes })}</p>
                                  </div>
                                ) : stickerText ? (
                                  <span>{stickerText}</span>
                                ) : message.content ? (
                                  <MessageText text={message.content} mine={mine} />
                                ) : null}
                              </>
                            )}
                            {!message.deleted && (
                              <p className={cn("mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[color:color-mix(in_srgb,var(--muted-foreground)_75%,var(--card-foreground))] tabular-nums", mine && "justify-end")}>
                                <time dateTime={message.createdAt} title={formatDateTime(message.createdAt, language)}>
                                  {formatClockTime(message.createdAt, language)}
                                </time>
                                {message.editedAt && <span>{t("common.edited")}</span>}
                                {message.pinnedAt && <Pin className="size-3" aria-label={t("common.pinned")} />}
                                {message.scheduledAt && <span>{t("chat.scheduledFor", { date: formatDateTime(message.scheduledAt, language) })}</span>}
                                {message.expiresAt && <span>{t("chat.expiresAt", { date: formatDateTime(message.expiresAt, language) })}</span>}
                                {conversation.type === "channel" && typeof message.viewCount === "number" && (
                                  <span className="inline-flex items-center gap-1">
                                    <Eye className="size-3" aria-hidden="true" />
                                    {t("chat.views", { count: message.viewCount })}
                                  </span>
                                )}
                              </p>
                            )}
                          </div>

                          {!message.deleted && canWriteLegacy && (
                            <div className="thread-entry-tools relative flex shrink-0">
                              {!reducedActions && (
                                <>
                                  <button
                                    type="button"
                                    aria-label={t("chat.react")}
                                    title={t("chat.react")}
                                    disabled={pendingMessage}
                                    aria-haspopup="dialog"
                                    aria-expanded={Boolean(picker?.open)}
                                    aria-controls={picker?.open ? pickerId : undefined}
                                    onClick={(event) => {
                                      if (picker?.open) closeReactionPicker();
                                      else setReactionPicker({
                                        messageId: message.id, opener: event.currentTarget, fromMenu: false, open: true,
                                      });
                                    }}
                                    className={messageAction}
                                  >
                                    <SmilePlus className="size-4" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t("chat.reply")}
                                    title={t("chat.reply")}
                                    disabled={pendingMessage}
                                    onClick={() => setReplyTo(message)}
                                    className={messageAction}
                                  >
                                    <Reply className="size-4" aria-hidden="true" />
                                  </button>
                                  {conversation.type === "channel" && !message.localStatus && (
                                    <button
                                      type="button"
                                      aria-label={t("etap1.comments")}
                                      title={t("etap1.comments")}
                                      aria-expanded={commentsFor === message.id}
                                      onClick={() => setCommentsFor(commentsFor === message.id ? null : message.id)}
                                      className={messageAction}
                                    >
                                      <MessageSquare className="size-4" aria-hidden="true" />
                                    </button>
                                  )}
                                </>
                              )}
                              <DropdownMenu
                                modal={false}
                                open={menuFor === message.id}
                                onOpenChange={open => setMenuFor(current => open ? message.id : current === message.id ? null : current)}
                              >
                                <DropdownMenuTrigger
                                  id={moreId}
                                  type="button"
                                  aria-label={t("chat.moreOptions")}
                                  title={t("chat.moreOptions")}
                                  disabled={pendingMessage}
                                  className={messageAction}
                                >
                                  <MoreHorizontal className="size-4" aria-hidden="true" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent
                                  side="top"
                                  align={mine ? "end" : "start"}
                                  aria-label={t("chat.messageActions")}
                                  className="w-52"
                                  // The picker owns focus for this handoff. Keep the menu's
                                  // ordinary focus restoration for every other action.
                                  finalFocus={picker?.open && picker.fromMenu ? false : undefined}
                                >
                                  {reducedActions && (
                                    <DropdownMenuItem
                                      className="wrap-anywhere"
                                      aria-haspopup="dialog"
                                      onClick={() => {
                                        const opener = document.getElementById(moreId);
                                        if (opener) setReactionPicker({ messageId: message.id, opener, fromMenu: true, open: true });
                                      }}
                                    >
                                      {t("chat.react")}
                                    </DropdownMenuItem>
                                  )}
                                  {[
                                    ...(reducedActions
                                      ? [
                                          [t("chat.reply"), () => setReplyTo(message)] as const,
                                          ...(conversation.type === "channel" && !message.localStatus
                                            ? [[t("etap1.comments"), () => setCommentsFor(current => current === message.id ? null : message.id)] as const]
                                            : []),
                                        ]
                                      : []),
                                    [t("chat.forward"), () => { setForwardFor(message.id); setMenuFor(null); }],
                                    [t("chat.favorite"), () => favorite.mutate({ messageId: message.id })],
                                    ...(conversation.type === "dm" || canModerate
                                      ? [[message.pinnedAt ? t("chat.unpinMessage") : t("chat.pinMessage"), () => pinMessage.mutate({ messageId: message.id, pinned: !message.pinnedAt })] as const]
                                      : []),
                                    ...(mine && message.content
                                      ? [[t("chat.editMessage"), () => { setEditing({ id: message.id, content: message.content ?? "" }); setMenuFor(null); }] as const]
                                      : []),
                                    ...(mine || canModerate
                                      ? [[t("chat.deleteMessage"), () => { setConfirmDelete(message.id); setMenuFor(null); }] as const]
                                      : []),
                                  ].map(([label, action]) => (
                                    <DropdownMenuItem key={label as string} className="wrap-anywhere" onClick={action as () => void}>
                                      {label as string}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                              <AnchoredOverlay
                                open={Boolean(picker?.open)}
                                onClose={closeReactionPicker}
                                anchor={picker?.opener}
                                side="top"
                                align={mine ? "end" : "start"}
                                id={pickerId}
                                className="transition-none"
                                aria-label={t("chat.react")}
                              >
                                <ReactionPicker
                                  focusOnMount
                                  onPick={(emoji) => {
                                    closeReactionPicker();
                                    if (canWriteLegacy) react.mutate({ messageId: message.id, emoji });
                                  }}
                                />
                              </AnchoredOverlay>
                            </div>
                          )}

                          </div>

                          {message.reactions?.length > 0 && (
                            <div className="mt-1 flex max-w-full flex-wrap gap-1">
                              {message.reactions.map((reaction) => (
                                <button
                                  key={reaction.emoji}
                                  type="button"
                                  aria-pressed={reaction.mine}
                                  aria-label={`${t("contentUi.react", { emoji: reaction.emoji })} · ${formatNumber(reaction.count)}`}
                                  disabled={!canWriteLegacy || react.isPending}
                                  onClick={() => { if (canWriteLegacy) react.mutate({ messageId: message.id, emoji: reaction.emoji }); }}
                                  className={cn(
                                    "flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-full border px-2.5 text-xs focus-visible:outline-2 focus-visible:outline-ring",
                                    reaction.mine ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card",
                                  )}
                                >
                                  {reaction.emoji} <span className="tabular-nums">{formatNumber(reaction.count)}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {mine && !message.deleted && (
                            <p className="mt-1 flex items-center gap-1 px-1 text-xs text-muted-foreground" role="status">
                              {(() => {
                                const status = messageStatus({
                                  createdAt: message.createdAt,
                                  optimistic: message.localStatus ?? null,
                                  others: otherSync,
                                });
                                return (
                                  <>
                                    <span>
                                      {status === "sending"
                                        ? t("etap1.statusSending")
                                        : status === "error"
                                          ? t("etap1.statusError")
                                          : status === "read"
                                            ? t("etap1.statusRead")
                                            : status === "delivered"
                                              ? t("etap1.statusDelivered")
                                              : t("etap1.statusSent")}
                                    </span>
                                    {canWriteLegacy && status === "error" && message.payload && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOptimistic((rows) =>
                                            rows.map((row) =>
                                              row.id === message.id
                                                ? { ...row, localStatus: "sending" as const }
                                                : row,
                                            ),
                                          );
                                          void retrySend.mutateAsync(message.payload).then(message.onConfirmed, () => undefined);
                                        }}
                                        className="min-h-11 cursor-pointer rounded-xl px-2 font-medium text-primary-text hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                                      >
                                        {t("etap1.retry")}
                                      </button>
                                    )}
                                  </>
                                );
                              })()}
                            </p>
                          )}

                          {mine && message.id === lastMineId && readers.length > 0 && (
                            <p className="mt-1 flex items-center gap-1 px-1 text-xs text-muted-foreground">
                              <CheckCheck className="size-3.5 text-primary-text" aria-hidden="true" />
                              {conversation.type === "dm"
                                ? t("chat.seen")
                                : t("chat.seenBy", { names: new Intl.ListFormat(language).format(readers.map((r) => r.nickname || r.name)) })}
                            </p>
                          )}

                          {commentsFor === message.id && conversation.type === "channel" && (
                            <ChannelComments
                              messageId={message.id}
                              canComment={conversation.myStatus === "active"}
                              canModerate={canModerate}
                            />
                          )}
                          {canWriteLegacy && editing?.id === message.id && (
                            <MessageEditForm
                              initial={editing.content}
                              onSave={(content) => { editMessage.mutate({ messageId: message.id, content }); setEditing(null); }}
                              onCancel={() => setEditing(null)}
                            />
                          )}
                          {confirmDelete === message.id && (
                            <div className="mt-1 flex flex-wrap items-center gap-2 rounded-2xl border border-destructive/40 bg-card p-3">
                              <p className="w-full text-sm font-medium">{t("chat.deleteConfirm")}</p>
                              <Button type="button" variant="destructive" className="min-h-11 rounded-full font-semibold" onClick={() => { deleteMessage.mutate({ messageId: message.id }); setConfirmDelete(null); }}>
                                {t("common.delete")}
                              </Button>
                              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => setConfirmDelete(null)}>
                                {t("common.cancel")}
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
              })}
              {range.bottomSpacer > 0 && <div aria-hidden="true" style={{ height: range.bottomSpacer }} />}
            </>
          )}
          {typingNames.length > 0 && (
            <p className="mt-3 px-1 text-sm text-muted-foreground" role="status">
              {typingNames.length === 1 ? t("chat.typing", { name: typingNames[0]! }) : t("chat.typingMany")}
            </p>
          )}
        </ThreadViewport>

      {conversation.type === "channel" && !canPost && (
        <div className="border-t border-border px-4 py-3 text-center">
          {conversation.myStatus === "active" ? (
            <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={unsubscribe.isPending} onClick={() => unsubscribe.mutate({ conversationId })}>
              {t("chat.unsubscribe")}
            </Button>
          ) : (
            <Button type="button" className="min-h-11 rounded-full font-semibold" disabled={subscribe.isPending} onClick={() => subscribe.mutate({ conversationId })}>
              {t("chat.subscribe")}
            </Button>
          )}
        </div>
      )}
      {(requiresAdmission||required||unknown)&&!canWriteLegacy&&conversation.myStatus==="request"&&<section aria-label={t("chat.requestFrom")} className="flex flex-wrap items-center gap-2 border-t border-border p-3">
        <p className="me-auto text-sm font-medium">{t("chat.requestFrom")}</p>
        <Button type="button" className="min-h-11" disabled={respondRequest.isPending} onClick={()=>{if(cachedViewer(queryClient)===myId)respondRequest.mutate({conversationId,accept:true});}}>{t("chat.accept")}</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={respondRequest.isPending} onClick={()=>{if(cachedViewer(queryClient)===myId)respondRequest.mutate({conversationId,accept:false});}}>{t("chat.decline")}</Button>
      </section>}
      {canWriteLegacy&&<ChatComposer
        accountId={myId}
        conversationId={conversationId}
        replyTo={replyTo}
        onClearReply={(id) => setReplyTo((current) => current?.id === id ? null : current)}
        disabled={!canPost}
        compact={compact}
        onOptimistic={(send: OptimisticSend) => {
          const meParticipant = conversation.participants.find((person) => person.id === myId);
          setOptimistic((rows) => [
            ...rows.filter(row => row.clientMessageId !== send.clientMessageId),
            {
              id: `local-${send.clientMessageId}`,
              clientMessageId: send.clientMessageId,
              sender: {
                id: myId ?? "",
                name: meParticipant?.name ?? "",
                username: meParticipant?.username ?? null,
                image: meParticipant?.image ?? null,
              },
              senderId: myId ?? "",
              content: send.content,
              mediaUrl: send.mediaUrl,
              mediaType: send.mediaType,
              mediaName: send.mediaName,
              replyTo: null,
              reactions: [],
              poll: null,
              myVote: null,
              editedAt: null,
              pinnedAt: null,
              scheduledAt: null,
              expiresAt: null,
              sticker: send.sticker,
              createdAt: new Date().toISOString(),
              mine: true,
              localStatus: "sending" as const,
              payload: send.payload,
              onConfirmed: send.onConfirmed,
            },
          ]);
        }}
        onOptimisticError={(clientMessageId) =>
          setOptimistic((rows) =>
            rows.map((row) =>
              row.clientMessageId === clientMessageId
                ? { ...row, localStatus: "error" as const }
                : row,
            ),
          )
        }
      />}

      {canWriteLegacy && forwardFor && (
        <OverlayPortal>
        <div className="fixed inset-0 z-(--layer-overlay) flex items-end justify-center bg-black/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center" role="presentation" onClick={() => setForwardFor(null)}>
          <div
            ref={forwardModalRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("chat.forwardTo")}
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-dialog) sm:max-h-[92dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between px-4 pt-4 pb-2">
              <h3 className="text-[17px] leading-6 font-semibold">{t("chat.forwardTo")}</h3>
              <button type="button" aria-label={t("common.close")} className={iconButton} onClick={() => setForwardFor(null)}>
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            <ul className="mt-2 divide-y divide-border">
              {((forwardTargets.data?.items ?? []) as ConversationDetail[]).map((target) => (
                <li key={target.id}>
                  <button
                    type="button"
                    disabled={forwardMessage.isPending}
                    onClick={() => {
                      forwardMessage.mutate(
                        { messageId: forwardFor, conversationId: target.id },
                        { onSuccess: () => setForwardFor(null) },
                      );
                    }}
                    className="flex min-h-11 w-full cursor-pointer items-center gap-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <UserAvatar name={conversationName(target, myId) || "?"} image={conversationImage(target, myId)} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{conversationName(target, myId) || t("contentUi.unnamedConversation")}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
        </OverlayPortal>
      )}
    </div>
  );
}
