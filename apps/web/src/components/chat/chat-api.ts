import type {
  UseInfiniteQueryOptions,
  UseMutationOptions,
  UseQueryOptions,
} from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { ENV } from "@/env";
import { mediaKindForType } from "@/lib/chat-ui";
import { createRealtimeHub, pollIntervalMs } from "@/lib/realtime";
import { trpc, trpcClient } from "@/utils/trpc";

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
  lastReadAt?: string | null;
};

export type ConversationSummary = {
  id: string;
  type: "dm" | "group" | "channel";
  name: string | null;
  imageUrl: string | null;
  isPublic?: boolean;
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
  description?: string | null;
  announcement?: string | null;
  disappearingSeconds?: number | null;
  inviteToken?: string | null;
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
  mediaKey?: string | null;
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
): Promise<{ mediaKey: string; mediaType: string; mediaName: string }> {
  const presign = (trpcClient as any).upload.createPresignedUpload.mutate;
  const { uploadUrl, key } = await presign({
    contentType: file.type || "application/octet-stream",
    size: file.size,
    purpose: "chat",
  });
  if (!uploadUrl || !key) throw new Error("upload");
  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
    body: file,
  });
  if (!response.ok) throw new Error("upload");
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
];

const realtimeHub = createRealtimeHub({
  url: `${(ENV.VITE_SERVER_URL ?? "").replace(/\/+$/, "")}/events`,
  eventTypes: EVENT_TYPES,
});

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
export function useChatEvents(handler: (event: ChatEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(
    () => realtimeHub.subscribe((event) => ref.current(event as ChatEvent)),
    [],
  );
}

/* ------------------------------------------------------------------ */
/* Cross-component signals (mini chat window, call overlay).           */
/* ------------------------------------------------------------------ */

export const MINI_CHAT_EVENT = "incommon:open-mini-chat";
/** Broadcast when the mini window opens/closes so floating UI (the
 * Feedback button) can move out of its way instead of overlapping (A19). */
export const MINI_CHAT_STATE_EVENT = "incommon:mini-chat-state";
export const START_CALL_EVENT = "incommon:start-call";

export function openMiniChat(conversationId: string) {
  window.dispatchEvent(new CustomEvent(MINI_CHAT_EVENT, { detail: { conversationId } }));
}

export function startCall(conversationId: string, kind: "audio" | "video", name: string) {
  window.dispatchEvent(new CustomEvent(START_CALL_EVENT, { detail: { conversationId, kind, name } }));
}
