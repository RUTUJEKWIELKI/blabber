import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import {
  botMessageText, listBotThreads, readBotThread, reportBotMessage,
  sendBotMessage, setBotBlock, threadId,
} from "../lib/bot-chat";

const viewer = z.strictObject({
  botId: z.string().min(1).max(128), viewerId: z.string().min(1).max(128),
});
const participant = viewer.extend({ threadId: threadId.optional() });

// Keep the query cache and pending writes tied to the account that
// opened the panel, including across multi-session changes in other tabs.
function target(userId: string, input: z.infer<typeof participant>) {
  if (userId !== input.viewerId) throw new TRPCError({ code: "UNAUTHORIZED" });
  return { userId, botId: input.botId, threadId: input.threadId };
}

export const botChatRouter = router({
  inbox: protectedProcedure.input(viewer.extend({ before: threadId.optional() }))
    .query(({ ctx, input }) => listBotThreads(ctx.db, target(ctx.session.user.id, input), input.before)),
  history: protectedProcedure.input(participant.extend({ before: threadId.optional() }))
    .query(({ ctx, input }) => readBotThread(ctx.db, target(ctx.session.user.id, input), input.before)),
  send: protectedProcedure.input(participant.extend({ content: botMessageText }))
    .mutation(({ ctx, input }) => sendBotMessage(ctx.db, target(ctx.session.user.id, input), input.content)),
  setBlocked: protectedProcedure.input(participant.extend({ blocked: z.boolean() }))
    .mutation(({ ctx, input }) => setBotBlock(ctx.db, target(ctx.session.user.id, input), input.blocked)),
  report: protectedProcedure.input(participant.extend({ messageId: threadId }))
    .mutation(({ ctx, input }) => reportBotMessage(ctx.db, target(ctx.session.user.id, input), input.messageId)),
});
