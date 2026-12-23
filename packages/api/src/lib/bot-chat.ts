import { violatesContentPolicy } from "@blabber/auth/content-policy";
import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { isBotOwnerActive } from "./bot-account";
import { createSharedRateLimiter } from "./rate-limit";

type Tx = Parameters<Parameters<Database["$transaction"]>[0]>[0];
export type ChatActor = {
  botId: string;
  // Derived from a session or an authenticated DM key, never the request body.
  userId: string;
  tokenId?: string;
};
type Target = ChatActor & { threadId?: string };

const pageSize = 30;
const minute = 60_000;
const budget = (name: string, limit: number, windowMs = minute) =>
  createSharedRateLimiter({ name: "bot-chat-" + name, limit, windowMs });
const reads = budget("reads", 120);
const writes = budget("writes", 30);
const perThread = budget("thread", 8);
const reports = budget("reports", 10, 60 * minute);
const blocks = budget("blocks", 20);

export const botMessageText = z.string().trim().min(1).max(1500)
  .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value));
export const threadId = z.string().uuid();

function inaccessible(): never {
  throw new TRPCError({ code: "NOT_FOUND", message: "Conversation unavailable" });
}
function limited(): never {
  throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Please try again later" });
}

async function transaction<T>(db: Database, run: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    // Includes eligibility, blocks and the one-reply claim in the same snapshot.
    return await db.$transaction(run, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    if (error && typeof error === "object" && "code" in error &&
        (error.code === "P2034" || error.code === "P2002")) {
      throw new TRPCError({ code: "CONFLICT", message: "Conversation changed. Refresh first." });
    }
    // Prisma errors may contain arguments, including a private message.
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Conversation unavailable" });
  }
}

async function checkBot(tx: Tx, actor: ChatActor) {
  const bot = await tx.botAccount.findFirst({
    where: {
      id: actor.botId, enabled: true,
      ...(actor.tokenId !== undefined ? {
        ownerId: actor.userId, tokenId: actor.tokenId, tokenExpiresAt: { gt: new Date() },
      } : {}),
    },
    select: { ownerId: true },
  });
  if (!bot || !await isBotOwnerActive(tx, bot.ownerId)) inaccessible();
  return bot.ownerId;
}

// Only the human participant may open a new thread. The bot and its
// owner can only target an existing opaque thread id, never a user id.
async function resolveThread(tx: Tx, target: Target) {
  const ownerId = await checkBot(tx, target);
  const asBot = ownerId === target.userId;
  if (asBot !== !!target.threadId) inaccessible();
  const thread = await tx.botConversation.findFirst({
    where: {
      botId: target.botId,
      ...(asBot ? { id: target.threadId } : { userId: target.userId }),
    },
    select: { id: true, userId: true, userBlocked: true, botBlocked: true, replyUntil: true, plaintextWritesClosed: true },
  });
  if (asBot && !thread) inaccessible();
  const userId = thread?.userId ?? target.userId;
  const [user, state, deletion, blocked] = await Promise.all([
    tx.user.findUnique({ where: { id: userId }, select: { suspendedUntil: true } }),
    tx.accountState.findUnique({ where: { userId }, select: { deactivatedAt: true } }),
    tx.accountDeletion.findFirst({ where: { userId, cancelledAt: null, completedAt: null }, select: { id: true } }),
    tx.blockedUser.findFirst({
      where: { OR: [
        { blockerId: userId, blockedId: ownerId },
        { blockerId: ownerId, blockedId: userId },
      ] },
      select: { blockerId: true },
    }),
  ]);
  if (!user || (user.suspendedUntil && user.suspendedUntil > new Date()) ||
      state?.deactivatedAt || deletion || blocked || userId === ownerId) inaccessible();
  const stopped = !!(thread?.userBlocked || thread?.botBlocked || thread?.plaintextWritesClosed);
  if (stopped && target.tokenId !== undefined) inaccessible();
  return { asBot, thread, stopped };
}

export async function listBotThreads(db: Database, actor: ChatActor, before?: string) {
  if (!await reads.allow(actor.userId)) limited();
  return transaction(db, async (tx) => {
    const ownerId = await checkBot(tx, actor);
    if (ownerId !== actor.userId) inaccessible();
    const where = {
      botId: actor.botId,
      ...(actor.tokenId !== undefined ? { userBlocked: false, botBlocked: false, plaintextWritesClosed: false } : {}),
      user: {
        blocking: { none: { blockedId: ownerId } },
        blockedBy: { none: { blockerId: ownerId } },
        OR: [{ suspendedUntil: null }, { suspendedUntil: { lte: new Date() } }],
      },
    };
    if (before && !await tx.botConversation.findFirst({
      where: { ...where, id: before }, select: { id: true },
    })) inaccessible();
    const rows = await tx.botConversation.findMany({
      where, take: pageSize + 1,
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { id: true, userId: true, updatedAt: true, replyUntil: true, plaintextWritesClosed: true },
    });
    const page = rows.slice(0, pageSize);
    const userId = { in: page.map((row) => row.userId) };
    const [inactive, pending] = await Promise.all([
      tx.accountState.findMany({ where: { userId, deactivatedAt: { not: null } }, select: { userId: true } }),
      tx.accountDeletion.findMany({ where: { userId, cancelledAt: null, completedAt: null }, select: { userId: true } }),
    ]);
    const hidden = new Set([...inactive, ...pending].map((row) => row.userId));
    // No names, emails, profile ids, or message previews in inbox listings.
    return {
      threads: page.filter((row) => !hidden.has(row.userId)).map((row) => ({
        threadId: row.id, updatedAt: row.updatedAt.toISOString(),
        canReply: !row.plaintextWritesClosed && !!row.replyUntil && row.replyUntil > new Date(),
      })),
      next: rows.length > pageSize ? page.at(-1)!.id : null,
    };
  });
}

