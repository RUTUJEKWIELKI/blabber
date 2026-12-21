import { randomBytes } from "node:crypto";

import { isRestrictedPostLabel, violatesContentPolicy } from "@blabber/auth/content-policy";
import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { isAdminRole, isModeratorRole } from "./chat";

export const newPublicInvitePreviewId = () => randomBytes(24).toString("base64url");
const previewIdPattern = /^[A-Za-z0-9_-]{32}$/;
const joinPattern = /^[0-9a-f]{48}$/;
const eligibleType = { in: ["group", "channel"] };
const maxImage = 256 * 1024;
const prismaCode = (error: unknown) => (error as { code?: string } | null)?.code;

function publicName(name: string | null) {
  // Reject names containing a credential-shaped string rather than letting an
  // accidental paste reach indexers/screenshots. Strip control and bidi marks.
  const text = name?.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/gu, " ").trim();
  if (!text || /[a-f0-9]{48}/i.test(text) || violatesContentPolicy(text) ||
      isRestrictedPostLabel({ title: text })) return null;
  return Array.from(text).slice(0, 100).join("");
}

function approvedWebP(bytes: Uint8Array) {
  if (bytes.length < 12 || bytes.length > maxImage) return null;
  const header = Buffer.from(bytes.subarray(0, 12));
  if (header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8, 12) !== "WEBP") return null;
  return new Uint8Array(bytes);
}

/** Metadata only. The invite is looked up, never returned as part of the card. */
export async function readInvitePreviewMetadata(db: Pick<Database, "conversation">, inviteToken: string) {
  if (!joinPattern.test(inviteToken)) return null;
  try {
    const row = await db.conversation.findFirst({
      where: { inviteToken, invitePreviewId: { not: null }, type: eligibleType },
      select: { name: true, invitePreviewId: true },
    });
    const name = publicName(row?.name ?? null);
    if (!name || !row?.invitePreviewId || !previewIdPattern.test(row.invitePreviewId)) return null;
    return { name, publicId: row.invitePreviewId };
  } catch {
    // When the migration or store is unavailable the wrapper has generic artwork.
    return null;
  }
}

/** Recheck consent after rendering without fetching or decoding images again. */
export async function isPublicInvitePreviewCurrent(
  db: Pick<Database, "conversation">, previewId: string, expectedName?: string,
) {
  if (!previewIdPattern.test(previewId)) return false;
  try {
    const row = await db.conversation.findFirst({
      where: { invitePreviewId: previewId, inviteToken: { not: null }, type: eligibleType },
      select: { name: true },
    });
    const name = publicName(row?.name ?? null);
    return name !== null && (expectedName === undefined || name === expectedName);
  } catch {
    return false;
  }
}

/** Read the consent and bytes in a fresh snapshot; no storage address or join
 * secret leaves this reader. The renderer must send no-store and noindex. */
export async function readPublicInvitePreview(db: Pick<Database, "$transaction">, previewId: string) {
  if (!previewIdPattern.test(previewId)) return null;
  try {
    return await db.$transaction(async (tx) => {
      const row = await tx.conversation.findFirst({
        where: { invitePreviewId: previewId, inviteToken: { not: null }, type: eligibleType },
        select: { id: true, name: true },
      });
      const name = publicName(row?.name ?? null);
      if (!name || !row) return null;
      const media = await tx.conversationImage.findMany({
        where: { conversationId: row.id, kind: { in: ["avatar", "banner"] } },
        select: { kind: true, bytes: true },
      });
      const result = { name, avatar: null as Uint8Array | null, banner: null as Uint8Array | null };
      for (const { kind, bytes } of media) {
        if (kind === "avatar" || kind === "banner") result[kind] = approvedWebP(bytes);
      }
      return result;
    }, { isolationLevel: "RepeatableRead" });
  } catch {
    return null;
  }
}

