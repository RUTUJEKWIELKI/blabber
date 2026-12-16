import { trpcClient } from "../utils/trpc";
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
};

export type UploadDeps = {
  presign?: (input: {
    contentType: string;
    size: number;
    purpose: UploadPurpose;
  }) => Promise<PresignedUpload>;
  fetchFn?: typeof fetch;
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
  const presign =
    deps.presign ??
    ((input) => trpcClient.upload.createPresignedUpload.mutate(input));
  const { uploadUrl, publicUrl } = await presign({
    contentType: prepared.type,
    size: prepared.size,
    purpose,
  });
  if (!uploadUrl || !publicUrl) {
    throw new UploadError("upload.failed");
  }
  const fetchFn = deps.fetchFn ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(uploadUrl, {
      method: "PUT",
      // Both headers are part of the presigned signature; sending
      // either one differently (or omitting Cache-Control) makes S3
      // reject the PUT with 403 SignatureDoesNotMatch.
      headers: {
        "Content-Type": prepared.type,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
      body: prepared,
    });
  } catch {
    throw new UploadError("upload.failed");
  }
  if (!response.ok) {
    throw new UploadError("upload.failed");
  }
  return publicUrl;
}
