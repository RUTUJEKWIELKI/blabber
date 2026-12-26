import type {
  UseInfiniteQueryOptions,
  UseMutationOptions,
  UseQueryOptions,
} from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { getServerOrigin } from "@/lib/server-url";
import { mediaKindForType } from "@/lib/chat-ui";
import { bindRealtimeViewer, createRealtimeHub, pollIntervalMs } from "@/lib/realtime";
import { uploadToStorage } from "@/lib/upload";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { queryClient, trpc, trpcClient } from "@/utils/trpc";

/**
 * Typed view of the chat API contract (trpc.chat.*). The backend chat
 * router is integrated separately; until its types land in AppRouter
 * the proxy is cast through this local contract so the UI compiles
 * against the agreed shapes either way.
 */

export type ChatParticipant = {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  nickname?: string | null;
  role?: string | null;
  status?: string | null;
  lastReadAt?: string | null;
};

export type ConversationSummary = {
  id: string;
  type: "dm" | "group" | "channel";
  name: string | null;
  imageUrl: string | null;
  isPublic?: boolean;
  plaintextWritesClosed?: boolean;
  /** Current authenticated policy; not a claim that the chat is encrypted. */
  privateMessagingRequired?: boolean;
  /** Stable server-owned transport; never derived from rollout flags. */
  transport?: "legacy" | "matrix" | "native" | "native-required" | "native-policy-required";
  /** Effective global freeze precedes the physical irreversible marker. */
  nativePolicyConverted?: boolean;
  legacyArchiveVisible?: boolean;
  unreadCount: number;
  lastMessage: {
    content: string | null;
    mediaType: string | null;
    senderId: string;
    createdAt: string;
    sticker?: string | null;
    poll?: unknown;
  } | null;
  lastMessageAt: string | null;
  myRole: string | null;
  myStatus?: string | null;
  pinned?: boolean;
  archived?: boolean;
  folder?: string | null;
  muted?: boolean;
  mutedUntil?: string | null;
  wallpaper?: string | null;
  color?: string | null;
  participants: ChatParticipant[];
};

export type ConversationDetail = ConversationSummary & {
  /** Authenticated display hint only; never authorizes V3 device enrollment. */
  nativeWide16Available?: true;
  description?: string | null;
  announcement?: string | null;
  disappearingSeconds?: number | null;
  inviteToken?: string | null;
  publicInvitePreview?: boolean;
  subscribed?: boolean;
};

export type ChatMessage = {
  id: string;
  sender: { id: string; name: string; username: string | null; image: string | null };
  content: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  mediaName: string | null;
  replyTo: { id: string; content: string | null; senderId: string } | null;
  forwarded?: boolean;
  reactions: { emoji: string; count: number; mine: boolean }[];
  poll: { question: string; options: unknown } | null;
  myVote: number | null;
  editedAt: string | null;
  deleted?: boolean;
  pinnedAt: string | null;
  scheduledAt: string | null;
  expiresAt: string | null;
  viewCount?: number;
  sticker?: string | null;
  createdAt: string;
  mine: boolean;
  clientMessageId?: string | null;
  /** Local optimistic state; absent for server-confirmed messages. */
  localStatus?: "sending" | "error";
  payload?: Record<string, unknown>;
};