export const publicInvitePreviewInput = z.strictObject({
  conversationId: z.string().min(1).max(256),
  viewerId: z.string().min(1).max(256),
  enabled: z.boolean(),
});

type InviteTx = Pick<Database, "conversation" | "conversationParticipant" | "project" | "user" | "accountState" | "accountDeletion" | "$queryRaw">;

async function currentInviteManager(tx: InviteTx, conversationId: string, viewerId: string, allowModerator: boolean) {
  // Order settings/rotation against concurrent demotion, leave and removal.
  await tx.$queryRaw`
    SELECT "userId" FROM "conversation_participant"
     WHERE "conversationId" = ${conversationId} AND "userId" = ${viewerId} FOR SHARE
  `;
  const [member, viewer, state, deletion, conversation] = await Promise.all([
    tx.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId, userId: viewerId } },
      select: { role: true, status: true },
    }),
    tx.user.findUnique({ where: { id: viewerId }, select: { suspendedUntil: true } }),
    tx.accountState.findUnique({ where: { userId: viewerId }, select: { deactivatedAt: true } }),
    tx.accountDeletion.findFirst({
      where: { userId: viewerId, cancelledAt: null, completedAt: null }, select: { userId: true },
    }),
    tx.conversation.findUnique({
      where: { id: conversationId }, select: { type: true, inviteToken: true, invitePreviewId: true },
    }),
  ]);
  if (!viewer || state?.deactivatedAt || deletion || (viewer.suspendedUntil && viewer.suspendedUntil > new Date()) ||
      !conversation || (conversation.type !== "group" && conversation.type !== "channel") ||
      member?.status !== "active" || !(allowModerator ? isModeratorRole(member.role) : isAdminRole(member.role))) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
  return conversation;
}

async function requireStandaloneChat(tx: InviteTx, conversationId: string) {
  // Project access is granted by the project membership flow, not ordinary
  // group invitations. An old opt-in can still be withdrawn.
  if (await tx.project.findFirst({ where: { conversationId }, select: { id: true } })) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
}

async function inviteWrite<T>(db: Database, run: (tx: InviteTx) => Promise<T>) {
  try {
    return await db.$transaction(run, { isolationLevel: "Serializable" });
  } catch (error) {
    if (prismaCode(error) === "P2034" || prismaCode(error) === "P2002") throw new TRPCError({ code: "CONFLICT" });
    if (prismaCode(error) === "P2021" || prismaCode(error) === "P2022") throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
    throw error;
  }
}

export function setPublicInvitePreview(db: Database, sessionUserId: string, input: z.infer<typeof publicInvitePreviewInput>) {
  if (input.viewerId !== sessionUserId) throw new TRPCError({ code: "NOT_FOUND" });
  return inviteWrite(db, async (tx) => {
    const row = await currentInviteManager(tx, input.conversationId, sessionUserId, false);
    if (input.enabled) await requireStandaloneChat(tx, input.conversationId);
    if (input.enabled && (!row.inviteToken || !joinPattern.test(row.inviteToken)))
      throw new TRPCError({ code: "PRECONDITION_FAILED" });
    if (Boolean(row.invitePreviewId) !== input.enabled) {
      await tx.conversation.update({
        where: { id: input.conversationId },
        data: { invitePreviewId: input.enabled ? newPublicInvitePreviewId() : null },
        select: { id: true },
      });
    }
    return { enabled: input.enabled };
  });
}

/** An invite rotation always withdraws the previous public preview. */
export function rotateChatInvite(db: Database, conversationId: string, viewerId: string) {
  return inviteWrite(db, async (tx) => {
    await currentInviteManager(tx, conversationId, viewerId, true);
    await requireStandaloneChat(tx, conversationId);
    const token = randomBytes(24).toString("hex");
    await tx.conversation.update({
      where: { id: conversationId }, data: { inviteToken: token, invitePreviewId: null }, select: { id: true },
    });
    return { token };
  });
}
