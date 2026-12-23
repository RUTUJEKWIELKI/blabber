import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { feedPreferenceSchema, readFeedPreferences, saveFeedPreferences } from "../lib/feed-preferences";
import { ALL_INTEREST_SLUGS } from "../lib/unique";

// New live rollout is explicit; the old preview cannot enable production. Never infer the account from request data; an
// expected viewer guards against stale tabs after the browser switched users.
const owner = z.strictObject({ viewerId: z.string().min(1) });
function assertPreviewOwner(sessionId: string, expectedId: string) {
  if (process.env.FOR_YOU_PREFERENCES_ENABLED !== "true" && ((process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test") ||
    process.env.FOR_YOU_PREVIEW !== "true")) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
  if (sessionId !== expectedId) throw new TRPCError({ code: "FORBIDDEN" });
}

// Prisma and schema errors may include a private value. Keep them out of
// both client error bodies and generic server-side error collection.
async function privateOperation<T>(run: Promise<T>): Promise<T> {
  try {
    return await run;
  } catch {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  }
}

export const feedPreferencesRouter = router({
  read: protectedProcedure.input(owner).query(async ({ ctx, input }) => {
    assertPreviewOwner(ctx.session.user.id, input.viewerId);
    return {
      preferences: await privateOperation(readFeedPreferences(ctx.db, ctx.session.user.id)),
      topics: [...ALL_INTEREST_SLUGS],
    };
  }),
  save: protectedProcedure.input(owner.extend({ preferences: feedPreferenceSchema })).mutation(async ({ ctx, input }) => {
    assertPreviewOwner(ctx.session.user.id, input.viewerId);
    const saved = await privateOperation(saveFeedPreferences(ctx.db, ctx.session.user.id, input.preferences));
    if (!saved) throw new TRPCError({ code: "CONFLICT" });
    return saved;
  }),
});
