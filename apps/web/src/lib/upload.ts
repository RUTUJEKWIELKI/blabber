import { trpcClient } from "../utils/trpc";
import type { MessageKey } from "./i18n";

export type UploadPurpose = "post" | "avatar" | "banner" | "story";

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
};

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
  const presign =
    deps.presign ??
    ((input) => trpcClient.upload.createPresignedUpload.mutate(input));
  const { uploadUrl, publicUrl } = await presign({
    contentType: file.type,
    size: file.size,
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
        "Content-Type": file.type,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
      body: file,
    });
  } catch {
    throw new UploadError("upload.failed");
  }
  if (!response.ok) {
    throw new UploadError("upload.failed");
  }
  return publicUrl;
}
