import { trpcClient } from "../utils/trpc";
import { keepAnimatedOriginal } from "./artwork-crop";
import type { MessageKey } from "./i18n";

export type UploadPurpose = "post" | "publicPost" | "avatar" | "banner" | "story";

/**
 * Client-side image limits. These must stay in sync with the backend
 * upload router (which enforces the same rules server-side) and with
 * the "8 MB" figure spelled out in the upload.formatsHint and
 * upload.tooLarge dictionary strings.
 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
] as const;
export const IMAGE_ACCEPT = ACCEPTED_IMAGE_TYPES.join(",");

/**
 * A client-side upload failure carrying the dictionary key to show.
 * Errors from the presign mutation are NOT wrapped in this: they keep
 * their API message so the caller can localize them through
 * API_MESSAGE_KEYS (see lib/i18n/index.ts) with tError/tMessage.
 */
export class UploadError extends Error {
  readonly key: MessageKey;

  constructor(key: MessageKey) {
    super(key);
    this.name = "UploadError";
    this.key = key;
  }
}

/** Dictionary key for a client-side upload failure, or null for API errors. */
export function uploadErrorKey(error: unknown): MessageKey | null {
  return error instanceof UploadError ? error.key : null;
}

/** Throws UploadError when the file cannot be an accepted image. */
export function validateImageFile(file: { type: string; size: number }): void {
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    throw new UploadError("upload.unsupportedType");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new UploadError("upload.tooLarge");
  }
  if (file.size <= 0) {
    throw new UploadError("upload.failed");
  }
}

export type PresignedUpload = {
  uploadUrl: string;
  publicUrl: string;
  key: string;
  expiresIn: number;
  /** Signed Cache-Control the PUT must send verbatim (private for chat). */
  cacheControl?: string;
};

export type UploadDeps = {
  presign?: (input: {
    contentType: string;
    size: number;
    purpose: UploadPurpose | "chat" | "sticker" | "privateCapsuleAudio";
    sha256?: string;
    conversationId?: string;
  }) => Promise<PresignedUpload>;
  fetchFn?: typeof fetch;
  conversationId?: string;
  /** Override client-side compression (tests); defaults to compressImage. */
  compress?: (file: File, purpose: UploadPurpose) => Promise<File>;
};

/** Longest edge kept per purpose; larger images are downscaled client-side. */
export const MAX_IMAGE_EDGE: Record<UploadPurpose, number> = {
  post: 2048,
  publicPost: 2048,
  banner: 2048,
  story: 1440,
  avatar: 512,
};

/** Files at or below this size are uploaded untouched. */
export const COMPRESS_MIN_BYTES = 300 * 1024;

/** Fit (width, height) inside `maxEdge`, preserving aspect ratio. */
export function targetDimensions(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge || longest === 0) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Whether client-side recompression is worth attempting. GIF (possibly
 * animated) and AVIF (already efficient, canvas cannot encode it back)
 * are never touched; small files keep their original bytes/quality.
 */
export function shouldCompress(file: { type: string; size: number }): boolean {
  if (file.type === "image/gif" || file.type === "image/avif") return false;
  return file.size > COMPRESS_MIN_BYTES;
}

/**
 * Downscale + re-encode to WebP (quality 0.82) before upload, so a
 * 6 MB phone photo does not become a 6 MB feed image. Best-effort:
 * any failure (no canvas, decode error, larger result) returns the
 * original file unchanged.
 */
export async function compressImage(file: File, purpose: UploadPurpose): Promise<File> {
  if (!shouldCompress(file)) return file;
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    return file;
  }
  try {
    if ((purpose === "avatar" || purpose === "banner") && await keepAnimatedOriginal(file)) return file;
    const bitmap = await createImageBitmap(file);
    const { width, height } = targetDimensions(
      bitmap.width,
      bitmap.height,
      MAX_IMAGE_EDGE[purpose],
    );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.82),
    );
    if (!blob || blob.size === 0 || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".webp";
    return new File([blob], name, { type: "image/webp" });
  } catch {
    return file;
  }
}

