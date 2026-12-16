import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Context } from "../context";
import { createSharedRateLimiter } from "./rate-limit";
import { readablePostIds } from "./social";

const maxInput = 512 * 1024;
const maxOutput = 256 * 1024;
const writes = createSharedRateLimiter({ name: "reply-image-write", limit: 12, windowMs: 3_600_000 });
const reads = createSharedRateLimiter({ name: "reply-image-read", limit: 60, windowMs: 60_000 });

export const replyImageSchema = z.strictObject({
  authorId: z.string().min(1).max(256),
  parentId: z.string().min(1).max(256),
  mime: z.enum(["image/png", "image/jpeg", "image/webp"]),
  base64: z.string().min(4).max(4 * Math.ceil(maxInput / 3)),
  alt: z.string().trim().min(1).max(300),
});

function key() {
  const value = process.env.REPLY_MEDIA_SECRET;
  if (!value || value.length !== 44) return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.length === 32 && bytes.toString("base64") === value ? bytes : null;
}

export const replyImagesAvailable = () => key() !== null;

function unavailable(): never {
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "composer.replyMediaUnavailable" });
}

function invalid(): never {
  throw new TRPCError({ code: "BAD_REQUEST", message: "composer.replyMediaInvalid" });
}

function missing(): never {
  throw new TRPCError({ code: "NOT_FOUND", message: "post.replyMediaMissing" });
}

function limited(): never {
  throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "composer.replyMediaLimit" });
}

type Binding = { id: string; authorId: string; parentId: string };
type Transaction = Pick<Context["db"], "user" | "accountState" | "accountDeletion">;

// Account or cookie changes must not publish the previous user's pending
// image or open a photo using the next user's session.
export async function assertActiveMediaUser(tx: Transaction, id: string) {
  const [user, inactive, deleting] = await Promise.all([
    tx.user.findUnique({ where: { id }, select: { suspendedUntil: true } }),
    tx.accountState.findFirst({ where: { userId: id, deactivatedAt: { not: null } }, select: { userId: true } }),
    tx.accountDeletion.findFirst({ where: { userId: id, cancelledAt: null, completedAt: null }, select: { userId: true } }),
  ]);
  if (!user || inactive || deleting || (user.suspendedUntil && user.suspendedUntil > new Date())) missing();
}

function signature(data: Buffer) {
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

// Decode outside the write transaction, then recheck the full parent policy
// inside it. Only a normalized, single-frame, metadata-free WebP is persisted.
export async function prepareReplyImage(image: z.infer<typeof replyImageSchema>, authorId: string, parentId: string) {
  if (!key()) unavailable();
  if (image.authorId !== authorId || image.parentId !== parentId) invalid();
  if (!await writes.allow(authorId)) limited();
  const bytes = Buffer.from(image.base64, "base64");
  if (bytes.length > maxInput || bytes.toString("base64") !== image.base64 || signature(bytes) !== image.mime) invalid();
  const { default: sharp } = await import("sharp").catch(unavailable);
  try {
    const source = sharp(bytes, { limitInputPixels: 8_000_000, failOn: "warning" });
    const meta = await source.metadata();
    if (meta.format !== image.mime.slice(6) || (meta.pages ?? 1) !== 1) invalid();
    const webp = await source.rotate().resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 78 }).toBuffer();
    if (webp.length > maxOutput) invalid();
    const alt = Buffer.from(image.alt);
    const length = Buffer.alloc(2);
    length.writeUInt16BE(alt.length);
    return Buffer.concat([length, alt, webp]);
  } catch {
    invalid();
  }
}

function binding(post: Binding) {
  return Buffer.from(JSON.stringify(["incommon.reply-image.v1", post.id, post.authorId, post.parentId]));
}

// v1 | 96-bit nonce | ciphertext (alt length, alt, image) | 128-bit tag.
// Neither encrypted rows nor their alt text can be moved to another reply.
export function sealReplyImage(data: Buffer, post: Binding) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key() ?? unavailable(), nonce);
  cipher.setAAD(binding(post));
  return Buffer.concat([Buffer.of(1), nonce, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}

export async function readReplyImage(db: Context["db"], viewerId: string, id: string) {
  const secret = key() ?? unavailable();
  if (!await reads.allow(viewerId)) limited();
  const row = await db.$transaction(async tx => {
    await assertActiveMediaUser(tx, viewerId);
    // Re-evaluate the reply AND every ancestor in the exact snapshot used
    // to read the bytes. A prior detail card or a notification grants nothing.
    if (!(await readablePostIds(tx, viewerId, [id])).has(id)) missing();
    return tx.privateReplyMedia.findUnique({
      where: { postId: id },
      select: { sealed: true, post: { select: { id: true, authorId: true, parentId: true } } },
    });
  }, { isolationLevel: "RepeatableRead" });
  if (!row?.post.parentId || row.sealed[0] !== 1) missing();
  try {
    const bytes = Buffer.from(row.sealed);
    const cipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(1, 13));
    cipher.setAAD(binding({ ...row.post, parentId: row.post.parentId }));
    cipher.setAuthTag(bytes.subarray(-16));
    const data = Buffer.concat([cipher.update(bytes.subarray(13, -16)), cipher.final()]);
    const start = 2 + data.readUInt16BE();
    return { alt: data.subarray(2, start).toString(), base64: data.subarray(start).toString("base64") };
  } catch {
    missing();
  }
}
