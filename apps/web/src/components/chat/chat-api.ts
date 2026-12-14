import type {
  UseInfiniteQueryOptions,
  UseMutationOptions,
  UseQueryOptions,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { ENV } from "@/env";
import { mediaKindForType } from "@/lib/chat-ui";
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
 * Uploads a chat attachment through a presigned PUT (purpose "chat"),
 * mirroring lib/upload.ts without editing it. Returns the public URL
 * and the media kind to send with the message.
 */
export async function uploadChatFile(
  file: File,
): Promise<{ mediaUrl: string; mediaType: string; mediaName: string }> {
  const presign = (trpcClient as any).upload.createPresignedUpload.mutate;
  const { uploadUrl, publicUrl } = await presign({
    contentType: file.type || "application/octet-stream",
    size: file.size,
    purpose: "chat",
  });
  if (!uploadUrl || !publicUrl) throw new Error("upload");
  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
    body: file,
  });
  if (!response.ok) throw new Error("upload");
  return { mediaUrl: publicUrl, mediaType: mediaKindForType(file.type), mediaName: file.name };
}

/* ------------------------------------------------------------------ */
/* Realtime: one shared EventSource for the whole app.                 */
/* ------------------------------------------------------------------ */

type Listener = (event: ChatEvent) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;

function ensureSource() {
  if (source || typeof window === "undefined" || typeof EventSource === "undefined") return;
  const base = (ENV.VITE_SERVER_URL ?? "").replace(/\/+$/, "");
  try {
    source = new EventSource(`${base}/events`, { withCredentials: true });
  } catch {
    source = null;
    return;
  }
  const dispatch = (raw: MessageEvent) => {
    try {
      const event = JSON.parse(raw.data) as ChatEvent;
      if (event && typeof event.type === "string") {
        for (const listener of listeners) listener(event);
      }
    } catch {
      // Non-JSON keepalive frames are ignored; polling covers gaps.
    }
  };
  source.onmessage = dispatch;
  for (const type of ["message", "typing", "read", "reaction", "incoming-call", "call-signal", "live"]) {
    source.addEventListener(type, dispatch as EventListener);
  }
  source.onerror = () => {
    // EventSource reconnects on its own; components also poll every
    // 5s, so a dropped stream degrades to polling, never to silence.
  };
}

/** Subscribes to realtime chat events (SSE), with polling as fallback. */
export function useChatEvents(handler: (event: ChatEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    ensureSource();
    const listener: Listener = (event) => ref.current(event);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}

/* ------------------------------------------------------------------ */
/* Cross-component signals (mini chat window, call overlay).           */
/* ------------------------------------------------------------------ */

export const MINI_CHAT_EVENT = "incommon:open-mini-chat";
export const START_CALL_EVENT = "incommon:start-call";

export function openMiniChat(conversationId: string) {
  window.dispatchEvent(new CustomEvent(MINI_CHAT_EVENT, { detail: { conversationId } }));
}

export function startCall(conversationId: string, kind: "audio" | "video", name: string) {
  window.dispatchEvent(new CustomEvent(START_CALL_EVENT, { detail: { conversationId, kind, name } }));
}