/**
 * Uploads one image through a presigned URL and resolves with its
 * public URL: validate locally, ask the API for a presigned PUT URL,
 * then PUT the file bytes straight to storage.
 */
export async function uploadImage(
  file: File,
  purpose: UploadPurpose,
  deps: UploadDeps = {},
): Promise<string> {
  validateImageFile(file);
  const prepared = await (deps.compress ?? compressImage)(file, purpose);
  validateImageFile(prepared);
  const { publicUrl } = await uploadToStorage(prepared, purpose, prepared.type, deps);
  if (!publicUrl) throw new UploadError("upload.failed");
  return publicUrl;
}

/**
 * All upload purposes share one PUT contract. Only send a fingerprint when
 * the server requires exact-hash moderation. Hash the bytes after compression,
 * and never retry a block, a failed PUT or an ambiguous network error.
 */
export async function uploadToStorage(
  file: Blob,
  purpose: UploadPurpose | "chat" | "sticker" | "privateCapsuleAudio",
  contentType: string,
  deps: Pick<UploadDeps, "presign" | "fetchFn" | "conversationId"> = {},
): Promise<PresignedUpload> {
  const presign = deps.presign ?? ((input) => trpcClient.upload.createPresignedUpload.mutate(input));
  const input = { contentType, size: file.size, purpose, ...(purpose === "chat" && deps.conversationId ? {conversationId:deps.conversationId} : {}) };
  const headers: Record<string, string> = {
    "Content-Type": contentType,
  };
  let target: PresignedUpload;
  try {
    target = await presign(input);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "upload.checksumRequired") throw error;
    if (!globalThis.crypto?.subtle || !file.arrayBuffer) throw new UploadError("upload.checksumRequired");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    target = await presign({ ...input, sha256 });
    headers["x-amz-checksum-sha256"] = btoa(String.fromCharCode(...digest));
  }
  const privateUpload = purpose === "chat" || purpose === "privateCapsuleAudio";
  if (!target.uploadUrl || (privateUpload ? !target.key : !target.publicUrl)) {
    throw new UploadError("upload.failed");
  }
  // The Cache-Control is part of the signature: private (chat) objects
  // are private/no-store, public ones immutable. Prefer the server's
  // value; fall back to the purpose for older API responses.
  headers["Cache-Control"] =
    target.cacheControl ??
    (privateUpload ? "private, no-store" : "public, max-age=31536000, immutable");
  try {
    const response = await (deps.fetchFn ?? fetch)(target.uploadUrl, { method: "PUT", headers, body: file });
    if (!response.ok) throw new UploadError("upload.failed");
  } catch {
    throw new UploadError("upload.failed");
  }
  return target;
}

/** Object key inside one of our upload URLs, or null for external URLs. */
export function uploadKeyFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const match = pathname.match(/\/((?:private\/)?uploads\/[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.[a-z0-9]+)$/);
  return match?.[1] ?? null;
}

/**
 * Best-effort cleanup of an upload whose draft was abandoned (editor
 * closed mid-upload, media replaced or removed before publishing).
 * The server verifies ownership from the key and only deletes objects
 * nothing references, so calling this for a published URL is harmless.
 * Never throws: a failed cleanup must not break the editor.
 */
export async function deleteAbandonedUpload(
  publicUrl: string | null | undefined,
  deps: { deleteFn?: (key: string) => Promise<unknown> } = {},
): Promise<void> {
  const key = uploadKeyFromUrl(publicUrl);
  if (!key) return;
  try {
    await (deps.deleteFn ?? ((k: string) => trpcClient.upload.deleteUpload.mutate({ key: k })))(key);
  } catch {
    // Orphaned bytes are a storage cost, not a user-facing error.
  }
}
