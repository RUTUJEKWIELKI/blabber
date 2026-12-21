import { isRestrictedPostLabel, violatesContentPolicy } from "@blabber/auth/content-policy";
import { TRPCError } from "@trpc/server";

// Named user-facing fields, not every string: credentials, opaque IDs, search
// terms, private moderation evidence and mute lists are NOT content. Arrays
// of primitive values inherit their parent field, e.g. pollOptions, gallery.
const contentFields = new Set([
  "content", "text", "body", "title", "description", "caption", "announcement",
  "contentWarning", "prompt", "question", "answer", "options", "pollOptions", "label",
  "message", "snippet", "preview", "messagePreview", "postPreview", "quickReplies",
  "image", "imageUrl", "imageAlt", "bannerUrl", "coverUrl", "mediaName",
  "mediaUrl", "mediaUrls", "previewUrl", "sticker", "audioUrl", "gallery", "featuredMedia",
  "linkUrl", "linkTitle", "linkDescription", "linkImage", "url", "urls", "website",
  "name", "username", "nickname", "displayName", "bio", "aboutMe", "pronouns",
  "statusText", "musicStatus", "favoriteMusic", "city", "country", "region",
  "domain", "location", "tags", "hashtags", "skills", "skill", "mood", "wallpaper",
]);

// UGC can be nested (stories, polls, replies, profile links). Recurse over
// JSON records only and copy only changed branches. Credentials, signaling,
// session and moderation evidence never need to be traversed.
const skipFields = new Set([
  "session", "token", "password", "auth", "credentials", "details", "reason",
  "words", "mutedWords", "signal", "sdp", "ice", "endpoint", "p256dh",
]);

function visit(value: unknown, key: string, reject: boolean, depth = 0): unknown {
  if (depth > 20) {
    // All supported schemas are shallow. Fail closed even for untyped widget JSON.
    if (reject) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid input" });
    return null;
  }
  if (typeof value === "string" && contentFields.has(key)) {
    if (!violatesContentPolicy(value)) return value;
    if (reject) throw new TRPCError({ code: "BAD_REQUEST", message: "error.contentPolicy" });
    return "";
  }
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  if (Array.isArray(value)) {
    let copy: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const safe = visit(value[i], key, reject, depth + 1);
      if (safe !== value[i]) (copy ??= value.slice())[i] = safe;
    }
    return copy ?? value;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return value;
  const row = value as Record<string, unknown>;
  let copy: Record<string, unknown> | undefined;
  for (const field of Object.keys(row)) {
    if (skipFields.has(field)) continue;
    const safe = visit(row[field], field, reject, depth + 1);
    if (safe !== row[field]) (copy ??= { ...row })[field] = safe;
  }
  return copy ?? value;
}

/** Before user writes or re-sharing an existing message. Never echoes the payload. */
export function assertAllowedContent(input: unknown): void {
  visit(input, "", true);
}

/** Defense in depth for old records and nested projections on tRPC and SSE. */
export function redactRestrictedContent<T>(result: T): T {
  return visit(result, "", false) as T;
}

/** Reject a declared adult post before any write, upload, or schedule claim. */
export function assertPublishableLabel(post: Parameters<typeof isRestrictedPostLabel>[0]) {
  if (isRestrictedPostLabel(post)) throw new TRPCError({ code: "BAD_REQUEST", message: "error.contentPolicy" });
}
