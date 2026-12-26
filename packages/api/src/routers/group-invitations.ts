import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { listGroupInvitations, respondToGroupInvitation } from "../lib/group-invitations";
import { createSharedRateLimiter } from "../lib/rate-limit";

const viewer = z.object({ viewerId: z.string().min(1).max(256) }).strict();
const responses = createSharedRateLimiter({ name: "group-invitation-respond", limit: 45, windowMs: 60_000 });
function assertViewer(actual: string, expected: string) {
  if (actual !== expected) throw new TRPCError({ code: "FORBIDDEN" });
}

export const groupInvitationsRouter = router({
  list: protectedProcedure.input(viewer).query(({ ctx, input }) => {
    assertViewer(ctx.session.user.id, input.viewerId);
    return listGroupInvitations(ctx.db, ctx.session.user.id);
  }),
  respond: protectedProcedure.input(viewer.extend({ id: z.string().uuid(), action: z.enum(["accept", "decline"]) }).strict())
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      assertViewer(me, input.viewerId);
      if (!await responses.allow(me)) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
      return ctx.db.$transaction(tx => respondToGroupInvitation(tx, me, input.id, input.action, ctx.nativeWide16));
    }),
});
