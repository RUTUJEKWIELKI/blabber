import { createHash } from "node:crypto";

import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { isAdminRole } from "./chat";
import { newPublicInvitePreviewId } from "./public-invite-preview";
import { createSharedRateLimiter } from "./rate-limit";

const maxInput = 512 * 1024;
const maxOutput = 256 * 1024;
const writes = createSharedRateLimiter({ name: "conversation-image-write", limit: 18, windowMs: 3_600_000 });
const reads = createSharedRateLimiter({ name: "conversation-image-read", limit: 90, windowMs: 60_000 });
const id = z.string().min(1).max(256);
const kind = z.enum(["avatar", "banner"]);
export const imageSchema = z.strictObject({
  mime: z.enum(["image/png", "image/jpeg", "image/webp"]),
  base64: z.string().min(4).max(4 * Math.ceil(maxInput / 3)),
});

const conversationImageScope = z.strictObject({ conversationId: id, viewerId: id });
export const conversationImagesReadSchema = conversationImageScope.extend({
  avatarOnly: z.literal(true).optional(),
});
export const conversationImageWriteSchema = conversationImageScope.extend({
  kind,
  image: imageSchema.nullable(),
});

type Input = z.infer<typeof conversationImagesReadSchema>;
type Write = z.infer<typeof conversationImageWriteSchema>;

function missing(): never {
  throw new TRPCError({ code: "NOT_FOUND" });
}
function notAvailable(): never {
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "upload.notConfigured" });
}
function invalid(): never {
  throw new TRPCError({ code: "BAD_REQUEST", message: "composer.replyMediaInvalid" });
}
function limited(): never {
  throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "composer.replyMediaLimit" });
}

type AccessDb = Pick<Database, "conversation" | "conversationParticipant" | "user" | "accountState" | "accountDeletion">;

async function authorize(db: AccessDb, input: Input, write: boolean) {
  const { conversationId, viewerId } = input;
  const [conversation, member, viewer, inactive, closing] = await Promise.all([
    db.conversation.findUnique({ where: { id: conversationId }, select: { type: true, isPublic: true } }),
    db.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId, userId: viewerId } },
      select: { role: true, status: true },
    }),
    db.user.findUnique({ where: { id: viewerId }, select: { suspendedUntil: true } }),
    db.accountState.findUnique({ where: { userId: viewerId }, select: { deactivatedAt: true } }),
    db.accountDeletion.findFirst({
      where: { userId: viewerId, cancelledAt: null, completedAt: null }, select: { userId: true },
    }),
  ]);
  if (!viewer || inactive?.deactivatedAt || closing ||
      (viewer.suspendedUntil && viewer.suspendedUntil > new Date())) missing();
  if (!conversation || (conversation.type !== "group" && conversation.type !== "channel")) missing();
  if (write) {
    if (member?.status !== "active" || !isAdminRole(member.role)) missing();
  } else {
    // A group never gains a public image by a stale isPublic field; pending
    // and removed members never get private conversation media.
    const publicChannel = conversation.type === "channel" && conversation.isPublic && !member;
    if (member?.status !== "active" && !publicChannel) missing();
  }
}

function signature(data: Buffer) {
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

function enforceDenylist(...buffers: Buffer[]) {
  const configured = process.env.MODERATION_BLOCKED_SHA256?.trim();
  if (!configured) return;
  const denied = new Set(configured.toLowerCase().split(/[\s,]+/));
  if (![...denied].every((hash) => /^[a-f0-9]{64}$/.test(hash))) notAvailable();
  if (buffers.some((bytes) => denied.has(createHash("sha256").update(bytes).digest("hex")))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "error.contentPolicy" });
  }
}

