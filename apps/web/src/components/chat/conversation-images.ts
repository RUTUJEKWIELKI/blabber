import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { compressImage, MAX_IMAGE_BYTES } from "@/lib/upload";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpcClient } from "@/utils/trpc";
import type { ConversationDetail } from "./chat-api";

export type ImageKind = "avatar" | "banner";
export const CONVERSATION_IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
// Match the API's 512 KiB input and 256 KiB output limits. The base64
// mutation needs to fit the server's 1 MiB JSON body ceiling.
const uploadLimit = 512 * 1024;
const normalizedLimit = 256 * 1024;
type ImageMime = (typeof CONVERSATION_IMAGE_MIMES)[number];
export type ImagePayload = { mime: ImageMime; base64: string };
export type ImageIssue = "format" | "size" | "saveError";

export function canReadConversationImages(conversation?: ConversationDetail) {
  return (conversation?.type === "group" || conversation?.type === "channel") &&
    (conversation.myStatus === "active" ||
      (conversation.type === "channel" && conversation.isPublic === true && !conversation.myStatus));
}

export function canEditConversationImages(conversation?: ConversationDetail) {
  return (conversation?.type === "group" || conversation?.type === "channel") &&
    conversation.myStatus === "active" && (conversation.myRole === "owner" || conversation.myRole === "admin");
}

export const conversationImagesScopeKey = (viewerId: string) =>
  ["conversation-images", viewerId] as const;
export const conversationImagesKey = (viewerId: string, conversationId: string) =>
  [...conversationImagesScopeKey(viewerId), conversationId] as const;
export const conversationAvatarKey = (viewerId: string, conversationId: string) =>
  [...conversationImagesKey(viewerId, conversationId), "avatar"] as const;

function imageQueryKey(viewerId: string, conversationId: string, avatarOnly: boolean) {
  return avatarOnly
    ? conversationAvatarKey(viewerId, conversationId)
    : conversationImagesKey(viewerId, conversationId);
}

function decodeImage(base64?: string | null): Blob | null {
  if (!base64 || base64.length > Math.ceil(normalizedLimit / 3) * 4) return null;
  try {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    return bytes.length <= normalizedLimit ? new Blob([bytes], { type: "image/webp" }) : null;
  } catch { return null; }
}

export function usePrivateImage(base64: string | null | undefined, scope: string) {
  const [snapshot, setSnapshot] = useState<{ source: string; scope: string; url: string } | null>(null);
  useEffect(() => {
    const image = decodeImage(base64);
    if (!image || !base64 || typeof URL.createObjectURL !== "function") {
      setSnapshot(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setSnapshot({ source: base64, scope, url });
    return () => URL.revokeObjectURL(url);
  }, [base64, scope]);
  return snapshot && snapshot.source === base64 && snapshot.scope === scope ? snapshot.url : null;
}

export function useConversationImages(viewerId: string, conversationId: string, shouldRead: boolean, avatarOnly = false) {
  const cache = useQueryClient();
  // The route may still carry an old ID in the render that follows sign-out.
  const activeViewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache), () => undefined);
  const viewerMatches = activeViewer === undefined || activeViewer === viewerId;
  const allowed = shouldRead && viewerMatches;
  const key = imageQueryKey(viewerId, conversationId, avatarOnly);
  const input = { viewerId, conversationId, ...(avatarOnly ? { avatarOnly: true as const } : {}) };
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => trpcClient.chat.readConversationImages.mutate(input, { signal }),
    enabled: allowed,
    gcTime: 0,
    // List avatars refresh from events (another admin's edit, own edit,
    // resync), never from scrolling back or window focus: every re-read
    // spends the shared 90/min image-read budget.
    staleTime: avatarOnly ? Infinity : 30_000,
    refetchOnMount: "always",
    retry: false,
  });
  useEffect(() => {
    // A list row scrolled out of view keeps its avatar bytes for the scroll
    // back; losing the viewer, or full-image permission, removes them at
    // once. Unmounting the row still drops everything (gcTime: 0).
    if (!viewerMatches || (!shouldRead && !avatarOnly)) {
      cache.removeQueries({ queryKey: imageQueryKey(viewerId, conversationId, avatarOnly), exact: true });
    }
  }, [cache, viewerMatches, shouldRead, viewerId, conversationId, avatarOnly]);
  // No cached bytes before re-checking this mount, or after a failed read.
  const data = allowed && query.isFetchedAfterMount && query.isSuccess ? query.data : undefined;
  const scope = JSON.stringify(key);
  return {
    avatar: usePrivateImage(data?.avatar, scope),
    banner: usePrivateImage(avatarOnly ? null : data?.banner, scope),
    available: Boolean(data),
    failed: allowed && query.isError,
    refresh: query.refetch,
  };
}

export async function encodeConversationImage(file: File, kind: ImageKind): Promise<ImagePayload> {
  const allowed = (mime: string): mime is ImageMime => (CONVERSATION_IMAGE_MIMES as readonly string[]).includes(mime);
  if (!allowed(file.type)) throw new Error("format" satisfies ImageIssue);
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) throw new Error("size" satisfies ImageIssue);
  const prepared = await compressImage(file, kind);
  const mime = prepared.type;
  if (!allowed(mime)) throw new Error("format" satisfies ImageIssue);
  if (prepared.size > uploadLimit) throw new Error("size" satisfies ImageIssue);
  // Use small chunks to avoid a call stack overflow on a full-size image.
  const bytes = new Uint8Array(await prepared.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x4000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return { mime, base64: btoa(binary) };
}

export type ConversationImages = ReturnType<typeof useConversationImages>;