export type ChatEvent = {
  type: string;
  conversationId?: string;
  callId?: string;
  kind?: string;
  userId?: string;
  name?: string;
  callerName?: string;
  from?: { id?: string; name?: string };
  roomId?: string;
  payload?: {
    kind?: string;
    callerId?: string;
    signalType?: string;
    signalId?: string;
    data?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
type ChatProcedure = {
  queryOptions: (input?: any) => UseQueryOptions<any, any, any, any>;
  mutationOptions: (
    options?: UseMutationOptions<any, any, any, any>,
  ) => UseMutationOptions<any, any, any, any>;
  infiniteQueryOptions: (
    input: any,
    options: any,
  ) => UseInfiniteQueryOptions<any, any, any, any, any>;
};

export const chat: Record<string, ChatProcedure> = (trpc as any).chat;
export const chatClient = (trpcClient as any).chat;
/** Etap 1 procedures: GIF, sticker packs, channel comments, push, sync. */
export const etap1: Record<string, ChatProcedure> = (trpc as any).etap1;
export const etap1Client = (trpcClient as any).etap1;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Display name: explicit name, else the other DM participant. */
export function conversationName(conversation: ConversationSummary, myId?: string): string {
  if (conversation.name?.trim()) return conversation.name;
  const others = conversation.participants.filter((person) => person.id !== myId);
  const first = others[0] ?? conversation.participants[0];
  return first?.nickname || first?.name || "";
}

export function conversationImage(conversation: ConversationSummary, myId?: string): string | null {
  if (conversation.imageUrl) return conversation.imageUrl;
  if (conversation.type !== "dm") return null;
  const other = conversation.participants.find((person) => person.id !== myId);
  return other?.image ?? null;
}

export const MAX_CHAT_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Uploads a chat attachment through a presigned PUT (purpose "chat").
 * Returns the object key only — chat attachments are private (Etap 1):
 * the server stores the key and hands out presigned GET URLs on read,
 * so no permanent public URL is ever saved on the message.
 */
export async function uploadChatFile(
  file: File,
  conversationId: string,
): Promise<{ mediaKey: string; mediaType: string; mediaName: string }> {
  const { key } = await uploadToStorage(file, "chat", file.type || "application/octet-stream", { conversationId });
  return { mediaKey: key, mediaType: mediaKindForType(file.type), mediaName: file.name };
}

/* ------------------------------------------------------------------ */
/* Realtime: one shared EventSource for the whole app.                 */
/* Lifecycle (dedupe, backoff, hidden-tab deferral, close grace)     */
/* lives in lib/realtime.ts and is unit-tested there.                  */
/* ------------------------------------------------------------------ */

const EVENT_TYPES = [
  "message",
  "message-edited",
  "message-deleted",
  "typing",
  "read",
  "delivered",
  "reaction",
  "conversation",
  "incoming-call",
  "call-signal",
  "live",
  "channel-comment",
  "post-published",
  "notifications-changed",
  "native-mls-hint",
];

const realtimeHub = createRealtimeHub({
  url: `${getServerOrigin()}/api/events`,
  eventTypes: EVENT_TYPES,
});

const viewerRealtime = bindRealtimeViewer(realtimeHub, () => cachedViewer(queryClient), subscribeViewer);
if (import.meta.hot) import.meta.hot.dispose(() => viewerRealtime.dispose());

export function isCurrentChatViewer(ownerId: string | undefined): boolean {
  return Boolean(ownerId && cachedViewer(queryClient) === ownerId);
}

export { pollIntervalMs };

/** True while the shared SSE stream is open; polling slows down then. */
export function useRealtimeConnected(): boolean {
  return useSyncExternalStore(
    realtimeHub.subscribeState,
    realtimeHub.isConnected,
    () => false,
  );
}

/** Subscribes to realtime chat events (SSE), with polling as fallback. */
export function useChatEvents(handler: (event: ChatEvent) => void, ownerId: string | undefined) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(
    () => viewerRealtime.subscribe(ownerId, (event) => ref.current(event as ChatEvent)),
    [ownerId],
  );
}

/* ------------------------------------------------------------------ */
/* Cross-component signals (mini chat window, call overlay).           */
/* ------------------------------------------------------------------ */

export const MINI_CHAT_EVENT = "incommon:open-mini-chat";
export const START_CALL_EVENT = "incommon:start-call";

export function openMiniChat(conversationId: string, ownerId: string | undefined) {
  if (!isCurrentChatViewer(ownerId)) return;
  window.dispatchEvent(new CustomEvent(MINI_CHAT_EVENT, { detail: { conversationId, ownerId } }));
}

export function startCall(conversationId: string, kind: "audio" | "video", name: string, ownerId: string | undefined) {
  if (!isCurrentChatViewer(ownerId)) return;
  window.dispatchEvent(new CustomEvent(START_CALL_EVENT, { detail: { conversationId, kind, name, ownerId } }));
}