export async function normalizeImage(image: z.infer<typeof imageSchema>, purpose: Write["kind"]) {
  const data = Buffer.from(image.base64, "base64");
  if (data.length > maxInput || data.toString("base64") !== image.base64 || signature(data) !== image.mime) invalid();
  // Exact-file denylist, not a safety classification. Raw inputs are never stored.
  enforceDenylist(data);
  const { default: sharp } = await import("sharp").catch(notAvailable);
  let normalized: Buffer;
  try {
    const source = sharp(data, { limitInputPixels: 6_000_000, failOn: "warning" });
    const details = await source.metadata();
    if (details.format !== image.mime.slice(6) || (details.pages ?? 1) !== 1) invalid();
    const [width, height] = purpose === "avatar" ? [400, 400] : [1280, 600];
    normalized = await source.rotate().resize(width, height, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 76 }).toBuffer();
    if (normalized.length > maxOutput) invalid();
  } catch {
    invalid();
  }
  enforceDenylist(normalized);
  return normalized;
}

const noImages = () => ({ avatar: null as string | null, banner: null as string | null });
const prismaCode = (error: unknown) => (error as { code?: string } | null)?.code;

export async function readConversationImages(db: Database, sessionId: string, input: Input) {
  if (input.viewerId !== sessionId) missing();
  if (!await reads.allow(sessionId)) limited();
  return db.$transaction(async (tx) => {
    await authorize(tx, input, false);
    const rows = await tx.conversationImage.findMany({
      where: { conversationId: input.conversationId, ...(input.avatarOnly ? { kind: "avatar" } : {}) },
      select: { kind: true, bytes: true },
    }).catch((error: unknown) => {
      if (prismaCode(error) === "P2021") return [];
      throw error;
    });
    const result = noImages();
    for (const row of rows) {
      const part = kind.safeParse(row.kind);
      if (!part.success || (input.avatarOnly && part.data !== "avatar") || row.bytes.length > maxOutput) continue;
      const data = Buffer.from(row.bytes);
      if (signature(data) === "image/webp") result[part.data] = data.toString("base64");
    }
    return result;
  }, { isolationLevel: "RepeatableRead" });
}

export async function setConversationImage(db: Database, sessionId: string, input: Write) {
  if (input.viewerId !== sessionId) missing();
  // Do not decode an image for a caller without current settings permission.
  await authorize(db, input, true);
  if (!await writes.allow(sessionId)) limited();
  const bytes = input.image && await normalizeImage(input.image, input.kind);
  try {
    await db.$transaction(async (tx) => {
      // Order writes against role changes/leave/removal on the same row.
      // An earlier authorization for decoding is never authority to commit.
      await tx.$queryRaw`
        SELECT "userId" FROM "conversation_participant"
         WHERE "conversationId" = ${input.conversationId} AND "userId" = ${sessionId} FOR SHARE
      `;
      await authorize(tx, input, true);
      const key = { conversationId: input.conversationId, kind: input.kind };
      if (bytes) {
        await tx.conversationImage.upsert({
          where: { conversationId_kind: key }, create: { ...key, bytes: new Uint8Array(bytes) },
          update: { bytes: new Uint8Array(bytes) }, select: { kind: true },
        });
      } else {
        await tx.conversationImage.deleteMany({ where: key });
      }
      // Withdraw the old artwork URL atomically with edited bytes. Consent
      // remains on if already granted; the existing join URL does not change.
      const rotated = await tx.conversation.updateMany({
        where: { id: key.conversationId, invitePreviewId: { not: null } },
        data: { invitePreviewId: newPublicInvitePreviewId(), ...(input.kind === "avatar" ? { imageUrl: null } : {}) },
      });
      if (input.kind === "avatar" && rotated.count === 0) {
        // Clearing an avatar must not bring a stale legacy URL back.
        await tx.conversation.update({ where: { id: key.conversationId }, data: { imageUrl: null }, select: { id: true } });
      }
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (prismaCode(error) === "P2021") notAvailable();
    if (prismaCode(error) === "P2034") throw new TRPCError({ code: "CONFLICT" });
    throw error;
  }
}