const publicMessage = { id: true, fromBot: true, content: true, createdAt: true } as const;

export async function readBotThread(db: Database, target: Target, before?: string) {
  if (!await reads.allow(target.userId)) limited();
  return transaction(db, async (tx) => {
    const { asBot, thread, stopped } = await resolveThread(tx, target);
    if (!thread && before) inaccessible();
    const cursor = before && thread ? await tx.botMessage.findFirst({
      where: { conversationId: thread.id, id: before }, select: { ordinal: true },
    }) : null;
    if (before && !cursor) inaccessible();
    const rows = thread ? await tx.botMessage.findMany({
      where: { conversationId: thread.id, ...(cursor ? { ordinal: { lt: cursor.ordinal } } : {}) },
      orderBy: { ordinal: "desc" }, take: pageSize + 1, select: publicMessage,
    }) : [];
    return {
      threadId: thread?.id ?? null,
      blocked: !!(asBot ? thread?.botBlocked : thread?.userBlocked),
      canSend: !stopped && (!asBot || (!!thread?.replyUntil && thread.replyUntil > new Date())),
      messages: rows.slice(0, pageSize).map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      next: rows.length > pageSize ? rows[pageSize - 1]!.id : null,
    };
  });
}

export async function sendBotMessage(db: Database, target: Target, content: string) {
  if (violatesContentPolicy(content)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "content_policy" });
  }
  if (!await writes.allow(target.userId) ||
      !await perThread.allow(JSON.stringify([target.userId, target.botId, target.threadId]))) limited();
  return transaction(db, async (tx) => {
    const { asBot, thread, stopped } = await resolveThread(tx, target);
    if (stopped) inaccessible();
    const now = new Date();
    const replyUntil = asBot ? null : new Date(now.getTime() + 24 * 60 * minute);
    let conversationId: string;
    if (thread) {
      // The condition is repeated in SQL so concurrent workers cannot
      // both consume the same reply grant. No retries on write conflict.
      const claim = await tx.botConversation.updateMany({
        where: {
          id: thread.id, botId: target.botId, userBlocked: false, botBlocked: false,
          ...(asBot ? { replyUntil: { gt: now } } : { userId: target.userId }),
        },
        data: { replyUntil, updatedAt: now },
      });
      if (!claim.count) throw new TRPCError({ code: "FORBIDDEN", message: "A new message is required" });
      conversationId = thread.id;
    } else {
      if (asBot) inaccessible();
      const created = await tx.botConversation.create({
        data: { botId: target.botId, userId: target.userId, replyUntil },
        select: { id: true },
      });
      conversationId = created.id;
    }
    const message = await tx.botMessage.create({
      data: { conversationId, fromBot: asBot, actorId: target.userId, viaTokenId: target.tokenId, content },
      select: publicMessage,
    });
    return { ...message, createdAt: message.createdAt.toISOString() };
  });
}

// These controls are for signed-in participants, never for a credential.
export async function setBotBlock(db: Database, target: Target, blocked: boolean) {
  if (target.tokenId !== undefined) inaccessible();
  if (!await blocks.allow(target.userId)) limited();
  return transaction(db, async (tx) => {
    const { asBot, thread } = await resolveThread(tx, target);
    if (!thread) inaccessible();
    await tx.botConversation.update({
      where: { id: thread.id },
      data: { ...(asBot ? { botBlocked: blocked } : { userBlocked: blocked }), replyUntil: null },
      select: { id: true },
    });
    return { blocked };
  });
}

export async function reportBotMessage(db: Database, target: Target, messageId: string) {
  if (target.tokenId !== undefined) inaccessible();
  if (!await reports.allow(target.userId)) limited();
  return transaction(db, async (tx) => {
    const { asBot, thread } = await resolveThread(tx, target);
    if (!thread) inaccessible();
    const where = { id: messageId, conversationId: thread.id, fromBot: !asBot };
    const row = await tx.botMessage.findFirst({ where, select: { content: true } });
    if (!row) inaccessible();
    const claim = await tx.botMessage.updateMany({
      where: { ...where, reportedAt: null }, data: { reportedAt: new Date() },
    });
    if (claim.count) {
      // Only the explicitly selected message goes to the admin triage
      // queue. Do not join the reporter's profile/email onto the report.
      await tx.feedback.create({
        data: {
          category: "bot_message", pagePath: "/bots/" + target.botId,
          message: "Reported " + (asBot ? "user" : "bot") + " message " + messageId + ":\n" + row.content,
        },
        select: { id: true },
      });
    }
    return { reported: true };
  });
}
