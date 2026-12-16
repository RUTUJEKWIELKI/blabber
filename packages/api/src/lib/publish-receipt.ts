import { createHash, createHmac } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

export const publicationAttempt = z.strictObject({
  authorId: z.string().min(1).max(256),
  key: z.uuidv4().transform(key => key.toLowerCase()),
});

// Bind all validated input fields, including attachment order and audience.
// Object order is irrelevant; null/omitted optional fields are equivalent.
// The random client key never goes into the receipt table. A dump of the
// receipts alone cannot be used to guess the content of short posts.
export function publishReceipt(authorId: string, input: {
  attempt?: z.infer<typeof publicationAttempt>;
  parentId?: string | null;
  quotedPostId?: string | null;
  scheduledAt?: string | null;
}) {
  const { attempt, ...payload } = input;
  if (!attempt) return null;
  if (authorId !== attempt.authorId) throw new TRPCError({ code: "FORBIDDEN", message: "composer.retryConflict" });
  if (payload.parentId || payload.quotedPostId || payload.scheduledAt) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "composer.retryConflict" });
  }
  const canonical = JSON.stringify([authorId, payload], (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().filter(k => value[k] != null).map(k => [k, value[k]]));
  });
  return {
    authorId,
    keyHash: createHash("sha256").update(attempt.key).digest("hex"),
    payloadHash: createHmac("sha256", attempt.key).update(canonical).digest("hex"),
  };
}
