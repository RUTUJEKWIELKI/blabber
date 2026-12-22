import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { assertPublicMediaOwner } from "../lib/publish-post-meta";
import { enqueueObjectDeletion } from "../lib/jobs";
import { createImageUpload, isOwnUploadKey, uploadDeleteRateLimiter, UploadError } from "../lib/s3";

// Error messages are a contract with the web UI, which maps them to i18n
// strings. Do not reword without updating the client mapping.
const UPLOAD_ERRORS = {
  CONTENT_POLICY: { code: "BAD_REQUEST", message: "error.contentPolicy" },
  CHECKSUM_REQUIRED: { code: "PRECONDITION_FAILED", message: "upload.checksumRequired" },
  POLICY_UNAVAILABLE: { code: "PRECONDITION_FAILED", message: "upload.failed" },
  NOT_CONFIGURED: { code: "PRECONDITION_FAILED", message: "Image uploads are not configured" },
  UNSUPPORTED_TYPE: { code: "BAD_REQUEST", message: "Unsupported image type" },
  TOO_LARGE: { code: "PAYLOAD_TOO_LARGE", message: "Image is too large" },
  INVALID_SIZE: { code: "BAD_REQUEST", message: "Invalid image size" },
  RATE_LIMITED: { code: "TOO_MANY_REQUESTS", message: "Too many uploads, try again later" },
} as const;

export const uploadRouter = router({
  /**
   * Presigned S3 PUT for one upload (image, or chat media/file). The client PUTs the file bytes to
   * `uploadUrl` (with the same Content-Type and exact size) within
   * `expiresIn` seconds, then stores `publicUrl`. See docs/uploads.md.
   */
  createPresignedUpload: protectedProcedure
    .input(
      z.object({
        contentType: z.string().min(1).max(100),
        size: z.number().int().positive(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
        purpose: z.enum(["post", "publicPost", "avatar", "banner", "chat", "story", "sticker"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Projects and time capsules also use the historical "post" preset.
      // Keep that API intact; composer uploads now declare their purpose.
      const userId = ctx.session.user.id;
      if (input.purpose === "publicPost") await assertPublicMediaOwner(ctx.db, userId);
      try {
        return await createImageUpload({
          userId, ...input, purpose: input.purpose === "publicPost" ? "post" : input.purpose,
        });
      } catch (error) {
        if (error instanceof UploadError) {
          throw new TRPCError(UPLOAD_ERRORS[error.code]);
        }
        throw error;
      }
    }),

  /**
   * Queue cleanup of an upload the caller abandoned (e.g. a story draft
   * discarded after the bytes landed in storage). Ownership is proven
   * by the key itself — `uploads/<userId>/<uuid>.<ext>` is minted only
   * for the session user — so foreign, unsafe and external keys all
   * answer NOT_FOUND without revealing which. Deletion itself is the
   * worker's reference-checked s3-delete job: an object still used by
   * a story, post, profile or any other content is kept, and repeat
   * calls are idempotent.
   */
  deleteUpload: protectedProcedure
    .input(z.object({ key: z.string().min(1).max(300) }).strict())
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      if (!isOwnUploadKey(input.key, userId)) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Upload not found" });
      }
      if (!(await uploadDeleteRateLimiter.check(userId))) {
        throw new TRPCError(UPLOAD_ERRORS.RATE_LIMITED);
      }
      await enqueueObjectDeletion(ctx.db, input.key);
      return { queued: true };
    }),
});
